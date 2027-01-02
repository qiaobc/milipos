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
exports.buildSignString = buildSignString;
exports.signOf = signOf;
exports.signed = signed;
exports.verifySign = verifySign;
exports.fmtTime = fmtTime;
const crypto = __importStar(require("crypto"));
function buildSignString(params) {
    return Object.keys(params || {})
        .filter((k) => k !== 'sign' && params[k] !== undefined && params[k] !== null)
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
        .map((k) => `${k}=${params[k]}`)
        .join('&');
}
function signOf(params, secret) {
    return crypto.createHash('md5').update(`${buildSignString(params)}&key=${secret || ''}`).digest('hex').toUpperCase();
}
function signed(params, secret) {
    const payload = { ...params };
    delete payload.sign;
    payload.sign = signOf(payload, secret);
    return payload;
}
function verifySign(params, secret) {
    const got = String(params?.sign ?? '').trim().toUpperCase();
    if (!got)
        return false;
    if (signOf(params, secret) === got)
        return true;
    const moneyKeys = Object.keys(params).filter((k) => /^(money|pay_money|refund_money)$/i.test(k));
    if (!moneyKeys.length)
        return false;
    const normalized = { ...params };
    for (const k of moneyKeys) {
        const n = Number(normalized[k]);
        if (Number.isFinite(n))
            normalized[k] = n.toFixed(2);
    }
    return signOf(normalized, secret) === got;
}
function fmtTime(d = new Date()) {
    const p = (n, len = 2) => String(n).padStart(len, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
//# sourceMappingURL=fusion-sign.js.map