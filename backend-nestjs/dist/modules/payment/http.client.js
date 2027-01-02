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
exports.HttpJsonClient = void 0;
const http = __importStar(require("http"));
const https = __importStar(require("https"));
class HttpJsonClient {
    timeoutMs;
    retries;
    constructor(timeoutMs = 8000, retries = 2) {
        this.timeoutMs = timeoutMs;
        this.retries = retries;
    }
    async postJson(url, body) {
        const data = JSON.stringify(body);
        return this.request(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
        }, data);
    }
    async postForm(url, params) {
        const form = Object.keys(params)
            .filter((k) => params[k] !== '' && params[k] != null)
            .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`)
            .join('&');
        return this.request(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(form) },
        }, form);
    }
    async get(url, params) {
        const qs = Object.keys(params)
            .filter((k) => params[k] !== '' && params[k] != null)
            .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`)
            .join('&');
        return this.request(url + (qs ? (url.includes('?') ? '&' : '?') + qs : ''), { method: 'GET' });
    }
    request(url, options, body) {
        return new Promise((resolve, reject) => {
            let attempt = 0;
            const doRequest = () => {
                const u = new URL(url);
                const mod = u.protocol === 'https:' ? https : http;
                const req = mod.request(u, { ...options, timeout: this.timeoutMs }, (res) => {
                    let raw = '';
                    res.setEncoding('utf8');
                    res.on('data', (c) => (raw += c));
                    res.on('end', () => {
                        if ((res.statusCode || 500) >= 400) {
                            return reject(new Error(`HTTP ${res.statusCode}: ${raw.slice(0, 200)}`));
                        }
                        try {
                            resolve(raw ? JSON.parse(raw) : {});
                        }
                        catch {
                            resolve(this.tryWrapRaw(raw));
                        }
                    });
                });
                req.on('timeout', () => req.destroy(new Error('请求超时')));
                req.on('error', (err) => {
                    const retryable = [6, 7, 28, 35, 52, 56].includes(err?.errno) || /TIMEOUT|ECONN/.test(err?.code || '');
                    if (retryable && attempt < this.retries) {
                        attempt++;
                        setTimeout(doRequest, 500);
                        return;
                    }
                    reject(err);
                });
                if (body)
                    req.write(body);
                req.end();
            };
            doRequest();
        });
    }
    tryWrapRaw(raw) {
        const s = raw.trim();
        if (s.startsWith('weixin://') || s.startsWith('https://qr.alipay.com/') || s.startsWith('http')) {
            return { result_code: 'SUCCESS', code_url: s };
        }
        return { raw: s };
    }
}
exports.HttpJsonClient = HttpJsonClient;
//# sourceMappingURL=http.client.js.map