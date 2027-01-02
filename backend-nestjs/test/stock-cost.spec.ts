import {
  readStockCostMode, avgCostFrom, fifoBatchCostFrom, stockCostMap, stockCostOf,
} from '../src/common/stock-cost';

/** 造一个只认 query 的假 DbService，按 SQL 特征返回数据 */
function mockDb(handler: (sql: string, params: any[]) => any[]) {
  return { query: jest.fn(async (sql: string, params: any[] = []) => handler(sql, params)) } as any;
}

describe('库存成本口径参数 readStockCostMode', () => {
  test('没配过 → 加权平均', async () => {
    const db = mockDb(() => []);
    expect(await readStockCostMode(db, 1)).toBe('avg');
  });

  test('配了 batch → 批次成本', async () => {
    const db = mockDb(() => [{ store_id: 0, config_key: 'productStockCostMode', config_value: 'batch' }]);
    expect(await readStockCostMode(db, 1)).toBe('batch');
  });

  test('门店覆盖总店：门店值后写入，取到门店的', async () => {
    const db = mockDb(() => [
      { store_id: 0, config_key: 'productStockCostMode', config_value: 'batch' },
      { store_id: 2, config_key: 'productStockCostMode', config_value: 'avg' },
    ]);
    expect(await readStockCostMode(db, 2)).toBe('avg');
  });

  test('非法值按默认处理', async () => {
    const db = mockDb(() => [{ store_id: 0, config_key: 'productStockCostMode', config_value: '不认识的' }]);
    expect(await readStockCostMode(db, 1)).toBe('avg');
  });

  // 1.54.4：默认改成「跟随后台成本核算口径」，不再默认钉死加权平均
  test('follow：跟随后台 cost_method=batch → 批次成本', async () => {
    const db = mockDb(() => [
      { store_id: 0, config_key: 'productStockCostMode', config_value: 'follow' },
      { store_id: 0, config_key: 'cost_method', config_value: 'batch' },
    ]);
    expect(await readStockCostMode(db, 1)).toBe('batch');
  });

  test('follow：后台还是移动加权 → 加权平均', async () => {
    const db = mockDb(() => [
      { store_id: 0, config_key: 'productStockCostMode', config_value: 'follow' },
      { store_id: 0, config_key: 'cost_method', config_value: 'moving' },
    ]);
    expect(await readStockCostMode(db, 1)).toBe('avg');
  });

  test('follow 时两个参数都取不到（老库）→ 加权平均，不报错', async () => {
    const db = mockDb(() => []);
    expect(await readStockCostMode(db, 1)).toBe('avg');
  });

  test('门店显式选了加权，不被后台批次口径带跑', async () => {
    const db = mockDb(() => [
      { store_id: 0, config_key: 'cost_method', config_value: 'batch' },
      { store_id: 0, config_key: 'productStockCostMode', config_value: 'follow' },
      { store_id: 2, config_key: 'productStockCostMode', config_value: 'avg' },
    ]);
    expect(await readStockCostMode(db, 2)).toBe('avg');
    // 同一份数据，没单独配的门店还是跟随 → 批次
    expect(await readStockCostMode(db, 1)).toBe('batch');
  });

  test('读库异常不连累开单，回落默认', async () => {
    const db = { query: jest.fn().mockRejectedValue(new Error('no table')) } as any;
    expect(await readStockCostMode(db, 1)).toBe('avg');
  });
});

describe('加权平均 avgCostFrom', () => {
  test('跨仓按数量加权：2×1.50 + 1×3.00 = 2.00', () => {
    expect(avgCostFrom([
      { quantity: '2.000', cost_price: '1.50' },
      { quantity: '1.000', cost_price: '3.00' },
    ])!.toNumber()).toBe(2);
  });

  test('负库存仓不参与：把 -5 件 9.00 剔掉，成本还是 1.50', () => {
    expect(avgCostFrom([
      { quantity: '2.000', cost_price: '1.50' },
      { quantity: '-5.000', cost_price: '9.00' },
    ])!.toNumber()).toBe(1.5);
  });

  test('全零结余 → 返回 null（让调用方回落到档案成本）', () => {
    expect(avgCostFrom([{ quantity: '0.000', cost_price: '1.50' }])).toBeNull();
    expect(avgCostFrom([])).toBeNull();
  });

  test('除不尽时保留 4 位，不出长尾小数', () => {
    const v = avgCostFrom([
      { quantity: '1.000', cost_price: '1.00' },
      { quantity: '2.000', cost_price: '1.00' },
      { quantity: '1.000', cost_price: '2.00' },
    ])!;
    expect(v.toFixed(4)).toBe('1.2500');
  });
});

describe('批次成本 fifoBatchCostFrom', () => {
  test('按序取第一条有成本且仍有结余的批次（先入先出）', () => {
    expect(fifoBatchCostFrom([
      { cost_price: '1.50', in_date: '2027-01-01' },
      { cost_price: '3.00', in_date: '2027-01-02' },
    ])!.toNumber()).toBe(1.5);
  });

  test('成本为 0 的批次跳过（赠送入库的批次不能把成本算成 0）', () => {
    expect(fifoBatchCostFrom([{ cost_price: '0.00' }, { cost_price: '2.20' }])!.toNumber()).toBe(2.2);
  });

  test('没有可用批次 → null', () => {
    expect(fifoBatchCostFrom([])).toBeNull();
  });
});

describe('批量取成本 stockCostMap', () => {
  const avgRows = [
    { product_id: 2, avg_cost: '2.0000' },
    { product_id: 3, avg_cost: '0' },
  ];

  test('加权模式：只把 >0 的成本放进 Map', async () => {
    const db = mockDb((sql) => (sql.includes('FROM inventory') ? avgRows : []));
    const m = await stockCostMap(db, 1, [2, 3], 'avg');
    expect(m.get(2)!.toNumber()).toBe(2);
    expect(m.has(3)).toBe(false);
  });

  test('批次模式：同一商品多批次取最早一条', async () => {
    const db = mockDb(() => [
      { product_id: 2, cost_price: '1.50' },
      { product_id: 2, cost_price: '3.00' },
      { product_id: 4, cost_price: '6.50' },
    ]);
    const m = await stockCostMap(db, 1, [2, 4], 'batch');
    expect(m.get(2)!.toNumber()).toBe(1.5);
    expect(m.get(4)!.toNumber()).toBe(6.5);
  });

  // 1.54.6：批次成本改按「主仓（可用量最多的仓）」取，与出库扣仓顺序对齐
  test('批次模式：跨仓且两仓进价不同时，取可用量最多那个仓的最早批', async () => {
    const db = mockDb((sql) => {
      if (sql.includes('FROM inventory_batch')) {
        return [
          { product_id: 2, warehouse_id: 1, cost_price: '1.50' }, // 仓 1 进得早
          { product_id: 2, warehouse_id: 2, cost_price: '3.00' }, // 仓 2 进得晚、但量大
        ];
      }
      if (sql.includes('FROM inventory')) {
        return [
          { product_id: 2, warehouse_id: 2, available_quantity: '100.000' },
          { product_id: 2, warehouse_id: 1, available_quantity: '2.000' },
        ];
      }
      return [];
    });
    const m = await stockCostMap(db, 1, [2], 'batch');
    expect(m.get(2)!.toNumber()).toBe(3);
  });

  test('批次模式：主仓没有批次行时回落全店最早批', async () => {
    const db = mockDb((sql) => {
      if (sql.includes('FROM inventory_batch')) {
        return [{ product_id: 2, warehouse_id: 1, cost_price: '1.50' }];
      }
      if (sql.includes('FROM inventory')) {
        return [{ product_id: 2, warehouse_id: 9, available_quantity: '5.000' }];
      }
      return [];
    });
    const m = await stockCostMap(db, 1, [2], 'batch');
    expect(m.get(2)!.toNumber()).toBe(1.5);
  });

  test('门店 0 或没有商品 id 直接回空，不查库', async () => {
    const db = mockDb(() => []);
    expect((await stockCostMap(db, 0, [1], 'avg')).size).toBe(0);
    expect((await stockCostMap(db, 1, [], 'avg')).size).toBe(0);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('单品取用 stockCostOf 与批量同一结果', async () => {
    const db = mockDb(() => [{ product_id: 2, avg_cost: '2.0000' }]);
    expect((await stockCostOf(db, 1, 2, 'avg'))!.toNumber()).toBe(2);
    expect(await stockCostOf(db, 1, 99, 'avg')).toBeNull();
  });
});
