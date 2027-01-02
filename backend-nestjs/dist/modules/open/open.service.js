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
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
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
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.OpenService = exports.OPEN_ROWS_PER_HOUR_DEFAULT = exports.OPEN_RATE_PER_SEC_DEFAULT = void 0;
const common_1 = require("@nestjs/common");
const crypto = __importStar(require("crypto"));
const db_1 = require("../../infra/db");
const cache_1 = require("../../infra/cache");
const result_1 = require("../../common/result");
const secret_1 = require("../../common/secret");
const open_sign_util_1 = require("./open-sign.util");
const APP_CACHE_TTL_MS = 30 * 1000;
const APP_CACHE_KEY = (appId) => `open:app:${appId}`;
exports.OPEN_RATE_PER_SEC_DEFAULT = 1.2;
exports.OPEN_ROWS_PER_HOUR_DEFAULT = 30000;
const OPEN_BURST = 3;
const ROW_WINDOW_MS = 60 * 60 * 1000;
let OpenService = class OpenService {
    db;
    cache;
    logger = new common_1.Logger('OpenApi');
    constructor(db, cache) {
        this.db = db;
        this.cache = cache;
    }
    newAppId() {
        return 'opl_' + crypto.randomBytes(6).toString('hex');
    }
    newSecret() {
        return crypto.randomBytes(32).toString('hex');
    }
    async listApps(q = {}) {
        const page = Math.max(1, Number(q?.page) || 1);
        const size = Math.min(100, Math.max(1, Number(q?.size) || 20));
        const where = ['1=1'];
        const params = [];
        if (q?.keyword) {
            where.push('(app_id LIKE ? OR app_name LIKE ? OR remark LIKE ?)');
            const kw = `%${String(q.keyword).trim()}%`;
            params.push(kw, kw, kw);
        }
        if (q?.status !== '' && q?.status != null) {
            where.push('status=?');
            params.push(Number(q.status));
        }
        const sqlWhere = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM open_app WHERE ${sqlWhere}`, params))?.c || 0;
        const rows = await this.db.query(`SELECT * FROM open_app WHERE ${sqlWhere} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return { total: Number(total), size, page, records: rows.map((r) => this.toView(r)) };
    }
    async getApp(id) {
        const row = await this.db.one('SELECT * FROM open_app WHERE id=?', [Number(id)]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '应用不存在');
        return this.toView(row);
    }
    async createApp(body) {
        const appName = String(body?.appName ?? '').trim();
        if (!appName)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填写应用名称');
        const stores = (0, open_sign_util_1.parseStoreList)(body?.stores);
        await this.assertStoresExist(stores);
        const appId = this.newAppId();
        const secret = this.newSecret();
        await this.db.insert('open_app', {
            app_id: appId,
            app_name: appName,
            secret_enc: (0, secret_1.encryptSecret)(secret),
            stores: stores.join(','),
            scopes: (0, open_sign_util_1.parseScopeList)(body?.scopes).join(','),
            notify_url: String(body?.notifyUrl ?? '').trim(),
            ip_whitelist: String(body?.ipWhitelist ?? '').trim(),
            rate_per_min: Math.min(6000, Math.max(1, Number(body?.ratePerMin) || 120)),
            rate_per_sec: this.pickRatePerSec(body?.ratePerSec),
            rows_per_hour: this.pickRowsPerHour(body?.rowsPerHour),
            status: Number(body?.status) === 0 ? 0 : 1,
            remark: String(body?.remark ?? '').trim().slice(0, 200),
        });
        this.cache.delete(APP_CACHE_KEY(appId));
        return { appId, appSecret: secret };
    }
    async updateApp(id, body) {
        const row = await this.db.one('SELECT * FROM open_app WHERE id=?', [Number(id)]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '应用不存在');
        const patch = {};
        if (body?.appName != null) {
            const name = String(body.appName).trim();
            if (!name)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填写应用名称');
            patch.app_name = name;
        }
        if (body?.stores != null) {
            const stores = (0, open_sign_util_1.parseStoreList)(body.stores);
            await this.assertStoresExist(stores);
            patch.stores = stores.join(',');
        }
        if (body?.scopes != null)
            patch.scopes = (0, open_sign_util_1.parseScopeList)(body.scopes).join(',');
        if (body?.notifyUrl != null)
            patch.notify_url = String(body.notifyUrl).trim();
        if (body?.ipWhitelist != null)
            patch.ip_whitelist = String(body.ipWhitelist).trim();
        if (body?.ratePerMin != null)
            patch.rate_per_min = Math.min(6000, Math.max(1, Number(body.ratePerMin) || 120));
        if (body?.ratePerSec != null)
            patch.rate_per_sec = this.pickRatePerSec(body.ratePerSec);
        if (body?.rowsPerHour != null)
            patch.rows_per_hour = this.pickRowsPerHour(body.rowsPerHour);
        if (body?.status != null)
            patch.status = Number(body.status) === 0 ? 0 : 1;
        if (body?.remark != null)
            patch.remark = String(body.remark).trim().slice(0, 200);
        if (Object.keys(patch).length)
            await this.db.update('open_app', Number(id), patch);
        this.cache.delete(APP_CACHE_KEY(row.app_id));
        return { ok: true };
    }
    async setStatus(id, status) {
        const row = await this.db.one('SELECT * FROM open_app WHERE id=?', [Number(id)]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '应用不存在');
        await this.db.update('open_app', Number(id), { status: Number(status) === 0 ? 0 : 1 });
        this.cache.delete(APP_CACHE_KEY(row.app_id));
        return { ok: true };
    }
    async resetSecret(id) {
        const row = await this.db.one('SELECT * FROM open_app WHERE id=?', [Number(id)]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '应用不存在');
        const secret = this.newSecret();
        await this.db.update('open_app', Number(id), { secret_enc: (0, secret_1.encryptSecret)(secret) });
        this.cache.delete(APP_CACHE_KEY(row.app_id));
        return { appId: row.app_id, appSecret: secret };
    }
    async removeApp(id) {
        const row = await this.db.one('SELECT * FROM open_app WHERE id=?', [Number(id)]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '应用不存在');
        if (Number(row.status) !== 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先停用再删除（避免对接中的第三方直接断掉）');
        await this.db.execute('DELETE FROM open_app WHERE id=?', [Number(id)]);
        this.cache.delete(APP_CACHE_KEY(row.app_id));
        return { ok: true };
    }
    async listLogs(q = {}) {
        const page = Math.max(1, Number(q?.page) || 1);
        const size = Math.min(200, Math.max(1, Number(q?.size) || 20));
        const where = ['1=1'];
        const params = [];
        if (q?.appId) {
            where.push('app_id=?');
            params.push(String(q.appId).trim());
        }
        if (q?.path) {
            where.push('path LIKE ?');
            params.push(`%${String(q.path).trim()}%`);
        }
        if (q?.bizCode !== '' && q?.bizCode != null) {
            where.push('biz_code=?');
            params.push(Number(q.bizCode));
        }
        if (q?.dateFrom) {
            where.push('created_at>=?');
            params.push(`${String(q.dateFrom).slice(0, 10)} 00:00:00`);
        }
        if (q?.dateTo) {
            where.push('created_at<=?');
            params.push(`${String(q.dateTo).slice(0, 10)} 23:59:59`);
        }
        const sqlWhere = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM open_call_log WHERE ${sqlWhere}`, params))?.c || 0;
        const rows = await this.db.query(`SELECT id, app_id, method, path, query, biz_code, http_status, cost_ms, ip, created_at
       FROM open_call_log WHERE ${sqlWhere} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            total: Number(total), size, page,
            records: rows.map((r) => ({
                id: r.id, appId: r.app_id, method: r.method, path: r.path, query: r.query,
                bizCode: Number(r.biz_code) || 0, httpStatus: Number(r.http_status) || 200,
                costMs: Number(r.cost_ms) || 0, ip: r.ip || '', createdAt: r.created_at,
            })),
        };
    }
    async writeLog(entry) {
        try {
            await this.db.insert('open_call_log', {
                app_id: entry.appId || '',
                method: String(entry.method || '').slice(0, 10),
                path: String(entry.path || '').slice(0, 200),
                query: String(entry.query || '').slice(0, 500),
                body_hash: String(entry.bodyHash || '').slice(0, 64),
                biz_code: Number(entry.bizCode) || 0,
                http_status: Number(entry.httpStatus) || 200,
                cost_ms: Math.max(0, Math.round(Number(entry.costMs) || 0)),
                ip: String(entry.ip || '').slice(0, 64),
            });
        }
        catch (e) {
            this.logger.warn('调用日志写入失败：' + (e?.message || e));
        }
    }
    async findApp(appId) {
        const key = APP_CACHE_KEY(appId);
        const cached = this.cache.get(key);
        if (cached !== undefined)
            return cached;
        const row = await this.db.one('SELECT * FROM open_app WHERE app_id=?', [appId]);
        const view = row ? this.toRow(row) : null;
        this.cache.set(key, view, APP_CACHE_TTL_MS);
        return view;
    }
    secretOf(app) {
        return (0, secret_1.decryptSecret)(app.secretEnc);
    }
    touchLastUsed(appId) {
        this.db.execute('UPDATE open_app SET last_used_at=NOW() WHERE app_id=?', [appId]).catch(() => null);
    }
    checkRate(app, bucket) {
        const now = Date.now();
        const bkey = bucket === 'write' ? 'w' : 'r';
        if (app.ratePerMin > 0) {
            const minute = Math.floor(now / 60000);
            const used = this.cache.increment(`open:rl:${app.appId}:${bkey}:${minute}`, 60 * 1000);
            if (used > app.ratePerMin)
                return `超出该应用每分钟 ${app.ratePerMin} 次的调用上限`;
        }
        if (app.ratePerSec > 0 && bucket === 'read') {
            if (!this.takeToken(`${app.appId}:${bkey}`, app.ratePerSec, now)) {
                return `调用太快：该应用每秒最多 ${app.ratePerSec} 次，请稍后重试`;
            }
        }
        if (app.rowsPerHour > 0) {
            const used = this.rowsUsed(app.appId, now);
            if (used >= app.rowsPerHour) {
                return `本小时取数已达上限（${app.rowsPerHour} 行），请稍后再试`;
            }
        }
        return null;
    }
    buckets = new Map();
    takeToken(key, ratePerSec, now) {
        const cur = this.buckets.get(key);
        if (!cur) {
            this.buckets.set(key, { tokens: OPEN_BURST - 1, at: now });
            return true;
        }
        const gained = (Math.max(0, now - cur.at) / 1000) * ratePerSec;
        cur.tokens = Math.min(OPEN_BURST, cur.tokens + gained);
        cur.at = now;
        if (cur.tokens < 1)
            return false;
        cur.tokens -= 1;
        return true;
    }
    rowHits = new Map();
    recordRows(appId, rows) {
        if (!appId)
            return;
        const n = Math.max(0, Math.round(Number(rows) || 0));
        const now = Date.now();
        const slice = Math.floor(now / 60000);
        let m = this.rowHits.get(appId);
        if (!m) {
            m = new Map();
            this.rowHits.set(appId, m);
        }
        m.set(slice, (m.get(slice) || 0) + n);
        const floor = Math.floor((now - ROW_WINDOW_MS) / 60000);
        for (const k of Array.from(m.keys())) {
            if (k <= floor)
                m.delete(k);
        }
    }
    rowsUsed(appId, now) {
        const m = this.rowHits.get(appId);
        if (!m)
            return 0;
        const floor = Math.floor((now - ROW_WINDOW_MS) / 60000);
        let sum = 0;
        m.forEach((v, k) => {
            if (k > floor)
                sum += v;
        });
        return sum;
    }
    pickRatePerSec(v) {
        if (v == null || v === '')
            return exports.OPEN_RATE_PER_SEC_DEFAULT;
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0)
            return exports.OPEN_RATE_PER_SEC_DEFAULT;
        if (n === 0)
            return 0;
        return Math.min(50, Math.round(Math.max(0.1, n) * 100) / 100);
    }
    pickRowsPerHour(v) {
        if (v == null || v === '')
            return exports.OPEN_ROWS_PER_HOUR_DEFAULT;
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0)
            return exports.OPEN_ROWS_PER_HOUR_DEFAULT;
        if (n === 0)
            return 0;
        return Math.min(2000000, Math.max(1, Math.round(n)));
    }
    useNonce(appId, nonce, ttlMs) {
        return this.cache.tryLock(`open:nonce:${appId}:${nonce}`, ttlMs);
    }
    async assertStoresExist(stores) {
        if (!stores.length)
            return;
        const rows = await this.db.query(`SELECT id FROM store WHERE is_deleted=0 AND id IN (${stores.map(() => '?').join(',')})`, stores);
        const found = new Set(rows.map((r) => Number(r.id)));
        const missing = stores.filter((id) => !found.has(id));
        if (missing.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `门店不存在或已删除：${missing.join('、')}`);
    }
    toRow(r) {
        return {
            id: Number(r.id),
            appId: r.app_id,
            appName: r.app_name || '',
            secretEnc: r.secret_enc || '',
            stores: r.stores || '',
            scopes: r.scopes || '',
            notifyUrl: r.notify_url || '',
            ipWhitelist: r.ip_whitelist || '',
            ratePerMin: Number(r.rate_per_min) || 0,
            ratePerSec: r.rate_per_sec == null ? exports.OPEN_RATE_PER_SEC_DEFAULT : Number(r.rate_per_sec) || 0,
            rowsPerHour: r.rows_per_hour == null ? exports.OPEN_ROWS_PER_HOUR_DEFAULT : Number(r.rows_per_hour) || 0,
            status: Number(r.status) || 0,
            remark: r.remark || '',
            lastUsedAt: r.last_used_at || null,
            createdAt: r.created_at || '',
        };
    }
    toView(r) {
        const row = this.toRow(r);
        return {
            id: row.id,
            appId: row.appId,
            appName: row.appName,
            stores: (0, open_sign_util_1.parseStoreList)(row.stores),
            scopes: (0, open_sign_util_1.parseScopeList)(row.scopes),
            notifyUrl: row.notifyUrl,
            ipWhitelist: row.ipWhitelist,
            ratePerMin: row.ratePerMin,
            ratePerSec: row.ratePerSec,
            rowsPerHour: row.rowsPerHour,
            status: row.status,
            remark: row.remark,
            lastUsedAt: row.lastUsedAt,
            createdAt: row.createdAt,
        };
    }
};
exports.OpenService = OpenService;
exports.OpenService = OpenService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService, cache_1.CacheService])
], OpenService);
//# sourceMappingURL=open.service.js.map