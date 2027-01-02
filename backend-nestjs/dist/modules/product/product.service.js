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
var ProductService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProductService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const product_rules_1 = require("../../infra/product-rules");
const code_1 = require("../../infra/code");
const barcode_1 = require("../../common/barcode");
const package_util_1 = require("../../infra/package.util");
const bizscope_service_1 = require("../bizscope/bizscope.service");
const custom_field_service_1 = require("../custom-field/custom-field.service");
const FRESH_BARCODE_SEQ_KEY = 'fresh_barcode_seq';
const INSTORE_BARCODE_SEQ_KEY = 'instore_barcode_seq';
let ProductService = class ProductService {
    static { ProductService_1 = this; }
    db;
    rules;
    codes;
    bizScope;
    custom;
    constructor(db, rules, codes, bizScope, custom) {
        this.db = db;
        this.rules = rules;
        this.codes = codes;
        this.bizScope = bizScope;
        this.custom = custom;
    }
    normalizePriceType(value) {
        const n = Number(value);
        return n === 2 || n === 3 ? n : 1;
    }
    normalizeFresh(priceType, value) {
        if (priceType === 1)
            return false;
        return value === true || value === 1 || String(value) === 'true';
    }
    normalizeStatus(value, fallback) {
        if (value === undefined || value === null || value === '') {
            const fb = Number(fallback);
            return [1, 2, 3, 4, 5].includes(fb) ? fb : 2;
        }
        const n = Number(value);
        if ([1, 2, 3, 4, 5].includes(n))
            return n;
        if (n === 0)
            return 4;
        return 2;
    }
    ean13Check(prefix12) {
        let sum = 0;
        for (let i = 0; i < 12; i++)
            sum += Number(prefix12[i] || 0) * (i % 2 === 0 ? 1 : 3);
        return String((10 - (sum % 10)) % 10);
    }
    async genRetailBarcode() {
        await this.db.execute(`INSERT IGNORE INTO sys_config (store_id,config_key,config_value,remark) VALUES (0,?,?,?)`, [INSTORE_BARCODE_SEQ_KEY, '0', '无码商品店内码自增序号（20 开头 13 位）']);
        const row = await this.db.one(`SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=?`, [INSTORE_BARCODE_SEQ_KEY]);
        let seq = Number(row?.config_value || 0);
        for (let i = 0; i < 200; i++) {
            seq += 1;
            const body = '20' + String(seq % 10000000000).padStart(10, '0');
            const code = body + this.ean13Check(body);
            const hit = await this.db.one('SELECT id FROM product WHERE barcode=? LIMIT 1', [code]);
            if (!hit) {
                await this.db.execute(`UPDATE sys_config SET config_value=? WHERE store_id=0 AND config_key=?`, [String(seq), INSTORE_BARCODE_SEQ_KEY]);
                return code;
            }
        }
        const body = '20' + String(Math.floor(Math.random() * 1e10)).padStart(10, '0');
        return body + this.ean13Check(body);
    }
    async genBarcode(fresh) {
        if (fresh)
            return this.peekFreshBarcode();
        return this.genRetailBarcode();
    }
    async peekFreshBarcode() {
        await this.db.execute(`INSERT IGNORE INTO sys_config (store_id,config_key,config_value,remark) VALUES (0,?,?,?)`, [FRESH_BARCODE_SEQ_KEY, '00000', '生鲜商品5位条码自增序号']);
        const row = await this.db.one(`SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=?`, [FRESH_BARCODE_SEQ_KEY]);
        return String(Number(row?.config_value || 0) + 1).padStart(5, '0');
    }
    async nextFreshBarcode() {
        return this.db.transaction(async (tx) => {
            await tx.execute(`INSERT IGNORE INTO sys_config (store_id,config_key,config_value,remark)
         VALUES (0,?,?,?)`, [FRESH_BARCODE_SEQ_KEY, '00000', '生鲜商品5位条码自增序号']);
            const row = await tx.one(`SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=? FOR UPDATE`, [FRESH_BARCODE_SEQ_KEY]);
            let next = Number(row?.config_value || 0);
            let value = '';
            for (let i = 0; i < 200; i++) {
                next += 1;
                value = String(next).padStart(5, '0');
                const dup = await tx.one('SELECT (EXISTS(SELECT 1 FROM product WHERE barcode=?)) AS used', [value]);
                if (!Number(dup?.used))
                    break;
            }
            await tx.execute(`UPDATE sys_config SET config_value=? WHERE store_id=0 AND config_key=?`, [value, FRESH_BARCODE_SEQ_KEY]);
            return value;
        });
    }
    async categoryWithDescendants(categoryId) {
        const rows = await this.db.query('SELECT id, parent_id FROM product_category WHERE is_deleted=0 AND (store_id=? OR store_id=0)', [(0, context_1.currentStoreId)()]);
        const ids = [categoryId];
        const walk = (pid) => {
            rows.filter((r) => Number(r.parent_id || 0) === pid).forEach((r) => {
                const id = Number(r.id);
                if (!ids.includes(id)) {
                    ids.push(id);
                    walk(id);
                }
            });
        };
        walk(categoryId);
        return ids;
    }
    async storePrices(storeId, ids) {
        const map = new Map();
        if (!ids.length || !(Number(storeId) > 0))
            return map;
        const rows = await this.db.query(`SELECT * FROM store_product_price WHERE store_id=? AND product_id IN (${ids.map(() => '?').join(',')})`, [Number(storeId), ...ids.map((x) => Number(x))]);
        for (const r of rows)
            map.set(Number(r.product_id), r);
        return map;
    }
    mergeStorePrice(row, ov) {
        if (!row || !ov)
            return row;
        const cols = [
            ['sale_price', 'sale_price'], ['member_price', 'member_price'],
            ['member_price1', 'member_price1'], ['member_price2', 'member_price2'], ['member_price3', 'member_price3'],
            ['min_sale_price', 'min_sale_price'], ['cost_price', 'cost_price'],
        ];
        let hit = 0;
        for (const [col] of cols) {
            if (ov[col] != null) {
                row[col] = ov[col];
                hit++;
            }
        }
        if (hit)
            row.store_price_flag = 1;
        return row;
    }
    async list(f = {}, page = 1, size = 20) {
        const storeId = (0, context_1.currentStoreId)();
        const viewStore = Number(f.storeId || 0) || 0;
        if (viewStore > 0)
            (0, context_1.assertStoreAccess)(viewStore);
        const where = ['p.is_deleted=0'];
        const params = [];
        const scope = (0, context_1.scopeStoreId)();
        if (scope != null) {
            where.push('(p.store_id=? OR p.store_id=0)');
            params.push(scope);
        }
        if (f.name) {
            where.push('p.name LIKE ?');
            params.push(`%${f.name}%`);
        }
        if (f.barcode) {
            where.push('p.barcode LIKE ?');
            params.push(`%${f.barcode}%`);
        }
        if (f.sku) {
            where.push('p.sku LIKE ?');
            params.push(`%${String(f.sku).trim()}%`);
        }
        if (f.mnemonic) {
            where.push('p.mnemonic LIKE ?');
            params.push(`%${f.mnemonic}%`);
        }
        if (f.categoryId) {
            const ids = await this.categoryWithDescendants(Number(f.categoryId));
            where.push(`p.category_id IN (${ids.map(() => '?').join(',')})`);
            params.push(...ids);
        }
        if (f.brandId) {
            where.push('p.brand_id=?');
            params.push(f.brandId);
        }
        if (f.supplierId) {
            where.push('p.supplier_id=?');
            params.push(f.supplierId);
        }
        if (f.statuses !== undefined && f.statuses !== '' && f.statuses != null) {
            const list = String(f.statuses).split(',').map((x) => Number(x)).filter((x) => x > 0);
            if (list.length) {
                where.push(`p.status IN (${list.map(() => '?').join(',')})`);
                params.push(...list);
            }
        }
        else if (f.status !== undefined && f.status !== '' && f.status != null) {
            where.push('p.status=?');
            params.push(Number(f.status));
        }
        if (f.businessType) {
            where.push('p.business_type=?');
            params.push(Number(f.businessType));
        }
        if (f.priceType) {
            where.push('p.price_type=?');
            params.push(Number(f.priceType));
        }
        if (f.displayFlag !== undefined && f.displayFlag !== '' && f.displayFlag != null) {
            where.push('p.display_flag=?');
            params.push(Number(f.displayFlag));
        }
        if (f.pointsFlag !== undefined && f.pointsFlag !== '' && f.pointsFlag != null) {
            where.push('p.points_flag=?');
            params.push(Number(f.pointsFlag));
        }
        if (f.freshFlag !== undefined && f.freshFlag !== '' && f.freshFlag != null) {
            where.push('p.attr_fresh=?');
            params.push(Number(f.freshFlag) === 0 ? 0 : 1);
        }
        if (f.attr === 'fresh')
            where.push('p.attr_fresh=1');
        if (f.attr === 'daily')
            where.push('p.attr_daily=1');
        if (f.attr === 'hot')
            where.push('p.attr_hot=1');
        if (f.attr === 'weigh')
            where.push('p.is_weigh=1');
        if (f.dateFrom) {
            where.push('p.created_at>=?');
            params.push(`${String(f.dateFrom).slice(0, 10)} 00:00:00`);
        }
        if (f.dateTo) {
            where.push('p.created_at<=?');
            params.push(`${String(f.dateTo).slice(0, 10)} 23:59:59`);
        }
        if (f.ext) {
            let ext = f.ext;
            if (typeof ext === 'string') {
                try {
                    ext = JSON.parse(ext);
                }
                catch {
                    ext = null;
                }
            }
            if (ext && typeof ext === 'object' && !Array.isArray(ext)) {
                for (const [k, v] of Object.entries(ext)) {
                    if (!/^[a-z][a-z0-9_]{0,39}$/.test(k))
                        continue;
                    const val = String(v ?? '').trim();
                    if (!val)
                        continue;
                    where.push('JSON_UNQUOTE(JSON_EXTRACT(p.ext_json, ?)) LIKE ?');
                    params.push(`$.${k}`, `%${val}%`);
                }
            }
        }
        const w = where.join(' AND ');
        const limitPack = this.stockLimitPackSql(storeId);
        const kw = String(f.keyword || '').trim();
        let totalSql = `SELECT COUNT(*) c FROM product p WHERE ${w}`;
        let totalParams = [...params];
        let pageIdSql = `SELECT p.id FROM product p WHERE ${w} ORDER BY p.id LIMIT ? OFFSET ?`;
        let pageIdParams = [...params, size, (page - 1) * size];
        if (kw) {
            const pre = this.keywordPrefixBranches(kw, w, params);
            const mid = this.keywordMidBranches(kw, w, params);
            const all = [...pre, ...mid];
            const unionSql = all.map((b) => b.sql).join(' UNION ');
            const unionParams = all.reduce((acc, b) => acc.concat(b.params), []);
            let probe = null;
            let unionErr = false;
            try {
                probe = await this.db.one(`SELECT 1 x FROM (${unionSql}) t LIMIT 1`, unionParams);
            }
            catch {
                unionErr = true;
            }
            if (!unionErr && probe) {
                totalSql = `SELECT COUNT(*) c FROM (${unionSql}) t`;
                totalParams = unionParams;
                pageIdSql = `SELECT id FROM (${unionSql}) t ORDER BY id LIMIT ? OFFSET ?`;
                pageIdParams = [...unionParams, size, (page - 1) * size];
            }
            else if (!unionErr && this.ngramTrusted(kw)) {
                totalSql = 'SELECT 0 c';
                totalParams = [];
                pageIdSql = 'SELECT id FROM product WHERE 1=0';
                pageIdParams = [];
            }
            else {
                const fuzzy = '(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ? OR p.mnemonic LIKE ?)';
                const fp = [`%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`];
                totalSql = `SELECT COUNT(*) c FROM product p WHERE ${w} AND ${fuzzy}`;
                totalParams = [...params, ...fp];
                pageIdSql = `SELECT p.id FROM product p WHERE ${w} AND ${fuzzy} ORDER BY p.id LIMIT ? OFFSET ?`;
                pageIdParams = [...params, ...fp, size, (page - 1) * size];
            }
        }
        const [totalRow, idRows] = await Promise.all([
            this.db.one(totalSql, totalParams),
            this.db.query(pageIdSql, pageIdParams),
        ]);
        const ids = idRows.map((r) => Number(r.id)).filter((n) => n > 0);
        const rows = ids.length
            ? await this.db.query(`SELECT p.*, c.name category_name, c.code category_code, b.name brand_name, b.code brand_code,
              s.name supplier_name, u.name unit_name,
              COALESCE((SELECT SUM(iv.available_quantity) FROM inventory iv WHERE iv.product_id=p.id),0) stock_total,
              ${viewStore > 0 ? 'COALESCE(i.available_quantity,0)' : 'NULL'} stock,
              ${limitPack} stock_limit_pack,
              (SELECT COUNT(*) FROM product_grade g WHERE g.product_id=p.id AND g.status=1) grade_count
       FROM product p
       LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=?
       LEFT JOIN product_category c ON c.id=p.category_id
       LEFT JOIN brand b ON b.id=p.brand_id
       LEFT JOIN supplier s ON s.id=p.supplier_id
       LEFT JOIN product_unit u ON u.id=p.unit_id
       WHERE p.id IN (${ids.map(() => '?').join(',')}) ORDER BY p.id`, [viewStore > 0 ? viewStore : storeId, ...ids])
            : [];
        const total = Number(totalRow?.c ?? 0);
        const stockMap = new Map();
        const allStores = viewStore <= 0;
        const [invRows, storeList, ovMap] = await Promise.all([
            allStores && ids.length
                ? this.db.query(`SELECT iv.product_id pid, iv.store_id sid, st.name sname, st.code scode,
                  COALESCE(iv.available_quantity,0) qty, COALESCE(iv.quantity,0) qty_total
           FROM inventory iv LEFT JOIN store st ON st.id=iv.store_id
           WHERE iv.product_id IN (${ids.map(() => '?').join(',')})
           ORDER BY st.id, iv.warehouse_id`, ids)
                : Promise.resolve([]),
            allStores
                ? this.db.query('SELECT id, name, code FROM store ORDER BY id')
                : Promise.resolve([]),
            this.storePrices(storeId, ids),
        ]);
        {
            for (const iv of invRows) {
                const k = Number(iv.pid);
                const arr = stockMap.get(k) || [];
                const hit = arr.find((x) => x.storeId === Number(iv.sid));
                if (hit)
                    hit.qty += Number(iv.qty || 0);
                else
                    arr.push({
                        storeId: Number(iv.sid),
                        storeName: iv.sname || `门店${iv.sid}`,
                        storeCode: iv.scode ?? '',
                        qty: Number(iv.qty || 0),
                    });
                stockMap.set(k, arr);
            }
        }
        if (allStores) {
            for (const [k, arr] of stockMap) {
                const full = [];
                for (const st of storeList) {
                    const hit = arr.find((x) => x.storeId === Number(st.id));
                    full.push({
                        storeId: Number(st.id), storeName: st.name, storeCode: st.code ?? '',
                        qty: hit ? hit.qty : 0,
                    });
                }
                stockMap.set(k, full);
            }
            if (storeList.length) {
                for (const r of rows) {
                    const k = Number(r.id);
                    if (!stockMap.has(k)) {
                        stockMap.set(k, storeList.map((st) => ({ storeId: Number(st.id), storeName: st.name, storeCode: st.code ?? '', qty: 0 })));
                    }
                }
            }
        }
        return {
            records: rows.map((r) => this.vo({
                ...this.mergeStorePrice(r, ovMap.get(Number(r.id))),
                stock: r.stock != null ? r.stock : r.stock_total,
                stocks: stockMap.get(Number(r.id)) || (viewStore > 0
                    ? [{ storeId: viewStore, storeName: '', storeCode: '', qty: Number(r.stock ?? r.stock_total ?? 0) }]
                    : []),
            })),
            total, page, size,
        };
    }
    keywordPrefixBranches(kw, cond, condParams) {
        const esc = kw.replace(/[\\%_]/g, (s) => `\\${s}`);
        const like = `${esc}%`;
        const out = [
            { sql: `SELECT p.id FROM product p WHERE ${cond} AND p.name LIKE ?`, params: [...condParams, like] },
        ];
        if (kw.length >= 3) {
            for (const f of ['sku', 'barcode', 'mnemonic']) {
                out.push({ sql: `SELECT p.id FROM product p WHERE ${cond} AND p.${f} LIKE ?`, params: [...condParams, like] });
            }
        }
        return out;
    }
    keywordMidBranches(kw, cond, condParams) {
        if (kw.length < 2)
            return [];
        if (!/[\u4e00-\u9fff]/.test(kw))
            return [];
        const phrase = kw.replace(/["\\@()~*+\-<>]/g, ' ');
        return [{
                sql: `SELECT p.id FROM product p WHERE ${cond} AND MATCH(p.name) AGAINST(? IN BOOLEAN MODE)`,
                params: [...condParams, `"${phrase}"`],
            }];
    }
    ngramTrusted(kw) {
        return /[\u4e00-\u9fff]/.test(kw) && kw.length >= 2 && !/\s/.test(kw);
    }
    async getByBarcode(barcode) {
        const storeId = (0, context_1.currentStoreId)();
        const key = String(barcode ?? '').trim();
        const hitCols = `p.id,p.sku,p.name,p.spec,p.packing_unit,p.barcode,p.sale_price,p.status,
              COALESCE(i.available_quantity,0) stock`;
        const hitByField = (field) => this.db.query(`SELECT ${hitCols}
       FROM product p LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=?
       WHERE p.${field}=? AND p.is_deleted=0 AND (p.store_id=? OR p.store_id=0)
       ORDER BY p.id LIMIT 30`, [storeId, key, storeId]);
        const hitSeen = new Set();
        const hit = [...(await hitByField('barcode')), ...(await hitByField('sku'))]
            .filter((r) => (hitSeen.has(Number(r.id)) ? false : (hitSeen.add(Number(r.id)), true)))
            .sort((a, b) => Number(a.id) - Number(b.id))
            .slice(0, 30);
        if (hit.length > 1) {
            return {
                multiple: true,
                barcode: key,
                candidates: hit.map((r) => ({
                    id: r.id, sku: r.sku, name: r.name, spec: r.spec, unit: r.packing_unit,
                    salePrice: r.sale_price, status: r.status, stock: Number(r.stock || 0),
                })),
            };
        }
        const byKey = async (k) => {
            const byField = (field) => this.db.one(`SELECT p.*, COALESCE(i.available_quantity,0) stock FROM product p
         LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=?
         WHERE p.${field}=? AND p.is_deleted=0 AND (p.store_id=? OR p.store_id=0) LIMIT 1`, [storeId, k, storeId]);
            return (await byField('barcode')) || (await byField('sku'));
        };
        let p = await byKey(key);
        let pkg = null;
        if (!p) {
            const row = await this.db.one(`SELECT p.*, COALESCE(i.available_quantity,0) stock,
                pp.id AS pp_id, pp.name AS pp_name, pp.factor AS pp_factor, pp.sale_price AS pp_price
         FROM product_package pp
         JOIN product p ON p.id=pp.product_id
         LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=?
         WHERE pp.barcode=? AND pp.status=1 AND p.is_deleted=0
           AND (p.store_id=? OR p.store_id=0) LIMIT 1`, [storeId, key, storeId]);
            if (row) {
                pkg = { id: row.pp_id, name: row.pp_name, factor: Number(row.pp_factor), salePrice: row.pp_price };
                p = row;
            }
        }
        if (!p) {
            p = await this.db.one(`SELECT p.*, COALESCE(i.available_quantity,0) stock
         FROM product_barcode pb
         JOIN product p ON p.id=pb.product_id
         LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=?
         WHERE pb.barcode=? AND pb.status=1 AND p.is_deleted=0
           AND (p.store_id=? OR p.store_id=0) LIMIT 1`, [storeId, key, storeId]);
        }
        let gradeRow = null;
        if (!p) {
            gradeRow = await this.byGradeBarcode(key, storeId);
            if (gradeRow)
                p = gradeRow;
        }
        const scaleCfg = await this.rules.scaleConfig();
        const scale = (0, barcode_1.parseScaleBarcode)(key, scaleCfg);
        if (!p && scale) {
            p = await byKey(scale.plu);
            if (!p) {
                gradeRow = await this.byGradeBarcode(scale.plu, storeId);
                if (gradeRow)
                    p = gradeRow;
            }
        }
        if (!p)
            throw new result_1.BizException(result_1.Code.BARCODE_NOT_FOUND, '条码未找到对应商品');
        if (![1, 2, 3].includes(Number(p.status))) {
            throw new result_1.BizException(result_1.Code.PRODUCT_OFF_SHELF, '商品已停售或淘汰');
        }
        this.mergeStorePrice(p, (await this.storePrices(storeId, [Number(p.id)])).get(Number(p.id)));
        const vo = this.vo(p);
        const hitBarcode = gradeRow ? String(gradeRow.g_barcode) : String(p.barcode ?? '').trim();
        if (gradeRow) {
            vo.gradeId = Number(gradeRow.g_id);
            vo.gradeName = String(gradeRow.g_name ?? '');
            vo.barcode = String(gradeRow.g_barcode ?? '');
            vo.salePrice = Number(gradeRow.g_price ?? 0);
            vo.memberPrice = null;
            vo.memberPrice1 = null;
            vo.memberPrice2 = null;
            vo.memberPrice3 = null;
            vo.name = `${p.name} ${gradeRow.g_name}`;
        }
        if (pkg) {
            vo.packageId = pkg.id;
            vo.packageName = pkg.name;
            vo.packageFactor = pkg.factor;
            if (pkg.salePrice != null)
                vo.salePrice = Number(pkg.salePrice);
        }
        if (scale && scale.plu === hitBarcode) {
            const isPiece = !(Number(p.is_weigh) === 1 || Number(p.price_type) === 2);
            if (isPiece) {
                vo.scaleCount = (0, barcode_1.scalePieceCount)(scale, scaleCfg);
                vo.scaleQty = null;
                vo.scaleAmount = null;
            }
            else {
                vo.scaleCount = null;
                vo.scaleQty = scale.qty ?? null;
                vo.scaleAmount = scale.amount ?? null;
            }
            vo.scaleMode = scale.mode;
        }
        return vo;
    }
    async byGradeBarcode(barcode, storeId) {
        return this.db.one(`SELECT p.*, COALESCE(i.available_quantity,0) stock,
              g.id AS g_id, g.name AS g_name, g.barcode AS g_barcode, g.sale_price AS g_price
       FROM product_grade g
       JOIN product p ON p.id=g.product_id
       LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=?
       WHERE g.barcode=? AND g.status=1 AND p.is_deleted=0
         AND (p.store_id=? OR p.store_id=0) LIMIT 1`, [storeId, String(barcode ?? '').trim(), storeId]);
    }
    async gradesOf(productId) {
        const rows = await this.db.query(`SELECT * FROM product_grade WHERE product_id=? ORDER BY level_no, sort, id`, [productId]);
        return rows.map((r) => ({
            id: Number(r.id),
            levelNo: Number(r.level_no),
            name: r.name,
            barcode: r.barcode,
            salePrice: Number(r.sale_price),
            pluNo: r.plu_no != null ? Number(r.plu_no) : null,
            status: Number(r.status),
        }));
    }
    async saveGrades(productId, list) {
        const product = await this.db.one('SELECT id, name, barcode, sale_price FROM product WHERE id=? AND is_deleted=0', [productId]);
        if (!product)
            throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, '商品不存在');
        const rows = Array.isArray(list) ? list : [];
        const clean = [];
        const seen = new Set();
        for (let i = 0; i < rows.length; i++) {
            const r = rows[i] ?? {};
            const name = String(r.name ?? '').trim();
            const barcode = String(r.barcode ?? '').trim();
            const price = Number(r.salePrice ?? r.sale_price ?? 0);
            if (!name)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `第 ${i + 1} 个等级没填名称`);
            if (!barcode)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `等级「${name}」没填条码`);
            if (!Number.isFinite(price) || price < 0)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `等级「${name}」售价不合法`);
            if (seen.has(barcode))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `条码 ${barcode} 在本次保存里重复`);
            seen.add(barcode);
            if (barcode === String(product.barcode ?? '').trim()) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `条码 ${barcode} 是主商品自己的条码，等级要换一个`);
            }
            const dupProduct = await this.db.one('SELECT id FROM product WHERE barcode=? AND is_deleted=0 AND id<>? LIMIT 1', [barcode, productId]);
            if (dupProduct)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `条码 ${barcode} 已被其它商品占用`);
            const dupPkg = await this.db.one('SELECT id FROM product_package WHERE barcode=? LIMIT 1', [barcode]);
            if (dupPkg)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `条码 ${barcode} 已被商品包装占用`);
            const dupGrade = await this.db.one('SELECT id FROM product_grade WHERE barcode=? AND product_id<>? LIMIT 1', [barcode, productId]);
            if (dupGrade)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `条码 ${barcode} 已被其它商品的等级占用`);
            clean.push({ name, barcode, price, levelNo: i + 1, pluNo: i + 2 });
        }
        await this.db.transaction(async (tx) => {
            await tx.execute('DELETE FROM product_grade WHERE product_id=?', [productId]);
            for (const g of clean) {
                await tx.insert('product_grade', {
                    store_id: (0, context_1.currentStoreId)(), product_id: productId,
                    level_no: g.levelNo, name: g.name, barcode: g.barcode,
                    sale_price: g.price, plu_no: g.pluNo, status: 1, sort: g.levelNo,
                });
            }
            await tx.execute('UPDATE product SET grade_flag=? WHERE id=?', [clean.length ? 1 : 0, productId]);
        });
        return this.gradesOf(productId);
    }
    async storePricesOf(productId) {
        const p = await this.db.one(`SELECT id, name, sku, barcode, store_id, sale_price, member_price, min_sale_price, cost_price
       FROM product WHERE id=? AND is_deleted=0`, [productId]);
        if (!p)
            throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, '商品不存在');
        const user = (0, context_1.currentUser)();
        const isHq = !!user.isHeadquarters;
        const myStoreId = Number(user.storeId ?? 0);
        const scopeSql = isHq ? '' : ' AND sp.store_id=?';
        const scopeParams = isHq ? [] : [myStoreId];
        const rows = await this.db.query(`SELECT sp.*, s.name store_name, s.code store_code, s.type store_type,
              pc.bill_no, pc.bill_date, pc.price_flags, pc.audit_time, pc.audit_user_name,
              u.real_name editor_name
       FROM store_product_price sp
       LEFT JOIN store s ON s.id=sp.store_id
       LEFT JOIN price_change pc ON pc.id=sp.source_bill_id
       LEFT JOIN sys_user u ON u.id=sp.updated_by
       WHERE sp.product_id=?${scopeSql}
       ORDER BY sp.store_id`, [productId, ...scopeParams]);
        const total = await this.db.one('SELECT COUNT(*) c FROM store WHERE is_deleted=0 AND (type IS NULL OR type<>1)');
        const num = (v) => (v == null || v === '' ? null : Number(v));
        const money = (v) => (v == null || v === '' ? null : Number(v).toFixed(2));
        const dt = (v) => {
            if (!v)
                return null;
            if (!(v instanceof Date))
                return String(v);
            const pad = (n) => String(n).padStart(2, '0');
            return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())} ${pad(v.getHours())}:${pad(v.getMinutes())}:${pad(v.getSeconds())}`;
        };
        const KIND = { retail: '零售价', member: '会员价', min: '最低售价', cost: '进价' };
        const base = {
            salePrice: money(p.sale_price), memberPrice: money(p.member_price),
            minSalePrice: money(p.min_sale_price), costPrice: money(p.cost_price),
        };
        return {
            productId: Number(p.id),
            name: p.name,
            code: p.sku ?? '',
            barcode: p.barcode ?? '',
            base,
            ownStoreOnly: Number(p.store_id) > 0,
            storeCount: isHq ? Number(total?.c || 0) : 1,
            rows: rows.filter((r) => !(isHq && Number(r.store_type) === 1)).map((r) => {
                const flags = String(r.price_flags || '').split(',').filter(Boolean);
                const sale = num(r.sale_price);
                return {
                    storeId: Number(r.store_id),
                    storeName: r.store_name || `门店${r.store_id}`,
                    storeCode: r.store_code || '',
                    salePrice: money(r.sale_price),
                    memberPrice: money(r.member_price),
                    minSalePrice: money(r.min_sale_price),
                    costPrice: money(r.cost_price),
                    saleDiff: sale != null && p.sale_price != null ? (sale - Number(p.sale_price)).toFixed(2) : null,
                    flagsText: flags.map((k) => KIND[k] || k).join('、'),
                    sourceBillId: r.source_bill_id != null ? Number(r.source_bill_id) : null,
                    billNo: r.bill_no || '',
                    auditTime: dt(r.audit_time) || dt(r.updated_at),
                    editor: r.audit_user_name || r.editor_name || '',
                };
            }),
        };
    }
    async storeSuppliersOf(productId) {
        const p = await this.db.one(`SELECT p.id, p.name, p.sku, p.barcode, p.store_id, p.supplier_id, s.name supplier_name
       FROM product p LEFT JOIN supplier s ON s.id=p.supplier_id
       WHERE p.id=? AND p.is_deleted=0`, [productId]);
        if (!p)
            throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, '商品不存在');
        const user = (0, context_1.currentUser)();
        const isHq = !!user.isHeadquarters;
        const myStoreId = Number(user.storeId ?? 0);
        const stores = await this.db.query(`SELECT id, name, code FROM store
       WHERE is_deleted=0 AND (type IS NULL OR type<>1) ${isHq ? '' : 'AND id=?'}
       ORDER BY id`, isHq ? [] : [myStoreId]);
        const recs = await this.db.query(`SELECT ss.*, s.name supplier_name FROM product_store_supplier ss
       LEFT JOIN supplier s ON s.id=ss.supplier_id WHERE ss.product_id=?`, [productId]);
        const recMap = new Map(recs.map((r) => [Number(r.store_id), r]));
        const pad = (n) => String(n).padStart(2, '0');
        const dt = (v) => {
            if (!v)
                return '';
            const d = v instanceof Date ? v : new Date(v);
            if (isNaN(d.getTime()))
                return String(v);
            return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
        };
        const SOURCE_TEXT = { hq: '总部默认', receive: '入库自动', manual: '手工指定' };
        const rows = stores.map((st) => {
            const rec = recMap.get(Number(st.id));
            const manual = rec && Number(rec.manual) === 1;
            const hasReceive = !!(rec && Number(rec.in_times) > 0 && Number(rec.supplier_id) > 0);
            const recSupplierId = manual ? Number(rec.supplier_id || 0) : (hasReceive ? Number(rec.supplier_id) : 0);
            const supplierId = recSupplierId || Number(p.supplier_id || 0);
            const source = manual ? 'manual' : (hasReceive ? 'receive' : 'hq');
            return {
                storeId: Number(st.id),
                storeName: st.name || `门店${st.id}`,
                storeCode: st.code || '',
                supplierId: supplierId || null,
                supplierName: (recSupplierId ? rec.supplier_name : p.supplier_name) || '',
                source,
                sourceText: SOURCE_TEXT[source],
                manual,
                lastReceiptNo: rec?.last_receipt_no || '',
                lastReceiptAt: dt(rec?.last_receipt_at),
                inTimes: Number(rec?.in_times || 0),
                inQty: rec?.in_qty != null ? Number(rec.in_qty) : 0,
            };
        });
        return {
            productId: Number(p.id), name: p.name, code: p.sku ?? '', barcode: p.barcode ?? '',
            baseSupplierId: Number(p.supplier_id || 0), baseSupplierName: p.supplier_name || '',
            ownStoreOnly: Number(p.store_id) > 0,
            storeCount: stores.length,
            rows,
        };
    }
    async setStoreSupplier(productId, storeId, supplierId) {
        const p = await this.db.one('SELECT id FROM product WHERE id=? AND is_deleted=0', [productId]);
        if (!p)
            throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, '商品不存在');
        const st = await this.db.one('SELECT id, name FROM store WHERE id=? AND is_deleted=0', [storeId]);
        if (!st)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '门店不存在');
        const sid = Number(supplierId || 0);
        if (!sid) {
            await this.db.execute(`UPDATE product_store_supplier
            SET manual=0, supplier_id=IF(in_times>0, supplier_id, 0),
                last_receipt_no=IF(in_times>0, last_receipt_no, NULL),
                last_receipt_at=IF(in_times>0, last_receipt_at, NULL), updated_at=NOW()
          WHERE product_id=? AND store_id=?`, [productId, storeId]);
            return this.storeSuppliersOf(productId);
        }
        const sup = await this.db.one('SELECT id, name, store_id FROM supplier WHERE id=? AND status=1', [sid]);
        if (!sup)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '供应商不存在');
        const supStore = Number(sup.store_id || 0);
        if (supStore > 0 && supStore !== Number(storeId)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${sup.name}」是其他门店的专属供应商，本门店不能使用`);
        }
        const cur = await this.db.one('SELECT id FROM product_store_supplier WHERE product_id=? AND store_id=?', [productId, storeId]);
        if (cur) {
            await this.db.update('product_store_supplier', Number(cur.id), {
                supplier_id: sid, manual: 1, updated_at: new Date(),
            });
        }
        else {
            await this.db.insert('product_store_supplier', {
                product_id: productId, store_id: storeId, supplier_id: sid, manual: 1,
                in_times: 0, in_qty: 0, updated_at: new Date(),
            });
        }
        return this.storeSuppliersOf(productId);
    }
    async detail(id) {
        const storeId = (0, context_1.currentStoreId)();
        const p = await this.db.one(`SELECT p.*, c.name category_name, c.code category_code, b.name brand_name, b.code brand_code,
              s.name supplier_name, u.name unit_name, COALESCE(i.available_quantity,0) stock,
              cu.real_name created_by_name, uu.real_name updated_by_name
       FROM product p
       LEFT JOIN product_category c ON c.id=p.category_id
       LEFT JOIN brand b ON b.id=p.brand_id
       LEFT JOIN supplier s ON s.id=p.supplier_id
       LEFT JOIN product_unit u ON u.id=p.unit_id
       LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=?
       LEFT JOIN sys_user cu ON cu.id=p.created_by
       LEFT JOIN sys_user uu ON uu.id=p.updated_by
       WHERE p.id=? AND p.is_deleted=0`, [storeId, id]);
        if (!p)
            throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, '商品不存在');
        this.mergeStorePrice(p, (await this.storePrices(storeId, [Number(p.id)])).get(Number(p.id)));
        const vo = this.vo(p);
        const lim = await this.stockLimitRow(id, storeId);
        vo.safetyStock = lim ? Number(lim.safety_stock || 0) : 0;
        vo.maxStock = lim ? Number(lim.max_stock || 0) : 0;
        vo.stockLimitStoreId = lim?.store_id ? Number(lim.store_id) : null;
        vo.stockLimitStoreName = lim?.store_name ?? null;
        vo.packages = await this.listPackages(id);
        vo.barcodes = await this.listBarcodes(id);
        return vo;
    }
    async listBarcodes(productId) {
        const rows = await this.db.query('SELECT id, barcode, remark FROM product_barcode WHERE product_id=? AND status=1 ORDER BY id', [productId]);
        return rows.map((r) => ({
            id: Number(r.id), barcode: r.barcode ?? '', remark: r.remark ?? '',
        }));
    }
    async barcodesOf(productId) {
        return this.listBarcodes(productId);
    }
    async saveBarcodes(productId, input) {
        if (input === undefined || input === null)
            return;
        const product = await this.db.one('SELECT id, store_id, barcode FROM product WHERE id=? AND is_deleted=0', [productId]);
        if (!product)
            throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, '商品不存在');
        const rows = Array.isArray(input) ? input : [];
        const main = String(product.barcode ?? '').trim();
        const clean = [];
        const seen = new Set();
        for (let i = 0; i < rows.length; i++) {
            const r = rows[i] ?? {};
            const barcode = String(typeof r === 'string' ? r : (r.barcode ?? '')).trim();
            const remark = String(r?.remark ?? '').trim().slice(0, 100);
            if (!barcode)
                continue;
            if (seen.has(barcode))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `副条码 ${barcode} 在本商品里重复了`);
            seen.add(barcode);
            if (barcode === main)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `条码 ${barcode} 已经是主条码，不用再录一遍`);
            const dupProduct = await this.db.one('SELECT id FROM product WHERE barcode=? AND is_deleted=0 AND id<>? LIMIT 1', [barcode, productId]);
            if (dupProduct)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `条码 ${barcode} 已被其它商品的主条码占用`);
            const dupPkg = await this.db.one('SELECT id FROM product_package WHERE barcode=? AND product_id<>? LIMIT 1', [barcode, productId]);
            if (dupPkg)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `条码 ${barcode} 已被某个商品包装占用`);
            const dupGrade = await this.db.one('SELECT id FROM product_grade WHERE barcode=? AND product_id<>? LIMIT 1', [barcode, productId]);
            if (dupGrade)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `条码 ${barcode} 已被某个商品等级占用`);
            const dupAlt = await this.db.one('SELECT id FROM product_barcode WHERE barcode=? AND product_id<>? LIMIT 1', [barcode, productId]);
            if (dupAlt)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `条码 ${barcode} 已被其它商品占用`);
            clean.push({ barcode, remark });
        }
        await this.db.transaction(async (tx) => {
            await tx.execute('DELETE FROM product_barcode WHERE product_id=?', [productId]);
            for (const b of clean) {
                await tx.insert('product_barcode', {
                    product_id: productId, store_id: Number(product.store_id) || 0,
                    barcode: b.barcode, remark: b.remark, status: 1,
                });
            }
        });
    }
    async listPackages(productId) {
        const rows = await this.db.query(`SELECT * FROM product_package WHERE product_id=? AND status=1 ORDER BY sort, id`, [productId]);
        return rows.map((r) => ({
            id: r.id, name: r.name, factor: Number(r.factor),
            barcode: r.barcode ?? '', salePrice: r.sale_price != null ? Number(r.sale_price) : '',
            isBase: Number(r.is_base) === 1,
        }));
    }
    async packagesOf(productId) {
        return this.listPackages(productId);
    }
    async savePackages(productId, input) {
        const pkgs = (0, package_util_1.normalizePackages)(input);
        if (pkgs === undefined)
            return;
        for (const p of pkgs) {
            if (!p.barcode)
                continue;
            const dupPkg = await this.db.one('SELECT id FROM product_package WHERE barcode=? AND product_id<>? LIMIT 1', [p.barcode, productId]);
            if (dupPkg)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `包装条码 ${p.barcode} 已被其它商品占用`);
            const dupProduct = await this.db.one('SELECT id FROM product WHERE barcode=? AND is_deleted=0 AND id<>? LIMIT 1', [p.barcode, productId]);
            if (dupProduct)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `包装条码 ${p.barcode} 与其它商品条码重复`);
        }
        await this.db.transaction(async (tx) => {
            await tx.execute('DELETE FROM product_package WHERE product_id=?', [productId]);
            for (const p of pkgs) {
                await tx.insert('product_package', {
                    store_id: (0, context_1.currentStoreId)(), product_id: productId, name: p.name, factor: p.factor,
                    barcode: p.barcode, sale_price: p.salePrice, is_base: p.isBase ? 1 : 0,
                    sort: p.sort, status: 1,
                });
            }
        });
    }
    async validateForSave(body, rules, excludeId) {
        const sku = String(body?.sku ?? '').trim();
        const name = String(body?.name ?? '').trim();
        if (!sku)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '商品编码不能为空（可在初始化设置里开启自动生成）');
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '商品名称不能为空');
        const dup = await this.db.one('SELECT id FROM product WHERE sku=? AND id<>?', [sku, excludeId]);
        if (dup)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `商品编码 ${sku} 已存在，商品编码不允许重复`);
        if (!rules.productNameDuplicate) {
            const dup = await this.db.one('SELECT id FROM product WHERE name=? AND is_deleted=0 AND id<>?', [name, excludeId]);
            if (dup)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '商品名称已存在（可在商品设置中允许重复）');
        }
        const barcode = String(body?.barcode ?? '').trim();
        if (rules.productBarcodeRequired && !barcode)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '条码不能为空（商品设置中已设为必填）');
        if (barcode && !rules.productBarcodeDuplicate) {
            const dup = await this.db.one('SELECT id FROM product WHERE barcode=? AND is_deleted=0 AND id<>?', [barcode, excludeId]);
            if (dup)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '条码已存在（可在商品设置中允许重复）');
        }
        const categoryId = Number(body?.categoryId || 0);
        const brandId = Number(body?.brandId || 0);
        const unitId = Number(body?.unitId || 0);
        if (rules.productCategoryRequired && !categoryId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择商品类别（商品设置中已设为必填）');
        if (rules.productBrandRequired && !brandId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择品牌（商品设置中已设为必填）');
        if (rules.productUnitRequired && !unitId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择单位（商品设置中已设为必填）');
        if (rules.productLeafCategoryRequired && categoryId) {
            const child = await this.db.one('SELECT id FROM product_category WHERE parent_id=? AND is_deleted=0 LIMIT 1', [categoryId]);
            if (child)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '必须选择末级类别（可在商品设置中关闭）');
        }
        const salePrice = Number(body?.salePrice ?? 0);
        const costPrice = Number(body?.costPrice ?? 0);
        if (!Number.isFinite(salePrice) || salePrice < 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '销售价不合法');
        if (!Number.isFinite(costPrice) || costPrice < 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '成本价不合法');
        if (rules.productPriceGeCost && salePrice < costPrice) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '零售价不得低于进价（商品设置中已启用）');
        }
        return { sku, name, barcode, categoryId, brandId, unitId, salePrice, costPrice };
    }
    extraFields(body) {
        const num = (v, d) => (v == null || v === '' ? d : Number(v));
        const bool = (v, d = 0) => (v === undefined ? d : (v ? 1 : 0));
        const str = (v) => (v == null ? null : String(v));
        return {
            short_name: str(body?.shortName),
            english_name: str(body?.englishName),
            packing_unit: str(body?.packingUnit),
            stock_manage: bool(body?.stockManage),
            joint_deduct: num(body?.jointDeduct, 0),
            joint_promo_deduct: num(body?.jointPromoDeduct, 0),
            picking_group: str(body?.pickingGroup),
            origin: str(body?.origin),
            grade_flag: bool(body?.gradeFlag),
            front_pricing: bool(body?.frontPricing),
            package_box: bool(body?.packageBox),
            hidden_flag: bool(body?.hiddenFlag),
            bulk_flag: bool(body?.bulkFlag),
            fixed_supplier: bool(body?.fixedSupplier),
            processing_goods: bool(body?.processingGoods),
            min_sale_price: num(body?.minSalePrice, null),
            member_price1: num(body?.memberPrice1, null),
            member_price2: num(body?.memberPrice2, null),
            member_price3: num(body?.memberPrice3, null),
            purchase_tax_rate: num(body?.purchaseTaxRate, 0),
            sales_tax_rate: num(body?.salesTaxRate, 0),
            enable_expiry: bool(body?.enableExpiry),
            expiry_alert_days: num(body?.expiryAlertDays, null),
            daily_delivery: bool(body?.dailyDelivery),
            allow_points: bool(body?.allowPoints, 1),
            points_per_item: num(body?.pointsPerItem, null),
            tax_code: str(body?.taxCode),
            allow_gift: bool(body?.allowGift, 1),
            commission_mode: num(body?.commissionMode, 1),
            allow_manual_discount: bool(body?.allowManualDiscount),
            allow_member_discount: bool(body?.allowMemberDiscount, 1),
            commission_amount: num(body?.commissionAmount, null),
            allow_manual_bargain: bool(body?.allowManualBargain, 1),
            commission_ratio: num(body?.commissionRatio, null),
            allow_return: bool(body?.allowReturn, 1),
            print_label: bool(body?.printLabel),
            allow_sale: bool(body?.allowSale, 1),
            allow_decimal_qty: bool(body?.allowDecimalQty),
            allow_change_price: bool(body?.allowChangePrice, 1),
            ingredients: str(body?.ingredients),
            remark1: str(body?.remark1),
            remark2: str(body?.remark2),
            remark3: str(body?.remark3),
            shelf_life_days: num(body?.shelfLifeDays, null),
            is_prize: bool(body?.isPrize),
            prize_rule: this.normalizePrizeRule(body?.isPrize ? body?.prizeRule : ''),
            prize_param: num(body?.prizeParam, 0),
            prize_keep_cap: bool(body?.prizeKeepCap),
            prize_supplier_id: Number(body?.prizeSupplierId || 0) || null,
            prize_note: String(body?.prizeNote ?? '').slice(0, 200),
            prize_daily_limit: Math.max(0, Number(body?.prizeDailyLimit || 0) || 0),
            ...(body && Object.prototype.hasOwnProperty.call(body, 'image')
                ? { image: body.image ? String(body.image) : null }
                : {}),
        };
    }
    normalizePrizeRule(v) {
        const k = String(v ?? '').trim().toLowerCase();
        return ['bogo', 'plusbuy', 'amount', 'halfbuy', 'add'].includes(k) ? k : '';
    }
    async createProduct(body) {
        const rules = await this.rules.all();
        const priceType = this.normalizePriceType(body?.priceType);
        const isFresh = this.normalizeFresh(priceType, body?.attrFresh);
        const rawBarcode = String(body?.barcode ?? '').trim();
        let barcode = rawBarcode;
        if (!barcode) {
            const freshAuto = isFresh && (await this.rules.get('productFreshBarcodeAuto')) !== false;
            barcode = freshAuto ? await this.nextFreshBarcode() : await this.genRetailBarcode();
        }
        let sku = String(body?.sku ?? '').trim();
        if (!sku) {
            const cfg = await this.codes.settings();
            if (cfg.product.auto) {
                sku = await this.codes.next('product', {
                    categoryId: Number(body?.categoryId || 0),
                    supplierId: Number(body?.supplierId || 0),
                });
            }
        }
        const autoDecimal = !!(body?.isWeigh || isFresh || Number(priceType) === 2 || Number(priceType) === 3);
        const allowDecimalQty = autoDecimal ? 1 : (body?.allowDecimalQty ? 1 : 0);
        const data = { ...body, sku, priceType, barcode, allowDecimalQty };
        const v = await this.validateForSave(data, rules, 0);
        const status = this.normalizeStatus(data?.status, rules.productDefaultStatus);
        const id = await this.db.insert('product', {
            store_id: (0, context_1.currentStoreId)(), created_by: (0, context_1.currentUser)().userId,
            sku: v.sku, name: v.name,
            tags: data?.tags || null,
            mnemonic: data?.mnemonic || null,
            category_id: v.categoryId || null,
            brand_id: v.brandId || null,
            supplier_id: Number(data?.supplierId || 0) || null,
            unit_id: v.unitId || null,
            spec: data?.spec || null,
            barcode: v.barcode || null,
            sale_price: v.salePrice,
            member_price: data?.memberPrice == null ? null : Number(data.memberPrice),
            member_price3: data?.memberPrice3 == null || data?.memberPrice3 === '' ? null : Number(data.memberPrice3),
            cost_price: v.costPrice,
            purchase_factor: data?.purchaseFactor == null ? 1 : Number(data.purchaseFactor),
            delivery_factor: data?.deliveryFactor == null ? 1 : Number(data.deliveryFactor),
            wholesale_factor: data?.wholesaleFactor == null ? 1 : Number(data.wholesaleFactor),
            is_presale: data?.isPresale ? 1 : 0,
            is_weigh: data?.isWeigh ? 1 : 0,
            batch_manage: data?.batchManage ? 1 : 0,
            business_type: Number(data?.businessType || 1),
            price_type: priceType,
            display_flag: data?.displayFlag === 0 ? 0 : 1,
            points_flag: data?.pointsFlag === 0 ? 0 : 1,
            attr_fresh: isFresh ? 1 : 0,
            attr_daily: data?.attrDaily ? 1 : 0,
            attr_hot: data?.attrHot ? 1 : 0,
            ...this.extraFields(data),
            ext_json: await this.custom.extForSave('product', body?.ext),
            status,
        });
        await this.savePackages(id, body?.packages);
        await this.saveBarcodes(id, body?.barcodes);
        await this.saveStockLimits(id, body);
        await this.refreshScope(id);
        return { id, barcode: v.barcode || null };
    }
    stockLimitPackSql(storeId) {
        const storeCond = storeId > 0 ? ` AND iv.store_id=${Number(storeId)}` : '';
        return `(SELECT CONCAT_WS('|', COALESCE(iv.safety_stock,0), COALESCE(iv.max_stock,0),
                              COALESCE(iv.store_id,0), COALESCE(st.name,''))
             FROM inventory iv LEFT JOIN store st ON st.id=iv.store_id
             WHERE iv.product_id=p.id${storeCond}
             ORDER BY (COALESCE(iv.safety_stock,0)>0 OR COALESCE(iv.max_stock,0)>0) DESC,
                      ABS(COALESCE(iv.quantity,0)) DESC, iv.store_id, iv.warehouse_id, iv.id
             LIMIT 1)`;
    }
    async stockLimitRow(productId, storeId) {
        const cols = `SELECT iv.id, iv.store_id, iv.warehouse_id,
                         iv.safety_stock, iv.max_stock, st.name store_name
                  FROM inventory iv LEFT JOIN store st ON st.id=iv.store_id`;
        if (storeId > 0) {
            const wh = await this.db.one('SELECT id FROM warehouse WHERE store_id=? ORDER BY id LIMIT 1', [storeId]);
            if (!wh)
                return null;
            return this.db.one(`${cols} WHERE iv.product_id=? AND iv.store_id=? AND iv.warehouse_id=? ORDER BY iv.id LIMIT 1`, [productId, storeId, wh.id]);
        }
        return this.db.one(`${cols} WHERE iv.product_id=?
       ORDER BY (COALESCE(iv.safety_stock,0)>0 OR COALESCE(iv.max_stock,0)>0) DESC,
                ABS(COALESCE(iv.quantity,0)) DESC, iv.store_id, iv.warehouse_id, iv.id
       LIMIT 1`, [productId]);
    }
    async resolveLimitStore(productId) {
        const row = await this.stockLimitRow(productId, 0);
        if (row?.store_id)
            return Number(row.store_id) || 0;
        const st = await this.db.one('SELECT id FROM store ORDER BY id LIMIT 1');
        return st ? Number(st.id) || 0 : 0;
    }
    async saveStockLimits(productId, body) {
        if (!body || typeof body !== 'object')
            return;
        const hasSafe = Object.prototype.hasOwnProperty.call(body, 'safetyStock');
        const hasMax = Object.prototype.hasOwnProperty.call(body, 'maxStock');
        if (!hasSafe && !hasMax)
            return;
        let storeId = (0, context_1.currentStoreId)();
        if (!(storeId > 0)) {
            storeId = await this.resolveLimitStore(productId);
            if (!(storeId > 0))
                return;
        }
        const wh = await this.db.one('SELECT id FROM warehouse WHERE store_id=? ORDER BY id LIMIT 1', [storeId]);
        if (!wh)
            return;
        const row = await this.db.one('SELECT id FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=? ORDER BY id LIMIT 1', [storeId, wh.id, productId]);
        const patch = {};
        if (hasSafe)
            patch.safety_stock = Math.max(0, Number(body.safetyStock) || 0);
        if (hasMax)
            patch.max_stock = Math.max(0, Number(body.maxStock) || 0);
        if (row) {
            await this.db.update('inventory', row.id, patch);
            return;
        }
        await this.db.insert('inventory', {
            store_id: storeId,
            warehouse_id: wh.id,
            product_id: productId,
            quantity: 0,
            locked_quantity: 0,
            available_quantity: 0,
            ...patch,
        });
    }
    async refreshScope(productId) {
        try {
            await this.bizScope.refreshProduct(productId);
        }
        catch {
        }
    }
    async updateProduct(id, body) {
        const current = await this.db.one('SELECT id,status,barcode,ext_json FROM product WHERE id=? AND is_deleted=0', [id]);
        if (!current)
            throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, '商品不存在');
        const rules = await this.rules.all();
        const priceType = this.normalizePriceType(body?.priceType);
        const isFresh = this.normalizeFresh(priceType, body?.attrFresh);
        const rawBarcode = String(body?.barcode ?? '').trim();
        let barcode = rawBarcode || String(current.barcode ?? '').trim();
        if (!barcode) {
            const freshAuto = isFresh && (await this.rules.get('productFreshBarcodeAuto')) !== false;
            barcode = freshAuto ? await this.nextFreshBarcode() : await this.genRetailBarcode();
        }
        const autoDecimal = !!(body?.isWeigh || isFresh || Number(priceType) === 2 || Number(priceType) === 3);
        const allowDecimalQty = autoDecimal ? 1 : (body?.allowDecimalQty ? 1 : 0);
        const data = { ...body, priceType, barcode, allowDecimalQty };
        const v = await this.validateForSave(data, rules, id);
        const status = this.normalizeStatus(data?.status, current.status);
        await this.db.update('product', id, {
            updated_by: (0, context_1.currentUser)().userId,
            sku: v.sku,
            name: v.name,
            tags: data?.tags || null,
            mnemonic: data?.mnemonic || null,
            category_id: v.categoryId || null,
            brand_id: v.brandId || null,
            supplier_id: Number(data?.supplierId || 0) || null,
            unit_id: v.unitId || null,
            spec: data?.spec || null,
            barcode: v.barcode || null,
            sale_price: v.salePrice,
            member_price: data?.memberPrice == null ? null : Number(data.memberPrice),
            member_price3: data?.memberPrice3 == null || data?.memberPrice3 === '' ? null : Number(data.memberPrice3),
            cost_price: v.costPrice,
            purchase_factor: data?.purchaseFactor == null ? 1 : Number(data.purchaseFactor),
            delivery_factor: data?.deliveryFactor == null ? 1 : Number(data.deliveryFactor),
            wholesale_factor: data?.wholesaleFactor == null ? 1 : Number(data.wholesaleFactor),
            is_presale: data?.isPresale ? 1 : 0,
            is_weigh: data?.isWeigh ? 1 : 0,
            batch_manage: data?.batchManage === undefined ? current.batch_manage : (data.batchManage ? 1 : 0),
            business_type: Number(data?.businessType || 1),
            price_type: priceType,
            display_flag: data?.displayFlag === 0 ? 0 : 1,
            points_flag: data?.pointsFlag === 0 ? 0 : 1,
            attr_fresh: isFresh ? 1 : 0,
            attr_daily: data?.attrDaily ? 1 : 0,
            attr_hot: data?.attrHot ? 1 : 0,
            ...this.extraFields(data),
            ext_json: await this.custom.extForSave('product', body?.ext, current.ext_json),
            status,
        });
        await this.savePackages(id, body?.packages);
        await this.saveBarcodes(id, body?.barcodes);
        await this.saveStockLimits(id, body);
        await this.refreshScope(id);
        return { id, barcode: v.barcode || null };
    }
    async deleteProduct(id) {
        const current = await this.db.one('SELECT id, name FROM product WHERE id=? AND is_deleted=0', [id]);
        if (!current)
            throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, '商品不存在');
        const sold = await this.db.one('SELECT id FROM sales_order_item WHERE product_id=? LIMIT 1', [id]);
        if (sold)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该商品已有销售记录，不能删除，请改为「停用」');
        const bought = await this.db.one('SELECT id FROM purchase_order_item WHERE product_id=? LIMIT 1', [id]);
        if (bought)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该商品已有采购记录，不能删除，请改为「停用」');
        const stock = await this.db.one('SELECT id FROM inventory WHERE product_id=? AND quantity<>0 LIMIT 1', [id]);
        if (stock)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该商品还有库存，不能删除，请先处理库存或改为「停用」');
        await this.db.execute('UPDATE product SET is_deleted=1 WHERE id=?', [id]);
        await this.db.execute('DELETE FROM product_grade WHERE product_id=?', [id]);
        await this.db.execute('DELETE FROM product_barcode WHERE product_id=?', [id]);
        await this.refreshScope(id);
        return { id };
    }
    async scaleList() {
        const storeId = (0, context_1.currentStoreId)();
        const rows = await this.db.query(`SELECT p.id, p.sku, p.name, p.spec, p.barcode, p.origin, p.sale_price, p.member_price,
              p.is_weigh, p.price_type, p.packing_unit, p.attr_fresh, p.status
         FROM product p
        WHERE p.is_deleted=0 AND p.status IN (1,2,3)
          AND (p.store_id=0 OR p.store_id=?)
          AND (p.is_weigh=1 OR p.price_type IN (2,3) OR p.attr_fresh=1)
        ORDER BY p.id`, [storeId]);
        const num = (v) => {
            const n = Number(v);
            return Number.isFinite(n) ? n : 0;
        };
        return rows.map((p) => {
            const weigh = Number(p.is_weigh) === 1 || Number(p.price_type) === 3;
            const retail = num(p.sale_price);
            return {
                条码: String(p.barcode || p.sku || ''),
                商品名称: String(p.name || ''),
                货号: String(p.sku || ''),
                规格: String(p.spec || ''),
                单位: weigh ? 'kg' : (Number(p.price_type) === 2 ? '件' : (String(p.packing_unit || '').trim() || '个')),
                产地: String(p.origin || ''),
                零售价: retail.toFixed(2),
                会员价: num(p.member_price).toFixed(2),
                按斤价: (retail / 2).toFixed(2),
                称重: weigh,
            };
        });
    }
    async syncAll(page, size) {
        const storeId = (0, context_1.currentStoreId)();
        const from = `FROM product p LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=?
       WHERE p.is_deleted=0 AND p.status IN (1,2,3) AND (p.store_id=? OR p.store_id=0)`;
        const cols = `SELECT p.id,p.sku,p.name,p.spec,p.barcode,p.sale_price,p.member_price,
              p.member_price1,p.member_price2,p.member_price3,p.cost_price,
              -- 商品图片（1.54.8）：Windows 收银台离线缓存也要带图，否则同步完整张商品表 image 都是空的
              IFNULL(p.image,'') image,
              p.is_presale,p.is_weigh,p.allow_decimal_qty,p.status,COALESCE(i.available_quantity,0) stock`;
        const paged = page != null || size != null;
        if (!paged) {
            return this.db.query(`${cols} ${from} ORDER BY p.id`, [storeId, storeId]);
        }
        const p = Math.max(1, Number(page) || 1);
        const s = Math.min(1000, Math.max(1, Number(size) || 200));
        const total = Number((await this.db.one(`SELECT COUNT(DISTINCT p.id) c ${from}`, [storeId, storeId]))?.c || 0);
        const pages = Math.max(1, Math.ceil(total / s));
        const cur = Math.min(p, pages);
        const list = await this.db.query(`${cols} ${from} ORDER BY p.id LIMIT ? OFFSET ?`, [storeId, storeId, s, (cur - 1) * s]);
        return { list, total, page: cur, pageSize: s, pages, hasMore: cur < pages };
    }
    static EXTRA_VO = {
        short_name: 'shortName', english_name: 'englishName', packing_unit: 'packingUnit', stock_manage: 'stockManage',
        joint_deduct: 'jointDeduct', joint_promo_deduct: 'jointPromoDeduct', picking_group: 'pickingGroup',
        origin: 'origin', grade_flag: 'gradeFlag', front_pricing: 'frontPricing', package_box: 'packageBox',
        hidden_flag: 'hiddenFlag', bulk_flag: 'bulkFlag', fixed_supplier: 'fixedSupplier',
        processing_goods: 'processingGoods', min_sale_price: 'minSalePrice', member_price1: 'memberPrice1',
        member_price2: 'memberPrice2', member_price3: 'memberPrice3', purchase_tax_rate: 'purchaseTaxRate', sales_tax_rate: 'salesTaxRate',
        enable_expiry: 'enableExpiry', expiry_alert_days: 'expiryAlertDays', daily_delivery: 'dailyDelivery',
        allow_points: 'allowPoints', points_per_item: 'pointsPerItem', tax_code: 'taxCode',
        allow_gift: 'allowGift', commission_mode: 'commissionMode', allow_manual_discount: 'allowManualDiscount',
        allow_member_discount: 'allowMemberDiscount', commission_amount: 'commissionAmount',
        allow_manual_bargain: 'allowManualBargain', commission_ratio: 'commissionRatio',
        allow_return: 'allowReturn', print_label: 'printLabel', allow_sale: 'allowSale',
        allow_change_price: 'allowChangePrice', ingredients: 'ingredients', remark1: 'remark1',
        remark2: 'remark2', remark3: 'remark3', shelf_life_days: 'shelfLifeDays',
        allow_decimal_qty: 'allowDecimalQty',
        is_prize: 'isPrize', prize_rule: 'prizeRule', prize_param: 'prizeParam',
        prize_keep_cap: 'prizeKeepCap', prize_supplier_id: 'prizeSupplierId',
        prize_note: 'prizeNote', prize_daily_limit: 'prizeDailyLimit',
    };
    vo(r) {
        const hideCost = ((0, context_1.currentUser)()?.hidePrices || []).includes('cost');
        const pack = String(r.stock_limit_pack ?? '');
        const pk = pack ? pack.split('|') : [];
        const safeStock = pk.length === 4 ? (Number(pk[0]) || 0)
            : (r.safety_stock != null ? Number(r.safety_stock) : undefined);
        const maxStk = pk.length === 4 ? (Number(pk[1]) || 0)
            : (r.max_stock != null ? Number(r.max_stock) : undefined);
        const limStoreName = pk.length === 4 ? (pk[3] || undefined) : (r.stockLimitStoreName ?? undefined);
        const o = {
            id: r.id,
            sku: r.sku,
            name: r.name,
            tags: r.tags ?? undefined,
            mnemonic: r.mnemonic ?? undefined,
            spec: r.spec ?? undefined,
            barcode: r.barcode ?? undefined,
            salePrice: r.sale_price,
            costPrice: !hideCost && r.cost_price != null ? Number(r.cost_price) : undefined,
            memberPrice: r.member_price ?? undefined,
            memberPrice1: r.member_price1 ?? undefined,
            memberPrice2: r.member_price2 ?? undefined,
            memberPrice3: r.member_price3 ?? undefined,
            purchaseFactor: r.purchase_factor != null ? Number(r.purchase_factor) : 1,
            deliveryFactor: r.delivery_factor != null ? Number(r.delivery_factor) : 1,
            wholesaleFactor: r.wholesale_factor != null ? Number(r.wholesale_factor) : 1,
            isPresale: r.is_presale,
            isWeigh: r.is_weigh,
            batchManage: r.batch_manage != null ? Number(r.batch_manage) : 0,
            businessType: r.business_type != null ? Number(r.business_type) : 1,
            priceType: this.normalizePriceType(r.price_type),
            displayFlag: r.display_flag != null ? Number(r.display_flag) : 1,
            pointsFlag: r.points_flag != null ? Number(r.points_flag) : 1,
            attrFresh: r.attr_fresh, attrDaily: r.attr_daily, attrHot: r.attr_hot,
            stock: r.stock != null ? Number(r.stock) : undefined,
            safetyStock: safeStock,
            maxStock: maxStk,
            stockLimitStoreName: limStoreName,
            stockTotal: r.stock_total != null ? Number(r.stock_total) : undefined,
            stocks: Array.isArray(r.stocks) ? r.stocks : undefined,
            status: r.status != null ? Number(r.status) : undefined,
            ext: this.custom.parse(r.ext_json),
            createdAt: r.created_at,
            createdByName: r.created_by_name ?? null,
            updatedAt: r.updated_at ?? null,
            updatedByName: r.updated_by_name ?? null,
            categoryId: r.category_id != null ? Number(r.category_id) : undefined,
            categoryName: r.category_name ?? undefined,
            categoryCode: r.category_code ?? undefined,
            brandId: r.brand_id != null ? Number(r.brand_id) : undefined,
            brandName: r.brand_name ?? undefined,
            brandCode: r.brand_code ?? undefined,
            supplierId: r.supplier_id != null ? Number(r.supplier_id) : undefined,
            supplierName: r.supplier_name ?? undefined,
            unitId: r.unit_id != null ? Number(r.unit_id) : undefined,
            unitName: r.unit_name ?? undefined,
            image: r.image ?? undefined,
            gradeCount: r.grade_count != null ? Number(r.grade_count) : 0,
            storePriceFlag: r.store_price_flag != null ? Number(r.store_price_flag) : 0,
        };
        for (const [col, key] of Object.entries(ProductService_1.EXTRA_VO)) {
            o[key] = r[col] != null ? r[col] : (typeof r[col] === 'number' ? 0 : null);
        }
        return o;
    }
};
exports.ProductService = ProductService;
exports.ProductService = ProductService = ProductService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        product_rules_1.ProductRulesService,
        code_1.CodeService,
        bizscope_service_1.BizScopeService,
        custom_field_service_1.CustomFieldService])
], ProductService);
//# sourceMappingURL=product.service.js.map