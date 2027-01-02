"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CORS_DEFAULT_ORIGINS = void 0;
exports.parseOrigins = parseOrigins;
exports.matchOrigin = matchOrigin;
exports.markCorsDirty = markCorsDirty;
exports.resolveOrigins = resolveOrigins;
exports.isOriginAllowed = isOriginAllowed;
exports.originOfRequest = originOfRequest;
exports.CORS_DEFAULT_ORIGINS = [
    'http://127.0.0.1:54619',
    'http://localhost:54619',
    'http://127.0.0.1',
    'http://localhost',
];
const CONFIG_KEY = 'corsOrigins';
const TTL_MS = 10 * 1000;
let cache = { list: [], ts: 0, loaded: false };
function parseOrigins(raw) {
    return String(raw ?? '')
        .split(/[\s,;，；]+/)
        .map((s) => s.trim().replace(/\/+$/, ''))
        .filter(Boolean);
}
function matchOrigin(origin, list) {
    const o = String(origin || '').trim().replace(/\/+$/, '');
    if (!o)
        return false;
    for (const raw of list || []) {
        const rule = String(raw || '').trim().replace(/\/+$/, '');
        if (!rule)
            continue;
        if (rule === o)
            return true;
        if (!rule.includes('*'))
            continue;
        const pattern = rule
            .split('*')
            .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .join('[^/]*');
        try {
            if (new RegExp(`^${pattern}$`, 'i').test(o))
                return true;
        }
        catch {
        }
    }
    return false;
}
function markCorsDirty() {
    cache.ts = 0;
    cache.loaded = false;
}
async function resolveOrigins(db) {
    const now = Date.now();
    if (cache.loaded && now - cache.ts < TTL_MS)
        return cache.list;
    let list = [];
    try {
        const row = await db.one('SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=? LIMIT 1', [CONFIG_KEY]);
        list = parseOrigins(row?.config_value);
    }
    catch {
        list = [];
    }
    if (!list.length)
        list = exports.CORS_DEFAULT_ORIGINS.slice();
    const env = parseOrigins(process.env.CORS_ORIGINS);
    env.forEach((e) => {
        if (!list.includes(e))
            list.push(e);
    });
    cache = { list, ts: now, loaded: true };
    return list;
}
async function isOriginAllowed(db, origin) {
    if (!origin || origin === 'null')
        return true;
    const list = await resolveOrigins(db);
    return matchOrigin(origin, list);
}
function originOfRequest(req) {
    const origin = String(req?.headers?.origin || '').trim();
    if (origin && origin !== 'null')
        return origin;
    const ref = String(req?.headers?.referer || '').trim();
    if (ref) {
        try {
            const u = new URL(ref);
            return `${u.protocol}//${u.host}`;
        }
        catch {
        }
    }
    const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim();
    if (!host)
        return '';
    const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim() || (req?.secure ? 'https' : 'http');
    return `${proto}://${host}`;
}
//# sourceMappingURL=cors-allow.js.map