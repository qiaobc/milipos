/**
 * 退货回批单测（1.50.2 补）
 *
 * 管什么：告别「多批出货、整笔退回最后一批」的老毛病。两条口径：
 *  1. allocBack：按原出库段分摊，一批一出；同一行多次部分退货时用「已退数量」跳过前面已退的段；
 *  2. addBackAtCost：原价回加，绝不改原批单价（addIn 的同批加权只用于「补货」，不能用在退货上）。
 */
import Decimal from 'decimal.js';
import { BatchService } from '../src/modules/supply/batch.service';
import { FakeDb } from './helpers/fake-db';

const D = (n: any) => new Decimal(n);

describe('BatchService.allocBack · 按原出库段分摊', () => {
  const svc = new BatchService();
  const segs = [
    { warehouseId: 1, batchNo: 'A-1', qty: D(2), price: D(10) },
    { warehouseId: 1, batchNo: 'B-1', qty: D(2), price: D(12) },
  ];
  const fallback = { warehouseId: 1, price: D(9) };

  test('退 3 件：A 批退满 2 件、B 批退 1 件，各按原批成本', () => {
    const out = svc.allocBack(segs, D(3), D(0), fallback);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ batchNo: 'A-1' });
    expect(out[0].qty.toString()).toBe('2');
    expect(out[0].price.toString()).toBe('10');
    expect(out[1]).toMatchObject({ batchNo: 'B-1' });
    expect(out[1].qty.toString()).toBe('1');
    expect(out[1].price.toString()).toBe('12');
  });

  test('整单退 4 件：两批各 2 件，不会压到一批', () => {
    const out = svc.allocBack(segs, D(4), D(0), fallback);
    expect(out.map((x) => `${x.batchNo}:${x.qty}`)).toEqual(['A-1:2', 'B-1:2']);
  });

  test('同一行分两次退：已退 2 件后再退 1 件，只落 B 批（不重复退进 A 批）', () => {
    const out = svc.allocBack(segs, D(1), D(2), fallback);
    expect(out).toHaveLength(1);
    expect(out[0].batchNo).toBe('B-1');
    expect(out[0].qty.toString()).toBe('1');
  });

  test('出库流水缺失（老单）：整笔落兜底仓、无批号，数量不能丢', () => {
    const out = svc.allocBack([], D(2), D(0), fallback);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ warehouseId: 1, batchNo: null });
    expect(out[0].qty.toString()).toBe('2');
    expect(out[0].price.toString()).toBe('9');
  });

  test('退 0 件不出分摊行', () => {
    expect(svc.allocBack(segs, D(0), D(0), fallback)).toHaveLength(0);
  });
});

describe('BatchService.addBackAtCost · 原价回加不改单价', () => {
  test('原批结存为 0（已扣空）回加后恢复有货，单价保持原值不被加权改掉', async () => {
    const svc = new BatchService();
    const db = new FakeDb().seed('inventory_batch', [{
      id: 77, store_id: 1, warehouse_id: 1, product_id: 10, batch_no: 'A-1',
      quantity: '0.000', in_qty: '2.000', cost_price: '10.00', amount: '0.00', status: 0,
    }]);
    await svc.addBackAtCost(db as any, {
      storeId: 1, warehouseId: 1, productId: 10, batchNo: 'A-1',
      qty: D(2), price: D(10), sourceType: 5, sourceNo: 'TF0001', lineNo: 1,
    });
    const row = db.rows('inventory_batch')[0];
    expect(row.quantity).toBe('2');
    expect(new Decimal(row.cost_price).toFixed(2)).toBe('10.00'); // 关键：没被改写
    expect(row.amount).toBe('20');
    expect(row.status).toBe(1);
  });

  test('回退价与原批单价不同：仍以原批单价记账（历史成本不被搅乱）', async () => {
    const svc = new BatchService();
    const db = new FakeDb().seed('inventory_batch', [{
      id: 78, store_id: 1, warehouse_id: 1, product_id: 11, batch_no: 'C-1',
      quantity: '3.000', in_qty: '3.000', cost_price: '12.00', amount: '36.00', status: 1,
    }]);
    await svc.addBackAtCost(db as any, {
      storeId: 1, warehouseId: 1, productId: 11, batchNo: 'C-1', qty: D(1), price: D(20),
    });
    const row = db.rows('inventory_batch')[0];
    expect(row.quantity).toBe('4');
    expect(new Decimal(row.cost_price).toFixed(2)).toBe('12.00');
    expect(row.amount).toBe('48');
  });

  test('原批行不存在：按回退价新建一批（带来源单号，可追溯）', async () => {
    const svc = new BatchService();
    const db = new FakeDb().seed('inventory_batch', []);
    await svc.addBackAtCost(db as any, {
      storeId: 1, warehouseId: 1, productId: 12, batchNo: 'TH0001-1', qty: D(2), price: D(8),
      sourceType: 5, sourceNo: 'TH0001', lineNo: 1,
    });
    const row = db.rows('inventory_batch')[0];
    expect(row.batch_no).toBe('TH0001-1');
    expect(row.quantity).toBe('2');
    expect(new Decimal(row.cost_price).toFixed(2)).toBe('8.00');
    expect(row.source_no).toBe('TH0001');
  });
});
