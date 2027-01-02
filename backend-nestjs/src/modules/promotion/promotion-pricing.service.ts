import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService } from '../../infra/db';

const HUNDRED = new Decimal(100);

/** 定价型促销方式：直接给促销价 */
const PRICE_SCHEMES = new Set(['item_special', 'qty_special', 'multiple_special']);
/** 折扣型促销方式：在基准价上打折 */
const RATE_SCHEMES = new Set(['item_discount', 'qty_discount', 'supplier_discount']);
/** 整单级促销方式：不改单价，改整单应收 */
const ORDER_SCHEMES = new Set([
  'order_amount_discount', 'order_amount_cutoff', 'order_qty_cutoff',
  'order_amount_gift', 'brand_gift', 'cheapest_gift',
  'order_amount_exchange', 'brand_exchange',
  'order_qty_coupon', 'order_amount_coupon', 'merge_promotion',
]);

export interface PromoHit {
  promotionId: number;
  code: string;
  mode: string;
  scheme: string;
  schemeName: string;
  scope: string;
  memberStack: boolean;
  /** 最终单价（定价型/折扣型） */
  price: Decimal;
  /** 本行优惠金额（单价 * 数量 - 实际金额），multiple 型按件数算出来 */
  saving: Decimal;
  amount: Decimal;
  note?: string;
}

export interface OrderPromoResult {
  promotionId?: number;
  code?: string;
  scheme?: string;
  mode?: string;
  schemeName?: string;
  discount: Decimal;
  gifts: string[];
  notes: string[];
}

export interface QuoteLineIn {
  productId: number;
  qty: Decimal | number;
  salePrice?: Decimal | string | number;
  memberPrice?: Decimal | string | number | null;
  categoryId?: number | null;
  brandId?: number | null;
  supplierId?: number | null;
  cost?: Decimal | string | number;
}

export interface QuoteLineOut {
  productId: number;
  qty: number;
  salePrice: number;
  memberPrice?: number;
  basePrice: number;      // 会员价优先后的基准价
  finalPrice: number;     // 促销后的成交单价
  amount: number;
  saved: number;
  promotionId?: number;
  promotionCode?: string;
  mode?: string;          // 促销模式（收银台「印章」标记用：特/折/减/赠/换/券/堆）
  schemeName?: string;
  note?: string;
}

export interface QuoteResult {
  isMember: boolean;
  lines: QuoteLineOut[];
  original: number;
  promotionDiscount: number;
  payable: number;
  gifts: string[];
  notes: string[];
  /** 命中的整单促销单（收银台给整单优惠行盖「减/折」印章用） */
  orderPromo?: { code: string; mode: string; schemeName: string } | null;
}

const MODE_NAMES: Record<string, string> = {
  special: '特价', discount: '折扣', cutoff: '减现', gift: '赠送',
  exchange: '换购', coupon: '赠券', merge: '融合',
};
const SCHEME_NAMES: Record<string, string> = {
  item_special: '指定商品特价', qty_special: '满一定件数后特价',
  combo_special: '组合特价', multiple_special: '逢倍数特价',
  item_discount: '指定折扣', qty_discount: '满一定件数后折扣',
  order_amount_discount: '单笔满金额折扣', supplier_discount: '按主供应商折扣',
  order_amount_cutoff: '单笔满金额减现', order_qty_cutoff: '单笔满件数减现',
  order_amount_gift: '单笔满金额赠送', brand_gift: '买指定品牌赠送',
  cheapest_gift: '最低价赠送(买N送M)',
  order_amount_exchange: '单笔满金额换购', brand_exchange: '买指定品牌换购',
  order_qty_coupon: '单笔满件数赠券', order_amount_coupon: '单笔满金额赠券',
  merge_promotion: '抓堆促销',
};

/**
 * 促销算价引擎。
 *
 * 叠加口径（业务已确认）：
 *  - 会员价优先：有会员一律先取 member_price 作为基准价，不会因为促销把价格抬回去。
 *  - 促销单勾了「会员折上折」(member_stack=1) 才叠加：折扣/减现在会员价上继续打折减钱；
 *    定价型（特价）取「会员价 / 促销价」中低的，保证只降不涨。
 *  - 没勾 member_stack：促销对会员不生效（会员走会员价），只作用到非会员零售价。
 *  - 同一商品命中多张促销单：取成交价最低的那张；同价取优惠额大的。
 */
@Injectable()
export class PromotionPricingService {
  constructor(private db: DbService) {}

  /** 门店当前生效的促销单（含全场单），带明细商品 */
  async load(storeId: number, now = new Date()) {
    const today = this.dateStr(now);
    const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const dow = now.getDay() === 0 ? 7 : now.getDay();
    const dom = now.getDate();

    const rows = await this.db.query<any[]>(
      `SELECT id, code, mode, scheme, scope, store_id, member_stack,
              start_date, end_date, day_type, weekdays, monthdays, time_start, time_end,
              threshold_amount, threshold_qty, discount_rate, reduce_amount,
              gift_desc, gift_qty, coupon_desc, exchange_price, exchange_desc, multiple
         FROM promotion
        WHERE status=1 AND is_deleted=0 AND store_id IN (?,0)
          AND (start_date IS NULL OR start_date<=?) AND (end_date IS NULL OR end_date>=?)`,
      [storeId, today, today],
    );

    const promos = rows.filter((r) => {
      const ds = String(r.day_type || 'weekly');
      if (ds === 'weekly') {
        const list = String(r.weekdays || '').split(',').map((s) => s.trim()).filter(Boolean);
        if (list.length && !list.includes(String(dow))) return false;
      } else {
        const list = String(r.monthdays || '').split(',').map((s) => s.trim()).filter(Boolean);
        if (list.length && !list.includes(String(dom))) return false;
      }
      const ts = String(r.time_start || '00:00');
      const te = String(r.time_end || '23:59');
      if (hm < ts || hm > te) return false;
      return true;
    });
    if (!promos.length) return new PromoContext([], new Map());

    const ids = promos.map((p) => p.id);
    const marks = ids.map(() => '?').join(',');
    const items = await this.db.query<any[]>(
      `SELECT promotion_id, product_id, promo_price, exchange_points, limit_qty, fee_rate, sale_price
         FROM promotion_item WHERE promotion_id IN (${marks})`,
      ids,
    );
    const byPromo = new Map<number, Map<number, any>>();
    for (const it of items) {
      if (!byPromo.has(it.promotion_id)) byPromo.set(it.promotion_id, new Map());
      byPromo.get(it.promotion_id)!.set(Number(it.product_id), it);
    }
    return new PromoContext(promos, byPromo);
  }

  /** 试算：给收银界面/客户端报价用 */
  async quote(storeId: number, isMember: boolean, lines: QuoteLineIn[], now = new Date()): Promise<QuoteResult> {
    const ctx = await this.load(storeId, now);
    let original = new Decimal(0);
    let qtySum = new Decimal(0);
    const out: QuoteLineOut[] = [];

    for (const ln of lines) {
      const qty = new Decimal(ln.qty ?? 0);
      const saleBase = new Decimal(ln.salePrice ?? 0);
      const memberBase = ln.memberPrice != null && Number(ln.memberPrice) > 0
        ? new Decimal(ln.memberPrice) : saleBase;
      const basePrice = isMember ? memberBase : saleBase;
      const hit = ctx.priceOf(
        { productId: Number(ln.productId), categoryId: ln.categoryId, brandId: ln.brandId, supplierId: ln.supplierId },
        qty, isMember, memberBase, saleBase,
      );
      const finalPrice = hit ? hit.price : basePrice;
      const amount = (hit ? hit.amount : basePrice.mul(qty)).toDecimalPlaces(2);
      original = original.add(amount);
      qtySum = qtySum.add(qty);
      out.push({
        productId: Number(ln.productId),
        qty: qty.toNumber(),
        salePrice: saleBase.toNumber(),
        memberPrice: ln.memberPrice != null ? Number(ln.memberPrice) : undefined,
        basePrice: basePrice.toNumber(),
        finalPrice: finalPrice.toNumber(),
        amount: amount.toNumber(),
        saved: basePrice.mul(qty).sub(amount).toDecimalPlaces(2).toNumber(),
        promotionId: hit?.promotionId,
        promotionCode: hit?.code,
        mode: hit?.mode,
        schemeName: hit?.schemeName,
        note: hit?.note,
      });
    }

    const ord = ctx.orderLevel(original, qtySum, isMember);
    return {
      isMember,
      lines: out,
      original: original.toNumber(),
      promotionDiscount: ord.discount.toNumber(),
      payable: original.sub(ord.discount).toDecimalPlaces(2).toNumber(),
      gifts: ord.gifts,
      notes: ord.notes,
      orderPromo: ord.code
        ? { code: ord.code, mode: ord.mode || '', schemeName: ord.schemeName || '' }
        : null,
    };
  }

  private dateStr(d: Date) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
}

/** 一次开单/试算内的促销上下文：先算行价，再算整单优惠 */
export class PromoContext {
  constructor(
    public promos: any[],
    public itemsByPromo: Map<number, Map<number, any>>,
  ) {}

  /** 某商品在某数量下的最优行级促销 */
  priceOf(
    p: { productId: number; categoryId?: number | null; brandId?: number | null; supplierId?: number | null },
    qty: Decimal, isMember: boolean, memberBase: Decimal, saleBase: Decimal,
  ): PromoHit | null {
    let best: PromoHit | null = null;
    for (const promo of this.promos) {
      const scheme = String(promo.scheme || '');
      if (ORDER_SCHEMES.has(scheme)) continue;      // 整单级不参与行价
      if (scheme === 'combo_special') continue;     // 组合特价需多商品联动，暂不自动
      if (!this.matchScope(promo, p)) continue;

      const memberStack = Number(promo.member_stack) === 1;
      // 会员优先：没勾折上折时，促销不叠加到会员价上
      if (isMember && !memberStack) continue;
      const target = isMember && memberStack ? memberBase : saleBase;

      const item = this.itemsByPromo.get(promo.id)?.get(Number(p.productId));
      if (String(promo.scope) !== 'all' && !item) continue;

      const qtyTh = new Decimal(promo.threshold_qty ?? 0);
      if ((scheme === 'qty_special' || scheme === 'qty_discount') && qty.lt(qtyTh)) continue;

      const hit = this.calc(scheme, promo, item, qty, target);
      if (!hit) continue;
      if (!best || hit.price.lt(best.price)
        || (hit.price.eq(best.price) && hit.saving.gt(best.saving))) best = hit;
    }
    return best;
  }

  /** 整单级促销：满额/满件减现、满额折扣；赠品与券只出提示不入单 */
  orderLevel(subtotal: Decimal, qty: Decimal, isMember = false): OrderPromoResult {
    let bestDiscount = new Decimal(0);
    let best: any = null;
    const gifts: string[] = [];
    const notes: string[] = [];

    for (const promo of this.promos) {
      const scheme = String(promo.scheme || '');
      if (!ORDER_SCHEMES.has(scheme)) continue;
      // 会员优先：促销单没勾「会员折上折」时，整单促销同样不叠加到会员单上
      if (isMember && Number(promo.member_stack) !== 1) continue;
      const amtTh = new Decimal(promo.threshold_amount ?? 0);
      const qtyTh = new Decimal(promo.threshold_qty ?? 0);
      const rate = new Decimal(promo.discount_rate ?? 0);
      const reduce = new Decimal(promo.reduce_amount ?? 0);

      if (scheme === 'order_amount_discount' || scheme === 'order_amount_cutoff'
        || scheme === 'order_amount_gift' || scheme === 'order_amount_exchange'
        || scheme === 'order_amount_coupon') {
        if (amtTh.gt(0) && subtotal.lt(amtTh)) continue;
      }
      if (scheme === 'order_qty_cutoff' || scheme === 'order_qty_coupon') {
        if (qtyTh.gt(0) && qty.lt(qtyTh)) continue;
      }

      if (scheme === 'order_amount_discount' && rate.gt(0) && rate.lt(100)) {
        const d = subtotal.mul(HUNDRED.sub(rate)).div(HUNDRED).toDecimalPlaces(2);
        if (d.gt(bestDiscount)) {
          bestDiscount = d;
          best = { promotionId: promo.id, code: promo.code, mode: promo.mode, scheme, schemeName: SCHEME_NAMES[scheme] || scheme };
        }
      } else if ((scheme === 'order_amount_cutoff' || scheme === 'order_qty_cutoff') && reduce.gt(0)) {
        const d = Decimal.min(reduce, subtotal);
        if (d.gt(bestDiscount)) {
          bestDiscount = d;
          best = { promotionId: promo.id, code: promo.code, mode: promo.mode, scheme, schemeName: SCHEME_NAMES[scheme] || scheme };
        }
      } else if (scheme === 'order_amount_gift' || scheme === 'brand_gift' || scheme === 'cheapest_gift') {
        gifts.push(`${MODE_NAMES[promo.mode] || ''}·${SCHEME_NAMES[scheme]}（${promo.code}）：${promo.gift_desc || '见促销单'}${Number(promo.gift_qty) > 0 ? ` × ${promo.gift_qty}` : ''}`);
      } else if (scheme === 'order_amount_exchange' || scheme === 'brand_exchange') {
        notes.push(`换购（${promo.code}）：${promo.exchange_desc || '见促销单'}${Number(promo.exchange_price) > 0 ? `，换购价 ${promo.exchange_price} 元` : ''}`);
      } else if (scheme === 'order_qty_coupon' || scheme === 'order_amount_coupon') {
        notes.push(`赠券（${promo.code}）：${promo.coupon_desc || '见促销单'}`);
      } else if (scheme === 'merge_promotion') {
        notes.push(`抓堆促销（${promo.code}）：${promo.gift_desc || '见促销单'}`);
      }
    }

    return {
      promotionId: best?.promotionId, code: best?.code, scheme: best?.scheme,
      mode: best?.mode, schemeName: best?.schemeName, discount: bestDiscount, gifts, notes,
    };
  }

  private matchScope(promo: any, p: { productId: number }) {
    const scope = String(promo.scope || '');
    if (scope === 'all') return true;
    // 按类别/按品牌目前也落在促销明细的商品清单上，只有清单里的商品参与
    return !!this.itemsByPromo.get(promo.id)?.get(Number(p.productId));
  }

  private calc(scheme: string, promo: any, item: any, qty: Decimal, target: Decimal): PromoHit | null {
    const base = {
      promotionId: promo.id, code: promo.code, mode: promo.mode, scheme,
      schemeName: SCHEME_NAMES[scheme] || scheme, scope: promo.scope,
      memberStack: Number(promo.member_stack) === 1,
    };
    const promoPrice = new Decimal(item?.promo_price ?? 0);
    const rate = new Decimal(promo.discount_rate ?? 0);

    if (PRICE_SCHEMES.has(scheme)) {
      if (promoPrice.lte(0)) return null;
      if (scheme === 'multiple_special') {
        const mult = Math.max(1, Number(promo.multiple || 1));
        const promoQty = Math.floor(qty.toNumber() / mult);          // 每满 mult 件，其中 1 件按特价
        if (promoQty <= 0) return null;
        const normalQty = qty.minus(promoQty);
        const amount = normalQty.mul(target).add(new Decimal(promoQty).mul(promoPrice)).toDecimalPlaces(2);
        const price = amount.div(qty).toDecimalPlaces(4);
        return { ...base, price, amount, saving: target.mul(qty).sub(amount).toDecimalPlaces(2),
          note: `每 ${mult} 件 1 件按 ${promoPrice} 元` };
      }
      // 特价低于会员价才用，绝不让会员价被抬高
      const price = Decimal.min(target, promoPrice);
      const amount = price.mul(qty).toDecimalPlaces(2);
      return { ...base, price, amount, saving: target.mul(qty).sub(amount).toDecimalPlaces(2) };
    }

    if (RATE_SCHEMES.has(scheme)) {
      if (rate.lte(0) || rate.gte(100)) return null;
      const price = target.mul(rate).div(HUNDRED).toDecimalPlaces(4);
      const amount = price.mul(qty).toDecimalPlaces(2);
      return { ...base, price, amount, saving: target.mul(qty).sub(amount).toDecimalPlaces(2),
        note: `${rate} 折` };
    }
    return null;
  }
}
