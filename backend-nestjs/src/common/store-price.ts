/**
 * 门店价统一取价口径（store_product_price）
 *
 * 管什么：
 *   - 调价单按门店审核后，共享商品（product.store_id=0）的新价只写 store_product_price，商品档案价不动；
 *   - 门店专属商品（store_id>0）的调价直接改 product.sale_price，门店价表里可能有、也可能没有记录。
 *   - 所以凡是「给收银台看价 / 按价算钱」的地方，都必须先套门店价，再谈会员价、促销、包装价，
 *     否则同一个商品会出现两个价：商品区显示新价、购物车/结算按档案旧价（1.52.2 前就是这样）。
 *
 * 关键表：store_product_price(store_id, product_id, sale_price, member_price, member_price1..3,
 *         min_sale_price, cost_price, source_bill_id)
 *
 * 用法：
 *   await applyStorePrices(db, storeId, rows);                    // rows 带 id 列
 *   await applyStorePrices(db, storeId, rows, { idField: 'sku_id', colMap: { cost_price: 'purchase_price' } });
 *
 * 注意：只覆盖门店价表里真有值（非 NULL）的列，没有记录/列空的门店仍按档案价销售。
 */

/** 门店价表里可覆盖商品档案价的列 */
export const STORE_PRICE_COLS = [
  'sale_price', 'member_price', 'member_price1', 'member_price2', 'member_price3',
  'min_sale_price', 'cost_price',
];

/** 最小可用的数据库句柄（DbService / 事务对象都满足） */
interface PriceDb {
  query<T = any>(sql: string, params?: any[]): Promise<T[]>;
}

/** 批量取门店价覆盖记录，返回 product_id -> 行 */
export async function loadStorePrices(
  db: PriceDb,
  storeId: number,
  productIds: number[],
): Promise<Map<number, any>> {
  const map = new Map<number, any>();
  const ids = [...new Set(productIds.map((n) => Number(n)).filter((n) => n > 0))];
  if (!ids.length || !(Number(storeId) > 0)) return map;
  const rows = await db.query(`SELECT * FROM store_product_price WHERE store_id=? AND product_id IN (${ids.map(() => '?').join(',')})`,
    [Number(storeId), ...ids]) as any[];
  for (const r of rows) map.set(Number(r.product_id), r);
  return map;
}

/**
 * 就地把门店价盖到商品行上（行上没有的列不动）。
 * idField：行上用哪个字段表示商品 id（商品表接口一般叫 id，POS 兼容接口叫 sku_id）。
 * colMap：目标行字段名 ← 门店价列名（POS 兼容接口把 cost_price 叫 purchase_price）。
 */
export async function applyStorePrices(
  db: PriceDb,
  storeId: number,
  rows: any[],
  opts?: { idField?: string; colMap?: Record<string, string> },
): Promise<void> {
  const list = Array.isArray(rows) ? rows.filter(Boolean) : [];
  if (!list.length) return;
  const idField = opts?.idField || 'id';
  const colMap = opts?.colMap || {};
  const prices = await loadStorePrices(db, storeId, list.map((r) => Number(r?.[idField])));
  if (!prices.size) return;
  for (const row of list) {
    const ov = prices.get(Number(row?.[idField]));
    if (!ov) continue;
    let hit = 0;
    for (const col of STORE_PRICE_COLS) {
      if (ov[col] == null) continue;
      const target = colMap[col] || col;
      if (!(target in row)) continue;
      row[target] = ov[col];
      hit++;
    }
    if (hit) row.store_price_flag = 1;
  }
}

/** 单个商品的门店价覆盖（下单、扫码这类一次只取一行的场景） */
export async function applyStorePriceOne(
  db: PriceDb,
  storeId: number,
  row: any,
  opts?: { idField?: string; colMap?: Record<string, string> },
): Promise<any> {
  if (!row) return row;
  await applyStorePrices(db, storeId, [row], opts);
  return row;
}
