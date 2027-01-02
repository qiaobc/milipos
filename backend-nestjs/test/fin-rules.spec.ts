import {
  FIN_BIZ,
  FIN_DIRECTION,
  accountOfChannel,
  accountTitle,
  fromCents,
  toCents,
  dayOf,
  periodOf,
  entriesOfPayment,
  entriesOfRefund,
  entriesOfRecharge,
  reverseOf,
  reconcile,
  reconcileSummary,
} from '../src/modules/fin/fin-rules';

/**
 * 账务规则口径测试。
 * 这些用例锁的是「钱记到哪个账户、记多少、算不算营业额」，
 * 以后改口径必须先改这里，避免账越记越歪。
 */
describe('账务账户映射 accountOfChannel', () => {
  test('常用通道映射到固定账户', () => {
    expect(accountOfChannel('cash')).toBe('CASH');
    expect(accountOfChannel('cash')).toBe('CASH');
    expect(accountOfChannel('CASH')).toBe('CASH');
    expect(accountOfChannel('card')).toBe('BANK');
    expect(accountOfChannel('wechat')).toBe('WECHAT');
    expect(accountOfChannel('alipay')).toBe('ALIPAY');
    expect(accountOfChannel('jucai')).toBe('JUCAI');
    expect(accountOfChannel('taimi')).toBe('TAIMI');
    expect(accountOfChannel('jingyoumi')).toBe('JINGYOUMI');
    expect(accountOfChannel('balance')).toBe('MEMBER_BALANCE');
    expect(accountOfChannel('points')).toBe('MEMBER_POINTS');
    expect(accountOfChannel('coupon')).toBe('COUPON');
    expect(accountOfChannel('usd')).toBe('FX');
  });

  test('空通道按现金兜底（老数据 channel 为空但确实是现金）', () => {
    expect(accountOfChannel('')).toBe('CASH');
    expect(accountOfChannel(null)).toBe('CASH');
    expect(accountOfChannel(undefined)).toBe('CASH');
  });

  test('没登记过的通道不能静默变成现金，归到其他', () => {
    expect(accountOfChannel('some-new-pay')).toBe('OTHER');
  });

  test('账户中文名', () => {
    expect(accountTitle('MEMBER_BALANCE')).toBe('会员储值余额');
    expect(accountTitle('UNKNOWN_X')).toBe('UNKNOWN_X');
  });
});

describe('金额与时间口径', () => {
  test('金额按分比较，避免浮点误差', () => {
    expect(toCents('0.1')).toBe(10);
    expect(toCents(0.2)).toBe(20);
    expect(toCents('12.345')).toBe(1235); // 四舍五入到分
    expect(toCents(null)).toBe(0);
    expect(toCents('abc')).toBe(0);
    expect(toCents('-3.5')).toBe(-350);
  });

  test('分转元字符串固定两位', () => {
    expect(fromCents(1235)).toBe('12.35');
    expect(fromCents(5)).toBe('0.05');
    expect(fromCents(0)).toBe('0.00');
    expect(fromCents(-350)).toBe('-3.50');
  });

  test('期间按本地时区算，不能用 UTC（凌晨的单会跑到前一天）', () => {
    const d = new Date(2026, 11, 1, 0, 30, 0); // 本地 12-01 00:30
    expect(dayOf(d)).toBe('2026-12-01');
    expect(periodOf(d)).toBe('2026-12');
  });
});

describe('业务动作 → 记账分录', () => {
  test('销售收款：金额为 0 不记账（赠品不收钱）', () => {
    expect(entriesOfPayment({ id: 1, payNo: 'P1', orderNo: 'O1', storeId: 1, channel: 'cash', amount: 0 })).toHaveLength(0);
  });

  test('销售收款：按通道进账户，方向为流入', () => {
    const [e] = entriesOfPayment({
      id: 9, payNo: 'P20261226001', orderNo: 'O20261226001', storeId: 3, memberId: 7,
      channel: 'wechat', amount: '25.50', paidAt: '2026-12-26 10:00:00',
    });
    expect(e.bizType).toBe(FIN_BIZ.SALE_PAY);
    expect(e.account).toBe('WECHAT');
    expect(e.direction).toBe(FIN_DIRECTION.IN);
    expect(e.amount).toBe('25.50');
    expect(e.period).toBe('2026-12');
    expect(e.memberId).toBe(7);
    expect(e.lineNo).toBe(1);
  });

  test('退款：原路流出，金额保留两位', () => {
    const [e] = entriesOfRefund({
      id: 3, refundNo: 'R1', orderNo: 'O1', storeId: 3, channel: 'cash',
      amount: '11.96', refundedAt: '2026-12-26 11:00:00',
    });
    expect(e.bizType).toBe(FIN_BIZ.SALE_REFUND);
    expect(e.direction).toBe(FIN_DIRECTION.OUT);
    expect(e.amount).toBe('11.96');
  });

  test('会员充值拆两条：实收进账户、赠送单独记且不计营业额', () => {
    const list = entriesOfRecharge({
      id: 5, rechargeNo: 'C1', storeId: 3, memberId: 12,
      amount: '100.00', giftAmount: '20.00', channel: 'cash', createdAt: '2026-12-26 09:00:00',
    });
    expect(list).toHaveLength(2);
    const paid = list.find((x) => x.bizType === FIN_BIZ.MEMBER_RECHARGE)!;
    const gift = list.find((x) => x.bizType === FIN_BIZ.RECHARGE_GIFT)!;
    expect(paid.account).toBe('CASH');
    expect(paid.amount).toBe('100.00');
    expect(paid.direction).toBe(FIN_DIRECTION.IN);
    expect(gift.account).toBe('MEMBER_BALANCE');
    expect(gift.amount).toBe('20.00');
    expect(gift.lineNo).toBe(2); // 同一单号下的第二条分录，唯一键不冲突
  });

  test('充值没有赠送时只记一条', () => {
    const list = entriesOfRecharge({
      id: 6, rechargeNo: 'C2', storeId: 3, memberId: 12, amount: '50', giftAmount: 0, channel: 'wechat',
    });
    expect(list).toHaveLength(1);
  });

  test('冲销：方向相反、金额相同、来源改成 REVERSAL，不删原账', () => {
    const rev = reverseOf({
      storeId: 3, bizType: FIN_BIZ.SALE_PAY, bizNo: 'P1', bizId: 9, lineNo: 1,
      account: 'CASH', direction: FIN_DIRECTION.IN, amount: '25.50',
      period: '2026-12', occurredAt: '2026-12-26 10:00:00',
    }, '单号重复');
    expect(rev.bizType).toBe(FIN_BIZ.REVERSAL);
    expect(rev.bizNo).toBe('P1-R1');
    expect(rev.direction).toBe(FIN_DIRECTION.OUT);
    expect(rev.amount).toBe('25.50');
    expect(rev.remark).toContain('单号重复');
  });
});

describe('对账 reconcile', () => {
  test('两边一致时全部 ok', () => {
    const rows = reconcile(
      [{ account: 'CASH', direction: 1, amount: '100.00' }],
      [{ account: 'CASH', direction: 1, amount: '100.00' }],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].ok).toBe(true);
    expect(rows[0].diffAmount).toBe('0.00');
    expect(reconcileSummary(rows).balanced).toBe(true);
  });

  test('源表多 0.01 也能被发现（分位比较）', () => {
    const rows = reconcile(
      [{ account: 'CASH', direction: 1, amount: '100.00' }],
      [{ account: 'CASH', direction: 1, amount: '99.99' }],
    );
    expect(rows[0].ok).toBe(false);
    expect(rows[0].diffAmount).toBe('0.01');
    const s = reconcileSummary(rows);
    expect(s.balanced).toBe(false);
    expect(s.diffCount).toBe(1);
    expect(s.diffTotal).toBe('0.01');
  });

  test('只有一边有数据时要列出来（漏记/多记）', () => {
    const rows = reconcile(
      [{ account: 'WECHAT', direction: 1, amount: '10.00' }],
      [{ account: 'ALIPAY', direction: 1, amount: '10.00' }],
    );
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => !r.ok)).toBe(true);
  });

  test('流入流出分开比，不互相抵消', () => {
    const rows = reconcile(
      [{ account: 'CASH', direction: 1, amount: '100' }, { account: 'CASH', direction: 2, amount: '30' }],
      [{ account: 'CASH', direction: 1, amount: '70' }, { account: 'CASH', direction: 2, amount: '0' }],
    );
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => !r.ok)).toBe(true);
  });
});
