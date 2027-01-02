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
exports.SequenceService = void 0;
const common_1 = require("@nestjs/common");
const crypto_1 = require("crypto");
const cache_1 = require("./cache");
const db_1 = require("./db");
const TAG_TTL = 5 * 60 * 1000;
let SequenceService = class SequenceService {
    cache;
    db;
    storeTags = new Map();
    constructor(cache, db) {
        this.cache = cache;
        this.db = db;
    }
    async onModuleInit() {
        try {
            await this.reloadStoreTags();
        }
        catch {
        }
    }
    async reloadStoreTags() {
        try {
            const rows = await this.db.query('SELECT id, document_prefix FROM store WHERE is_deleted=0');
            const next = new Map();
            const now = Date.now();
            for (const r of rows) {
                const tag = String(r.document_prefix ?? '').trim();
                next.set(Number(r.id), { at: now, tag });
            }
            this.storeTags = next;
        }
        catch {
        }
    }
    storeTag(storeId) {
        const hit = this.storeTags.get(Number(storeId));
        if (!hit)
            return '';
        if (Date.now() - hit.at > TAG_TTL)
            return '';
        return hit.tag.replace(/[^0-9A-Za-z\u4e00-\u9fa5-]/g, '').slice(0, 8);
    }
    orderNo(storeId, prefix = 'XS') {
        const date = new Date();
        const ymd = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
        const seq = this.cache.increment(`pos:order:no:${storeId}`, 24 * 3600 * 1000);
        const tag = this.storeTag(storeId);
        const head = tag ? `${tag}-${prefix}` : prefix;
        return `${head}${ymd}${String(seq).padStart(6, '0')}${(0, crypto_1.randomBytes)(2).toString('hex').toUpperCase()}`;
    }
    ticketNo(storeId, deviceNo) {
        const d = new Date();
        const p = (n) => String(n).padStart(2, '0');
        const ts = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
        const ymd = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
        const dev = this.device3(deviceNo);
        const seq = this.cache.increment(`pos:ticket:no:${storeId}:${ymd}`, 24 * 3600 * 1000);
        return `${ts}${dev}${String(seq).padStart(4, '0')}`;
    }
    device3(raw) {
        const s = String(raw ?? '').trim();
        if (/^\d{3}$/.test(s))
            return s;
        if (!s)
            return '000';
        const n = (0, crypto_1.createHash)('md5').update(s).digest().readUInt32BE(0) % 1000;
        return String(n).padStart(3, '0');
    }
    payNo() {
        return `PAY${Date.now()}${(0, crypto_1.randomBytes)(3).toString('hex').toUpperCase()}`;
    }
    refundNo() {
        const d = new Date();
        const hms = `${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
        return `TK${this.dateStr(d)}${hms}${(0, crypto_1.randomBytes)(2).toString('hex').toUpperCase()}`;
    }
    dateStr(d) {
        return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    }
};
exports.SequenceService = SequenceService;
exports.SequenceService = SequenceService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [cache_1.CacheService, db_1.DbService])
], SequenceService);
//# sourceMappingURL=sequence.js.map