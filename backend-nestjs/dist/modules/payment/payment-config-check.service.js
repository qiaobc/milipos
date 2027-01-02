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
exports.PaymentConfigCheckService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const channel_1 = require("../../common/channel");
const CHANNEL_NEEDS = {
    jucai: [
        { field: 'api_url', label: '接口网关地址' },
        { field: 'mch_no', label: '商户号' },
        { field: 'app_id', label: '应用ID' },
        { field: 'secret', label: '签名密钥' },
        { field: 'notify_url', label: '回调地址', level: 'warn' },
    ],
    congmingpay: [
        { field: 'api_url', label: '接口网关地址' },
        { field: 'shop_id', label: '门店编号 shopId' },
        { field: 'key', label: '签名密钥 key/secret', anyOf: ['key', 'secret'] },
        { field: 'notify_url', label: '回调地址', level: 'warn' },
    ],
    taimi: [
        { field: 'base_url', label: '通道站点地址 base_url' },
        { field: 'shop_no', label: '商户门店号 shop_no' },
        { field: 'username', label: '操作员账号' },
        { field: 'password', label: '操作员密码' },
    ],
    jingyoumi: [
        { field: 'base_url', label: '通道站点地址 base_url' },
        { field: 'shop_no', label: '商户门店号 shop_no' },
        { field: 'username', label: '操作员账号' },
        { field: 'password', label: '操作员密码' },
    ],
};
let PaymentConfigCheckService = class PaymentConfigCheckService {
    db;
    logger = new common_1.Logger('PayConfig');
    constructor(db) {
        this.db = db;
    }
    onModuleInit() {
        const t = setTimeout(() => void this.checkAndLog(), 12_000);
        if (typeof t.unref === 'function')
            t.unref();
    }
    async checkAndLog() {
        try {
            const r = await this.checkAll();
            const bad = r.items.filter((x) => x.level === 'error');
            const warn = r.items.filter((x) => x.level === 'warn');
            if (!bad.length && !warn.length)
                return;
            const fmt = (list) => list.map((x) => `${x.name}(${x.code}) 缺 ${x.label}[${x.field}]`).join('；');
            if (bad.length)
                this.logger.error(`支付通道配置不全，下单会失败：${fmt(bad)}`);
            if (warn.length)
                this.logger.warn(`支付通道配置建议补全：${fmt(warn)}`);
        }
        catch (e) {
            this.logger.warn('支付通道配置自检跳过：' + (e?.message || e));
        }
    }
    async checkAll() {
        const rows = await this.db.query(`SELECT id, code, name, status, config_json FROM payment_method
       WHERE is_deleted=0 ORDER BY sort ASC, id ASC`);
        const items = [];
        let checked = 0;
        for (const row of rows || []) {
            const code = (0, channel_1.normalizeChannel)(row.code);
            const needs = CHANNEL_NEEDS[code];
            if (!needs)
                continue;
            checked++;
            const name = String(row.name || '').trim() || (0, channel_1.channelLabel)(row.code);
            if (Number(row.status) !== 1) {
                items.push({
                    id: Number(row.id), code, name, field: 'status', label: '启用状态', level: 'info',
                    message: '该付款方式已停用，收银台不会用到，跳过配置校验',
                });
                continue;
            }
            const cfg = this.parseCfg(row.config_json);
            const demo = String(cfg?.mode || '').toLowerCase() === 'demo'
                || (code === 'congmingpay' && String(cfg?.env || '').toLowerCase() === 'sandbox' && !String(cfg?.shop_id || '').trim());
            for (const need of needs) {
                const val = this.pick(cfg, need);
                if (!val) {
                    items.push({
                        id: Number(row.id), code, name, field: need.field, label: need.label,
                        level: demo ? 'info' : (need.level || 'error'),
                        message: demo
                            ? `当前是演示模式，收款走模拟不会真调通道；要正式收款得补${need.label}（config_json.${need.field}）`
                            : `没有填写${need.label}（config_json.${need.field}），付款方式配置里补上`,
                    });
                    continue;
                }
                if (!demo && need.field === 'notify_url' && /(^|\/\/)(127\.0\.0\.1|localhost)(:|\/|$)/i.test(val)) {
                    items.push({
                        id: Number(row.id), code, name, field: need.field, label: need.label, level: 'warn',
                        message: `回调地址是本机地址（${val}），通道服务器打不回来，只能靠主动查单补记到账`,
                    });
                }
            }
        }
        return {
            checked,
            errors: items.filter((x) => x.level === 'error').length,
            warns: items.filter((x) => x.level === 'warn').length,
            items,
        };
    }
    parseCfg(raw) {
        if (typeof raw === 'string' && raw.trim()) {
            try {
                return JSON.parse(raw) || {};
            }
            catch {
                return {};
            }
        }
        return raw && typeof raw === 'object' ? raw : {};
    }
    pick(cfg, need) {
        const fields = need.anyOf && need.anyOf.length ? need.anyOf : [need.field];
        for (const f of fields) {
            const v = String(cfg?.[f] ?? '').trim();
            if (v)
                return v;
        }
        return '';
    }
};
exports.PaymentConfigCheckService = PaymentConfigCheckService;
exports.PaymentConfigCheckService = PaymentConfigCheckService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], PaymentConfigCheckService);
//# sourceMappingURL=payment-config-check.service.js.map