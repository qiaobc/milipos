import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService, DbLike } from '../../infra/db';
import { assertStoreAccess, currentStoreId, currentUser, requirePerm } from '../../common/context';
import { BizException, Code } from '../../common/result';
// 券面条码（Code128）在服务端出图：打印页是 window.open 的静态文档，拿不到登录头
// eslint-disable-next-line @typescript-eslint/no-var-requires
const bwipjs = require('bwip-js');
import { loadMemberPricePolicy } from '../../common/member-pricing';
// 门店价口径：券试算、兑换券带出的商品价格也要先套门店价，否则调价后券按档案旧价算钱（1.53.2）
import { applyStorePrices } from '../../common/store-price';

/** 券种：决定怎么优惠 */
export const COUPON_TYPES = [
  { value: 1, name: '代金券' },
  { value: 2, name: '单品券' },
  { value: 3, name: '折扣券' },
  { value: 4, name: '兑换券' },
];
/** 适用范围：决定哪些商品能用 */
export const COUPON_SCOPES = [
  { value: 1, name: '全场' },
  { value: 2, name: '按品类' },
  { value: 3, name: '按品牌' },
  { value: 4, name: '指定商品' },
  { value: 5, name: '按供应商' },
];
export const INSTANCE_STATUS = [
  { value: 1, name: '未使用' },
  { value: 2, name: '已使用' },
  { value: 3, name: '已过期' },
  { value: 4, name: '已作废' },
];

/** 一笔订单里可用券的一行商品（价格已经是成交价，券在成交价基础上再减） */
export interface CouponLine {
  productId: number;
  categoryId?: number | null;
  brandId?: number | null;
  supplierId?: number | null;
  qty: number;
  amount: Decimal;      // 该行金额
}

export interface CouponQuote {
  couponId: number;
  couponName: string;
  type: number;
  scopeType: number;
  discount: Decimal;    // 券抵扣金额
  eligible: Decimal;    // 参与券计算的金额
  detail: string;       // 给收银台/小票看的说明
}

/**
 * 优惠券：两条完全不同的链路，共用本服务但不要混用。
 *
 *  - 会员券（coupon_instance）：后台发券到会员券包，顾客在 H5 券包出示券码，
 *    收银台扫码核销；核销入口是 markUsed / resolveForOrder（按会员+订单校验）。
 *  - 纸质券（coupon_code 券码池）：8~12 位纯数字，券面印条码，人工核销，
 *    走 genCodes / lookupByCode / markUsedByCode；作废按单张或整批。
 * 主要表：coupon（券模板）、coupon_instance（会员持有）、coupon_code（纸质券码池）。
 * 注意：券码图片一律由服务端生成（qrcode + bwip-js），别在前端拼字符串。
 */
@Injectable()
export class CouponService {
  constructor(private db: DbService) {}

  /** 券模板列表：带发放量/已用数，一眼看清每张券的消耗 */
  async list(keyword?: string, status?: string) {
    const params: any[] = [];
    let where = ' WHERE c.is_deleted=0';
    if (keyword) { where += ' AND (c.name LIKE ? OR c.code LIKE ?)'; params.push(`%${keyword}%`, `%${keyword}%`); }
    if (status === '0' || status === '1') { where += ' AND c.status=?'; params.push(Number(status)); }
    const rows = await this.db.query<any[]>(
      `SELECT c.*,
              (SELECT COUNT(*) FROM coupon_instance i WHERE i.coupon_id=c.id) issued,
              (SELECT COUNT(*) FROM coupon_instance i WHERE i.coupon_id=c.id AND i.status=2) used_cnt,
              (SELECT COUNT(*) FROM coupon_instance i WHERE i.coupon_id=c.id AND i.status=1) unused_cnt,
              (SELECT COUNT(*) FROM coupon_code k WHERE k.coupon_id=c.id) code_total,
              (SELECT COUNT(*) FROM coupon_code k WHERE k.coupon_id=c.id AND k.status=2) code_used
         FROM coupon c${where}
        ORDER BY c.status DESC, c.id DESC`, params);
    return {
      records: rows.map((r) => this.vo(r)),
      types: COUPON_TYPES, scopes: COUPON_SCOPES, instanceStatus: INSTANCE_STATUS,
    };
  }

  async create(body: any) {
    const data = await this.normalize(body);
    data.code = await this.pickCode(String(body?.code ?? '').trim());
    data.store_id = 0;
    data.created_at = new Date();
    data.updated_at = new Date();
    const id = await this.db.insert('coupon', data);
    return { id, code: data.code };
  }

  async update(id: number, body: any) {
    const cur = await this.db.one<any>('SELECT * FROM coupon WHERE id=? AND is_deleted=0', [id]);
    if (!cur) throw new BizException(Code.PARAM_ERROR, '优惠券不存在');
    const data = await this.normalize(body);
    const code = String(body?.code ?? '').trim() || cur.code;
    if (code !== cur.code) {
      if (await this.db.one<any>('SELECT id FROM coupon WHERE code=? AND id<>?', [code, id])) {
        throw new BizException(Code.PARAM_ERROR, '券编码已被占用');
      }
    }
    data.code = code;
    data.updated_at = new Date();
    await this.db.update('coupon', id, data);
    return { id };
  }

  async setStatus(id: number, status: number) {
    const cur = await this.db.one<any>('SELECT id FROM coupon WHERE id=? AND is_deleted=0', [id]);
    if (!cur) throw new BizException(Code.PARAM_ERROR, '优惠券不存在');
    await this.db.execute('UPDATE coupon SET status=? WHERE id=?', [status === 1 ? 1 : 0, id]);
    return { id, status: status === 1 ? 1 : 0 };
  }

  async remove(id: number) {
    const cur = await this.db.one<any>('SELECT * FROM coupon WHERE id=? AND is_deleted=0', [id]);
    if (!cur) throw new BizException(Code.PARAM_ERROR, '优惠券不存在');
    const used = await this.db.one<any>('SELECT COUNT(*) c FROM coupon_instance WHERE coupon_id=? AND status=2', [id]);
    if (Number(used?.c || 0) > 0) throw new BizException(Code.PARAM_ERROR, '已有会员使用过这张券，不能删除，可改成停用');
    await this.db.execute('UPDATE coupon SET is_deleted=1 WHERE id=?', [id]);
    // 没核销的券一并作废，避免会员手里还剩一张删掉的券
    await this.db.execute("UPDATE coupon_instance SET status=4, remark='券已删除作废' WHERE coupon_id=? AND status=1", [id]);
    return { id };
  }

  /**
   * 发券：支持三种方式
   *  - memberIds：指定会员，每人发 qty 张
   *  - memberCategoryId：按会员类别批量发（同类别全体现有会员）
   *  - all：全部有效会员
   */
  async issue(id: number, body: any) {
    const c = await this.db.one<any>('SELECT * FROM coupon WHERE id=? AND is_deleted=0', [id]);
    if (!c) throw new BizException(Code.PARAM_ERROR, '优惠券不存在');
    if (Number(c.status) !== 1) throw new BizException(Code.PARAM_ERROR, '优惠券已停用，不能发放');
    const qty = Math.max(1, Math.min(50, Number(body?.qty) || 1));
    const memberIds = await this.pickMembers(body);
    if (!memberIds.length) throw new BizException(Code.PARAM_ERROR, '没有符合条件的会员可发放');
    const storeId = currentStoreId();
    const results = { issued: 0, skipped: 0, members: memberIds.length };
    const now = new Date();
    for (const mid of memberIds) {
      // 每人限领 + 发放总量，都放服务端算，避免前端绕过
      if (Number(c.per_member_limit) > 0) {
        const held = await this.db.one<any>(
          'SELECT COUNT(*) n FROM coupon_instance WHERE coupon_id=? AND member_id=?', [id, mid]);
        const can = Number(c.per_member_limit) - Number(held?.n || 0);
        if (can <= 0) { results.skipped += 1; continue; }
        const give = Math.min(qty, can);
        const ok = await this.insertInstances(c, mid, give, now, storeId);
        results.issued += ok; if (ok < give) results.skipped += 1;
      } else {
        const ok = await this.insertInstances(c, mid, qty, now, storeId);
        results.issued += ok; if (ok < qty) results.skipped += 1;
      }
    }
    return results;
  }

  /** 券明细：谁领了、什么时候领、用在哪一单 */
  async instances(query: any) {
    const page = Math.max(1, Number(query?.page) || 1);
    const size = Math.min(200, Math.max(1, Number(query?.size) || 20));
    const where: string[] = [];
    const params: any[] = [];
    if (Number(query?.couponId) > 0) { where.push('i.coupon_id=?'); params.push(Number(query.couponId)); }
    if (query?.status !== undefined && query?.status !== '') { where.push('i.status=?'); params.push(Number(query.status)); }
    if (query?.keyword) {
      where.push('(i.code LIKE ? OR m.name LIKE ? OR m.phone LIKE ? OR c.name LIKE ?)');
      const k = `%${query.keyword}%`; params.push(k, k, k, k);
    }
    const w = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const total = (await this.db.one<any>(
      `SELECT COUNT(*) c FROM coupon_instance i LEFT JOIN coupon c ON c.id=i.coupon_id
         LEFT JOIN member m ON m.id=i.member_id${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT i.*, c.name coupon_name, c.coupon_type, m.name member_name, m.phone member_phone
         FROM coupon_instance i LEFT JOIN coupon c ON c.id=i.coupon_id
         LEFT JOIN member m ON m.id=i.member_id${w}
        ORDER BY i.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
    return {
      records: rows.map((r) => ({
        id: Number(r.id), couponId: Number(r.coupon_id), couponName: r.coupon_name,
        couponType: Number(r.coupon_type), code: r.code,
        memberId: r.member_id ? Number(r.member_id) : null,
        memberName: r.member_name || '', memberPhone: r.member_phone || '',
        status: Number(r.status), receivedAt: r.received_at, startAt: r.start_at,
        expireAt: r.expire_at, usedAt: r.used_at, orderNo: r.order_no || '',
      })),
      total: Number(total), page, size,
    };
  }

  /** 会员可用券：收银台识别会员后拉这个列表 */
  async memberCoupons(memberId: number) {
    const storeId = currentStoreId();
    if (!(memberId > 0)) return { records: [] };
    const rows = await this.db.query<any[]>(
      `SELECT i.*, c.name, c.coupon_type, c.scope_type, c.scope_ids, c.threshold_amount,
              c.face_value, c.discount_rate, c.max_discount, c.exchange_product_id, c.exchange_qty,
              c.stack_member, c.member_only, c.store_scope, c.store_ids, c.status cstatus
         FROM coupon_instance i JOIN coupon c ON c.id=i.coupon_id
        WHERE i.member_id=? AND i.status=1 AND c.is_deleted=0 AND c.status=1
        ORDER BY i.expire_at ASC, i.id ASC`, [memberId]);
    const now = Date.now();
    const records = rows.filter((r) => this.instanceUsable(r, now, storeId)).map((r) => ({
      instanceId: Number(r.id), code: r.code, couponId: Number(r.coupon_id), name: r.name,
      type: Number(r.coupon_type), scopeType: Number(r.scope_type),
      faceValue: Number(r.face_value || 0), threshold: Number(r.threshold_amount || 0),
      discountRate: Number(r.discount_rate || 100), maxDiscount: Number(r.max_discount || 0),
      exchangeProductId: r.exchange_product_id ? Number(r.exchange_product_id) : null,
      exchangeQty: Number(r.exchange_qty || 1),
      stackMember: Number(r.stack_member) === 1,
      expireAt: r.expire_at, label: this.labelOf(r),
    }));
    return { records };
  }

  /**
   * 试算：给收银台算「这张券能减多少」，order.service 开单时会用同一套逻辑重算。
   * lines：购物车行（成交价 × 数量）
   */
  quoteForInstance(instance: any, coupon: any, lines: CouponLine[], isMember: boolean, storeId: number, cap?: Decimal): CouponQuote | null {
    // cap：本单还能被券抵掉的剩余金额（多券叠加时由调用方传入）。
    // 以前每张券都按「整单原价」独立算，两张券叠一起就可能把应收算成负数。
    const capAmt = cap && cap.gt(0) ? cap : null;
    if (cap && cap.lte(0)) return null;
    const now = Date.now();
    if (!this.instanceUsable(instance, now, storeId)) return null;
    if (!this.couponUsable(coupon, now)) return null;
    if (Number(coupon.member_only) === 1 && !instance.member_id) return null;
    const scopeType = Number(coupon.scope_type) || 1;
    const scopeIds = String(coupon.scope_ids || '').split(',').map((x) => Number(x)).filter((n) => n > 0);
    const inScope = (l: CouponLine) => {
      if (scopeType === 1) return true;
      if (scopeType === 2) return l.categoryId != null && scopeIds.includes(Number(l.categoryId));
      if (scopeType === 3) return l.brandId != null && scopeIds.includes(Number(l.brandId));
      if (scopeType === 4) return scopeIds.includes(Number(l.productId));
      if (scopeType === 5) return l.supplierId != null && scopeIds.includes(Number(l.supplierId));
      return false;
    };
    const type = Number(coupon.coupon_type);
    const eligible = lines.filter(inScope).reduce((s, l) => s.add(l.amount), new Decimal(0));
    if (eligible.lte(0)) return null;
    // 兑换券：购物车里要有可兑换商品，且数量够，免的是该商品的金额
    if (type === 4) {
      const pid = Number(coupon.exchange_product_id || 0);
      const line = lines.find((l) => Number(l.productId) === pid);
      if (!line) return null;
      const qtyLimit = Math.min(Number(coupon.exchange_qty || 1), line.qty);
      if (qtyLimit <= 0) return null;
      const unit = line.amount.div(line.qty || 1);
      let discount = unit.mul(qtyLimit).toDecimalPlaces(2);
      if (capAmt && discount.gt(capAmt)) discount = capAmt;
      return {
        couponId: Number(coupon.id), couponName: coupon.name, type, scopeType,
        discount, eligible,
        detail: `兑换券：免「商品#${pid}」${qtyLimit} 件，减 ¥${discount.toFixed(2)}`,
      };
    }
    const threshold = new Decimal(coupon.threshold_amount || 0);
    if (eligible.lt(threshold)) return null;
    if (type === 3) {
      const rate = new Decimal(coupon.discount_rate || 100);
      if (!(rate.gt(0) && rate.lt(100))) return null;
      let discount = eligible.mul(new Decimal(100).minus(rate)).div(100).toDecimalPlaces(2);
      const cap = new Decimal(coupon.max_discount || 0);
      if (cap.gt(0) && discount.gt(cap)) discount = cap;
      if (capAmt && discount.gt(capAmt)) discount = capAmt;
      return {
        couponId: Number(coupon.id), couponName: coupon.name, type, scopeType, discount, eligible,
        detail: `${coupon.name}（${(rate.toNumber() / 10).toFixed(1)} 折）减 ¥${discount.toFixed(2)}`,
      };
    }
    // 代金券 / 单品券：直接减面额，不超过可用金额
    const face = new Decimal(coupon.face_value || 0);
    if (face.lte(0)) return null;
    let discount = Decimal.min(face, eligible).toDecimalPlaces(2);
    if (capAmt && discount.gt(capAmt)) discount = capAmt;
    return {
      couponId: Number(coupon.id), couponName: coupon.name, type, scopeType, discount, eligible,
      detail: `${coupon.name} 减 ¥${discount.toFixed(2)}`,
    };
  }

  /** 收银台试算接口：不需要开会单，先看能减多少 */
  async preview(body: any) {
    const instanceId = Number(body?.couponInstanceId) || 0;
    const items = Array.isArray(body?.items) ? body.items : [];
    if (!instanceId || !items.length) return { record: null };
    const row = await this.db.one<any>(
      `SELECT i.*, c.id cid, c.name, c.coupon_type, c.scope_type, c.scope_ids, c.threshold_amount,
              c.face_value, c.discount_rate, c.max_discount, c.exchange_product_id, c.exchange_qty,
              c.member_only, c.stack_member, c.store_scope, c.store_ids, c.status cstatus, c.is_deleted
         FROM coupon_instance i JOIN coupon c ON c.id=i.coupon_id WHERE i.id=?`, [instanceId]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '优惠券不存在');
    // 与开单同一口径：会员身上有会员价/会员折扣时，不可叠加的券直接不给用
    if (row.member_id && Number(row.stack_member) !== 1) {
      const policy = await loadMemberPricePolicy(this.db, Number(row.member_id));
      if (policy && Number(policy.mode) !== 0) {
        throw new BizException(Code.PARAM_ERROR, `「${row.name}」不能与会员优惠同享，换一张券或取消会员优惠`);
      }
    }
    const lines = await this.buildLines(items, this.db, currentStoreId());
    const quote = this.quoteForInstance(row, {
      ...row, id: row.cid, is_deleted: row.is_deleted,
    }, lines, !!row.member_id, currentStoreId());
    return { quote: quote ? { ...quote, discount: quote.discount.toNumber(), eligible: quote.eligible.toNumber() } : null };
  }

  /**
   * 开单核销：由 order.service 在事务里调用，返回抵扣金额；失败抛业务异常。
   * 这里只判「能不能用」，真正的 amounts 由调用方汇总。
   */
  async resolveForOrder(
    tx: DbLike, instanceId: number, memberId: number | null, lines: CouponLine[], storeId: number,
    memberBenefit = false,
    cap?: Decimal,
  ) {
    const row = await tx.one<any>(
      `SELECT i.*, c.id cid, c.name, c.coupon_type, c.scope_type, c.scope_ids, c.threshold_amount,
              c.face_value, c.discount_rate, c.max_discount, c.exchange_product_id, c.exchange_qty,
              c.member_only, c.stack_member, c.store_scope, c.store_ids, c.status cstatus, c.is_deleted
         FROM coupon_instance i JOIN coupon c ON c.id=i.coupon_id WHERE i.id=? FOR UPDATE`, [instanceId]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '优惠券不存在');
    if (Number(row.status) !== 1) throw new BizException(Code.PARAM_ERROR, '这张券已使用或已失效');
    if (row.member_id && Number(row.member_id) !== Number(memberId || 0)) {
      throw new BizException(Code.PARAM_ERROR, '这张券不属于当前会员');
    }
    // 不可与会员优惠同享：会员已经享受会员价/会员折扣时，这张券不能用
    if (memberBenefit && Number(row.stack_member) !== 1) {
      throw new BizException(Code.PARAM_ERROR, `「${row.name}」不能与会员优惠同享，请先取消会员优惠或换一张券`);
    }
    const quote = this.quoteForInstance(row, { ...row, id: row.cid }, lines, !!memberId, storeId, cap);
    if (!quote) throw new BizException(Code.PARAM_ERROR, '当前订单不满足这张券的使用条件');
    // 多券叠加：前面的券已经把可用金额抵完时，这张券在本单没有可抵的钱，
    // 给一句能看懂的话（哪张券、为什么），别让收银员到结算时才吃「应收金额不能为负」
    if (cap != null && quote.discount.lte(0)) {
      throw new BizException(Code.PARAM_ERROR, `「${row.name}」在本单已无可抵扣金额（前面的券已抵完），请去掉这张券`);
    }
    return { quote, instanceId: Number(row.id), couponName: row.name };
  }

  async markUsed(tx: DbLike, instanceId: number, orderId: number, orderNo: string, storeId: number) {
    const r = await tx.execute(
      `UPDATE coupon_instance SET status=2, used_at=NOW(), order_id=?, order_no=?, used_store_id=?
        WHERE id=? AND status=1`, [orderId, orderNo, storeId, instanceId]);
    // P2-4：券在这期间被别的单抢先核销/已失效时 affectedRows=0。以前静默当成功，
    // 等于这张券被白用一次（钱没减、券也没了），必须报错让收银员重选券。
    if (!r.affectedRows) {
      throw new BizException(Code.PARAM_ERROR, '该优惠券已被核销或已失效，请重新选券后再结算');
    }
  }

  /**
   * 订单取消/超时未支付时，把本单核销的券退回「未使用」。
   * 只认 order_id 对得上的记录，且只退仍在「已使用(2)」状态的，
   * 避免把已经二次核销或已过期的券翻开。
   */
  async revertByOrder(tx: DbLike, orderId: number) {
    await tx.execute(
      `UPDATE coupon_instance SET status=1, used_at=NULL, order_id=NULL, order_no=NULL, used_store_id=NULL
        WHERE order_id=? AND status=2`, [orderId]);
    await tx.execute(
      `UPDATE coupon_code SET status=1, used_at=NULL, order_id=NULL, order_no=NULL, used_store_id=NULL
        WHERE order_id=? AND status=2`, [orderId]);
  }

  /** 编辑已有券时，把 scopeIds 翻成名称（前端 chips 展示用） */
  async scopeNames(scopeType: number, ids: string) {
    const idList = String(ids || '').split(',').map((x) => Number(x)).filter((n) => n > 0);
    if (!idList.length) return { records: [] };
    const map: any = { 2: 'product_category', 3: 'brand', 4: 'product', 5: 'supplier' };
    const table = map[Number(scopeType)];
    if (!table) return { records: [] };
    const rows = await this.db.query<any[]>(
      `SELECT id, name FROM ${table} WHERE id IN (${idList.map(() => '?').join(',')})`, idList);
    return { records: rows.map((r) => ({ id: Number(r.id), name: r.name })) };
  }

  /** 过期券批量置为已过期（列表/发券前调用，避免一直显示未使用） */
  async expireStale() {
    await this.db.execute(
      "UPDATE coupon_instance SET status=3 WHERE status=1 AND expire_at IS NOT NULL AND expire_at < NOW()");
    await this.db.execute(
      "UPDATE coupon_code SET status=4 WHERE status=1 AND expire_at IS NOT NULL AND expire_at < NOW()");
  }

  /** 券码池：打印券（纸质券） ---------- */

  /**
   * 批量生成券号。
   * ★ 纸质券（券码池）走人工核销：收银员要照着念、照着敲，所以券号一律「纯数字」，
   *   不带字母前缀 —— EX 开头的号人眼一念就串位。位数 8~12，默认 10 位。
   *   线上自助核销的会员券走另一套（coupon_instance，EX+数字，扫码核销）。
   */
  async genCodes(id: number, body: any) {
    const c = await this.db.one<any>('SELECT * FROM coupon WHERE id=? AND is_deleted=0', [id]);
    if (!c) throw new BizException(Code.PARAM_ERROR, '优惠券不存在');
    if (Number(c.status) !== 1) throw new BizException(Code.PARAM_ERROR, '优惠券已停用，不能生成券号');
    const count = Math.min(2000, Math.max(1, Number(body?.count) || 50));
    // 纯数字：前端就算传了字母前缀也丢掉（老模板里存过 TK 之类的前缀，不能让它继续污染券号）
    const len = Math.min(12, Math.max(8, Number(body?.codeLen) || Number(c.code_len) || 10));
    const needPwd = body?.needPassword != null ? !!body.needPassword : Number(c.need_password) === 1;
    const pwdLen = Math.min(8, Math.max(3, Number(body?.passwordLen) || Number(c.password_len) || 4));
    const batchNo = 'B' + new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14) + String(Math.floor(Math.random() * 90) + 10);
    const storeId = Number(body?.storeId) || 0;
    // 券号批次归属门店：门店账号传别店 id 会把券发到别店账上（券集市与核销统计都按这个认店）
    if (storeId > 0) assertStoreAccess(storeId);
    // 有效期与会员券一致：固定日期取券模板的失效日；领取后生效的按"生成即领取"起算
    const now = new Date();
    const expireAt = Number(c.valid_type) === 2
      ? new Date(now.getTime() + (Math.max(0, Number(c.delay_days) || 0) + Math.max(1, Number(c.valid_days) || 30)) * 86400000)
      : (c.end_date ? new Date(this.dateStr(c.end_date) + 'T23:59:59') : null);
    const startAt = Number(c.valid_type) === 2
      ? new Date(now.getTime() + Math.max(0, Number(c.delay_days) || 0) * 86400000) : now;
    // 按本地「YYYY-MM-DD HH:mm:ss」写入，避免 driver 按 UTC 偏移多算 8 小时
    const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} `
      + `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
    const startStr = fmt(startAt);
    const expireStr = expireAt ? fmt(expireAt) : null;

    const codes: { code: string; password: string | null }[] = [];
    const seen = new Set<string>();
    let guard = 0;
    while (codes.length < count && guard < count * 30) {
      guard += 1;
      const code = this.randomDigits(len);
      if (seen.has(code)) continue;
      if (await this.db.one<any>('SELECT id FROM coupon_code WHERE code=?', [code])) continue;
      seen.add(code);
      codes.push({ code, password: needPwd ? this.randomDigits(pwdLen) : null });
    }
    if (!codes.length) throw new BizException(Code.PARAM_ERROR, '券号生成失败，请重试');
    // 批量插入，500 张一次就够快
    const chunk = 200;
    for (let i = 0; i < codes.length; i += chunk) {
      const part = codes.slice(i, i + chunk);
      const values = part.map(() => '(?,?,?,?,?,1,?,?,?,?)').join(',');
      const params: any[] = [];
      part.forEach((x) => {
        params.push(Number(c.id), storeId, batchNo, x.code, x.password, startStr, expireStr, null, fmt(now));
      });
      // 上面拼的参数与占位一一对应：coupon_id, store_id, batch_no, code, password, status, start_at, expire_at, created_at, created_at
      await this.db.execute(
        `INSERT INTO coupon_code (coupon_id, store_id, batch_no, code, password, status, start_at, expire_at, remark, created_at)
         VALUES ${values}`, params);
    }
    await this.db.execute('UPDATE coupon SET code_mode=2, need_password=?, code_prefix=?, code_len=?, password_len=? WHERE id=?',
      [needPwd ? 1 : 0, '', len, pwdLen, Number(c.id)]);
    return { batchNo, count: codes.length, needPassword: needPwd, codes, couponName: c.name, expireAt: expireStr, codeLen: len, digitsOnly: true };
  }

  /**
   * 券面条码：一批券号一次性返 base64 PNG，给打印页内联用（img 带不了 Authorization 头）。
   * 只出 Code128，号码由券面另外用大字显示，条码区不印字，避免扫码枪扫到文字。
   */
  async codeBarcodes(codes: any[]) {
    const list = (Array.isArray(codes) ? codes : []).map((x) => String(x || '').trim().toUpperCase())
      .filter((x) => /^[A-Z0-9]{4,20}$/.test(x)).slice(0, 300);
    if (!list.length) throw new BizException(Code.PARAM_ERROR, '没有需要打条码的券号');
    const items: { code: string; png: string }[] = [];
    for (const code of list) {
      try {
        const buf: Buffer = await bwipjs.toBuffer({
          bcid: 'code128', text: code, scale: 2, height: 12,
          includetext: false, backgroundcolor: 'FFFFFF', paddingwidth: 4, paddingheight: 2,
        });
        items.push({ code, png: 'data:image/png;base64,' + buf.toString('base64') });
      } catch {
        items.push({ code, png: '' });
      }
    }
    return { items };
  }

  /** 券码列表：按批次/状态/券号查，含核销订单号 */
  async listCodes(id: number, query: any) {
    await this.expireStale();
    const page = Math.max(1, Number(query?.page) || 1);
    const size = Math.min(500, Math.max(1, Number(query?.size) || 50));
    const where: string[] = ['k.coupon_id=?'];
    const params: any[] = [id];
    if (query?.batchNo) { where.push('k.batch_no=?'); params.push(String(query.batchNo)); }
    if (query?.status !== undefined && query?.status !== '') { where.push('k.status=?'); params.push(Number(query.status)); }
    if (query?.keyword) { where.push('(k.code LIKE ? OR k.order_no LIKE ?)'); params.push(`%${query.keyword}%`, `%${query.keyword}%`); }
    const w = where.join(' AND ');
    const total = Number((await this.db.one<any>(`SELECT COUNT(*) c FROM coupon_code k WHERE ${w}`, params))?.c || 0);
    const rows = await this.db.query<any[]>(
      `SELECT k.*, m.name member_name, m.phone member_phone,
              DATE_FORMAT(k.start_at,'%Y-%m-%d %H:%i') start_at_s,
              DATE_FORMAT(k.expire_at,'%Y-%m-%d %H:%i') expire_at_s,
              DATE_FORMAT(k.used_at,'%Y-%m-%d %H:%i') used_at_s,
              DATE_FORMAT(k.created_at,'%Y-%m-%d %H:%i') created_at_s
         FROM coupon_code k LEFT JOIN member m ON m.id=k.member_id
        WHERE ${w} ORDER BY k.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
    const stat = await this.db.one<any>(
      `SELECT COUNT(*) total,
              SUM(status=1) unused, SUM(status=2) used, SUM(status=3) voided, SUM(status=4) expired
         FROM coupon_code WHERE coupon_id=?`, [id]);
    return {
      records: rows.map((r) => ({
        id: Number(r.id), code: r.code, password: r.password, status: Number(r.status),
        batchNo: r.batch_no, memberName: r.member_name || '', memberPhone: r.member_phone || '',
        startAt: r.start_at_s, expireAt: r.expire_at_s, usedAt: r.used_at_s,
        orderNo: r.order_no || '', createdAt: r.created_at_s,
      })),
      total, page, size,
      batches: await this.db.query<any[]>(
        'SELECT batch_no, COUNT(*) n, SUM(status=2) used FROM coupon_code WHERE coupon_id=? GROUP BY batch_no ORDER BY batch_no DESC LIMIT 50', [id]),
      stat: {
        total: Number(stat?.total || 0), unused: Number(stat?.unused || 0),
        used: Number(stat?.used || 0), voided: Number(stat?.voided || 0), expired: Number(stat?.expired || 0),
      },
      instanceStatus: INSTANCE_STATUS,
    };
  }

  async voidCode(codeId: number) {
    const r = await this.db.one<any>('SELECT * FROM coupon_code WHERE id=?', [codeId]);
    if (!r) throw new BizException(Code.PARAM_ERROR, '券码不存在');
    if (Number(r.status) === 2) throw new BizException(Code.PARAM_ERROR, '这张券已核销，不能作废');
    await this.db.execute("UPDATE coupon_code SET status=3, remark='手工作废' WHERE id=?", [codeId]);
    return { id: codeId };
  }

  /** 作废整个批次（印坏了、券丢了） */
  async voidBatch(id: number, batchNo: string) {
    const res: any = await this.db.execute(
      'UPDATE coupon_code SET status=3, remark=? WHERE coupon_id=? AND batch_no=? AND status=1',
      ['整批作废', id, batchNo]);
    return { batchNo, voided: Number(res?.affectedRows || 0) };
  }

  /**
   * 收银台扫码/输券号：返回券能不能用、能抵多少、兑换的是什么商品。
   * 这一步只做校验，不核销；核销在开单事务里完成。
   */
  async lookupByCode(code: string, password: string | null, items: any[]) {
    const raw = String(code || '').trim().toUpperCase();
    if (!raw) throw new BizException(Code.PARAM_ERROR, '请输入券号');
    const row = await this.db.one<any>(
      `SELECT k.*, c.id cid, c.name, c.coupon_type, c.scope_type, c.scope_ids, c.threshold_amount,
              c.face_value, c.discount_rate, c.max_discount, c.exchange_product_id, c.exchange_qty,
              c.member_only, c.stack_member, c.store_scope, c.store_ids, c.status cstatus, c.is_deleted,
              c.valid_type, c.start_date, c.end_date
         FROM coupon_code k JOIN coupon c ON c.id=k.coupon_id WHERE k.code=?`, [raw]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '券号不存在，请核对后重新输入');
    const storeId = currentStoreId();
    const now = Date.now();
    if (Number(row.is_deleted) === 1 || Number(row.cstatus) !== 1) throw new BizException(Code.PARAM_ERROR, '这张券已停用或已删除');
    if (Number(row.status) !== 1) {
      const map: any = { 2: '这张券已经核销过了', 3: '这张券已作废', 4: '这张券已过期' };
      throw new BizException(Code.PARAM_ERROR, map[Number(row.status)] || '这张券不可用');
    }
    if (row.expire_at && new Date(row.expire_at).getTime() < now) throw new BizException(Code.PARAM_ERROR, '这张券已过期');
    if (row.start_at && new Date(row.start_at).getTime() > now) throw new BizException(Code.PARAM_ERROR, '这张券还没到生效时间');
    const scope = Number(row.store_scope || 1);
    if (scope === 2) {
      const ids = String(row.store_ids || '').split(',').map((x) => Number(x)).filter((n) => n > 0);
      if (ids.length && !ids.includes(Number(storeId))) throw new BizException(Code.PARAM_ERROR, '这张券不能在本门店使用');
    }
    const needPwd = !!row.password;
    if (needPwd) {
      if (password == null || String(password).trim() === '') {
        // 先告诉收银台要输密码，不报错
        return {
          needPassword: true, code: raw, couponId: Number(row.cid), couponName: row.name,
          type: Number(row.coupon_type), scopeType: Number(row.scope_type), label: this.labelOf(row),
          expireAt: row.expire_s || row.expire_at, exchangeProduct: null, quote: null,
        };
      }
      if (String(password).trim() !== String(row.password).trim()) {
        throw new BizException(Code.PARAM_ERROR, '券密码不正确');
      }
    }
    // 兑换券：告诉收银台该把哪个商品放进购物车；价格按本门店生效价（调价后不能还按档案旧价）
    let exchangeProduct: any = null;
    if (Number(row.coupon_type) === 4 && row.exchange_product_id) {
      const p = await this.db.one<any>(
        'SELECT id, name, spec, packing_unit, sale_price, barcode FROM product WHERE id=?', [Number(row.exchange_product_id)]);
      if (p) {
        await applyStorePrices(this.db, Number(storeId) || 0, [p]);
        exchangeProduct = {
          productId: Number(p.id), name: p.name, spec: p.spec || '', unitName: p.packing_unit || '',
          price: Number(p.sale_price || 0), qty: Number(row.exchange_qty || 1),
        };
      }
    }
    const lines = items && items.length ? await this.buildLines(items, this.db, storeId) : [];
    const quote = lines.length ? this.quoteForInstance(row, { ...row, id: row.cid }, lines, !!row.member_id, storeId) : null;
    return {
      needPassword: false, code: raw, couponId: Number(row.cid), couponName: row.name,
      type: Number(row.coupon_type), scopeType: Number(row.scope_type), label: this.labelOf(row),
      threshold: Number(row.threshold_amount || 0), faceValue: Number(row.face_value || 0),
      discountRate: Number(row.discount_rate || 100), maxDiscount: Number(row.max_discount || 0),
      stackMember: Number(row.stack_member) === 1, memberOnly: Number(row.member_only) === 1,
      expireAt: row.expire_s || row.expire_at, exchangeProduct,
      quote: quote ? { ...quote, discount: quote.discount.toNumber(), eligible: quote.eligible.toNumber() } : null,
    };
  }

  /** 开单事务里核销券码 */
  async resolveForOrderByCode(
    tx: DbLike, code: string, password: string | null, memberId: number | null, lines: CouponLine[],
    storeId: number, memberBenefit = false,
  ) {
    const raw = String(code || '').trim().toUpperCase();
    const row = await tx.one<any>(
      `SELECT k.*, c.id cid, c.name, c.coupon_type, c.scope_type, c.scope_ids, c.threshold_amount,
              c.face_value, c.discount_rate, c.max_discount, c.exchange_product_id, c.exchange_qty,
              c.member_only, c.stack_member, c.store_scope, c.store_ids, c.status cstatus, c.is_deleted,
              c.valid_type, c.start_date, c.end_date
         FROM coupon_code k JOIN coupon c ON c.id=k.coupon_id WHERE k.code=? FOR UPDATE`, [raw]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '券号不存在');
    if (Number(row.status) !== 1) throw new BizException(Code.PARAM_ERROR, '这张券已使用或已失效');
    if (row.password && String(password || '').trim() !== String(row.password).trim()) {
      throw new BizException(Code.PARAM_ERROR, '券密码不正确');
    }
    if (memberBenefit && Number(row.stack_member) !== 1) {
      throw new BizException(Code.PARAM_ERROR, `「${row.name}」不能与会员优惠同享，请先取消会员优惠`);
    }
    const quote = this.quoteForInstance(row, { ...row, id: row.cid }, lines, !!memberId, storeId);
    if (!quote) throw new BizException(Code.PARAM_ERROR, '当前订单不满足这张券的使用条件');
    return { quote, codeId: Number(row.id), couponName: row.name, code: raw };
  }

  async markUsedByCode(tx: DbLike, codeId: number, orderId: number, orderNo: string, storeId: number, memberId: number | null) {
    await tx.execute(
      `UPDATE coupon_code SET status=2, used_at=NOW(), order_id=?, order_no=?, used_store_id=?, member_id=IFNULL(member_id, ?)
        WHERE id=? AND status=1`, [orderId, orderNo, storeId, memberId, codeId]);
  }

  private randomDigits(len: number) {
    let s = '';
    for (let i = 0; i < Math.max(1, len); i += 1) s += String(Math.floor(Math.random() * 10));
    return s;
  }

  // ---------- 内部 ----------

  /**
   * 券试算用的商品行：只取算优惠要用的几列。
   * storeId 传了就先把门店价盖上去（调价单按门店生效后，共享商品的档案价不动，
   * 光读 product.sale_price 会把券的抵扣额算成旧价）。
   */
  private async buildLines(items: any[], db: DbLike, storeId = 0): Promise<CouponLine[]> {
    const ids = [...new Set(items.map((i: any) => Number(i.productId || 0)).filter((n) => n > 0))];
    if (!ids.length) return [];
    const marks = ids.map(() => '?').join(',');
    const ps = await db.query<any[]>(
      `SELECT id, sale_price, member_price, member_price1, member_price2, member_price3, category_id, brand_id, supplier_id
         FROM product WHERE id IN (${marks})`, ids);
    await applyStorePrices(db as any, Number(storeId) || 0, ps);
    const byId = new Map<number, any>(ps.map((p) => [Number(p.id), p]));
    return items.map((i: any) => {
      const p = byId.get(Number(i.productId || 0));
      const qty = Number(i.qty || 0);
      const price = i.price != null ? Number(i.price) : Number(p?.sale_price || 0);
      return {
        productId: Number(i.productId || 0),
        categoryId: p?.category_id != null ? Number(p.category_id) : null,
        brandId: p?.brand_id != null ? Number(p.brand_id) : null,
        supplierId: p?.supplier_id != null ? Number(p.supplier_id) : null,
        qty,
        amount: new Decimal(price).mul(qty),
      } as CouponLine;
    });
  }

  private instanceUsable(r: any, now: number, storeId: number) {
    if (Number(r.status) !== 1) return false;
    if (r.expire_at && new Date(r.expire_at).getTime() < now) return false;
    if (r.start_at && new Date(r.start_at).getTime() > now) return false;
    const scope = Number(r.store_scope || 1);
    if (scope === 2) {
      const ids = String(r.store_ids || '').split(',').map((x) => Number(x)).filter((n) => n > 0);
      if (ids.length && !ids.includes(Number(storeId))) return false;
    }
    return true;
  }

  private couponUsable(c: any, now: number) {
    if (Number(c.is_deleted) === 1) return false;
    if (c.cstatus != null && Number(c.cstatus) !== 1) return false;
    if (Number(c.valid_type) === 1) {
      const s = c.start_date ? new Date(this.dateStr(c.start_date) + 'T00:00:00').getTime() : null;
      const e = c.end_date ? new Date(this.dateStr(c.end_date) + 'T23:59:59').getTime() : null;
      if (s && now < s) return false;
      if (e && now > e) return false;
    }
    return true;
  }

  private async insertInstances(c: any, memberId: number, qty: number, now: Date, storeId: number) {
    let ok = 0;
    for (let i = 0; i < qty; i += 1) {
      if (Number(c.total_qty) > 0) {
        const issued = await this.db.one<any>('SELECT COUNT(*) n FROM coupon_instance WHERE coupon_id=?', [c.id]);
        if (Number(issued?.n || 0) >= Number(c.total_qty)) break;
      }
      const startAt = Number(c.valid_type) === 2
        ? new Date(now.getTime() + Math.max(0, Number(c.delay_days) || 0) * 86400000) : now;
      const expireAt = Number(c.valid_type) === 2
        ? new Date(startAt.getTime() + Math.max(1, Number(c.valid_days) || 30) * 86400000)
        : (c.end_date ? new Date(this.dateStr(c.end_date) + 'T23:59:59') : null);
      await this.db.insert('coupon_instance', {
        coupon_id: c.id, store_id: storeId, member_id: memberId,
        code: this.genCode(c.id), status: 1, received_at: now,
        start_at: startAt, expire_at: expireAt,
      });
      ok += 1;
    }
    return ok;
  }

  /** mysql 驱动把 DATE 列取成 Date 对象，统一格式化成 YYYY-MM-DD 再拼时间 */
  private dateStr(v: any) {
    if (!v) return '';
    if (v instanceof Date) {
      const m = String(v.getMonth() + 1).padStart(2, '0');
      const d = String(v.getDate()).padStart(2, '0');
      return v.getFullYear() + '-' + m + '-' + d;
    }
    return String(v).slice(0, 10);
  }

  private genCode(couponId: number) {
    const rand = Math.floor(Math.random() * 1e8).toString().padStart(8, '0');
    return `${String(couponId).padStart(3, '0')}${Date.now().toString().slice(-8)}${rand}`;
  }

  private async pickMembers(body: any): Promise<number[]> {
    const storeId = currentStoreId();
    if (Array.isArray(body?.memberIds) && body.memberIds.length) {
      const ids = body.memberIds.map((x: any) => Number(x)).filter((n: number) => n > 0);
      if (!ids.length) return [];
      const marks = ids.map(() => '?').join(',');
      const rows = await this.db.query<any[]>(
        `SELECT id FROM member WHERE id IN (${marks}) AND is_deleted=0 AND (store_id=? OR store_id=0)`,
        [...ids, storeId]);
      return rows.map((r) => Number(r.id));
    }
    if (Number(body?.memberCategoryId) > 0) {
      const rows = await this.db.query<any[]>(
        `SELECT id FROM member WHERE is_deleted=0 AND member_category_id=? AND (store_id=? OR store_id=0)`,
        [Number(body.memberCategoryId), storeId]);
      return rows.map((r) => Number(r.id));
    }
    if (body?.all) {
      const rows = await this.db.query<any[]>(
        'SELECT id FROM member WHERE is_deleted=0 AND status=1 AND (store_id=? OR store_id=0)', [storeId]);
      return rows.map((r) => Number(r.id));
    }
    return [];
  }

  private async pickCode(input: string) {
    if (input) {
      if (!/^[A-Za-z0-9_-]{1,20}$/.test(input)) throw new BizException(Code.PARAM_ERROR, '券编码只能是 1-20 位字母、数字、_ 或 -');
      if (await this.db.one<any>('SELECT id FROM coupon WHERE code=?', [input])) {
        throw new BizException(Code.PARAM_ERROR, '券编码已被占用');
      }
      return input;
    }
    const rows = await this.db.query<any[]>("SELECT code FROM coupon WHERE code LIKE 'CP%'");
    let max = 0;
    rows.forEach((r) => {
      const m = String(r.code || '').match(/^CP(\d+)$/);
      if (m) max = Math.max(max, Number(m[1]));
    });
    return `CP${String(max + 1).padStart(3, '0')}`;
  }

  private async normalize(body: any) {
    const name = String(body?.name ?? '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '券名称不能为空');
    if (name.length > 80) throw new BizException(Code.PARAM_ERROR, '券名称最多 80 个字');
    const type = [1, 2, 3, 4].includes(Number(body?.couponType)) ? Number(body.couponType) : 1;
    const scopeType = [1, 2, 3, 4, 5].includes(Number(body?.scopeType)) ? Number(body.scopeType) : 1;
    const scopeIds = scopeType === 1 ? [] : (Array.isArray(body?.scopeIds) ? body.scopeIds : String(body?.scopeIds ?? '').split(','))
      .map((x: any) => Number(x)).filter((n: number) => n > 0);
    if (scopeType !== 1 && !scopeIds.length) throw new BizException(Code.PARAM_ERROR, '请选择券的适用范围');
    if (type === 2 && scopeType === 1) throw new BizException(Code.PARAM_ERROR, '单品券需要限定适用的商品范围');
    const threshold = Math.max(0, Number(body?.thresholdAmount) || 0);
    const faceValue = Math.max(0, Number(body?.faceValue) || 0);
    let discountRate = Number(body?.discountRate);
    const maxDiscount = Math.max(0, Number(body?.maxDiscount) || 0);
    if (type === 1 || type === 2) {
      if (faceValue <= 0) throw new BizException(Code.PARAM_ERROR, type === 1 ? '代金券请填写抵扣金额' : '单品券请填写抵扣金额');
    }
    if (type === 3) {
      if (!(discountRate > 0 && discountRate < 100)) throw new BizException(Code.PARAM_ERROR, '折扣券折扣率需在 0~100 之间（85 表示 8.5 折）');
    } else discountRate = 100;
    let exchangeProductId: number | null = null;
    let exchangeQty = 1;
    if (type === 4) {
      exchangeProductId = Number(body?.exchangeProductId) || null;
      if (!exchangeProductId) throw new BizException(Code.PARAM_ERROR, '兑换券请选择可兑换的商品');
      exchangeQty = Math.max(0.001, Number(body?.exchangeQty) || 1);
      const p = await this.db.one<any>('SELECT id FROM product WHERE id=? AND is_deleted=0', [exchangeProductId]);
      if (!p) throw new BizException(Code.PARAM_ERROR, '兑换的商品不存在');
    }
    const validType = Number(body?.validType) === 2 ? 2 : 1;
    let startDate: string | null = null;
    let endDate: string | null = null;
    if (validType === 1) {
      startDate = body?.startDate ? String(body.startDate).slice(0, 10) : null;
      endDate = body?.endDate ? String(body.endDate).slice(0, 10) : null;
      if (!startDate || !endDate) throw new BizException(Code.PARAM_ERROR, '请设置券的生效与失效日期');
      if (startDate > endDate) throw new BizException(Code.PARAM_ERROR, '失效日期不能早于生效日期');
    }
    // 积分兑换所需积分：只有显式传了才写，后台老表单（没有这个字段）编辑时不会把已有配置清零
    const hasExchangePoints = body?.exchangePoints !== undefined && body?.exchangePoints !== null && body?.exchangePoints !== '';
    const exchangePoints = hasExchangePoints ? Math.max(0, Math.min(999999, Number(body.exchangePoints) || 0)) : undefined;
    // 券集市售价：0 = 不在顾客手机端出售；只有显式传了才写，老表单编辑不会清零
    const hasSalePrice = body?.salePrice !== undefined && body?.salePrice !== null && body?.salePrice !== '';
    const salePrice = hasSalePrice ? new Decimal(Math.max(0, Number(body.salePrice) || 0)).toDecimalPlaces(2).toFixed(2) : undefined;
    const storeScope = Number(body?.storeScope) === 2 ? 2 : 1;
    const storeIds = storeScope === 2
      ? (Array.isArray(body?.storeIds) ? body.storeIds : String(body?.storeIds ?? '').split(','))
        .map((x: any) => Number(x)).filter((n: number) => n > 0)
      : [];
    if (storeScope === 2 && !storeIds.length) throw new BizException(Code.PARAM_ERROR, '请选择券可用的机构');
    // 适用门店是报文给的列表：门店账号把券挂到别店，别店顾客就能核销、成本算到别店，逐个过范围
    storeIds.forEach((n: number) => assertStoreAccess(n));
    return {
      name,
      coupon_type: type,
      scope_type: scopeType,
      scope_ids: scopeIds.join(','),
      threshold_amount: threshold.toFixed(2),
      face_value: faceValue.toFixed(2),
      discount_rate: Number(discountRate || 100).toFixed(2),
      max_discount: maxDiscount.toFixed(2),
      exchange_product_id: exchangeProductId,
      exchange_qty: String(exchangeQty),
      valid_type: validType,
      start_date: startDate,
      end_date: endDate,
      delay_days: Math.max(0, Number(body?.delayDays) || 0),
      valid_days: Math.max(1, Number(body?.validDays) || 30),
      total_qty: Math.max(0, Number(body?.totalQty) || 0),
      per_member_limit: Math.max(0, Number(body?.perMemberLimit) || 0),
      store_scope: storeScope,
      store_ids: storeIds.join(','),
      ...(exchangePoints === undefined ? {} : { exchange_points: exchangePoints }),
      ...(salePrice === undefined ? {} : { sale_price: salePrice }),
      member_only: body?.memberOnly === false ? 0 : 1,
      stack_member: body?.stackMember ? 1 : 0,
      code_mode: Number(body?.codeMode) === 2 ? 2 : 1,
      need_password: body?.needPassword ? 1 : 0,
      code_prefix: String(body?.codePrefix ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8),
      code_len: Math.min(18, Math.max(6, Number(body?.codeLen) || 10)),
      password_len: Math.min(8, Math.max(3, Number(body?.passwordLen) || 4)),
      remark: String(body?.remark ?? '').trim().slice(0, 200) || null,
      status: Number(body?.status) === 0 ? 0 : 1,
    } as any;
  }

  private labelOf(r: any) {
    const type = Number(r.coupon_type);
    if (type === 3) return `${(Number(r.discount_rate) / 10).toFixed(1)} 折`;
    if (type === 4) return '兑换指定商品';
    return `减 ¥${Number(r.face_value || 0).toFixed(2)}`;
  }

  private vo(r: any) {
    return {
      id: Number(r.id), code: r.code, name: r.name,
      couponType: Number(r.coupon_type), scopeType: Number(r.scope_type),
      scopeIds: String(r.scope_ids || '').split(',').map((x) => Number(x)).filter((n) => n > 0),
      thresholdAmount: Number(r.threshold_amount || 0), faceValue: Number(r.face_value || 0),
      discountRate: Number(r.discount_rate || 100), maxDiscount: Number(r.max_discount || 0),
      exchangeProductId: r.exchange_product_id ? Number(r.exchange_product_id) : null,
      exchangeQty: Number(r.exchange_qty || 1),
      validType: Number(r.valid_type), startDate: this.dateStr(r.start_date) || null, endDate: this.dateStr(r.end_date) || null,
      delayDays: Number(r.delay_days || 0), validDays: Number(r.valid_days || 30),
      totalQty: Number(r.total_qty || 0), perMemberLimit: Number(r.per_member_limit || 0),
      exchangePoints: Number(r.exchange_points || 0),
      salePrice: Number(r.sale_price || 0),
      storeScope: Number(r.store_scope || 1),
      storeIds: String(r.store_ids || '').split(',').map((x) => Number(x)).filter((n) => n > 0),
      memberOnly: Number(r.member_only) === 1, stackMember: Number(r.stack_member) === 1,
      codeMode: Number(r.code_mode || 1), needPassword: Number(r.need_password) === 1,
      codePrefix: r.code_prefix || '', codeLen: Number(r.code_len || 10),
      passwordLen: Number(r.password_len || 4),
      codeTotal: Number(r.code_total || 0), codeUsed: Number(r.code_used || 0),
      remark: r.remark || '', status: Number(r.status),
      issued: Number(r.issued || 0), usedCount: Number(r.used_cnt || 0), unusedCount: Number(r.unused_cnt || 0),
    };
  }
}
