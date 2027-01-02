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
exports.secretKeyConfigured = secretKeyConfigured;
exports.looksEncrypted = looksEncrypted;
exports.migrateSecretValue = migrateSecretValue;
exports.encryptSecret = encryptSecret;
exports.decryptSecret = decryptSecret;
const crypto = __importStar(require("crypto"));
const LEGACY_SEED = 'JSH-POS-CHANNEL-SECRET-2026';
const KEY = crypto.createHash('sha256')
    .update(process.env.JSH_SECRET_KEY || LEGACY_SEED)
    .digest();
const LEGACY_KEY = crypto.createHash('sha256').update(LEGACY_SEED).digest();
function secretKeyConfigured() {
    return String(process.env.JSH_SECRET_KEY || '').trim().length >= 16;
}
function looksEncrypted(value) {
    const text = String(value ?? '');
    const parts = text.split(':');
    if (parts.length !== 2)
        return false;
    const b64 = /^[A-Za-z0-9+/]+={0,2}$/;
    if (!b64.test(parts[0]) || !b64.test(parts[1]))
        return false;
    try {
        return Buffer.from(parts[0], 'base64').length === 16 && Buffer.from(parts[1], 'base64').length >= 16;
    }
    catch {
        return false;
    }
}
function tryDecrypt(key, value) {
    const parts = String(value ?? '').split(':');
    if (parts.length !== 2)
        return { ok: false, plain: '' };
    try {
        const iv = Buffer.from(parts[0], 'base64');
        const data = Buffer.from(parts[1], 'base64');
        if (iv.length !== 16)
            return { ok: false, plain: '' };
        const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
        return { ok: true, plain: Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8') };
    }
    catch {
        return { ok: false, plain: '' };
    }
}
function migrateSecretValue(value) {
    const text = String(value ?? '');
    if (!text || !looksEncrypted(text))
        return { value: text, migrated: false, reason: 'plain' };
    if (tryDecrypt(KEY, text).ok)
        return { value: text, migrated: false, reason: 'current-key' };
    const old = tryDecrypt(LEGACY_KEY, text);
    if (old.ok && old.plain)
        return { value: encryptSecret(old.plain), migrated: true, reason: 'legacy-key' };
    return { value: text, migrated: false, reason: 'undecryptable' };
}
function encryptSecret(plain) {
    const text = String(plain ?? '');
    if (!text)
        return '';
    if (text.includes(':') && !/[^\x00-\x7F]/.test(text))
        return text;
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-cbc', KEY, iv);
    const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return `${iv.toString('base64')}:${enc.toString('base64')}`;
}
function decryptSecret(value) {
    const text = String(value ?? '');
    if (!text)
        return '';
    const parts = text.split(':');
    if (parts.length !== 2)
        return text;
    try {
        const iv = Buffer.from(parts[0], 'base64');
        const data = Buffer.from(parts[1], 'base64');
        if (iv.length !== 16)
            return text;
        const decipher = crypto.createDecipheriv('aes-256-cbc', KEY, iv);
        return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    }
    catch {
        return text;
    }
}
//# sourceMappingURL=secret.js.map