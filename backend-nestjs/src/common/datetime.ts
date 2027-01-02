/**
 * 全局日期/时间口径（1.37.0 收口）。
 *
 * 为什么要有这个文件：以前「Date → YYYY-MM-DD」这件事在 supply / distribution / price /
 * process / settlement / dashboard / replenish / timescard / customer / member-compat /
 * pos-compat / product-status / promotion / reports 里各写了一遍，一共 12 套。
 * 口径一散就出事：1.36.8 那个「每日毛利表退款全 0」就是因为一处截出英文 "Mon Dec 28"、
 * 另一处生成 "2026-12-28"，Map 键对不上。现在全站只认这里。
 *
 * 时区口径：一律按东八区取年月日时分秒，不用 Date 的本地方法。
 * 服务器时区若不是 +08:00（比如新机是 UTC），用本地方法会整体差一天。
 *
 * 注意：本文件只做格式化，不做业务判断（比如「保质期剩几天」），那类留在各业务模块。
 */

/** 两位补零 */
export const pad2 = (n: number): string => String(n).padStart(2, '0');

/** 东八区偏移（毫秒）；所有格式化都按它换算 */
const TZ_OFFSET = 8 * 3600 * 1000;

/** Date → 'YYYY-MM-DD'（按东八区取日） */
export function ymdOfDate(d: Date): string {
  const t = new Date(d.getTime() + TZ_OFFSET);
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

/** Date → 'YYYY-MM-DD HH:mm:ss'（按东八区取时分秒） */
export function ymdhmsOfDate(d: Date): string {
  const t = new Date(d.getTime() + TZ_OFFSET);
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())} `
    + `${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())}:${pad2(t.getUTCSeconds())}`;
}

/**
 * 任意值 → 'YYYY-MM-DD'。
 * Date（mysql2 未开 dateStrings 时的 DATE 列）、'2026-12-28 00:00:00'、ISO 串都能吃；
 * 空值给 ''。字符串一律取前 10 位，不重新解析，避免 '2026/12/28' 这类格式被 Date 猜错。
 */
export function ymd(v: any): string {
  if (v === null || v === undefined || v === '') return '';
  if (v instanceof Date) return ymdOfDate(v);
  return String(v).slice(0, 10);
}

/**
 * 任意值 → 'YYYY-MM-DD'，字符串会真的走 Date 解析（解析不出来才截前 10 位）。
 * 给「历史数据里存了非标准日期串」的老字段用（促销起止、次卡有效期）；
 * 常规 DATE 列用 ymd() 更稳。
 */
export function ymdParsed(v: any): string {
  if (v === null || v === undefined || v === '') return '';
  if (v instanceof Date) return ymdOfDate(v);
  const s = String(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s.slice(0, 10) : ymdOfDate(d);
}

/** 今天 'YYYY-MM-DD'（按东八区） */
export function todayYmd(): string {
  return ymdOfDate(new Date());
}

/**
 * 'YYYY-MM-DD' 加减天数 → 'YYYY-MM-DD'。
 * 按本地年月日构造再加减，不经过 toISOString（那会偏成前一天，到期日会算错）。
 * 入参不是日期串时给 ''（调用方按「算不出来」处理）。
 */
export function addDaysYmd(base: string, days: number): string {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(base || ''));
  if (!m) return '';
  // 用 UTC 存放纯日期再加减：不经过本地时区，服务器在哪个时区都不会漂
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(t.getTime())) return '';
  t.setUTCDate(t.getUTCDate() + Number(days || 0));
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

/** Date 加减天数，返回 Date（区间遍历、近 N 天统计用） */
export function addDaysDate(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + Number(days || 0));
}

/** 当天 0 点 */
export function dayStart(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * 任意值 → 'YYYY-MM-DD HH:mm:ss'；空值给 null。
 * Date 按东八区格式化；字符串原样返回（超长截到 19 位，去掉毫秒和 'T'）。
 */
export function ymdhms(v: any): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return ymdhmsOfDate(v);
  const s = String(v).replace('T', ' ');
  return s.length > 19 ? s.slice(0, 19) : s;
}

/**
 * ymdhms 的「不留 null」版：空值给 ''，方便直接塞进接口返回（收银台按字符串取）。
 */
export function ymdhmsText(v: any): string {
  return ymdhms(v) || '';
}

/**
 * 任意值 → 'YYYY-MM-DD HH:mm:ss'；空值给 ''，字符串也会走 Date 解析。
 * 给「库里存的是字符串时间」的老字段用，解析不出来原样返回。
 */
export function ymdhmsParsed(v: any): string {
  if (v === null || v === undefined || v === '') return '';
  if (v instanceof Date) return ymdhmsOfDate(v);
  const s = String(v);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : ymdhmsOfDate(d);
}
