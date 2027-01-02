import { InventoryCoreService } from '../src/modules/supply/inventory-core.service';
import { BatchService } from '../src/modules/supply/batch.service';
import { BizException, Code } from '../src/common/result';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';

const seq: any = { orderNo: (storeId: number, prefix: string) => `${prefix}${storeId}0001` };

function makeService() {
  // 1.46.0：库存核心注入批次服务。FakeDb 里没有 sys_config/product，口径按移动加权、商品不按批，
  // 与本文件原有断言（纯拆分/负库存/成本）完全一致
  return new InventoryCoreService(seq, new BatchService());
}

describe('InventoryCoreService · 库存扣减核心', () => {
  test('多仓按可用量降序拆分扣减，返回每仓扣减明细', async () => {
    const db = new FakeDb().seed('inventory', [
      { id: 1, store_id: 1, warehouse_id: 2, product_id: 10, quantity: 2, available_quantity: 2 },
      { id: 2, store_id: 1, warehouse_id: 1, product_id: 10, quantity: 5, available_quantity: 5 },
    ]);
    const out = await makeService().deduct(db as any, 1, [{ product_id: 10, product_name: '大米', qty: 6, cost_price: '3.00' }], false);
    expect(out.map((d) => [d.warehouseId, d.qty.toString()])).toEqual([[1, '5'], [2, '1']]);
    expect(db.rows('inventory')[0].available_quantity).toBe(1);
    expect(db.rows('inventory')[1].available_quantity).toBe(0);
  });

  test('库存不足且禁止负库存：抛 STOCK_NOT_ENOUGH（事务回滚）', async () => {
    const db = new FakeDb().seed('inventory', [
      { id: 1, store_id: 1, warehouse_id: 1, product_id: 10, quantity: 2, available_quantity: 2 },
    ]);
    await expect(db.transaction((tx) => makeService().deduct(tx as any, 1, [
      { product_id: 10, product_name: '大米', qty: 5 },
    ], false))).rejects.toMatchObject({ code: Code.STOCK_NOT_ENOUGH });
    expect(db.rows('inventory')[0].available_quantity).toBe(2);
  });

  test('允许负库存：缺口继续扣在可用量最多的一行，库存转负', async () => {
    const db = new FakeDb().seed('inventory', [
      { id: 1, store_id: 1, warehouse_id: 1, product_id: 10, quantity: 2, available_quantity: 2 },
    ]);
    const out = await makeService().deduct(db as any, 1, [{ product_id: 10, product_name: '大米', qty: 5 }], true);
    expect(out.reduce((s, d) => s + Number(d.qty), 0)).toBe(5);
    expect(Number(db.rows('inventory')[0].available_quantity)).toBe(-3);
  });

  test('允许负库存且无台账：补建库存行并扣成负数', async () => {
    const db = new FakeDb().seed('warehouse', [{ id: 7, store_id: 1 }]);
    const out = await makeService().deduct(db as any, 1, [{ product_id: 99, product_name: '新商品', qty: 3, cost_price: '4.50' }], true);
    expect(out[0].warehouseId).toBe(7);
    expect(db.rows('inventory')[0]).toMatchObject({ store_id: 1, warehouse_id: 7, product_id: 99, available_quantity: '-3' });
  });

  test('qty<=0 的明细跳过不扣库存', async () => {
    const db = new FakeDb().seed('inventory', [
      { id: 1, store_id: 1, warehouse_id: 1, product_id: 10, available_quantity: 5 },
    ]);
    const out = await makeService().deduct(db as any, 1, [{ product_id: 10, qty: 0 }, { product_id: 10, qty: -2 }], false);
    expect(out).toEqual([]);
    expect(db.rows('inventory')[0].available_quantity).toBe(5);
  });

  test('writeSalesOutbound 按仓库拆单，金额按成本价计算', async () => {
    const db = new FakeDb();
    const deducted = [
      { item: { product_id: 10, cost_price: '2.00' }, warehouseId: 1, qty: new (require('decimal.js'))(3) },
      { item: { product_id: 11, cost_price: '5.00' }, warehouseId: 1, qty: new (require('decimal.js'))(2) },
      { item: { product_id: 12, cost_price: '9.00' }, warehouseId: 2, qty: new (require('decimal.js'))(1) },
    ];
    const ids = await withUser(makeUser(), () => makeService().writeSalesOutbound(db as any, 1, 'XS001', deducted));
    expect(ids).toHaveLength(2);
    expect(db.rows('stock_change_order').map((r) => [r.warehouse_id, r.total_qty, r.total_amount])).toEqual([
      [1, '5', '16.00'], [2, '1', '9.00'],
    ]);
    expect(db.rows('stock_change_item')).toHaveLength(3);
    expect(db.rows('stock_change_order')[0].operator_id).toBe(1002);
  });

  test('默认仓库优先本门店，回退总部中心仓，都没有则 1', async () => {
    const s = makeService();
    const db = new FakeDb().seed('warehouse', [{ id: 3, store_id: 0 }, { id: 8, store_id: 2 }]);
    expect(await s.defaultWarehouseId(db as any, 2)).toBe(8);
    expect(await s.defaultWarehouseId(db as any, 1)).toBe(3);
    expect(await s.defaultWarehouseId(new FakeDb() as any, 1)).toBe(1);
  });

  test('findInventoryRow 支持行锁参数', async () => {
    const db = new FakeDb().seed('inventory', [{ id: 5, store_id: 1, product_id: 10, available_quantity: 4 }]);
    const row = await makeService().findInventoryRow(db as any, 1, 10, true);
    expect(row.id).toBe(5);
    expect(db.sqlLog.at(-1)).toContain('FOR UPDATE');
  });
});
