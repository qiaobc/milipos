/**
 * 门店价取价口径回归（1.52.2）
 *
 * 管什么：调价单按门店审核后，新价只在 store_product_price，商品档案价不动。
 * 凡是要「看价 / 按价收钱」的入口都必须先套门店价，否则同一商品两个价
 * （商品区新价、购物车按档案旧价），这条用例锁住套价工具本身的行为。
 */
import { applyStorePrices, loadStorePrices, STORE_PRICE_COLS } from '../src/common/store-price';

/** 假库：只认 store_product_price 的查询，其余一律空 */
function fakeDb(rows: any[]) {
  return {
    lastSql: '',
    lastArgs: [] as any[],
    async query(sql: string, params?: any[]) {
      this.lastSql = sql;
      this.lastArgs = params || [];
      return rows;
    },
  } as any;
}

describe('门店价套用', () => {
  test('按商品 id 覆盖零售价与会员价，并打上门店价标记', async () => {
    const db = fakeDb([{ product_id: 7, sale_price: '39.90', member_price: '35.00' }]);
    const rows: any[] = [{ id: 7, sale_price: '49.90', member_price: '45.00', cost_price: '38.00' }];
    await applyStorePrices(db, 1, rows);
    expect(rows[0].sale_price).toBe('39.90');
    expect(rows[0].member_price).toBe('35.00');
    expect(rows[0].cost_price).toBe('38.00');   // 门店价表里没这一列，保持档案价
    expect(rows[0].store_price_flag).toBe(1);
  });

  test('门店价表里为 NULL 的列不覆盖', async () => {
    const db = fakeDb([{ product_id: 8, sale_price: '9.90', member_price: null, cost_price: null }]);
    const rows: any[] = [{ id: 8, sale_price: '12.00', member_price: '11.00', cost_price: '6.00' }];
    await applyStorePrices(db, 1, rows);
    expect(rows[0].sale_price).toBe('9.90');
    expect(rows[0].member_price).toBe('11.00');
    expect(rows[0].cost_price).toBe('6.00');
  });

  test('POS 兼容接口的 sku_id / purchase_price 字段名也能套', async () => {
    const db = fakeDb([{ product_id: 9, sale_price: '3.30', cost_price: '2.20' }]);
    const rows: any[] = [{ sku_id: 9, sale_price: '4.40', purchase_price: '3.00' }];
    await applyStorePrices(db, 2, rows, { idField: 'sku_id', colMap: { cost_price: 'purchase_price' } });
    expect(rows[0].sale_price).toBe('3.30');
    expect(rows[0].purchase_price).toBe('2.20');
  });

  test('没有门店价的门店按档案价，不误改', async () => {
    const db = fakeDb([]);
    const rows: any[] = [{ id: 10, sale_price: '19.90' }];
    await applyStorePrices(db, 3, rows);
    expect(rows[0].sale_price).toBe('19.90');
    expect(rows[0].store_price_flag).toBeUndefined();
  });

  test('总部视角（storeId=0）不去查门店价', async () => {
    const db = fakeDb([{ product_id: 11, sale_price: '1.00' }]);
    const map = await loadStorePrices(db, 0, [11]);
    expect(map.size).toBe(0);
    expect(db.lastSql).toBe('');
  });

  test('可覆盖列清单固定，避免有人误删会员价档位', () => {
    expect(STORE_PRICE_COLS).toContain('sale_price');
    expect(STORE_PRICE_COLS).toContain('member_price1');
    expect(STORE_PRICE_COLS).toContain('member_price3');
    expect(STORE_PRICE_COLS).toContain('min_sale_price');
    expect(STORE_PRICE_COLS).toContain('cost_price');
  });
});
