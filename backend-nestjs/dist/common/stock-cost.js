"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_STOCK_COST_MODE = exports.STOCK_COST_MODE_OPTIONS = void 0;
exports.readStockCostMode = readStockCostMode;
exports.avgCostFrom = avgCostFrom;
exports.fifoBatchCostFrom = fifoBatchCostFrom;
exports.stockCostMap = stockCostMap;
exports.stockCostOf = stockCostOf;
const decimal_js_1 = __importDefault(require("decimal.js"));
exports.STOCK_COST_MODE_OPTIONS = [
    { label: '跟随后台成本核算口径（默认）', value: 'follow' },
    { label: '加权平均成本', value: 'avg' },
    { label: '批次成本（先入先出）', value: 'batch' },
];
exports.DEFAULT_STOCK_COST_MODE = 'follow';
const normRaw = (raw) => {
    const s = String(raw ?? '').trim().toLowerCase();
    return s === 'avg' || s === 'batch' ? s : exports.DEFAULT_STOCK_COST_MODE;
};
async function readStockCostMode(db, storeId) {
    const sid = Number(storeId) || 0;
    try {
        const rows = await db.query(`SELECT store_id, config_key, config_value FROM sys_config
        WHERE store_id IN (0${sid ? ',?' : ''})
          AND config_key IN ('productStockCostMode','cost_method')
        ORDER BY config_key ASC, store_id ASC`, sid ? [sid] : []);
        const byStore = new Map();
        let costMethod = '';
        for (const r of rows || []) {
            const key = String(r.config_key);
            const s = Number(r.store_id);
            if (key === 'cost_method') {
                if (s === 0)
                    costMethod = String(r.config_value ?? '');
            }
            else {
                byStore.set(s, String(r.config_value ?? ''));
            }
        }
        const raw = normRaw(byStore.get(sid) ?? byStore.get(0));
        if (raw !== 'follow')
            return raw;
        return costMethod.trim().toLowerCase() === 'batch' ? 'batch' : 'avg';
    }
    catch {
        return 'avg';
    }
}
function avgCostFrom(rows) {
    let qty = new decimal_js_1.default(0);
    let amount = new decimal_js_1.default(0);
    for (const r of rows || []) {
        const q = new decimal_js_1.default(r?.quantity ?? 0);
        if (!q.isFinite() || q.lte(0))
            continue;
        const c = new decimal_js_1.default(r?.cost_price ?? 0);
        if (!c.isFinite() || c.lt(0))
            continue;
        qty = qty.add(q);
        amount = amount.add(q.mul(c));
    }
    if (qty.lte(0))
        return null;
    const avg = amount.div(qty).toDecimalPlaces(4, decimal_js_1.default.ROUND_HALF_UP);
    return avg.gt(0) ? avg : null;
}
function fifoBatchCostFrom(rows) {
    for (const r of rows || []) {
        const c = new decimal_js_1.default(r?.cost_price ?? 0);
        if (!c.isFinite() || c.lte(0))
            continue;
        return c.toDecimalPlaces(4, decimal_js_1.default.ROUND_HALF_UP);
    }
    return null;
}
const idsOf = (productIds) => [...new Set((productIds || []).map((n) => Number(n)).filter((n) => n > 0))];
async function stockCostMap(db, storeId, productIds, mode) {
    const out = new Map();
    const sid = Number(storeId) || 0;
    const ids = idsOf(productIds);
    if (!sid || !ids.length)
        return out;
    const useMode = mode ?? (await readStockCostMode(db, sid));
    const marks = ids.map(() => '?').join(',');
    if (useMode === 'batch') {
        const inv = await db.query(`SELECT product_id, warehouse_id, available_quantity FROM inventory
        WHERE store_id=? AND product_id IN (${marks})
        ORDER BY product_id ASC, available_quantity DESC, id ASC`, [sid, ...ids]);
        const mainWh = new Map();
        for (const r of inv || []) {
            const pid = Number(r.product_id);
            if (!mainWh.has(pid))
                mainWh.set(pid, Number(r.warehouse_id));
        }
        const rows = await db.query(`SELECT product_id, warehouse_id, cost_price FROM inventory_batch
        WHERE store_id=? AND quantity>0 AND product_id IN (${marks})
        ORDER BY product_id ASC, in_date ASC, id ASC`, [sid, ...ids]);
        const grouped = new Map();
        for (const r of rows || []) {
            const pid = Number(r.product_id);
            if (!grouped.has(pid))
                grouped.set(pid, []);
            grouped.get(pid).push(r);
        }
        for (const [pid, list] of grouped) {
            const wh = mainWh.get(pid);
            const inMain = wh ? list.filter((x) => Number(x.warehouse_id) === wh) : [];
            const c = fifoBatchCostFrom(inMain.length ? inMain : list);
            if (c)
                out.set(pid, c);
        }
        return out;
    }
    const rows = await db.query(`SELECT product_id,
            ROUND(SUM(CASE WHEN quantity>0 THEN quantity*cost_price ELSE 0 END)
                  / NULLIF(SUM(CASE WHEN quantity>0 THEN quantity ELSE 0 END),0), 4) AS avg_cost
       FROM inventory WHERE store_id=? AND product_id IN (${marks})
      GROUP BY product_id`, [sid, ...ids]);
    for (const r of rows || []) {
        const c = new decimal_js_1.default(r.avg_cost ?? 0);
        if (c.isFinite() && c.gt(0))
            out.set(Number(r.product_id), c.toDecimalPlaces(4, decimal_js_1.default.ROUND_HALF_UP));
    }
    return out;
}
async function stockCostOf(db, storeId, productId, mode) {
    const m = await stockCostMap(db, storeId, [productId], mode);
    return m.get(Number(productId)) ?? null;
}
//# sourceMappingURL=stock-cost.js.map