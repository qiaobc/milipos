import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService, DbLike } from '../../infra/db';
import { BizException, Code } from '../../common/result';
import { assertStoreAccess, currentStoreId } from '../../common/context';
import { memberDayOf } from '../../common/member-pricing';

/** 积分适用范围：与优惠券同一套语义，前端选择器可共用 */
export const POINT_SCOPES = [
  { value: 1, name: '全部商品' },
  { value: 2, name: '按品类' },
  { value: 3, name: '按品牌' },
  { value: 4, name: '指定商品' },
  { value: 5, name: '按供应商' },
];

const SCOPE_TABLE: Record<number, string> = {
  2: 'product_category', 3: 'brand', 4: 'product', 5: 'supplier',
};

/** 积分规则：获取规则（怎么给分）+ 抵现规则（多少分当 1 元） */
@Injectable()
export class PointsService {
  constructor(private db: DbService) {}

  // ==================== 获取规则 ====================

  async listRules(keyword?: string) {
    let sql = 'SELECT * FROM points_rule WHERE is_deleted=0';
    const params: any[] = [];
    if (keyword) { sql += ' AND name LIKE ?'; params.push(`%${keyword}%`); }
    sql += ' ORDER BY priority DESC, id DESC';
    const rows = await this.db.query<any[]>(sql, params);
    const withNames = await this.attachNames(rows);
    return { records: withNames.map((r) => this.ruleVo(r)), scopes: POINT_SCOPES };
  }

  async saveRule(id: number, body: any) {
    const name = String(body?.name ?? '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '规则名称不能为空');
    if (name.length > 30) throw new BizException(Code.PARAM_ERROR, '规则名称最多 30 个字');
    const scopeType = [1, 2, 3, 4, 5].includes(Number(body?.scopeType)) ? Number(body.scopeType) : 1;
    const scopeIds = scopeType === 1 ? [] : this.ids(body?.scopeIds);
    if (scopeType !== 1 && !scopeIds.length) {
      throw new BizException(Code.PARAM_ERROR, '选择「按品类/品牌/商品/供应商」时，至少要选一项范围');
    }
    const earnMode = Number(body?.earnMode) === 2 ? 2 : 1;
    const earnRate = Number(body?.earnRate);
    if (!Number.isFinite(earnRate) || earnRate < 0) {
      throw new BizException(Code.PARAM_ERROR, '积分值要填 0 或正数');
    }
    if (earnRate > 9999) throw new BizException(Code.PARAM_ERROR, '积分值过大，请检查');
    let multiple = Number(body?.earnMultiple);
    if (!Number.isFinite(multiple) || multiple <= 0) multiple = 1;
    if (multiple > 99) throw new BizException(Code.PARAM_ERROR, '积分倍数最大 99');
    const dayType = [0, 1, 2].includes(Number(body?.dayType)) ? Number(body.dayType) : 0;
    let weekdays = '';
    let startDate: string | null = null;
    let endDate: string | null = null;
    if (dayType === 1) {
      const list = (Array.isArray(body?.weekdays) ? body.weekdays : String(body?.weekdays ?? '').split(','))
        .map((x: any) => Number(x)).filter((n: number) => n >= 1 && n <= 7);
      if (!list.length) throw new BizException(Code.PARAM_ERROR, '会员日请至少勾选一个星期');
      weekdays = [...new Set(list)].sort().join(',');
    } else if (dayType === 2) {
      startDate = this.dateStr(body?.startDate);
      endDate = this.dateStr(body?.endDate);
      if (!startDate || !endDate) throw new BizException(Code.PARAM_ERROR, '请填写积分生效的开始与结束日期');
      if (startDate > endDate) throw new BizException(Code.PARAM_ERROR, '开始日期不能晚于结束日期');
    }
    const storeScope = Number(body?.storeScope) === 2 ? 2 : 1;
    const storeIds = storeScope === 2 ? this.ids(body?.storeIds) : [];
    if (storeScope === 2 && !storeIds.length) {
      throw new BizException(Code.PARAM_ERROR, '指定门店时至少选一个门店');
    }
    // 适用门店来自报文：门店账号把积分规则挂到别店，规矩会按别店结算，逐个过门店范围
    storeIds.forEach((n: number) => assertStoreAccess(n));
    const fields = {
      store_scope: storeScope,
      store_ids: storeIds.join(','),
      name,
      member_category_ids: this.ids(body?.memberCategoryIds).join(','),
      scope_type: scopeType,
      scope_ids: scopeIds.join(','),
      earn_mode: earnMode,
      earn_rate: Math.round(earnRate * 10000) / 10000,
      earn_multiple: Math.round(multiple * 100) / 100,
      day_type: dayType,
      weekdays,
      start_date: startDate,
      end_date: endDate,
      min_amount: Math.max(0, Math.round((Number(body?.minAmount) || 0) * 100) / 100),
      no_points: body?.noPoints ? 1 : 0,
      priority: Math.max(0, Math.min(9999, Number(body?.priority) || 100)),
      status: Number(body?.status) === 0 ? 0 : 1,
      remark: String(body?.remark ?? '').trim().slice(0, 200),
      updated_at: new Date(),
    };
    if (id) {
      const cur = await this.db.one<any>('SELECT id FROM points_rule WHERE id=? AND is_deleted=0', [id]);
      if (!cur) throw new BizException(Code.PARAM_ERROR, '积分规则不存在');
      await this.db.update('points_rule', id, fields);
      return { id };
    }
    const newId = await this.db.insert('points_rule', { ...fields, created_at: new Date() });
    return { id: newId };
  }

  async setRuleStatus(id: number, status: number) {
    await this.db.execute('UPDATE points_rule SET status=?, updated_at=NOW() WHERE id=? AND is_deleted=0', [status, id]);
    return { id, status };
  }

  async removeRule(id: number) {
    await this.db.execute('UPDATE points_rule SET is_deleted=1, updated_at=NOW() WHERE id=?', [id]);
    return { id };
  }

  // ==================== 抵现规则 ====================

  async listDeduct() {
    const rows = await this.db.query<any[]>(
      'SELECT * FROM points_deduct_rule WHERE is_deleted=0 ORDER BY priority DESC, id DESC');
    const catIds = new Set<number>();
    rows.forEach((r) => this.ids(r.member_category_ids).forEach((x) => catIds.add(x)));
    const catMap = await this.categoryMap([...catIds]);
    return {
      records: rows.map((r) => this.deductVo(r, catMap)),
      globalPointsPerYuan: await this.globalPointsPerYuan(),
    };
  }

  async saveDeduct(id: number, body: any) {
    const name = String(body?.name ?? '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '规则名称不能为空');
    if (name.length > 30) throw new BizException(Code.PARAM_ERROR, '规则名称最多 30 个字');
    const perYuan = Number(body?.pointsPerYuan);
    if (!Number.isFinite(perYuan) || perYuan <= 0) {
      throw new BizException(Code.PARAM_ERROR, '「多少积分抵 1 元」要填大于 0 的整数');
    }
    if (perYuan > 1000000) throw new BizException(Code.PARAM_ERROR, '兑换比例过大，请检查');
    const minPoints = Math.max(0, Math.floor(Number(body?.minPoints) || 0));
    let maxRatio = Number(body?.maxRatio);
    if (!Number.isFinite(maxRatio) || maxRatio <= 0 || maxRatio > 100) maxRatio = 100;
    const maxAmount = Math.max(0, Math.round((Number(body?.maxAmount) || 0) * 100) / 100);
    const storeScope = Number(body?.storeScope) === 2 ? 2 : 1;
    const storeIds = storeScope === 2 ? this.ids(body?.storeIds) : [];
    if (storeScope === 2 && !storeIds.length) {
      throw new BizException(Code.PARAM_ERROR, '指定门店时至少选一个门店');
    }
    // 适用门店来自报文：门店账号把积分规则挂到别店，规矩会按别店结算，逐个过门店范围
    storeIds.forEach((n: number) => assertStoreAccess(n));
    const fields = {
      store_scope: storeScope,
      store_ids: storeIds.join(','),
      name,
      member_category_ids: this.ids(body?.memberCategoryIds).join(','),
      points_per_yuan: Math.round(perYuan),
      min_points: minPoints,
      max_ratio: Math.round(maxRatio * 100) / 100,
      max_amount: maxAmount,
      priority: Math.max(0, Math.min(9999, Number(body?.priority) || 100)),
      status: Number(body?.status) === 0 ? 0 : 1,
      remark: String(body?.remark ?? '').trim().slice(0, 200),
      updated_at: new Date(),
    };
    if (id) {
      const cur = await this.db.one<any>('SELECT id FROM points_deduct_rule WHERE id=? AND is_deleted=0', [id]);
      if (!cur) throw new BizException(Code.PARAM_ERROR, '抵现规则不存在');
      await this.db.update('points_deduct_rule', id, fields);
      return { id };
    }
    const newId = await this.db.insert('points_deduct_rule', { ...fields, created_at: new Date() });
    return { id: newId };
  }

  async setDeductStatus(id: number, status: number) {
    await this.db.execute('UPDATE points_deduct_rule SET status=?, updated_at=NOW() WHERE id=? AND is_deleted=0', [status, id]);
    return { id, status };
  }

  async removeDeduct(id: number) {
    await this.db.execute('UPDATE points_deduct_rule SET is_deleted=1, updated_at=NOW() WHERE id=?', [id]);
    return { id };
  }

  // ==================== 名称回填 ====================

  async scopeNames(scopeType: number, ids: string) {
    const list = this.ids(ids);
    if (!list.length) return { records: [] };
    const table = SCOPE_TABLE[Number(scopeType)];
    if (!table) return { records: [] };
    const rows = await this.db.query<any[]>(
      `SELECT id, name FROM ${table} WHERE id IN (${list.map(() => '?').join(',')})`, list);
    return { records: rows.map((r) => ({ id: Number(r.id), name: r.name })) };
  }

  // ==================== 收银台 ====================

  /** 收银台识别会员后取：可用积分、抵现规则、今日会员日倍数 */
  async posContext(memberId: number, dbLike?: DbLike) {
    const db: DbLike = (dbLike ?? this.db) as DbLike;
    const member = await db.one<any>(
      'SELECT id,name,card_no,points,member_category_id FROM member WHERE id=? AND is_deleted=0', [memberId]);
    if (!member) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
    const storeId = currentStoreId();
    const catId = Number(member.member_category_id) || 0;
    const deduct = await this.resolveDeduct(storeId, catId, db);
    const ruleDay = await this.todayMemberDay(storeId, catId, db);
    const catDay = await this.categoryMemberDay(catId, db);
    // 统一口径：积分规则的会员日倍数和会员类别的会员日倍数取较大的那个（不叠乘）
    const multiple = Math.max(1, Number(ruleDay.multiple) || 1, Number(catDay.pointsMultiple) || 1);
    return {
      memberId: Number(member.id),
      memberName: member.name,
      points: Number(member.points) || 0,
      deduct,
      memberDay: {
        isMemberDay: !!ruleDay.isMemberDay || !!catDay.active,
        multiple,
        ruleName: catDay.active ? catDay.label : ruleDay.ruleName,
        // 会员类别侧的会员日：收银台据此提示「今天 8.8 折」
        category: catDay,
      },
    };
  }

  /** 会员类别上的会员日（1.22.0）：今天是否命中、折扣多少、积分几倍 */
  private async categoryMemberDay(memberCategoryId: number, dbLike?: DbLike) {
    if (!memberCategoryId) return { enabled: false, active: false, label: '', discountRate: 0, priceLevel: 0, pointsMultiple: 1 };
    const db: DbLike = (dbLike ?? this.db) as DbLike;
    const row = await db.one<any>(
      `SELECT member_day_enabled, member_day_weekdays, member_day_monthdays,
              member_day_discount, member_day_price_level, member_day_points_multiple
         FROM member_category WHERE id=? AND is_deleted=0`, [memberCategoryId]);
    return memberDayOf(row);
  }

  /** 命中当前门店 + 会员卡的抵现规则；没有配置就回退系统默认 1 分抵 0.01 元 */
  async resolveDeduct(storeId: number, memberCategoryId: number, dbLike?: DbLike) {
    const db: DbLike = (dbLike ?? this.db) as DbLike;
    const rows = await db.query<any[]>(
      'SELECT * FROM points_deduct_rule WHERE is_deleted=0 AND status=1 ORDER BY priority DESC, id DESC');
    const hit = (rows as any[]).find((r) => this.storeOk(r, storeId) && this.categoryOk(r, memberCategoryId));
    if (hit) {
      return {
        ruleId: Number(hit.id),
        name: hit.name,
        pointsPerYuan: Math.max(1, Number(hit.points_per_yuan) || 100),
        minPoints: Number(hit.min_points) || 0,
        maxRatio: Number(hit.max_ratio) || 100,
        maxAmount: Number(hit.max_amount) || 0,
        isDefault: false,
      };
    }
    const perYuan = await this.globalPointsPerYuan(db);
    return {
      ruleId: 0, name: '系统默认', pointsPerYuan: perYuan,
      minPoints: 0, maxRatio: 100, maxAmount: 0, isDefault: true,
    };
  }

  /** 今天是不是会员日（有命中规则且倍数 > 1），用于收银台提示 */
  private async todayMemberDay(storeId: number, memberCategoryId: number, dbLike?: DbLike) {
    const db: DbLike = (dbLike ?? this.db) as DbLike;
    const rows = await db.query<any[]>(
      'SELECT name,earn_multiple,day_type FROM points_rule WHERE is_deleted=0 AND status=1 AND day_type<>0 ORDER BY priority DESC, id DESC');
    const hit = (rows as any[]).find((r) =>
      this.storeOk(r, storeId) && this.categoryOk(r, memberCategoryId) && this.dayOk(r)
      && Number(r.earn_multiple) > 1 && Number(r.no_points) !== 1);
    if (!hit) return { isMemberDay: false, multiple: 1, ruleName: '' };
    return { isMemberDay: true, multiple: Number(hit.earn_multiple), ruleName: hit.name };
  }

  /**
   * 结算时算本单应得积分：逐行按规则匹配（优先级高者先），
   * 会员日倍数、排除项、商品「不参与积分」都在这里生效；没有规则的老数据仍按系统比例 1 元 1 分。
   */
  async earnForOrder(dbLike: DbLike, order: any) {
    const db: DbLike = (dbLike ?? this.db) as DbLike;
    const items = await db.query<any[]>(
      `SELECT i.product_id, i.qty, i.subtotal, i.product_name,
              p.category_id, p.brand_id, p.supplier_id, p.allow_points
         FROM sales_order_item i LEFT JOIN product p ON p.id=i.product_id
        WHERE i.order_id=?`, [order.id]);
    if (!items.length) return { points: 0, details: [] };
    const goodsTotal = items.reduce((s: Decimal, i: any) => s.plus(new Decimal(i.subtotal ?? 0)), new Decimal(0));
    // 按实付折算行金额：券 / 积分抵现把应收压低了，积分就按折后金额算，避免"抵现完再接一次积分"套利
    let factor = new Decimal(1);
    if (goodsTotal.gt(0) && order.payable_amount !== undefined && order.payable_amount !== null) {
      const payable = new Decimal(order.payable_amount);
      if (payable.lt(goodsTotal)) factor = payable.div(goodsTotal);
    }
    const effectiveTotal = goodsTotal.mul(factor);

    let categoryId = 0;
    if (order.member_id) {
      const m = await db.one<any>('SELECT member_category_id FROM member WHERE id=?', [order.member_id]);
      categoryId = Number(m?.member_category_id) || 0;
    }
    const storeId = Number(order.store_id) || currentStoreId();
    const rules = await this.activeRules(db, storeId, categoryId, effectiveTotal);
    const baseRate = new Decimal(await this.configNumber('points_earn_rate', '1', db));
    // 会员类别上的会员日（1.22.0）：今天命中就整单按类别的会员日倍数加，和积分规则的会员日倍数取较大的那个
    const catDay = await this.categoryMemberDay(categoryId, db);
    const dayMultiple = catDay.active ? Math.max(1, Number(catDay.pointsMultiple) || 1) : 1;

    let total = new Decimal(0);
    const details: any[] = [];
    for (const it of items) {
      const subtotal = new Decimal(it.subtotal ?? 0).mul(factor);
      if (Number(it.allow_points) === 0) {
        details.push({ productId: Number(it.product_id), name: it.product_name, points: 0, rule: '商品不参与积分' });
        continue;
      }
      const hit = rules.find((r) => this.scopeHit(r, it));
      if (hit && Number(hit.no_points) === 1) {
        details.push({ productId: Number(it.product_id), name: it.product_name, points: 0, rule: `${hit.name}（不积分）` });
        continue;
      }
      let points: Decimal;
      if (hit) {
        const rate = new Decimal(hit.earn_rate ?? 0);
        points = Number(hit.earn_mode) === 2
          ? new Decimal(it.qty ?? 0).mul(rate).mul(factor)
          : subtotal.mul(rate);
      } else {
        points = subtotal.mul(baseRate);
      }
      // 倍数只乘一次：规则的倍数和会员类别的会员日倍数不叠乘，取大的那个
      const multiple = Math.max(1, hit ? Number(hit.earn_multiple ?? 1) : 1, dayMultiple);
      points = points.mul(new Decimal(multiple));
      total = total.plus(points);
      details.push({
        productId: Number(it.product_id), name: it.product_name,
        points: points.toDecimalPlaces(2).toNumber(),
        rule: [hit ? hit.name : '系统默认', multiple > 1 ? `×${multiple}` : ''].filter(Boolean).join(' '),
      });
    }
    return { points: total.floor().toNumber(), details, memberDay: catDay };
  }

  /** 当前有效规则（门店 + 会员卡 + 会员日 + 起积金额），优先级从高到低 */
  private async activeRules(db: DbLike, storeId: number, memberCategoryId: number, goodsTotal: Decimal) {
    const rows = await db.query<any[]>(
      'SELECT * FROM points_rule WHERE is_deleted=0 AND status=1 ORDER BY priority DESC, id DESC');
    return (rows as any[]).filter((r) =>
      this.storeOk(r, storeId)
      && this.categoryOk(r, memberCategoryId)
      && this.dayOk(r)
      && goodsTotal.gte(new Decimal(r.min_amount ?? 0)));
  }

  private storeOk(r: any, storeId: number) {
    if (Number(r.store_scope) !== 2) return true;
    return this.ids(r.store_ids).includes(Number(storeId));
  }

  private categoryOk(r: any, memberCategoryId: number) {
    const ids = this.ids(r.member_category_ids);
    if (!ids.length) return true;
    return ids.includes(Number(memberCategoryId));
  }

  private dayOk(r: any, now = new Date()) {
    const type = Number(r.day_type);
    if (type === 0) return true;
    if (type === 1) {
      const wd = ((now.getDay() + 6) % 7) + 1; // 1=周一 … 7=周日
      return this.ids(r.weekdays).includes(wd);
    }
    if (type === 2) {
      const today = this.dateStr(now);
      const start = this.dateStr(r.start_date);
      const end = this.dateStr(r.end_date);
      if (!start || !end || !today) return false;
      return today >= start && today <= end;
    }
    return false;
  }

  private scopeHit(r: any, item: any) {
    const type = Number(r.scope_type);
    if (type === 1) return true;
    const ids = this.ids(r.scope_ids);
    if (!ids.length) return false;
    if (type === 2) return ids.includes(Number(item.category_id));
    if (type === 3) return ids.includes(Number(item.brand_id));
    if (type === 4) return ids.includes(Number(item.product_id));
    if (type === 5) return ids.includes(Number(item.supplier_id));
    return false;
  }

  // ==================== 小工具 ====================

  private async globalPointsPerYuan(dbLike?: DbLike) {
    const rate = await this.configNumber('points_deduct_rate', '0.01', dbLike);
    const r = Number(rate) || 0.01;
    return Math.max(1, Math.round(1 / r));
  }

  private async configNumber(key: string, fallback: string, dbLike?: DbLike) {
    const db: DbLike = (dbLike ?? this.db) as DbLike;
    const row = await db.one<any>('SELECT config_value FROM sys_config WHERE config_key=?', [key]);
    const v = Number(row?.config_value);
    return Number.isFinite(v) ? v : Number(fallback);
  }

  private ids(input: any): number[] {
    const arr = Array.isArray(input) ? input : String(input ?? '').split(',');
    return [...new Set(arr.map((x) => Number(x)).filter((n) => n > 0))];
  }

  private dateStr(v: any): string | null {
    if (!v) return null;
    if (v instanceof Date) {
      const p = (n: number) => String(n).padStart(2, '0');
      return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
    }
    const s = String(v).trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
  }

  private async categoryMap(ids: number[]) {
    const map = new Map<number, string>();
    if (!ids.length) return map;
    const rows = await this.db.query<any[]>(
      `SELECT id,name FROM member_category WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
    rows.forEach((r) => map.set(Number(r.id), r.name));
    return map;
  }

  private async attachNames(rows: any[]) {
    const need: Record<number, Set<number>> = {};
    const catIds = new Set<number>();
    rows.forEach((r) => {
      const t = Number(r.scope_type);
      if (t >= 2 && t <= 5) {
        need[t] = need[t] || new Set<number>();
        this.ids(r.scope_ids).forEach((id) => need[t].add(id));
      }
      this.ids(r.member_category_ids).forEach((id) => catIds.add(id));
    });
    const maps: Record<number, Map<number, string>> = {};
    for (const key of Object.keys(need)) {
      const t = Number(key);
      const idList = [...need[t]];
      const table = SCOPE_TABLE[t];
      const map = new Map<number, string>();
      if (table && idList.length) {
        const rs = await this.db.query<any[]>(
          `SELECT id,name FROM ${table} WHERE id IN (${idList.map(() => '?').join(',')})`, idList);
        rs.forEach((x) => map.set(Number(x.id), x.name));
      }
      maps[t] = map;
    }
    const catMap = await this.categoryMap([...catIds]);
    return rows.map((r) => {
      const t = Number(r.scope_type);
      const names = t >= 2 && t <= 5
        ? this.ids(r.scope_ids).map((id) => maps[t]?.get(id) ?? `#${id}`)
        : [];
      return {
        ...r,
        scopeNames: names,
        memberCategoryNames: this.ids(r.member_category_ids).map((id) => catMap.get(id) ?? `#${id}`),
      };
    });
  }

  private ruleVo(r: any) {
    return {
      id: Number(r.id),
      name: r.name,
      scopeType: Number(r.scope_type) || 1,
      scopeIds: this.ids(r.scope_ids),
      scopeNames: r.scopeNames ?? [],
      memberCategoryIds: this.ids(r.member_category_ids),
      memberCategoryNames: r.memberCategoryNames ?? [],
      earnMode: Number(r.earn_mode) || 1,
      earnRate: Number(r.earn_rate) || 0,
      earnMultiple: Number(r.earn_multiple) || 1,
      dayType: Number(r.day_type) || 0,
      weekdays: this.ids(r.weekdays),
      startDate: this.dateStr(r.start_date),
      endDate: this.dateStr(r.end_date),
      minAmount: Number(r.min_amount) || 0,
      noPoints: Number(r.no_points) === 1,
      priority: Number(r.priority) || 0,
      status: Number(r.status),
      storeScope: Number(r.store_scope) || 1,
      storeIds: this.ids(r.store_ids),
      remark: r.remark ?? '',
      createdAt: r.created_at ?? null,
    };
  }

  private deductVo(r: any, catMap: Map<number, string>) {
    return {
      id: Number(r.id),
      name: r.name,
      pointsPerYuan: Number(r.points_per_yuan) || 100,
      minPoints: Number(r.min_points) || 0,
      maxRatio: Number(r.max_ratio) || 100,
      maxAmount: Number(r.max_amount) || 0,
      priority: Number(r.priority) || 0,
      status: Number(r.status),
      storeScope: Number(r.store_scope) || 1,
      storeIds: this.ids(r.store_ids),
      memberCategoryIds: this.ids(r.member_category_ids),
      memberCategoryNames: this.ids(r.member_category_ids).map((id) => catMap.get(id) ?? `#${id}`),
      remark: r.remark ?? '',
    };
  }
}



