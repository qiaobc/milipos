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
exports.ArchiveService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const product_rules_1 = require("../../infra/product-rules");
const code_1 = require("../../infra/code");
let ArchiveService = class ArchiveService {
    db;
    rules;
    codes;
    constructor(db, rules, codes) {
        this.db = db;
        this.rules = rules;
        this.codes = codes;
    }
    async categoryRows() {
        const storeId = (0, context_1.currentStoreId)();
        return this.db.query(`SELECT c.id,c.code,c.name,c.parent_id,c.sort,c.status,c.is_deleted,c.batch_manage,
              (SELECT COUNT(*) FROM product p WHERE p.category_id=c.id AND p.is_deleted=0) product_count
       FROM product_category c
       WHERE c.is_deleted=0 AND (c.store_id=? OR c.store_id=0)
       ORDER BY c.sort,c.id`, [storeId]);
    }
    levelOf(rows, id) {
        let level = 1;
        let cur = rows.find((r) => Number(r.id) === id);
        let guard = 0;
        while (cur && Number(cur.parent_id || 0) !== 0 && guard++ < 10) {
            level += 1;
            cur = rows.find((r) => Number(r.id) === Number(cur.parent_id));
        }
        return level;
    }
    subtreeDepth(rows, id, depth = 1) {
        const children = rows.filter((r) => Number(r.parent_id || 0) === id);
        if (!children.length)
            return depth;
        return Math.max(...children.map((c) => this.subtreeDepth(rows, Number(c.id), depth + 1)));
    }
    async categoryTree(keyword) {
        const rows = await this.categoryRows();
        const byId = new Map();
        rows.forEach((r) => {
            byId.set(Number(r.id), {
                id: Number(r.id), code: r.code ?? undefined, name: r.name, parentId: Number(r.parent_id || 0),
                sort: Number(r.sort || 0), level: this.levelOf(rows, Number(r.id)),
                productCount: Number(r.product_count || 0), children: [],
                batchManage: Number(r.batch_manage ?? 0) === 1,
            });
        });
        const roots = [];
        rows.forEach((r) => {
            const node = byId.get(Number(r.id));
            const parent = byId.get(Number(r.parent_id || 0));
            if (parent)
                parent.children.push(node);
            else
                roots.push(node);
        });
        const rollup = (node) => {
            node.productCount = Number(node.productCount || 0) + node.children.reduce((s, c) => s + rollup(c), 0);
            return node.productCount;
        };
        roots.forEach(rollup);
        if (keyword) {
            const kw = keyword.trim().toLowerCase();
            const keep = (node) => {
                node.children = node.children.filter(keep);
                return String(node.name).toLowerCase().includes(kw) || node.children.length > 0;
            };
            return roots.filter(keep);
        }
        return roots;
    }
    async categoryOptions() {
        const rows = await this.categoryRows();
        const pathOf = (id) => {
            const chain = [];
            let cur = rows.find((r) => Number(r.id) === id);
            let guard = 0;
            while (cur && guard++ < 10) {
                chain.unshift(cur.name);
                cur = rows.find((r) => Number(r.id) === Number(cur.parent_id || 0));
            }
            return chain.join(' / ');
        };
        return rows.map((r) => ({
            id: Number(r.id), code: r.code ?? undefined, name: r.name, path: pathOf(Number(r.id)),
            parentId: Number(r.parent_id || 0), level: this.levelOf(rows, Number(r.id)),
        }));
    }
    async nextCategoryCode() {
        const rows = await this.db.query("SELECT code FROM product_category WHERE code LIKE 'C%'");
        let max = 0;
        rows.forEach((r) => {
            const m = String(r.code || '').match(/^C(\d+)$/);
            if (m)
                max = Math.max(max, Number(m[1]));
        });
        return `C${String(max + 1).padStart(3, '0')}`;
    }
    async createCategory(body) {
        const name = String(body?.name ?? '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别名称不能为空');
        const parentId = Number(body?.parentId || 0);
        const rows = await this.categoryRows();
        const [maxLevel, allowDuplicateName] = await Promise.all([
            this.rules.get('productCategoryMaxLevel'),
            this.rules.get('productCategoryNameDuplicate'),
        ]);
        if (parentId) {
            if (!rows.some((r) => Number(r.id) === parentId))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '上级类别不存在');
            if (this.levelOf(rows, parentId) >= maxLevel) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `商品类别最多支持${maxLevel}级（可在商品设置中调整）`);
            }
        }
        if (!allowDuplicateName && rows.some((r) => Number(r.parent_id || 0) === parentId && r.name === name)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '同级下已存在同名类别（可在商品设置中允许重复）');
        }
        const codeCfg = await this.codes.settings();
        const code = codeCfg.category.auto
            ? await this.codes.next('category', { categoryId: parentId, storeId: (0, context_1.currentStoreId)() })
            : await this.nextCategoryCode();
        const id = await this.db.insert('product_category', {
            store_id: (0, context_1.currentStoreId)(), code, name, parent_id: parentId,
            sort: Number(body?.sort ?? 0), status: 1,
            batch_manage: body?.batchManage ? 1 : 0,
        });
        return { id };
    }
    async updateCategory(id, body) {
        const rows = await this.categoryRows();
        const target = rows.find((r) => Number(r.id) === id);
        if (!target)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别不存在');
        const name = String(body?.name ?? '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别名称不能为空');
        const parentId = body?.parentId === undefined ? Number(target.parent_id || 0) : Number(body.parentId || 0);
        if (parentId) {
            if (parentId === id)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '上级类别不能是自己');
            if (!rows.some((r) => Number(r.id) === parentId))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '上级类别不存在');
            let cur = rows.find((r) => Number(r.id) === parentId);
            let guard = 0;
            while (cur && guard++ < 10) {
                if (Number(cur.id) === id)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '不能将类别移动到自己的下级');
                cur = rows.find((r) => Number(r.id) === Number(cur.parent_id || 0));
            }
            const parentLevel = this.levelOf(rows, parentId);
            const maxLevel = await this.rules.get('productCategoryMaxLevel');
            if (parentLevel + this.subtreeDepth(rows, id) > maxLevel) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `调整后层级将超过${maxLevel}级（可在商品设置中调整）`);
            }
        }
        const allowDuplicateName = await this.rules.get('productCategoryNameDuplicate');
        if (!allowDuplicateName && rows.some((r) => Number(r.id) !== id && Number(r.parent_id || 0) === parentId && r.name === name)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '同级下已存在同名类别（可在商品设置中允许重复）');
        }
        await this.db.update('product_category', id, {
            name, parent_id: parentId, sort: Number(body?.sort ?? target.sort ?? 0),
            batch_manage: body?.batchManage === undefined ? Number(target.batch_manage ?? 0) : (body.batchManage ? 1 : 0),
        });
        return { id };
    }
    async deleteCategory(id) {
        const rows = await this.categoryRows();
        const target = rows.find((r) => Number(r.id) === id);
        if (!target)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别不存在');
        if (rows.some((r) => Number(r.parent_id || 0) === id))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先删除下级类别');
        if (Number(target.product_count || 0) > 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该类别下已有商品，不能删除');
        await this.db.execute('UPDATE product_category SET is_deleted=1 WHERE id=?', [id]);
        return { id };
    }
    async listBrands(keyword) {
        const params = [];
        const where = keyword ? ' WHERE (b.name LIKE ? OR b.code LIKE ?)' : '';
        if (keyword)
            params.push(`%${keyword}%`, `%${keyword}%`);
        const rows = await this.db.query(`SELECT b.id,b.name,b.code,b.status, COALESCE(pc.n, 0) product_count
       FROM brand b
       LEFT JOIN (SELECT brand_id, COUNT(*) n FROM product WHERE is_deleted=0 GROUP BY brand_id) pc
              ON pc.brand_id = b.id${where}
       ORDER BY b.id`, params);
        return rows.map((r) => ({
            id: Number(r.id), name: r.name, code: r.code, status: Number(r.status),
            productCount: Number(r.product_count || 0),
        }));
    }
    async nextBrandCode() {
        const rows = await this.db.query("SELECT code FROM brand WHERE code LIKE 'BR%'");
        let max = 0;
        rows.forEach((r) => {
            const m = String(r.code || '').match(/^BR(\d+)$/);
            if (m)
                max = Math.max(max, Number(m[1]));
        });
        return `BR${String(max + 1).padStart(3, '0')}`;
    }
    async createBrand(body) {
        const name = String(body?.name ?? '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '品牌名称不能为空');
        if (await this.db.one('SELECT id FROM brand WHERE name=?', [name])) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '品牌名称已存在');
        }
        const code = await this.nextBrandCode();
        const id = await this.db.insert('brand', { name, code, status: 1 });
        return { id, brandCode: code };
    }
    async updateBrand(id, body) {
        const name = String(body?.name ?? '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '品牌名称不能为空');
        if (await this.db.one('SELECT id FROM brand WHERE name=? AND id<>?', [name, id])) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '品牌名称已存在');
        }
        await this.db.update('brand', id, { name });
        return { id };
    }
    async deleteBrand(id) {
        const used = await this.db.one('SELECT COUNT(*) c FROM product WHERE brand_id=? AND is_deleted=0', [id]);
        if (Number(used?.c || 0) > 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该品牌已被商品使用，不能删除');
        await this.db.execute('DELETE FROM brand WHERE id=?', [id]);
        return { id };
    }
    async listUnits(keyword) {
        const params = [];
        const where = keyword ? ' WHERE name LIKE ?' : '';
        if (keyword)
            params.push(`%${keyword}%`);
        const rows = await this.db.query(`SELECT id,name FROM product_unit${where} ORDER BY id`, params);
        return rows.map((r) => ({ id: Number(r.id), name: r.name }));
    }
    async createUnit(body) {
        const name = String(body?.name ?? '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单位名称不能为空');
        if (await this.db.one('SELECT id FROM product_unit WHERE name=?', [name])) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单位名称已存在');
        }
        const id = await this.db.insert('product_unit', { name });
        return { id };
    }
    async updateUnit(id, body) {
        const name = String(body?.name ?? '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单位名称不能为空');
        if (await this.db.one('SELECT id FROM product_unit WHERE name=? AND id<>?', [name, id])) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单位名称已存在');
        }
        await this.db.update('product_unit', id, { name });
        return { id };
    }
    async deleteUnit(id) {
        const used = await this.db.one('SELECT COUNT(*) c FROM product WHERE unit_id=? AND is_deleted=0', [id]);
        if (Number(used?.c || 0) > 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该单位已被商品使用，不能删除');
        await this.db.execute('DELETE FROM product_unit WHERE id=?', [id]);
        return { id };
    }
};
exports.ArchiveService = ArchiveService;
exports.ArchiveService = ArchiveService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService, product_rules_1.ProductRulesService, code_1.CodeService])
], ArchiveService);
//# sourceMappingURL=archive.service.js.map