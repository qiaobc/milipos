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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PriceChangeService = exports.PRICE_KINDS = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const sequence_1 = require("../../infra/sequence");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const datetime_1 = require("../../common/datetime");
exports.PRICE_KINDS = [
    { key: 'retail', col: 'sale_price', name: '零售价', oldCol: 'old_retail', newCol: 'new_retail' },
    { key: 'member', col: 'member_price', name: '会员价', oldCol: 'old_member', newCol: 'new_member' },
    { key: 'cost', col: 'cost_price', name: '进价', oldCol: 'old_cost', newCol: 'new_cost' },
    { key: 'min', col: 'min_sale_price', name: '最低售价', oldCol: 'old_min', newCol: 'new_min' },
];
const STATUS_TEXT = ['待审核', '已审核', '已作废'];
const LEGACY_TYPE = { 1: 'retail', 2: 'member', 3: 'member', 4: 'member', 5: 'member', 6: 'cost' };
function kindMeta(key) {
    return exports.PRICE_KINDS.find((k) => k.key === key);
}
function normalizeFlags(input, legacyType) {
    let arr = [];
    if (Array.isArray(input))
        arr = input.map((x) => String(x));
    else if (typeof input === 'string' && input.trim())
        arr = input.split(',').map((x) => x.trim());
    arr = arr.filter((k) => !!kindMeta(k));
    if (!arr.length && legacyType != null) {
        const k = LEGACY_TYPE[Number(legacyType)];
        if (k)
            arr = [k];
    }
    return Array.from(new Set(arr));
}
function flagsText(flags) {
    return flags.map((k) => kindMeta(k)?.name || k).join('、');
}
let PriceChangeService = class PriceChangeService {
    db;
    seq;
    constructor(db, seq) {
        this.db = db;
        this.seq = seq;
    }
    isHq() {
        return !!(0, context_1.currentUser)().isHeadquarters;
    }
    async list(q) {
        const user = (0, context_1.currentUser)();
        const where = ['p.is_deleted=0'];
        const params = [];
        if (!this.isHq()) {
            where.push('EXISTS (SELECT 1 FROM price_change_store x WHERE x.change_id=p.id AND x.store_id=?)');
            params.push(Number(user.storeId ?? 0));
        }
        if (q?.storeId) {
            where.push('EXISTS (SELECT 1 FROM price_change_store x WHERE x.change_id=p.id AND x.store_id=?)');
            params.push(Number(q.storeId));
        }
        if (q?.storeKeyword) {
            where.push(`EXISTS (SELECT 1 FROM price_change_store x JOIN store st2 ON st2.id=x.store_id
        WHERE x.change_id=p.id AND (st2.name LIKE ? OR st2.code LIKE ?))`);
            params.push(`%${String(q.storeKeyword)}%`, `%${String(q.storeKeyword)}%`);
        }
        if (q?.status !== undefined && q?.status !== '' && q?.status !== null) {
            where.push('p.status=?');
            params.push(Number(q.status));
        }
        if (q?.priceFlag) {
            where.push('p.price_flags LIKE ?');
            params.push(`%${String(q.priceFlag)}%`);
        }
        else if (q?.priceType) {
            where.push('p.price_type=?');
            params.push(Number(q.priceType));
        }
        if (q?.keyword) {
            where.push('(p.bill_no LIKE ? OR p.remark LIKE ?)');
            params.push(`%${q.keyword}%`, `%${q.keyword}%`);
        }
        if (q?.billNo) {
            where.push('p.bill_no LIKE ?');
            params.push(`%${String(q.billNo)}%`);
        }
        if (q?.operator) {
            where.push('p.operator_name LIKE ?');
            params.push(`%${String(q.operator)}%`);
        }
        if (q?.productKeyword) {
            const kw = `%${String(q.productKeyword)}%`;
            where.push(`EXISTS (SELECT 1 FROM price_change_item x WHERE x.change_id=p.id
        AND (x.product_name LIKE ? OR x.barcode LIKE ?))`);
            params.push(kw, kw);
        }
        if (q?.categoryId) {
            const catIds = await this.categoryWithChildren(Number(q.categoryId));
            if (catIds.length) {
                where.push(`EXISTS (SELECT 1 FROM price_change_item x JOIN product pr ON pr.id=x.product_id
          WHERE x.change_id=p.id AND pr.category_id IN (${catIds.map(() => '?').join(',')}))`);
                params.push(...catIds);
            }
        }
        if (q?.startDate) {
            where.push('p.bill_date>=?');
            params.push(q.startDate);
        }
        if (q?.endDate) {
            where.push('p.bill_date<=?');
            params.push(q.endDate);
        }
        const w = where.join(' AND ');
        const page = Number(q?.page) || 1;
        const size = Number(q?.size) || 20;
        const total = (await this.db.one(`SELECT COUNT(*) c FROM price_change p WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT p.* FROM price_change p WHERE ${w} ORDER BY p.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        const storesMap = await this.storesOf(rows.map((r) => Number(r.id)));
        return { records: rows.map((r) => this.vo(r, storesMap.get(Number(r.id)))), total, page, size };
    }
    async categoryWithChildren(rootId) {
        if (!(rootId > 0))
            return [];
        const all = await this.db.query('SELECT id, parent_id FROM product_category WHERE is_deleted=0');
        const kids = new Map();
        for (const r of all) {
            const pid = Number(r.parent_id) || 0;
            if (!kids.has(pid))
                kids.set(pid, []);
            kids.get(pid).push(Number(r.id));
        }
        const out = [Number(rootId)];
        for (let i = 0; i < out.length; i++) {
            for (const c of kids.get(out[i]) || [])
                if (!out.includes(c))
                    out.push(c);
        }
        return out;
    }
    async storesOf(changeIds) {
        const map = new Map();
        const ids = (changeIds || []).map((n) => Number(n)).filter((n) => n > 0);
        if (!ids.length)
            return map;
        const rows = await this.db.query(`SELECT x.change_id, x.store_id, st.code, st.name FROM price_change_store x
       LEFT JOIN store st ON st.id=x.store_id
       WHERE x.change_id IN (${ids.map(() => '?').join(',')}) ORDER BY x.store_id`, ids);
        for (const r of rows) {
            const k = Number(r.change_id);
            if (!map.has(k))
                map.set(k, []);
            map.get(k).push({ id: Number(r.store_id), code: r.code || '', name: r.name || `门店${r.store_id}` });
        }
        return map;
    }
    async storeIdsOf(id, fallback) {
        const m = await this.storesOf([id]);
        const list = (m.get(Number(id)) || []).map((s) => Number(s.id)).filter((n) => n > 0);
        if (list.length)
            return list;
        const fb = Number(fallback ?? 0);
        return fb > 0 ? [fb] : [];
    }
    async head(id) {
        const head = await this.db.one(`SELECT p.*, st.name store_name, st.code store_code FROM price_change p
       LEFT JOIN store st ON st.id=p.store_id WHERE p.id=? AND p.is_deleted=0`, [id]);
        if (!head)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '调价单不存在');
        const storeIds = await this.storeIdsOf(id, head.store_id);
        head.store_ids = storeIds;
        if (!this.isHq() && !storeIds.includes(Number((0, context_1.currentUser)().storeId ?? 0))) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '该调价单不属于本门店');
        }
        return head;
    }
    assertWritable(head) {
        if (this.isHq()) {
            const scope = (0, context_1.storeScopeIds)();
            if (scope) {
                const bad = head.store_ids.find((id) => !scope.includes(Number(id)));
                if (bad != null)
                    throw new result_1.BizException(result_1.Code.FORBIDDEN, '该数据不在你的机构数据权限范围内');
            }
            return;
        }
        (0, context_1.assertStoresAccess)(head.store_ids);
    }
    async readCfg(key) {
        const row = await this.db.one('SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=? LIMIT 1', [key]);
        return row && row.config_value != null ? String(row.config_value) : '';
    }
    async detail(id) {
        const head = await this.head(id);
        const stores = await this.storesOf([id]).then((m) => m.get(Number(id)) || []);
        const storeList = stores.length
            ? stores
            : (Number(head.store_id) > 0 ? [{ id: Number(head.store_id), code: head.store_code || '', name: head.store_name || `门店${head.store_id}` }] : []);
        const items = await this.db.query('SELECT * FROM price_change_item WHERE change_id=? ORDER BY id', [id]);
        const flags = normalizeFlags(head.price_flags, head.price_type);
        return {
            ...this.vo(head, storeList),
            items: items.map((r) => {
                const prices = {};
                for (const key of flags) {
                    const f = kindMeta(key);
                    if (!f)
                        continue;
                    prices[key] = {
                        old: Number(r[f.oldCol] == null ? r.old_price : r[f.oldCol]) || 0,
                        new: Number(r[f.newCol] == null ? r.new_price : r[f.newCol]) || 0,
                    };
                }
                return {
                    id: r.id,
                    productId: r.product_id,
                    productName: r.product_name,
                    barcode: r.barcode,
                    spec: r.spec,
                    unitName: r.unit_name,
                    prices,
                    oldPrice: r.old_price,
                    newPrice: r.new_price,
                    diffAmount: r.diff_amount,
                    remark: r.remark,
                };
            }),
            flags,
            priceFlags: flags,
            storeIds: storeList.map((s) => Number(s.id)),
            stores: storeList,
        };
    }
    async targetStores(input) {
        const user = (0, context_1.currentUser)();
        let arr = [];
        const raw = Array.isArray(input) ? input : (Array.isArray(input?.storeIds) ? input.storeIds : (input?.storeId != null ? [input.storeId] : []));
        arr = Array.from(new Set(raw.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0)));
        if (!this.isHq()) {
            const mine = Number(user.storeId ?? 0);
            if (!(mine > 0))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '当前账号没有绑定门店，不能开调价单');
            if (arr.some((n) => n !== mine))
                throw new result_1.BizException(result_1.Code.FORBIDDEN, '只能给本门店开调价单');
            return [mine];
        }
        if (!arr.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择调价单适用的门店');
        const rows = await this.db.query(`SELECT id FROM store WHERE is_deleted=0 AND id IN (${arr.map(() => '?').join(',')})`, arr);
        const ok = new Set(rows.map((r) => Number(r.id)));
        const bad = arr.filter((n) => !ok.has(n));
        if (bad.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `门店不存在：${bad.join('、')}`);
        return arr;
    }
    async create(body) {
        const storeIds = await this.targetStores(body);
        const storeId = storeIds[0];
        const flags = normalizeFlags(body?.flags ?? body?.priceFlags);
        if (!flags.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先选择改价标识（零售价 / 会员价 / 进价 / 最低售价）');
        if (!body?.items?.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先添加调价商品');
        const lines = await this.buildLines(body.items, flags, storeId, storeIds);
        const billDate = body?.billDate || (0, datetime_1.todayYmd)();
        const billNo = this.seq.orderNo(storeId, 'TJ');
        const user = (0, context_1.currentUser)();
        const id = await this.db.transaction(async (tx) => {
            const changeId = await tx.insert('price_change', {
                store_id: storeId, bill_no: billNo, bill_date: billDate,
                price_type: flags.includes('retail') ? 1 : (flags.includes('member') ? 2 : 6),
                price_flags: flags.join(','),
                status: 0, item_count: lines.length, operator_id: user.userId, operator_name: user.realName || user.username,
                remark: body.remark ?? null, created_at: new Date(),
            });
            for (const sid of storeIds)
                await tx.insert('price_change_store', { change_id: changeId, store_id: sid });
            for (const l of lines)
                await tx.insert('price_change_item', this.lineRow(changeId, storeId, l));
            return changeId;
        });
        return this.detail(id);
    }
    async update(id, body) {
        const head = await this.head(id);
        this.assertWritable(head);
        if (Number(head.status) !== 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '只有待审核的调价单可以修改');
        const storeIds = (body?.storeIds || body?.storeId)
            ? await this.targetStores(body)
            : head.store_ids;
        const storeId = storeIds[0];
        const flags = normalizeFlags(body?.flags ?? body?.priceFlags ?? head.price_flags, head.price_type);
        if (!flags.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先选择改价标识');
        if (!body?.items?.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先添加调价商品');
        const lines = await this.buildLines(body.items, flags, storeId, storeIds);
        await this.db.transaction(async (tx) => {
            await tx.execute('DELETE FROM price_change_item WHERE change_id=?', [id]);
            await tx.execute('DELETE FROM price_change_store WHERE change_id=?', [id]);
            await tx.execute('UPDATE price_change SET store_id=?, bill_date=?, price_type=?, price_flags=?, item_count=?, remark=? WHERE id=?', [
                storeId,
                body?.billDate || (0, datetime_1.ymd)(head.bill_date),
                flags.includes('retail') ? 1 : (flags.includes('member') ? 2 : 6),
                flags.join(','), lines.length, body?.remark ?? null, id,
            ]);
            for (const sid of storeIds)
                await tx.insert('price_change_store', { change_id: id, store_id: sid });
            for (const l of lines)
                await tx.insert('price_change_item', this.lineRow(id, storeId, l));
        });
        return this.detail(id);
    }
    async audit(id) {
        const head = await this.head(id);
        this.assertWritable(head);
        const storeIds = head.store_ids.slice();
        if (Number(head.status) === 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该调价单已审核');
        if (Number(head.status) === 2)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该调价单已作废');
        if (!storeIds.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '调价单没有适用门店，不能审核');
        const flags = normalizeFlags(head.price_flags, head.price_type);
        const items = await this.db.query('SELECT * FROM price_change_item WHERE change_id=?', [id]);
        if (!items.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '调价明细为空，不能审核');
        const user = (0, context_1.currentUser)();
        const syncArchive = (await this.readCfg('priceChangeSyncArchive')) === 'true';
        const syncKinds = new Set((await this.readCfg('priceChangeSyncKinds') || 'retail').split(',').map((s) => s.trim()).filter(Boolean));
        await this.db.transaction(async (tx) => {
            const warnings = [];
            for (const storeId of storeIds) {
                for (const it of items) {
                    const product = await tx.one('SELECT id, store_id FROM product WHERE id=? AND is_deleted=0', [it.product_id]);
                    if (!product)
                        continue;
                    const pairs = [];
                    for (const key of flags) {
                        const f = kindMeta(key);
                        if (!f)
                            continue;
                        const raw = it[f.newCol] == null ? it.new_price : it[f.newCol];
                        pairs.push({ key, col: f.col, val: new decimal_js_1.default(raw ?? 0).toFixed(2) });
                    }
                    if (!pairs.length)
                        continue;
                    if (flags.includes('retail') || flags.includes('member')) {
                        let cur = null;
                        if (Number(product.store_id) > 0) {
                            cur = await tx.one('SELECT sale_price, member_price FROM product WHERE id=?', [it.product_id]);
                        }
                        else {
                            cur = await tx.one('SELECT sale_price, member_price FROM store_product_price WHERE store_id=? AND product_id=?', [storeId, it.product_id]);
                            if (!cur || cur.sale_price == null || cur.member_price == null) {
                                const arch = await tx.one('SELECT sale_price, member_price FROM product WHERE id=?', [it.product_id]);
                                cur = {
                                    sale_price: cur?.sale_price ?? arch?.sale_price,
                                    member_price: cur?.member_price ?? arch?.member_price,
                                };
                            }
                        }
                        const hitOf = (key) => pairs.find((p) => p.key === key);
                        const retailHit = hitOf('retail');
                        const memberHit = hitOf('member');
                        const saleAfter = new decimal_js_1.default(retailHit ? retailHit.val : (cur?.sale_price ?? 0));
                        const memAfter = new decimal_js_1.default(memberHit ? memberHit.val : (cur?.member_price ?? 0));
                        if (saleAfter.gt(0) && memAfter.gt(0) && memAfter.gt(saleAfter)) {
                            warnings.push(`商品 ${it.product_id} 会员价 ${memAfter.toFixed(2)} 高于零售价 ${saleAfter.toFixed(2)}，收银端按零售价卖`);
                        }
                    }
                    if (Number(product.store_id) > 0) {
                        if (Number(product.store_id) !== storeId)
                            continue;
                        await tx.execute(`UPDATE product SET ${pairs.map((p) => `${p.col}=?`).join(', ')}, updated_at=NOW() WHERE id=? AND is_deleted=0`, [...pairs.map((p) => p.val), it.product_id]);
                    }
                    else {
                        const cols = pairs.map((p) => p.col);
                        const vals = pairs.map((p) => p.val);
                        await tx.execute(`INSERT INTO store_product_price (store_id, product_id, ${cols.join(', ')}, source_bill_id, updated_by)
               VALUES (?, ?${cols.map(() => ', ?').join('')}, ?, ?)
               ON DUPLICATE KEY UPDATE ${cols.map((c) => `${c}=VALUES(${c})`).join(', ')},
                 source_bill_id=VALUES(source_bill_id), updated_by=VALUES(updated_by)`, [storeId, it.product_id, ...vals, id, user.userId]);
                        const arch = pairs.filter((p) => syncArchive && syncKinds.has(p.key));
                        if (arch.length) {
                            await tx.execute(`UPDATE product SET ${arch.map((p) => `${p.col}=?`).join(', ')}, updated_at=NOW() WHERE id=? AND is_deleted=0`, [...arch.map((p) => p.val), it.product_id]);
                        }
                    }
                }
            }
            await tx.execute('UPDATE price_change SET status=1, audit_user_id=?, audit_user_name=?, audit_time=NOW() WHERE id=?', [user.userId, user.realName || user.username, id]);
            if (warnings.length) {
                const uniq = [...new Set(warnings)];
                const tip = `【价格提醒】${uniq.slice(0, 5).join('；')}${uniq.length > 5 ? ` 等 ${uniq.length} 条` : ''}`;
                await tx.execute('UPDATE price_change SET remark=CONCAT(IFNULL(remark,""), ?) WHERE id=?', [`\n${tip}`, id]);
            }
        });
        return this.detail(id);
    }
    async void(id) {
        const head = await this.head(id);
        this.assertWritable(head);
        if (Number(head.status) === 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '已审核的调价单不能作废');
        const user = (0, context_1.currentUser)();
        await this.db.execute('UPDATE price_change SET status=2, audit_user_id=?, audit_user_name=?, audit_time=NOW() WHERE id=?', [user.userId, user.realName || user.username, id]);
        return this.detail(id);
    }
    async remove(id) {
        const head = await this.head(id);
        this.assertWritable(head);
        if (Number(head.status) === 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '已审核的调价单不能删除');
        await this.db.execute('UPDATE price_change SET is_deleted=1 WHERE id=?', [id]);
        return { id };
    }
    async pricePreview(body) {
        const storeIds = await this.targetStores(body);
        const storeId = storeIds[0];
        const flags = normalizeFlags(body?.flags ?? body?.priceFlags);
        const ids = Array.isArray(body?.productIds) ? body.productIds.map((x) => Number(x)).filter(Boolean) : [];
        const list = [];
        if (!ids.length)
            return { storeId, storeIds, items: list };
        const rows = await this.db.query(`SELECT id, name, barcode, spec, sale_price, member_price, cost_price, min_sale_price FROM product
       WHERE id IN (${ids.map(() => '?').join(',')}) AND is_deleted=0`, ids);
        const ovRows = await this.db.query(`SELECT * FROM store_product_price WHERE store_id=? AND product_id IN (${ids.map(() => '?').join(',')})`, [storeId, ...ids]);
        const ovMap = new Map(ovRows.map((r) => [Number(r.product_id), r]));
        for (const r of rows) {
            const ov = ovMap.get(Number(r.id)) || {};
            const prices = {};
            for (const key of flags) {
                const f = kindMeta(key);
                if (!f)
                    continue;
                const val = ov[f.col] != null ? ov[f.col] : r[f.col];
                prices[key] = { old: Number(val) || 0, new: Number(val) || 0 };
            }
            list.push({ productId: Number(r.id), prices });
        }
        return { storeId, storeIds, items: list };
    }
    async buildLines(items, flags, storeId, storeIds) {
        const lines = [];
        const seen = new Set();
        const scope = Array.from(new Set([storeId, ...(storeIds || [])])).filter((n) => Number(n) > 0);
        for (const it of items) {
            const pid = Number(it?.productId);
            if (!pid)
                continue;
            if (seen.has(pid))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '同一商品不能重复调价');
            const p = await this.db.one(`SELECT id, name, barcode, spec, sale_price, member_price, cost_price, min_sale_price, unit_id
           FROM product WHERE id=? AND is_deleted=0 AND (store_id=0${scope.length ? ' OR store_id IN (' + scope.map(() => '?').join(',') + ')' : ''})`, [pid, ...scope]);
            if (!p)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `商品 ${pid} 不存在`);
            const ov = await this.db.one('SELECT * FROM store_product_price WHERE store_id=? AND product_id=?', [storeId, pid]);
            if (ov) {
                for (const f of exports.PRICE_KINDS)
                    if (ov[f.col] != null)
                        p[f.col] = ov[f.col];
            }
            const prices = {};
            let diff = new decimal_js_1.default(0);
            for (const key of flags) {
                const f = kindMeta(key);
                if (!f)
                    continue;
                const pv = it?.prices?.[key];
                let raw = pv;
                if (pv && typeof pv === 'object')
                    raw = pv.new ?? pv.value ?? null;
                if (raw == null || raw === '')
                    raw = it?.[`new_${key}`] ?? null;
                if (raw == null || raw === '') {
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${p.name}」的${f.name}新价格未填写`);
                }
                const nv = new decimal_js_1.default(Number(raw));
                if (!nv.isFinite())
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${p.name}」的${f.name}不是有效数字`);
                if (nv.lt(0))
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${p.name}」的${f.name}不能为负数`);
                const old = new decimal_js_1.default(p[f.col] ?? 0);
                prices[key] = { old: old.toFixed(2), new: nv.toFixed(2) };
                diff = diff.plus(nv.minus(old));
            }
            const unit = p.unit_id
                ? await this.db.one('SELECT name FROM product_unit WHERE id=?', [p.unit_id])
                : null;
            lines.push({
                productId: pid, productName: p.name, barcode: p.barcode, spec: p.spec,
                unitName: unit?.name ?? null, prices, diffAmount: diff.toFixed(2), remark: it?.remark ?? null,
            });
            seen.add(pid);
        }
        if (!lines.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先添加调价商品');
        return lines;
    }
    lineRow(changeId, storeId, l) {
        const first = Object.keys(l.prices)[0];
        const row = {
            change_id: changeId, store_id: storeId, product_id: l.productId,
            product_name: l.productName, barcode: l.barcode, spec: l.spec, unit_name: l.unitName,
            old_price: first ? l.prices[first].old : '0.00',
            new_price: first ? l.prices[first].new : '0.00',
            diff_amount: l.diffAmount, remark: l.remark ?? null,
        };
        for (const f of exports.PRICE_KINDS) {
            row[f.oldCol] = l.prices[f.key] ? l.prices[f.key].old : null;
            row[f.newCol] = l.prices[f.key] ? l.prices[f.key].new : null;
        }
        return row;
    }
    async scaleItems(id) {
        const head = await this.head(id);
        const flags = normalizeFlags(head.price_flags, head.price_type);
        const items = await this.db.query('SELECT * FROM price_change_item WHERE change_id=? ORDER BY id', [id]);
        if (!items.length)
            return [];
        const ids = items.map((r) => Number(r.product_id)).filter((n) => n > 0);
        const prodMap = new Map();
        if (ids.length) {
            const rows = await this.db.query(`SELECT id, sku, barcode, name, spec, origin, sale_price, member_price,
                is_weigh, price_type, packing_unit
           FROM product WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
            for (const r of rows)
                prodMap.set(Number(r.id), r);
        }
        const num = (v) => {
            const n = Number(v);
            return Number.isFinite(n) ? n : 0;
        };
        const unitOf = (p) => {
            if (Number(p?.is_weigh) === 1 || Number(p?.price_type) === 3)
                return 'kg';
            if (Number(p?.price_type) === 2)
                return '件';
            return String(p?.packing_unit || '').trim() || '个';
        };
        return items.map((r) => {
            const p = prodMap.get(Number(r.product_id)) || {};
            const pick = (key, cur) => {
                if (!flags.includes(key))
                    return cur;
                const f = kindMeta(key);
                if (!f)
                    return cur;
                const v = r[f.newCol] ?? r.new_price;
                return v == null ? cur : num(v);
            };
            const retail = pick('retail', num(p.sale_price ?? r.old_price));
            const member = pick('member', num(p.member_price));
            return {
                条码: String(r.barcode || p.barcode || ''),
                商品名称: String(r.product_name || p.name || ''),
                货号: String(p.sku || ''),
                规格: String(r.spec || p.spec || ''),
                单位: unitOf(p),
                产地: String(p.origin || ''),
                零售价: retail.toFixed(2),
                会员价: member.toFixed(2),
                按斤价: (retail / 2).toFixed(2),
                称重: Number(p.is_weigh) === 1 || Number(p.price_type) === 3,
            };
        });
    }
    async scaleItemsByNo(no) {
        const key = String(no || '').trim();
        if (!key)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请输入调价单号');
        const row = await this.db.one('SELECT id FROM price_change WHERE bill_no=? AND is_deleted=0 LIMIT 1', [key]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `没找到调价单 ${key}`);
        return this.scaleItems(Number(row.id));
    }
    vo(r, stores) {
        const flags = normalizeFlags(r.price_flags, r.price_type);
        const list = stores && stores.length
            ? stores
            : (Number(r.store_id) > 0 ? [{ id: Number(r.store_id), code: r.store_code ?? '', name: r.store_name ?? `门店${r.store_id}` }] : []);
        return {
            id: r.id,
            billNo: r.bill_no,
            billDate: (0, datetime_1.ymd)(r.bill_date),
            priceType: Number(r.price_type),
            priceFlags: flags,
            priceFlagsText: flagsText(flags),
            priceTypeName: flagsText(flags),
            flagCount: flags.length,
            storeId: Number(r.store_id),
            storeIds: list.map((s) => Number(s.id)),
            stores: list,
            storeCount: list.length,
            storeName: list.map((s) => s.name).join('、') || `门店${r.store_id}`,
            storeCode: list.map((s) => s.code).filter(Boolean).join(','),
            status: Number(r.status),
            statusName: STATUS_TEXT[Number(r.status)] ?? '未知',
            itemCount: Number(r.item_count || 0),
            operatorName: r.operator_name ?? null,
            auditUserName: r.audit_user_name ?? null,
            auditTime: (0, datetime_1.ymdhms)(r.audit_time),
            remark: r.remark ?? null,
            createdAt: (0, datetime_1.ymdhms)(r.created_at),
        };
    }
};
exports.PriceChangeService = PriceChangeService;
exports.PriceChangeService = PriceChangeService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService, sequence_1.SequenceService])
], PriceChangeService);
//# sourceMappingURL=price-change.service.js.map