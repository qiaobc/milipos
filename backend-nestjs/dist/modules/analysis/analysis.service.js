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
exports.AnalysisService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const reports_stock_1 = require("./reports.stock");
const reports_ops_1 = require("./reports.ops");
const reports_biz_1 = require("./reports.biz");
const reports_sales_1 = require("./reports.sales");
const GROUP_ORDER = ['销售报表', '库存报表', '七大异常', '促销报表', '会员报表', '采购报表', '批发报表', '财务报表'];
const ALL = [
    ...reports_sales_1.SALES_REPORTS,
    ...reports_stock_1.STOCK_REPORTS,
    ...reports_stock_1.ABNORMAL_REPORTS,
    ...reports_ops_1.PROMO_REPORTS,
    ...reports_ops_1.MEMBER_REPORTS,
    ...reports_biz_1.PURCHASE_REPORTS,
    ...reports_biz_1.WHOLESALE_REPORTS,
    ...reports_biz_1.FINANCE_REPORTS,
];
let AnalysisService = class AnalysisService {
    db;
    map = new Map();
    constructor(db) {
        this.db = db;
        for (const r of ALL)
            this.map.set(r.key, r);
    }
    meta() {
        const groups = GROUP_ORDER.map((g) => ({
            group: g,
            items: ALL.filter((r) => r.group === g).map((r) => ({ key: r.key, name: r.name, desc: r.desc || '' })),
        })).filter((g) => g.items.length);
        return { groups, total: ALL.length };
    }
    titleOf(key) {
        return this.map.get(key)?.name || key;
    }
    today() {
        const d = new Date();
        const p = (x) => String(x).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }
    addDays(day, delta) {
        const t = new Date(day + 'T00:00:00');
        t.setDate(t.getDate() + delta);
        const p = (x) => String(x).padStart(2, '0');
        return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
    }
    scopeStore(sql, params, storeId) {
        if (storeId > 0)
            return { sql, params };
        const re = /([A-Za-z_]\w*\.)?store_id\s*=\s*\?/g;
        const next = [];
        let out = '';
        let last = 0;
        let pi = 0;
        let m;
        while ((m = re.exec(sql))) {
            for (const ch of sql.slice(last, m.index)) {
                out += ch;
                if (ch === '?')
                    next.push(params[pi++]);
            }
            const alias = m[1] || '';
            out += `${alias}store_id=IF(?=0, ${alias}store_id, ?)`;
            next.push(storeId, storeId);
            pi++;
            last = m.index + m[0].length;
        }
        for (const ch of sql.slice(last)) {
            out += ch;
            if (ch === '?')
                next.push(params[pi++]);
        }
        return { sql: out, params: next };
    }
    async execOne(def, q) {
        const today = this.today();
        const to = String(q.end || q.to || today).slice(0, 10);
        const from = String(q.start || q.from || this.addDays(to, -29)).slice(0, 10);
        const limit = Math.min(Math.max(Number(q.limit) || 200, 10), 1000);
        const days = Math.min(Math.max(Number(q.days) || 30, 1), 3650);
        const storeId = (0, context_1.currentStoreId)();
        const ctx = {
            storeId,
            from,
            to,
            keyword: String(q.keyword || '').trim(),
            limit,
            days,
            today,
            q: (sql, params) => {
                const s = this.scopeStore(sql, params || [], storeId);
                return this.db.query(s.sql, s.params);
            },
            one: (sql, params) => {
                const s = this.scopeStore(sql, params || [], storeId);
                return this.db.one(s.sql, s.params);
            },
        };
        const res = await def.run(ctx);
        return {
            key: def.key,
            name: def.name,
            group: def.group,
            desc: def.desc || '',
            from,
            to,
            storeId,
            allStores: storeId <= 0,
            cols: def.cols,
            rows: res.rows || [],
            totals: res.totals || [],
            count: (res.rows || []).length,
            limit,
        };
    }
    async run(key, q) {
        let k = String(key == null ? '' : key);
        while (k.startsWith('rc:'))
            k = k.slice(3);
        const def = this.map.get(k);
        if (!def)
            throw new common_1.NotFoundException('报表不存在：' + k);
        return this.execOne(def, q);
    }
    stamp() {
        const d = new Date();
        const p = (x) => String(x).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }
    hintOf(totals) {
        const miss = (totals || []).filter((t) => t && /未设/.test(String(t.label)));
        if (!miss.length)
            return '';
        return miss.map((t) => `${t.value} 个品项${t.label}`).join('；') + '，填了才会进表';
    }
    async health(q) {
        const started = Date.now();
        const today = this.today();
        const to = String(q?.end || q?.to || today).slice(0, 10);
        const from = String(q?.start || q?.from || this.addDays(to, -29)).slice(0, 10);
        const q2 = { ...(q || {}), start: from, end: to, limit: 200 };
        const items = [];
        for (const def of ALL) {
            const t0 = Date.now();
            try {
                const r = await this.execOne(def, q2);
                items.push({
                    key: def.key,
                    name: def.name,
                    group: def.group,
                    status: r.count > 0 ? 'ok' : 'empty',
                    count: r.count,
                    costMs: Date.now() - t0,
                    hint: this.hintOf(r.totals),
                });
            }
            catch (e) {
                items.push({
                    key: def.key,
                    name: def.name,
                    group: def.group,
                    status: 'error',
                    count: 0,
                    costMs: Date.now() - t0,
                    hint: String(e?.message || '执行失败').slice(0, 300),
                });
            }
        }
        return {
            checkedAt: this.stamp(),
            from,
            to,
            limit: 200,
            storeId: (0, context_1.currentStoreId)(),
            allStores: (0, context_1.currentStoreId)() <= 0,
            total: ALL.length,
            okCnt: items.filter((i) => i.status === 'ok').length,
            emptyCnt: items.filter((i) => i.status === 'empty').length,
            errCnt: items.filter((i) => i.status === 'error').length,
            costMs: Date.now() - started,
            items,
        };
    }
};
exports.AnalysisService = AnalysisService;
exports.AnalysisService = AnalysisService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], AnalysisService);
//# sourceMappingURL=analysis.service.js.map