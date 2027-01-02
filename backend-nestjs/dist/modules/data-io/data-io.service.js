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
exports.DataIoService = void 0;
const common_1 = require("@nestjs/common");
const bcrypt = __importStar(require("bcryptjs"));
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const csv_util_1 = require("./csv.util");
const data_io_defs_1 = require("./data-io.defs");
const code_1 = require("../../infra/code");
function fOf(t, key) {
    return t.fields.find((f) => f.key === key) || { key, title: key };
}
let DataIoService = class DataIoService {
    db;
    codes;
    constructor(db, codes) {
        this.db = db;
        this.codes = codes;
    }
    listTypes() {
        return data_io_defs_1.DATA_IO_TYPES.map((t) => ({
            key: t.key, name: t.name, unique: t.unique,
            fields: t.fields.map((f) => ({
                title: f.title, required: !!f.required, type: f.type || 'text',
                sample: f.sample || '', note: f.note || '',
                options: f.enumMap ? Object.keys(f.enumMap) : null,
            })),
        }));
    }
    template(key) {
        const t = (0, data_io_defs_1.findType)(key);
        (0, context_1.requirePerm)(t.perm);
        return {
            filename: `${t.name}-导入模板.csv`,
            content: (0, csv_util_1.toCsv)([t.fields.map((f) => f.title + (f.required ? '*' : ''))]),
        };
    }
    async exportData(key, query) {
        const t = (0, data_io_defs_1.findType)(key);
        (0, context_1.requirePerm)(t.perm);
        const rows = await this.exportRows(t, query || {});
        return {
            filename: `${t.name}-${this.stamp()}.csv`,
            content: (0, csv_util_1.toCsv)([t.fields.map((f) => f.title), ...rows]),
            count: rows.length,
        };
    }
    stamp() {
        const d = new Date();
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}`;
    }
    async exportRows(t, q) {
        const storeId = (0, context_1.currentStoreId)();
        const kw = String(q.keyword || '').trim();
        if (t.key === 'products') {
            const where = ["p.is_deleted=0", "(p.store_id=? OR p.store_id=0)"];
            const params = [storeId];
            if (kw) {
                where.push('(p.name LIKE ? OR p.barcode LIKE ? OR p.sku LIKE ?)');
                params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`);
            }
            if (q.categoryId) {
                where.push('p.category_id=?');
                params.push(Number(q.categoryId));
            }
            if (q.brandId) {
                where.push('p.brand_id=?');
                params.push(Number(q.brandId));
            }
            if (q.supplierId) {
                where.push('p.supplier_id=?');
                params.push(Number(q.supplierId));
            }
            const list = await this.db.query(`SELECT p.*, c.name category_name, b.name brand_name, s.name supplier_name, u.name unit_name
           FROM product p
           LEFT JOIN product_category c ON c.id=p.category_id
           LEFT JOIN brand b ON b.id=p.brand_id
           LEFT JOIN supplier s ON s.id=p.supplier_id
           LEFT JOIN product_unit u ON u.id=p.unit_id
          WHERE ${where.join(' AND ')} ORDER BY p.id`, params);
            return list.map((r) => [
                r.sku, r.barcode, r.name, r.spec, r.category_name, r.brand_name, r.supplier_name, r.unit_name,
                this.numOut(r.sale_price), this.numOut(r.member_price), this.numOut(r.cost_price),
                this.numOut(r.purchase_factor ?? 1), this.numOut(r.delivery_factor ?? 1), this.numOut(r.wholesale_factor ?? 1), r.shelf_life_days ?? '',
                r.is_weigh ? '是' : '否', (0, data_io_defs_1.enumLabel)(fOf(t, 'status'), r.status), r.mnemonic, r.remark1,
            ]);
        }
        if (t.key === 'categories') {
            const list = await this.db.query(`SELECT c.*, p.name parent_name FROM product_category c
           LEFT JOIN product_category p ON p.id=c.parent_id
          WHERE c.is_deleted=0 AND (c.store_id=? OR c.store_id=0)
          ORDER BY c.sort, c.id`, [storeId]);
            return list.map((r) => [r.code, r.name, r.parent_name, r.sort, (0, data_io_defs_1.enumLabel)(fOf(t, 'status'), r.status)]);
        }
        if (t.key === 'brands') {
            const list = await this.db.query('SELECT * FROM brand ORDER BY id');
            return list.map((r) => [r.code, r.name, (0, data_io_defs_1.enumLabel)(fOf(t, 'status'), r.status)]);
        }
        if (t.key === 'units') {
            const list = await this.db.query('SELECT * FROM product_unit ORDER BY id');
            return list.map((r) => [r.name]);
        }
        if (t.key === 'suppliers') {
            const where = ['(store_id=? OR store_id=0)'];
            const params = [storeId];
            if (kw) {
                where.push('(name LIKE ? OR code LIKE ?)');
                params.push(`%${kw}%`, `%${kw}%`);
            }
            const list = await this.db.query(`SELECT * FROM supplier WHERE ${where.join(' AND ')} ORDER BY id`, params);
            return list.map((r) => [
                r.code, r.name, (0, data_io_defs_1.enumLabel)(fOf(t, 'supplierType'), r.supplier_type), r.contact, r.phone,
                (0, data_io_defs_1.enumLabel)(fOf(t, 'settlementType'), r.settlement_type), r.address, r.mnemonic, (0, data_io_defs_1.enumLabel)(fOf(t, 'status'), r.status),
            ]);
        }
        if (t.key === 'members') {
            const where = ['m.is_deleted=0', '(m.store_id=? OR m.store_id=0)'];
            const params = [storeId];
            if (kw) {
                where.push('(m.name LIKE ? OR m.phone LIKE ?)');
                params.push(`%${kw}%`, `%${kw}%`);
            }
            const list = await this.db.query(`SELECT m.*, l.name level_name FROM member m LEFT JOIN member_level l ON l.id=m.level_id
          WHERE ${where.join(' AND ')} ORDER BY m.id`, params);
            return list.map((r) => [
                r.member_no, r.name, r.phone, (0, data_io_defs_1.enumLabel)(fOf(t, 'gender'), r.gender),
                r.birthday ? this.dateOut(r.birthday) : '', r.card_no, r.level_name, (0, data_io_defs_1.enumLabel)(fOf(t, 'status'), r.status),
            ]);
        }
        if (t.key === 'wholesale') {
            const where = ['w.is_deleted=0', '(w.store_id=? OR w.store_id=0)'];
            const params = [storeId];
            if (kw) {
                where.push('(w.name LIKE ? OR w.code LIKE ? OR w.phone LIKE ?)');
                params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`);
            }
            const list = await this.db.query(`SELECT w.*, l.name level_name2 FROM wholesale_customer w LEFT JOIN wholesale_level l ON l.id=w.level_id
          WHERE ${where.join(' AND ')} ORDER BY w.id`, params);
            return list.map((r) => [
                r.code, r.name, r.level_name2 || r.level, r.area, r.contact, r.phone, r.address, r.remark,
                (0, data_io_defs_1.enumLabel)(fOf(t, 'status'), r.status),
            ]);
        }
        if (t.key === 'warehouses') {
            const where = ['w.is_deleted=0'];
            const params = [];
            if (kw) {
                where.push('(w.name LIKE ? OR w.code LIKE ?)');
                params.push(`%${kw}%`, `%${kw}%`);
            }
            const list = await this.db.query(`SELECT w.*, s.name store_name FROM warehouse w LEFT JOIN store s ON s.id=w.store_id
          WHERE ${where.join(' AND ')} ORDER BY w.id`, params);
            return list.map((r) => [
                r.code, r.name, r.store_name, r.category, this.numOut(r.area), r.manager, r.phone, r.address,
                r.is_default ? '是' : '否', (0, data_io_defs_1.enumLabel)(fOf(t, 'status'), r.status),
            ]);
        }
        if (t.key === 'stores') {
            const where = ['s.is_deleted=0'];
            const params = [];
            if (kw) {
                where.push('(s.name LIKE ? OR s.code LIKE ?)');
                params.push(`%${kw}%`, `%${kw}%`);
            }
            const list = await this.db.query(`SELECT * FROM store s WHERE ${where.join(' AND ')} ORDER BY s.code`, params);
            return list.map((r) => [
                r.code, r.name, r.region, r.category, r.property, r.phone, r.address, r.supervisor, r.mnemonic,
                (0, data_io_defs_1.enumLabel)(fOf(t, 'status'), r.status),
            ]);
        }
        const where = ['u.is_deleted=0'];
        const params = [];
        if (kw) {
            where.push('(u.username LIKE ? OR u.real_name LIKE ?)');
            params.push(`%${kw}%`, `%${kw}%`);
        }
        const list = await this.db.query(`SELECT u.*, s.name store_name FROM sys_user u LEFT JOIN store s ON s.id=u.store_id
        WHERE ${where.join(' AND ')} ORDER BY u.id`, params);
        return list.map((r) => [
            r.username, r.real_name, '', r.phone, r.store_name,
            (0, data_io_defs_1.enumLabel)(fOf(t, 'userType'), r.user_type), (0, data_io_defs_1.enumLabel)(fOf(t, 'status'), r.status),
        ]);
    }
    async check(key, content) {
        const t = (0, data_io_defs_1.findType)(key);
        (0, context_1.requirePerm)(t.perm);
        const { rows, errors, dataRows } = await this.parse(t, content);
        return {
            type: t.key, typeName: t.name,
            total: dataRows,
            validCount: rows.length,
            errorCount: errors.length,
            errorRows: new Set(errors.map((e) => e.row)).size,
            errors: errors.slice(0, 100),
            preview: rows.slice(0, 8).map((r) => ({ row: r.row, label: r.label })),
        };
    }
    async importData(key, content) {
        const t = (0, data_io_defs_1.findType)(key);
        (0, context_1.requirePerm)(t.perm);
        const { rows, errors } = await this.parse(t, content);
        if (!rows.length) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, errors.length ? '没有可导入的有效数据，请先修正错误' : '文件里没有数据行');
        }
        let created = 0, updated = 0;
        const fail = [];
        for (const r of rows) {
            try {
                const isUpdate = await this.saveRow(t, r.values);
                if (isUpdate)
                    updated += 1;
                else
                    created += 1;
            }
            catch (e) {
                fail.push({ row: r.row, column: '', message: e?.message || '保存失败' });
            }
        }
        return {
            type: t.key, typeName: t.name,
            created, updated, failed: fail.length,
            skipInvalid: new Set(errors.map((e) => e.row)).size,
            errors: [...errors, ...fail].slice(0, 100),
            totalErrors: errors.length + fail.length,
        };
    }
    async parse(t, content) {
        const grid = (0, csv_util_1.parseCsv)(content);
        if (!grid.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '文件内容为空');
        if (grid.length < 2)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '只有表头，没有数据行');
        const header = grid[0].map((h) => (0, csv_util_1.normHeader)(h));
        const idx = {};
        t.fields.forEach((f) => {
            const i = header.findIndex((h) => h === (0, csv_util_1.normHeader)(f.title));
            if (i >= 0)
                idx[f.key] = i;
        });
        const missing = t.fields.filter((f) => f.required && idx[f.key] == null).map((f) => f.title);
        if (missing.length) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `表头缺少必填列：${missing.join('、')}，请用下载的模板填写`);
        }
        const dicts = await this.loadDicts(t);
        const errors = [];
        const rows = [];
        const seen = new Map();
        let dataRows = 0;
        for (let r = 1; r < grid.length; r += 1) {
            const line = grid[r];
            const rowNo = r + 1;
            if (!line || line.every((c) => String(c).trim() === ''))
                continue;
            dataRows += 1;
            const values = {};
            let bad = false;
            for (const f of t.fields) {
                const raw = idx[f.key] == null ? '' : String(line[idx[f.key]] ?? '').trim();
                const res = this.parseField(f, raw, dicts);
                if (res.error) {
                    errors.push({ row: rowNo, column: f.title, message: res.error });
                    bad = true;
                }
                else
                    values[f.key] = res.value;
            }
            if (bad)
                continue;
            if (t.key === 'stores' && values.code != null && !/^\d{3}$/.test(String(values.code))) {
                errors.push({ row: rowNo, column: '门店编码', message: '必须是 3 位数字，总部固定 000，门店 001~999' });
                continue;
            }
            const uk = t.unique.map((k) => String(values[k] ?? '')).join('|');
            if (t.unique.length && uk.replace(/\|/g, '')) {
                const prev = seen.get(uk);
                if (prev) {
                    errors.push({ row: rowNo, column: t.fields.find((f) => f.key === t.unique[0])?.title || '', message: `与第 ${prev} 行重复` });
                    continue;
                }
                seen.set(uk, rowNo);
            }
            rows.push({ row: rowNo, values, label: this.label(t, values) });
        }
        return { rows, errors, dataRows };
    }
    label(t, v) {
        if (t.key === 'products')
            return `${v.name}（${v.barcode}）`;
        if (t.key === 'users')
            return `${v.realName}（${v.username}）`;
        if (t.key === 'categories')
            return v.parentName ? `${v.parentName} / ${v.name}` : v.name;
        return v.name || v.code || '';
    }
    parseField(f, raw, dicts) {
        if (!raw) {
            if (f.required)
                return { error: '不能为空' };
            if (f.type === 'enum' && f.enumMap)
                return { value: this.defaultStatus(f) };
            return { value: null };
        }
        if (f.max && raw.length > f.max)
            return { error: `长度超过 ${f.max} 个字符` };
        switch (f.type) {
            case 'int':
            case 'num': {
                const s = raw.replace(/[¥￥,\s]/g, '');
                const n = Number(s);
                if (!Number.isFinite(n))
                    return { error: `「${raw}」不是有效数字` };
                if (n < 0)
                    return { error: '不能为负数' };
                if (f.type === 'int' && !Number.isInteger(n))
                    return { error: '必须是整数' };
                return { value: n };
            }
            case 'date': {
                const m = raw.match(/^(\d{4})[-/年.]?(\d{1,2})[-/月.]?(\d{1,2})/);
                if (!m)
                    return { error: `日期格式应为 1990-05-20，收到「${raw}」` };
                const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
                if (mo < 1 || mo > 12 || d < 1 || d > 31)
                    return { error: `日期不合法「${raw}」` };
                const p = (n) => String(n).padStart(2, '0');
                return { value: `${y}-${p(mo)}-${p(d)}` };
            }
            case 'bool': {
                const yes = ['是', '1', 'y', 'yes', 'true', '有'];
                const no = ['否', '0', 'n', 'no', 'false', '无'];
                const s = raw.toLowerCase();
                if (yes.includes(s))
                    return { value: 1 };
                if (no.includes(s))
                    return { value: 0 };
                return { error: `请填「是」或「否」，收到「${raw}」` };
            }
            case 'enum': {
                const map = f.enumMap || {};
                if (map[raw] != null)
                    return { value: map[raw] };
                const hit = Object.entries(map).find(([, v]) => String(v) === raw);
                if (hit)
                    return { value: hit[1] };
                return { error: `只能是：${Object.keys(map).join(' / ')}` };
            }
            default: {
                if (f.ref) {
                    const key = raw.toLowerCase();
                    const id = dicts[f.ref]?.get(key);
                    if (id == null) {
                        return { error: `找不到${this.refName(f.ref)}「${raw}」，请先在对应档案里建好` };
                    }
                    return { value: { id, raw } };
                }
                return { value: raw };
            }
        }
    }
    defaultStatus(f) {
        const map = f.enumMap || {};
        if (map['启用'] != null)
            return map['启用'];
        if (map['正常'] != null)
            return map['正常'];
        return Object.values(map)[0];
    }
    refName(k) {
        return { category: '类别', brand: '品牌', supplier: '供应商', unit: '单位', memberLevel: '会员等级', wholesaleLevel: '批发等级', store: '门店' }[k];
    }
    async loadDicts(t) {
        const need = new Set();
        t.fields.forEach((f) => { if (f.ref)
            need.add(f.ref); });
        const storeId = (0, context_1.currentStoreId)();
        const out = {};
        if (need.has('category')) {
            const list = await this.db.query('SELECT id,code,name FROM product_category WHERE is_deleted=0 AND (store_id=? OR store_id=0)', [storeId]);
            out.category = this.toDict(list);
        }
        if (need.has('brand')) {
            out.brand = this.toDict(await this.db.query('SELECT id,code,name FROM brand'));
        }
        if (need.has('supplier')) {
            out.supplier = this.toDict(await this.db.query('SELECT id,code,name FROM supplier WHERE (store_id=? OR store_id=0)', [storeId]));
        }
        if (need.has('unit')) {
            out.unit = this.toDict(await this.db.query('SELECT id,name FROM product_unit'));
        }
        if (need.has('memberLevel')) {
            out.memberLevel = this.toDict(await this.db.query('SELECT id,name FROM member_level'));
        }
        if (need.has('wholesaleLevel')) {
            out.wholesaleLevel = this.toDict(await this.db.query('SELECT id,name FROM wholesale_level'));
        }
        if (need.has('store')) {
            out.store = this.toDict(await this.db.query('SELECT id,code,name FROM store WHERE is_deleted=0'));
        }
        return out;
    }
    toDict(list) {
        const m = new Map();
        for (const r of list) {
            if (r.name)
                m.set(String(r.name).trim().toLowerCase(), Number(r.id));
            if (r.code)
                m.set(String(r.code).trim().toLowerCase(), Number(r.id));
        }
        return m;
    }
    async saveRow(t, v) {
        const storeId = (0, context_1.currentStoreId)();
        switch (t.key) {
            case 'products': return this.saveProduct(v, storeId);
            case 'categories': return this.saveCategory(v, storeId);
            case 'brands': return this.saveBrand(v);
            case 'units': return this.saveUnit(v);
            case 'suppliers': return this.saveSupplier(v, storeId);
            case 'members': return this.saveMember(v, storeId);
            case 'wholesale': return this.saveWholesale(v, storeId);
            case 'warehouses': return this.saveWarehouse(v, storeId);
            case 'stores': return this.saveStore(v);
            default: return this.saveUser(v);
        }
    }
    async saveProduct(v, storeId) {
        const exist = await this.db.one('SELECT id FROM product WHERE barcode=? AND is_deleted=0 LIMIT 1', [v.barcode]);
        const data = {
            name: v.name,
            spec: v.spec || null,
            category_id: v.categoryName?.id ?? null,
            brand_id: v.brandName?.id ?? null,
            supplier_id: v.supplierName?.id ?? null,
            unit_id: v.unitName?.id ?? null,
            sale_price: v.salePrice ?? 0,
            member_price: v.memberPrice ?? null,
            cost_price: v.costPrice ?? 0,
            purchase_factor: v.purchaseFactor ?? 1,
            delivery_factor: v.deliveryFactor ?? 1,
            wholesale_factor: v.wholesaleFactor ?? 1,
            shelf_life_days: v.shelfLifeDays ?? null,
            is_weigh: v.isWeigh ?? 0,
            status: v.status ?? 2,
            mnemonic: v.mnemonic || null,
            remark1: v.remark || null,
        };
        if (exist) {
            await this.db.execute(`UPDATE product SET ${Object.keys(data).map((k) => `${k}=?`).join(', ')}, updated_at=NOW() WHERE id=?`, [...Object.values(data), exist.id]);
            return true;
        }
        if (!data.unit_id) {
            const unit = await this.db.one("SELECT id FROM product_unit WHERE name='个' LIMIT 1");
            if (unit)
                data.unit_id = unit.id;
        }
        await this.db.insert('product', {
            store_id: storeId,
            sku: v.sku || (await this.genSku()),
            barcode: v.barcode,
            ...data,
            is_deleted: 0,
        });
        return false;
    }
    async genSku() {
        for (let i = 0; i < 20; i += 1) {
            const sku = 'SK' + String(Date.now()).slice(-8) + String(Math.floor(Math.random() * 100)).padStart(2, '0');
            const dup = await this.db.one('SELECT id FROM product WHERE sku=? LIMIT 1', [sku]);
            if (!dup)
                return sku;
        }
        return 'SK' + Date.now();
    }
    async saveCategory(v, storeId) {
        const parentId = v.parentName?.id ?? 0;
        const exist = await this.db.one('SELECT id FROM product_category WHERE name=? AND parent_id=? AND is_deleted=0 AND (store_id=? OR store_id=0) LIMIT 1', [v.name, parentId, storeId]);
        const data = {
            code: v.code || null, name: v.name, parent_id: parentId, sort: v.sort ?? 0, status: v.status ?? 1,
        };
        if (exist) {
            await this.db.execute(`UPDATE product_category SET ${Object.keys(data).map((k) => `${k}=?`).join(', ')}, updated_at=NOW() WHERE id=?`, [...Object.values(data), exist.id]);
            return true;
        }
        if (!data.code) {
            const cfg = await this.codes.settings();
            if (cfg.category.auto)
                data.code = await this.codes.next('category', { categoryId: parentId, storeId });
        }
        await this.db.insert('product_category', { store_id: storeId, ...data, is_deleted: 0 });
        return false;
    }
    async saveBrand(v) {
        const exist = await this.db.one('SELECT id FROM brand WHERE name=? LIMIT 1', [v.name]);
        const data = { code: v.code || null, name: v.name, status: v.status ?? 1 };
        if (exist) {
            await this.db.execute('UPDATE brand SET code=?, status=? WHERE id=?', [data.code, data.status, exist.id]);
            return true;
        }
        await this.db.insert('brand', data);
        return false;
    }
    async saveUnit(v) {
        const exist = await this.db.one('SELECT id FROM product_unit WHERE name=? LIMIT 1', [v.name]);
        if (exist)
            return true;
        await this.db.insert('product_unit', { name: v.name });
        return false;
    }
    async saveSupplier(v, storeId) {
        const exist = await this.db.one('SELECT id FROM supplier WHERE name=? AND (store_id=? OR store_id=0) LIMIT 1', [v.name, storeId]);
        const data = {
            code: v.code || null, name: v.name, supplier_type: v.supplierType ?? 1,
            contact: v.contact || null, phone: v.phone || null, address: v.address || null,
            settlement_type: v.settlementType ?? 1, mnemonic: v.mnemonic || null, status: v.status ?? 1,
        };
        if (exist) {
            await this.db.execute(`UPDATE supplier SET ${Object.keys(data).map((k) => `${k}=?`).join(', ')} WHERE id=?`, [...Object.values(data), exist.id]);
            return true;
        }
        if (!data.code) {
            const cfg = await this.codes.settings();
            if (cfg.supplier.auto)
                data.code = await this.codes.next('supplier', { storeId });
        }
        await this.db.insert('supplier', { store_id: storeId, ...data });
        return false;
    }
    async saveMember(v, storeId) {
        const exist = await this.db.one('SELECT id FROM member WHERE phone=? AND is_deleted=0 LIMIT 1', [v.phone]);
        const data = {
            name: v.name, phone: v.phone, gender: v.gender ?? 0,
            birthday: v.birthday || null, card_no: v.cardNo || null,
            level_id: v.levelName?.id ?? null, status: v.status ?? 1,
        };
        if (exist) {
            await this.db.execute(`UPDATE member SET ${Object.keys(data).map((k) => `${k}=?`).join(', ')}, updated_at=NOW() WHERE id=?`, [...Object.values(data), exist.id]);
            return true;
        }
        await this.db.insert('member', {
            store_id: storeId,
            member_no: v.memberNo || `M${Date.now()}${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`,
            ...data,
            register_source: '批量导入',
            balance: 0, points: 0, total_consumption: 0, is_deleted: 0,
        });
        return false;
    }
    async saveWholesale(v, storeId) {
        const exist = await this.db.one('SELECT id FROM wholesale_customer WHERE code=? AND is_deleted=0 LIMIT 1', [v.code]);
        const data = {
            name: v.name, code: v.code,
            level: v.levelName?.raw || null, level_id: v.levelName?.id ?? null,
            area: v.area || null, contact: v.contact || null, phone: v.phone || null,
            address: v.address || null, remark: v.remark || null, status: v.status ?? 1,
        };
        if (exist) {
            await this.db.execute(`UPDATE wholesale_customer SET ${Object.keys(data).map((k) => `${k}=?`).join(', ')} WHERE id=?`, [...Object.values(data), exist.id]);
            return true;
        }
        if (!data.code) {
            const cfg = await this.codes.settings();
            if (cfg.customer.auto)
                data.code = await this.codes.next('customer', { area: String(v.area || ''), storeId });
        }
        await this.db.insert('wholesale_customer', { store_id: storeId, ...data, balance: 0, is_deleted: 0 });
        return false;
    }
    async saveWarehouse(v, storeId) {
        const exist = await this.db.one('SELECT id FROM warehouse WHERE code=? AND is_deleted=0 LIMIT 1', [v.code]);
        const targetStore = v.storeName?.id ?? storeId;
        const store = await this.db.one('SELECT id,code FROM store WHERE id=?', [targetStore]);
        const data = {
            store_id: targetStore, name: v.name, code: v.code,
            type: String(store?.code) === '000' ? 1 : 2,
            category: v.category || '常温仓', area: v.area ?? null, manager: v.manager || null,
            phone: v.phone || null, address: v.address || null, is_default: v.isDefault ?? 0, status: v.status ?? 1,
        };
        if (exist) {
            await this.db.execute(`UPDATE warehouse SET ${Object.keys(data).map((k) => `${k}=?`).join(', ')} WHERE id=?`, [...Object.values(data), exist.id]);
            return true;
        }
        await this.db.insert('warehouse', { ...data, is_deleted: 0 });
        return false;
    }
    async saveStore(v) {
        const code = String(v.code || '').trim();
        const exist = await this.db.one('SELECT id FROM store WHERE code=? LIMIT 1', [code]);
        const isHq = code === '000';
        const hq = isHq ? null : await this.db.one("SELECT id FROM store WHERE code='000' AND is_deleted=0 LIMIT 1");
        const base = await this.db.one('SELECT company_id FROM store LIMIT 1');
        const data = {
            code, name: v.name,
            type: isHq ? 1 : 2,
            parent_id: isHq ? null : (hq?.id ?? null),
            region: v.region || null, category: v.category || null, property: v.property || null,
            phone: v.phone || null, address: v.address || null, supervisor: v.supervisor || null,
            mnemonic: v.mnemonic || null, status: v.status ?? 1,
        };
        if (exist) {
            await this.db.execute(`UPDATE store SET ${Object.keys(data).map((k) => `${k}=?`).join(', ')} WHERE id=?`, [...Object.values(data), exist.id]);
            return true;
        }
        await this.db.insert('store', {
            ...data, company_id: base?.company_id ?? 1, use_flag: 1, is_deleted: 0,
        });
        return false;
    }
    async saveUser(v) {
        const exist = await this.db.one('SELECT id FROM sys_user WHERE username=? LIMIT 1', [v.username]);
        const storeId = v.storeName?.id ?? null;
        if (exist) {
            await this.db.execute('UPDATE sys_user SET real_name=?, phone=?, store_id=?, user_type=?, status=?, updated_at=NOW() WHERE id=?', [v.realName, v.phone || null, storeId, v.userType ?? 2, v.status ?? 1, exist.id]);
            return true;
        }
        const pwd = String(v.password || '123456');
        await this.db.insert('sys_user', {
            username: v.username,
            password: pwd.startsWith('$2') ? pwd : bcrypt.hashSync(pwd, 10),
            real_name: v.realName,
            phone: v.phone || null,
            store_id: storeId,
            user_type: v.userType ?? 2,
            status: v.status ?? 1,
            is_deleted: 0,
        });
        return false;
    }
    numOut(v) {
        if (v == null || v === '')
            return '';
        const n = Number(v);
        if (!Number.isFinite(n))
            return String(v);
        return Number.isInteger(n) ? String(n) : n.toFixed(2);
    }
    dateOut(v) {
        if (!v)
            return '';
        if (typeof v === 'string')
            return v.slice(0, 10);
        const d = new Date(v);
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }
};
exports.DataIoService = DataIoService;
exports.DataIoService = DataIoService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService, code_1.CodeService])
], DataIoService);
//# sourceMappingURL=data-io.service.js.map