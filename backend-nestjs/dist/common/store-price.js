"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.STORE_PRICE_COLS = void 0;
exports.loadStorePrices = loadStorePrices;
exports.applyStorePrices = applyStorePrices;
exports.applyStorePriceOne = applyStorePriceOne;
exports.STORE_PRICE_COLS = [
    'sale_price', 'member_price', 'member_price1', 'member_price2', 'member_price3',
    'min_sale_price', 'cost_price',
];
async function loadStorePrices(db, storeId, productIds) {
    const map = new Map();
    const ids = [...new Set(productIds.map((n) => Number(n)).filter((n) => n > 0))];
    if (!ids.length || !(Number(storeId) > 0))
        return map;
    const rows = await db.query(`SELECT * FROM store_product_price WHERE store_id=? AND product_id IN (${ids.map(() => '?').join(',')})`, [Number(storeId), ...ids]);
    for (const r of rows)
        map.set(Number(r.product_id), r);
    return map;
}
async function applyStorePrices(db, storeId, rows, opts) {
    const list = Array.isArray(rows) ? rows.filter(Boolean) : [];
    if (!list.length)
        return;
    const idField = opts?.idField || 'id';
    const colMap = opts?.colMap || {};
    const prices = await loadStorePrices(db, storeId, list.map((r) => Number(r?.[idField])));
    if (!prices.size)
        return;
    for (const row of list) {
        const ov = prices.get(Number(row?.[idField]));
        if (!ov)
            continue;
        let hit = 0;
        for (const col of exports.STORE_PRICE_COLS) {
            if (ov[col] == null)
                continue;
            const target = colMap[col] || col;
            if (!(target in row))
                continue;
            row[target] = ov[col];
            hit++;
        }
        if (hit)
            row.store_price_flag = 1;
    }
}
async function applyStorePriceOne(db, storeId, row, opts) {
    if (!row)
        return row;
    await applyStorePrices(db, storeId, [row], opts);
    return row;
}
//# sourceMappingURL=store-price.js.map