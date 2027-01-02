/**
 * 太米族积分通道（同一套商户后台协议，不同 OEM 站点/账号）
 *
 * 背景（2026-12-24）：客户给的「鲸有米」（http://zhyz.jucaishangfu.com）本质就是
 * 换了牌子的太米 —— 登录页、/merchant/User/doLogin、/Merchant/Member/changeRemainPoint
 * 全同构，图床也在 gas-img.taimi100.com 下。所以不复制一套模块，只把「通道」抽出来：
 *  - code     付款方式编码（payment_method.code），台账/会话/配置都按它隔离
 *  - key      结算通道键（sales_payment.channel），后台报表按它统计
 *  - bizPrefix 台账业务号前缀，两家通道同一单各扣一次也不会撞唯一键
 *
 * 新增一家 OEM 只在 TAIMI_FAMILY 里加一行，网关与台账不用动。
 */
export interface TaimiFamilyChannel {
  /** 付款方式编码（大写） */
  code: string;
  /** 结算通道键（小写，落 sales_payment.channel） */
  key: string;
  /** 后台/收银台显示名 */
  name: string;
  /** 商户后台默认域名（后台没填 base_url 时用它） */
  defaultBase: string;
  /** 台账业务号前缀（TM / JY） */
  bizPrefix: string;
  /** 通道图标（后台付款方式卡片用） */
  logo?: string;
}

export const TAIMI_FAMILY: TaimiFamilyChannel[] = [
  {
    code: 'TAIMI', key: 'taimi', name: '太米积分',
    defaultBase: 'https://gas.taimi100.com', bizPrefix: 'TM',
    // Logo 一律走本站静态资源（public/img/），不用对方图床：对方改路径或断链时后台图标不能变空白
    logo: '/img/taimi-logo.png',
  },
  {
    code: 'JINGYOUMI', key: 'jingyoumi', name: '鲸有米',
    defaultBase: 'http://zhyz.jucaishangfu.com', bizPrefix: 'JY',
    logo: '/img/jingyoumi-logo.png',
  },
];

const BY_CODE = new Map(TAIMI_FAMILY.map((c) => [c.code, c]));
const BY_KEY = new Map(TAIMI_FAMILY.map((c) => [c.key, c]));

/** 按付款方式编码取通道；空/未知回落到太米（老接口默认口径） */
export function channelByCode(code?: string): TaimiFamilyChannel | null {
  const k = String(code || '').trim().toUpperCase();
  if (!k) return BY_CODE.get('TAIMI') || null;
  return BY_CODE.get(k) || null;
}

/** 是不是太米族通道（结算/退款/收银台都要按这个判断，不能只认 'taimi'） */
export function isTaimiFamily(key?: string): boolean {
  return !!BY_KEY.get(String(key || '').trim().toLowerCase());
}
