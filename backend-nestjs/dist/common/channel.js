"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CHANNEL_LABEL = exports.PAY_WALLET = exports.CHANNEL_ALIAS = void 0;
exports.normalizeChannel = normalizeChannel;
exports.isBalanceChannel = isBalanceChannel;
exports.normalizeWallet = normalizeWallet;
exports.walletLabel = walletLabel;
exports.channelLabel = channelLabel;
exports.classifyChannelState = classifyChannelState;
exports.CHANNEL_ALIAS = {
    cash: 'cash', '现金': 'cash', xianjin: 'cash', '': 'cash',
    balance: 'balance', member_balance: 'balance', memberbalance: 'balance',
    '储值': 'balance', '会员余额': 'balance', '余额': 'balance', yue: 'balance',
    card: 'card', bank: 'card', bankcard: 'card', '银行卡': 'card', '刷卡': 'card', pos: 'card',
    wechat: 'wechat', wxpay: 'wechat', wx: 'wechat', '微信': 'wechat', weixin: 'wechat',
    alipay: 'alipay', '支付宝': 'alipay', zfb: 'alipay',
    taimi: 'taimi', '太米': 'taimi',
    jingyoumi: 'jingyoumi', '鲸有米': 'jingyoumi',
    jucai: 'jucai', '巨彩付': 'jucai',
    congmingpay: 'congmingpay', '聪明付': 'congmingpay',
    points: 'points', '积分': 'points',
    coupon: 'coupon', '券': 'coupon', '优惠券': 'coupon',
    giftcard: 'giftcard', gift_card: 'giftcard', '礼品卡': 'giftcard',
    usd: 'usd', fx: 'usd', '外币': 'usd',
    other: 'other', '其他': 'other',
};
function normalizeChannel(raw) {
    const key = String(raw ?? '').trim().toLowerCase();
    if (!key)
        return 'cash';
    return exports.CHANNEL_ALIAS[key] || key;
}
function isBalanceChannel(raw) {
    return normalizeChannel(raw) === 'balance';
}
exports.PAY_WALLET = { WECHAT: 'WECHAT', ALIPAY: 'ALIPAY', UNIONPAY: 'UNIONPAY' };
const WALLET_ALIAS = {
    wechat: 'WECHAT', wx: 'WECHAT', wxpay: 'WECHAT', '微信': 'WECHAT', '微信支付': 'WECHAT',
    alipay: 'ALIPAY', zfb: 'ALIPAY', '支付宝': 'ALIPAY',
    unionpay: 'UNIONPAY', '云闪付': 'UNIONPAY', '银联': 'UNIONPAY', '银联云闪付': 'UNIONPAY',
};
function normalizeWallet(raw) {
    const key = String(raw ?? '').trim();
    if (!key)
        return null;
    return WALLET_ALIAS[key.toLowerCase()] || null;
}
function walletLabel(raw) {
    const w = normalizeWallet(raw);
    if (w === 'WECHAT')
        return '微信';
    if (w === 'ALIPAY')
        return '支付宝';
    if (w === 'UNIONPAY')
        return '云闪付';
    return '';
}
exports.CHANNEL_LABEL = {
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
function channelLabel(raw) {
    const key = normalizeChannel(raw);
    return exports.CHANNEL_LABEL[key] || String(raw ?? '').trim() || '其他';
}
function classifyChannelState(raw) {
    const tokens = [raw?.transStat, raw?.status, raw?.returnCode, raw?.returnMsg, raw?.message]
        .map((v) => String(v ?? '').trim().toUpperCase())
        .filter(Boolean);
    if (!tokens.length)
        return '';
    const hit = (re) => tokens.some((t) => re.test(t));
    if (hit(/(USERPAYING|PAYING|PENDING|WAITING|PROCESSING)/)
        || hit(/支付中|等待用户|等待顾客|输入密码|确认中|处理中|待支付/))
        return 'PAYING';
    if (hit(/(CLOSED|CLOSE|CANCEL|REVOKE|ABANDONED|EXPIRED)/)
        || hit(/关闭|取消|撤销|作废|已失效|超时未支付|订单过期|已过期/))
        return 'CANCELLED';
    if (hit(/(NOT_?EXIST|NOT_?FOUND|NO_?ORDER)/)
        || hit(/不存在|未找到|查无|没有该订单|无此订单/))
        return 'NOTFOUND';
    if (hit(/(FAIL|REJECT|DENIED)/)
        || hit(/失败|余额不足|金额不足|不足|拒绝|不支持|超过限额|超限|已锁定/))
        return 'FAILED';
    return '';
}
//# sourceMappingURL=channel.js.map