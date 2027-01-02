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
exports.SupplierService = void 0;
const common_1 = require("@nestjs/common");
const fs_1 = require("fs");
const path_1 = require("path");
const db_1 = require("../../infra/db");
const code_1 = require("../../infra/code");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
let SupplierService = class SupplierService {
    db;
    codes;
    constructor(db, codes) {
        this.db = db;
        this.codes = codes;
    }
    async listSuppliers(storeIdParam) {
        const isHq = !!(0, context_1.currentUser)().isHeadquarters;
        const myStore = (0, context_1.currentStoreId)();
        const want = Number(storeIdParam || 0);
        const target = isHq ? (want > 0 ? want : (myStore || 0)) : myStore;
        const rows = await this.db.query(`SELECT s.id,s.name,s.code,s.region,s.mnemonic,s.contact,s.phone,s.address,s.bank_account,s.settlement_type,s.supplier_type,s.joint_deduct,s.status,s.store_id,
              st.name store_name,
              (SELECT COUNT(*) FROM product p WHERE p.supplier_id=s.id AND p.is_deleted=0) product_count
       FROM supplier s LEFT JOIN store st ON st.id=s.store_id
       WHERE (s.store_id=? OR s.store_id=0) AND s.status=1
       ORDER BY (s.store_id>0), s.id`, [target]);
        return rows.map((r) => this.supplierVO(r));
    }
    async listSuppliersPaged(keyword, page = 1, size = 20, supplierType) {
        const isHq = !!(0, context_1.currentUser)().isHeadquarters;
        const storeId = (0, context_1.currentStoreId)();
        const where = [isHq ? '1=1' : '(s.store_id=? OR s.store_id=0)', 's.status=1'];
        const params = isHq ? [] : [storeId];
        if (keyword) {
            where.push('(s.name LIKE ? OR s.code LIKE ? OR s.mnemonic LIKE ? OR s.contact LIKE ? OR s.phone LIKE ?)');
            const k = `%${keyword}%`;
            params.push(k, k, k, k, k);
        }
        if (supplierType) {
            where.push('s.supplier_type=?');
            params.push(supplierType);
        }
        const w = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM supplier s WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT s.*, st.name store_name,
              (SELECT COUNT(*) FROM product p WHERE p.supplier_id=s.id AND p.is_deleted=0) product_count,
              (SELECT COUNT(*) FROM supplier_license l WHERE l.supplier_id=s.id) license_count
       FROM supplier s LEFT JOIN store st ON st.id=s.store_id
       WHERE ${w} ORDER BY s.store_id>0, s.id LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return { records: rows.map((r) => this.supplierVO(r)), total: Number(total), page, size };
    }
    supplierTypeTexts = ['', '购销', '代销', '联营', '租赁'];
    normalizeSupplierType(v) {
        const n = Number(v);
        return n >= 1 && n <= 4 ? n : 1;
    }
    supplierVO(r) {
        const type = this.normalizeSupplierType(r.supplier_type);
        const scopedStoreId = Number(r.store_id || 0);
        return {
            id: r.id, name: r.name, code: r.code ?? undefined, region: r.region ?? undefined,
            mnemonic: r.mnemonic ?? undefined, contact: r.contact ?? undefined,
            phone: r.phone ?? undefined, address: r.address ?? undefined,
            storeId: scopedStoreId,
            storeName: scopedStoreId > 0 ? (r.store_name || `门店${scopedStoreId}`) : '总部',
            storeScope: scopedStoreId > 0 ? 'store' : 'hq',
            mobile: r.mobile ?? undefined, email: r.email ?? undefined, fax: r.fax ?? undefined,
            zipcode: r.zipcode ?? undefined,
            purchaseCycle: Number(r.purchase_cycle || 0), deliveryDays: Number(r.delivery_days || 0),
            settleDay: Number(r.settle_day || 0), settleDays: Number(r.settle_days || 0),
            jointPromoDeduct: r.joint_promo_deduct != null ? Number(r.joint_promo_deduct) : 0,
            bankName: r.bank_name ?? undefined, bankOwner: r.bank_owner ?? undefined,
            cashBankName: r.cash_bank_name ?? undefined, cashBankAccount: r.cash_bank_account ?? undefined,
            taxNo: r.tax_no ?? undefined, licenseNo: r.license_no ?? undefined,
            bankAccount: r.bank_account ?? undefined, settlementType: r.settlement_type,
            settlementText: ['', '现结', '月结', '代销'][r.settlement_type] || '现结',
            supplierType: type, supplierTypeText: this.supplierTypeTexts[type] || '购销',
            jointDeduct: r.joint_deduct != null ? Number(r.joint_deduct) : undefined,
            productCount: Number(r.product_count || 0),
            licenseCount: Number(r.license_count || 0),
            status: r.status,
        };
    }
    supplierFields(body) {
        const num = (v, d = 0) => (v === '' || v == null || isNaN(Number(v)) ? d : Number(v));
        return {
            mobile: body.mobile || null,
            email: body.email || null,
            fax: body.fax || null,
            zipcode: body.zipcode || null,
            purchase_cycle: num(body.purchaseCycle),
            delivery_days: num(body.deliveryDays),
            settle_day: num(body.settleDay),
            settle_days: num(body.settleDays),
            joint_promo_deduct: num(body.jointPromoDeduct),
            bank_name: body.bankName || null,
            bank_owner: body.bankOwner || null,
            cash_bank_name: body.cashBankName || null,
            cash_bank_account: body.cashBankAccount || null,
            tax_no: body.taxNo || null,
            license_no: body.licenseNo || null,
        };
    }
    async resolveSupplierScope(body, fallbackStoreId = 0) {
        const isHq = !!(0, context_1.currentUser)().isHeadquarters;
        const myStore = (0, context_1.currentStoreId)();
        if (!isHq)
            return myStore > 0 ? myStore : 0;
        const want = body?.storeId === '' || body?.storeId == null ? fallbackStoreId : Number(body.storeId);
        const sid = Number.isFinite(want) && want > 0 ? want : 0;
        if (sid > 0) {
            (0, context_1.assertStoreAccess)(sid);
            const st = await this.db.one('SELECT id FROM store WHERE id=? AND is_deleted=0', [sid]);
            if (!st)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '归属门店不存在');
        }
        return sid;
    }
    async createSupplier(body) {
        if (!body?.name?.trim())
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '供应商名称不能为空');
        const scopeStoreId = await this.resolveSupplierScope(body, 0);
        let code = String(body?.code ?? '').trim();
        if (!code) {
            const cfg = await this.codes.settings();
            if (cfg.supplier.auto)
                code = await this.codes.next('supplier', { storeId: (0, context_1.currentStoreId)() });
        }
        const id = await this.db.insert('supplier', {
            store_id: scopeStoreId,
            name: body.name.trim(),
            code: code || null,
            supplier_type: this.normalizeSupplierType(body.supplierType),
            joint_deduct: Number(body.jointDeduct || 0),
            region: body.region ?? null,
            mnemonic: body.mnemonic ?? null,
            contact: body.contact ?? null,
            phone: body.phone ?? null,
            address: body.address ?? null,
            bank_account: body.bankAccount ?? null,
            settlement_type: body.settlementType ?? 1,
            status: 1,
            ...this.supplierFields(body),
        });
        await this.addSupplierLog(id, '新增', `新增供应商「${body.name.trim()}」，经营方式：${this.supplierTypeTexts[this.normalizeSupplierType(body.supplierType)]}`);
        return { id };
    }
    async supplierRowFor(id) {
        const isHq = !!(0, context_1.currentUser)().isHeadquarters;
        const row = await this.db.one('SELECT id,name,code,supplier_type,store_id FROM supplier WHERE id=?', [id]);
        if (!row)
            return null;
        const sid = Number(row.store_id || 0);
        if (sid === 0 || isHq)
            return row;
        return Number((0, context_1.currentStoreId)()) === sid ? row : null;
    }
    async updateSupplier(id, body) {
        const old = await this.supplierRowFor(id);
        if (!old)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '供应商不存在');
        if (!body?.name?.trim())
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '供应商名称不能为空');
        const code = String(body.code || '').trim();
        if (code) {
            const dup = await this.db.one('SELECT id FROM supplier WHERE code=? AND id<>?', [code, id]);
            if (dup)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '供应商编码已存在');
        }
        const newType = this.normalizeSupplierType(body.supplierType);
        const oldType = Number(old.supplier_type || 1);
        if (newType !== oldType) {
            const check = await this.bizModeCheck(id);
            if (!check.canChange) {
                const bad = check.items.filter((i) => !i.pass).map((i) => i.text).join('；');
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `经营方式已锁定：${bad}。请先处理完这些数据，再点「核验并变更」修改经营方式`);
            }
        }
        const isHq = !!(0, context_1.currentUser)().isHeadquarters;
        const scopeStoreId = isHq
            ? await this.resolveSupplierScope(body, Number(old.store_id || 0))
            : Number(old.store_id || 0);
        await this.db.update('supplier', id, {
            name: body.name.trim(), code: code || null, region: body.region || null,
            supplier_type: newType,
            store_id: scopeStoreId,
            joint_deduct: Number(body.jointDeduct || 0),
            mnemonic: body.mnemonic || null, contact: body.contact || null, phone: body.phone || null,
            address: body.address || null, bank_account: body.bankAccount || null,
            settlement_type: body.settlementType ?? 1, status: body.status ?? 1,
            ...this.supplierFields(body),
        });
        if (newType !== oldType) {
            await this.addSupplierLog(id, '变更经营方式', `${this.supplierTypeTexts[oldType] || '-'} → ${this.supplierTypeTexts[newType] || '-'}（已核验商品与库存）`);
        }
        else {
            await this.addSupplierLog(id, '修改', '修改供应商档案信息');
        }
        return { id };
    }
    async bizModeCheck(id) {
        const sup = await this.supplierRowFor(id);
        if (!sup)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '供应商不存在');
        const one = async (sql) => Number(((await this.db.one(sql, [id])) || {}).c || 0);
        const [productCount, stockCount, poCount, receiptCount, returnCount] = await Promise.all([
            one('SELECT COUNT(*) c FROM product p WHERE p.supplier_id=? AND p.is_deleted=0'),
            one(`SELECT COUNT(DISTINCT i.product_id) c FROM inventory i JOIN product p ON p.id=i.product_id
           WHERE p.supplier_id=? AND p.is_deleted=0 AND ABS(i.quantity)>0.0005`),
            one('SELECT COUNT(*) c FROM purchase_order WHERE supplier_id=? AND status IN (1,2)'),
            one('SELECT COUNT(*) c FROM purchase_receipt WHERE supplier_id=? AND status<>2 AND IFNULL(void_status,0)=0'),
            one('SELECT COUNT(*) c FROM purchase_return WHERE supplier_id=? AND status<>2'),
        ]);
        const items = [
            { key: 'product', label: '关联商品', count: productCount, pass: productCount === 0,
                text: productCount ? `还有 ${productCount} 个商品挂在该供应商下` : '无关联商品',
                hint: '点下面「去转供应商单」把这批商品批量转到别家，或直接删除这些商品' },
            { key: 'stock', label: '库存', count: stockCount, pass: stockCount === 0,
                text: stockCount ? `还有 ${stockCount} 个商品有库存未清` : '无库存',
                hint: '先做盘点 / 退货 / 调拨，把该供应商商品的库存清零（转供应商单也要求库存为 0）' },
            { key: 'po', label: '采购订单', count: poCount, pass: poCount === 0,
                text: poCount ? `${poCount} 张采购订单未完成（待审核 / 部分入库）` : '无未完成采购订单',
                hint: '把订单入库完或取消掉' },
            { key: 'receipt', label: '采购入库单', count: receiptCount, pass: receiptCount === 0,
                text: receiptCount ? `${receiptCount} 张入库单未审核` : '无未审核入库单',
                hint: '审核或删除这些入库单' },
            { key: 'return', label: '采购退货单', count: returnCount, pass: returnCount === 0,
                text: returnCount ? `${returnCount} 张退货单未生效` : '无未完成退货单',
                hint: '审核或删除这些退货单' },
        ];
        return {
            supplierId: Number(id), supplierName: sup.name, code: sup.code,
            currentType: Number(sup.supplier_type || 1),
            currentTypeText: this.supplierTypeTexts[Number(sup.supplier_type || 1)] || '购销',
            items, canChange: items.every((i) => i.pass),
        };
    }
    uploadRoot() { return (0, path_1.join)(__dirname, '..', '..', '..', 'uploads'); }
    licTypeTexts = ['', '营业执照', '生产许可', '食品经营许可', '税务登记', '质检报告', '其他'];
    fmtDt(v) {
        if (!v)
            return '';
        const d = v instanceof Date ? v : new Date(v);
        if (isNaN(d.getTime()))
            return String(v);
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }
    licenseVO(r) {
        return {
            id: r.id, supplierId: r.supplier_id, licType: Number(r.lic_type || 1),
            licTypeText: this.licTypeTexts[Number(r.lic_type || 1)] || '其他',
            title: r.title || '', path: '/uploads/' + r.file_path,
            mime: r.mime, fileSize: Number(r.file_size || 0), rawSize: Number(r.raw_size || 0),
            width: Number(r.width || 0), height: Number(r.height || 0),
            uploadedBy: r.uploaded_by || '', createdAt: this.fmtDt(r.created_at),
        };
    }
    async listSupplierLicenses(supplierId) {
        await this.assertSupplier(supplierId);
        const rows = await this.db.query('SELECT * FROM supplier_license WHERE supplier_id=? ORDER BY lic_type, id DESC', [supplierId]);
        return rows.map((r) => this.licenseVO(r));
    }
    async saveSupplierLicense(supplierId, body) {
        const sup = await this.assertSupplier(supplierId);
        const dataUrl = String(body?.dataUrl || '');
        const m = /^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i.exec(dataUrl);
        if (!m)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '只支持 JPG / PNG / WEBP 图片');
        const buf = Buffer.from(m[2], 'base64');
        if (!buf.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '图片内容为空');
        if (buf.length > 2 * 1024 * 1024)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '压缩后仍超过 2MB，请换一张更小的图片');
        const rawSize = Number(body?.rawSize || buf.length);
        if (rawSize > 2 * 1024 * 1024)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '原图超过 2MB，请压缩后再传');
        const licType = [1, 2, 3, 4, 5, 6].includes(Number(body?.licType)) ? Number(body.licType) : 6;
        const ext = /png/i.test(m[1]) ? 'png' : /webp/i.test(m[1]) ? 'webp' : 'jpg';
        const dirName = String(sup.code || '').trim().replace(/[^A-Za-z0-9_-]/g, '_').replace(/^_+|_+$/g, '') || `S${supplierId}`;
        const stamp = new Date();
        const p2 = (n) => String(n).padStart(2, '0');
        const fileBase = `lic${licType}-${stamp.getFullYear()}${p2(stamp.getMonth() + 1)}${p2(stamp.getDate())}`
            + `-${p2(stamp.getHours())}${p2(stamp.getMinutes())}${p2(stamp.getSeconds())}-${Math.random().toString(36).slice(2, 6)}`;
        const relDir = (0, path_1.join)('supplier', dirName);
        const absDir = (0, path_1.join)(this.uploadRoot(), relDir);
        (0, fs_1.mkdirSync)(absDir, { recursive: true });
        const relPath = (0, path_1.join)(relDir, `${fileBase}.${ext}`).replace(/\\/g, '/');
        (0, fs_1.writeFileSync)((0, path_1.join)(this.uploadRoot(), relPath), buf);
        const id = await this.db.insert('supplier_license', {
            supplier_id: supplierId, lic_type: licType,
            title: String(body?.title || '').trim() || this.licTypeTexts[licType],
            file_path: relPath, mime: m[1], file_size: buf.length, raw_size: rawSize,
            width: Number(body?.width || 0), height: Number(body?.height || 0),
            uploaded_by: (0, context_1.currentUser)()?.realName || (0, context_1.currentUser)()?.username || '',
        });
        const saved = await this.db.one('SELECT * FROM supplier_license WHERE id=?', [id]);
        await this.addSupplierLog(supplierId, '上传证照', `${this.licTypeTexts[licType]}：${saved.title}（${(buf.length / 1024).toFixed(0)}KB，原图 ${(rawSize / 1024).toFixed(0)}KB）`);
        return this.licenseVO(saved);
    }
    removeLicFile(filePath) {
        const rel = String(filePath || '').replace(/\\/g, '/');
        if (!rel.startsWith('supplier/'))
            return;
        const root = this.uploadRoot();
        const abs = (0, path_1.join)(root, rel);
        if (!abs.startsWith((0, path_1.join)(root, 'supplier')))
            return;
        try {
            (0, fs_1.rmSync)(abs, { force: true });
        }
        catch (e) { }
    }
    async deleteSupplierLicense(supplierId, licenseId) {
        await this.assertSupplier(supplierId);
        const row = await this.db.one('SELECT * FROM supplier_license WHERE id=? AND supplier_id=?', [licenseId, supplierId]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '证照不存在');
        await this.db.execute('DELETE FROM supplier_license WHERE id=?', [licenseId]);
        this.removeLicFile(row.file_path);
        await this.addSupplierLog(supplierId, '删除证照', `${this.licTypeTexts[Number(row.lic_type || 6)] || '其他'}：${row.title || ''}`);
        return { id: licenseId };
    }
    async listSupplierLogs(supplierId) {
        await this.assertSupplier(supplierId);
        const rows = await this.db.query('SELECT id,action,detail,operator,created_at FROM supplier_log WHERE supplier_id=? ORDER BY id DESC LIMIT 100', [supplierId]);
        return rows.map((r) => ({
            id: r.id, action: r.action, detail: r.detail || '', operator: r.operator || '', createdAt: this.fmtDt(r.created_at),
        }));
    }
    async assertSupplier(supplierId) {
        const sup = await this.supplierRowFor(supplierId);
        if (!sup)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '供应商不存在');
        return sup;
    }
    async addSupplierLog(supplierId, action, detail) {
        try {
            await this.db.insert('supplier_log', {
                supplier_id: supplierId, action, detail: String(detail || '').slice(0, 500),
                operator: (0, context_1.currentUser)()?.realName || (0, context_1.currentUser)()?.username || '',
            });
        }
        catch (e) { }
    }
    async deleteSupplier(id) {
        const sup = await this.supplierRowFor(id);
        if (!sup)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '供应商不存在');
        const used = await this.db.one('SELECT id FROM purchase_order WHERE supplier_id=? LIMIT 1', [id]);
        if (used)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该供应商已有采购单据，不能删除');
        const linked = await this.db.one('SELECT id FROM product WHERE supplier_id=? AND is_deleted=0 LIMIT 1', [id]);
        if (linked)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该供应商已关联商品，不能删除');
        const inbound = await this.db.one('SELECT id FROM purchase_receipt WHERE supplier_id=? LIMIT 1', [id]).catch(() => null);
        if (inbound)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该供应商已有入库单，不能删除');
        const ret = await this.db.one('SELECT id FROM purchase_return WHERE supplier_id=? LIMIT 1', [id]).catch(() => null);
        if (ret)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该供应商已有退货单，不能删除');
        const lics = await this.db.query('SELECT file_path FROM supplier_license WHERE supplier_id=?', [id]);
        await this.db.execute('DELETE FROM supplier_license WHERE supplier_id=?', [id]);
        await this.db.execute('DELETE FROM supplier_log WHERE supplier_id=?', [id]);
        await this.db.execute('DELETE FROM product_store_supplier WHERE supplier_id=?', [id]).catch(() => null);
        await this.db.execute('DELETE FROM supplier WHERE id=?', [id]);
        for (const l of lics)
            this.removeLicFile(l.file_path);
        return { id };
    }
};
exports.SupplierService = SupplierService;
exports.SupplierService = SupplierService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        code_1.CodeService])
], SupplierService);
//# sourceMappingURL=supplier.service.js.map