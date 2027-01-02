/**
 * 收付款通道名归一（1.33.0）。
 *
 * 问题：payment.service.confirmPay 直接拿入参 channel 去比 `channel === 'balance'`、
 * 去 `channels.get(channel)` 查通道字典，而只有 pos-compat 里做过一次 mapChannel。
 * 于是客户端传大写 `BALANCE` 就变成「储值通道没扣余额」，传大写 `CASH` 退款时通道字典
 * 取不到直接抛错——正好掉进退款静默卡单那个坑。
 *
 * 做法：所有外部进来的通道名，入口处统一过这一层，落库一律用小写规范码；
 * 只做「名称归一」，不改业务含义，认不出来的原样返回（交给下游按未知通道处理）。
 */
export const CHANNEL_ALIAS: Record<string, string> = {
  // 现金
  cash: 'cash', '现金': 'cash', xianjin: 'cash', '': 'cash',
  // 储值 / 会员余额
  balance: 'balance', member_balance: 'balance', memberbalance: 'balance',
  '储值': 'balance', '会员余额': 'balance', '余额': 'balance', yue: 'balance',
  // 银行卡 / 刷卡
  card: 'card', bank: 'card', bankcard: 'card', '银行卡': 'card', '刷卡': 'card', pos: 'card',
  // 微信 / 支付宝
  wechat: 'wechat', wxpay: 'wechat', wx: 'wechat', '微信': 'wechat', weixin: 'wechat',
  alipay: 'alipay', '支付宝': 'alipay', zfb: 'alipay',
  // 第三方积分 / 权益通道
  taimi: 'taimi', '太米': 'taimi',
  jingyoumi: 'jingyoumi', '鲸有米': 'jingyoumi',
  jucai: 'jucai', '巨彩付': 'jucai',
  congmingpay: 'congmingpay', '聪明付': 'congmingpay',
  // 券 / 积分 / 礼品卡 / 外币
  points: 'points', '积分': 'points',
  coupon: 'coupon', '券': 'coupon', '优惠券': 'coupon',
  giftcard: 'giftcard', gift_card: 'giftcard', '礼品卡': 'giftcard',
  usd: 'usd', fx: 'usd', '外币': 'usd',
  other: 'other', '其他': 'other',
};

/**
 * 通道名归一：去空格、转小写、查别名表；别名表没有的原样（小写）返回。
 * 例：` ' BALANCE ' → 'balance'`、`'微信' → 'wechat'`、`'WxPay' → 'wechat'`。
 */
export function normalizeChannel(raw: any): string {
  const key = String(raw ?? '').trim().toLowerCase();
  if (!key) return 'cash';
  return CHANNEL_ALIAS[key] || key;
}

/** 判断是不是储值通道（归一后比较，避免大写 / 别名漏判） */
export function isBalanceChannel(raw: any): boolean {
  return normalizeChannel(raw) === 'balance';
}

/**
 * 钱包类型归一（1.35.0）：扫码收款里「顾客用的是哪个钱包」。
 *
 * 来源有两处：
 *   1. 通道返回的 wayCode（巨彩给 WECHAT / ALIPAY / UNIONPAY），最权威；
 *   2. 收银台在扫到付款码的瞬间按前缀预判（微信 10-15、支付宝 25-30、云闪付 62 开头）——
 *      通道没返回 wayCode 时（萤火虫）只能靠它。
 *
 * 只认三个值，其余一律 null：报表按 channel+wallet 二级分组，
 * 放任脏值进来会把「微信巨彩付」拆成一堆小项，统计就没法看了。
 */
export const PAY_WALLET = { WECHAT: 'WECHAT', ALIPAY: 'ALIPAY', UNIONPAY: 'UNIONPAY' } as const;

const WALLET_ALIAS: Record<string, string> = {
  wechat: 'WECHAT', wx: 'WECHAT', wxpay: 'WECHAT', '微信': 'WECHAT', '微信支付': 'WECHAT',
  alipay: 'ALIPAY', zfb: 'ALIPAY', '支付宝': 'ALIPAY',
  unionpay: 'UNIONPAY', '云闪付': 'UNIONPAY', '银联': 'UNIONPAY', '银联云闪付': 'UNIONPAY',
};

/** 钱包类型归一：认不出来返回 null（表示「这个通道没告诉我用的什么钱包」） */
export function normalizeWallet(raw: any): string | null {
  const key = String(raw ?? '').trim();
  if (!key) return null;
  return WALLET_ALIAS[key.toLowerCase()] || null;
}

/** 钱包显示名：给报表、订单详情用，拼在通道名前面，如「微信巨彩付」 */
export function walletLabel(raw: any): string {
  const w = normalizeWallet(raw);
  if (w === 'WECHAT') return '微信';
  if (w === 'ALIPAY') return '支付宝';
  if (w === 'UNIONPAY') return '云闪付';
  return '';
}

/**
 * 通道中文名（1.36.1）。
 *
 * 报表的支付方式统计是拿 sales_payment.channel 去 join 付款方式档案取中文名，
 * 但会员储值/银行卡这两类流水落的是 balance / card，档案里根本没有对应的
 * payment_method 行（会员卡档案的 channelType 是 member），join 不上就直接
 * 把英文编码显示给老板看 —— 首页「支付方式」出现一条「card」「balance」。
 *
 * 所以补一张编码 → 中文的兜底表：join 到了用档案名（客户可自定义），
 * join 不到就用这里的标准叫法，绝不把英文编码顶到界面上。
 */
export const CHANNEL_LABEL: Record<string, string> = {
  cash: '现金',
  balance: '会员储值',
  card: '银行卡',
  wechat: '微信',
  alipay: '支付宝',
  jucai: '巨彩付',
  congmingpay: '聪明付',
  taimi: '太米',
  jingyoumi: '鲸有米',
  points: '积分',
  coupon: '优惠券',
  giftcard: '礼品卡',
  usd: '外币',
  other: '其他',
};

/** 通道编码 → 中文名：认不出来的原样返回，空值兜底「其他」 */
export function channelLabel(raw: any): string {
  const key = normalizeChannel(raw);
  return CHANNEL_LABEL[key] || String(raw ?? '').trim() || '其他';
}

/**
 * 通道查询结果语义归一（1.35.1）：把各通道五花八门的「状态码 + 文案」压成 5 个语义。
 *
 * 由来：顾客在手机上点了「取消支付」后，收银台只收到一个笼统的「支付失败」，
 * 分不清是「顾客自己取消」还是「真失败」，收银员还以为是系统卡了，在白等；
 * 后台也只当普通失败，没人知道有多少单是被顾客取消的。
 *
 * 返回：
 *   'SUCCESS'   已收款
 *   'PAYING'    还在等顾客输密码（不能判死，继续等）
 *   'CANCELLED' 订单已关闭 / 顾客取消 / 撤销 / 超时未付 —— 明确不会再付了，收银员不必再等
 *   'NOTFOUND'  通道查不到这笔单（多半是下单被拒或订单已被清理）
 *   'FAILED'    通道明确报失败（余额不足、拒绝、不支持等）
 *   ''          看不出来，交回调用方按原样处理
 *
 * 判序讲究：先认「支付中」，再认「关闭」，最后才是「失败」——很多文案里
 * 「等待用户支付」也带「支付」二字，顺序错了会把正在输密码的单判成失败。
 * 同时参数字段只做纯字符串匹配，不碰任何业务数据，便于单测。
 */
export function classifyChannelState(raw: {
  transStat?: any; status?: any; returnCode?: any; returnMsg?: any; message?: any;
}): 'SUCCESS' | 'PAYING' | 'CANCELLED' | 'NOTFOUND' | 'FAILED' | '' {
  const tokens = [raw?.transStat, raw?.status, raw?.returnCode, raw?.returnMsg, raw?.message]
    .map((v) => String(v ?? '').trim().toUpperCase())
    .filter(Boolean);
  if (!tokens.length) return '';
  const hit = (re: RegExp) => tokens.some((t) => re.test(t));
  // 1) 支付中：优先判，避免「等待用户支付」这类文案被下面的关键词抢走
  if (hit(/(USERPAYING|PAYING|PENDING|WAITING|PROCESSING)/)
    || hit(/支付中|等待用户|等待顾客|输入密码|确认中|处理中|待支付/)) return 'PAYING';
  // 2) 已关闭 / 已取消 / 撤销 / 超时未付：顾客主动不付了，或通道把单关了
  if (hit(/(CLOSED|CLOSE|CANCEL|REVOKE|ABANDONED|EXPIRED)/)
    || hit(/关闭|取消|撤销|作废|已失效|超时未支付|订单过期|已过期/)) return 'CANCELLED';
  // 3) 查无此单（注意别把微信的「NOTPAY=未支付」算进来）
  if (hit(/(NOT_?EXIST|NOT_?FOUND|NO_?ORDER)/)
    || hit(/不存在|未找到|查无|没有该订单|无此订单/)) return 'NOTFOUND';
  // 4) 明确失败
  if (hit(/(FAIL|REJECT|DENIED)/)
    || hit(/失败|余额不足|金额不足|不足|拒绝|不支持|超过限额|超限|已锁定/)) return 'FAILED';
  return '';
}

