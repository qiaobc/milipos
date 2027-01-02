"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReplenishService = void 0;
exports.calcReplenish = calcReplenish;
exports.holidayFactorFor = holidayFactorFor;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const result_1 = require("../../common/result");
const context_1 = require("../../common/context");
const datetime_1 = require("../../common/datetime");
const number_1 = require("../../common/number");
function calcReplenish(inp) {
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
        if (d.inStock)
            stockDays += 1;
        if (!d.inStock)
            return;
        const k = i >= len - 3 ? 0 : (i >= len - 7 ? 1 : 2);
        segs[k].qty += d.qty;
        segs[k].n += 1;
    });
    let wsum = 0;
    let vsum = 0;
    for (const s of segs) {
        if (!s.n)
            continue;
        vsum += (s.qty / s.n) * s.w;
        wsum += s.w;
    }
    const dailyAvg = wsum > 0 ? vsum / wsum : 0;
    const shortDays = Math.max(0, len - stockDays);
    const needQty = dailyAvg * inp.coverDays * (inp.holidayFactor || 1);
    const compensateQty = inp.compensate && dailyAvg > 0 && shortDays > 0
        ? Math.min(dailyAvg * shortDays, needQty)
        : 0;
    let suggestQty = Math.max(0, needQty + compensateQty - (inp.stock || 0) - (inp.onway || 0));
    const step = inp.step > 0 ? inp.step : 0;
    if (suggestQty > 0) {
        if (step > 0) {
            suggestQty = Math.ceil(suggestQty / step - 1e-9) * step;
        }
        else if (inp.allowDecimal) {
            suggestQty = Math.ceil(suggestQty * 2 - 1e-9) / 2;
        }
        else {
            suggestQty = Math.ceil(suggestQty - 1e-9);
        }
    }
    if (suggestQty > 0 && inp.minOrderQty > 0 && suggestQty < inp.minOrderQty) {
        suggestQty = inp.minOrderQty;
        if (step > 0)
            suggestQty = Math.ceil(suggestQty / step - 1e-9) * step;
    }
    suggestQty = (0, number_1.round3)(suggestQty);
    const boxes = step > 1 && suggestQty > 0 ? Math.round(suggestQty / step) : 0;
    const unit = inp.unitName || '';
    const parts = [];
    parts.push(`近${len}天 ${(0, number_1.round3)(saleQty)}${unit}${shortDays > 0 ? `（有货${stockDays}天）` : ''}`);
    parts.push(`日均 ${dailyAvg.toFixed(1)}`);
    if ((inp.holidayFactor || 1) !== 1)
        parts.push(`节日系数 ×${inp.holidayFactor}`);
    parts.push(`覆盖${inp.coverDays}天 → 需 ${Math.round(needQty * 10) / 10}${unit}`);
    if (compensateQty > 0)
        parts.push(`断货${shortDays}天补 ${Math.round(compensateQty * 10) / 10}${unit}`);
    parts.push(`库存 ${(0, number_1.round3)(inp.stock || 0)}${unit}、在途 ${(0, number_1.round3)(inp.onway || 0)}${unit}`);
    parts.push(`→ 建议 ${suggestQty}${unit}${boxes > 1 ? `（${boxes}箱 × ${step}）` : ''}`);
    if (dailyAvg === 0)
        parts.push('无销售记录');
    return {
        saleQty: (0, number_1.round3)(saleQty), stockDays, shortDays,
        dailyAvg: Math.round(dailyAvg * 100) / 100,
        needQty: (0, number_1.round3)(needQty), compensateQty: (0, number_1.round3)(compensateQty),
        suggestQty, boxes, note: parts.join('；'),
    };
}
function holidayFactorFor(hol, categoryId) {
    const cats = String(hol?.category_ids || '').split(',').map((s) => s.trim()).filter(Boolean).map(Number);
    if (cats.length && (!categoryId || cats.indexOf(Number(categoryId)) < 0))
        return 1;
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
let ReplenishService = class ReplenishService {
    db;
    log = new common_1.Logger('Replenish');
    constructor(db) {
        this.db = db;
    }
    async settings(storeIdRaw) {
        const storeId = Number(storeIdRaw) || (0, context_1.currentStoreId)();
        if (Number(storeId) > 0)
            (0, context_1.assertStoreAccess)(Number(storeId));
        const s = await this.db.one('SELECT id,name,code,request_cycle_days,arrive_delay_days,safe_days FROM store WHERE id=? AND is_deleted=0', [storeId]);
        if (!s)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '门店不存在');
        const cycleDays = Number(s.request_cycle_days ?? 7) || 7;
        const arriveDays = Number(s.arrive_delay_days ?? 1) || 0;
        const safeDays = Number(s.safe_days ?? 2) || 0;
        return {
            storeId: Number(s.id), storeName: s.name, storeCode: s.code,
            cycleDays, arriveDays, safeDays,
            coverDays: cycleDays + arriveDays + safeDays,
        };
    }
    async saveSettings(storeIdRaw, body) {
        const storeId = Number(storeIdRaw) || (0, context_1.currentStoreId)();
        if (Number(storeId) > 0)
            (0, context_1.assertStoreAccess)(Number(storeId));
        const s = await this.db.one('SELECT id FROM store WHERE id=? AND is_deleted=0', [storeId]);
        if (!s)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '门店不存在');
        const int = (v, def, min, max) => {
            const n = Number(v);
            if (!Number.isFinite(n))
                return def;
            return Math.max(min, Math.min(max, Math.round(n)));
        };
        const cycleDays = int(body?.cycleDays, 7, 1, 60);
        const arriveDays = int(body?.arriveDays, 1, 0, 30);
        const safeDays = int(body?.safeDays, 2, 0, 30);
        await this.db.query('UPDATE store SET request_cycle_days=?, arrive_delay_days=?, safe_days=?, updated_at=NOW() WHERE id=?', [cycleDays, arriveDays, safeDays, storeId]);
        return this.settings(storeId);
    }
    async ensureTodaySnapshot(storeId) {
        try {
            await this.db.query(`INSERT INTO inventory_daily_snapshot (store_id, product_id, snap_date, available)
         SELECT ?, product_id, CURDATE(), SUM(IFNULL(available_quantity,0))
         FROM inventory WHERE store_id=? GROUP BY product_id
         ON DUPLICATE KEY UPDATE available=VALUES(available)`, [storeId, storeId]);
        }
        catch (e) {
            this.log.warn(`补库存快照失败（不影响建议）：${e?.message || e}`);
        }
    }
    async activeHolidays(today) {
        return this.db.query(`SELECT * FROM holiday_calendar
       WHERE enabled=1
         AND DATE_SUB(start_date, INTERVAL lead_days DAY) <= ?
         AND DATE_ADD(end_date, INTERVAL 3 DAY) >= ?
       ORDER BY start_date`, [today, today]);
    }
    holidayPhase(hol, today) {
        const start = (0, datetime_1.ymd)(hol.start_date);
        const end = (0, datetime_1.ymd)(hol.end_date);
        if (today < start)
            return 'before';
        if (today <= end)
            return 'during';
        return 'after';
    }
    async suggest(storeIdRaw, opts = {}) {
        const storeId = Number(storeIdRaw) || (0, context_1.currentStoreId)();
        const cfg = await this.settings(storeId);
        const windowDays = Math.max(7, Math.min(60, Number(opts.days) || 28));
        const keyword = String(opts.keyword || '').trim();
        const categoryId = Number(opts.categoryId) || 0;
        const onlySuggest = opts.onlySuggest === true || opts.onlySuggest === '1' || opts.onlySuggest === 'true';
        await this.ensureTodaySnapshot(storeId);
        const todayD = (0, datetime_1.dayStart)(new Date());
        const fromD = (0, datetime_1.addDaysDate)(todayD, -windowDays);
        const today = (0, datetime_1.ymd)(todayD);
        const params = [storeId, storeId, storeId, `${fromD.getFullYear()}-${String(fromD.getMonth() + 1).padStart(2, '0')}-${String(fromD.getDate()).padStart(2, '0')} 00:00:00`];
        const where = ['p.is_deleted=0', 'p.status=1'];
        if (keyword) {
            where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ? OR p.mnemonic LIKE ?)');
            params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
        }
        if (categoryId) {
            where.push('p.category_id=?');
            params.push(categoryId);
        }
        const products = await this.db.query(`SELECT p.id, p.name, p.sku, p.barcode, p.category_id, c.name category_name,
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
       LIMIT 3000`, params);
        if (!products.length) {
            return {
                storeId: cfg.storeId, storeName: cfg.storeName,
                coverDays: cfg.coverDays, cycleDays: cfg.cycleDays,
                arriveDays: cfg.arriveDays, safeDays: cfg.safeDays,
                windowDays, snapshotDays: 0, useSnapshot: false,
                holiday: null, items: [], totalSuggest: 0, rows: 0,
            };
        }
        const sales = await this.db.query(`SELECT i.product_id pid, DATE_FORMAT(o.created_at,'%Y-%m-%d') d,
              SUM(i.qty - IFNULL(i.refund_qty,0)) qty
       FROM sales_order_item i JOIN sales_order o ON o.id=i.order_id
       WHERE i.store_id=? AND o.status=2 AND IFNULL(i.is_prize,0)=0
         AND o.created_at >= ? AND o.created_at < ?
       GROUP BY i.product_id, d`, [storeId, `${(0, datetime_1.ymd)(fromD)} 00:00:00`, `${(0, datetime_1.ymd)((0, datetime_1.addDaysDate)(todayD, 1))} 00:00:00`]);
        const snaps = await this.db.query(`SELECT product_id pid, DATE_FORMAT(snap_date,'%Y-%m-%d') d, available
       FROM inventory_daily_snapshot WHERE store_id=? AND snap_date>=?`, [storeId, (0, datetime_1.ymd)(fromD)]);
        const onways = await this.db.query(`SELECT i.product_id pid, SUM(i.send_qty - IFNULL(i.receive_qty,0)) qty
       FROM distribution_order_item i JOIN distribution_order d ON d.id=i.distribution_id
       WHERE d.to_store_id=? AND d.status IN (1,2) GROUP BY i.product_id`, [storeId]);
        const hols = await this.activeHolidays(today);
        const salesMap = new Map();
        for (const r of sales) {
            const pid = Number(r.pid);
            if (!salesMap.has(pid))
                salesMap.set(pid, new Map());
            salesMap.get(pid).set(String(r.d), Number(r.qty));
        }
        const snapMap = new Map();
        let snapDaySet = new Set();
        for (const r of snaps) {
            const pid = Number(r.pid);
            if (!snapMap.has(pid))
                snapMap.set(pid, new Map());
            snapMap.get(pid).set(String(r.d), Number(r.available));
            snapDaySet.add(String(r.d));
        }
        const onwayMap = new Map();
        for (const r of onways)
            onwayMap.set(Number(r.pid), Number(r.qty));
        const useSnapshot = snapDaySet.size >= 7;
        const items = [];
        let totalSuggest = 0;
        const holidayQtyByCat = new Map();
        for (const p of products) {
            if (Number(p.suggest_on) === 0)
                continue;
            const pid = Number(p.id);
            const catId = p.category_id ? Number(p.category_id) : null;
            const sMap = salesMap.get(pid) || new Map();
            const skMap = useSnapshot ? (snapMap.get(pid) || new Map()) : null;
            const days = [];
            for (let i = windowDays; i >= 1; i--) {
                const d = (0, datetime_1.addDaysDate)(todayD, -i);
                const key = (0, datetime_1.ymd)(d);
                const qty = sMap.get(key) || 0;
                let inStock = true;
                if (skMap) {
                    const v = skMap.get(key);
                    inStock = v === undefined ? true : Number(v) > 0;
                }
                days.push({ date: key, qty, inStock });
            }
            let hf = 1;
            const hit = [];
            for (const hol of hols) {
                const phase = this.holidayPhase(hol, today);
                if (phase === 'after')
                    continue;
                const f = holidayFactorFor(hol, catId);
                if (f === 1)
                    continue;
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
            if (hit.length)
                r.note += `；${hit.join(' ')}`;
            const isNew = r.saleQty === 0 && stock === 0 && !onway && r.suggestQty === 0;
            if (onlySuggest && r.suggestQty <= 0)
                continue;
            if (isNew && Number(p.must_order) !== 1 && r.suggestQty <= 0)
                continue;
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
        items.sort((a, b) => (b.suggestQty - a.suggestQty) || (b.saleQty - a.saleQty) || a.productId - b.productId);
        try {
            await this.recordHolidaySuggest(hols, storeId, today, holidayQtyByCat);
        }
        catch (e) {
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
                startDate: (0, datetime_1.ymd)(mainHol.start_date),
                endDate: (0, datetime_1.ymd)(mainHol.end_date),
                leadDays: Number(mainHol.lead_days),
                factor: Number(mainHol.factor),
                phase: this.holidayPhase(mainHol, today),
                daysLeft: Math.max(0, Math.round(((0, datetime_1.dayStart)(new Date((0, datetime_1.ymd)(mainHol.start_date))).getTime() - todayD.getTime()) / 86400000)),
            } : null,
            items,
            totalSuggest: Math.round(totalSuggest * 1000) / 1000,
            rows: items.length,
        };
    }
    async recordHolidaySuggest(hols, storeId, today, qtyByCat) {
        if (!hols.length)
            return;
        for (const hol of hols) {
            const phase = this.holidayPhase(hol, today);
            if (phase === 'after')
                continue;
            let total = 0;
            qtyByCat.forEach((v) => { total += v; });
            if (total <= 0)
                continue;
            await this.db.query(`INSERT INTO holiday_feedback (holiday_id, store_id, category_id, snap_date, suggest_qty)
         VALUES (?,?,0,?,?)
         ON DUPLICATE KEY UPDATE suggest_qty=VALUES(suggest_qty)`, [Number(hol.id), storeId, today, total.toFixed(3)]);
        }
    }
    async frequent(storeIdRaw, limit = 100) {
        const storeId = Number(storeIdRaw) || (0, context_1.currentStoreId)();
        if (Number(storeId) > 0)
            (0, context_1.assertStoreAccess)(Number(storeId));
        const rows = await this.db.query(`SELECT i.product_id pid, MAX(r.created_at) last_at, COUNT(*) times, SUM(i.qty) qty
       FROM distribution_request_item i JOIN distribution_request r ON r.id=i.request_id
       WHERE r.store_id=? AND r.status IN (1,2,3) AND r.created_at >= DATE_SUB(NOW(), INTERVAL 90 DAY)
       GROUP BY i.product_id ORDER BY last_at DESC LIMIT ?`, [storeId, Math.max(1, Math.min(300, Number(limit) || 100))]);
        if (!rows.length)
            return { items: [] };
        const ids = rows.map((r) => Number(r.pid));
        const prods = await this.db.query(`SELECT p.id, p.name, p.sku, p.barcode, p.spec, u.name unit_name, p.purchase_factor
       FROM product p LEFT JOIN product_unit u ON u.id=p.unit_id
       WHERE p.id IN (${ids.map(() => '?').join(',')})`, ids);
        const pmap = new Map();
        for (const p of prods)
            pmap.set(Number(p.id), p);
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
    async listHolidays(year) {
        const where = ['1=1'];
        const params = [];
        if (year && Number(year) > 2000) {
            where.push('YEAR(start_date)=?');
            params.push(Number(year));
        }
        const rows = await this.db.query(`SELECT * FROM holiday_calendar WHERE ${where.join(' AND ')} ORDER BY start_date DESC, id DESC`, params);
        const today = (0, datetime_1.ymd)((0, datetime_1.dayStart)(new Date()));
        return rows.map((r) => {
            const phase = this.holidayPhase(r, today);
            const startD = (0, datetime_1.dayStart)(new Date((0, datetime_1.ymd)(r.start_date)));
            const endD = (0, datetime_1.dayStart)(new Date((0, datetime_1.ymd)(r.end_date)));
            const todayD = (0, datetime_1.dayStart)(new Date());
            const daysLeft = Math.round((startD.getTime() - todayD.getTime()) / 86400000);
            const prepStart = (0, datetime_1.ymd)((0, datetime_1.addDaysDate)(startD, -Number(r.lead_days || 0)));
            const inPrep = today >= prepStart && today <= (0, datetime_1.ymd)(r.end_date);
            const durDays = Math.round((endD.getTime() - startD.getTime()) / 86400000) + 1;
            return {
                id: Number(r.id), name: r.name,
                startDate: (0, datetime_1.ymd)(r.start_date),
                endDate: (0, datetime_1.ymd)(r.end_date),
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
    async saveHoliday(body) {
        const name = String(body?.name || '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '节日名称不能为空');
        const startDate = String(body?.startDate || '').slice(0, 10);
        const endDate = String(body?.endDate || '').slice(0, 10) || startDate;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '档期开始日期不对');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate < startDate)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '档期结束日期不能早于开始');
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
            await this.db.query(`UPDATE holiday_calendar SET name=?, start_date=?, end_date=?, lead_days=?, factor=?,
           category_ids=?, cat_factors=?, remind_on=?, enabled=?, note=?, updated_at=NOW() WHERE id=?`, [payload.name, payload.start_date, payload.end_date, payload.lead_days, payload.factor,
                payload.category_ids, payload.cat_factors, payload.remind_on, payload.enabled, payload.note, id]);
            return { id };
        }
        const newId = await this.db.insert('holiday_calendar', payload);
        return { id: newId };
    }
    async deleteHoliday(id) {
        await this.db.query('DELETE FROM holiday_calendar WHERE id=?', [Number(id)]);
        return { ok: true };
    }
    async reminders(storeIdRaw) {
        const storeId = Number(storeIdRaw) || (0, context_1.currentStoreId)();
        if (Number(storeId) > 0)
            (0, context_1.assertStoreAccess)(Number(storeId));
        const today = (0, datetime_1.ymd)((0, datetime_1.dayStart)(new Date()));
        await this.reviewFinishedHolidays(storeId);
        const upcoming = await this.db.query(`SELECT * FROM holiday_calendar
       WHERE enabled=1 AND remind_on=1
         AND DATE_SUB(start_date, INTERVAL lead_days DAY) <= ?
         AND end_date >= ?
       ORDER BY start_date`, [today, today]);
        const out = [];
        for (const hol of upcoming) {
            const startD = (0, datetime_1.dayStart)(new Date((0, datetime_1.ymd)(hol.start_date)));
            const daysLeft = Math.round((startD.getTime() - (0, datetime_1.dayStart)(new Date()).getTime()) / 86400000);
            const agg = await this.db.one(`SELECT SUM(suggest_qty) qty FROM holiday_feedback
         WHERE holiday_id=? AND store_id=? AND snap_date>=DATE_SUB(?, INTERVAL ${Number(hol.lead_days) || 0} DAY)`, [Number(hol.id), storeId, today]);
            out.push({
                id: Number(hol.id), name: hol.name,
                startDate: (0, datetime_1.ymd)(hol.start_date),
                endDate: (0, datetime_1.ymd)(hol.end_date),
                leadDays: Number(hol.lead_days), factor: Number(hol.factor),
                daysLeft, phase: this.holidayPhase(hol, today),
                suggestQty: Number(agg?.qty || 0),
                note: hol.note || '',
            });
        }
        return { reminders: out };
    }
    async reviewFinishedHolidays(storeId) {
        const rows = await this.db.query(`SELECT * FROM holiday_calendar
       WHERE enabled=1 AND DATE_ADD(end_date, INTERVAL 3 DAY) <= CURDATE() AND DATE_ADD(end_date, INTERVAL 30 DAY) >= CURDATE()`);
        for (const hol of rows) {
            const exist = await this.db.one('SELECT id FROM holiday_feedback WHERE holiday_id=? AND store_id=? AND actual_qty IS NOT NULL LIMIT 1', [Number(hol.id), storeId]);
            if (exist)
                continue;
            const sug = await this.db.one('SELECT SUM(suggest_qty) qty FROM holiday_feedback WHERE holiday_id=? AND store_id=?', [Number(hol.id), storeId]);
            const suggestQty = Number(sug?.qty || 0);
            if (suggestQty <= 0)
                continue;
            const act = await this.db.one(`SELECT SUM(i.qty - IFNULL(i.refund_qty,0)) qty
         FROM sales_order_item i JOIN sales_order o ON o.id=i.order_id
         WHERE i.store_id=? AND o.status=2 AND IFNULL(i.is_prize,0)=0
           AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)`, [storeId, (0, datetime_1.ymd)(hol.start_date), (0, datetime_1.ymd)(hol.end_date)]);
            const actualQty = Number(act?.qty || 0);
            const ratio = Math.round((actualQty / suggestQty) * 10000) / 10000;
            await this.db.query(`UPDATE holiday_feedback SET actual_qty=?, ratio=? WHERE holiday_id=? AND store_id=? AND actual_qty IS NULL`, [actualQty.toFixed(3), ratio.toFixed(4), Number(hol.id), storeId]);
            if (ratio >= 0.85 && ratio <= 1.15)
                continue;
            const old = Number(hol.factor) || 1;
            const next = Math.max(0.5, Math.min(4, Math.round(old * ratio * 100) / 100));
            if (Math.abs(next - old) < 0.01)
                continue;
            await this.db.query(`UPDATE holiday_calendar SET factor=?, note=CONCAT(LEFT(note,120),' | 上次实际/建议=',?)
         WHERE id=?`, [next.toFixed(2), ratio.toFixed(2), Number(hol.id)]);
            this.log.log(`节日「${hol.name}」系数按实际偏差修正：${old} → ${next}（实际/建议=${ratio}）`);
        }
    }
};
exports.ReplenishService = ReplenishService;
exports.ReplenishService = ReplenishService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], ReplenishService);
//# sourceMappingURL=replenish.service.js.map