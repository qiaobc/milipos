"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ColSettingService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const result_1 = require("../../common/result");
const context_1 = require("../../common/context");
const ALLOWED_PAGES = ['products'];
const MAX_CONFIG_BYTES = 8 * 1024;
let ColSettingService = class ColSettingService {
    db;
    constructor(db) {
        this.db = db;
    }
    async get(page) {
        const pg = this.normalizePage(page);
        const row = await this.db.one('SELECT page, config, updated_by, updated_by_name, updated_at FROM sys_col_setting WHERE page=?', [pg]);
        if (!row)
            return { page: pg, config: null, updatedBy: null, updatedByName: '', updatedAt: null };
        let config = null;
        try {
            config = row.config ? JSON.parse(row.config) : null;
        }
        catch (e) {
            config = null;
        }
        return {
            page: pg,
            config: Array.isArray(config) ? config : null,
            updatedBy: row.updated_by ?? null,
            updatedByName: row.updated_by_name || '',
            updatedAt: row.updated_at || null,
        };
    }
    async save(page, config) {
        const pg = this.normalizePage(page);
        const list = this.sanitize(config);
        const text = JSON.stringify(list);
        if (Buffer.byteLength(text, 'utf8') > MAX_CONFIG_BYTES) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '列设置内容过大（超过 8KB），请减少列数或缩短标题');
        }
        const u = (0, context_1.currentUser)();
        const before = await this.db.one('SELECT config FROM sys_col_setting WHERE page=?', [pg]);
        await this.db.execute(`INSERT INTO sys_col_setting (page, config, updated_by, updated_by_name)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE config=VALUES(config), updated_by=VALUES(updated_by),
         updated_by_name=VALUES(updated_by_name), updated_at=NOW()`, [pg, text, u?.userId ?? null, u?.realName || u?.username || '']);
        const after = await this.get(pg);
        return { ...after, before: before?.config ? this.safeParse(before.config) : null };
    }
    normalizePage(page) {
        const pg = String(page || '').trim();
        if (!ALLOWED_PAGES.includes(pg)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `不支持的页面键：${pg || '(空)'}`);
        }
        return pg;
    }
    sanitize(config) {
        if (!Array.isArray(config) || !config.length) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '列设置不能为空');
        }
        if (config.length > 50) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '列数过多（超过 50 列）');
        }
        const out = [];
        const seen = new Set();
        for (const it of config) {
            const key = String(it?.key ?? '').trim();
            if (!key || key.length > 40 || !/^[A-Za-z][A-Za-z0-9_]*$/.test(key)) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `列标识不合法：${key || '(空)'}`);
            }
            if (seen.has(key))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `列标识重复：${key}`);
            seen.add(key);
            const title = String(it?.title ?? '').trim().slice(0, 20);
            const wRaw = Number(it?.w);
            const w = Number.isFinite(wRaw) ? Math.min(Math.max(Math.round(wRaw), 50), 600) : 100;
            out.push({ key, show: it?.show !== false, title, w });
        }
        if (!out.some((c) => c.show)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '至少要留一列显示');
        }
        return out;
    }
    safeParse(text) {
        try {
            return JSON.parse(text);
        }
        catch (e) {
            return null;
        }
    }
};
exports.ColSettingService = ColSettingService;
exports.ColSettingService = ColSettingService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], ColSettingService);
//# sourceMappingURL=col-setting.service.js.map