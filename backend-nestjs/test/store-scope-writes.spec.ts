/**
 * 写入口的门店范围单测（1.51.2 补，D1 + D7 一起做的网）
 *
 * 管什么：单库连锁的意思是所有门店共用一套库，门店之间全靠 store_id 在代码里挡。
 * 这里把两类入口的口径钉死，后面谁改回去都会立刻挂测试：
 *  1. 批发模块凡是入参带 customerId 的入口（开单 / 还款 / 设专属价 / 删专属价 / 专属价列表 / 对账单）：
 *     门店账号传别家店的客户 id 一律拒绝；store_id=0 的全连锁共享客户不卡门店。
 *  2. 调价单的写入口（改 / 审 / 作废 / 删）：门店账号只能改整组门店都属于本店的单，
 *     总部下发到多店、顺带包含本店的单不许门店改；总部/超管开的是管理类单据，
 *     调价范围只看单子上勾的门店，不被顶部「当前门店」收窄（1.53.1 起），
 *     但机构数据权限（dataScope）照样管。
 *
 * 用 test/helpers/fake-db 的内存库替身；带联表 / 子查询的取数 SQL 用 db.on 注册处理器。
 */
import { WholesaleService } from '../src/modules/wholesale/wholesale.service';
import { PriceChangeService } from '../src/modules/price/price-change.service';
import { Code } from '../src/common/result';
import { BatchService } from '../src/modules/supply/batch.service';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';

// 门店 1 的店长：非总部、数据范围只到本店（和实测用的 tester01 同类）
const store1 = makeUser({
  userId: 1003, username: 'tester01', storeId: 1, isSuper: false, isHeadquarters: false,
  dataScope: 2, scopeStoreIds: [1],
});
// 总部账号（超管）：不限制门店
const hq = makeUser({ userId: 1001, username: 'hq', storeId: null as any, isHeadquarters: true, isSuper: true });
// 总部切到门店 1 的账号：单据必须包含门店 1
const hqStore1 = makeUser({ userId: 1004, username: 'hq2', storeId: 1, isHeadquarters: true, isSuper: true });

/* ============================ 批发：客户归属 ============================ */

function wholesaleSetup() {
  const db = new FakeDb()
    .seed('wholesale_customer', [
      { id: 1, name: '本店客户', level_id: 1, level: '金牌', status: 1, store_id: 1, is_deleted: 0, credit_limit: '1000.00', credit_balance: '100.00' },
      { id: 2, name: '别店客户', level_id: 1, level: '金牌', status: 1, store_id: 2, is_deleted: 0, credit_limit: '1000.00', credit_balance: '200.00' },
      { id: 3, name: '共享客户', level_id: 1, level: '金牌', status: 1, store_id: 0, is_deleted: 0, credit_limit: '1000.00', credit_balance: '50.00' },
    ])
    .seed('wholesale_customer_price', [])
    .seed('wholesale_credit_ledger', [])
    .seed('wholesale_credit_repay', []);
  const seq = { orderNo: jest.fn((_s: number, prefix: string) => `${prefix}20270101009`) };
  const inv = { defaultWarehouseId: jest.fn(async () => 2) };
  // 商品取价那条 SQL 带子查询，直接给成品行
  db.on(/FROM product p WHERE p\.id IN/, async (_sql, params) => {
    const ids = params.slice(2).map((x) => Number(x));
    return ids.map((id) => ({ id, name: `商品${id}`, salePrice: '10.00', costPrice: '6.00', levelPrice: null, custPrice: null }));
  });
  const batch = new BatchService();
  batch.method = async () => 'moving' as any;
  batch.managed = async () => false;
  const svc: any = new WholesaleService(db as any, seq as any, inv as any, {} as any, batch);
  return { db, svc };
}

describe('批发 · 客户归属（单库连锁）', () => {
  test('门店 1 账号给别店客户开批发单被拦，本店客户放行', async () => {
    const { svc } = wholesaleSetup();
    await expect(withUser(store1, () => svc.createOrder({
      customerId: 2, payType: 1, items: [{ productId: 1, qty: 1, price: 10 }],
    }))).rejects.toMatchObject({ code: Code.FORBIDDEN });
    await expect(withUser(store1, () => svc.createOrder({
      customerId: 1, payType: 1, items: [{ productId: 1, qty: 1, price: 10 }],
    }))).resolves.toMatchObject({ id: expect.any(Number) });
  });

  test('门店 1 账号给别店客户登记还款被拦，共享客户（store_id=0）放行', async () => {
    const { svc } = wholesaleSetup();
    await expect(withUser(store1, () => svc.createRepay({ customerId: 2, amount: 10 })))
      .rejects.toMatchObject({ code: Code.FORBIDDEN });
    await expect(withUser(store1, () => svc.createRepay({ customerId: 3, amount: 10 })))
      .resolves.toMatchObject({ repayNo: expect.any(String) });
  });

  test('门店 1 账号设 / 删别店客户的专属价被拦', async () => {
    const { svc, db } = wholesaleSetup();
    await expect(withUser(store1, () => svc.saveCustomerPrice({ customerId: 2, productId: 1, price: 5 })))
      .rejects.toMatchObject({ code: Code.FORBIDDEN });
    await expect(withUser(store1, () => svc.deleteCustomerPrice(2, 1)))
      .rejects.toMatchObject({ code: Code.FORBIDDEN });
    // 一行都没写进去
    expect(db.rows('wholesale_customer_price')).toHaveLength(0);
  });

  test('门店 1 账号看别店客户的专属价列表 / 对账单被拦', async () => {
    const { svc } = wholesaleSetup();
    await expect(withUser(store1, () => svc.customerPrices(2, {})))
      .rejects.toMatchObject({ code: Code.FORBIDDEN });
    await expect(withUser(store1, () => svc.creditLedger({ customerId: 2 })))
      .rejects.toMatchObject({ code: Code.FORBIDDEN });
    // 共享客户的对账单能看
    await expect(withUser(store1, () => svc.creditLedger({ customerId: 3 })))
      .resolves.toMatchObject({ customerId: 3 });
  });

  test('总部账号不受门店限制', async () => {
    const { svc } = wholesaleSetup();
    await expect(withUser(hq, () => svc.creditLedger({ customerId: 2 })))
      .resolves.toMatchObject({ customerId: 2 });
  });
});

/* ============================ 调价单：整组门店 ============================ */

function priceSetup() {
  const db = new FakeDb()
    .seed('price_change', [
      // 9：只落本店；10：总部下发到门店 1+2；11：只落门店 2
      { id: 9, store_id: 1, bill_no: 'TJ001', bill_date: '2027-01-01', price_type: 1, price_flags: 'retail', status: 0, item_count: 1, is_deleted: 0 },
      { id: 10, store_id: 1, bill_no: 'TJ002', bill_date: '2027-01-01', price_type: 1, price_flags: 'retail', status: 0, item_count: 1, is_deleted: 0 },
      { id: 11, store_id: 2, bill_no: 'TJ003', bill_date: '2027-01-01', price_type: 1, price_flags: 'retail', status: 0, item_count: 1, is_deleted: 0 },
    ])
    .seed('price_change_store', [
      { change_id: 9, store_id: 1 },
      { change_id: 10, store_id: 1 }, { change_id: 10, store_id: 2 },
      { change_id: 11, store_id: 2 },
    ]);
  // 单据头联表、适用门店联表都交给处理器
  db.on(/FROM price_change p LEFT JOIN store/, async (_sql, params) => {
    const r = db.rows('price_change').find((x) => Number(x.id) === Number(params[0]) && !Number(x.is_deleted));
    return r ? [{ ...r, store_name: `门店${r.store_id}`, store_code: `S${r.store_id}` }] : [];
  });
  db.on(/FROM price_change_store x/, async (_sql, params) => {
    const ids = params.map((p) => Number(p));
    return db.rows('price_change_store')
      .filter((x) => ids.includes(Number(x.change_id)))
      .map((x) => ({ change_id: x.change_id, store_id: x.store_id, code: `S${x.store_id}`, name: `门店${x.store_id}` }));
  });
  const seq = { orderNo: (_s: number, p: string) => `${p}20270101001` };
  const svc: any = new PriceChangeService(db as any, seq as any);
  return { db, svc };
}

describe('调价单 · 写入口只认整组门店', () => {
  test('门店 1 账号作废本店单正常，作废总部下发的多店单被拦', async () => {
    const { svc, db } = priceSetup();
    // void 内部最后会回 detail()，明细表另有一堆联表，这里不关心返回体，只认状态落库
    await expect(withUser(store1, () => svc.void(9))).resolves.toBeTruthy();
    expect(Number(db.rows('price_change').find((x) => Number(x.id) === 9)!.status)).toBe(2);
    await expect(withUser(store1, () => svc.void(10))).rejects.toMatchObject({ code: Code.FORBIDDEN });
    // 被拦的单子状态没动：还在待审核
    expect(Number(db.rows('price_change').find((x) => Number(x.id) === 10)!.status)).toBe(0);
  });

  test('门店 1 账号改 / 审 / 删别店单据都被拦', async () => {
    const { svc } = priceSetup();
    await expect(withUser(store1, () => svc.remove(11))).rejects.toMatchObject({ code: Code.FORBIDDEN });
    await expect(withUser(store1, () => svc.audit(11))).rejects.toMatchObject({ code: Code.FORBIDDEN });
    await expect(withUser(store1, () => svc.update(11, {
      items: [{ productId: 1, newPrice: 9 }], flags: ['retail'],
    }))).rejects.toMatchObject({ code: Code.FORBIDDEN });
  });

  test('总部账号不受顶部所选门店限制：切到门店 1 也能作废只落门店 2 的单', async () => {
    const { svc, db } = priceSetup();
    await expect(withUser(hq, () => svc.void(10))).resolves.toBeTruthy();
    expect(Number(db.rows('price_change').find((x) => Number(x.id) === 10)!.status)).toBe(2);
    // 1.53.1：调价范围由单据勾的门店决定，顶栏停在门店 1 不能把门店 2 的单挡掉
    await expect(withUser(hqStore1, () => svc.void(11))).resolves.toBeTruthy();
    expect(Number(db.rows('price_change').find((x) => Number(x.id) === 11)!.status)).toBe(2);
  });

  test('总部账号仍受机构数据权限约束：范围只到门店 1 时，门店 2 的单被拦', async () => {
    const { svc, db } = priceSetup();
    // 指定机构范围（dataScope=3）且只授权门店 1 的总部账号
    const hqScoped = makeUser({
      userId: 1005, username: 'hq3', storeId: null as any, isHeadquarters: true, isSuper: false,
      dataScope: 3, scopeStoreIds: [1],
    });
    await expect(withUser(hqScoped, () => svc.void(11))).rejects.toMatchObject({ code: Code.FORBIDDEN });
    expect(Number(db.rows('price_change').find((x) => Number(x.id) === 11)!.status)).toBe(0);
  });
});
