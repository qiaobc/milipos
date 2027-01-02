/**
 * 礼品卡（gift-card.service）资金口径测试。
 *
 * 为什么补：礼品卡复用了会员表（一张卡 = 一条 category=GIFT 的 member），
 * 余额就是顾客预付的钱。三件事一旦错就是真金白银：发卡必须是空卡、售卡必须走充值入账、
 * 有钱的卡不能被作废掉。此前完全没测试。
 */
import { GiftCardService } from '../src/modules/gift-card/gift-card.service';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';

const clerk = makeUser({ storeId: 1, realName: '王芳' });

function setup() {
  const db = new FakeDb();
  db.seed('member_category', [{ id: 7, code: 'GIFT', name: '礼品卡', is_deleted: 0 }]);
  db.seed('member', []);
  // 卡片查询带 LEFT JOIN member_category，FakeDb 解析不了，直接返回成品行
  db.on(/FROM member m[\s\S]*LEFT JOIN member_category/, async (_sql: string, params: any[]) => {
    const row = db.rows('member').find((r) => Number(r.id) === Number(params[0]) && !Number(r.is_deleted));
    if (!row) return [];
    return [{ ...row, cat_code: row.cat_code ?? 'GIFT' }];
  });
  const member = { recharge: jest.fn(async (_id: number, amount: number, remark: string, opt: any) => ({
    orderNo: 'CZ20261227001', amount, remark, opt,
  })) };
  const opLog = { write: jest.fn(async () => undefined) };
  const svc: any = new GiftCardService(db as any, member as any, opLog as any);
  return { db, svc, member, opLog };
}

describe('GiftCardService · 发卡', () => {
  test('只建空卡：待售状态、余额 0、卡号 12 位纯数字以 88 开头', async () => {
    const { db, svc, opLog } = setup();
    const r: any = await withUser(clerk, () => svc.issue({ count: 3 }));
    expect(r.count).toBe(3);
    expect(r.cardNos).toHaveLength(3);

    const rows = db.rows('member');
    expect(rows).toHaveLength(3);
    for (const m of rows) {
      expect(Number(m.status)).toBe(2);            // 2=待售
      expect(Number(m.balance)).toBe(0);
      expect(Number(m.gift_balance)).toBe(0);
      expect(String(m.card_no)).toMatch(/^88\d{10}$/);
      expect(Number(m.member_category_id)).toBe(7);
    }
    // 卡号不能重复
    expect(new Set(rows.map((m) => m.card_no)).size).toBe(3);
    expect(opLog.write).toHaveBeenCalledTimes(1);
  });

  test('count 传 0 或负数按 1 张处理，不会出现「发 0 张还提示成功」', async () => {
    const { db, svc } = setup();
    const r: any = await withUser(clerk, () => svc.issue({ count: 0 }));
    expect(r.count).toBe(1);
    expect(db.rows('member')).toHaveLength(1);
  });

  test('礼品卡类别缺失时明确报错，不静默建成无类别会员', async () => {
    const { db, svc } = setup();
    db.seed('member_category', []);
    await expect(withUser(clerk, () => svc.issue({ count: 1 })))
      .rejects.toThrow(/礼品卡类别缺失/);
  });
});

describe('GiftCardService · 售卡', () => {
  test('非礼品卡不让走售卡，提示去会员资料充值', async () => {
    const { db, svc } = setup();
    db.seed('member', [{ id: 5, cat_code: 'VIP', status: 1, balance: '0.00', is_deleted: 0 }]);
    await expect(withUser(clerk, () => svc.sale(5, { amount: 100 })))
      .rejects.toThrow(/这不是礼品卡/);
  });

  test('挂失的卡不能卖', async () => {
    const { db, svc } = setup();
    db.seed('member', [{ id: 6, status: 3, balance: '0.00', is_deleted: 0 }]);
    await expect(withUser(clerk, () => svc.sale(6, { amount: 100 })))
      .rejects.toThrow(/已挂失/);
  });

  test('售卡金额必须大于 0', async () => {
    const { db, svc, member } = setup();
    db.seed('member', [{ id: 7, status: 2, balance: '0.00', is_deleted: 0 }]);
    await expect(withUser(clerk, () => svc.sale(7, { amount: 0 })))
      .rejects.toThrow(/必须大于 0/);
    expect(member.recharge).not.toHaveBeenCalled();
  });

  test('售卡成功：钱走会员充值（带赠送额/赠送积分/通道），卡置为可用', async () => {
    const { db, svc, member, opLog } = setup();
    db.seed('member', [{ id: 8, card_no: '881234567890', status: 2, balance: '0.00', is_deleted: 0 }]);
    await withUser(clerk, () => svc.sale(8, {
      amount: 200, channel: '现金', giftAmount: 20, giftPoints: 10, remark: '开卡',
    }));

    expect(member.recharge).toHaveBeenCalledTimes(1);
    const [id, amount, , opt] = member.recharge.mock.calls[0] as any[];
    expect(Number(id)).toBe(8);
    expect(Number(amount)).toBe(200);
    expect(opt.channel).toBe('现金');
    expect(Number(opt.giftAmount)).toBe(20);
    expect(Number(opt.giftPoints)).toBe(10);

    expect(Number(db.rows('member')[0].status)).toBe(1);   // 1=可用
    expect(opLog.write).toHaveBeenCalledTimes(1);
  });
});

describe('GiftCardService · 作废', () => {
  test('还有余额的卡不能作废，提示里要带出余额', async () => {
    const { db, svc } = setup();
    db.seed('member', [{ id: 9, card_no: '889999999999', status: 1, balance: '50.00', is_deleted: 0 }]);
    const err = await withUser(clerk, () => svc.voidCard(9, '顾客退卡'))
      .then(() => null, (e: Error) => e.message);
    expect(err).toContain('50.00');
    expect(err).toContain('不能直接作废');
    expect(Number(db.rows('member')[0].is_deleted)).toBe(0);
  });

  test('余额为 0 才能作废，作废后置删除并留痕', async () => {
    const { db, svc, opLog } = setup();
    db.seed('member', [{ id: 10, card_no: '888888888888', status: 1, balance: '0.00', is_deleted: 0 }]);
    await withUser(clerk, () => svc.voidCard(10, '制卡作废'));
    const row = db.rows('member')[0];
    expect(Number(row.is_deleted)).toBe(1);
    expect(String(row.remark)).toContain('制卡作废');
    expect(opLog.write).toHaveBeenCalledTimes(1);
  });
});
