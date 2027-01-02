"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.EMPTY_BODY_SHA256 = exports.OPEN_NONCE_TTL_MS = exports.OPEN_TS_WINDOW_MS = void 0;
exports.readOpenHeaders = readOpenHeaders;
exports.sha256Hex = sha256Hex;
exports.hmacHex = hmacHex;
exports.canonicalString = canonicalString;
exports.signRequest = signRequest;
exports.verifySign = verifySign;
exports.checkTs = checkTs;
exports.ipAllowed = ipAllowed;
exports.parseStoreList = parseStoreList;
exports.parseScopeList = parseScopeList;
exports.scopeAllows = scopeAllows;
exports.resolveStore = resolveStore;
exports.clientIpOf = clientIpOf;
exports.signedPathOf = signedPathOf;
const crypto = __importStar(require("crypto"));
exports.OPEN_TS_WINDOW_MS = 5 * 60 * 1000;
exports.OPEN_NONCE_TTL_MS = 5 * 60 * 1000;
exports.EMPTY_BODY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
function readOpenHeaders(headers) {
    const pick = (name) => String(headers?.[name] ?? '').trim();
    return {
        appId: pick('x-open-app'),
        ts: pick('x-open-ts'),
        nonce: pick('x-open-nonce'),
        sign: pick('x-open-sign'),
    };
}
function sha256Hex(text) {
    return crypto.createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
}
function hmacHex(secret, text) {
    return crypto.createHmac('sha256', String(secret ?? '')).update(String(text ?? ''), 'utf8').digest('hex');
}
function canonicalString(method, pathWithQuery, ts, nonce, bodySha256) {
    return [
        String(method ?? '').toUpperCase(),
        String(pathWithQuery ?? ''),
        String(ts ?? ''),
        String(nonce ?? ''),
        String(bodySha256 ?? ''),
    ].join('\n');
}
function signRequest(secret, method, pathWithQuery, ts, nonce, rawBody = '') {
    const bodyHash = rawBody ? sha256Hex(rawBody) : exports.EMPTY_BODY_SHA256;
    return hmacHex(secret, canonicalString(method, pathWithQuery, String(ts), nonce, bodyHash));
}
function verifySign(secret, method, pathWithQuery, ts, nonce, rawBody, sign) {
    const got = String(sign ?? '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(got))
        return false;
    const bodyHash = rawBody == null || rawBody === '' ? exports.EMPTY_BODY_SHA256 : sha256Hex(rawBody);
    const expect = hmacHex(secret, canonicalString(method, pathWithQuery, ts, nonce, bodyHash));
    const a = Buffer.from(expect, 'utf8');
    const b = Buffer.from(got, 'utf8');
    if (a.length !== b.length)
        return false;
    return crypto.timingSafeEqual(a, b);
}
function checkTs(tsRaw, nowMs = Date.now(), windowMs = exports.OPEN_TS_WINDOW_MS) {
    const text = String(tsRaw ?? '').trim();
    if (!/^\d{10}$/.test(text))
        return { ok: false, reason: 'X-Open-Ts 必须是 10 位秒级时间戳' };
    const skew = Math.abs(nowMs - Number(text) * 1000);
    if (skew > windowMs)
        return { ok: false, reason: `时间偏差 ${Math.round(skew / 1000)} 秒，超出 5 分钟允许范围` };
    return { ok: true, reason: '' };
}
function ipAllowed(ip, whitelistCsv) {
    const list = String(whitelistCsv ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    if (!list.length)
        return true;
    const text = String(ip ?? '').trim();
    if (!text)
        return false;
    for (const rule of list) {
        if (rule === text)
            return true;
        if (rule.endsWith('*') && text.startsWith(rule.slice(0, -1)))
            return true;
    }
    return false;
}
function parseStoreList(raw) {
    const text = String(raw ?? '').replace(/[\[\]\s]/g, '');
    if (!text)
        return [];
    const out = [];
    for (const part of text.split(',')) {
        const n = Number(part);
        if (Number.isInteger(n) && n > 0 && !out.includes(n))
            out.push(n);
    }
    return out;
}
function parseScopeList(raw) {
    return String(raw ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
}
function scopeAllows(scopes, need) {
    if (!scopes.length)
        return true;
    if (scopes.includes('*'))
        return true;
    return scopes.includes(need);
}
function resolveStore(appStores, reqStoreId) {
    const want = Number(reqStoreId) > 0 ? Number(reqStoreId) : 0;
    const done = (storeId) => ({ ok: true, storeId, code: 0, message: '' });
    const fail = (code, message) => ({ ok: false, storeId: 0, code, message });
    if (!appStores.length)
        return done(want);
    if (appStores.length === 1) {
        const only = appStores[0];
        if (!want)
            return done(only);
        if (want !== only)
            return fail(2002, `该应用只授权了门店 ${only}，不能查询门店 ${want}`);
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
function clientIpOf(req) {
    const real = req?.headers?.['x-real-ip'];
    if (real && String(real).trim())
        return String(real).trim();
    const xff = String(req?.headers?.['x-forwarded-for'] ?? '').trim();
    if (xff) {
        const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
        if (parts.length)
            return parts[parts.length - 1];
    }
    return String(req?.ip || req?.socket?.remoteAddress || '').trim();
}
function signedPathOf(req) {
    const original = String(req?.originalUrl || req?.url || '');
    return original || '/';
}
//# sourceMappingURL=open-sign.util.js.map