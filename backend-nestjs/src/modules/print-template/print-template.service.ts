import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { currentStoreId, currentUser } from '../../common/context';
import { BizException, Code } from '../../common/result';

/** 单据类型 → 名称（打印模板用） */
export const PRINT_DOC_TEXT: Record<string, string> = {
  receipt: '采购入库单',
  return: '采购退货单',
  order: '采购订单',
  ticket: '收银小票',
};

@Injectable()
export class PrintTemplateService {
  constructor(private db: DbService) {}

  /** 总部账号且没选具体门店：可以看/改所有门店的模板（各门店自己的模板不再点不开） */
  private isHqAll() {
    return !!currentUser().isHeadquarters && !currentStoreId();
  }

  /** 列表：门店自己的模板 + 全公司通用模板 */
  async list(code?: string) {
    const storeId = currentStoreId();
    // 总部账号未选门店时 storeId=0：这时候「store_id=0」只匹配到通用模板，
    // 各门店各自的模板会整屏消失。总部要看全公司，直接放开。
    const hqAll = this.isHqAll();
    const where = [hqAll ? '1=1' : '(t.store_id=? OR t.store_id=0)'];
    const params: any[] = hqAll ? [] : [storeId];
    if (code) { where.push('t.code=?'); params.push(code); }
    const rows = await this.db.query<any[]>(
      `SELECT t.id, t.store_id, t.code, t.name, t.title, t.is_default, t.status, t.updated_at,
              CHAR_LENGTH(IFNULL(t.content,'')) content_len, s.name store_name
       FROM print_template t LEFT JOIN store s ON s.id = t.store_id
       WHERE ${where.join(' AND ')}
       ORDER BY t.code, t.is_default DESC, t.id ASC`, params,
    );
    return rows.map((r) => ({
      id: r.id, storeId: Number(r.store_id), code: r.code,
      codeText: PRINT_DOC_TEXT[r.code] || r.code,
      name: r.name, title: r.title ?? '',
      storeName: r.store_name ? String(r.store_name).trim() : '',
      isDefault: Number(r.is_default) === 1, status: Number(r.status),
      contentLen: Number(r.content_len ?? 0), updatedAt: r.updated_at,
      shared: Number(r.store_id) === 0,
    }));
  }

  async detail(id: number) {
    const row = await this.db.one<any>(
      'SELECT * FROM print_template WHERE id=?', [id],
    );
    if (!row) throw new BizException(Code.PARAM_ERROR, '打印模板不存在');
    const storeId = currentStoreId();
    if (!this.isHqAll() && Number(row.store_id) !== 0 && Number(row.store_id) !== storeId) {
      throw new BizException(Code.FORBIDDEN, '该模板不属于当前门店');
    }
    return this.toVO(row);
  }

  /** 取某单据类型当前生效模板（优先门店自己的默认，其次通用默认） */
  async active(code: string) {
    const storeId = currentStoreId();
    const row = await this.db.one<any>(
      `SELECT * FROM print_template
       WHERE code=? AND status=1 AND (store_id=? OR store_id=0)
       ORDER BY (store_id=?) DESC, is_default DESC, id DESC LIMIT 1`,
      [code, storeId, storeId],
    );
    return row ? this.toVO(row) : null;
  }

  private toVO(row: any) {
    let config: any = {};
    if (row.config) {
      try { config = JSON.parse(row.config); } catch { config = {}; }
    }
    return {
      id: Number(row.id), storeId: Number(row.store_id), code: row.code,
      codeText: PRINT_DOC_TEXT[row.code] || row.code,
      name: row.name, title: row.title ?? '',
      content: row.content ?? '', config,
      isDefault: Number(row.is_default) === 1, status: Number(row.status),
      updatedAt: row.updated_at,
    };
  }

  async create(body: any) {
    const storeId = currentStoreId();
    const code = String(body?.code || '').trim();
    if (!PRINT_DOC_TEXT[code]) throw new BizException(Code.PARAM_ERROR, '单据类型不正确');
    const name = String(body?.name || '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '请填写模板名称');
    const isDefault = body?.isDefault === true ? 1 : 0;
    if (isDefault) {
      await this.db.execute('UPDATE print_template SET is_default=0 WHERE code=? AND store_id=?', [code, storeId]);
    }
    const id = await this.db.insert('print_template', {
      store_id: storeId, code, name,
      title: body?.title || null,
      content: body?.content ?? null,
      config: body?.config ? JSON.stringify(body.config) : null,
      is_default: isDefault, status: 1,
      updated_by: currentUser().userId,
    });
    return { id: Number(id) };
  }

  async update(id: number, body: any) {
    const row = await this.db.one<any>('SELECT * FROM print_template WHERE id=?', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '打印模板不存在');
    const ownStore = Number(row.store_id);
    if (ownStore === 0) {
      throw new BizException(Code.FORBIDDEN, '通用模板不能修改，请先另存为本门店模板');
    }
    if (!this.isHqAll() && ownStore !== currentStoreId()) {
      throw new BizException(Code.FORBIDDEN, '该模板不属于当前门店');
    }
    if (body?.isDefault === true) {
      await this.db.execute('UPDATE print_template SET is_default=0 WHERE code=? AND store_id=?', [row.code, ownStore]);
    }
    await this.db.execute(
      `UPDATE print_template SET name=?, title=?, content=?, config=?,
         is_default=?, status=?, updated_by=?, updated_at=NOW() WHERE id=?`,
      [
        body?.name ?? row.name, body?.title ?? row.title,
        body?.content ?? row.content,
        body?.config !== undefined ? JSON.stringify(body.config) : row.config,
        body?.isDefault === true ? 1 : (body?.isDefault === false ? 0 : row.is_default),
        body?.status !== undefined ? Number(body.status) : row.status,
        currentUser().userId, id,
      ],
    );
    return { id };
  }

  async remove(id: number) {
    const row = await this.db.one<any>('SELECT * FROM print_template WHERE id=?', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '打印模板不存在');
    const ownStore = Number(row.store_id);
    if (ownStore === 0) {
      throw new BizException(Code.FORBIDDEN, '通用模板不能删除');
    }
    if (!this.isHqAll() && ownStore !== currentStoreId()) {
      throw new BizException(Code.FORBIDDEN, '该模板不属于当前门店');
    }
    await this.db.execute('DELETE FROM print_template WHERE id=? AND store_id=?', [id, ownStore]);
    return { id };
  }

  async setDefault(id: number) {
    const row = await this.db.one<any>('SELECT * FROM print_template WHERE id=?', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '打印模板不存在');
    const ownStore = Number(row.store_id);
    if (ownStore === 0) {
      throw new BizException(Code.FORBIDDEN, '通用模板不能设为默认，请先另存为本门店模板');
    }
    if (!this.isHqAll() && ownStore !== currentStoreId()) {
      throw new BizException(Code.FORBIDDEN, '该模板不属于当前门店');
    }
    await this.db.execute('UPDATE print_template SET is_default=0 WHERE code=? AND store_id=?', [row.code, ownStore]);
    await this.db.execute('UPDATE print_template SET is_default=1 WHERE id=?', [id]);
    return { id };
  }
}
