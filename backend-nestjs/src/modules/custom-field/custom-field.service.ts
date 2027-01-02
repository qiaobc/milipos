/**
 * 自定义字段 · 服务层
 * ---------------------------------------------------------------------------
 * 管什么：字段定义的读写（sys_custom_field）+ 业务数据 ext_json 的校验归一化。
 *
 * 谁在用：
 *   - 设置中心「自定义字段」页（读定义、增删改定义）；
 *   - 商品档案 / 会员档案的保存与返回（校验值、解析值）；
 *   - 小票与单据打印（取 show_in_print 的字段翻译成"名称：值"）。
 *
 * 设计取舍（后面接手的人别改回去）：
 *   1. 值统一存在 product.ext_json / member.ext_json 一列里，不动态加列 ——
 *      动态加列会让 141 张表的库结构变成"每客户一套"，备份、升级、排障全乱。
 *   2. 定义读得多、写得少，不做缓存，直接查库（一次几十行，比缓存失效逻辑省心）。
 *   3. 定义写操作进日志中心（sys_operation_log），谁改了字段配置可追。
 */
import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { BizException, Code } from '../../common/result';
import { OperationLogService } from '../system/operation-log.service';
import {
  CustomFieldDef, buildExt, normalizeDef, normalizeEntity, parseExt,
  rowToDef, stringifyExt, printableDefs,
} from './custom-field.util';

@Injectable()
export class CustomFieldService {
  constructor(
    private readonly db: DbService,
    private readonly opLog: OperationLogService,
  ) {}

  /** 定义列表：默认只给启用的（表单/列表用）；includeDisabled=true 给配置页 */
  async defs(entityRaw: any, includeDisabled = false): Promise<CustomFieldDef[]> {
    const entity = normalizeEntity(entityRaw);
    if (!entity) throw new BizException(Code.PARAM_ERROR, '字段主体只能是商品或会员');
    const rows = await this.db.query<any[]>(
      `SELECT * FROM sys_custom_field WHERE entity=? AND is_deleted=0${includeDisabled ? '' : ' AND enabled=1'}
       ORDER BY sort_no, id`,
      [entity],
    );
    return rows.map((r) => rowToDef(r));
  }

  /** 全部主体的定义一次取回（配置页顶部切换主体时不用来回请求两次） */
  async defsAll(includeDisabled = true) {
    const rows = await this.db.query<any[]>(
      `SELECT * FROM sys_custom_field WHERE is_deleted=0${includeDisabled ? '' : ' AND enabled=1'}
       ORDER BY entity, sort_no, id`,
    );
    return rows.map((r) => rowToDef(r));
  }

  /**
   * 新增/修改定义。
   * 编码规则：同主体下唯一；改记录时不允许改编码（已经写进 ext_json 的 key 会全部对不上）。
   */
  async save(body: any) {
    const { def, error } = normalizeDef(body);
    if (error || !def) throw new BizException(Code.PARAM_ERROR, error || '字段配置不合法');

    const dup = await this.db.one<any>(
      'SELECT id FROM sys_custom_field WHERE entity=? AND code=? AND is_deleted=0',
      [def.entity, def.code],
    );

    if (def.id) {
      const old = await this.db.one<any>('SELECT * FROM sys_custom_field WHERE id=? AND is_deleted=0', [def.id]);
      if (!old) throw new BizException(Code.PARAM_ERROR, '字段不存在');
      if (String(old.entity) !== def.entity) throw new BizException(Code.PARAM_ERROR, '不允许把字段改挂到另一个主体');
      if (String(old.code) !== def.code) {
        throw new BizException(Code.PARAM_ERROR, '字段编码不允许修改（已录入的数据按编码对应）；要换编码请停用后新建');
      }
      if (dup && Number(dup.id) !== Number(def.id)) throw new BizException(Code.PARAM_ERROR, '字段编码已存在');
      await this.db.update('sys_custom_field', def.id, {
        name: def.name,
        field_type: def.fieldType,
        options: def.options.join(','),
        required: def.required ? 1 : 0,
        enabled: def.enabled ? 1 : 0,
        show_in_list: def.showInList ? 1 : 0,
        show_in_print: def.showInPrint ? 1 : 0,
        sort_no: def.sortNo,
        default_value: def.defaultValue,
        remark: def.remark,
      });
      await this.log(def.entity, `修改自定义字段「${def.name}」(${def.code})`);
      return { id: def.id };
    }

    if (dup) throw new BizException(Code.PARAM_ERROR, '字段编码已存在，换一个');
    const id = await this.db.insert('sys_custom_field', {
      entity: def.entity,
      code: def.code,
      name: def.name,
      field_type: def.fieldType,
      options: def.options.join(','),
      required: def.required ? 1 : 0,
      enabled: def.enabled ? 1 : 0,
      show_in_list: def.showInList ? 1 : 0,
      show_in_print: def.showInPrint ? 1 : 0,
      sort_no: def.sortNo,
      default_value: def.defaultValue,
      remark: def.remark,
      is_deleted: 0,
    });
    await this.log(def.entity, `新增自定义字段「${def.name}」(${def.code})`);
    return { id };
  }

  /**
   * 删除定义（软删）。
   * 注意：已经录进 ext_json 的值不删 —— 客户误删后重建同编码字段，值还能接上。
   */
  async remove(idRaw: any) {
    const id = Number(idRaw);
    if (!(id > 0)) throw new BizException(Code.PARAM_ERROR, '字段不存在');
    const old = await this.db.one<any>('SELECT * FROM sys_custom_field WHERE id=? AND is_deleted=0', [id]);
    if (!old) throw new BizException(Code.PARAM_ERROR, '字段不存在');
    await this.db.execute('UPDATE sys_custom_field SET is_deleted=1, enabled=0 WHERE id=?', [id]);
    await this.log(String(old.entity), `删除自定义字段「${old.name}」(${old.code})`);
    return { id };
  }

  /**
   * 校验并生成要写库的 ext_json 值（业务保存时调用）。
   * - input 为 undefined 时表示"这次没提交自定义字段"，库里已有的值原样保留；
   * - 校验不过直接抛 BizException，把「哪个字段、为什么」告诉前端。
   */
  async extForSave(entityRaw: any, input: any, existingRaw: any = null): Promise<string | null> {
    const entity = normalizeEntity(entityRaw);
    if (!entity) throw new BizException(Code.PARAM_ERROR, '字段主体不合法');
    // 没提交自定义字段：保持原值不动（老页面、批量工具都不会因为少传一个 key 把客户数据清掉）
    if (input === undefined || input === null) return existingRaw ? stringifyExt(parseExt(existingRaw)) : null;
    const defs = await this.defs(entity, true);
    if (!defs.length) return existingRaw ? stringifyExt(parseExt(existingRaw)) : null;
    const existing = parseExt(existingRaw);
    const { value, error } = buildExt(defs, input, existing);
    if (error) throw new BizException(Code.PARAM_ERROR, error);
    return stringifyExt(value);
  }

  /** 业务返回时把 ext_json 解析成对象（列表/详情统一走这里，少写一堆 try/catch） */
  parse(raw: any): Record<string, any> {
    return parseExt(raw);
  }

  /** 打印用：返回 [{ name, value }]，只带 show_in_print 的字段 */
  async printEntries(entityRaw: any, rawExt: any): Promise<Array<{ name: string; value: string }>> {
    const entity = normalizeEntity(entityRaw);
    if (!entity) return [];
    const defs = await this.defs(entity, true);
    const list = printableDefs(defs);
    if (!list.length) return [];
    const ext = parseExt(rawExt);
    return list
      .map((d) => ({ name: d.name, value: this.display(d, ext[d.code]) }))
      .filter((x) => x.value !== '');
  }

  /** 单值显示口径：开关显示 是/否，空值显示空串 */
  private display(def: CustomFieldDef, v: any): string {
    if (v === undefined || v === null || v === '') return '';
    if (def.fieldType === 'switch') return Number(v) === 1 || v === true ? '是' : '否';
    return String(v);
  }

  /** 配置变更留痕：日志中心「系统」页签可查，出问题能对上是谁在哪天加的字段 */
  private async log(entity: string, operation: string) {
    try {
      await this.opLog.write({ module: '系统设置', operation, result: '成功', params: { entity } });
    } catch {
      /* 留痕失败不影响字段保存本身 */
    }
  }
}
