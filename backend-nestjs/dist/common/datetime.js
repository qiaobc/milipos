"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.pad2 = void 0;
exports.ymdOfDate = ymdOfDate;
exports.ymdhmsOfDate = ymdhmsOfDate;
exports.ymd = ymd;
exports.ymdParsed = ymdParsed;
exports.todayYmd = todayYmd;
exports.addDaysYmd = addDaysYmd;
exports.addDaysDate = addDaysDate;
exports.dayStart = dayStart;
exports.ymdhms = ymdhms;
exports.ymdhmsText = ymdhmsText;
exports.ymdhmsParsed = ymdhmsParsed;
const pad2 = (n) => String(n).padStart(2, '0');
exports.pad2 = pad2;
const TZ_OFFSET = 8 * 3600 * 1000;
function ymdOfDate(d) {
    const t = new Date(d.getTime() + TZ_OFFSET);
    return `${t.getUTCFullYear()}-${(0, exports.pad2)(t.getUTCMonth() + 1)}-${(0, exports.pad2)(t.getUTCDate())}`;
}
function ymdhmsOfDate(d) {
    const t = new Date(d.getTime() + TZ_OFFSET);
    return `${t.getUTCFullYear()}-${(0, exports.pad2)(t.getUTCMonth() + 1)}-${(0, exports.pad2)(t.getUTCDate())} `
        + `${(0, exports.pad2)(t.getUTCHours())}:${(0, exports.pad2)(t.getUTCMinutes())}:${(0, exports.pad2)(t.getUTCSeconds())}`;
}
function ymd(v) {
    if (v === null || v === undefined || v === '')
        return '';
    if (v instanceof Date)
        return ymdOfDate(v);
    return String(v).slice(0, 10);
}
function ymdParsed(v) {
    if (v === null || v === undefined || v === '')
        return '';
    if (v instanceof Date)
        return ymdOfDate(v);
    const s = String(v);
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m)
        return `${m[1]}-${m[2]}-${m[3]}`;
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? s.slice(0, 10) : ymdOfDate(d);
}
function todayYmd() {
    return ymdOfDate(new Date());
}
function addDaysYmd(base, days) {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(base || ''));
    if (!m)
        return '';
    const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (Number.isNaN(t.getTime()))
        return '';
    t.setUTCDate(t.getUTCDate() + Number(days || 0));
    return `${t.getUTCFullYear()}-${(0, exports.pad2)(t.getUTCMonth() + 1)}-${(0, exports.pad2)(t.getUTCDate())}`;
}
function addDaysDate(d, days) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + Number(days || 0));
}
function dayStart(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}
function ymdhms(v) {
    if (v === null || v === undefined || v === '')
        return null;
    if (v instanceof Date)
        return ymdhmsOfDate(v);
    const s = String(v).replace('T', ' ');
    return s.length > 19 ? s.slice(0, 19) : s;
}
function ymdhmsText(v) {
    return ymdhms(v) || '';
}
function ymdhmsParsed(v) {
    if (v === null || v === undefined || v === '')
        return '';
    if (v instanceof Date)
        return ymdhmsOfDate(v);
    const s = String(v);
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? s : ymdhmsOfDate(d);
}
//# sourceMappingURL=datetime.js.map