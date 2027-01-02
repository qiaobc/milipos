import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { BizException, Code } from '../../common/result';
import { memberDayOf } from '../../common/member-pricing';

/** 卡类型：前端弹窗按这个顺序渲染勾选框，后端按这个白名单校验 */
export const CARD_TYPES = [
  { key: 'barcode', name: '条码卡' },
  { key: 'ic', name: 'IC 卡' },
  { key: 'id', name: 'ID 卡' },
  { key: 'mag', name: '磁条卡' },
  { key: 'qr', name: '二维码卡' },
];
const CARD_KEYS = CARD_TYPES.map((c) => c.key);

/** 会员类型：参考系统的普通会员 / 超级会员 / 礼品卡 */
export const MEMBER_TYPES = [
  { value: 1, name: '普通会员' },
  { value: 2, name: '超级会员' },
  { value: 3, name: '礼品卡' },
  { value: 4, name: '次卡' },
];

@Injectable()
export class MemberCategoryService {
  constructor(private db: DbService) {}

  /**
   * 列表：带「已用会员数」，删之前能看清有没有人用。
   *
   * 1.44.23（2026-12-30 用 100 万会员实测）：原写法每个类别挂一句相关子查询
   * `(SELECT COUNT(*) FROM member WHERE member_category_id=? AND is_deleted=0)`，
   * 老索引 idx_member_category 只带类别列、is_deleted 要回表，EXPLAIN rows≈19.5 万/类别，
   * 7 个类别 10 秒。改成先把会员按类别聚一次再 LEFT JOIN + idx_member_category_del。
   * 不用 GROUP BY c.* 是为了兼容 MariaDB 的 ONLY_FULL_GROUP_BY（见 archive.service 品牌列表同款说明）。
   */
  async list(keyword?: string) {
    const params: any[] = [];
    let where = ' WHERE c.is_deleted=0';
    if (keyword) {
      where += ' AND (c.name LIKE ? OR c.code LIKE ?)';
      params.push(`%${keyword}%`, `%${keyword}%`);
    }
    const rows = await this.db.query<any[]>(
      // member_count 改成「先按 (类别, 是否删除) 分组聚合、再筛未删」的两层写法。
      // 坑：如果写 WHERE is_deleted=0 再 GROUP BY member_category_id，MariaDB 会去走
      // idx_member_del_id（is_deleted,id）回表 48 万行 + 临时表排序，100 万会员实测 9.7 秒；
      // 把 is_deleted 放进 GROUP BY 之后正好是 idx_member_category_del（member_category_id,is_deleted）
      // 的完整前缀，变成覆盖索引扫描 Using index，同样数据 0.4 秒。
      `SELECT c.*, COALESCE(mc.n, 0) member_count
         FROM member_category c
         LEFT JOIN (SELECT t.member_category_id, t.n
                      FROM (SELECT member_category_id, is_deleted, COUNT(*) n FROM member GROUP BY member_category_id, is_deleted) t
                     WHERE t.is_deleted = 0) mc
                ON mc.member_category_id = c.id${where}
        ORDER BY c.sort, c.id`, params);
    return { records: rows.map((r) => this.vo(r)), cardTypes: CARD_TYPES, memberTypes: MEMBER_TYPES };
  }

  async create(body: any) {
    const name = String(body?.name ?? '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '类别名称不能为空');
    if (name.length > 50) throw new BizException(Code.PARAM_ERROR, '类别名称最多 50 个字');
    if (await this.db.one<any>('SELECT id FROM member_category WHERE name=? AND is_deleted=0', [name])) {
      throw new BizException(Code.PARAM_ERROR, '类别名称已存在');
    }
    const code = await this.pickCode(String(body?.code ?? '').trim());
    const cardTypes = this.normalizeCardTypes(body?.cardTypes);
    if (!cardTypes.length) throw new BizException(Code.PARAM_ERROR, '请至少选择一种卡类型');
    const id = await this.db.insert('member_category', {
      store_id: 0,
      code,
      name,
      ...this.benefitFields(body),
      card_types: cardTypes.join(','),
      remark: String(body?.remark ?? '').trim() || null,
      status: Number(body?.status) === 0 ? 0 : 1,
      sort: Number(body?.sort) || 0,
    });
    return { id, categoryCode: code };
  }

  async update(id: number, body: any) {
    const cur = await this.db.one<any>('SELECT * FROM member_category WHERE id=? AND is_deleted=0', [id]);
    if (!cur) throw new BizException(Code.PARAM_ERROR, '会员类别不存在');
    const name = String(body?.name ?? '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '类别名称不能为空');
    if (name.length > 50) throw new BizException(Code.PARAM_ERROR, '类别名称最多 50 个字');
    if (await this.db.one<any>('SELECT id FROM member_category WHERE name=? AND id<>? AND is_deleted=0', [name, id])) {
      throw new BizException(Code.PARAM_ERROR, '类别名称已存在');
    }
    const code = String(body?.code ?? '').trim() || cur.code;
    if (code !== cur.code) {
      if (await this.db.one<any>('SELECT id FROM member_category WHERE code=? AND id<>?', [code, id])) {
        throw new BizException(Code.PARAM_ERROR, '类别编码已被占用');
      }
    }
    const cardTypes = this.normalizeCardTypes(body?.cardTypes);
    if (!cardTypes.length) throw new BizException(Code.PARAM_ERROR, '请至少选择一种卡类型');
    await this.db.update('member_category', id, {
      code,
      name,
      ...this.benefitFields(body),
      card_types: cardTypes.join(','),
      remark: String(body?.remark ?? '').trim() || null,
      status: Number(body?.status) === 0 ? 0 : 1,
      sort: Number(body?.sort) || 0,
    });
    return { id };
  }

  /**
   * 权益字段统一校验：会员类型 / 积分 / 储值 / 优惠方式（价格 or 折扣）/ 适用范围。
   * 优惠方式：1 价格优惠 → price_level 1/2/3 对应商品会员价一/二/三；
   *          2 折扣优惠 → discount_rate 按百分数存（85 = 8.5 折）。
   */
  private benefitFields(body: any) {
    const memberType = [1, 2, 3].includes(Number(body?.memberType)) ? Number(body.memberType) : 1;
    const allowDiscount = body?.allowDiscount ? 1 : 0;
    let discountType = Number(body?.discountType);
    if (!allowDiscount) discountType = 0;
    if (![0, 1, 2].includes(discountType)) discountType = 0;
    const priceLevel = [1, 2, 3].includes(Number(body?.priceLevel)) ? Number(body.priceLevel) : 1;
    let discountRate = Number(body?.discountRate);
    if (discountType === 2) {
      if (!Number.isFinite(discountRate) || discountRate <= 0 || discountRate >= 100) {
        throw new BizException(Code.PARAM_ERROR, '折扣优惠需填写 0~100 之间的折扣率（如 85 表示 8.5 折）');
      }
      discountRate = Math.round(discountRate * 100) / 100;
    } else {
      discountRate = 100;
    }
    if (discountType === 1 && priceLevel === 0) {
      throw new BizException(Code.PARAM_ERROR, '请选择价格优惠使用的会员价档位');
    }
    const scopeType = Number(body?.scopeType) === 2 ? 2 : 1;
    const scopeStoreIds = scopeType === 2
      ? (Array.isArray(body?.scopeStoreIds) ? body.scopeStoreIds : String(body?.scopeStoreIds ?? '').split(','))
        .map((x: any) => Number(x)).filter((n: number) => n > 0)
      : [];
    if (scopeType === 2 && !scopeStoreIds.length) {
      throw new BizException(Code.PARAM_ERROR, '适用范围选择「指定机构」时，至少要勾选一个机构');
    }
    const pointsThreshold = Math.max(0, Number(body?.pointsThreshold) || 0);
    return {
      member_type: memberType,
      allow_discount: allowDiscount,
      allow_points: body?.allowPoints ? 1 : 0,
      allow_stored_value: body?.allowStoredValue ? 1 : 0,
      discount_type: discountType,
      price_level: priceLevel,
      discount_rate: discountRate,
      scope_type: scopeType,
      scope_store_ids: scopeStoreIds.join(','),
      points_threshold: Math.round(pointsThreshold * 100) / 100,
      ...this.memberDayFields(body),
    };
  }

  /**
   * 会员日：这一套会员类别每周 / 每月哪几天算会员日，会员日折扣多少、积分几倍。
   * 会员日折扣留空（0）就沿用日常折扣；积分倍数留 1 就走积分规则自己的会员日倍数。
   */
  private memberDayFields(body: any) {
    const enabled = body?.memberDayEnabled ? 1 : 0;
    const weekdays = enabled
      ? (Array.isArray(body?.memberDayWeekdays) ? body.memberDayWeekdays : String(body?.memberDayWeekdays ?? '').split(','))
        .map((x: any) => Number(x)).filter((n: number) => Number.isInteger(n) && n >= 1 && n <= 7)
      : [];
    const monthdays = enabled
      ? (Array.isArray(body?.memberDayMonthdays) ? body.memberDayMonthdays : String(body?.memberDayMonthdays ?? '').split(','))
        .map((x: any) => Number(x)).filter((n: number) => Number.isInteger(n) && n >= 1 && n <= 31)
      : [];
    if (enabled && !weekdays.length && !monthdays.length) {
      throw new BizException(Code.PARAM_ERROR, '开启会员日后，至少选一个「每周几」或填一个「每月几号」');
    }
    let dayDiscount = Number(body?.memberDayDiscount);
    if (!Number.isFinite(dayDiscount) || dayDiscount < 0) dayDiscount = 0;
    if (dayDiscount >= 100) throw new BizException(Code.PARAM_ERROR, '会员日折扣率要小于 100（85 表示 8.5 折）');
    const dayLevel = [0, 1, 2, 3].includes(Number(body?.memberDayPriceLevel))
      ? Number(body?.memberDayPriceLevel) : 0;
    let dayMultiple = Number(body?.memberDayPointsMultiple);
    if (!Number.isFinite(dayMultiple) || dayMultiple <= 0) dayMultiple = 1;
    if (dayMultiple > 99) throw new BizException(Code.PARAM_ERROR, '会员日积分倍数最大 99');
    return {
      member_day_enabled: enabled,
      member_day_weekdays: [...new Set(weekdays)].sort((a: number, b: number) => a - b).join(','),
      member_day_monthdays: [...new Set(monthdays)].sort((a: number, b: number) => a - b).join(','),
      member_day_discount: Math.round(dayDiscount * 100) / 100,
      member_day_price_level: dayLevel,
      member_day_points_multiple: Math.round(dayMultiple * 100) / 100,
    };
  }

  async setStatus(id: number, status: number) {
    const cur = await this.db.one<any>('SELECT id FROM member_category WHERE id=? AND is_deleted=0', [id]);
    if (!cur) throw new BizException(Code.PARAM_ERROR, '会员类别不存在');
    await this.db.execute('UPDATE member_category SET status=? WHERE id=?', [status, id]);
    return { id, status };
  }

  async remove(id: number) {
    const cur = await this.db.one<any>('SELECT id FROM member_category WHERE id=? AND is_deleted=0', [id]);
    if (!cur) throw new BizException(Code.PARAM_ERROR, '会员类别不存在');
    const used = await this.db.one<any>(
      'SELECT COUNT(*) c FROM member WHERE member_category_id=? AND is_deleted=0', [id]);
    if (Number(used?.c || 0) > 0) {
      throw new BizException(Code.PARAM_ERROR, `该类别下还有 ${used.c} 个会员，不能删除，可改成停用`);
    }
    await this.db.execute('UPDATE member_category SET is_deleted=1 WHERE id=?', [id]);
    return { id };
  }

  /** 编码：手填优先（校验不重复），不填按 MC001、MC002 顺延 */
  private async pickCode(input: string) {
    if (input) {
      if (!/^[A-Za-z0-9_-]{1,20}$/.test(input)) throw new BizException(Code.PARAM_ERROR, '类别编码只能是 1-20 位字母、数字、_ 或 -');
      if (await this.db.one<any>('SELECT id FROM member_category WHERE code=?', [input])) {
        throw new BizException(Code.PARAM_ERROR, '类别编码已被占用');
      }
      return input;
    }
    const rows = await this.db.query<any[]>("SELECT code FROM member_category WHERE code LIKE 'MC%'");
    let max = 0;
    rows.forEach((r) => {
      const m = String(r.code || '').match(/^MC(\d+)$/);
      if (m) max = Math.max(max, Number(m[1]));
    });
    return `MC${String(max + 1).padStart(3, '0')}`;
  }

  private normalizeCardTypes(input: any): string[] {
    const arr = Array.isArray(input) ? input : String(input ?? '').split(',');
    return arr.map((x) => String(x).trim()).filter((x) => CARD_KEYS.includes(x));
  }

  private vo(r: any) {
    return {
      id: Number(r.id),
      code: r.code,
      name: r.name,
      memberType: Number(r.member_type) || 1,
      allowDiscount: Number(r.allow_discount) === 1,
      allowPoints: Number(r.allow_points) === 1,
      allowStoredValue: Number(r.allow_stored_value) === 1,
      discountType: Number(r.discount_type) || 0,
      priceLevel: Number(r.price_level) || 1,
      discountRate: Number(r.discount_rate) || 100,
      scopeType: Number(r.scope_type) || 1,
      scopeStoreIds: String(r.scope_store_ids || '').split(',').map((x) => Number(x)).filter((n) => n > 0),
      pointsThreshold: Number(r.points_threshold) || 0,
      memberDayEnabled: Number(r.member_day_enabled) === 1,
      memberDayWeekdays: String(r.member_day_weekdays || '').split(',').map((x) => Number(x)).filter((n) => n >= 1 && n <= 7),
      memberDayMonthdays: String(r.member_day_monthdays || '').split(',').map((x) => Number(x)).filter((n) => n >= 1 && n <= 31),
      memberDayDiscount: Number(r.member_day_discount) || 0,
      memberDayPriceLevel: Number(r.member_day_price_level) || 0,
      memberDayPointsMultiple: Number(r.member_day_points_multiple) || 1,
      /** 今天到底是不是会员日：列表上直接看出「今天生效的那几套」 */
      memberDayToday: memberDayOf(r),
      cardTypes: String(r.card_types || '').split(',').filter(Boolean),
      remark: r.remark ?? '',
      status: Number(r.status),
      sort: Number(r.sort || 0),
      memberCount: Number(r.member_count || 0),
    };
  }
}
