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
exports.FusionConfigService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const DEFAULTS = {
    program_id: '',
    app_secret: '',
    agent_id: '',
    brand_id: 'FusionPOS',
    api_base: 'https://api.congmingpay.com',
    pay_channel: 'jucai',
    mode: 'demo',
    enabled: 0,
};
let FusionConfigService = class FusionConfigService {
    db;
    cache = null;
    constructor(db) {
        this.db = db;
    }
    async get(force = false) {
        if (!force && this.cache && Date.now() - this.cache.at < 15000)
            return this.cache.cfg;
        let row = null;
        try {
            row = await this.db.one('SELECT * FROM fusion_config WHERE id=1');
        }
        catch {
            row = null;
        }
        const cfg = { ...DEFAULTS };
        if (row) {
            for (const k of Object.keys(DEFAULTS)) {
                if (row[k] !== null && row[k] !== undefined && row[k] !== '')
                    cfg[k] = row[k];
            }
            cfg.enabled = Number(row.enabled) === 1 ? 1 : 0;
        }
        this.cache = { at: Date.now(), cfg };
        return cfg;
    }
    async save(patch) {
        const cur = await this.get(true);
        const next = { ...cur, ...patch };
        await this.db.execute(`INSERT INTO fusion_config
        (id, program_id, app_secret, agent_id, brand_id, api_base, pay_channel, mode, enabled, updated_at)
       VALUES (1,?,?,?,?,?,?,?,?,NOW())
       ON DUPLICATE KEY UPDATE program_id=VALUES(program_id), app_secret=VALUES(app_secret),
         agent_id=VALUES(agent_id), brand_id=VALUES(brand_id), api_base=VALUES(api_base),
         pay_channel=VALUES(pay_channel), mode=VALUES(mode), enabled=VALUES(enabled), updated_at=NOW()`, [next.program_id, next.app_secret, next.agent_id, next.brand_id, next.api_base, next.pay_channel, next.mode, next.enabled]);
        this.cache = null;
        return this.get(true);
    }
    mask(cfg) {
        const s = cfg.app_secret || '';
        return { ...cfg, app_secret: s ? s.slice(0, 4) + '****' + s.slice(-4) : '', app_secret_set: !!s };
    }
};
exports.FusionConfigService = FusionConfigService;
exports.FusionConfigService = FusionConfigService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], FusionConfigService);
//# sourceMappingURL=fusion-config.service.js.map