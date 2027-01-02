import { Injectable, Logger } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { BizException, Code } from '../../common/result';
import { currentStoreId, assertStoreAccess } from '../../common/context';
import { addDaysDate, dayStart, ymd } from '../../common/datetime';
import { round3 } from '../../common/number';

/**
 * 门店要货 · 销量驱动建议
 *
 * 口径（老板拍板）：门店不维护库存上下限——门店填不准、维护也太麻烦。
 * 一切按「最近卖了多久、卖了多少」算：
 *
 *   日均销量 = 近 N 天净销量 ÷ 有货天数            （缺货日不进分母，否则越缺越少要）
 *   加权     = 近3天×3、4~7天×2、8~N天×1          （生鲜熟食看近几天更准）
 *   覆盖天数 = 要货周期 + 到货延迟 + 安全天数       （门店自己能改，默认 7+1+2=10）
 *   建议量   = 日均 × 覆盖天数 × 节日系数 + 缺货补偿 − 门店库存 − 在途
 *             → 不足起订量取起订量，再按整箱步进向上取整
 *
 * 缺货日判定用 inventory_daily_snapshot（每天第一次查建议时补当天快照）；
 * 历史不足 7 天就先按自然日算，并在说明里标出来，不让门店看着一个假精度。
 */

/** 一天的数据 */
export interface DayStat { date: string; qty: number; inStock: boolean; }

export interface ReplenishInput {
  days: DayStat[];
  coverDays: number;
  stock: number;
  onway: number;
  holidayFactor: number;
  compensate: boolean;
  /** 订货步进（整箱规格）；0 表示不取整 */
  step: number;
  minOrderQty: number;
  /** 允许小数数量（按千克卖的散装）：不整箱时按 0.5 向上取整，否则按整数 */
  allowDecimal?: boolean;
  unitName?: string;
}

export interface ReplenishResult {
  saleQty: number;
  stockDays: number;
  shortDays: number;
  dailyAvg: number;
  needQty: number;
  compensateQty: number;
  suggestQty: number;
  boxes: number;
  note: string;
}

// 日期口径统一走 common/datetime（1.37.0）：本文件原来的 ymd / dstr / dayStart / addDays
// 四份实现已删除。mysql2 现在对 DATE 列直接返回 'YYYY-MM-DD'，统一按字符串格式化即可。

/** 核心算量（纯函数，好测） */
export function calcReplenish(inp: ReplenishInput): ReplenishResult {
  const days = inp.days || [];
  const len = days.length;
  const segs = [
    { w: 3, qty: 0, n: 0 },
    { w: 2, qty: 0, n: 0 },
    { w: 1, qty: 0, n: 0 },
  ];
  let saleQty = 0;
  let stockDays = 0;
  days.forEach((d, i) => {
    saleQty += d.qty;
    if (d.inStock) stockDays += 1;
    if (!d.inStock) return;                     // 缺货日分子分母都不进
    const k = i >= len - 3 ? 0 : (i >= len - 7 ? 1 : 2);
    segs[k].qty += d.qty;
    segs[k].n += 1;
  });
  let wsum = 0;
  let vsum = 0;
  for (const s of segs) {
    if (!s.n) continue;                          // 整段都断货就不参与加权
    vsum += (s.qty / s.n) * s.w;
    wsum += s.w;
  }
  const dailyAvg = wsum > 0 ? vsum / wsum : 0;
  const shortDays = Math.max(0, len - stockDays);
  const needQty = dailyAvg * inp.coverDays * (inp.holidayFactor || 1);
  const compensateQty = inp.compensate && dailyAvg > 0 && shortDays > 0
    ? Math.min(dailyAvg * shortDays, needQty)   // 补偿封顶一个覆盖周期，避免爆量
    : 0;

  let suggestQty = Math.max(0, needQty + compensateQty - (inp.stock || 0) - (inp.onway || 0));
  const step = inp.step > 0 ? inp.step : 0;
  if (suggestQty > 0) {
    if (step > 0) {
      suggestQty = Math.ceil(suggestQty / step - 1e-9) * step;      // 整箱向上取整
    } else if (inp.allowDecimal) {
      suggestQty = Math.ceil(suggestQty * 2 - 1e-9) / 2;            // 散装按 0.5 取整
    } else {
      suggestQty = Math.ceil(suggestQty - 1e-9);                    // 按个卖必须整件
    }
  }
  if (suggestQty > 0 && inp.minOrderQty > 0 && suggestQty < inp.minOrderQty) {
    suggestQty = inp.minOrderQty;
    if (step > 0) suggestQty = Math.ceil(suggestQty / step - 1e-9) * step;
  }
  suggestQty = round3(suggestQty);
  const boxes = step > 1 && suggestQty > 0 ? Math.round(suggestQty / step) : 0;

  const unit = inp.unitName || '';
  const parts: string[] = [];
  parts.push(`近${len}天 ${round3(saleQty)}${unit}${shortDays > 0 ? `（有货${stockDays}天）` : ''}`);
  parts.push(`日均 ${dailyAvg.toFixed(1)}`);
  if ((inp.holidayFactor || 1) !== 1) parts.push(`节日系数 ×${inp.holidayFactor}`);
  parts.push(`覆盖${inp.coverDays}天 → 需 ${Math.round(needQty * 10) / 10}${unit}`);
  if (compensateQty > 0) parts.push(`断货${shortDays}天补 ${Math.round(compensateQty * 10) / 10}${unit}`);
  parts.push(`库存 ${round3(inp.stock || 0)}${unit}、在途 ${round3(inp.onway || 0)}${unit}`);
  parts.push(`→ 建议 ${suggestQty}${unit}${boxes > 1 ? `（${boxes}箱 × ${step}）` : ''}`);
  if (dailyAvg === 0) parts.push('无销售记录');

  return {
    saleQty: round3(saleQty), stockDays, shortDays,
    dailyAvg: Math.round(dailyAvg * 100) / 100,
    needQty: round3(needQty), compensateQty: round3(compensateQty),
    suggestQty, boxes, note: parts.join('；'),
  };
}

/** 节日系数按分类取值：cat_factors 写了就用单品系数，否则用节日通用系数 */
export function holidayFactorFor(hol: any, categoryId: number | null): number {
  const cats = String(hol?.category_ids || '').split(',').map((s) => s.trim()).filter(Boolean).map(Number);
  if (cats.length && (!categoryId || cats.indexOf(Number(categoryId)) < 0)) return 1;
  const pairs = String(hol?.cat_factors || '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const kv of pairs) {
    const [k, v] = kv.split(':');
    if (Number(k) === Number(categoryId)) {
      const f = Number(v);
      return Number.isFinite(f) && f > 0 ? f : 1;
    }
  }
  const base = Number(hol?.factor);
  return Number.isFinite(base) && base > 0 ? base : 1;
}

@Injectable()
export class ReplenishService {
  private readonly log = new Logger('Replenish');

  constructor(private readonly db: DbService) {}

  // ============================================================
  // 门店要货参数（周期 / 到货延迟 / 安全天数）
  // ============================================================

  async settings(storeIdRaw?: number) {
    const storeId = Number(storeIdRaw) || currentStoreId();
    // 要货参数是门店自己的经营参数，点名读别店属于越权
    if (Number(storeId) > 0) assertStoreAccess(Number(storeId));
    const s = await this.db.one<any>(
      'SELECT id,name,code,request_cycle_days,arrive_delay_days,safe_days FROM store WHERE id=? AND is_deleted=0',
      [storeId],
    );
    if (!s) throw new BizException(Code.PARAM_ERROR, '门店不存在');
    const cycleDays = Number(s.request_cycle_days ?? 7) || 7;
    const arriveDays = Number(s.arrive_delay_days ?? 1) || 0;
    const safeDays = Number(s.safe_days ?? 2) || 0;
    return {
      storeId: Number(s.id), storeName: s.name, storeCode: s.code,
      cycleDays, arriveDays, safeDays,
      coverDays: cycleDays + arriveDays + safeDays,
    };
  }

  async saveSettings(storeIdRaw: number, body: any) {
    const storeId = Number(storeIdRaw) || currentStoreId();
    // 写别店的要货周期/到货延迟/安全天数会直接影响别店补货，必须过门店范围校验
    if (Number(storeId) > 0) assertStoreAccess(Number(storeId));
    const s = await this.db.one<any>('SELECT id FROM store WHERE id=? AND is_deleted=0', [storeId]);
    if (!s) throw new BizException(Code.PARAM_ERROR, '门店不存在');
    const int = (v: any, def: number, min: number, max: number) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return def;
      return Math.max(min, Math.min(max, Math.round(n)));
    };
    const cycleDays = int(body?.cycleDays, 7, 1, 60);
    const arriveDays = int(body?.arriveDays, 1, 0, 30);
    const safeDays = int(body?.safeDays, 2, 0, 30);
    await this.db.query(
      'UPDATE store SET request_cycle_days=?, arrive_delay_days=?, safe_days=?, updated_at=NOW() WHERE id=?',
      [cycleDays, arriveDays, safeDays, storeId],
    );
    return this.settings(storeId);
  }

  // ============================================================
  // 建议补货
  // ============================================================

  /** 把今天的可用库存补进快照表（每店每天第一次查建议时做一次） */
  async ensureTodaySnapshot(storeId: number) {
    try {
      await this.db.query(
        `INSERT INTO inventory_daily_snapshot (store_id, product_id, snap_date, available)
         SELECT ?, product_id, CURDATE(), SUM(IFNULL(available_quantity,0))
         FROM inventory WHERE store_id=? GROUP BY product_id
         ON DUPLICATE KEY UPDATE available=VALUES(available)`,
        [storeId, storeId],
      );
    } catch (e: any) {
      this.log.warn(`补库存快照失败（不影响建议）：${e?.message || e}`);
    }
  }

  /** 当前处于备货期/档期内的节日（含节后 3 天观察期） */
  private async activeHolidays(today: string) {
    return this.db.query<any[]>(
      `SELECT * FROM holiday_calendar
       WHERE enabled=1
         AND DATE_SUB(start_date, INTERVAL lead_days DAY) <= ?
         AND DATE_ADD(end_date, INTERVAL 3 DAY) >= ?
       ORDER BY start_date`,
      [today, today],
    );
  }

  private holidayPhase(hol: any, today: string): 'before' | 'during' | 'after' {
    const start = ymd(hol.start_date);
    const end = ymd(hol.end_date);
    if (today < start) return 'before';
    if (today <= end) return 'during';
    return 'after';
  }

  /**
   * 门店要货建议列表。
   * visibleStock=false 时（门店视角）不返回总部库存，只给「可供/缺货」。
   */
  async suggest(storeIdRaw: number | undefined, opts: any = {}) {
    const storeId = Number(storeIdRaw) || currentStoreId();
    const cfg = await this.settings(storeId);
    const windowDays = Math.max(7, Math.min(60, Number(opts.days) || 28));
    const keyword = String(opts.keyword || '').trim();
    const categoryId = Number(opts.categoryId) || 0;
    const onlySuggest = opts.onlySuggest === true || opts.onlySuggest === '1' || opts.onlySuggest === 'true';

    await this.ensureTodaySnapshot(storeId);

    const todayD = dayStart(new Date());
    const fromD = addDaysDate(todayD, -windowDays);
    const today = ymd(todayD);

    // 1) 候选商品 + 门店库存 + 门店参数
    const params: any[] = [storeId, storeId, storeId, `${fromD.getFullYear()}-${String(fromD.getMonth() + 1).padStart(2, '0')}-${String(fromD.getDate()).padStart(2, '0')} 00:00:00`];
    const where: string[] = ['p.is_deleted=0', 'p.status=1'];
    if (keyword) {
      where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ? OR p.mnemonic LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
    }
    if (categoryId) { where.push('p.category_id=?'); params.push(categoryId); }
    const products = await this.db.query<any[]>(
      `SELECT p.id, p.name, p.sku, p.barcode, p.category_id, c.name category_name,
              p.unit_id, u.name unit_name, p.purchase_factor, p.spec, p.stock_manage, p.allow_decimal_qty,
              IFNULL(inv.qty,0) stock,
              IFNULL(prm.min_order_qty,0) min_order_qty,
              IFNULL(prm.order_step,0) order_step,
              IFNULL(prm.suggest_on,1) suggest_on,
              IFNULL(prm.must_order,0) must_order
       FROM product p
       LEFT JOIN product_category c ON c.id=p.category_id
       LEFT JOIN product_unit u ON u.id=p.unit_id
       LEFT JOIN (SELECT product_id, SUM(IFNULL(available_quantity,0)) qty FROM inventory WHERE store_id=? GROUP BY product_id) inv
              ON inv.product_id=p.id
       LEFT JOIN store_product_param prm ON prm.store_id=? AND prm.product_id=p.id
       WHERE ${where.join(' AND ')}
         AND (IFNULL(inv.qty,0) <> 0
              OR IFNULL(prm.must_order,0)=1
              OR EXISTS (SELECT 1 FROM sales_order_item i JOIN sales_order o ON o.id=i.order_id
                          WHERE i.product_id=p.id AND i.store_id=? AND o.status=2 AND o.created_at>=?))
       ORDER BY p.id
       LIMIT 3000`,
      params,
    );

    if (!products.length) {
      return {
        storeId: cfg.storeId, storeName: cfg.storeName,
        coverDays: cfg.coverDays, cycleDays: cfg.cycleDays,
        arriveDays: cfg.arriveDays, safeDays: cfg.safeDays,
        windowDays, snapshotDays: 0, useSnapshot: false,
        holiday: null, items: [], totalSuggest: 0, rows: 0,
      };
    }

    // 2) 近 N 天按日净销量
    const sales = await this.db.query<any[]>(
      `SELECT i.product_id pid, DATE_FORMAT(o.created_at,'%Y-%m-%d') d,
              SUM(i.qty - IFNULL(i.refund_qty,0)) qty
       FROM sales_order_item i JOIN sales_order o ON o.id=i.order_id
       WHERE i.store_id=? AND o.status=2 AND IFNULL(i.is_prize,0)=0
         AND o.created_at >= ? AND o.created_at < ?
       GROUP BY i.product_id, d`,
      [storeId, `${ymd(fromD)} 00:00:00`, `${ymd(addDaysDate(todayD, 1))} 00:00:00`],
    );

    // 3) 每日库存快照（判断有货天数）
    const snaps = await this.db.query<any[]>(
      `SELECT product_id pid, DATE_FORMAT(snap_date,'%Y-%m-%d') d, available
       FROM inventory_daily_snapshot WHERE store_id=? AND snap_date>=?`,
      [storeId, ymd(fromD)],
    );

    // 4) 在途（已发货未收货的配送单）
    const onways = await this.db.query<any[]>(
      `SELECT i.product_id pid, SUM(i.send_qty - IFNULL(i.receive_qty,0)) qty
       FROM distribution_order_item i JOIN distribution_order d ON d.id=i.distribution_id
       WHERE d.to_store_id=? AND d.status IN (1,2) GROUP BY i.product_id`,
      [storeId],
    );

    // 5) 节日
    const hols = await this.activeHolidays(today);

    // 先建索引再算量：销量/库存快照一次查回来后按「商品 → 日期」「商品 → 日期(可用量)」建两级 Map，
    // 后面每个商品算加权日均只查自己那几天的键，避免逐商品回扫全表（商品上千时会 O(n²) 卡住）。
    const salesMap = new Map<number, Map<string, number>>();
    for (const r of sales) {
      const pid = Number(r.pid);
      if (!salesMap.has(pid)) salesMap.set(pid, new Map());
      salesMap.get(pid)!.set(String(r.d), Number(r.qty));
    }
    const snapMap = new Map<number, Map<string, number>>();
    let snapDaySet = new Set<string>();
    for (const r of snaps) {
      const pid = Number(r.pid);
      if (!snapMap.has(pid)) snapMap.set(pid, new Map());
      snapMap.get(pid)!.set(String(r.d), Number(r.available));
      snapDaySet.add(String(r.d));
    }
    const onwayMap = new Map<number, number>();
    for (const r of onways) onwayMap.set(Number(r.pid), Number(r.qty));

    // 快照够 7 天才用「有货天数」，否则退化自然日
    const useSnapshot = snapDaySet.size >= 7;

    const items: any[] = [];
    let totalSuggest = 0;
    const holidayQtyByCat = new Map<number, number>();

    for (const p of products) {
      if (Number(p.suggest_on) === 0) continue;
      const pid = Number(p.id);
      const catId = p.category_id ? Number(p.category_id) : null;
      const sMap = salesMap.get(pid) || new Map<string, number>();
      const skMap = useSnapshot ? (snapMap.get(pid) || new Map<string, number>()) : null;

      const days: DayStat[] = [];
      for (let i = windowDays; i >= 1; i--) {
        const d = addDaysDate(todayD, -i);
        const key = ymd(d);
        const qty = sMap.get(key) || 0;
        let inStock = true;
        if (skMap) {
          const v = skMap.get(key);
          inStock = v === undefined ? true : Number(v) > 0;
        }
        days.push({ date: key, qty, inStock });
      }

      // 节日系数（多个节日相乘）
      let hf = 1;
      const hit: string[] = [];
      for (const hol of hols) {
        const phase = this.holidayPhase(hol, today);
        if (phase === 'after') continue;              // 节后回落，不再放大
        const f = holidayFactorFor(hol, catId);
        if (f === 1) continue;
        hf *= f;
        hit.push(`${hol.name}×${f}`);
      }
      hf = Math.min(5, Math.round(hf * 100) / 100);

      const step = Number(p.order_step) > 0
        ? Number(p.order_step)
        : (Number(p.purchase_factor) > 1 ? Number(p.purchase_factor) : 0);
      const stock = Number(p.stock || 0);
      const onway = onwayMap.get(pid) || 0;

      const r = calcReplenish({
        days, coverDays: cfg.coverDays, stock, onway,
        holidayFactor: hf, compensate: true,
        step, minOrderQty: Number(p.min_order_qty || 0),
        allowDecimal: Number(p.allow_decimal_qty) !== 0,
        unitName: p.unit_name || '',
      });

      if (!useSnapshot && windowDays > 0) {
        r.note = r.note.replace('（有货', '（按自然日，历史不足；有货');
      }
      if (hit.length) r.note += `；${hit.join(' ')}`;

      const isNew = r.saleQty === 0 && stock === 0 && !onway && r.suggestQty === 0;
      if (onlySuggest && r.suggestQty <= 0) continue;
      if (isNew && Number(p.must_order) !== 1 && r.suggestQty <= 0) continue;

      if (r.suggestQty > 0 && catId) {
        holidayQtyByCat.set(catId, (holidayQtyByCat.get(catId) || 0) + r.suggestQty);
      }
      totalSuggest += r.suggestQty;

      items.push({
        productId: pid,
        productName: p.name,
        sku: p.sku, barcode: p.barcode ?? undefined,
        categoryId: catId ?? undefined,
        categoryName: p.category_name ?? undefined,
        spec: p.spec ?? undefined,
        unitName: p.unit_name ?? undefined,
        stock, onway,
        predictDate: null,
        dailyAvg: r.dailyAvg,
        saleQty: r.saleQty,
        stockDays: r.stockDays,
        shortDays: r.shortDays,
        suggestQty: r.suggestQty,
        boxes: r.boxes,
        step,
        holidayFactor: hf,
        holidayNames: hit.join(' '),
        note: r.note,
        isNew,
      });
    }

    // 建议量大的排前面；没销量、没建议的沉底
    items.sort((a, b) => (b.suggestQty - a.suggestQty) || (b.saleQty - a.saleQty) || a.productId - b.productId);

    // 备货期内把建议量按分类落一份账，节后拿实际销量回算系数
    try {
      await this.recordHolidaySuggest(hols, storeId, today, holidayQtyByCat);
    } catch (e: any) {
      this.log.warn(`写节日备货对账失败（不影响建议）：${e?.message || e}`);
    }

    const mainHol = hols.length ? hols[hols.length - 1] : null;
    return {
      storeId: cfg.storeId, storeName: cfg.storeName,
      coverDays: cfg.coverDays, cycleDays: cfg.cycleDays,
      arriveDays: cfg.arriveDays, safeDays: cfg.safeDays,
      windowDays,
      snapshotDays: snapDaySet.size,
      useSnapshot,
      holiday: mainHol ? {
        id: Number(mainHol.id), name: mainHol.name,
        startDate: ymd(mainHol.start_date),
        endDate: ymd(mainHol.end_date),
        leadDays: Number(mainHol.lead_days),
        factor: Number(mainHol.factor),
        phase: this.holidayPhase(mainHol, today),
        daysLeft: Math.max(0, Math.round((dayStart(new Date(ymd(mainHol.start_date))).getTime() - todayD.getTime()) / 86400000)),
      } : null,
      items,
      totalSuggest: Math.round(totalSuggest * 1000) / 1000,
      rows: items.length,
    };
  }

  /** 备货期每天把建议量记一笔（同一天重复查询覆盖，不累加） */
  private async recordHolidaySuggest(hols: any[], storeId: number, today: string, qtyByCat: Map<number, number>) {
    if (!hols.length) return;
    for (const hol of hols) {
      const phase = this.holidayPhase(hol, today);
      if (phase === 'after') continue;
      let total = 0;
      qtyByCat.forEach((v) => { total += v; });
      if (total <= 0) continue;
      await this.db.query(
        `INSERT INTO holiday_feedback (holiday_id, store_id, category_id, snap_date, suggest_qty)
         VALUES (?,?,0,?,?)
         ON DUPLICATE KEY UPDATE suggest_qty=VALUES(suggest_qty)`,
        [Number(hol.id), storeId, today, total.toFixed(3)],
      );
    }
  }

  /** 常购清单：这家店近 90 天要过的商品 */
  async frequent(storeIdRaw?: number, limit = 100) {
    const storeId = Number(storeIdRaw) || currentStoreId();
    // 常要商品来自本店历史要货单，点名看别店属于越权
    if (Number(storeId) > 0) assertStoreAccess(Number(storeId));
    const rows = await this.db.query<any[]>(
      `SELECT i.product_id pid, MAX(r.created_at) last_at, COUNT(*) times, SUM(i.qty) qty
       FROM distribution_request_item i JOIN distribution_request r ON r.id=i.request_id
       WHERE r.store_id=? AND r.status IN (1,2,3) AND r.created_at >= DATE_SUB(NOW(), INTERVAL 90 DAY)
       GROUP BY i.product_id ORDER BY last_at DESC LIMIT ?`,
      [storeId, Math.max(1, Math.min(300, Number(limit) || 100))],
    );
    if (!rows.length) return { items: [] };
    const ids = rows.map((r) => Number(r.pid));
    const prods = await this.db.query<any[]>(
      `SELECT p.id, p.name, p.sku, p.barcode, p.spec, u.name unit_name, p.purchase_factor
       FROM product p LEFT JOIN product_unit u ON u.id=p.unit_id
       WHERE p.id IN (${ids.map(() => '?').join(',')})`,
      ids,
    );
    const pmap = new Map<number, any>();
    for (const p of prods) pmap.set(Number(p.id), p);
    const items = rows.map((r) => {
      const p = pmap.get(Number(r.pid)) || {};
      return {
        productId: Number(r.pid),
        productName: p.name || `#${r.pid}`,
        sku: p.sku ?? undefined, barcode: p.barcode ?? undefined,
        spec: p.spec ?? undefined, unitName: p.unit_name ?? undefined,
        purchaseFactor: Number(p.purchase_factor || 1),
        lastAt: r.last_at, times: Number(r.times), lastQty: Number(r.qty || 0),
      };
    });
    return { items };
  }

  // ============================================================
  // 节日档案
  // ============================================================

  async listHolidays(year?: number) {
    const where: string[] = ['1=1'];
    const params: any[] = [];
    if (year && Number(year) > 2000) {
      where.push('YEAR(start_date)=?');
      params.push(Number(year));
    }
    const rows = await this.db.query<any[]>(
      `SELECT * FROM holiday_calendar WHERE ${where.join(' AND ')} ORDER BY start_date DESC, id DESC`,
      params,
    );
    const today = ymd(dayStart(new Date()));
    return rows.map((r) => {
      const phase = this.holidayPhase(r, today);
      const startD = dayStart(new Date(ymd(r.start_date)));
      const endD = dayStart(new Date(ymd(r.end_date)));
      const todayD = dayStart(new Date());
      const daysLeft = Math.round((startD.getTime() - todayD.getTime()) / 86400000);
      const prepStart = ymd(addDaysDate(startD, -Number(r.lead_days || 0)));
      const inPrep = today >= prepStart && today <= ymd(r.end_date);
      const durDays = Math.round((endD.getTime() - startD.getTime()) / 86400000) + 1;
      return {
        id: Number(r.id), name: r.name,
        startDate: ymd(r.start_date),
        endDate: ymd(r.end_date),
        leadDays: Number(r.lead_days), factor: Number(r.factor),
        categoryIds: r.category_ids || '', catFactors: r.cat_factors || '',
        remindOn: Number(r.remind_on) === 1, enabled: Number(r.enabled) === 1,
        note: r.note || '',
        durationDays: durDays,
        prepStartDate: prepStart,
        phase, daysLeft,
        inPrep,
        statusText: phase === 'before' ? '备货期' : (phase === 'during' ? '档期中' : '已结束'),
      };
    });
  }

  async saveHoliday(body: any) {
    const name = String(body?.name || '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '节日名称不能为空');
    const startDate = String(body?.startDate || '').slice(0, 10);
    const endDate = String(body?.endDate || '').slice(0, 10) || startDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw new BizException(Code.PARAM_ERROR, '档期开始日期不对');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate < startDate) throw new BizException(Code.PARAM_ERROR, '档期结束日期不能早于开始');
    const leadDays = Math.max(0, Math.min(120, Math.round(Number(body?.leadDays) || 0)));
    const factor = Math.max(0.5, Math.min(9.99, Number(body?.factor) || 1));
    const categoryIds = String(body?.categoryIds || '').replace(/[^0-9,]/g, '');
    const catFactors = String(body?.catFactors || '').replace(/[^0-9,.:]/g, '');
    const payload = {
      name, start_date: startDate, end_date: endDate, lead_days: leadDays,
      factor: factor.toFixed(2), category_ids: categoryIds, cat_factors: catFactors,
      remind_on: body?.remindOn === false ? 0 : 1,
      enabled: body?.enabled === false ? 0 : 1,
      note: String(body?.note || '').slice(0, 200),
    };
    const id = Number(body?.id) || 0;
    if (id) {
      await this.db.query(
        `UPDATE holiday_calendar SET name=?, start_date=?, end_date=?, lead_days=?, factor=?,
           category_ids=?, cat_factors=?, remind_on=?, enabled=?, note=?, updated_at=NOW() WHERE id=?`,
        [payload.name, payload.start_date, payload.end_date, payload.lead_days, payload.factor,
          payload.category_ids, payload.cat_factors, payload.remind_on, payload.enabled, payload.note, id],
      );
      return { id };
    }
    const newId = await this.db.insert('holiday_calendar', payload as any);
    return { id: newId };
  }

  async deleteHoliday(id: number) {
    await this.db.query('DELETE FROM holiday_calendar WHERE id=?', [Number(id)]);
    return { ok: true };
  }

  // ============================================================
  // 备货提醒 + 节后自学习
  // ============================================================

  /**
   * 门店要货页 / 首页的提醒：
   * 1) 正在备货期的节日 → 「中秋还有 25 天，月饼类本次建议 96 个」
   * 2) 已经结束 3 天以上的节日 → 顺手做一次复盘，把「实际 ÷ 建议」写回，并按偏差修正明年系数
   */
  async reminders(storeIdRaw?: number) {
    const storeId = Number(storeIdRaw) || currentStoreId();
    // 节假日备货提醒读的是门店自己的销量与要货周期，跨店读取一律拦掉
    if (Number(storeId) > 0) assertStoreAccess(Number(storeId));
    const today = ymd(dayStart(new Date()));
    await this.reviewFinishedHolidays(storeId);

    const upcoming = await this.db.query<any[]>(
      `SELECT * FROM holiday_calendar
       WHERE enabled=1 AND remind_on=1
         AND DATE_SUB(start_date, INTERVAL lead_days DAY) <= ?
         AND end_date >= ?
       ORDER BY start_date`,
      [today, today],
    );
    const out: any[] = [];
    for (const hol of upcoming) {
      const startD = dayStart(new Date(ymd(hol.start_date)));
      const daysLeft = Math.round((startD.getTime() - dayStart(new Date()).getTime()) / 86400000);
      const agg = await this.db.one<any>(
        `SELECT SUM(suggest_qty) qty FROM holiday_feedback
         WHERE holiday_id=? AND store_id=? AND snap_date>=DATE_SUB(?, INTERVAL ${Number(hol.lead_days) || 0} DAY)`,
        [Number(hol.id), storeId, today],
      );
      out.push({
        id: Number(hol.id), name: hol.name,
        startDate: ymd(hol.start_date),
        endDate: ymd(hol.end_date),
        leadDays: Number(hol.lead_days), factor: Number(hol.factor),
        daysLeft, phase: this.holidayPhase(hol, today),
        suggestQty: Number(agg?.qty || 0),
        note: hol.note || '',
      });
    }
    return { reminders: out };
  }

  /** 档期结束 3 天后复盘：实际销量 ÷ 备货建议量，偏差超 15% 就修正该节日系数 */
  private async reviewFinishedHolidays(storeId: number) {
    const rows = await this.db.query<any[]>(
      `SELECT * FROM holiday_calendar
       WHERE enabled=1 AND DATE_ADD(end_date, INTERVAL 3 DAY) <= CURDATE() AND DATE_ADD(end_date, INTERVAL 30 DAY) >= CURDATE()`,
    );
    for (const hol of rows) {
      const exist = await this.db.one<any>(
        'SELECT id FROM holiday_feedback WHERE holiday_id=? AND store_id=? AND actual_qty IS NOT NULL LIMIT 1',
        [Number(hol.id), storeId],
      );
      if (exist) continue;
      const sug = await this.db.one<any>(
        'SELECT SUM(suggest_qty) qty FROM holiday_feedback WHERE holiday_id=? AND store_id=?',
        [Number(hol.id), storeId],
      );
      const suggestQty = Number(sug?.qty || 0);
      if (suggestQty <= 0) continue;
      const act = await this.db.one<any>(
        `SELECT SUM(i.qty - IFNULL(i.refund_qty,0)) qty
         FROM sales_order_item i JOIN sales_order o ON o.id=i.order_id
         WHERE i.store_id=? AND o.status=2 AND IFNULL(i.is_prize,0)=0
           AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)`,
        [storeId, ymd(hol.start_date), ymd(hol.end_date)],
      );
      const actualQty = Number(act?.qty || 0);
      const ratio = Math.round((actualQty / suggestQty) * 10000) / 10000;
      await this.db.query(
        `UPDATE holiday_feedback SET actual_qty=?, ratio=? WHERE holiday_id=? AND store_id=? AND actual_qty IS NULL`,
        [actualQty.toFixed(3), ratio.toFixed(4), Number(hol.id), storeId],
      );
      // 偏差 15% 以内不动系数，避免来回抖
      if (ratio >= 0.85 && ratio <= 1.15) continue;
      const old = Number(hol.factor) || 1;
      const next = Math.max(0.5, Math.min(4, Math.round(old * ratio * 100) / 100));
      if (Math.abs(next - old) < 0.01) continue;
      await this.db.query(
        `UPDATE holiday_calendar SET factor=?, note=CONCAT(LEFT(note,120),' | 上次实际/建议=',?)
         WHERE id=?`,
        [next.toFixed(2), ratio.toFixed(2), Number(hol.id)],
      );
      this.log.log(`节日「${hol.name}」系数按实际偏差修正：${old} → ${next}（实际/建议=${ratio}）`);
    }
  }
}
