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
exports.CodeService = void 0;
const common_1 = require("@nestjs/common");
const crypto_1 = require("crypto");
const db_1 = require("./db");
const result_1 = require("../common/result");
const datetime_1 = require("../common/datetime");
const DEFAULTS = {
    initLocked: false,
    initLockedAt: '',
    initLockedBy: '',
    category: { auto: true, concat: true, segLen: [2, 2, 2] },
    product: { auto: false, prefixType: 'category', prefix: '', prefixLen: 2, seqLen: 4, start: 1 },
    supplier: { auto: false, prefix: '', seqLen: 4 },
    customer: { auto: false, prefixType: 'fixed', prefix: '', prefixLen: 2, seqLen: 4 },
    member: { auto: true, mode: 'seq', prefix: '', storeCode: false, seqLen: 6 },
    memberCard: { mode: 'random', seqLen: 12 },
    costMethod: 'moving',
    categoryMaxLevel: 3,
};
const CONFIG_KEYS = [
    'init.locked', 'init.locked_at', 'init.locked_by',
    'code.category.auto', 'code.category.concat', 'code.category.seg_len',
    'code.product.auto', 'code.product.prefix_type', 'code.product.prefix', 'code.product.prefix_len', 'code.product.seq_len', 'code.product.start',
    'code.supplier.auto', 'code.supplier.prefix', 'code.supplier.seq_len',
    'code.customer.auto', 'code.customer.prefix_type', 'code.customer.prefix', 'code.customer.prefix_len', 'code.customer.seq_len',
    'code.member.auto', 'code.member.mode', 'code.member.prefix', 'code.member.store_code', 'code.member.seq_len',
    'code.membercard.mode', 'code.membercard.seq_len',
    'productCategoryMaxLevel',
    'cost_method',
];
const KIND_LABEL = {
    product: '商品编码', category: '类别编码', supplier: '供应商编码',
    customer: '客户编码', member_no: '会员号', member_card: '会员卡号',
};
const bool = (v, d) => (v === undefined || v === null || v === '' ? d : String(v) === 'true' || String(v) === '1');
const num = (v, d) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));
const pad = (n, len) => String(n).padStart(len, '0');
const randomDigits = (len) => {
    let s = '';
    for (let i = 0; i < len; i += 1)
        s += String((0, crypto_1.randomInt)(0, 10));
    return s;
};
const clean = (v) => String(v ?? '').replace(/[^0-9A-Za-z]/g, '');
let CodeService = class CodeService {
    db;
    constructor(db) {
        this.db = db;
    }
    async settings() {
        const rows = await this.db.query(`SELECT config_key, config_value FROM sys_config WHERE store_id=0 AND config_key IN (${CONFIG_KEYS.map(() => '?').join(',')})`, CONFIG_KEYS);
        const m = {};
        rows.forEach((r) => { m[r.config_key] = r.config_value; });
        const segLen = String(m['code.category.seg_len'] || '')
            .split(',').map((s) => Number(String(s).trim())).filter((n) => Number.isFinite(n) && n >= 1 && n <= 3);
        const pt = String(m['code.product.prefix_type'] || DEFAULTS.product.prefixType);
        const ct = String(m['code.customer.prefix_type'] || DEFAULTS.customer.prefixType);
        return {
            initLocked: bool(m['init.locked'], false),
            initLockedAt: String(m['init.locked_at'] || ''),
            initLockedBy: String(m['init.locked_by'] || ''),
            category: {
                auto: bool(m['code.category.auto'], DEFAULTS.category.auto),
                concat: bool(m['code.category.concat'], DEFAULTS.category.concat),
                segLen: segLen.length ? segLen : DEFAULTS.category.segLen,
            },
            product: {
                auto: bool(m['code.product.auto'], DEFAULTS.product.auto),
                prefixType: (['none', 'fixed', 'category', 'supplier'].includes(pt) ? pt : 'category'),
                prefix: String(m['code.product.prefix'] ?? ''),
                prefixLen: num(m['code.product.prefix_len'], DEFAULTS.product.prefixLen),
                seqLen: num(m['code.product.seq_len'], DEFAULTS.product.seqLen),
                start: num(m['code.product.start'], DEFAULTS.product.start),
            },
            supplier: {
                auto: bool(m['code.supplier.auto'], DEFAULTS.supplier.auto),
                prefix: String(m['code.supplier.prefix'] ?? ''),
                seqLen: num(m['code.supplier.seq_len'], DEFAULTS.supplier.seqLen),
            },
            customer: {
                auto: bool(m['code.customer.auto'], DEFAULTS.customer.auto),
                prefixType: (ct === 'area' ? 'area' : 'fixed'),
                prefix: String(m['code.customer.prefix'] ?? ''),
                prefixLen: num(m['code.customer.prefix_len'], DEFAULTS.customer.prefixLen),
                seqLen: num(m['code.customer.seq_len'], DEFAULTS.customer.seqLen),
            },
            member: {
                auto: bool(m['code.member.auto'], DEFAULTS.member.auto),
                mode: (String(m['code.member.mode'] || 'seq') === 'random' ? 'random' : 'seq'),
                prefix: String(m['code.member.prefix'] ?? ''),
                storeCode: bool(m['code.member.store_code'], DEFAULTS.member.storeCode),
                seqLen: num(m['code.member.seq_len'], DEFAULTS.member.seqLen),
            },
            memberCard: {
                mode: (String(m['code.membercard.mode'] || 'random') === 'seq' ? 'seq' : 'random'),
                seqLen: num(m['code.membercard.seq_len'], DEFAULTS.memberCard.seqLen),
            },
            categoryMaxLevel: num(m['productCategoryMaxLevel'], DEFAULTS.categoryMaxLevel),
            costMethod: String(m['cost_method'] || '') === 'batch' ? 'batch' : 'moving',
        };
    }
    async saveSettings(body, operator) {
        const old = await this.settings();
        const next = this.validate(body, old);
        if (old.initLocked)
            this.assertRelaxOnly(old, next);
        const rows = [
            ['code.category.auto', next.category.auto ? '1' : '0', '类别编码自动生成'],
            ['code.category.concat', next.category.concat ? '1' : '0', '子类编码拼接父类编码'],
            ['code.category.seg_len', next.category.segLen.join(','), '每级位数，逗号分隔'],
            ['code.product.auto', next.product.auto ? '1' : '0', '商品编码自动生成'],
            ['code.product.prefix_type', next.product.prefixType, '前缀来源：none/fixed/category/supplier'],
            ['code.product.prefix', next.product.prefix, '固定前缀值'],
            ['code.product.prefix_len', String(next.product.prefixLen), '取类别/供应商编码前N位'],
            ['code.product.seq_len', String(next.product.seqLen), '流水位数'],
            ['code.product.start', String(next.product.start), '起始序号'],
            ['code.supplier.auto', next.supplier.auto ? '1' : '0', '供应商编码自动生成'],
            ['code.supplier.prefix', next.supplier.prefix, '供应商编码固定前缀'],
            ['code.supplier.seq_len', String(next.supplier.seqLen), '供应商编码流水位数'],
            ['code.customer.auto', next.customer.auto ? '1' : '0', '批发客户编码自动生成'],
            ['code.customer.prefix_type', next.customer.prefixType, '前缀来源：fixed/area'],
            ['code.customer.prefix', next.customer.prefix, '批发客户编码固定前缀'],
            ['code.customer.prefix_len', String(next.customer.prefixLen), '取区域编码前N位'],
            ['code.customer.seq_len', String(next.customer.seqLen), '批发客户编码流水位数'],
            ['code.member.auto', next.member.auto ? '1' : '0', '会员号自动生成'],
            ['code.member.mode', next.member.mode, '生成方式：seq/random'],
            ['code.member.prefix', next.member.prefix, '会员号前缀（纯数字）'],
            ['code.member.store_code', next.member.storeCode ? '1' : '0', '会员号是否带门店码'],
            ['code.member.seq_len', String(next.member.seqLen), '会员号数字位数'],
            ['code.membercard.mode', next.memberCard.mode, '卡号生成方式：seq/random'],
            ['code.membercard.seq_len', String(next.memberCard.seqLen), '卡号位数'],
            ['cost_method', next.costMethod, '成本核算方式：batch 批次核算 / moving 移动加权平均'],
        ];
        for (const [k, v, r] of rows) {
            await this.put(k, v, r);
        }
        if (!old.initLocked && next.initLocked && operator) {
            await this.put('init.locked_by', operator, '锁定人');
        }
        if (old.costMethod !== 'batch' && next.costMethod === 'batch') {
            await this.seedOpeningBatches();
        }
        return this.settings();
    }
    async seedOpeningBatches() {
        const tag = `期初-${(0, datetime_1.todayYmd)().replace(/-/g, '')}`;
        await this.db.execute(`INSERT INTO inventory_batch
         (store_id, warehouse_id, product_id, batch_no, quantity, in_qty, amount, cost_price,
          production_date, expire_date, in_date, source_type, source_no, status)
       SELECT i.store_id, i.warehouse_id, i.product_id, ?,
              i.quantity, i.quantity, ROUND(i.quantity * i.cost_price, 2), i.cost_price,
              NULL, NULL, NOW(), 0, NULL, 1
         FROM inventory i
        WHERE i.quantity > 0
          AND NOT EXISTS (
            SELECT 1 FROM inventory_batch b
             WHERE b.store_id=i.store_id AND b.warehouse_id=i.warehouse_id AND b.product_id=i.product_id)`, [tag]);
    }
    async setLocked(locked, operator) {
        const cfg = await this.settings();
        if (locked === cfg.initLocked)
            return cfg;
        const now = new Date();
        const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1, 2)}-${pad(now.getDate(), 2)} ${pad(now.getHours(), 2)}:${pad(now.getMinutes(), 2)}:${pad(now.getSeconds(), 2)}`;
        await this.put('init.locked', locked ? '1' : '0', '编码规则是否已锁定');
        await this.put('init.locked_at', locked ? ts : '', '锁定时间');
        await this.put('init.locked_by', locked ? operator : '', '锁定人');
        await this.put('init.snapshot', locked ? JSON.stringify(cfg) : '', '锁定时的规则快照');
        return this.settings();
    }
    async next(kind, ctx = {}) {
        const cfg = await this.settings();
        const storeId = Number(ctx.storeId || 0);
        if (kind === 'category') {
            return this.db.transaction((tx) => this.nextCategory(tx, cfg, Number(ctx.categoryId || 0), storeId));
        }
        if (kind === 'member_no' && cfg.member.mode === 'random') {
            const len = this.clamp(cfg.member.seqLen, 4, 12);
            for (let i = 0; i < 200; i += 1) {
                const no = `${cfg.member.prefix}${randomDigits(len)}`;
                const dup = await this.db.one('SELECT id FROM member WHERE member_no=? AND is_deleted=0 LIMIT 1', [no]);
                if (!dup)
                    return no;
            }
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${KIND_LABEL[kind]}号段已用尽（随机 200 次仍重复），请加大位数`);
        }
        const plan = await this.plan(kind, cfg, ctx, storeId);
        return this.db.transaction((tx) => this.take(tx, kind, plan));
    }
    async samples(storeId = 0) {
        const sid = Number(storeId || 0);
        const cfg = await this.settings();
        const rootCat = await this.db.one('SELECT id FROM product_category WHERE parent_id=0 AND is_deleted=0 ORDER BY id LIMIT 1', []);
        const anyCat = rootCat?.id ? rootCat.id : Number((await this.db.one('SELECT id FROM product_category WHERE is_deleted=0 ORDER BY id LIMIT 1', []))?.id || 0);
        const sup = await this.db.one('SELECT id FROM supplier ORDER BY id LIMIT 1', []);
        const out = {};
        out.category = await this.preview('category', { categoryId: anyCat, storeId: sid }, 3);
        out.product = await this.preview('product', { categoryId: anyCat, supplierId: Number(sup?.id || 0), storeId: sid }, 3);
        out.supplier = await this.preview('supplier', { storeId: sid }, 3);
        out.customer = await this.preview('customer', { area: 'A001', storeId: sid }, 3);
        out.member_no = await this.preview('member_no', { storeId: sid }, 3);
        const cardLen = this.clamp(cfg.memberCard.seqLen, 8, 16);
        if (cfg.memberCard.mode === 'random') {
            out.member_card = Array.from({ length: 3 }, () => randomDigits(cardLen));
        }
        else {
            const cur = Number((await this.db.one('SELECT current FROM sys_code_seq WHERE kind=? AND scope_key=?', ['member_card', 'all']))?.current || 0);
            out.member_card = Array.from({ length: 3 }, (_, i) => pad(cur + i + 1, cardLen));
        }
        out.cost = [cfg.costMethod === 'batch' ? '批次核算' : '移动加权'];
        return out;
    }
    async preview(kind, ctx = {}, count = 3) {
        const cfg = await this.settings();
        const storeId = Number(ctx.storeId || 0);
        const n = Math.min(10, Math.max(1, Number(count) || 3));
        if (kind === 'category') {
            const parentId = Number(ctx.categoryId || 0);
            const parent = parentId ? await this.categoryPath(parentId, storeId) : null;
            const depth = parent ? parent.depth + 1 : 0;
            const seg = this.segAt(cfg, depth);
            const prefix = cfg.category.concat ? String(parent?.code || '') : '';
            const scope = `cat:${(cfg.category.concat ? String(parent?.code || '') : '') || 'root'}`;
            const cur = Number((await this.db.one('SELECT current FROM sys_code_seq WHERE kind=? AND scope_key=?', ['category', scope]))?.current || 0);
            return Array.from({ length: n }, (_, i) => `${prefix}${pad(cur + i + 1, seg)}`);
        }
        if (kind === 'member_no' && cfg.member.mode === 'random') {
            const len = this.clamp(cfg.member.seqLen, 4, 12);
            return Array.from({ length: n }, () => `${cfg.member.prefix}${randomDigits(len)}`);
        }
        const plan = await this.plan(kind, cfg, ctx, storeId);
        const cur = Number((await this.db.one('SELECT current FROM sys_code_seq WHERE kind=? AND scope_key=?', [kind, plan.scopeKey]))?.current || 0);
        const from = Math.max(cur + 1, plan.start);
        return Array.from({ length: n }, (_, i) => `${plan.prefix}${pad(from + i, plan.seqLen)}`);
    }
    async plan(kind, cfg, ctx, storeId) {
        if (kind === 'product') {
            const c = cfg.product;
            let prefix = '';
            if (c.prefixType === 'fixed') {
                prefix = clean(c.prefix);
            }
            else if (c.prefixType === 'category' && ctx.categoryId) {
                const cat = await this.db.one('SELECT code FROM product_category WHERE id=? LIMIT 1', [Number(ctx.categoryId)]);
                prefix = clean(cat?.code).slice(0, this.clamp(c.prefixLen, 1, 6));
            }
            else if (c.prefixType === 'supplier' && ctx.supplierId) {
                const sup = await this.db.one('SELECT code FROM supplier WHERE id=? LIMIT 1', [Number(ctx.supplierId)]);
                prefix = clean(sup?.code).slice(0, this.clamp(c.prefixLen, 1, 6));
            }
            return {
                prefix,
                seqLen: this.clamp(c.seqLen, 3, 8),
                start: Math.max(1, Number(c.start) || 1),
                scopeKey: `p:${prefix || 'all'}`,
                uniqSql: 'SELECT id FROM product WHERE sku=? AND is_deleted=0 LIMIT 1',
            };
        }
        if (kind === 'supplier') {
            const c = cfg.supplier;
            return {
                prefix: clean(c.prefix),
                seqLen: this.clamp(c.seqLen, 3, 8),
                start: 1,
                scopeKey: 'all',
                uniqSql: 'SELECT id FROM supplier WHERE code=? LIMIT 1',
            };
        }
        if (kind === 'customer') {
            const c = cfg.customer;
            const prefix = c.prefixType === 'area'
                ? clean(ctx.area).slice(0, this.clamp(c.prefixLen, 1, 6))
                : clean(c.prefix);
            return {
                prefix,
                seqLen: this.clamp(c.seqLen, 3, 8),
                start: 1,
                scopeKey: `a:${prefix || 'all'}`,
                uniqSql: 'SELECT id FROM wholesale_customer WHERE code=? LIMIT 1',
            };
        }
        const c = cfg.member;
        const prefix = clean(c.prefix);
        return {
            prefix,
            seqLen: this.clamp(c.seqLen, 4, 12),
            start: 1,
            scopeKey: 'all',
            uniqSql: 'SELECT id FROM member WHERE member_no=? AND is_deleted=0 LIMIT 1',
        };
    }
    async take(tx, kind, plan) {
        await tx.execute('INSERT IGNORE INTO sys_code_seq (kind,scope_key,current) VALUES (?,?,0)', [kind, plan.scopeKey]);
        const row = await tx.one('SELECT current FROM sys_code_seq WHERE kind=? AND scope_key=? FOR UPDATE', [kind, plan.scopeKey]);
        let cur = Number(row?.current || 0);
        for (let i = 0; i < 200; i += 1) {
            const seq = cur + 1 < plan.start ? plan.start : cur + 1;
            if (String(seq).length > plan.seqLen) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${KIND_LABEL[kind]}号段已用尽（超过 ${plan.seqLen} 位），请加大流水位数`);
            }
            const candidate = `${plan.prefix}${pad(seq, plan.seqLen)}`;
            const dup = plan.uniqParams
                ? await tx.one(plan.uniqSql, [candidate, ...plan.uniqParams])
                : await tx.one(plan.uniqSql, [candidate]);
            cur = seq;
            if (dup)
                continue;
            await tx.execute('UPDATE sys_code_seq SET current=? WHERE kind=? AND scope_key=?', [seq, kind, plan.scopeKey]);
            return candidate;
        }
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${KIND_LABEL[kind]}连续 200 个号都被占用，请检查编码规则或加大位数`);
    }
    async nextCategory(tx, cfg, parentId, storeId) {
        let parentCode = '';
        let depth = 0;
        if (parentId) {
            const path = await this.categoryPath(parentId, storeId);
            if (!path)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '上级类别不存在');
            parentCode = path.code || (await this.assignCategoryCode(tx, cfg, parentId, storeId));
            depth = path.depth + 1;
        }
        const seg = this.segAt(cfg, depth);
        const prefix = cfg.category.concat ? parentCode : '';
        const scope = `cat:${prefix || 'root'}`;
        await tx.execute('INSERT IGNORE INTO sys_code_seq (kind,scope_key,current) VALUES (?,?,0)', ['category', scope]);
        const row = await tx.one('SELECT current FROM sys_code_seq WHERE kind=? AND scope_key=? FOR UPDATE', ['category', scope]);
        const maxSeq = Number('9'.repeat(seg));
        let cur = Number(row?.current || 0);
        for (let i = 0; i < 200; i += 1) {
            cur += 1;
            if (cur > maxSeq) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `本级类别号已用尽（每级 ${seg} 位，最多 ${maxSeq} 个），请加大每级位数`);
            }
            const candidate = `${prefix}${pad(cur, seg)}`;
            const dup = await tx.one('SELECT id FROM product_category WHERE code=? AND is_deleted=0 LIMIT 1', [candidate]);
            if (dup)
                continue;
            await tx.execute('UPDATE sys_code_seq SET current=? WHERE kind=? AND scope_key=?', [cur, 'category', scope]);
            return candidate;
        }
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别编码连续 200 个被占用，请加大每级位数');
    }
    async assignCategoryCode(tx, cfg, id, storeId) {
        const row = await tx.one('SELECT id, parent_id, code FROM product_category WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别不存在');
        if (row.code)
            return String(row.code);
        const parentId = Number(row.parent_id || 0);
        let parentCode = '';
        let depth = 0;
        if (parentId) {
            const path = await this.categoryPath(parentId, storeId);
            parentCode = path?.code || (await this.assignCategoryCode(tx, cfg, parentId, storeId));
            depth = (path?.depth ?? 0) + 1;
        }
        const seg = this.segAt(cfg, depth);
        const prefix = cfg.category.concat ? parentCode : '';
        const scope = `cat:${prefix || 'root'}`;
        await tx.execute('INSERT IGNORE INTO sys_code_seq (kind,scope_key,current) VALUES (?,?,0)', ['category', scope]);
        const cur = await tx.one('SELECT current FROM sys_code_seq WHERE kind=? AND scope_key=? FOR UPDATE', ['category', scope]);
        const maxSeq = Number('9'.repeat(seg));
        let seq = Number(cur?.current || 0);
        for (let i = 0; i < 200; i += 1) {
            seq += 1;
            if (seq > maxSeq)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别编码发号失败：号段已用尽，请加大每级位数');
            const candidate = `${prefix}${pad(seq, seg)}`;
            const dup = await tx.one('SELECT id FROM product_category WHERE code=? AND is_deleted=0 LIMIT 1', [candidate]);
            if (dup)
                continue;
            await tx.execute('UPDATE sys_code_seq SET current=? WHERE kind=? AND scope_key=?', [seq, 'category', scope]);
            await tx.execute('UPDATE product_category SET code=? WHERE id=?', [candidate, id]);
            return candidate;
        }
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别编码发号失败，请加大每级位数');
    }
    segAt(cfg, depth) {
        const idx = Math.min(Math.max(0, depth), cfg.category.segLen.length - 1);
        return this.clamp(cfg.category.segLen[idx] ?? 2, 1, 3);
    }
    async categoryPath(id, _storeId) {
        const self = await this.db.one('SELECT id, parent_id, code FROM product_category WHERE id=? AND is_deleted=0', [id]);
        if (!self)
            return null;
        let depth = 0;
        let cur = Number(self.parent_id || 0);
        while (cur && depth < 10) {
            const p = await this.db.one('SELECT id, parent_id FROM product_category WHERE id=?', [cur]);
            if (!p)
                break;
            depth += 1;
            cur = Number(p.parent_id || 0);
        }
        return { code: String(self.code || ''), depth };
    }
    async put(key, value, remark) {
        await this.db.execute('INSERT INTO sys_config (store_id,config_key,config_value,remark) VALUES (0,?,?,?) ON DUPLICATE KEY UPDATE config_value=VALUES(config_value), remark=VALUES(remark)', [key, value, remark]);
    }
    validate(body, old) {
        const out = JSON.parse(JSON.stringify(old));
        const b = body || {};
        const segRaw = b?.category?.segLen;
        if (segRaw !== undefined) {
            const arr = (Array.isArray(segRaw) ? segRaw : String(segRaw).split(','))
                .map((s) => Number(String(s).trim())).filter((n) => Number.isFinite(n));
            if (arr.length < 2 || arr.length > 5)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别级数只能是 2~5 级');
            arr.forEach((n) => {
                if (n < 1 || n > 3)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '每级类别位数只能是 1~3 位');
            });
            if (arr.reduce((a, c) => a + c, 0) > 15)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别编码总长度不能超过 15 位');
            out.category.segLen = arr;
        }
        if (b?.category?.concat !== undefined)
            out.category.concat = !!b.category.concat;
        if (b?.category?.auto !== undefined)
            out.category.auto = !!b.category.auto;
        if (b?.product) {
            const p = b.product;
            if (p.auto !== undefined)
                out.product.auto = !!p.auto;
            if (p.prefixType !== undefined) {
                if (!['none', 'fixed', 'category', 'supplier'].includes(p.prefixType))
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '商品编码前缀来源不合法');
                out.product.prefixType = p.prefixType;
            }
            if (p.prefix !== undefined)
                out.product.prefix = clean(p.prefix);
            if (p.prefixLen !== undefined) {
                const n = Number(p.prefixLen);
                if (!Number.isFinite(n) || n < 1 || n > 6)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '取上级编码位数只能是 1~6 位');
                out.product.prefixLen = n;
            }
            if (p.seqLen !== undefined) {
                const n = Number(p.seqLen);
                if (!Number.isFinite(n) || n < 3 || n > 8)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '商品编码流水位数只能是 3~8 位');
                out.product.seqLen = n;
            }
            if (p.start !== undefined)
                out.product.start = Math.max(1, Number(p.start) || 1);
            const fixedLen = out.product.prefixType === 'fixed' ? out.product.prefix.length
                : out.product.prefixType === 'none' ? 0 : out.product.prefixLen;
            if (fixedLen + out.product.seqLen > 20)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '商品编码长度不要超过 20 位（前缀 + 流水）');
        }
        if (b?.supplier) {
            if (b.supplier.auto !== undefined)
                out.supplier.auto = !!b.supplier.auto;
            if (b.supplier.prefix !== undefined)
                out.supplier.prefix = clean(b.supplier.prefix);
            if (b.supplier.seqLen !== undefined) {
                const n = Number(b.supplier.seqLen);
                if (!Number.isFinite(n) || n < 3 || n > 8)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '供应商编码流水位数只能是 3~8 位');
                out.supplier.seqLen = n;
            }
        }
        if (b?.customer) {
            if (b.customer.auto !== undefined)
                out.customer.auto = !!b.customer.auto;
            if (b.customer.prefixType !== undefined)
                out.customer.prefixType = b.customer.prefixType === 'area' ? 'area' : 'fixed';
            if (b.customer.prefix !== undefined)
                out.customer.prefix = clean(b.customer.prefix);
            if (b.customer.prefixLen !== undefined)
                out.customer.prefixLen = this.clamp(Number(b.customer.prefixLen), 1, 6);
            if (b.customer.seqLen !== undefined)
                out.customer.seqLen = this.clamp(Number(b.customer.seqLen), 3, 8);
        }
        if (b?.member) {
            if (b.member.auto !== undefined)
                out.member.auto = !!b.member.auto;
            if (b.member.mode !== undefined)
                out.member.mode = b.member.mode === 'random' ? 'random' : 'seq';
            if (b.member.prefix !== undefined) {
                const v = String(b.member.prefix || '');
                if (!/^\d*$/.test(v))
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '会员号只允许纯数字（不带字母）');
                out.member.prefix = v;
            }
            if (b.member.storeCode !== undefined)
                out.member.storeCode = !!b.member.storeCode;
            if (b.member.seqLen !== undefined)
                out.member.seqLen = this.clamp(Number(b.member.seqLen), 4, 12);
        }
        if (b?.memberCard) {
            if (b.memberCard.mode !== undefined)
                out.memberCard.mode = b.memberCard.mode === 'seq' ? 'seq' : 'random';
            if (b.memberCard.seqLen !== undefined)
                out.memberCard.seqLen = this.clamp(Number(b.memberCard.seqLen), 8, 16);
        }
        if (b.costMethod !== undefined)
            out.costMethod = b.costMethod === 'batch' ? 'batch' : 'moving';
        return out;
    }
    assertRelaxOnly(old, next) {
        const deny = (msg) => { throw new result_1.BizException(result_1.Code.PARAM_ERROR, msg); };
        if (old.product.prefixType !== next.product.prefixType)
            deny('编码规则已锁定：商品编码前缀来源不允许修改');
        if (old.product.prefix !== next.product.prefix)
            deny('编码规则已锁定：商品编码固定前缀不允许修改');
        if (old.product.prefixLen !== next.product.prefixLen)
            deny('编码规则已锁定：取上级编码的位数不允许修改');
        if (next.product.seqLen < old.product.seqLen)
            deny('编码规则已锁定：流水位数只能加长，不能缩短');
        if (next.category.segLen.length < old.category.segLen.length)
            deny('编码规则已锁定：类别级数只能增加，不能减少');
        old.category.segLen.forEach((n, i) => {
            const m = next.category.segLen[i];
            if (m !== undefined && m < n)
                deny('编码规则已锁定：每级类别位数只能加长，不能缩短');
        });
        if (next.supplier.seqLen < old.supplier.seqLen)
            deny('编码规则已锁定：供应商编码位数只能加长');
        if (next.member.seqLen < old.member.seqLen)
            deny('编码规则已锁定：会员号位数只能加长');
        if (next.customer.seqLen < old.customer.seqLen)
            deny('编码规则已锁定：客户编码位数只能加长');
    }
    clamp(n, min, max) {
        const v = Number.isFinite(Number(n)) ? Number(n) : min;
        return Math.min(max, Math.max(min, Math.round(v)));
    }
};
exports.CodeService = CodeService;
exports.CodeService = CodeService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], CodeService);
//# sourceMappingURL=code.js.map