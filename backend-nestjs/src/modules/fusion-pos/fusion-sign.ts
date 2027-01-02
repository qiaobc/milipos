import * as crypto from 'crypto';

/**
 * 新萤火虫 FusionPOS 加签规则（文档 2-15）：
 * 1) 去掉 sign，其余字段（**包括空字符串**）按参数名 ASCII 字典序排序，拼 key1=value1&key2=value2；
 * 2) 末尾拼 &key=密钥，MD5 后转大写。
 *
 * 注意与巨彩/聪明付旧接口的差别：这里空值也参与签名，且是 ASCII 码排序（区分大小写）。
 */
export function buildSignString(params: Record<string, any>): string {
  return Object.keys(params || {})
    .filter((k) => k !== 'sign' && params[k] !== undefined && params[k] !== null)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((k) => `${k}=${params[k]}`)
    .join('&');
}

export function signOf(params: Record<string, any>, secret: string): string {
  return crypto.createHash('md5').update(`${buildSignString(params)}&key=${secret || ''}`).digest('hex').toUpperCase();
}

/** 给响应/回调补上 sign */
export function signed(params: Record<string, any>, secret: string): Record<string, any> {
  const payload = { ...params };
  delete payload.sign;
  payload.sign = signOf(payload, secret);
  return payload;
}

/**
 * 验签。平台用 Java 序列化 double，0.01 这类能对上，但 10 可能发成 10.0 / 10；
 * 所以主判失败后按「金额统一两位小数」再试一次，只放宽数字格式，不放宽字段与密钥。
 */
export function verifySign(params: Record<string, any>, secret: string): boolean {
  const got = String(params?.sign ?? '').trim().toUpperCase();
  if (!got) return false;
  if (signOf(params, secret) === got) return true;

  const moneyKeys = Object.keys(params).filter((k) => /^(money|pay_money|refund_money)$/i.test(k));
  if (!moneyKeys.length) return false;
  const normalized: Record<string, any> = { ...params };
  for (const k of moneyKeys) {
    const n = Number(normalized[k]);
    if (Number.isFinite(n)) normalized[k] = n.toFixed(2);
  }
  return signOf(normalized, secret) === got;
}

/** 平台要求的时间格式 yyyyMMddHHmmss */
export function fmtTime(d = new Date()): string {
  const p = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
