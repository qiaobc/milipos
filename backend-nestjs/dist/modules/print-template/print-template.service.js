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
exports.PrintTemplateService = exports.PRINT_DOC_TEXT = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
exports.PRINT_DOC_TEXT = {
    receipt: '采购入库单',
    return: '采购退货单',
    order: '采购订单',
    ticket: '收银小票',
};
let PrintTemplateService = class PrintTemplateService {
    db;
    constructor(db) {
        this.db = db;
    }
    isHqAll() {
        return !!(0, context_1.currentUser)().isHeadquarters && !(0, context_1.currentStoreId)();
    }
    async list(code) {
        const storeId = (0, context_1.currentStoreId)();
        const hqAll = this.isHqAll();
        const where = [hqAll ? '1=1' : '(t.store_id=? OR t.store_id=0)'];
        const params = hqAll ? [] : [storeId];
        if (code) {
            where.push('t.code=?');
            params.push(code);
        }
        const rows = await this.db.query(`SELECT t.id, t.store_id, t.code, t.name, t.title, t.is_default, t.status, t.updated_at,
              CHAR_LENGTH(IFNULL(t.content,'')) content_len, s.name store_name
       FROM print_template t LEFT JOIN store s ON s.id = t.store_id
       WHERE ${where.join(' AND ')}
       ORDER BY t.code, t.is_default DESC, t.id ASC`, params);
        return rows.map((r) => ({
            id: r.id, storeId: Number(r.store_id), code: r.code,
            codeText: exports.PRINT_DOC_TEXT[r.code] || r.code,
            name: r.name, title: r.title ?? '',
            storeName: r.store_name ? String(r.store_name).trim() : '',
            isDefault: Number(r.is_default) === 1, status: Number(r.status),
            contentLen: Number(r.content_len ?? 0), updatedAt: r.updated_at,
            shared: Number(r.store_id) === 0,
        }));
    }
    async detail(id) {
        const row = await this.db.one('SELECT * FROM print_template WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '打印模板不存在');
        const storeId = (0, context_1.currentStoreId)();
        if (!this.isHqAll() && Number(row.store_id) !== 0 && Number(row.store_id) !== storeId) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '该模板不属于当前门店');
        }
        return this.toVO(row);
    }
    async active(code) {
        const storeId = (0, context_1.currentStoreId)();
        const row = await this.db.one(`SELECT * FROM print_template
       WHERE code=? AND status=1 AND (store_id=? OR store_id=0)
       ORDER BY (store_id=?) DESC, is_default DESC, id DESC LIMIT 1`, [code, storeId, storeId]);
        return row ? this.toVO(row) : null;
    }
    toVO(row) {
        let config = {};
        if (row.config) {
            try {
                config = JSON.parse(row.config);
            }
            catch {
                config = {};
            }
        }
        return {
            id: Number(row.id), storeId: Number(row.store_id), code: row.code,
            codeText: exports.PRINT_DOC_TEXT[row.code] || row.code,
            name: row.name, title: row.title ?? '',
            content: row.content ?? '', config,
            isDefault: Number(row.is_default) === 1, status: Number(row.status),
            updatedAt: row.updated_at,
        };
    }
    async create(body) {
        const storeId = (0, context_1.currentStoreId)();
        const code = String(body?.code || '').trim();
        if (!exports.PRINT_DOC_TEXT[code])
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单据类型不正确');
        const name = String(body?.name || '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填写模板名称');
        const isDefault = body?.isDefault === true ? 1 : 0;
        if (isDefault) {
            await this.db.execute('UPDATE print_template SET is_default=0 WHERE code=? AND store_id=?', [code, storeId]);
        }
        const id = await this.db.insert('print_template', {
            store_id: storeId, code, name,
            title: body?.title || null,
            content: body?.content ?? null,
            config: body?.config ? JSON.stringify(body.config) : null,
            is_default: isDefault, status: 1,
            updated_by: (0, context_1.currentUser)().userId,
        });
        return { id: Number(id) };
    }
    async update(id, body) {
        const row = await this.db.one('SELECT * FROM print_template WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '打印模板不存在');
        const ownStore = Number(row.store_id);
        if (ownStore === 0) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '通用模板不能修改，请先另存为本门店模板');
        }
        if (!this.isHqAll() && ownStore !== (0, context_1.currentStoreId)()) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '该模板不属于当前门店');
        }
        if (body?.isDefault === true) {
            await this.db.execute('UPDATE print_template SET is_default=0 WHERE code=? AND store_id=?', [row.code, ownStore]);
        }
        await this.db.execute(`UPDATE print_template SET name=?, title=?, content=?, config=?,
         is_default=?, status=?, updated_by=?, updated_at=NOW() WHERE id=?`, [
            body?.name ?? row.name, body?.title ?? row.title,
            body?.content ?? row.content,
            body?.config !== undefined ? JSON.stringify(body.config) : row.config,
            body?.isDefault === true ? 1 : (body?.isDefault === false ? 0 : row.is_default),
            body?.status !== undefined ? Number(body.status) : row.status,
            (0, context_1.currentUser)().userId, id,
        ]);
        return { id };
    }
    async remove(id) {
        const row = await this.db.one('SELECT * FROM print_template WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '打印模板不存在');
        const ownStore = Number(row.store_id);
        if (ownStore === 0) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '通用模板不能删除');
        }
        if (!this.isHqAll() && ownStore !== (0, context_1.currentStoreId)()) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '该模板不属于当前门店');
        }
        await this.db.execute('DELETE FROM print_template WHERE id=? AND store_id=?', [id, ownStore]);
        return { id };
    }
    async setDefault(id) {
        const row = await this.db.one('SELECT * FROM print_template WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '打印模板不存在');
        const ownStore = Number(row.store_id);
        if (ownStore === 0) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '通用模板不能设为默认，请先另存为本门店模板');
        }
        if (!this.isHqAll() && ownStore !== (0, context_1.currentStoreId)()) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '该模板不属于当前门店');
        }
        await this.db.execute('UPDATE print_template SET is_default=0 WHERE code=? AND store_id=?', [row.code, ownStore]);
        await this.db.execute('UPDATE print_template SET is_default=1 WHERE id=?', [id]);
        return { id };
    }
};
exports.PrintTemplateService = PrintTemplateService;
exports.PrintTemplateService = PrintTemplateService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], PrintTemplateService);
//# sourceMappingURL=print-template.service.js.map