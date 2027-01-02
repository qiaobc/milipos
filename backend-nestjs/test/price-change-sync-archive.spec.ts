/**
 * 调价审核「是否同步档案价」回归（1.53.1）
 *
 * 管什么：共享商品（product.store_id=0）的调价默认只写 store_product_price，
 * 商品档案价不动；设置中心打开 priceChangeSyncArchive 之后，按 priceChangeSyncKinds
 * 勾选的标识把新价同时写进 product 档案列。门店专属商品（store_id>0）永远只改自己那家。
 * 这条用例锁住「哪些标识同步、开关关掉就完全不动档案价」两个口径，避免以后又改成两套价。
 */
import { PriceChangeService } from '../src/modules/price/price-change.service';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';

const hq = makeUser({
  userId: 1001, username: 'hq', storeId: 1, isHeadquarters: true, isSuper: true,
});

/** 造一张待审核单 + 一个共享商品；cfg 是 sys_config 里的全局配置 */
function setup(cfg: Record<string, string>, opts: { productStoreId?: number; flags?: string; itemFlags?: any } = {}) {
  const flags = opts.flags || 'retail';
  const item: any = {
    id: 1, change_id: 20, store_id: 1, product_id: 5, product_name: '馒头', barcode: '0001',
    old_retail: '4.00', new_retail: '4.90', old_price: '4.00', new_price: '4.90', diff_amount: '0.90',
  };
  if ((opts.itemFlags || []).includes('member')) {
    item.old_member = '3.50'; item.new_member = '3.20';
  }
  const db = new FakeDb()
    .seed('price_change', [{
      id: 20, store_id: 1, bill_no: 'TJ020', bill_date: '2027-01-01', price_type: 1,
      price_flags: flags, status: 0, item_count: 1, is_deleted: 0,
    }])
    .seed('price_change_store', [{ change_id: 20, store_id: 1 }])
    .seed('price_change_item', [item])
    .seed('product', [{
      id: 5, name: '馒头', store_id: opts.productStoreId ?? 0,
      sale_price: '4.00', member_price: '3.50', cost_price: '2.00', min_sale_price: '3.00', is_deleted: 0,
    }])
    .seed('store_product_price', [])
    .seed('sys_config', Object.keys(cfg).map((k, i) => ({
      id: i + 1, store_id: 0, config_key: k, config_value: cfg[k],
    })));
  // 单据头 / 适用门店都是联表 SQL，直接给成品行（注意 SQL 里是换行，正则必须放宽空白）
  db.on(/FROM\s+price_change\s+p\s+LEFT\s+JOIN\s+store/i, async (_sql, params) => {
    const r = db.rows('price_change').find((x) => Number(x.id) === Number(params[0]));
    return r ? [{ ...r, store_name: '门店1', store_code: '000' }] : [];
  });
  db.on(/FROM\s+price_change_store\s+x/i, async () => (
    db.rows('price_change_store').map((x) => ({ change_id: x.change_id, store_id: x.store_id, code: '000', name: '门店1' }))
  ));
  // 门店价表的 INSERT ... ON DUPLICATE KEY UPDATE 通用解析不太认，这里单独收下并落表
  db.on(/INSERT INTO store_product_price/i, async (sql, params) => {
    const cols = /\((store_id, product_id[^)]*)\)/i.exec(sql.replace(/\s+/g, ' '))![1].split(',').map((c) => c.trim());
    const row: any = {};
    cols.forEach((c, i) => { row[c] = params[i]; });
    db.tables['store_product_price'] = db.tables['store_product_price'] || [];
    db.tables['store_product_price'].push({ ...row, id: db.tables['store_product_price'].length + 1 });
    return { affectedRows: 1 };
  });
  const seq = { orderNo: () => 'TJ999' };
  const svc: any = new PriceChangeService(db as any, seq as any);
  return { db, svc };
}

/** 判定档案价有没有被写成新价：看库里那一行 + 有没有 UPDATE product 的语句 */
function archiveTouched(db: FakeDb, col: string): boolean {
  return db.sqlLog.some((s) => new RegExp(`^UPDATE product SET [^]*${col}=`, 'i').test(s));
}

describe('调价审核 · 同步档案价开关', () => {
  test('默认（没开开关）：只写门店价，档案价一点不动', async () => {
    const { db, svc } = setup({});
    await withUser(hq, () => svc.audit(20));
    expect(archiveTouched(db, 'sale_price')).toBe(false);
    expect(String(db.rows('product')[0].sale_price)).toBe('4.00');
    // 门店价写进去了，而且写的是这家门店
    expect(db.rows('store_product_price')).toHaveLength(1);
    expect(Number(db.rows('store_product_price')[0].store_id)).toBe(1);
    expect(String(db.rows('store_product_price')[0].sale_price)).toBe('4.90');
  });

  test('开关打开且勾了零售价：门店价照写，档案零售价同步改成新价', async () => {
    const { db, svc } = setup({ priceChangeSyncArchive: 'true', priceChangeSyncKinds: 'retail' });
    await withUser(hq, () => svc.audit(20));
    expect(archiveTouched(db, 'sale_price')).toBe(true);
    expect(String(db.rows('product')[0].sale_price)).toBe('4.90');
    // 没勾的列不许跟着动
    expect(String(db.rows('product')[0].member_price)).toBe('3.50');
  });

  test('开关打开但只勾了会员价：零售价不同步，会员价同步', async () => {
    const { db, svc } = setup(
      { priceChangeSyncArchive: 'true', priceChangeSyncKinds: 'member' },
      { flags: 'retail,member', itemFlags: ['member'] },
    );
    await withUser(hq, () => svc.audit(20));
    expect(archiveTouched(db, 'sale_price')).toBe(false);
    expect(String(db.rows('product')[0].sale_price)).toBe('4.00');
    expect(String(db.rows('product')[0].member_price)).toBe('3.20');
  });

  test('门店专属商品：不管开关开没开，都只改它自己那家（档案价就是它的价）', async () => {
    const { db, svc } = setup({}, { productStoreId: 1 });
    await withUser(hq, () => svc.audit(20));
    expect(archiveTouched(db, 'sale_price')).toBe(true);
    expect(String(db.rows('product')[0].sale_price)).toBe('4.90');
    expect(db.rows('store_product_price')).toHaveLength(0);
  });
});
