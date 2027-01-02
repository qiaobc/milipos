import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService, DbLike } from '../../infra/db';
import { CacheService } from '../../infra/cache';
import { SequenceService } from '../../infra/sequence';
import { currentUser, currentStoreId, requirePerm, assertStoreAccess, storeScopeIds } from '../../common/context';
import { BizException, Code } from '../../common/result';
import { PaymentService } from '../payment/payment.service';
import { OperationLogService } from '../system/operation-log.service';
import { PromotionPricingService, PromoHit } from '../promotion/promotion-pricing.service';
import { PRODUCT_STATUS_META } from '../product-status/product-status.service';
import { loadMemberPricePolicy, memberPriceOf, memberPriceCap, policyAppliesToStore, MemberPricePolicy } from '../../common/member-pricing';
import { applyStorePrices } from '../../common/store-price';
import { stockCostOf, readStockCostMode, StockCostMode } from '../../common/stock-cost';
import { CouponService } from '../coupon/coupon.service';
import { PointsService } from '../points/points.service';
import { clientSourceFullText } from '../../common/client-source';
import { computeRounding, readRoundingRule, roundingAppliesTo, roundingModeText } from '../../common/rounding';

export interface CreateOrderRequest {
  externalNo: string;
  /** 客户端给的销售单号/小票号（纯数字 21 位时直接沿用，保证小票号=后台单号） */
  orderNo?: string;
  /** 收银设备号（3 位），用于拼单号；缺省按 000 */
  deviceNo?: string;
  memberId?: number;
  source?: string;
  /** 网页/手机端的细分平台（安卓 Chrome、iOS Safari…），只做展示，来源枚举仍走 source */
  sourcePlatform?: string;
  shiftId?: number;
  orderType?: number;
  discountRate?: number;
  discountAmount?: number;
  roundingAmount?: number;
  /**
   * 本单计划使用的收款通道（cash/wechat/alipay/balance/jucai/taimi…）。
   * 抹零只对后台勾选「参与抹零」的通道生效：扫码、储值这类实收通道不取整。
   */
  payMethod?: string;
  pointsUsed?: number;
  remark?: string;
  items: Array<{
    productId: number; qty: number; unitPrice?: number; discountRate?: number; presale?: boolean;
    /** 赠品/兑奖行：收银台按 0 元入账（促销赠品由促销引擎自己生成，不从这里走） */
    isGift?: boolean;
    /** manual=收银员手工赠送（要校验 pos:gift 权限）/ promo=促销赠品 / prize=兑奖 */
    giftKind?: string;
    /**
     * 生鲜双单位：这一行是按某个包装卖的（例如菠萝蜜按「盒」卖，1 盒 = 0.5kg）。
     * qty 已经是折算后的库存数量（kg），price 传包装价的每库存单位等值价即可；
     * 带上 pkg 后：定价用包装价、不套会员价与促销、明细记包装名与卖出包装数。
     */
    pkg?: { id: number; name: string; factor: number; price: number };
  }>;
  /** 会员券实例ID（一单一张：代金券/单品券/折扣券/兑换券） */
  couponInstanceId?: number;
  /** 一单多张券（Windows 收银台可叠券）：逐张核销并累加抵扣 */
  couponInstanceIds?: number[];
  /** 打印券（纸质券）券号 + 核销密码，二选一，与 couponInstanceId 互斥 */
  couponCode?: string;
  couponPassword?: string;
}

const HUNDRED = new Decimal(100);

/**
 * 销售订单（后台开单，非收银台那条 pos-compat 链路）。
 *
 * 负责：建单 → 支付 → 取消 / 明细 → 列表 → 可选付款方式。
 * 主要表：sales_order / sales_order_item / sales_payment，库存扣减走 inventory，
 *         会员抵扣读 member，价格取 product + product_grade。
 * 注意：支付、库存扣减、积分回写都在 payment.service 里统一处理（含混合支付与部分收款），
 *      这里只做订单层校验与状态流转，避免两处各写一套导致重复扣减。
 */
/**
 * 开单过程里跨段共享的上下文（只在 order.service 内部用，不对外暴露）。
 * 把「门店、收银员、角色限额、促销单、会员价格策略、积分额度」这些读一次的东西装在一起，
 * 拆方法时就不用传十几个参数。shiftId / lines / audits 是在事务里逐步填的。
 */
interface OrderCtx {
  storeId: number;
  user: any;
  req: CreateOrderRequest;
  limits: any;
  pointsRate: Decimal;
  promo: any;
  memberPolicy: MemberPricePolicy | null;
  isMemberDayOn: boolean;
  memberDayLabel: string;
  memberDayMultiple: number;
  pointsUsed: number;
  memberCategoryId: number;
  shiftId: number | null;
  audits: Array<Record<string, any>>;
  lines: any[];
  /** 本单的成本口径，进循环前读一次；空表示还没读（1.54.4：避免每行都查一次 sys_config） */
  stockCostMode?: StockCostMode;
  /** 本单已查过的商品成本，同一个商品多行只查一次库存（1.54.4：消掉 N+1） */
  stockCostCache?: Map<number, Decimal | null>;
}

@Injectable()
export class OrderService {
  constructor(
    private db: DbService,
    private cache: CacheService,
    private seq: SequenceService,
    private paymentService: PaymentService,
    private opLog: OperationLogService,
    private pricing: PromotionPricingService,
    private coupon: CouponService,
    private points: PointsService,
  ) {}

  /**
   * 开单：幂等（externalNo 唯一），事务内写主表+明细。
   *
   * 权限与限价（V1.1 起服务端强制，不再信任前端传值）：
   *  - 开单        → pos:sell
   *  - 改单价      → pos:price，且幅度不超过角色 max_price_change_rate
   *  - 低于成本价  → pos:price:below-cost，且角色允许 allow_below_cost
   *  - 打折        → pos:discount，且折扣率不低于角色 max_discount_rate
   *  - 抹零        → pos:rounding
   *  - 积分抵扣    → pos:points（支付成功时才真正扣减）
   */
  async create(req: CreateOrderRequest) {
    const storeId = currentStoreId();
    const user = currentUser();
    requirePerm('pos:sell', '开单收款');
    // 总部账号没选门店时 storeId=0：这种单会落成「无门店订单」，收款时又找不到库存台账，
    // 最后只抛一串数据库错误变成「系统繁忙」。这里直接给出能看懂的提示。
    if (!(storeId > 0)) throw new BizException(Code.PARAM_ERROR, '未指定开单门店：请在收银台选择收银门店后再开单');
    void this.sweepStaleOrders();
    await this.assertStoreOpenForRetail(storeId);
    if (!req.items?.length) throw new BizException(Code.CART_EMPTY, '购物车为空');

    /*
     * 生鲜双单位：带 pkg 的行，客户端上报的是「卖出几个包装 × 包装单价」，
     * 例如菠萝蜜 3 盒 × ¥11.90（1 盒 = 0.5kg）。这里统一折算成库存单位：
     *   qty 3 盒 → 1.5kg；unitPrice ¥11.90/盒 → ¥23.80/kg（金额不变：1.5×23.8=35.7=3×11.9）。
     * 只在这一处折算，后面定价、扣库存、批次先进先出、报表全部按 kg 走，不会各算一遍算歪。
     */
    for (const it of req.items as any[]) {
      const pk = it?.pkg;
      if (!pk || !(Number(pk.factor) > 0)) continue;
      const f = new Decimal(Number(pk.factor));
      it.qty = new Decimal(it.qty ?? 0).mul(f).toNumber();
      if (it.unitPrice != null) it.unitPrice = new Decimal(it.unitPrice).div(f).toNumber();
    }

    const exist = await this.db.one<any>(
      'SELECT * FROM sales_order WHERE store_id=? AND external_no=? LIMIT 1',
      [storeId, req.externalNo],
    );
    if (exist) return this.detail(exist.id);

    const ctx = await this.prepareOrderContext(storeId, user, req);

    const orderId = await this.db.transaction(async (tx) => {
      let original = new Decimal(0);
      let totalQty = 0;
      // 兑奖台账要挂班次：取本店收银员当前进行中的班（没有就 null，交班统计按时间窗兜底）
      ctx.shiftId = await this.currentShiftId(tx, storeId, user?.userId ?? 0);

      for (const it of req.items) {
        const built = await this.buildOrderLine(tx, ctx, it);
        original = original.add(built.subtotal);
        totalQty += built.qtyNum;
      }

      const calc = await this.computePayable(tx, ctx, original, totalQty);
      // 单号规则（需求方 2026-12-17）：纯数字 21 位 = 时间14 + 设备3 + 流水4。
      // 收银台已经按同规则生成了小票号并原样上报时直接用（小票号 = 后台销售单号），
      // 撞号/格式不符才由服务端补一个。
      const orderNo = await this.pickOrderNo(tx, ctx.storeId, req);
      const id = await tx.insert('sales_order', {
        store_id: ctx.storeId,
        order_no: orderNo,
        external_no: ctx.req.externalNo,
        shift_id: ctx.shiftId,
        cashier_id: ctx.user.userId,
        member_id: ctx.req.memberId ?? null,
        order_type: ctx.req.orderType ?? 1,
        source: ctx.req.source ?? 'POS',
        // 网页收银的细分平台（安卓 Chrome / iOS Safari…）：真机与 Windows 收银台传空串
        source_platform: String(ctx.req.sourcePlatform || '').slice(0, 32),
        total_qty: totalQty,
        original_amount: original.toString(),
        promotion_amount: calc.promoAmount.toString(),
        promotion_id: calc.orderPromo.promotionId ?? null,
        promotion_code: calc.orderPromo.code ?? '',
        coupon_instance_id: calc.couponInstanceId,
        coupon_code_id: calc.couponCodeId,
        coupon_amount: calc.couponDiscount.toString(),
        discount_amount: calc.discount.add(calc.memberDiscount).toString(),
        rounding_amount: calc.rounding.toString(),
        payable_amount: calc.payable.toString(),
        refunded_amount: '0.00',
        points_used: ctx.pointsUsed,
        points_amount: calc.pointsAmount.toString(),
        points_rate: ctx.pointsRate.toString(),
        member_day_tag: ctx.isMemberDayOn ? ctx.memberDayLabel : '',
        member_day_points_multiple: ctx.memberDayMultiple.toFixed(2),
        status: 1,
        sync_status: 1,
        remark: calc.remark,
        created_at: new Date(),
      });

      for (const l of ctx.lines) {
        await tx.insert('sales_order_item', {
          order_id: id, store_id: ctx.storeId, product_id: l.product.id,
          grade_id: l.gradeId, grade_name: l.gradeName,
          product_name: l.itemName, barcode: l.itemBarcode,
          qty: l.qty.toString(), unit_price: l.price.toString(), discount_rate: l.rate.toString(),
          promotion_id: l.promo?.promotionId ?? null,
          promotion_code: l.promo?.code ?? '',
          promotion_name: l.promo ? `${l.promo.schemeName}` : '',
          promo_saving: l.promo ? l.promo.saving.toString() : '0.00',
          subtotal: l.subtotal.toString(), cost_price: l.cost.toString(),
          is_presale: l.isPresale, refund_qty: '0.000',
          is_prize: l.isPrize || 0, prize_rule: l.prizeRule || '',
          // 生鲜双单位：按包装卖的行记包装、单位与卖出包装数（qty 仍是 kg，报表按 kg 合计不受影响）
          package_id: (l as any).pkg ? (l as any).pkg.id : null,
          package_name: (l as any).pkg ? (l as any).pkg.name : '',
          qty_pkg: (l as any).pkg
            ? l.qty.div(new Decimal((l as any).pkg.factor)).toDecimalPlaces(3).toString()
            : null,
        });
        // ★ 兑奖 P1：兑奖出库同时记台账（交班核瓶盖、供应商换货、报表都查这张表）。
        //   台账落单时写，订单作废不影响台账留痕；统计时按 sales_order.status 过滤有效单。
        if (l.isPrize === 1) {
          const keepCap = Number(l.product.prize_keep_cap || 0) === 1;
          await tx.insert('prize_record', {
            store_id: ctx.storeId,
            shift_id: ctx.shiftId,
            order_id: id,
            order_no: orderNo,
            cashier_id: ctx.user?.userId ?? 0,
            product_id: l.product.id,
            product_name: l.itemName,
            barcode: l.itemBarcode,
            prize_rule: l.prizeRule || '',
            qty: l.qty.toString(),
            unit_price: l.price.toString(),
            amount: l.subtotal.toString(),
            keep_cap: keepCap ? 1 : 0,
            cap_qty: keepCap ? l.qty.toString() : '0.000',
            unit_cost: l.cost.toString(),
            supplier_id: l.product.prize_supplier_id || l.product.supplier_id || null,
            cap_status: 1,
            created_at: new Date(),
          });
        }
      }
      // 券核销落在订单事务里：订单回滚则券仍然是未使用，不会白扣
      for (const cid of calc.usedCouponIds) {
        await this.coupon.markUsed(tx, cid, id, orderNo, ctx.storeId);
      }
      if (calc.couponCodeId && calc.couponDiscount.gt(0)) {
        await this.coupon.markUsedByCode(tx, calc.couponCodeId, id, orderNo, ctx.storeId, ctx.req.memberId ?? null);
      }
      return id;
    });

    // 敏感动作留痕（一笔订单里改价/打折/抹零各记一条，便于事后审计）
    for (const a of ctx.audits) {
      await this.opLog.write({ module: 'POS', operation: a.label, params: { ...a, orderId, externalNo: req.externalNo } });
    }
    return this.detail(orderId);
  }

  /**
   * 开单前的上下文准备：角色限额、促销单、会员价格策略与会员日快照、积分抵扣额度校验。
   * 这些都要在事务外读一次就够，后面单行与整单计算都从 ctx 取。
   */
  private async prepareOrderContext(
    storeId: number,
    user: any,
    req: CreateOrderRequest,
  ): Promise<OrderCtx> {
const limits = user.limits;
let pointsRate = await this.pointsRate();
// 本单促销上下文：行价与整单优惠都从这里取（会员价优先，是否叠加看促销单的会员折上折）
const promo = await this.pricing.load(storeId);

// 会员类别优惠：价格优惠按商品会员价一/二/三取价，折扣优惠在整单上打（如 8.5 折）
const rawPolicy = await loadMemberPricePolicy(this.db, req.memberId);
const memberPolicy: MemberPricePolicy | null =
  rawPolicy && policyAppliesToStore(rawPolicy, storeId) ? rawPolicy : null;
// 会员日快照：今天命中哪套会员日、折扣多少、积分几倍，落单后对账能看到是谁给的优惠
const isMemberDayOn = !!memberPolicy?.memberDay?.active;
const memberDayLabel = isMemberDayOn ? (memberPolicy!.memberDay.label || '会员日') : '';
const memberDayMultiple = isMemberDayOn
  ? Math.max(1, Number(memberPolicy!.memberDay.pointsMultiple) || 1) : 1;

// 积分抵扣：开单只校验额度，真正扣减在支付确认时（避免未付款先扣积分）
// 具体抵多少钱要等应收算出来才按「抵现规则」定（起兑 / 单笔比例上限 / 封顶）
const pointsUsed = Math.max(0, Math.floor(Number(req.pointsUsed ?? 0)));
let pointsAmount = new Decimal(0);
let memberCategoryId = 0;
if (pointsUsed > 0) {
  requirePerm('pos:points', '积分抵扣');
  if (!req.memberId) throw new BizException(Code.PARAM_ERROR, '使用积分抵扣需先识别会员');
  const member = await this.db.one<any>(
    'SELECT id, points, member_category_id FROM member WHERE id=? AND is_deleted=0 AND (store_id=? OR store_id=0)',
    [req.memberId, storeId],
  );
  if (!member) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
  if (pointsUsed > Number(member.points ?? 0)) {
    throw new BizException(Code.POINTS_NOT_ENOUGH, `会员积分不足，当前 ${member.points ?? 0} 分`);
  }
  memberCategoryId = Number(member.member_category_id) || 0;
}
    return {
      storeId, user, req, limits, pointsRate, promo, memberPolicy, isMemberDayOn,
      memberDayLabel, memberDayMultiple, pointsUsed, memberCategoryId,
      shiftId: null, audits: [], lines: [],
    };
  }

  /**
   * 整单算钱：会员类别折扣 → 整单折扣 → 抹零 → 整单促销 → 多券叠加 → 积分抵现 → 应收。
   * 每一步都往 ctx.audits 里记一条（改价/打折/抹零/券/积分要能在操作日志里追）。
   * 抽出来是因为这段只有「钱怎么从原价变成应收」，与单行定价、与落库都是不同的事。
   */
  private async computePayable(
    tx: DbLike,
    ctx: OrderCtx,
    original: Decimal,
    totalQty: number,
  ): Promise<{
    discount: Decimal;
    memberDiscount: Decimal;
    promoAmount: Decimal;
    couponDiscount: Decimal;
    couponInstanceId: number | null;
    couponCodeId: number | null;
    usedCouponIds: number[];
    rounding: Decimal;
    pointsAmount: Decimal;
    payable: Decimal;
    orderPromo: any;
    promoNotes: string[];
    remark: string | null;
  }> {
    // 积分抵现金额要等抵现规则算出来才有值，先给 0，后面按规则赋值
    let pointsAmount = new Decimal(0);
    const discount = new Decimal(ctx.req.discountAmount ?? 0);
    const roundingFromClient = ctx.req.roundingAmount !== undefined && ctx.req.roundingAmount !== null;
    let rounding = new Decimal(ctx.req.roundingAmount ?? 0);
    if (discount.lt(0)) throw new BizException(Code.PARAM_ERROR, '优惠金额不能为负数');
    // 抹零规则：后台「设置中心 → 收银与结算 → 结算与抹零」
    const roundRule = await readRoundingRule(this.db as any, ctx.storeId);

    // 会员类别折扣（如 8.5 折）：服务端按类别配置自己算，不吃收银员「打折」权限与角色最低折扣限制
    let memberDiscount = new Decimal(0);
    if (ctx.memberPolicy && ctx.memberPolicy.mode === 2) {
      memberDiscount = original.mul(HUNDRED.minus(ctx.memberPolicy.discountRate)).div(HUNDRED).toDecimalPlaces(2);
      if (memberDiscount.gt(0)) {
        ctx.audits.push({
          action: 'member_discount',
          label: ctx.isMemberDayOn ? `会员日折扣（${ctx.memberDayLabel}）` : '会员折扣',
          before: original.toString(), after: memberDiscount.toString(),
          categoryName: ctx.memberPolicy.categoryName, rate: ctx.memberPolicy.discountRate,
          memberDay: ctx.isMemberDayOn ? ctx.memberDayLabel : '',
        });
      }
    }

    if (discount.gt(0)) {
      requirePerm('pos:discount', '整单折扣');
      if (original.gt(0)) {
        const afterRate = original.sub(discount).div(original).mul(HUNDRED);
        if (ctx.limits.maxDiscountRate > 0 && afterRate.lt(ctx.limits.maxDiscountRate)) {
          throw new BizException(Code.FORBIDDEN,
            `整单折扣 ${afterRate.toDecimalPlaces(2)}% 低于角色允许的最低折扣 ${ctx.limits.maxDiscountRate}%`);
        }
      }
      ctx.audits.push({ action: 'discount', label: '整单折扣', before: original.toString(), after: discount.toString() });
    }
    if (rounding.gt(0)) {
      requirePerm('pos:rounding', '抹零');
      ctx.audits.push({ action: 'rounding', label: '抹零', amount: rounding.toString() });
    } else if (rounding.lt(0)) {
      // 负数抹零 = 四舍五入的「入」（顾客多付几分）。只有后台开了四舍五入、
      // 且本单收款通道参与抹零时才认，防止扫码/储值单也被「进位」
      const methodOk = !ctx.req.payMethod || roundingAppliesTo(roundRule, ctx.req.payMethod);
      const carryAllowed = roundRule.enabled && (Number(roundRule.mode) === 3 || Number(roundRule.mode) === 4) && methodOk;
      if (!carryAllowed) throw new BizException(Code.PARAM_ERROR, '优惠金额不能为负数');
      ctx.audits.push({ action: 'rounding_carry', label: '四舍五入进位', amount: rounding.abs().toString() });
    }
    if (ctx.pointsUsed > 0) {
      // 积分抵扣金额要等抵现规则算完才有值，审计日志统一在下面 pointsAmount 算完后写
    }

    // 整单级促销：满额折扣 / 满额满件减现（赠品与券只出提示，不自动入单）
    const orderPromo = ctx.promo.orderLevel(original, new Decimal(totalQty), !!ctx.req.memberId);
    const promoAmount = orderPromo.discount.gt(0) ? orderPromo.discount : new Decimal(0);
    if (promoAmount.gt(0)) {
      ctx.audits.push({
        action: 'promotion', label: '整单促销',
        before: original.toString(), after: promoAmount.toString(),
        promotionCode: orderPromo.code, schemeName: orderPromo.schemeName,
      });
    }
    const promoNotes = [...(orderPromo.gifts || []), ...(orderPromo.notes || [])];

    // 会员券：Windows 收银台可一单叠多张（报文 coupon_ids），逐张按券规则重算并累加抵扣；
    // 老口径 couponInstanceId（单张）仍然认，两者取其一。
    let couponDiscount = new Decimal(0);
    let couponInstanceId: number | null = null;
    let couponCodeId: number | null = null;
    const usedCouponIds: number[] = [];
    const orderLines = ctx.lines.map((l) => ({
      productId: Number(l.product.id),
      categoryId: l.product.category_id != null ? Number(l.product.category_id) : null,
      brandId: l.product.brand_id != null ? Number(l.product.brand_id) : null,
      supplierId: l.product.supplier_id != null ? Number(l.product.supplier_id) : null,
      qty: l.qty.toNumber(),
      amount: l.subtotal,
    }));
    const couponIds = Array.isArray(ctx.req.couponInstanceIds) && ctx.req.couponInstanceIds.length
      ? ctx.req.couponInstanceIds.map((n) => Number(n)).filter((n) => n > 0)
      : (Number(ctx.req.couponInstanceId) > 0 ? [Number(ctx.req.couponInstanceId)] : []);
    if (couponIds.length) {
      // 多券叠加：每张券只能抵「这一单还没被抵掉的钱」。
      // 以前每张券都按整单原价独立算，两张券叠一起就把应收算成负数，最后只靠
      // 「应收金额不能为负」兜底，收银员看不出是哪张券的问题，只能一张张试删。
      const couponRemainOf = () => original.sub(memberDiscount).sub(promoAmount).sub(discount).sub(couponDiscount);
      for (const cid of couponIds) {
        const remain = couponRemainOf();
        if (remain.lte(0)) {
          throw new BizException(Code.PARAM_ERROR, '前面的券已把本单抵完，后面这张券没有可抵扣金额，请去掉多余的券');
        }
        const res = await this.coupon.resolveForOrder(
          tx, cid, ctx.req.memberId ?? null,
          orderLines,
          ctx.storeId,
          !!ctx.memberPolicy && ctx.memberPolicy.mode !== 0,
          remain,
        );
        couponDiscount = couponDiscount.add(res.quote.discount);
        usedCouponIds.push(res.instanceId);
        if (!couponInstanceId) couponInstanceId = res.instanceId;
        ctx.audits.push({
          action: 'coupon', label: '核销优惠券',
          couponInstanceId: res.instanceId, couponName: res.couponName,
          amount: res.quote.discount.toString(), detail: res.quote.detail,
        });
      }
    } else if (ctx.req.couponCode) {
      // 打印券（纸质券）：按券号核销，一个订单只能用一张，可与会员券互斥
      const res = await this.coupon.resolveForOrderByCode(
        tx, String(ctx.req.couponCode), ctx.req.couponPassword ?? null, ctx.req.memberId ?? null,
        orderLines, ctx.storeId, !!ctx.memberPolicy && ctx.memberPolicy.mode !== 0,
      );
      couponDiscount = res.quote.discount;
      couponCodeId = res.codeId;
      ctx.audits.push({
        action: 'coupon', label: '核销打印券',
        couponCode: res.code, couponName: res.couponName,
        amount: couponDiscount.toString(), detail: res.quote.detail,
      });
    }

    // 自动抹零：客户端没传抹零额时，按后台规则由服务端算。
    // 只对本单收款通道在「参与抹零的付款方式」里时才生效——扫码/储值/券实收不抹零；
    // 没带 payMethod 的老客户端（如旧安卓）一律不自动抹零，避免把扫码单少收钱。
    if (!roundingFromClient && roundingAppliesTo(roundRule, ctx.req.payMethod)) {
      const baseForRound = original.sub(memberDiscount).sub(promoAmount).sub(couponDiscount).sub(discount);
      rounding = computeRounding(baseForRound, roundRule);
      if (!rounding.eq(0)) {
        ctx.audits.push({
          action: rounding.gt(0) ? 'rounding' : 'rounding_carry',
          label: (rounding.gt(0) ? '自动抹零（' : '自动进位（') + roundingModeText(roundRule) + '）',
          amount: rounding.abs().toString(),
        });
      }
    }

    // 积分抵现：按抵现规则把积分数折成钱，并校验起兑门槛 / 单笔比例上限 / 封顶金额
    if (ctx.pointsUsed > 0) {
      const deduct = await this.points.resolveDeduct(ctx.storeId, ctx.memberCategoryId, tx);
      ctx.pointsRate = new Decimal(1).div(deduct.pointsPerYuan);
      if (deduct.minPoints > 0 && ctx.pointsUsed < deduct.minPoints) {
        throw new BizException(Code.PARAM_ERROR, `该会员卡积分抵现需满 ${deduct.minPoints} 分起兑`);
      }
      const beforePoints = original.sub(memberDiscount).sub(promoAmount).sub(couponDiscount).sub(discount).sub(rounding);
      pointsAmount = new Decimal(ctx.pointsUsed).div(deduct.pointsPerYuan).toDecimalPlaces(2, Decimal.ROUND_DOWN);
      let limit = beforePoints.mul(deduct.maxRatio).div(100).toDecimalPlaces(2, Decimal.ROUND_DOWN);
      if (deduct.maxAmount > 0) limit = Decimal.min(limit, new Decimal(deduct.maxAmount));
      if (limit.lt(0)) limit = new Decimal(0);
      if (pointsAmount.gt(limit)) {
        throw new BizException(Code.PARAM_ERROR,
          `本单积分最多抵 ¥${limit.toFixed(2)}（${deduct.name}），请减少抵扣积分`);
      }
      // 金额此时才确定，按实际抵扣金额记审计（以前写在计算之前，日志里永远是 0）
      ctx.audits.push({
        action: 'points', label: '积分抵扣',
        amount: pointsAmount.toString(), before: `0`, after: String(ctx.pointsUsed),
      });
    }

    const payable = original.sub(memberDiscount).sub(promoAmount).sub(couponDiscount).sub(discount).sub(rounding).sub(pointsAmount).toDecimalPlaces(2);
    // 兑换券可以把整单抵到 0 元（0 元单合法），但没任何优惠却不收钱要拦住；
    // 纯兑奖单（免费兑换整单 0 元）也必须放行，否则兑奖窗确认后一结算就被拒
    const hasPrizeLine = ctx.lines.some((l) => l.isPrize === 1);
    if (payable.lt(0)) throw new BizException(Code.PAY_AMOUNT_ERROR, '应收金额不能为负');
    if (!hasPrizeLine && payable.lte(0) && couponDiscount.lte(0) && promoAmount.lte(0) && discount.add(memberDiscount).lte(0) && pointsAmount.lte(0)) {
      throw new BizException(Code.PAY_AMOUNT_ERROR, '应收金额必须大于0');
    }
    if (payable.eq(0)) { /* 券全额抵扣，0 元单 */ }

    const remarkParts = [ctx.req.remark ?? ''];
    if (promoNotes.length) remarkParts.push('促销：' + promoNotes.join('；'));
    if (couponDiscount.gt(0)) remarkParts.push(`优惠券抵扣 ¥${couponDiscount.toFixed(2)}`);
    const remark = remarkParts.filter(Boolean).join(' | ') || null;
    return {
      discount, memberDiscount, promoAmount, couponDiscount,
      couponInstanceId, couponCodeId, usedCouponIds,
      rounding, pointsAmount, payable, orderPromo, promoNotes, remark,
    };
  }
  /** 本店收银员当前进行中的班次（兑奖台账、交班统计都要挂它）；没有就 null */
  private async currentShiftId(tx: DbLike, storeId: number, userId: number): Promise<number | null> {
    const openShift = await tx.one<any>(
      `SELECT id FROM cashier_shift
        WHERE store_id=? AND cashier_id=? AND status=1
        ORDER BY id DESC LIMIT 1`,
      [storeId, userId ?? 0],
    ).catch(() => null);
    return openShift?.id ?? null;
  }

  /** 门店能不能收银：存在、启用、且门店档案勾了「允许零售」（不勾只能做配送/出入库） */
  private async assertStoreOpenForRetail(storeId: number): Promise<void> {
    const storeRow = await this.db.one<any>(
      'SELECT id, name, status, allow_retail FROM store WHERE id=? AND is_deleted=0 LIMIT 1',
      [storeId],
    );
    if (!storeRow) throw new BizException(Code.PARAM_ERROR, '收银门店不存在，请重新选择门店');
    if (Number(storeRow.status) !== 1) throw new BizException(Code.PARAM_ERROR, `门店「${storeRow.name}」已停用，不能开单`);
    // 门店档案「允许零售」：不勾就不允许在收银台开单（门店只能做配送/出入库）
    if (Number(storeRow.allow_retail) !== 1) {
      throw new BizException(Code.PARAM_ERROR, `门店「${storeRow.name}」未开启「允许零售」，不能收银开单`);
    }
  }

  /**
   * 构建订单的一行：取商品与生鲜等级、定会员价/促销价、跑改价与折扣与低于成本价校验、
   * 处理赠品与兑奖行，并把审计项压进 ctx.audits。返回本行小计与数量，由 create 累加。
   *
   * 抽出来的原因：这几百行是「一行商品怎么定价、能不能卖」的全部规则，
   * 和「整单怎么算、怎么落库」是两件事；混在 create 里时改一条规则要通读 500 行。
   */
  private async buildOrderLine(
    tx: DbLike,
    ctx: OrderCtx,
    it: any,
  ): Promise<{ subtotal: Decimal; qtyNum: number }> {
    const p = await tx.one<any>(
      'SELECT * FROM product WHERE id=? AND is_deleted=0 AND (store_id=0 OR store_id=?)',
      [it.productId, currentStoreId()],
    );
    if (!p) throw new BizException(Code.PRODUCT_NOT_FOUND, '商品不存在或已下架');
    // 基准价先套门店价（1.52.2 修）：调价单审核后共享商品新价只在 store_product_price，
    // 不套就会把「按门店新价卖」判成人工改价（触发改价权限、毛利按档案价算错）。
    await applyStorePrices(tx as any, currentStoreId(), [p]);
    // 生鲜分级：等级只是「换个条码换个价」，商品主体仍是主商品，
    // 库存、成本、单据全部记在主商品 p 上，这里只把售价换成等级价。
    let grade: any = null;
    if ((it as any).gradeId) {
      grade = await tx.one<any>(
        'SELECT * FROM product_grade WHERE id=? AND product_id=? AND status=1',
        [(it as any).gradeId, p.id],
      );
      if (!grade) throw new BizException(Code.PARAM_ERROR, `「${p.name}」的等级已停用或不存在，请重新扫码`);
    }
    const itemName = grade ? `${p.name} ${grade.name}` : p.name;
    const itemBarcode = grade ? String(grade.barcode ?? '') : (p.barcode ?? null);
    // 可售性看五级状态（1新品 / 2正常 / 3停购 可卖，4停售 / 5淘汰 不可卖），
    // 与扫码取商品、POS 商品下发（status IN (1,2,3)）保持同一口径
    const pMeta = PRODUCT_STATUS_META[Number(p.status ?? 0)];
    if (!pMeta?.canSell) {
      const label = pMeta?.label ?? (Number(p.status) === 0 ? '未设置状态' : '未知状态');
      throw new BizException(Code.PRODUCT_OFF_SHELF, `商品「${p.name}」当前为「${label}」，不允许销售`);
    }
    const qty = new Decimal(it.qty ?? 0);
    if (qty.lte(0)) throw new BizException(Code.PARAM_ERROR, '商品数量必须大于 0');
    // 允许小数销售：标品只许整数（防止「一箱牛奶卖 0.01 箱」），生鲜/称重最多 3 位小数
    const allowDec = Number(p.allow_decimal_qty) === 1;
    if (!allowDec && !qty.isInteger()) {
      throw new BizException(Code.PARAM_ERROR, `商品「${p.name}」按件销售，数量必须为整数`);
    }
    if (allowDec && qty.decimalPlaces() > 3) {
      throw new BizException(Code.PARAM_ERROR, `商品「${p.name}」数量最多 3 位小数`);
    }

    // 会员取价：价格优惠按类别里的档位取会员价一/二/三；折扣优惠/不参与优惠一律按零售价，
    // 折扣在整单上统一打，避免「行上折一次、整单再折一次」。
    // 等级商品的价格就是等级价（等级不参与会员价档位，避免两级价格互相打架）。
    // 生鲜双单位：按包装卖（1 盒 = 0.5kg）。包装价是明码标价，不参与会员价与促销，
    // 所以基准价直接取「包装价 ÷ 换算系数」的每库存单位价，收银台传同值就不会被判成改价。
    const pkg = (it as any).pkg && Number((it as any).pkg.factor) > 0 ? (it as any).pkg : null;
    const pkgFactor = pkg ? new Decimal(pkg.factor) : null;
    const memberPrice = !pkg && !grade && ctx.memberPolicy && ctx.memberPolicy.mode === 1
      ? memberPriceOf(p, ctx.memberPolicy.priceLevel)
      : null;
    // 没配会员类别时的兜底：按档案 member_price，但同样要「低于零售价」才生效（1.53.2 会员价倒挂）
    const memberPriceFallback = ctx.req.memberId ? memberPriceCap(p.member_price, p.sale_price) : null;
    const basePrice = pkg
      ? new Decimal(pkg.price ?? 0).div(pkgFactor as Decimal)
      : (grade
        ? new Decimal(grade.sale_price ?? 0)
        : (ctx.memberPolicy
          ? (memberPrice ?? new Decimal(p.sale_price))
          : (memberPriceFallback ?? new Decimal(p.sale_price))));
    let price = basePrice;
    let promoHit: PromoHit | null = null;

    // ★ 收银台赠品/兑奖行（Windows 端 items[].source=gift|prize）：
    //   这些行必须按 0 元入账、照常出库，不能走促销定价，也不能被当成「改价 100%」
    //   触发 pos:price / 低于成本价 拦截 —— 否则手工赠送与 0 元兑奖一结算就整单被拒。
    const isGift = it.isGift === true;
    const giftKind = String(it.giftKind || (isGift ? 'promo' : '')).toLowerCase();
    if (isGift && giftKind === 'manual') requirePerm('pos:gift', '手工赠送');
    // 兑奖行（方案 v1.2）：兑奖价按「收银台传来的价 → 商品档案规则」顺序取，
    // 免费兑换 0 元、加价兑换收 1 元都要能走通；兑奖不做按钮权限（需求方口径）
    const isPrize = isGift && giftKind === 'prize';
    let prizeRule = '';
    if (isGift) {
      if (isPrize) {
        // 兑奖必须是商品档案里开启过兑奖的商品，防止把普通商品当 0 元行刷出去
        if (Number(p.is_prize ?? 0) !== 1) {
          throw new BizException(Code.PARAM_ERROR, `「${itemName}」不是兑奖商品，不能按兑奖出库`);
        }
        // 兑奖价一律以商品档案规则为准，不再采信收银台传来的价：
        // 以前加价购传 0 就能白拿（客户端可伪造）。免费兑换=0，加价兑换=档案里的加价金额。
        prizeRule = String(p.prize_rule || '');
        const param = new Decimal(p.prize_param ?? 0);
        price = (prizeRule === 'plusbuy' || prizeRule === 'amount') ? param : new Decimal(0);
        if (price.lt(0)) price = new Decimal(0);
        // 每店每日兑奖上限：管理手段（防内部私兑），不是权限
        const dailyLimit = Number(p.prize_daily_limit || 0);
        if (dailyLimit > 0) {
          const done = await tx.one<any>(
            `SELECT COALESCE(SUM(i.qty),0) q FROM sales_order_item i
               JOIN sales_order o ON o.id=i.order_id
              WHERE i.store_id=? AND i.product_id=? AND i.is_prize=1
                AND o.status<>4 AND o.created_at>=CURDATE() AND o.created_at<CURDATE()+INTERVAL 1 DAY`,
            [currentStoreId(), p.id],
          );
          const used = new Decimal(done?.q ?? 0).add(qty);
          if (used.gt(dailyLimit)) {
            throw new BizException(Code.PARAM_ERROR,
              `「${itemName}」今日兑奖已达上限 ${dailyLimit} 瓶（已兑 ${Number(done?.q ?? 0)}），请明天再兑`);
          }
        }
      } else {
        price = new Decimal(0);
      }
      ctx.audits.push({
        action: 'gift', label: isPrize ? '兑奖出库' : (giftKind === 'manual' ? '手工赠送' : '赠品'),
        productId: p.id, productName: itemName,
        before: basePrice.toString(), after: price.toString(),
      });
    }

    // 促销价：只有收银没手工改价时才由系统定价（人工改价优先，避免互相打架）；
    // 等级商品不套主商品的促销价，否则主商品的促销会把等级价覆盖掉
    if (!isGift && it.unitPrice == null && !grade && !pkg) {
      promoHit = ctx.promo.priceOf(
        { productId: p.id, categoryId: p.category_id, brandId: p.brand_id, supplierId: p.supplier_id },
        qty, !!ctx.req.memberId, basePrice, new Decimal(p.sale_price ?? 0),
      );
      if (promoHit) price = promoHit.price;
    }

    if (!isGift && it.unitPrice != null) {
      const given = new Decimal(it.unitPrice);
      // P2 修复（2026-12-22）：单价必须 > 0。以前只比「偏差百分比」，
      // 传 unitPrice=0 或负数时（金额为 0 或反向），因为跟基准价不同也只校验幅度，
      // 遇到基准价为 0 的商品还能直接绕过改价权限，白送商品。
      if (!given.isFinite() || given.lte(0)) {
        throw new BizException(Code.PARAM_ERROR, `「${itemName}」单价必须大于 0`);
      }
      // 收银端可能按「档案会员价」上报行价：会员价被 1.53.2 封顶到零售价后，
      // 客户端手里还是 55 而基准是 50 —— 这种不算人工改价，否则调完价会员单全要改价权限。
      const isArchiveMember = ctx.req.memberId && p.member_price != null
        && given.eq(new Decimal(p.member_price)) && basePrice.lt(new Decimal(p.member_price));
      if (!given.eq(basePrice) && !isArchiveMember) {
        requirePerm('pos:price', '改价');
        if (basePrice.gt(0)) {
          const diffRate = given.minus(basePrice).abs().div(basePrice).mul(HUNDRED);
          if (ctx.limits.maxPriceChangeRate <= 0) {
            throw new BizException(Code.FORBIDDEN, `当前角色不允许改价：${itemName}`);
          }
          if (diffRate.gt(ctx.limits.maxPriceChangeRate)) {
            throw new BizException(Code.FORBIDDEN,
              `「${itemName}」改价幅度 ${diffRate.toDecimalPlaces(2)}% 超过角色上限 ${ctx.limits.maxPriceChangeRate}%`);
          }
        }
        price = given;
        ctx.audits.push({
          action: 'change_price', label: '收银改价',
          productId: p.id, productName: itemName,
          before: basePrice.toString(), after: given.toString(),
        });
      } else if (isArchiveMember) {
        // 老客户端按「档案会员价」上报、后端已按零售价兜底：不占改价权限，但要留痕。
        // 万一收银员是真想按会员价加价卖，事后能从这条记录看出来少收了多少钱。
        ctx.audits.push({
          action: 'member_price_legacy', label: '会员价按零售价兜底',
          productId: p.id, productName: itemName,
          before: new Decimal(p.member_price).toString(), after: basePrice.toString(),
        });
      }
    }

    // 成本价按设置中心「库存成本口径」取（加权平均 / 批次先入先出），
    // 与收银台商品下发、扫码同一份算法（1.54.3 前这里取「可用量最大的单仓」，跟列表对不上）。
    // 1.54.4：口径一单只读一次、同一商品多行只查一次库存，否则 30 行单要跑 60 条 SQL。
    if (!ctx.stockCostMode) ctx.stockCostMode = await readStockCostMode(tx as any, ctx.storeId);
    if (!ctx.stockCostCache) ctx.stockCostCache = new Map<number, Decimal | null>();
    const pidKey = Number(p.id);
    let stockCost = ctx.stockCostCache.get(pidKey);
    if (stockCost === undefined) {
      stockCost = await stockCostOf(tx as any, ctx.storeId, pidKey, ctx.stockCostMode);
      ctx.stockCostCache.set(pidKey, stockCost);
    }
    const cost = stockCost ?? new Decimal(p.cost_price ?? 0);
    // 促销价是系统定的，算促销时不再按「低于成本价」拦截收银员
    if (!isGift && !promoHit && cost.gt(0) && price.lt(cost)) {
      requirePerm('pos:price:below-cost', '低于成本价销售');
      if (!ctx.limits.allowBelowCost) throw new BizException(Code.FORBIDDEN, '当前角色不允许低于成本价销售');
      ctx.audits.push({
        action: 'below_cost', label: '低于成本价销售',
        productId: p.id, productName: itemName,
        before: cost.toString(), after: price.toString(),
      });
    }

    const rate = isGift ? HUNDRED : (it.discountRate != null ? new Decimal(it.discountRate) : HUNDRED);
    if (rate.lt(HUNDRED)) {
      requirePerm('pos:discount', '打折');
      if (ctx.limits.maxDiscountRate > 0 && rate.lt(ctx.limits.maxDiscountRate)) {
        throw new BizException(Code.FORBIDDEN,
          `「${itemName}」折扣 ${rate.toDecimalPlaces(2)}% 低于角色允许的最低折扣 ${ctx.limits.maxDiscountRate}%`);
      }
      ctx.audits.push({
        action: 'discount', label: '单品打折',
        productId: p.id, productName: itemName, before: '100', after: rate.toString(),
      });
    }
    if (rate.lte(0)) throw new BizException(Code.PARAM_ERROR, '折扣率必须大于 0');

    const subtotal = price.mul(qty).mul(rate).div(HUNDRED).toDecimalPlaces(2);
    if (promoHit) {
      ctx.audits.push({
        action: 'promotion', label: '促销生效',
        productId: p.id, productName: p.name,
        before: basePrice.toString(), after: price.toString(),
        promotionCode: promoHit.code, schemeName: promoHit.schemeName,
      });
    }
    ctx.lines.push({
      product: p, qty, price, rate, subtotal, cost,
      gradeId: grade ? Number(grade.id) : null,
      gradeName: grade ? String(grade.name) : null,
      itemName, itemBarcode,
      // 双单位行：包装信息带到落库处，明细据此记包装名与卖出包装数
      pkg: pkg ? { id: Number(pkg.id), name: String(pkg.name), factor: Number(pkg.factor) } : null,
      promo: promoHit,
      isPresale: it.presale != null ? (it.presale ? 1 : 0) : p.is_presale,
      isPrize: isPrize ? 1 : 0,
      prizeRule: isPrize ? prizeRule : '',
    });
    return { subtotal, qtyNum: qty.toNumber() };
  }

/** 支付确认（委托 PaymentService，幂等；积分在支付成功时扣减与累加） */
  async pay(orderId: number, channel: string, channelTradeNo: string | undefined, paidAmount: number, extra?: any) {
    await this.paymentService.confirmPay(orderId, channel, channelTradeNo, new Decimal(paidAmount), extra);
    return this.detail(orderId);
  }

  /**
   * 取消（放弃）未收款订单。
   *
   * 以前开单就核销优惠券、又没有取消入口：收银员开好单发现拿错商品、顾客跑了，
   * 单子永远停在「待支付」，券也永远显示「已使用」，会员找上门还得人工改库。
   * 这里把订单置为已取消，并把本单核销的券/打印券退回未使用。
   * 已收过钱的单不许取消（必须走退货退款，否则钱和货对不上）。
   */
  async cancelOrder(orderId: number, reason?: string) {
    requirePerm('pos:sell', '取消订单');
    await this.db.transaction(async (tx) => {
      const o = await tx.one<any>('SELECT * FROM sales_order WHERE id=? FOR UPDATE', [orderId]);
      if (!o) throw new BizException(Code.ORDER_NOT_FOUND, '订单不存在');
      assertStoreAccess(o.store_id);
      if (Number(o.status) === 4) return; // 已取消，幂等
      if (Number(o.status) === 2 || new Decimal(o.paid_amount ?? 0).gt(0)) {
        throw new BizException(Code.PARAM_ERROR, '订单已收款，不能取消，请走退货退款');
      }
      await this.coupon.revertByOrder(tx, Number(o.id));
      const remark = [o.remark, `取消原因：${reason || '收银员放弃本单'}`].filter(Boolean).join('；').slice(0, 200);
      await tx.execute(
        "UPDATE sales_order SET status=4, remark=?, updated_at=NOW() WHERE id=? AND status IN (1,5)",
        [remark, orderId],
      );
    });
    return this.detail(orderId);
  }

  /**
   * 兜底清理：把超过 2 小时仍待支付、且核销过券的单自动取消，退券。
   * 没有独立定时进程，就在开单前顺手扫一次（10 分钟最多一次，最多 200 单），
   * 避免收银员直接关掉窗口/断电留下的死单长期占着券。
   */
  private lastSweepAt = 0;
  private async sweepStaleOrders() {
    if (Date.now() - this.lastSweepAt < 10 * 60 * 1000) return;
    this.lastSweepAt = Date.now();
    try {
      const rows = await this.db.query<any[]>(
        `SELECT id FROM sales_order
          WHERE status=1 AND created_at < DATE_SUB(NOW(), INTERVAL 2 HOUR)
            AND (coupon_instance_id IS NOT NULL OR coupon_code_id IS NOT NULL)
          ORDER BY id LIMIT 200`,
      );
      for (const r of rows) {
        await this.db.transaction(async (tx) => {
          const o = await tx.one<any>('SELECT * FROM sales_order WHERE id=? FOR UPDATE', [r.id]);
          if (!o || Number(o.status) !== 1 || new Decimal(o.paid_amount ?? 0).gt(0)) return;
          await this.coupon.revertByOrder(tx, Number(o.id));
          await tx.execute(
            "UPDATE sales_order SET status=4, remark=CONCAT(IFNULL(remark,''),'；超时未支付自动取消') WHERE id=? AND status=1",
            [r.id],
          );
        });
      }
    } catch {
      // 清理失败不影响开单
    }
  }

  async detail(id: number, db: DbLike = this.db) {
    const o = await db.one<any>(
      `SELECT o.*, s.name store_name, u.real_name cashier_name,
              m.member_no member_no, m.name member_name, m.phone member_phone, m.card_no member_card
       FROM sales_order o
       LEFT JOIN store s ON s.id=o.store_id
       LEFT JOIN sys_user u ON u.id=o.cashier_id
       LEFT JOIN member m ON m.id=o.member_id
       WHERE o.id=?`, [id],
    );
    if (!o) throw new BizException(Code.ORDER_NOT_FOUND, '订单不存在');
    // P1：订单详情按门店隔离（本店下单后的回读、总部切店查看都走这里）
    assertStoreAccess(o.store_id);
    const items = await db.query<any[]>(
      `SELECT i.*, p.sku product_sku
       FROM sales_order_item i
       LEFT JOIN product p ON p.id=i.product_id
       WHERE i.order_id=? ORDER BY i.id`, [id],
    );
    const payments = await db.query<any[]>(
      'SELECT id, channel, amount, refunded_amount, status, paid_at, channel_trade_no FROM sales_payment WHERE order_id=? ORDER BY id',
      [id],
    );
    const vo = this.toVO(o, items);
    return {
      ...vo,
      cashierName: o.cashier_name || undefined,
      memberNo: o.member_no || undefined,
      memberName: o.member_name || undefined,
      memberPhone: o.member_phone || undefined,
      memberCardNo: o.member_card || undefined,
      payments: payments.map((p) => ({
        id: Number(p.id),
        channel: p.channel,
        amount: Number(p.amount),
        refundedAmount: Number(p.refunded_amount ?? 0),
        status: Number(p.status ?? 1),
        paidAt: p.paid_at ?? undefined,
        tradeNo: p.channel_trade_no || undefined,
      })),
    };
  }

  async getByOrderNo(orderNo: string) {
    const o = await this.db.one<any>('SELECT * FROM sales_order WHERE order_no=? LIMIT 1', [orderNo]);
    if (!o) throw new BizException(Code.ORDER_NOT_FOUND, '订单不存在');
    return this.detail(o.id);
  }

  async list(f: any = {}, page = 1, size = 20) {
    const storeId = currentStoreId();
    // 总部视角（未选门店 / 选“全部门店”）不按门店过滤，门店视角只看本店
    const where: string[] = ['1=1'];
    const params: any[] = [];
    // 门店：页面显式指定（>0）优先，否则按当前操作门店
    const fStore = Number(f.storeId || 0) || 0;
    if (fStore > 0) {
      // 门店账号只能查本店；总部切店后也只认所选门店（数据权限在 assertStoreAccess 内统一校验）
      assertStoreAccess(fStore);
      where.push('o.store_id=?'); params.push(fStore);
    } else if (storeId > 0) {
      where.push('o.store_id=?'); params.push(storeId);
    }
    // 数据权限：非「全部机构」的账号，即便不传 storeId 也只能看授权门店
    const scopeIds = storeScopeIds();
    if (scopeIds) { where.push('o.store_id IN (?)'); params.push(scopeIds); }
    if (f.cashierId > 0) { where.push('o.cashier_id=?'); params.push(Number(f.cashierId)); }
    if (f.status != null) { where.push('o.status=?'); params.push(Number(f.status)); }
    if (f.paymentMethod) { where.push('o.payment_method=?'); params.push(String(f.paymentMethod)); }
    // 来源筛选（Windows 收银台 / 安卓收款机 / 自助收款机 / Web）：自助机无人值守，单要能一键筛出来核对
    if (f.source) { where.push('o.source=?'); params.push(String(f.source).toUpperCase()); }
    // 网页收银再细分到平台（1.52.0）：光看「Web 收银台」分不出手机浏览器还是电脑浏览器，
    // 手机端排查支付问题要能一键筛「安卓 Chrome / iOS Safari」。只作用在显示列，不动 source 口径。
    if (f.sourcePlatform) { where.push('o.source_platform=?'); params.push(String(f.sourcePlatform).slice(0, 32)); }
    if (f.keyword) {
      where.push('(o.order_no LIKE ? OR o.external_no LIKE ?)');
      params.push(`%${f.keyword}%`, `%${f.keyword}%`);
    }
    if (f.dateFrom) { where.push('o.created_at >= ?'); params.push(`${f.dateFrom} 00:00:00`); }
    if (f.dateTo) { where.push('o.created_at <= ?'); params.push(`${f.dateTo} 23:59:59`); }
    if (Number.isFinite(Number(f.amountMin)) && f.amountMin !== undefined) {
      where.push('COALESCE(o.paid_amount,0) >= ?'); params.push(Number(f.amountMin));
    }
    if (Number.isFinite(Number(f.amountMax)) && f.amountMax !== undefined) {
      where.push('COALESCE(o.paid_amount,0) <= ?'); params.push(Number(f.amountMax));
    }
    // 商品：按明细里的商品名 / 条码 / 商品编码匹配
    if (f.product) {
      const kw = `%${f.product}%`;
      where.push(`EXISTS (SELECT 1 FROM sales_order_item i LEFT JOIN product p ON p.id=i.product_id
        WHERE i.order_id=o.id AND (i.product_name LIKE ? OR i.barcode LIKE ? OR p.sku LIKE ?))`);
      params.push(kw, kw, kw);
    }
    // 会员：会员号 / 手机号 / 姓名 / 卡号
    if (f.member) {
      const kw = `%${f.member}%`;
      where.push(`EXISTS (SELECT 1 FROM member m2 WHERE m2.id=o.member_id
        AND (m2.member_no LIKE ? OR m2.phone LIKE ? OR m2.name LIKE ? OR m2.card_no LIKE ?))`);
      params.push(kw, kw, kw, kw);
    }
    const w = where.join(' AND ');
    const total = (await this.db.one<any>(`SELECT COUNT(*) c FROM sales_order o WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT o.*, s.name store_name, u.real_name cashier_name,
              m.member_no member_no, m.name member_name, m.phone member_phone
       FROM sales_order o
       LEFT JOIN store s ON s.id=o.store_id
       LEFT JOIN sys_user u ON u.id=o.cashier_id
       LEFT JOIN member m ON m.id=o.member_id
       WHERE ${w} ORDER BY o.created_at DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    // 列表带出商品摘要（商品名×数量），避免「商品」列全是 '-'
    const byOrder = new Map<number, any[]>();
    if (rows.length) {
      const itemRows = await this.db.query<any[]>(
        `SELECT i.*, p.sku product_sku
         FROM sales_order_item i
         LEFT JOIN product p ON p.id=i.product_id
         WHERE i.order_id IN (?) ORDER BY i.id`, [rows.map((r) => r.id)],
      );
      itemRows.forEach((i) => {
        const k = Number(i.order_id);
        if (!byOrder.has(k)) byOrder.set(k, []);
        byOrder.get(k)!.push(i);
      });
    }
    return { records: rows.map((r) => this.toVO(r, byOrder.get(Number(r.id)) || [])), total, page, size };
  }

  /** 流水里出现过的付款方式，给筛选下拉用 */
  async paymentOptions(): Promise<string[]> {
    // 按门店过滤：连锁多店时 A 店自定义过的付款方式不该出现在 B 店的下拉里
    const scope = storeScopeIds();
    const params: any[] = [];
    let where = "payment_method IS NOT NULL AND payment_method<>''";
    if (scope && scope.length) {
      where += ` AND store_id IN (${scope.map(() => '?').join(',')})`;
      params.push(...scope);
    }
    const rows = await this.db.query<any[]>(
      `SELECT DISTINCT payment_method m FROM sales_order WHERE ${where} ORDER BY m`, params,
    );
    const list = rows.map((r) => String(r.m));
    // 常用渠道兜底放前面，保证下拉不会因为历史数据为空而空着
    for (const c of ['cash', 'wechat', 'alipay', 'card', 'balance', 'jucai']) {
      if (!list.includes(c)) list.push(c);
    }
    return list;
  }

  toVO(o: any, items: any[]) {
    const statusText = ['未知', '待支付', '已支付', '已退款', '已取消', '挂单'][o.status] ?? '未知';
    return {
      id: o.id, orderNo: o.order_no, externalNo: o.external_no,
      storeId: o.store_id, storeName: o.store_name || undefined,
      cashierId: o.cashier_id, cashierName: o.cashier_name || undefined,
      status: o.status, statusText,
      // 收银台来源：WEB=Web 收银台，ANDROID=安卓收款机，WINDOWS=Windows 收银台，POS=历史单
      // 网页收银再带一层细分平台（source_platform）：
      //   安卓手机 → 「Web 安卓收款机」、苹果手机 → 「Web 苹果收款机」（1.54.2 起按机型叫法显示）
      //   桌面浏览器 → 「Web 收银台 · Windows Chrome」，系统与浏览器都保留
      // 来源筛选与 52 张报表仍只认 source 这一档，口径不变
      source: o.source || undefined,
      sourceText: clientSourceFullText(o.source, o.source_platform),
      sourcePlatform: o.source_platform || undefined,
      paymentMethod: o.payment_method ?? undefined,
      originalAmount: Number(o.original_amount),
      promotionAmount: Number(o.promotion_amount ?? 0),
      promotionId: o.promotion_id ?? undefined,
      promotionCode: o.promotion_code || undefined,
      discountAmount: Number(o.discount_amount),
      roundingAmount: Number(o.rounding_amount ?? 0),
      payableAmount: Number(o.payable_amount),
      paidAmount: o.paid_amount != null ? Number(o.paid_amount) : undefined,
      changeAmount: o.change_amount != null ? Number(o.change_amount) : undefined,
      refundedAmount: Number(o.refunded_amount ?? 0),
      pointsUsed: Number(o.points_used ?? 0),
      pointsAmount: Number(o.points_amount ?? 0),
      couponAmount: Number(o.coupon_amount ?? 0),
      couponInstanceId: o.coupon_instance_id ?? undefined,
      couponCodeId: o.coupon_code_id ?? undefined,
      remark: o.remark || undefined,
      totalQty: o.total_qty,
      memberId: o.member_id ?? undefined,
      // 会员日快照：这单打的是哪个会员日的折、按几倍积分记，报表/对账能直接看
      memberDayTag: o.member_day_tag || undefined,
      memberDayPointsMultiple: o.member_day_points_multiple != null ? Number(o.member_day_points_multiple) : undefined,
      createdAt: o.created_at, paidAt: o.paid_at ?? undefined,
      items: items.map((i) => ({
        productId: i.product_id != null ? Number(i.product_id) : undefined,
        // 商品编码（product.sku）——流水明细要能和商品档案对上
        productCode: i.product_sku || undefined,
        productName: i.product_name, barcode: i.barcode || undefined, qty: Number(i.qty),
        refundQty: i.refund_qty != null ? Number(i.refund_qty) : 0,
        gradeId: i.grade_id != null ? Number(i.grade_id) : undefined,
        gradeName: i.grade_name || undefined,
        unitPrice: Number(i.unit_price), discountRate: i.discount_rate != null ? Number(i.discount_rate) : 100,
        subtotal: Number(i.subtotal),
        promotionCode: i.promotion_code || undefined,
        promotionName: i.promotion_name || undefined,
        promoSaving: i.promo_saving != null ? Number(i.promo_saving) : undefined,
        isPresale: i.is_presale,
      })),
    };
  }

  /**
   * 定单号：客户端给的是「纯数字 21 位」且没被占用 → 直接沿用（小票号=后台单号）；
   * 否则按规则现生成（时间14 + 设备3 + 流水4）。历史带字母的单号只留在老单上，新单不再产生。
   */
  private async pickOrderNo(tx: DbLike, storeId: number, req: CreateOrderRequest): Promise<string> {
    const preferred = String(req.orderNo ?? '').trim();
    if (/^\d{21}$/.test(preferred)) {
      const dup = await tx.query<any[]>('SELECT id FROM sales_order WHERE order_no=? LIMIT 1', [preferred]);
      if (!dup.length) return preferred;
    }
    return this.seq.ticketNo(storeId, req.deviceNo);
  }

  /** 积分抵扣比例：1 积分抵多少元（sys_config.points_deduct_rate，默认 0.01） */
  private async pointsRate(): Promise<Decimal> {
    const row = await this.db.one<any>(
      `SELECT config_value FROM sys_config WHERE store_id=0 AND config_key='points_deduct_rate' LIMIT 1`,
    );
    const v = Number(row?.config_value);
    return new Decimal(Number.isFinite(v) && v > 0 ? v : 0.01);
  }
}
