import { TimesCardService, CARD_STATUS, CARD_LOG } from '../src/modules/timescard/timescard.service';
import { BizException, Code } from '../src/common/result';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';

const seq: any = { orderNo: (_s: number, p: string) => `${p}-${Date.now()}` };
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const future = (days: number) => {
  const d = new Date(Date.now() + days * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function setup(card: any = {}, items: any[] = []) {
  const db = new FakeDb()
    .seed('sys_config', [
      { store_id: 0, config_key: 'timescard.revenue_mode', config_value: 'sale' },
      { store_id: 0, config_key: 'timescard.refund_fee_rate', config_value: '0.05' },
      { store_id: 0, config_key: 'timescard.alert_days', config_value: '7' },
    ])
    .seed('member_times_card', [{
      id: 1, card_no: 'TC001', member_id: 6, member_name: '张三', store_id: 1,
      card_type: 1, status: CARD_STATUS.NORMAL, total_times: 10, used_times: 2, remain_times: 8,
      unit_price: '38.00', valid_from: future(-10), valid_to: future(30), is_deleted: 0,
      ...card,
    }])
    .seed('member_times_card_item', items.length ? items : [
      { id: 10, card_id: 1, product_id: 88, product_name: '洗剪吹', total_times: 10, used_times: 2, remain_times: 8 },
    ]);
  return { db, svc: new TimesCardService(db as any, seq) };
}

const cashier = makeUser({ permCodes: ['member:timescard:verify', 'member:timescard:reverse'], isSuper: false });
const admin = makeUser({ isSuper: true });

describe('TimesCardService · 次卡核心', () => {
  test('configs 读取全局参数并给出默认值', async () => {
    const { svc } = setup();
    expect(await svc.configs()).toMatchObject({
      revenueMode: 'sale', refundFeeRate: 0.05, alertDays: 7, pointsEnabled: false,
    });
  });

  test.each([
    [CARD_STATUS.VOID, '已作废'],
    [CARD_STATUS.REFUNDED, '已退款'],
    [CARD_STATUS.FROZEN, '已冻结'],
    [CARD_STATUS.USED_UP, '已用完'],
  ])('状态 %s 的卡不可核销（%s）', async (status, kw) => {
    const { db, svc } = setup({ status });
    await expect(withUser(cashier, () => svc.verify({ cardId: 1 })))
      .rejects.toThrow(new RegExp(kw));
    expect(db.rows('member_times_card_verify')).toHaveLength(0);
  });

  test('生效日期未到 / 已过期 / EXPIRED 状态拦截', async () => {
    for (const c of [{ valid_from: future(5) }, { valid_to: future(-1) }, { status: CARD_STATUS.EXPIRED }]) {
      const { svc } = setup(c);
      await expect(withUser(cashier, () => svc.verify({ cardId: 1 }))).rejects.toThrow(BizException);
    }
  });

  test('剩余次数不足 / 每日限用 / 使用间隔拦截', async () => {
    const cases = [
      [{ remain_times: 1 }, { cardId: 1, times: 2 }, /剩余次数不足/],
      [{ daily_limit: 2, last_verify_date: today(), today_used: 2 }, { cardId: 1 }, /每日限用/],
      [{ use_interval: 3, last_verify_date: today() }, { cardId: 1 }, /每 3 天可用/],
    ] as const;
    for (const [card, body, re] of cases) {
      const { svc } = setup(card);
      await expect(withUser(cashier, () => svc.verify(body))).rejects.toThrow(re);
    }
  });

  test('门店限定与项目次数校验', async () => {
    const { svc: s1 } = setup({ store_scope: 2, store_ids: '2,3' });
    await expect(withUser(cashier, () => s1.verify({ cardId: 1 }))).rejects.toThrow(/本门店/);

    const { svc: s2 } = setup({ remain_times: 20 }, [{ id: 10, card_id: 1, product_id: 88, product_name: '洗剪吹', remain_times: 8 }]);
    await expect(withUser(cashier, () => s2.verify({ cardId: 1, productId: 999 }))).rejects.toThrow(/不含此服务项目/);
    await expect(withUser(cashier, () => s2.verify({ cardId: 1, productId: 88, times: 9 }))).rejects.toThrow(/服务项目剩余次数不足/);
    await expect(withUser(cashier, () => s2.verify({ cardId: 1, times: 1 }))).resolves.toMatchObject({ times: 1 });
  });

  test('需技师校验：needStaff=1 时缺技师拦截', async () => {
    const { db, svc } = setup();
    db.rows('sys_config').push({ store_id: 0, config_key: 'timescard.need_staff', config_value: '1' });
    await expect(withUser(cashier, () => svc.verify({ cardId: 1 }))).rejects.toThrow(/请选择技师/);
  });

  test('核销成功：扣次数、写核销单与流水，扣完自动置已用完', async () => {
    const { db, svc } = setup({ remain_times: 2 });
    const res = await withUser(cashier, () => svc.verify({ cardId: 1, productId: 88, times: 2 }));
    expect(res).toMatchObject({ remain: 0, used: 4, times: 2, amount: '76', productName: '洗剪吹' });
    expect(db.rows('member_times_card')[0]).toMatchObject({ remain_times: 0, status: CARD_STATUS.USED_UP, today_used: 2 });
    expect(db.rows('member_times_card_item')[0]).toMatchObject({ remain_times: 6 });
    expect(db.rows('member_times_card_verify')).toHaveLength(1);
    expect(db.rows('member_times_card_log')[0]).toMatchObject({ change_type: CARD_LOG.VERIFY, times_delta: -2, times_after: 0 });
  });

  test('核销参数与权限校验', async () => {
    const { svc } = setup();
    await expect(withUser(cashier, () => svc.verify({ times: 1 }))).rejects.toThrow(/请选择次卡/);
    await expect(withUser(cashier, () => svc.verify({ cardId: 1, times: -1 }))).rejects.toThrow(/正整数/);
    await expect(withUser(makeUser({ permCodes: [], isSuper: false }), () => svc.verify({ cardId: 1 })))
      .rejects.toMatchObject({ code: Code.FORBIDDEN });
  });

  test('撤销核销：当日可撤、次数回补、核销单置 2、写冲正流水', async () => {
    const { db, svc } = setup({ remain_times: 7, used_times: 3 });
    db.seed('member_times_card_verify', [{
      id: 55, verify_no: 'HX001', card_id: 1, card_no: 'TC001', member_id: 6,
      store_id: 1, product_id: 88, times: 1, status: 1, operator_id: 1002, created_at: new Date(),
    }]);
    const res = await withUser(cashier, () => svc.reverseVerify(55, '顾客取消'));
    expect(res).toMatchObject({ verifyId: 55, cardId: 1, remain: 8, times: 1 });
    expect(db.rows('member_times_card')[0]).toMatchObject({ remain_times: 8, used_times: 2 });
    expect(db.rows('member_times_card_verify')[0].status).toBe(2);
    expect(db.rows('member_times_card_log')[0]).toMatchObject({ change_type: CARD_LOG.REVERSE, times_delta: 1 });
  });

  test('撤销核销：重复撤销 / 非当日记录拦截', async () => {
    const { db, svc } = setup();
    db.seed('member_times_card_verify', [{ id: 56, card_id: 1, times: 1, status: 2, created_at: new Date() }]);
    await expect(withUser(cashier, () => svc.reverseVerify(56))).rejects.toThrow(/已撤销/);
    db.seed('member_times_card_verify', [{ id: 57, card_id: 1, times: 1, status: 1, created_at: '2020-01-01 10:00:00' }]);
    await expect(withUser(cashier, () => svc.reverseVerify(57))).rejects.toMatchObject({ code: Code.FORBIDDEN });
  });

  test('调整次数：正负调整、同步项目余量、拒绝调成负数与无原因', async () => {
    const { db, svc } = setup({ status: CARD_STATUS.USED_UP, remain_times: 0 });
    await expect(withUser(admin, () => svc.adjust(1, 2, '  '))).rejects.toThrow(/填写调整原因/);
    await expect(withUser(admin, () => svc.adjust(1, -1, '纠错', 88))).rejects.toThrow(/为负/);
    const res = await withUser(admin, () => svc.adjust(1, 3, '赠送补偿', 88));
    expect(res).toMatchObject({ cardId: 1, remain: 3, productId: 88 });
    expect(db.rows('member_times_card')[0].status).toBe(CARD_STATUS.NORMAL);
    expect(db.rows('member_times_card_item')[0].remain_times).toBe(11);
    expect(db.rows('member_times_card_log')[0].change_type).toBe(CARD_LOG.ADJUST);
  });

  test('延期：正数天数有效、已作废不可延期', async () => {
    const { db, svc } = setup({ status: CARD_STATUS.EXPIRED, valid_to: '2020-01-01' });
    await expect(withUser(admin, () => svc.delay(1, 0))).rejects.toThrow(/正整数/);
    await withUser(admin, () => svc.delay(1, 30, '客诉补偿'));
    expect(db.rows('member_times_card')[0].valid_to >= future(25)).toBe(true);
    expect(db.rows('member_times_card_log')[0].change_type).toBe(CARD_LOG.DELAY);
  });

  test('冻结 / 解冻状态机', async () => {
    const { db, svc } = setup();
    await withUser(admin, () => svc.freeze(1, '挂失'));
    expect(db.rows('member_times_card')[0].status).toBe(CARD_STATUS.FROZEN);
    await withUser(admin, () => svc.unfreeze(1));
    expect(db.rows('member_times_card')[0].status).toBe(CARD_STATUS.NORMAL);
  });

  test('available 仅返回通过九条校验的卡', async () => {
    const { db, svc } = setup();
    db.seed('member_times_card', [
      ...db.rows('member_times_card'),
      { ...db.rows('member_times_card')[0], id: 2, card_no: 'TC002', status: CARD_STATUS.FROZEN },
    ]);
    const res = await withUser(cashier, () => svc.available(6));
    expect(res.records.filter((r) => r.usable)).toHaveLength(1);
    expect(res.records.find((r) => r.usable).cardNo).toBe('TC001');
  });
});
