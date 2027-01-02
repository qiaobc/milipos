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
exports.BizScopeService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const result_1 = require("../../common/result");
const context_1 = require("../../common/context");
let BizScopeService = class BizScopeService {
    db;
    constructor(db) {
        this.db = db;
    }
    ids(v, max = 5000) {
        const src = Array.isArray(v) ? v : String(v ?? '').split(',');
        const out = [];
        const seen = new Set();
        for (const x of src) {
            const n = Number(x);
            if (!Number.isFinite(n) || n <= 0)
                continue;
            if (seen.has(n))
                continue;
            seen.add(n);
            out.push(n);
            if (out.length >= max)
                break;
        }
        return out;
    }
    normalizeRules(input) {
        const r = input && typeof input === 'object' ? input : {};
        return {
            categories: this.ids(r.categories),
            brands: this.ids(r.brands),
            suppliers: this.ids(r.suppliers),
            excludeCategories: this.ids(r.excludeCategories),
            excludeBrands: this.ids(r.excludeBrands),
            excludeSuppliers: this.ids(r.excludeSuppliers),
            excludeProducts: this.ids(r.excludeProducts),
        };
    }
    parseRules(text) {
        try {
            return this.normalizeRules(JSON.parse(String(text || '{}')));
        }
        catch {
            return this.normalizeRules({});
        }
    }
    async scopeIdOfStore(storeId) {
        const id = Number(storeId) || 0;
        if (id <= 0)
            return 0;
        const row = await this.db.one(`SELECT s.scope_id FROM biz_scope_store s
         JOIN biz_scope b ON b.id = s.scope_id
        WHERE s.store_id = ? AND b.status = 1 LIMIT 1`, [id]);
        return row ? Number(row.scope_id) : 0;
    }
    async filterForStore(alias, storeId) {
        const scopeId = await this.scopeIdOfStore(storeId);
        if (!scopeId)
            return { sql: '', args: [] };
        return {
            sql: `AND ${alias}.id IN (SELECT product_id FROM biz_scope_product WHERE scope_id = ?)`,
            args: [scopeId],
        };
    }
    async assertSellable(storeId, productId, name = '') {
        const scopeId = await this.scopeIdOfStore(storeId);
        if (!scopeId)
            return;
        const hit = await this.db.one('SELECT 1 x FROM biz_scope_product WHERE scope_id = ? AND product_id = ? LIMIT 1', [scopeId, Number(productId) || 0]);
        if (!hit) {
            const b = await this.db.one('SELECT name FROM biz_scope WHERE id = ?', [scopeId]);
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${name || '该商品'}不在本店经营范围（${b?.name || '经营模板'}），不能销售`);
        }
    }
    async assertSellableBatch(storeId, items) {
        const scopeId = await this.scopeIdOfStore(storeId);
        if (!scopeId || !items.length)
            return;
        const ids = items.map((i) => Number(i.id)).filter((n) => n > 0);
        if (!ids.length)
            return;
        const rows = await this.db.query('SELECT product_id FROM biz_scope_product WHERE scope_id = ? AND product_id IN (?)', [scopeId, ids]);
        const ok = new Set(rows.map((r) => Number(r.product_id)));
        const bad = items.find((i) => !ok.has(Number(i.id)));
        if (!bad)
            return;
        const b = await this.db.one('SELECT name FROM biz_scope WHERE id = ?', [scopeId]);
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${bad.name || '该商品'}不在本店经营范围（${b?.name || '经营模板'}），不能销售`);
    }
    async outOfScopeNames(storeId, items) {
        const scopeId = await this.scopeIdOfStore(storeId);
        if (!scopeId || !items.length)
            return [];
        const ids = items.map((i) => Number(i.id)).filter((n) => n > 0);
        if (!ids.length)
            return [];
        const rows = await this.db.query('SELECT product_id FROM biz_scope_product WHERE scope_id = ? AND product_id IN (?)', [scopeId, ids]);
        const ok = new Set(rows.map((r) => Number(r.product_id)));
        return items.filter((i) => !ok.has(Number(i.id))).map((i) => i.name || '#' + i.id);
    }
    async categoryIndex() {
        const rows = await this.db.query('SELECT id, IFNULL(parent_id,0) pid FROM product_category WHERE is_deleted = 0');
        const parent = new Map();
        const children = new Map();
        for (const r of rows) {
            const id = Number(r.id);
            const pid = Number(r.pid) || 0;
            parent.set(id, pid);
            if (!children.has(pid))
                children.set(pid, []);
            children.get(pid)?.push(id);
        }
        return { parent, children };
    }
    async expandCategories(ids) {
        if (!ids.length)
            return [];
        const { children } = await this.categoryIndex();
        const out = new Set();
        const stack = [...ids];
        while (stack.length) {
            const id = stack.pop();
            if (out.has(id))
                continue;
            out.add(id);
            for (const c of children.get(id) || [])
                stack.push(c);
        }
        return [...out];
    }
    async categoryPath(categoryId) {
        const id = Number(categoryId) || 0;
        if (!id)
            return [];
        const { parent } = await this.categoryIndex();
        const out = [];
        let cur = id;
        for (let i = 0; i < 30 && cur > 0; i++) {
            out.push(cur);
            cur = parent.get(cur) || 0;
        }
        return out;
    }
    async rebuild(scopeId) {
        const id = Number(scopeId) || 0;
        if (!id)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '模板不存在');
        const scope = await this.db.one('SELECT * FROM biz_scope WHERE id = ?', [id]);
        if (!scope)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '模板不存在');
        const rules = this.parseRules(scope.rule_json);
        const catIds = await this.expandCategories(rules.categories);
        const exCatIds = await this.expandCategories(rules.excludeCategories);
        const where = ['p.is_deleted = 0'];
        const argsIn = [];
        const inc = [];
        if (catIds.length) {
            inc.push('p.category_id IN (?)');
            argsIn.push(catIds);
        }
        if (rules.brands.length) {
            inc.push('p.brand_id IN (?)');
            argsIn.push(rules.brands);
        }
        if (rules.suppliers.length) {
            inc.push('p.supplier_id IN (?)');
            argsIn.push(rules.suppliers);
        }
        if (inc.length)
            where.push('(' + inc.join(' OR ') + ')');
        const exc = [];
        if (exCatIds.length) {
            exc.push('p.category_id IN (?)');
            argsIn.push(exCatIds);
        }
        if (rules.excludeBrands.length) {
            exc.push('p.brand_id IN (?)');
            argsIn.push(rules.excludeBrands);
        }
        if (rules.excludeSuppliers.length) {
            exc.push('p.supplier_id IN (?)');
            argsIn.push(rules.excludeSuppliers);
        }
        if (rules.excludeProducts.length) {
            exc.push('p.id IN (?)');
            argsIn.push(rules.excludeProducts);
        }
        if (exc.length)
            where.push('NOT (' + exc.join(' OR ') + ')');
        await this.db.execute('DELETE FROM biz_scope_product WHERE scope_id = ?', [id]);
        await this.db.query(`INSERT IGNORE INTO biz_scope_product (scope_id, product_id, source)
       SELECT ?, p.id, 1 FROM product p WHERE ${where.join(' AND ')}`, [id, ...argsIn]);
        await this.db.execute(`DELETE bp FROM biz_scope_product bp
         JOIN biz_scope_manual m ON m.scope_id = bp.scope_id AND m.product_id = bp.product_id
        WHERE bp.scope_id = ? AND m.kind = 2`, [id]);
        await this.db.execute(`INSERT IGNORE INTO biz_scope_product (scope_id, product_id, source)
       SELECT ?, m.product_id, 2 FROM biz_scope_manual m
         JOIN product p ON p.id = m.product_id AND p.is_deleted = 0
        WHERE m.scope_id = ? AND m.kind = 1`, [id, id]);
        const cnt = await this.db.one('SELECT COUNT(*) c FROM biz_scope_product WHERE scope_id = ?', [id]);
        const count = Number(cnt?.c || 0);
        await this.db.execute('UPDATE biz_scope SET product_count = ?, updated_at = NOW() WHERE id = ?', [count, id]);
        return { count };
    }
    async refreshProduct(productId) {
        const pid = Number(productId) || 0;
        if (!pid)
            return;
        const p = await this.db.one('SELECT id, category_id, brand_id, supplier_id, is_deleted FROM product WHERE id = ?', [pid]);
        if (!p)
            return;
        const scopes = await this.db.query('SELECT id, rule_json FROM biz_scope WHERE status = 1').catch(() => []);
        if (!scopes.length)
            return;
        const path = await this.categoryPath(p.category_id);
        for (const s of scopes) {
            const rules = this.parseRules(s.rule_json);
            const manual = await this.db.one('SELECT kind FROM biz_scope_manual WHERE scope_id = ? AND product_id = ?', [s.id, pid]);
            let inScope;
            if (manual) {
                inScope = Number(manual.kind) === 1;
            }
            else if (Number(p.is_deleted) === 1) {
                inScope = false;
            }
            else {
                inScope = this.matchRules(p, path, rules);
            }
            if (inScope) {
                await this.db.execute(`INSERT IGNORE INTO biz_scope_product (scope_id, product_id, source) VALUES (?,?,?)`, [s.id, pid, manual ? 2 : 1]);
            }
            else {
                await this.db.execute('DELETE FROM biz_scope_product WHERE scope_id = ? AND product_id = ?', [s.id, pid]);
            }
            await this.db.execute(`UPDATE biz_scope SET product_count =
           (SELECT COUNT(*) FROM biz_scope_product WHERE scope_id = ?), updated_at = NOW()
         WHERE id = ?`, [s.id, s.id]);
        }
    }
    matchRules(p, path, rules) {
        const has = (arr, v) => arr.includes(Number(v) || 0);
        const incAll = !rules.categories.length && !rules.brands.length && !rules.suppliers.length;
        const inc = incAll
            || path.some((c) => has(rules.categories, c))
            || has(rules.brands, p.brand_id)
            || has(rules.suppliers, p.supplier_id);
        if (!inc)
            return false;
        const exc = path.some((c) => has(rules.excludeCategories, c))
            || has(rules.excludeBrands, p.brand_id)
            || has(rules.excludeSuppliers, p.supplier_id)
            || has(rules.excludeProducts, p.id);
        return !exc;
    }
    async list(keyword) {
        const kw = String(keyword || '').trim();
        const where = kw ? 'WHERE b.name LIKE ? OR b.memo LIKE ?' : '';
        const args = kw ? [`%${kw}%`, `%${kw}%`] : [];
        const rows = await this.db.query(`SELECT b.*, IFNULL(s.stores, '') store_names
         FROM biz_scope b
         LEFT JOIN (SELECT ss.scope_id, GROUP_CONCAT(st.name ORDER BY st.id SEPARATOR '、') stores
                      FROM biz_scope_store ss JOIN store st ON st.id = ss.store_id
                     GROUP BY ss.scope_id) s ON s.scope_id = b.id
         ${where}
        ORDER BY b.id DESC`, args);
        return rows.map((r) => {
            const rules = this.parseRules(r.rule_json);
            return {
                id: Number(r.id),
                name: r.name,
                memo: r.memo,
                status: Number(r.status),
                productCount: Number(r.product_count || 0),
                storeCount: Number(r.store_count || 0),
                storeNames: r.store_names || '',
                rules,
                updatedAt: r.updated_at,
            };
        });
    }
    async detail(id) {
        const row = await this.db.one('SELECT * FROM biz_scope WHERE id = ?', [Number(id)]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '模板不存在');
        const storeIds = (await this.db.query('SELECT store_id FROM biz_scope_store WHERE scope_id = ? ORDER BY store_id', [Number(id)])).map((r) => Number(r.store_id));
        return {
            id: Number(row.id),
            name: row.name,
            memo: row.memo,
            status: Number(row.status),
            productCount: Number(row.product_count || 0),
            storeIds,
            rules: this.parseRules(row.rule_json),
        };
    }
    async save(body) {
        const id = Number(body?.id || 0);
        const name = String(body?.name || '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填模板名称');
        if (name.length > 50)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '模板名称最长 50 个字');
        const memo = String(body?.memo || '').slice(0, 200);
        const status = Number(body?.status) === 0 ? 0 : 1;
        const rules = this.normalizeRules(body?.rules);
        const storeIds = this.ids(body?.storeIds);
        storeIds.forEach((n) => (0, context_1.assertStoreAccess)(n));
        const dup = await this.db.one('SELECT id FROM biz_scope WHERE name = ? AND id <> ? LIMIT 1', [name, id]);
        if (dup)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `模板名称「${name}」已存在`);
        if (storeIds.length) {
            const taken = await this.db.query(`SELECT ss.store_id, st.name store_name, b.name scope_name
           FROM biz_scope_store ss
           JOIN biz_scope b ON b.id = ss.scope_id
           LEFT JOIN store st ON st.id = ss.store_id
          WHERE ss.store_id IN (?) AND ss.scope_id <> ?`, [storeIds, id || -1]);
            if (taken.length) {
                const t = taken[0];
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `门店「${t.store_name || t.store_id}」已经挂在「${t.scope_name}」上，请先从那边移除`);
            }
        }
        let scopeId = id;
        await this.db.transaction(async (tx) => {
            if (scopeId) {
                await tx.execute(`UPDATE biz_scope SET name = ?, memo = ?, status = ?, rule_json = ?, updated_at = NOW() WHERE id = ?`, [name, memo, status, JSON.stringify(rules), scopeId]);
            }
            else {
                const r = await tx.execute(`INSERT INTO biz_scope (name, memo, status, rule_json, product_count, store_count, created_at, updated_at)
           VALUES (?,?,?,?,0,0,NOW(),NOW())`, [name, memo, status, JSON.stringify(rules)]);
                scopeId = Number(r.insertId);
            }
            await tx.execute('DELETE FROM biz_scope_store WHERE scope_id = ?', [scopeId]);
            for (const sid of storeIds) {
                await tx.execute('INSERT INTO biz_scope_store (scope_id, store_id) VALUES (?,?)', [scopeId, sid]);
            }
            await tx.execute('UPDATE biz_scope SET store_count = (SELECT COUNT(*) FROM biz_scope_store WHERE scope_id = ?) WHERE id = ?', [scopeId, scopeId]);
        });
        const rebuilt = await this.rebuild(scopeId);
        return { id: scopeId, productCount: rebuilt.count };
    }
    async remove(id) {
        const sid = Number(id) || 0;
        await this.db.transaction(async (tx) => {
            await tx.execute('DELETE FROM biz_scope_store WHERE scope_id = ?', [sid]);
            await tx.execute('DELETE FROM biz_scope_product WHERE scope_id = ?', [sid]);
            await tx.execute('DELETE FROM biz_scope_manual WHERE scope_id = ?', [sid]);
            await tx.execute('DELETE FROM biz_scope WHERE id = ?', [sid]);
        });
        return { ok: true };
    }
    async rebuildAll() {
        const rows = await this.db.query('SELECT id FROM biz_scope');
        let total = 0;
        for (const r of rows) {
            const x = await this.rebuild(Number(r.id));
            total += x.count;
        }
        return { scopes: rows.length, total };
    }
    async ofProduct(productId) {
        const pid = Number(productId) || 0;
        const scopes = await this.db.query('SELECT id, name, status, product_count FROM biz_scope ORDER BY id');
        const inRows = await this.db.query('SELECT scope_id, source FROM biz_scope_product WHERE product_id = ?', [pid]);
        const manRows = await this.db.query('SELECT scope_id, kind FROM biz_scope_manual WHERE product_id = ?', [pid]);
        const inMap = new Map();
        inRows.forEach((r) => inMap.set(Number(r.scope_id), Number(r.source)));
        const manMap = new Map();
        manRows.forEach((r) => manMap.set(Number(r.scope_id), Number(r.kind)));
        return scopes.map((s) => {
            const id = Number(s.id);
            const kind = manMap.get(id) || 0;
            return {
                id,
                name: s.name,
                status: Number(s.status),
                inScope: inMap.has(id),
                manual: kind,
            };
        });
    }
    async setProductScope(productId, scopeId, action) {
        const pid = Number(productId) || 0;
        const sid = Number(scopeId) || 0;
        if (!pid || !sid)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '参数不全');
        const act = String(action || '').trim();
        if (act === 'auto') {
            await this.db.execute('DELETE FROM biz_scope_manual WHERE scope_id = ? AND product_id = ?', [sid, pid]);
        }
        else if (act === 'include' || act === 'exclude') {
            await this.db.execute(`INSERT INTO biz_scope_manual (scope_id, product_id, kind, created_at) VALUES (?,?,?,NOW())
         ON DUPLICATE KEY UPDATE kind = VALUES(kind)`, [sid, pid, act === 'include' ? 1 : 2]);
        }
        else {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '未知操作');
        }
        await this.refreshProduct(pid);
        const b = await this.db.one('SELECT name FROM biz_scope WHERE id = ?', [sid]);
        return { ok: true, scopeName: b?.name || '' };
    }
    async options() {
        const cats = await this.db.query(`SELECT id, IFNULL(parent_id,0) pid, name FROM product_category
        WHERE is_deleted = 0 ORDER BY sort, id`).catch(() => []);
        const brands = await this.db.query('SELECT id, name FROM brand WHERE status <> 0 ORDER BY id').catch(() => []);
        const suppliers = await this.db.query('SELECT id, name FROM supplier WHERE status <> 0 ORDER BY id').catch(() => []);
        const stores = await this.db.query(`SELECT st.id, st.name, IFNULL(ss.scope_id, 0) scope_id
         FROM store st LEFT JOIN biz_scope_store ss ON ss.store_id = st.id
        WHERE st.is_deleted = 0 ORDER BY st.id`).catch(() => []);
        const byId = new Map();
        cats.forEach((c) => byId.set(Number(c.id), c));
        const withPath = cats.map((c) => {
            const parts = [];
            let cur = Number(c.id);
            for (let i = 0; i < 20 && cur > 0; i++) {
                const n = byId.get(cur);
                if (!n)
                    break;
                parts.unshift(n.name);
                cur = Number(n.pid) || 0;
            }
            return { id: Number(c.id), pid: Number(c.pid) || 0, name: c.name, path: parts.join(' / ') };
        });
        return {
            categories: withPath,
            brands: brands.map((b) => ({ id: Number(b.id), name: b.name })),
            suppliers: suppliers.map((s) => ({ id: Number(s.id), name: s.name })),
            stores: stores.map((s) => ({ id: Number(s.id), name: s.name, scopeId: Number(s.scope_id) })),
        };
    }
};
exports.BizScopeService = BizScopeService;
exports.BizScopeService = BizScopeService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], BizScopeService);
//# sourceMappingURL=bizscope.service.js.map