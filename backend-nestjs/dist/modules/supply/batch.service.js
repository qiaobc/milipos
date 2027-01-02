"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.BatchService = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
let BatchService = class BatchService {
    async method(db) {
        const row = await db.one(`SELECT config_value FROM sys_config WHERE store_id=0 AND config_key='cost_method' LIMIT 1`, []);
        return String(row?.config_value || '') === 'batch' ? 'batch' : 'moving';
    }
    async managed(db, productId, method) {
        if (method === 'batch')
            return true;
        const row = await db.one(`SELECT p.batch_manage, c.batch_manage AS cat_batch
         FROM product p LEFT JOIN product_category c ON c.id = p.category_id
        WHERE p.id = ? LIMIT 1`, [productId]);
        return Number(row?.batch_manage ?? 0) === 1 || Number(row?.cat_batch ?? 0) === 1;
    }
    batchNoOf(sourceNo, lineNo, prefix = 'NB') {
        const s = String(sourceNo || '').replace(/[^0-9A-Za-z]/g, '');
        const tail = s ? s.slice(-6) : `${prefix}${new Date().toISOString().replace(/[-:T.Z]/g, '').slice(2, 14)}`;
        return `${tail}-${Math.max(1, Number(lineNo) || 1)}`;
    }
    async addIn(tx, p) {
        const qty = new decimal_js_1.default(p.qty ?? 0);
        if (qty.lte(0))
            return p.batchNo;
        const price = new decimal_js_1.default(p.price ?? 0);
        const cur = await tx.one(`SELECT id, quantity, in_qty, cost_price FROM inventory_batch
        WHERE store_id=? AND warehouse_id=? AND product_id=? AND batch_no=? FOR UPDATE`, [p.storeId, p.warehouseId, p.productId, p.batchNo]);
        if (cur) {
            const oldQty = new decimal_js_1.default(cur.quantity ?? 0);
            const newQty = oldQty.add(qty);
            const oldCost = new decimal_js_1.default(cur.cost_price ?? 0);
            const cost = newQty.gt(0)
                ? oldQty.mul(oldCost).add(qty.mul(price)).div(newQty).toDecimalPlaces(4)
                : price;
            await tx.update('inventory_batch', cur.id, {
                quantity: newQty.toString(),
                in_qty: new decimal_js_1.default(cur.in_qty ?? 0).add(qty).toString(),
                cost_price: cost.toDecimalPlaces(2).toString(),
                amount: newQty.mul(cost).toDecimalPlaces(2).toString(),
                status: 1,
            });
            return p.batchNo;
        }
        await tx.insert('inventory_batch', {
            store_id: p.storeId, warehouse_id: p.warehouseId, product_id: p.productId,
            batch_no: p.batchNo,
            quantity: qty.toString(), in_qty: qty.toString(),
            amount: qty.mul(price).toDecimalPlaces(2).toString(),
            cost_price: price.toDecimalPlaces(2).toString(),
            production_date: p.productionDate || null, expire_date: p.expireDate || null,
            in_date: new Date(), source_type: p.sourceType ?? 1, source_no: p.sourceNo || null,
            status: 1,
        });
        return p.batchNo;
    }
    async deductFifo(tx, p) {
        const hits = [];
        let remain = new decimal_js_1.default(p.qty ?? 0);
        if (remain.lte(0))
            return { hits, remain };
        const rows = await tx.query(`SELECT id, batch_no, quantity, cost_price FROM inventory_batch
        WHERE store_id=? AND warehouse_id=? AND product_id=? AND quantity>0
        ORDER BY in_date ASC, id ASC FOR UPDATE`, [p.storeId, p.warehouseId, p.productId]);
        for (const r of rows) {
            if (remain.lte(0))
                break;
            const available = new decimal_js_1.default(r.quantity ?? 0);
            if (available.lte(0))
                continue;
            const take = decimal_js_1.default.min(available, remain);
            const cost = new decimal_js_1.default(r.cost_price ?? 0);
            const left = available.minus(take);
            await tx.update('inventory_batch', Number(r.id), {
                quantity: left.toString(),
                amount: left.mul(cost).toDecimalPlaces(2).toString(),
                status: left.lte(0) ? 0 : 1,
            });
            hits.push({ batchNo: String(r.batch_no), qty: take, cost });
            remain = remain.minus(take);
        }
        return { hits, remain };
    }
    async addBack(tx, p) {
        const no = p.batchNo || this.batchNoOf(p.sourceNo, p.lineNo ?? 1, 'TH');
        return this.addIn(tx, { ...p, batchNo: no });
    }
    allocBack(segments, qty, skip, fallback) {
        const out = [];
        let left = new decimal_js_1.default(qty ?? 0);
        if (left.lte(0))
            return out;
        let rest = new decimal_js_1.default(skip ?? 0).lt(0) ? new decimal_js_1.default(0) : new decimal_js_1.default(skip ?? 0);
        for (const seg of segments || []) {
            if (left.lte(0))
                break;
            let segQty = new decimal_js_1.default(seg.qty ?? 0);
            if (segQty.lte(0))
                continue;
            if (rest.gte(segQty)) {
                rest = rest.minus(segQty);
                continue;
            }
            if (rest.gt(0)) {
                segQty = segQty.minus(rest);
                rest = new decimal_js_1.default(0);
            }
            if (segQty.lte(0))
                continue;
            const take = decimal_js_1.default.min(segQty, left);
            left = left.minus(take);
            out.push({ warehouseId: seg.warehouseId, batchNo: seg.batchNo, qty: take, price: new decimal_js_1.default(seg.price ?? 0) });
        }
        if (left.gt(0)) {
            out.push({ warehouseId: fallback.warehouseId, batchNo: null, qty: left, price: new decimal_js_1.default(fallback.price ?? 0) });
        }
        return out;
    }
    async addBackAtCost(tx, p) {
        const no = p.batchNo || this.batchNoOf(p.sourceNo, p.lineNo ?? 1, 'TH');
        const qty = new decimal_js_1.default(p.qty ?? 0);
        if (qty.lte(0))
            return no;
        const price = new decimal_js_1.default(p.price ?? 0);
        const cur = await tx.one(`SELECT id, quantity, in_qty, cost_price FROM inventory_batch
        WHERE store_id=? AND warehouse_id=? AND product_id=? AND batch_no=? FOR UPDATE`, [p.storeId, p.warehouseId, p.productId, no]);
        if (cur) {
            const newQty = new decimal_js_1.default(cur.quantity ?? 0).add(qty);
            const keep = new decimal_js_1.default(cur.cost_price ?? 0);
            const unit = keep.gt(0) ? keep : price;
            await tx.update('inventory_batch', cur.id, {
                quantity: newQty.toString(),
                cost_price: unit.toDecimalPlaces(2).toString(),
                amount: newQty.mul(unit).toDecimalPlaces(2).toString(),
                status: 1,
            });
            return no;
        }
        await tx.insert('inventory_batch', {
            store_id: p.storeId, warehouse_id: p.warehouseId, product_id: p.productId, batch_no: no,
            quantity: qty.toString(), in_qty: '0.000',
            amount: qty.mul(price).toDecimalPlaces(2).toString(),
            cost_price: price.toDecimalPlaces(2).toString(),
            production_date: null, expire_date: null, in_date: new Date(),
            source_type: p.sourceType ?? 5, source_no: p.sourceNo || null, status: 1,
        });
        return no;
    }
    async ensureOpening(tx, p) {
        const qty = new decimal_js_1.default(p.qty ?? 0);
        if (qty.lte(0))
            return;
        const has = await tx.one(`SELECT id FROM inventory_batch
        WHERE store_id=? AND warehouse_id=? AND product_id=? LIMIT 1`, [p.storeId, p.warehouseId, p.productId]);
        if (has)
            return;
        await this.addIn(tx, {
            storeId: p.storeId, warehouseId: p.warehouseId, productId: p.productId,
            batchNo: '期初', qty, price: p.price, sourceType: 0, sourceNo: null,
        });
    }
    async list(db, f = {}) {
        const where = [];
        const params = [];
        if (f.storeId) {
            where.push('b.store_id=?');
            params.push(f.storeId);
        }
        if (f.warehouseId) {
            where.push('b.warehouse_id=?');
            params.push(f.warehouseId);
        }
        if (f.productId) {
            where.push('b.product_id=?');
            params.push(f.productId);
        }
        if (f.keyword) {
            where.push('(b.batch_no LIKE ? OR p.name LIKE ? OR p.sku LIKE ? OR p.barcode=?)');
            const like = `%${f.keyword}%`;
            params.push(like, like, like, f.keyword);
        }
        if (f.onlyStock !== false)
            where.push('b.quantity>0');
        const sql = `SELECT b.id, b.store_id, b.warehouse_id, b.product_id, b.batch_no,
                        b.quantity, b.in_qty, b.cost_price, b.amount,
                        DATE_FORMAT(b.production_date,'%Y-%m-%d') production_date,
                        DATE_FORMAT(b.expire_date,'%Y-%m-%d') expire_date,
                        DATE_FORMAT(b.in_date,'%Y-%m-%d %H:%i') in_date,
                        b.source_type, b.source_no, b.status,
                        p.name product_name, p.sku, p.barcode, w.name warehouse_name
                   FROM inventory_batch b
                   JOIN product p ON p.id=b.product_id
                   LEFT JOIN warehouse w ON w.id=b.warehouse_id
                  ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                  ORDER BY b.in_date ASC, b.id ASC
                  LIMIT ${Math.min(Math.max(Number(f.limit) || 200, 1), 2000)}`;
        const rows = await db.query(sql, params);
        return rows.map((r) => ({
            id: Number(r.id), storeId: Number(r.store_id), warehouseId: Number(r.warehouse_id),
            warehouseName: r.warehouse_name || '-', productId: Number(r.product_id),
            productName: r.product_name, sku: r.sku, barcode: r.barcode,
            batchNo: r.batch_no, quantity: Number(r.quantity), inQty: Number(r.in_qty ?? 0),
            outQty: Number((Number(r.in_qty ?? 0) - Number(r.quantity || 0)).toFixed(3)),
            costPrice: Number(r.cost_price ?? 0), amount: Number(r.amount ?? 0),
            productionDate: r.production_date || '', expireDate: r.expire_date || '',
            inDate: r.in_date || '', sourceType: Number(r.source_type ?? 1),
            sourceNo: r.source_no || '', status: Number(r.status ?? 1),
        }));
    }
};
exports.BatchService = BatchService;
exports.BatchService = BatchService = __decorate([
    (0, common_1.Injectable)()
], BatchService);
//# sourceMappingURL=batch.service.js.map