import { BatchService } from '../src/modules/supply/batch.service';

/** 批次桩：method/managed 固定成「移动加权、不按批」，allocBack/addBackAtCost 用真实现（纯计算，要断言分摊） */
function batchStub(): any {
  const b = new BatchService();
  b.method = async () => 'moving' as any;
  b.managed = async () => false;
  return b;
}
/**
 * 批发管理（wholesale.service）核心口径测试。
 *
 * 为什么单独补这个文件：批发模块 964 行，管着「一客一价」和「赊账四件套」，
 * 全都是跟钱直接相关的判断（取价优先级、改价记忆、额度校验、台账余额、退货冲减），
 * 但到 1.34.4 为止一行测试都没有。这里守八件事：
 *   1. 取价优先级：客户专属价 > 等级价 > 零售价×等级折扣率 > 零售价；
 *   2. 人工改过的价要记成客户专属价（下次开单自动带出），照抄自动价不记；
 *   3. 非超管改批发价有下浮上限，超了直接拒绝；
 *   4. 赊账前锁客户行校验额度：没额度 / 超额都拒绝，刚好等于额度放行；
 *   5. 挂账要写应收台账（biz_type=1 正数）并把客户应收累加上去；
 *   6. 现结不写台账、不动客户应收；
 *   7. 还款不能超应收，还款记 biz_type=2 负数并留 before/after 余额；
 *   8. 赊账单退货确认后按退货金额冲减应收（biz_type=3 负数）。
 *
 * 用 test/helpers/fake-db 的内存库替身，复杂带子查询的取价 SQL 用 db.on 注册处理器返回。
 */
import { WholesaleService } from '../src/modules/wholesale/wholesale.service';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';

const boss = makeUser({ isSuper: true, storeId: 1, realName: '王芳' });

/** 商品取价用的三档样本：有等级价的、只有折扣率的、有专属价的 */
const PRODUCTS: Record<number, any> = {
  1: { id: 1, name: '黄心土豆 散装', salePrice: '10.00', costPrice: '6.00', levelPrice: '8.00', custPrice: null },
  2: { id: 2, name: '紫甘蓝 散装', salePrice: '10.00', costPrice: '6.00', levelPrice: null, custPrice: null },
  3: { id: 3, name: '大葱 散装', salePrice: '10.00', costPrice: '6.00', levelPrice: '8.00', custPrice: '7.50' },
};

type Opts = {
  /** 客户赊账额度与已挂金额 */
  creditLimit?: string;
  creditBalance?: string;
  /** 覆盖某个商品的取价字段 */
  products?: Record<number, any>;
};

/** 造一套批发环境：客户 1 是金牌等级（折扣率 90%），总部仓 2 */
function setup(opts: Opts = {}) {
  const db = new FakeDb();
  db.seed('wholesale_customer', [{
    id: 1, name: '张老板', level_id: 1, level: '金牌', status: 1, is_deleted: 0,
    credit_limit: opts.creditLimit ?? '1000.00',
    credit_balance: opts.creditBalance ?? '0.00',
  }]);
  db.seed('wholesale_level', [{ id: 1, discount_rate: '90.00' }]);
  db.seed('wholesale_order', []);
  db.seed('wholesale_order_item', []);
  db.seed('wholesale_credit_ledger', []);
  db.seed('wholesale_credit_repay', []);
  db.seed('wholesale_customer_price', []);

  const products = opts.products || PRODUCTS;
  // 取价 SQL 带两个子查询（等级价 / 专属价），FakeDb 解析不了，直接返回成品行
  db.on(/FROM product p WHERE p\.id IN/, async (_sql: string, params: any[]) => {
    const ids = params.slice(2).map((x) => Number(x));
    return ids.map((id) => products[id]).filter(Boolean);
  });
  // 专属价写入是 INSERT ... ON DUPLICATE KEY UPDATE，FakeDb 的插入解析不认，单独接住
  const priceWrites: any[][] = [];
  db.on(/INSERT INTO wholesale_customer_price/, async (_sql: string, params: any[]) => {
    priceWrites.push(params);
    return { affectedRows: 1 };
  });
  // 退货回补库存也是 ON DUPLICATE KEY UPDATE
  db.on(/INSERT INTO inventory \(/, async () => ({ affectedRows: 1 }));

  const seq = { orderNo: jest.fn((_s: number, prefix: string): any => `${prefix}20261227001`) };
  const inv = { defaultWarehouseId: jest.fn(async (): Promise<any> => 2) };
  const svc: any = new WholesaleService(db as any, seq as any, inv as any, {} as any, batchStub() as any);
  return { db, svc, priceWrites, seq };
}

/** 开一张批发单的常用入参 */
function orderBody(extra: any = {}) {
  return {
    customerId: 1,
    payType: 1,
    items: [{ productId: 1, qty: 2 }],
    ...extra,
  };
}

describe('WholesaleService · 一客一价取价', () => {
  test('专属价最优先；没有专属价取等级价；没有等级价按折扣率；折扣也没有就用零售价', async () => {
    const { db, svc } = setup();
    // 商品 3 有专属价 7.50（等级价 8.00 被盖过）
    await withUser(boss, () => svc.createOrder(orderBody({
      items: [{ productId: 3, qty: 1 }],
    })));
    const items1 = db.rows('wholesale_order_item');
    expect(Number(items1[0].price)).toBe(7.5);

    // 商品 1 只有等级价 8.00；商品 2 走 10.00×90%=9.00
    const s2 = setup();
    await withUser(boss, () => s2.svc.createOrder(orderBody({
      items: [{ productId: 1, qty: 1 }, { productId: 2, qty: 1 }],
    })));
    const prices = s2.db.rows('wholesale_order_item').map((i) => Number(i.price));
    expect(prices).toEqual([8, 9]);
    // 总额 8 + 9 = 17，成本 6+6=12，毛利 5
    const order = s2.db.rows('wholesale_order')[0];
    expect(String(order.total_amount)).toBe('17.00');
    expect(String(order.cost_amount)).toBe('12.00');
    expect(String(order.profit_amount)).toBe('5.00');
  });

  test('人工改价记成客户专属价（source=1，带最近单号）；照抄自动价不记', async () => {
    const changed = setup();
    await withUser(boss, () => changed.svc.createOrder(orderBody({ items: [{ productId: 1, qty: 1, price: 7.6 }] })));
    expect(changed.priceWrites).toHaveLength(1);
    const [storeId, customerId, productId, price, orderNo] = changed.priceWrites[0];
    expect([Number(storeId), Number(customerId), Number(productId), String(price)]).toEqual([1, 1, 1, '7.60']);
    expect(String(orderNo)).toBe('PF20261227001');

    // 价传的就是自动价（8.00），不算改价，不该写专属价
    const same = setup();
    await withUser(boss, () => same.svc.createOrder(orderBody({ items: [{ productId: 1, qty: 1, price: 8 }] })));
    expect(same.priceWrites).toHaveLength(0);
  });

  test('非超管改批发价超过下浮上限被拒绝，超管不受限', async () => {
    const clerk = makeUser({ isSuper: false, storeId: 1, wholesalePriceDownLimit: 10 });
    const { svc } = setup();
    // 等级价 8.00，最多下浮 10% → 下限 7.20；给 7.00 应拒绝
    await expect(withUser(clerk, () => svc.createOrder(orderBody({
      items: [{ productId: 1, qty: 1, price: 7 }],
    })))).rejects.toThrow(/低于允许下限/);
    // 恰好 7.20 放行
    await expect(withUser(clerk, () => svc.createOrder(orderBody({
      items: [{ productId: 1, qty: 1, price: 7.2 }],
    })))).resolves.toBeTruthy();
    // 超管降到 5.00 也不拦
    await expect(withUser(boss, () => setup().svc.createOrder(orderBody({
      items: [{ productId: 1, qty: 1, price: 5 }],
    })))).resolves.toBeTruthy();
  });
});

describe('WholesaleService · 客户赊账', () => {
  test('客户没设额度不能挂账', async () => {
    const { db, svc } = setup({ creditLimit: '0.00' });
    await expect(withUser(boss, () => svc.createOrder(orderBody({ payType: 2 }))))
      .rejects.toThrow(/没有开赊账额度/);
    expect(db.rows('wholesale_order')).toHaveLength(0);
    expect(db.rows('wholesale_credit_ledger')).toHaveLength(0);
  });

  test('已挂 + 本单超额度被拒绝，提示里要有额度、已挂、本单三个数', async () => {
    // 额度 100，已挂 95，本单 2×8=16 → 超了
    const { db, svc } = setup({ creditLimit: '100.00', creditBalance: '95.00' });
    const err = await withUser(boss, () => svc.createOrder(orderBody({ payType: 2 })))
      .then(() => null, (e: Error) => e.message);
    expect(err).toContain('超出赊账额度');
    expect(err).toContain('100.00');
    expect(err).toContain('95.00');
    expect(err).toContain('16.00');
    // 事务整体回滚：单据、明细、台账、客户应收都不动
    expect(db.rows('wholesale_order')).toHaveLength(0);
    expect(db.rows('wholesale_order_item')).toHaveLength(0);
    expect(db.rows('wholesale_credit_ledger')).toHaveLength(0);
    expect(Number(db.rows('wholesale_customer')[0].credit_balance)).toBe(95);
  });

  test('刚好等于额度放行：挂账写台账并累加客户应收', async () => {
    // 额度 116，已挂 100，本单 16 → 正好用满
    const { db, svc } = setup({ creditLimit: '116.00', creditBalance: '100.00' });
    const r: any = await withUser(boss, () => svc.createOrder(orderBody({ payType: 2 })));
    expect(r.orderNo).toBe('PF20261227001');

    const order = db.rows('wholesale_order')[0];
    expect(Number(order.pay_type)).toBe(2);
    expect(String(order.total_amount)).toBe('16.00');

    const ledger = db.rows('wholesale_credit_ledger');
    expect(ledger).toHaveLength(1);
    expect(Number(ledger[0].biz_type)).toBe(1);
    expect(String(ledger[0].bill_no)).toBe('PF20261227001');
    expect(Number(ledger[0].amount)).toBe(16);
    expect(Number(ledger[0].balance)).toBe(116);
    // 客户当前应收同步到 116
    expect(Number(db.rows('wholesale_customer')[0].credit_balance)).toBe(116);
  });

  test('现结不写台账、不动客户应收', async () => {
    const { db, svc } = setup({ creditLimit: '1000.00', creditBalance: '50.00' });
    await withUser(boss, () => svc.createOrder(orderBody({ payType: 1 })));
    expect(Number(db.rows('wholesale_order')[0].pay_type)).toBe(1);
    expect(db.rows('wholesale_credit_ledger')).toHaveLength(0);
    expect(Number(db.rows('wholesale_customer')[0].credit_balance)).toBe(50);
  });

  test('还款：不能超应收、不能给没欠款的客户还款；正常还款留前后余额', async () => {
    const { db, svc } = setup({ creditBalance: '100.00' });
    await expect(withUser(boss, () => svc.createRepay({ customerId: 1, amount: 120 })))
      .rejects.toThrow(/不能超过当前应收/);

    const r: any = await withUser(boss, () => svc.createRepay({ customerId: 1, amount: 40, payMethod: '微信' }));
    expect(r.repayNo).toBe('HK20261227001');
    expect(Number(r.before)).toBe(100);
    expect(Number(r.after)).toBe(60);

    const repay = db.rows('wholesale_credit_repay')[0];
    expect(Number(repay.amount)).toBe(40);
    expect(String(repay.pay_method)).toBe('微信');
    expect(Number(repay.before_balance)).toBe(100);
    expect(Number(repay.after_balance)).toBe(60);

    const ledger = db.rows('wholesale_credit_ledger')[0];
    expect(Number(ledger.biz_type)).toBe(2);
    expect(Number(ledger.amount)).toBe(-40);
    expect(Number(db.rows('wholesale_customer')[0].credit_balance)).toBe(60);

    // 已经还完（欠款 0），再点还款要拦
    db.rows('wholesale_customer')[0].credit_balance = 0;
    await expect(withUser(boss, () => svc.createRepay({ customerId: 1, amount: 10 })))
      .rejects.toThrow(/没有欠款/);
  });

  test('赊账单退货确认后按退货金额冲减应收', async () => {
    const { db, svc } = setup({ creditLimit: '1000.00', creditBalance: '0.00' });
    // 先开一张赊账单（2×8=16），把余额推到 16
    await withUser(boss, () => svc.createOrder(orderBody({ payType: 2 })));
    const orderId = Number(db.rows('wholesale_order')[0].id);

    // 造一张待确认退货单：退 1 件，价 8 → 8.00
    db.seed('wholesale_return', [{
      id: 900, return_no: 'TH20261227001', store_id: 1, order_id: orderId,
      total_qty: '1.000', total_amount: '8.00', status: 1,
    }]);
    db.seed('wholesale_return_item', [{
      id: 901, return_id: 900, product_id: 1, product_name: '黄心土豆 散装',
      qty: '1.000', price: '8.00', amount: '8.00',
    }]);
    db.seed('product', [{ id: 1, cost_price: '6.00' }]);
    db.seed('stock_change_order', []);
    db.seed('stock_change_item', []);
    db.seed('inventory', []);

    await withUser(boss, () => svc.confirmReturn(900));

    const lines = db.rows('wholesale_credit_ledger');
    // 第一条是开单挂账 +16，第二条是退货冲减 -8
    expect(lines).toHaveLength(2);
    expect(Number(lines[1].biz_type)).toBe(3);
    expect(Number(lines[1].amount)).toBe(-8);
    expect(String(lines[1].remark)).toContain('退货冲减');
    expect(Number(db.rows('wholesale_customer')[0].credit_balance)).toBe(8);
    // 原单退货金额累加
    expect(Number(db.rows('wholesale_order')[0].return_amount)).toBe(8);
  });

  test('现结单退货不冲减应收（本来就没挂账）', async () => {
    const { db, svc } = setup({ creditBalance: '0.00' });
    await withUser(boss, () => svc.createOrder(orderBody({ payType: 1 })));
    const orderId = Number(db.rows('wholesale_order')[0].id);
    db.seed('wholesale_return', [{
      id: 910, return_no: 'TH20261227002', store_id: 1, order_id: orderId,
      total_qty: '1.000', total_amount: '8.00', status: 1,
    }]);
    db.seed('wholesale_return_item', [{
      id: 911, return_id: 910, product_id: 1, product_name: '黄心土豆 散装',
      qty: '1.000', price: '8.00', amount: '8.00',
    }]);
    db.seed('product', [{ id: 1, cost_price: '6.00' }]);
    db.seed('stock_change_order', []).seed('stock_change_item', []).seed('inventory', []);

    await withUser(boss, () => svc.confirmReturn(910));
    expect(db.rows('wholesale_credit_ledger')).toHaveLength(0);
    expect(Number(db.rows('wholesale_customer')[0].credit_balance)).toBe(0);
  });
});
