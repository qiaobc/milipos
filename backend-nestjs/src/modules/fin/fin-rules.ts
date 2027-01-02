/**
 * 账务流水的纯规则层（不碰数据库，全部可单测）。
 *
 * 这里定义的是「业务动作 → 一条账」的口径，相当于 ERPLite 的 ErpAccounts：
 *   销售收款 → 按支付通道进对应账户（现金/银行/微信/储值余额/积分…）
 *   退款     → 原路出账
 *   会员充值 → 收银台收到的钱进账户，赠送部分单独一条，不混进收款额
 *   余额/积分/券消费 → 不走钱，走「内部账户」，跟现金分开看
 *
 * 金额一律用「分」比较，避免 0.1+0.2 这种浮点误差把对账搞成"永远差一分"。
 */

/** 资金方向：1 流入 / 2 流出 */
export const FIN_DIRECTION = { IN: 1, OUT: 2 } as const;
export type FinDirection = (typeof FIN_DIRECTION)[keyof typeof FIN_DIRECTION];

/** 来源单据类型（入库到 fin_ledger.biz_type） */
export const FIN_BIZ = {
  SALE_PAY: 'SALE_PAY',               // 销售收款
  SALE_REFUND: 'SALE_REFUND',         // 销售退款
  MEMBER_RECHARGE: 'MEMBER_RECHARGE', // 会员充值（实收）
  RECHARGE_GIFT: 'RECHARGE_GIFT',     // 会员充值赠送（不计收款额，单独看）
  STORE_DEPOSIT: 'STORE_DEPOSIT',     // 门店存款（现金账户 → 银行账户，两条账）
  STORE_INCOME: 'STORE_INCOME',       // 门店营业外收入（废品、赔偿…）
  STORE_EXPENSE: 'STORE_EXPENSE',     // 门店营业外支出（水电、房租、办公…）
  REVERSAL: 'REVERSAL',               // 红字冲销
} as const;

export const FIN_BIZ_TITLE: Record<string, string> = {
  SALE_PAY: '销售收款',
  SALE_REFUND: '销售退款',
  MEMBER_RECHARGE: '会员充值',
  RECHARGE_GIFT: '充值赠送',
  STORE_DEPOSIT: '门店存款',
  STORE_INCOME: '门店收入',
  STORE_EXPENSE: '门店支出',
  REVERSAL: '红字冲销',
};

/**
 * 账套账户（fin_ledger.account）。
 * 只做"钱在哪"，不做借贷记账：借贷科目留给后续财务模块，这里先把资金流对齐。
 */
export const FIN_ACCOUNT_TITLE: Record<string, string> = {
  CASH: '现金',
  BANK: '银行/刷卡',
  WECHAT: '微信',
  ALIPAY: '支付宝',
  JUCAI: '巨彩付',
  CONGMINGPAY: '聪明付',
  TAIMI: '太米积分',
  JINGYOUMI: '鲸有米',
  MEMBER_BALANCE: '会员储值余额',
  MEMBER_POINTS: '会员积分',
  COUPON: '优惠券抵扣',
  GIFT_CARD: '礼品卡',
  FX: '外币收款',
  OTHER: '其他通道',
};

/** 支付通道（sales_payment.channel / member_recharge.channel）→ 账套账户 */
const CHANNEL_ACCOUNT: Record<string, string> = {
  cash: 'CASH',
  card: 'BANK',
  bank: 'BANK',
  bankcard: 'BANK',
  wechat: 'WECHAT',
  wxpay: 'WECHAT',
  alipay: 'ALIPAY',
  jucai: 'JUCAI',
  congmingpay: 'CONGMINGPAY',
  taimi: 'TAIMI',
  jingyoumi: 'JINGYOUMI',
  balance: 'MEMBER_BALANCE',
  member_balance: 'MEMBER_BALANCE',
  points: 'MEMBER_POINTS',
  coupon: 'COUPON',
  giftcard: 'GIFT_CARD',
  gift_card: 'GIFT_CARD',
  usd: 'FX',
  other: 'OTHER',
};

/** 通道归一：空值算现金（老数据 channel 可能为空，但收银台默认现金） */
export function accountOfChannel(channel: string | null | undefined): string {
  const key = String(channel || 'cash').trim().toLowerCase();
  return CHANNEL_ACCOUNT[key] || 'OTHER';
}

export function accountTitle(account: string | null | undefined): string {
  return FIN_ACCOUNT_TITLE[String(account || '')] || String(account || '');
}

/** 金额转分（字符串/数字都吃，负数保留符号） */
export function toCents(v: any): number {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

/** 分转元字符串（两位小数，账面上永远这么显示） */
export function fromCents(cents: number): string {
  const n = Number(cents || 0);
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(Math.round(n));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** 本地时区取日期串（不能用 toISOString，那是 UTC，凌晨的单会跑到前一天） */
export function dayOf(d: Date | string | null | undefined): string {
  const dt = d instanceof Date ? d : new Date(d || Date.now());
  const t = Number.isNaN(dt.getTime()) ? new Date() : dt;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
}

/** 期间 = 年-月（月结、报表都按它归档） */
export function periodOf(d: Date | string | null | undefined): string {
  return dayOf(d).slice(0, 7);
}

/** 一条待记的账 */
export interface LedgerEntry {
  storeId: number;
  bizType: string;
  bizNo: string;
  bizId: number;
  lineNo: number;
  account: string;
  direction: FinDirection;
  amount: string;       // 两位小数
  memberId?: number | null;
  channel?: string;
  period: string;
  occurredAt: Date;
  remark?: string;
}

/** 销售支付行（sales_payment + 所属订单）→ 账务流水 */
export function entriesOfPayment(p: {
  id: number; payNo: string; orderNo: string; storeId: number; memberId?: number | null;
  channel: string; amount: any; paidAt?: any; status?: any;
}): LedgerEntry[] {
  const cents = toCents(p.amount);
  if (!cents) return [];
  const at = p.paidAt ? new Date(p.paidAt) : new Date();
  return [{
    storeId: Number(p.storeId || 0),
    bizType: FIN_BIZ.SALE_PAY,
    bizNo: String(p.payNo),
    bizId: Number(p.id || 0),
    lineNo: 1,
    account: accountOfChannel(p.channel),
    direction: FIN_DIRECTION.IN,
    amount: fromCents(cents),
    memberId: p.memberId == null ? null : Number(p.memberId),
    channel: String(p.channel || ''),
    period: periodOf(at),
    occurredAt: at,
    remark: `销售单 ${p.orderNo || ''}`.slice(0, 200),
  }];
}

/** 退款行（sales_refund）→ 账务流水（原路出账） */
export function entriesOfRefund(r: {
  id: number; refundNo: string; orderNo?: string; storeId: number; memberId?: number | null;
  channel: string; amount: any; refundedAt?: any;
}): LedgerEntry[] {
  const cents = toCents(r.amount);
  if (!cents) return [];
  const at = r.refundedAt ? new Date(r.refundedAt) : new Date();
  return [{
    storeId: Number(r.storeId || 0),
    bizType: FIN_BIZ.SALE_REFUND,
    bizNo: String(r.refundNo),
    bizId: Number(r.id || 0),
    lineNo: 1,
    account: accountOfChannel(r.channel),
    direction: FIN_DIRECTION.OUT,
    amount: fromCents(cents),
    memberId: r.memberId == null ? null : Number(r.memberId),
    channel: String(r.channel || ''),
    period: periodOf(at),
    occurredAt: at,
    remark: `退款给 ${r.orderNo || '原单'}`.slice(0, 200),
  }];
}

/**
 * 会员充值行 → 两条账：
 *   ① 实收金额：现金/微信…账户进账（这才是"今天收了多少钱"）
 *   ② 赠送金额：单独记 RECHARGE_GIFT，账户记 MEMBER_BALANCE 的流出方向，
 *      免得把赠送算进营业额（以前这块只能靠人去翻充值单）
 */
export function entriesOfRecharge(m: {
  id: number; rechargeNo: string; storeId: number; memberId: number;
  amount: any; giftAmount?: any; channel: string; createdAt?: any;
}): LedgerEntry[] {
  const at = m.createdAt ? new Date(m.createdAt) : new Date();
  const out: LedgerEntry[] = [];
  const paid = toCents(m.amount);
  if (paid) {
    out.push({
      storeId: Number(m.storeId || 0),
      bizType: FIN_BIZ.MEMBER_RECHARGE,
      bizNo: String(m.rechargeNo),
      bizId: Number(m.id || 0),
      lineNo: 1,
      account: accountOfChannel(m.channel),
      direction: FIN_DIRECTION.IN,
      amount: fromCents(paid),
      memberId: Number(m.memberId || 0),
      channel: String(m.channel || ''),
      period: periodOf(at),
      occurredAt: at,
      remark: '会员充值实收',
    });
  }
  const gift = toCents(m.giftAmount);
  if (gift) {
    out.push({
      storeId: Number(m.storeId || 0),
      bizType: FIN_BIZ.RECHARGE_GIFT,
      bizNo: String(m.rechargeNo),
      bizId: Number(m.id || 0),
      lineNo: 2,
      account: 'MEMBER_BALANCE',
      direction: FIN_DIRECTION.OUT,
      amount: fromCents(gift),
      memberId: Number(m.memberId || 0),
      channel: String(m.channel || ''),
      period: periodOf(at),
      occurredAt: at,
      remark: '充值赠送（不计营业额）',
    });
  }
  return out;
}

/** 红字冲销：把原流水按相同金额、相反方向再记一条（不是删除） */
export function reverseOf(src: {
  storeId: number; bizType: string; bizNo: string; bizId: number; lineNo: number;
  account: string; direction: number; amount: any; memberId?: number | null;
  channel?: string; period: string; occurredAt: any;
}, reason = '冲销'): LedgerEntry {
  const at = src.occurredAt ? new Date(src.occurredAt) : new Date();
  return {
    storeId: Number(src.storeId || 0),
    bizType: FIN_BIZ.REVERSAL,
    bizNo: `${src.bizNo}-R${src.lineNo}`.slice(0, 64),
    bizId: Number(src.bizId || 0),
    lineNo: Number(src.lineNo || 1),
    account: src.account,
    direction: Number(src.direction) === FIN_DIRECTION.IN ? FIN_DIRECTION.OUT : FIN_DIRECTION.IN,
    amount: fromCents(toCents(src.amount)),
    memberId: src.memberId == null ? null : Number(src.memberId),
    channel: src.channel || '',
    period: periodOf(at),
    occurredAt: at,
    remark: `${reason} ${src.bizType} ${src.bizNo}`.slice(0, 200),
  };
}

/** 把明细聚合成「账户 + 方向 + 金额分」 */
export function aggregate(rows: Array<{ account: string; direction: any; amount: any }>): Map<string, number> {
  const map = new Map<string, number>();
  for (const r of rows) {
    const key = `${r.account}|${Number(r.direction)}`;
    map.set(key, (map.get(key) || 0) + toCents(r.amount));
  }
  return map;
}

/**
 * 对账：源表汇总 vs 台账汇总，逐个「账户 + 方向」比对。
 * 返回每个 key 的两边金额与差额（分），差额不为 0 的就是要查的地方。
 */
export function reconcile(source: Array<{ account: string; direction: any; amount: any }>,
  ledger: Array<{ account: string; direction: any; amount: any }>) {
  const a = aggregate(source);
  const b = aggregate(ledger);
  const keys = Array.from(new Set([...a.keys(), ...b.keys()])).sort();
  return keys.map((key) => {
    const [account, dir] = key.split('|');
    const src = a.get(key) || 0;
    const led = b.get(key) || 0;
    return {
      account,
      accountTitle: accountTitle(account),
      direction: Number(dir),
      directionTitle: Number(dir) === FIN_DIRECTION.IN ? '流入' : '流出',
      sourceAmount: fromCents(src),
      ledgerAmount: fromCents(led),
      diffCents: src - led,
      diffAmount: fromCents(src - led),
      ok: src === led,
    };
  });
}

/** 对账结论：有差额的条数 / 总差额（用于期间能不能结账） */
export function reconcileSummary(rows: Array<{ diffCents: number }>) {
  const bad = rows.filter((r) => r.diffCents !== 0);
  return {
    rowCount: rows.length,
    diffCount: bad.length,
    diffTotal: fromCents(bad.reduce((s, r) => s + Math.abs(r.diffCents), 0)),
    balanced: bad.length === 0,
  };
}
