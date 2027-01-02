/**
 * 开放接口（对外 API）的签名与口径工具。
 *
 * 定位：只放纯函数，不连数据库、不碰请求上下文，单测可以直接覆盖每一条规则。
 * 对接方按这里实现签名（也是后台「开放接口」页面里对接说明的来源）：
 *
 *   请求头：X-Open-App（应用 app_id）、X-Open-Ts（秒级时间戳）、
 *           X-Open-Nonce（随机串，建议 16 位以上）、X-Open-Sign（签名十六进制小写）
 *   待签串：METHOD \n PATH \n TS \n NONCE \n SHA256(原始报文)
 *           —— GET 没有报文，末段固定是空串的 SHA256，即 e3b0c442...b855
 *   签名：  HMAC-SHA256(secret, 待签串)，十六进制小写
 *
 * 为什么不用支付回调那套 MD5：MD5 拼串对参数顺序敏感、也没有时间窗和防重放，
 * 只适合「平台单向推给我们」的回调；对外开放接口是第三方主动来拉数据，必须防重放。
 *
 * 关键表：本文件不碰表。用到 open_app（应用登记）与 open_call_log（调用留痕）见 open.service.ts。
 */
import * as crypto from 'crypto';

/** 请求头里读出来的四件套（原样字符串，不做 trim 之外的加工） */
export interface OpenHeaders {
  appId: string;
  ts: string;
  nonce: string;
  sign: string;
}

/** 允许的时间漂移：第三方服务器时钟不可能和我们完全一致，正负 5 分钟是常规做法 */
export const OPEN_TS_WINDOW_MS = 5 * 60 * 1000;

/** nonce 的保存时长：和时间窗对齐，过了窗的 nonce 再放进来也不会被签名校验放过 */
export const OPEN_NONCE_TTL_MS = 5 * 60 * 1000;

/** 空报文（GET）的 SHA256，写死成常量省一次计算，也让对接文档能直接抄 */
export const EMPTY_BODY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

/** 从 express 的 headers 里取四件套；取不到就是空串，交给调用方判 1001 */
export function readOpenHeaders(headers: Record<string, any>): OpenHeaders {
  const pick = (name: string): string => String(headers?.[name] ?? '').trim();
  return {
    appId: pick('x-open-app'),
    ts: pick('x-open-ts'),
    nonce: pick('x-open-nonce'),
    sign: pick('x-open-sign'),
  };
}

/** SHA256 十六进制小写 */
export function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
}

/** HMAC-SHA256 十六进制小写 */
export function hmacHex(secret: string, text: string): string {
  return crypto.createHmac('sha256', String(secret ?? '')).update(String(text ?? ''), 'utf8').digest('hex');
}

/**
 * 待签串：方法、路径、时间戳、随机串、报文摘要，五段用换行拼。
 * path 必须是「带 /api 前缀的完整路径，不含域名」，查询串参与签名（防止改 ?storeId= 越权）。
 */
export function canonicalString(
  method: string,
  pathWithQuery: string,
  ts: string,
  nonce: string,
  bodySha256: string,
): string {
  return [
    String(method ?? '').toUpperCase(),
    String(pathWithQuery ?? ''),
    String(ts ?? ''),
    String(nonce ?? ''),
    String(bodySha256 ?? ''),
  ].join('\n');
}

/** 生成签名（给单测、给页面上的「签名示例」用；服务端校验走 verifySign） */
export function signRequest(
  secret: string,
  method: string,
  pathWithQuery: string,
  ts: string | number,
  nonce: string,
  rawBody = '',
): string {
  const bodyHash = rawBody ? sha256Hex(rawBody) : EMPTY_BODY_SHA256;
  return hmacHex(secret, canonicalString(method, pathWithQuery, String(ts), nonce, bodyHash));
}

/**
 * 校验签名。比较用 timingSafeEqual：普通字符串比较会在第一个不同字符处提前返回，
 * 逐位试探能猜出正确签名，等于把 HMAC 的安全性作废。
 */
export function verifySign(
  secret: string,
  method: string,
  pathWithQuery: string,
  ts: string,
  nonce: string,
  rawBody: string | null | undefined,
  sign: string,
): boolean {
  const got = String(sign ?? '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(got)) return false;
  const bodyHash = rawBody == null || rawBody === '' ? EMPTY_BODY_SHA256 : sha256Hex(rawBody);
  const expect = hmacHex(secret, canonicalString(method, pathWithQuery, ts, nonce, bodyHash));
  const a = Buffer.from(expect, 'utf8');
  const b = Buffer.from(got, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface TsCheck {
  ok: boolean;
  /** 失败原因（中文，直接回给对接方排查） */
  reason: string;
}

/**
 * 时间窗校验。ts 用秒级时间戳（10 位）——毫秒容易被对接方搞错，文档里明确写秒。
 * 先看格式再看漂移，避免把「传了毫秒」这类问题误报成「时间偏差过大」。
 */
export function checkTs(tsRaw: string, nowMs: number = Date.now(), windowMs: number = OPEN_TS_WINDOW_MS): TsCheck {
  const text = String(tsRaw ?? '').trim();
  if (!/^\d{10}$/.test(text)) return { ok: false, reason: 'X-Open-Ts 必须是 10 位秒级时间戳' };
  const skew = Math.abs(nowMs - Number(text) * 1000);
  if (skew > windowMs) return { ok: false, reason: `时间偏差 ${Math.round(skew / 1000)} 秒，超出 5 分钟允许范围` };
  return { ok: true, reason: '' };
}

/**
 * IP 白名单匹配：逗号分隔，支持精确 IP 与「前缀*」通配（如 10.0.0.*、192.168.1.*）。
 * 空清单 = 不限制（应用登记里没填就是不按 IP 限制）。
 * 只做 IPv4 与前缀通配：开放接口对外的入口是固定的几台第三方服务器，够用；
 * 真需要网段粒度（10.0.0.0/8）时再补 CIDR，别在这里先写半套。
 */
export function ipAllowed(ip: string, whitelistCsv: string | null | undefined): boolean {
  const list = String(whitelistCsv ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!list.length) return true;
  const text = String(ip ?? '').trim();
  if (!text) return false;
  for (const rule of list) {
    if (rule === text) return true;
    if (rule.endsWith('*') && text.startsWith(rule.slice(0, -1))) return true;
  }
  return false;
}

/** 门店清单解析：'1,2,3' / '1 2' / '[1,2]' 都认；非正整数一律丢掉（防脏配置） */
export function parseStoreList(raw: string | null | undefined): number[] {
  const text = String(raw ?? '').replace(/[\[\]\s]/g, '');
  if (!text) return [];
  const out: number[] = [];
  for (const part of text.split(',')) {
    const n = Number(part);
    if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n);
  }
  return out;
}

/** 授权范围解析：逗号分隔，含 '*' 或为空都表示「全部能力」 */
export function parseScopeList(raw: string | null | undefined): string[] {
  return String(raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 该应用是否被授予某个能力（scopes 为空/含 '*' = 全部） */
export function scopeAllows(scopes: string[], need: string): boolean {
  if (!scopes.length) return true;
  if (scopes.includes('*')) return true;
  return scopes.includes(need);
}

/**
 * 门店口径的返回结构。
 * 故意不写成 ok:true/false 的判别联合：项目 jest 的 tsconfig 关了 strictNullChecks，
 * 判别联合在非严格模式下收窄不生效，调用方取 code/message 会报「属性不存在」。
 */
export interface StoreResolve {
  ok: boolean;
  /** 本次落定的门店；0 表示总部视角（未指定门店 = 全部门店） */
  storeId: number;
  /** 失败时的业务码（0 表示成功），与 common/result.ts 的 Code 对齐 */
  code: number;
  /** 失败原因（中文，直接回给对接方） */
  message: string;
}

/**
 * 门店口径（用户 2026-12-28 拍板「授权门店的方式」）：
 *   1. 应用没登记授权门店 = 授权全部门店：请求带 storeId 就用它，不带就是 0（全部视角）；
 *   2. 只授权 1 家：请求不带就自动用这家；带了但不是这家 → 403；
 *   3. 授权多家：请求必须显式带 storeId；不带 → 1001 提示指定，带了不在范围 → 403。
 * 这样一次请求永远只落在一家店上（或明确的全部门店视角），
 * 与 assertStoreAccess（context.ts）「一次一店」的语义天然吻合，不需要改它一行。
 */
export function resolveStore(appStores: number[], reqStoreId: number): StoreResolve {
  const want = Number(reqStoreId) > 0 ? Number(reqStoreId) : 0;
  const done = (storeId: number): StoreResolve => ({ ok: true, storeId, code: 0, message: '' });
  const fail = (code: number, message: string): StoreResolve => ({ ok: false, storeId: 0, code, message });
  if (!appStores.length) return done(want);
  if (appStores.length === 1) {
    const only = appStores[0];
    if (!want) return done(only);
    if (want !== only) return fail(2002, `该应用只授权了门店 ${only}，不能查询门店 ${want}`);
    return done(only);
  }
  if (!want) {
    return fail(1001, `该应用授权了 ${appStores.length} 家门店，请用 storeId 指明本次查询的门店`);
  }
  if (!appStores.includes(want)) {
    return fail(2002, `门店 ${want} 不在该应用的授权门店范围内`);
  }
  return done(want);
}

/**
 * 来访 IP：nginx 反代带 X-Real-IP（客户端改不了）→ X-Forwarded-For 最后一段 → req.ip。
 * 取 XFF 第一段等于让调用方自己决定 IP，白名单就成了摆设（与 auth.middleware 的口径一致）。
 */
export function clientIpOf(req: any): string {
  const real = req?.headers?.['x-real-ip'];
  if (real && String(real).trim()) return String(real).trim();
  const xff = String(req?.headers?.['x-forwarded-for'] ?? '').trim();
  if (xff) {
    const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return String(req?.ip || req?.socket?.remoteAddress || '').trim();
}

/** 签名串里的路径：带 /api 前缀的原始 URL（含查询串），去掉协议与域名部分 */
export function signedPathOf(req: any): string {
  const original = String(req?.originalUrl || req?.url || '');
  return original || '/';
}
