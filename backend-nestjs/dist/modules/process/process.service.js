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
exports.ProcessService = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const sequence_1 = require("../../infra/sequence");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const datetime_1 = require("../../common/datetime");
const ORDER_TYPE_TEXT = { 1: '组合', 2: '拆分', 3: 'BOM加工' };
const ORDER_STATUS_TEXT = { 1: '待审核', 2: '已审核', 3: '已作废' };
const CHANGE_TYPE_OUT = 13;
const CHANGE_TYPE_IN = 14;
function num(v) { return Number(v ?? 0) || 0; }
let ProcessService = class ProcessService {
    db;
    seq;
    constructor(db, seq) {
        this.db = db;
        this.seq = seq;
    }
    async listOrders(q) {
        const storeId = (0, context_1.currentStoreId)();
        const where = [];
        const params = [];
        if (storeId > 0) {
            where.push('o.store_id=?');
            params.push(storeId);
        }
        if (q.storeId && Number(q.storeId) > 0) {
            (0, context_1.assertStoreAccess)(Number(q.storeId));
            where.push('o.store_id=?');
            params.push(Number(q.storeId));
        }
        if (q.type) {
            where.push('o.type=?');
            params.push(Number(q.type));
        }
        if (q.status) {
            where.push('o.status=?');
            params.push(Number(q.status));
        }
        const kw = String(q.keyword || '').trim();
        if (kw) {
            where.push('(o.order_no LIKE ? OR p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?)');
            const like = `%${kw}%`;
            params.push(like, like, like, like);
        }
        if (q.dateFrom) {
            where.push('o.created_at>=?');
            params.push(`${q.dateFrom} 00:00:00`);
        }
        if (q.dateTo) {
            where.push('o.created_at<=?');
            params.push(`${q.dateTo} 23:59:59`);
        }
        const cond = where.length ? `WHERE ${where.join(' AND ')}` : '';
        const page = Math.max(1, Number(q.page) || 1);
        const size = Math.min(200, Math.max(1, Number(q.size) || 20));
        const totalRow = await this.db.one(`SELECT COUNT(*) c FROM process_order o LEFT JOIN product p ON p.id=o.finished_product_id ${cond}`, params);
        const rows = await this.db.query(`SELECT o.*, p.name finished_name, p.sku finished_sku, p.spec finished_spec,
              w.name warehouse_name, u.real_name operator_name,
              (SELECT COUNT(*) FROM process_order_item i WHERE i.order_id=o.id AND i.direction=1) in_cnt,
              (SELECT COUNT(*) FROM process_order_item i WHERE i.order_id=o.id AND i.direction=2) out_cnt
         FROM process_order o
         LEFT JOIN product p ON p.id=o.finished_product_id
         LEFT JOIN warehouse w ON w.id=o.warehouse_id
         LEFT JOIN sys_user u ON u.id=o.operator_id
        ${cond} ORDER BY o.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            total: num(totalRow?.c), page, size,
            rows: rows.map((r) => this.orderVO(r)),
        };
    }
    orderVO(r) {
        return {
            id: Number(r.id), orderNo: r.order_no, type: Number(r.type),
            typeText: ORDER_TYPE_TEXT[Number(r.type)] || '未知',
            storeId: Number(r.store_id), warehouseId: Number(r.warehouse_id),
            warehouseName: r.warehouse_name || '',
            bomId: r.bom_id ? Number(r.bom_id) : null,
            finishedProductId: r.finished_product_id ? Number(r.finished_product_id) : null,
            finishedName: r.finished_name || '',
            finishedSku: r.finished_sku || '',
            finishedSpec: r.finished_spec || '',
            planQty: num(r.plan_qty), actualQty: num(r.actual_qty), totalCost: num(r.total_cost),
            costMode: Number(r.cost_mode), status: Number(r.status),
            statusText: ORDER_STATUS_TEXT[Number(r.status)] || '未知',
            inCount: num(r.in_cnt), outCount: num(r.out_cnt),
            operatorName: r.operator_name || '', remark: r.remark || '',
            createdDate: (0, datetime_1.ymd)(r.created_at), createdAt: r.created_at, auditAt: r.audit_at,
        };
    }
    async orderDetail(id) {
        const o = await this.db.one(`SELECT o.*, p.name finished_name, p.sku finished_sku, p.spec finished_spec, p.barcode finished_barcode,
              w.name warehouse_name, u.real_name operator_name, a.real_name audit_name
         FROM process_order o
         LEFT JOIN product p ON p.id=o.finished_product_id
         LEFT JOIN warehouse w ON w.id=o.warehouse_id
         LEFT JOIN sys_user u ON u.id=o.operator_id
         LEFT JOIN sys_user a ON a.id=o.audit_by
        WHERE o.id=?`, [id]);
        if (!o)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '加工单不存在');
        const items = await this.db.query(`SELECT i.*, p.name product_name, p.sku, p.spec, p.barcode, p.sale_price, p.unit_id,
              pu.name unit_name
         FROM process_order_item i
         LEFT JOIN product p ON p.id=i.product_id
         LEFT JOIN product_unit pu ON pu.id=p.unit_id
        WHERE i.order_id=? ORDER BY i.direction DESC, i.id`, [id]);
        const stock = await this.db.query(`SELECT product_id, available_quantity FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id IN (?)`, [o.store_id, o.warehouse_id, items.length ? items.map((i) => i.product_id) : [0]]);
        const stockMap = new Map(stock.map((s) => [Number(s.product_id), num(s.available_quantity)]));
        return {
            ...this.orderVO(o),
            auditName: o.audit_name || '',
            items: items.map((i) => ({
                id: Number(i.id), direction: Number(i.direction), productId: Number(i.product_id),
                productName: i.product_name || '', sku: i.sku || '', spec: i.spec || '',
                unitName: i.unit_name || '', barcode: i.barcode || '',
                salePrice: num(i.sale_price),
                qty: num(i.qty), actualQty: num(i.actual_qty), diffQty: num(i.diff_qty),
                costPrice: num(i.cost_price), amount: num(i.amount), shareRatio: num(i.share_ratio),
                stock: stockMap.get(Number(i.product_id)) ?? 0,
            })),
        };
    }
    async buildItems(items, storeId, warehouseId) {
        if (!Array.isArray(items) || !items.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '至少录入一行商品明细');
        const out = [];
        const seen = new Set();
        for (const raw of items) {
            const productId = Number(raw.productId || 0);
            const direction = Number(raw.direction || 0);
            const qty = new decimal_js_1.default(raw.actualQty ?? raw.qty ?? 0);
            if (!productId)
                continue;
            if (direction !== 1 && direction !== 2)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '明细方向错误');
            if (qty.lte(0))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '明细数量必须大于 0');
            const key = `${direction}-${productId}`;
            if (seen.has(key))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '同一商品在同一方向重复，请合并数量');
            seen.add(key);
            const inv = await this.db.one('SELECT cost_price FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?', [storeId, warehouseId, productId]);
            const prod = await this.db.one('SELECT cost_price, sale_price FROM product WHERE id=?', [productId]);
            if (!prod)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `商品不存在（ID ${productId}），请重新选择`);
            const price = direction === 1
                ? new decimal_js_1.default(inv?.cost_price ?? prod?.cost_price ?? 0)
                : new decimal_js_1.default(raw.costPrice ?? 0);
            const stdQty = new decimal_js_1.default(raw.qty ?? qty);
            out.push({
                direction, product_id: productId,
                qty: stdQty.toString(), actual_qty: qty.toString(),
                diff_qty: qty.minus(stdQty).toString(),
                cost_price: price.toDecimalPlaces(2).toString(),
                amount: qty.mul(price).toDecimalPlaces(2).toString(),
                share_ratio: new decimal_js_1.default(raw.shareRatio ?? 0).toString(),
            });
        }
        if (!out.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '至少录入一行商品明细');
        if (!out.some((i) => i.direction === 1))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '缺少投入商品（出库）');
        if (!out.some((i) => i.direction === 2))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '缺少产出商品（入库）');
        return out;
    }
    async createOrder(body) {
        (0, context_1.requirePerm)('process:edit', '加工单');
        const type = Number(body?.type || 0);
        if (![1, 2, 3].includes(type))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '加工类型错误');
        let storeId = (0, context_1.currentStoreId)();
        const warehouseId = Number(body?.warehouseId || 0) || await this.defaultWarehouseId(storeId);
        const wh = await this.db.one('SELECT id, store_id FROM warehouse WHERE id=? AND is_deleted=0', [warehouseId]);
        if (!wh)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '作业仓不存在');
        storeId = Number(wh.store_id) || storeId;
        const finishedProductId = Number(body?.finishedProductId || 0) || null;
        if (!finishedProductId && type !== 3) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先选择成品');
        }
        const items = await this.buildItems(body?.items, storeId, warehouseId);
        const orderNo = this.seq.orderNo(storeId, 'JG');
        const totalCost = items.filter((i) => i.direction === 1)
            .reduce((s, i) => s.add(new decimal_js_1.default(i.amount)), new decimal_js_1.default(0));
        const id = await this.db.insert('process_order', {
            store_id: storeId, order_no: orderNo, type, warehouse_id: warehouseId,
            bom_id: Number(body?.bomId || 0) || null, finished_product_id: finishedProductId,
            plan_qty: String(new decimal_js_1.default(body?.planQty ?? 0)), actual_qty: '0.000',
            total_cost: totalCost.toDecimalPlaces(2).toString(), cost_mode: Number(body?.costMode || 2),
            status: 1, operator_id: (0, context_1.currentUser)().userId, remark: body?.remark || null,
        });
        for (const it of items) {
            await this.db.insert('process_order_item', { order_id: id, store_id: storeId, ...it });
        }
        return this.orderDetail(id);
    }
    async updateOrder(id, body) {
        (0, context_1.requirePerm)('process:edit', '加工单');
        const o = await this.db.one('SELECT * FROM process_order WHERE id=?', [id]);
        if (!o)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '加工单不存在');
        if (Number(o.status) !== 1)
            throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, '只有待审核的加工单可以修改');
        const warehouseId = Number(body?.warehouseId || o.warehouse_id);
        const items = await this.buildItems(body?.items, Number(o.store_id), warehouseId);
        const totalCost = items.filter((i) => i.direction === 1)
            .reduce((s, i) => s.add(new decimal_js_1.default(i.amount)), new decimal_js_1.default(0));
        await this.db.execute('DELETE FROM process_order_item WHERE order_id=?', [id]);
        for (const it of items) {
            await this.db.insert('process_order_item', { order_id: id, store_id: o.store_id, ...it });
        }
        await this.db.execute(`UPDATE process_order SET warehouse_id=?, finished_product_id=?, bom_id=?, plan_qty=?,
         total_cost=?, cost_mode=?, remark=? WHERE id=?`, [warehouseId, Number(body?.finishedProductId || o.finished_product_id) || null,
            Number(body?.bomId || 0) || null, String(new decimal_js_1.default(body?.planQty ?? 0)),
            totalCost.toDecimalPlaces(2).toString(), Number(body?.costMode || 2), body?.remark || null, id]);
        return this.orderDetail(id);
    }
    async auditOrder(id, body) {
        (0, context_1.requirePerm)('process:audit', '加工单审核');
        await this.assertWarehouseUnlocked(id);
        const force = !!(body && (body.force === true || body.force === 'true'));
        return this.db.transaction(async (tx) => {
            const o = await tx.one('SELECT * FROM process_order WHERE id=? FOR UPDATE', [id]);
            if (!o)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '加工单不存在');
            if (Number(o.status) !== 1)
                throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, '只有待审核的加工单可以审核');
            const items = await tx.query(`SELECT i.*, p.name product_name, p.sale_price FROM process_order_item i
           LEFT JOIN product p ON p.id=i.product_id WHERE i.order_id=? ORDER BY i.direction DESC, i.id`, [id]);
            if (!items.length)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '加工单没有明细');
            const ins = items.filter((i) => Number(i.direction) === 1);
            const outs = items.filter((i) => Number(i.direction) === 2);
            if (!ins.length || !outs.length)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '加工单必须同时有投入与产出');
            if (o.bom_id && !force) {
                const bom = await tx.one('SELECT loss_rate, output_qty FROM process_bom WHERE id=?', [o.bom_id]);
                const rate = new decimal_js_1.default(bom?.loss_rate ?? 0);
                const over = [];
                for (const it of ins) {
                    const std = new decimal_js_1.default(it.qty ?? 0);
                    const limit = std.mul(new decimal_js_1.default(1).add(rate.div(100))).toDecimalPlaces(3);
                    const act = new decimal_js_1.default(it.actual_qty ?? 0);
                    if (act.gt(limit.add(0.0005))) {
                        over.push(`「${it.product_name}」标准 ${std.toString()}，允许上限 ${limit.toString()}，实际 ${act.toString()}`);
                    }
                }
                if (over.length) {
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `投入超出配方损耗上限（${rate.toString()}%）：${over.join('；')}`);
                }
            }
            let totalCost = new decimal_js_1.default(0);
            const inLines = [];
            for (const it of ins) {
                const qty = new decimal_js_1.default(it.actual_qty ?? 0);
                const inv = await tx.one('SELECT available_quantity, cost_price FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?', [o.store_id, o.warehouse_id, it.product_id]);
                const avail = new decimal_js_1.default(inv?.available_quantity ?? 0);
                if (avail.lt(qty)) {
                    throw new result_1.BizException(result_1.Code.STOCK_NOT_ENOUGH, `「${it.product_name}」可用库存 ${avail.toFixed(3).replace(/\.?0+$/, '')}，本次需 ${qty.toFixed(3).replace(/\.?0+$/, '')}`);
                }
                const price = new decimal_js_1.default(inv?.cost_price ?? it.cost_price ?? 0);
                const amount = qty.mul(price).toDecimalPlaces(2);
                totalCost = totalCost.add(amount);
                inLines.push({ item: it, qty, price, amount });
            }
            const outLines = [];
            const mode = Number(o.cost_mode || 2);
            const qtySum = outs.reduce((s, i) => s.add(new decimal_js_1.default(i.actual_qty ?? 0)), new decimal_js_1.default(0));
            const saleSum = outs.reduce((s, i) => s.add(new decimal_js_1.default(i.actual_qty ?? 0).mul(new decimal_js_1.default(i.sale_price ?? 0))), new decimal_js_1.default(0));
            const ratioSum = outs.reduce((s, i) => s.add(new decimal_js_1.default(i.share_ratio ?? 0)), new decimal_js_1.default(0));
            let used = new decimal_js_1.default(0);
            outs.forEach((it, idx) => {
                const qty = new decimal_js_1.default(it.actual_qty ?? 0);
                let share;
                const isLast = idx === outs.length - 1;
                if (outs.length === 1)
                    share = totalCost;
                else if (mode === 3 && ratioSum.gt(0)) {
                    share = totalCost.mul(new decimal_js_1.default(it.share_ratio ?? 0)).div(ratioSum);
                }
                else if (mode === 2 && saleSum.gt(0)) {
                    share = totalCost.mul(qty.mul(new decimal_js_1.default(it.sale_price ?? 0))).div(saleSum);
                }
                else {
                    share = qtySum.gt(0) ? totalCost.mul(qty).div(qtySum) : new decimal_js_1.default(0);
                }
                share = share.toDecimalPlaces(2);
                if (isLast && outs.length > 1)
                    share = totalCost.minus(used);
                used = used.add(share);
                const price = qty.gt(0) ? share.div(qty).toDecimalPlaces(2, decimal_js_1.default.ROUND_HALF_UP) : new decimal_js_1.default(0);
                const ratio = totalCost.gt(0) ? share.mul(100).div(totalCost).toDecimalPlaces(2) : new decimal_js_1.default(0);
                outLines.push({ item: it, qty, price, amount: share, ratio });
            });
            const outChangeId = await this.insertStockChange(tx, Number(o.store_id), Number(o.warehouse_id), 'JGC', CHANGE_TYPE_OUT, o.order_no, inLines.map((l) => ({ productId: Number(l.item.product_id), qty: l.qty.neg(), price: l.price, amount: l.amount.neg() })));
            const inChangeId = await this.insertStockChange(tx, Number(o.store_id), Number(o.warehouse_id), 'JGR', CHANGE_TYPE_IN, o.order_no, outLines.map((l) => ({ productId: Number(l.item.product_id), qty: l.qty, price: l.price, amount: l.amount })));
            for (const l of inLines) {
                await this.applyStock(tx, Number(o.store_id), Number(o.warehouse_id), Number(l.item.product_id), l.qty.neg(), l.price);
            }
            for (const l of outLines) {
                await this.applyStock(tx, Number(o.store_id), Number(o.warehouse_id), Number(l.item.product_id), l.qty, l.price);
            }
            for (const l of inLines) {
                await tx.execute('UPDATE process_order_item SET cost_price=?, amount=?, diff_qty=? WHERE id=?', [l.price.toFixed(2), l.amount.toFixed(2), new decimal_js_1.default(l.item.actual_qty ?? 0).minus(l.item.qty ?? 0).toString(), l.item.id]);
            }
            for (const l of outLines) {
                await tx.execute('UPDATE process_order_item SET cost_price=?, amount=?, share_ratio=?, diff_qty=? WHERE id=?', [l.price.toFixed(2), l.amount.toFixed(2), l.ratio.toString(),
                    new decimal_js_1.default(l.item.actual_qty ?? 0).minus(l.item.qty ?? 0).toString(), l.item.id]);
            }
            await tx.execute(`UPDATE process_order SET status=2, total_cost=?, actual_qty=?, audit_by=?, audit_at=NOW() WHERE id=?`, [totalCost.toFixed(2), qtySum.toString(), (0, context_1.currentUser)().userId, id]);
            return { ok: true, orderNo: o.order_no, totalCost: Number(totalCost), outChangeId, inChangeId };
        });
    }
    async voidOrder(id) {
        (0, context_1.requirePerm)('process:edit', '加工单作废');
        await this.assertWarehouseUnlocked(id);
        return this.db.transaction(async (tx) => {
            const o = await tx.one('SELECT * FROM process_order WHERE id=? FOR UPDATE', [id]);
            if (!o)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '加工单不存在');
            if (Number(o.status) !== 2)
                throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, '只有已审核的加工单可以作废');
            const items = await tx.query(`SELECT i.*, p.name product_name FROM process_order_item i
           LEFT JOIN product p ON p.id=i.product_id WHERE i.order_id=?`, [id]);
            const ins = items.filter((i) => Number(i.direction) === 1);
            const outs = items.filter((i) => Number(i.direction) === 2);
            await this.insertStockChange(tx, Number(o.store_id), Number(o.warehouse_id), 'JGT', 5, o.order_no, ins.map((i) => ({
                productId: Number(i.product_id), qty: new decimal_js_1.default(i.actual_qty ?? 0),
                price: new decimal_js_1.default(i.cost_price ?? 0), amount: new decimal_js_1.default(i.amount ?? 0),
            })));
            await this.insertStockChange(tx, Number(o.store_id), Number(o.warehouse_id), 'JGT', 6, o.order_no, outs.map((i) => ({
                productId: Number(i.product_id), qty: new decimal_js_1.default(i.actual_qty ?? 0).neg(),
                price: new decimal_js_1.default(i.cost_price ?? 0), amount: new decimal_js_1.default(i.amount ?? 0).neg(),
            })));
            for (const i of ins) {
                await this.applyStock(tx, Number(o.store_id), Number(o.warehouse_id), Number(i.product_id), new decimal_js_1.default(i.actual_qty ?? 0), new decimal_js_1.default(i.cost_price ?? 0));
            }
            for (const i of outs) {
                const inv = await tx.one('SELECT available_quantity FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?', [o.store_id, o.warehouse_id, i.product_id]);
                if (new decimal_js_1.default(inv?.available_quantity ?? 0).lt(new decimal_js_1.default(i.actual_qty ?? 0))) {
                    throw new result_1.BizException(result_1.Code.STOCK_NOT_ENOUGH, `「${i.product_name}」产出已被销售或调走，当前可用 ${num(inv?.available_quantity)}，不足以冲销`);
                }
                await this.applyStock(tx, Number(o.store_id), Number(o.warehouse_id), Number(i.product_id), new decimal_js_1.default(i.actual_qty ?? 0).neg(), new decimal_js_1.default(i.cost_price ?? 0));
            }
            await tx.execute('UPDATE process_order SET status=3, void_by=?, void_at=NOW() WHERE id=?', [(0, context_1.currentUser)().userId, id]);
            return { ok: true };
        });
    }
    async buildBomItems(storeId, warehouseId, bom, qty) {
        const base = new decimal_js_1.default(bom.output_qty || 1);
        const times = qty.div(base);
        const rows = await this.db.query(`SELECT bi.*, p.name product_name, p.sku, p.spec, p.sale_price, p.cost_price, pu.name unit_name
         FROM process_bom_item bi
         LEFT JOIN product p ON p.id=bi.material_product_id
         LEFT JOIN product_unit pu ON pu.id=p.unit_id
        WHERE bi.bom_id=? ORDER BY bi.direction DESC, bi.sort, bi.id`, [bom.id]);
        const stock = await this.db.query(`SELECT product_id, available_quantity, cost_price FROM inventory
        WHERE store_id=? AND warehouse_id=? AND product_id IN (?)`, [storeId, warehouseId, rows.length ? rows.map((i) => i.material_product_id) : [0]]);
        const stockMap = new Map(stock.map((s) => [Number(s.product_id), s]));
        return rows.map((i) => {
            const std = new decimal_js_1.default(i.qty).mul(times).toDecimalPlaces(3);
            const s = stockMap.get(Number(i.material_product_id));
            return {
                direction: Number(i.direction), productId: Number(i.material_product_id),
                productName: i.product_name || '', sku: i.sku || '', spec: i.spec || '',
                unitName: i.unit_name || '',
                qty: Number(std), actualQty: Number(std),
                shareRatio: num(i.ratio), costPrice: num(s?.cost_price ?? i.cost_price ?? 0),
                salePrice: num(i.sale_price), stock: num(s?.available_quantity ?? 0),
            };
        });
    }
    async previewOrder(body) {
        const type = Number(body?.type || 1);
        const productId = Number(body?.productId || 0);
        const qty = new decimal_js_1.default(body?.qty ?? 1);
        if (!productId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先选择商品');
        if (qty.lte(0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '数量必须大于 0');
        let storeId = (0, context_1.currentStoreId)();
        const warehouseId = Number(body?.warehouseId || 0) || await this.defaultWarehouseId(storeId);
        const wh = await this.db.one('SELECT id, store_id FROM warehouse WHERE id=? AND is_deleted=0', [warehouseId]);
        if (wh)
            storeId = Number(wh.store_id) || storeId;
        const bom = await this.findBom(storeId, productId, type);
        if (!bom)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `该商品还没有${ORDER_TYPE_TEXT[type]}配方，请先到「BOM配方」里维护`);
        const items = await this.buildBomItems(storeId, warehouseId, bom, qty);
        return { bomId: Number(bom.id), costMode: Number(bom.cost_mode), items };
    }
    async batchOrders(body) {
        (0, context_1.requirePerm)('process:edit', '加工单批量排产');
        const bomId = Number(body?.bomId || 0);
        if (!bomId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先选择配方');
        const bom = await this.db.one('SELECT * FROM process_bom WHERE id=? AND is_deleted=0', [bomId]);
        if (!bom)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '配方不存在');
        if (Number(bom.status) !== 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '配方已停用，不能排产');
        let storeId = (0, context_1.currentStoreId)();
        const warehouseId = Number(body?.warehouseId || 0) || await this.defaultWarehouseId(storeId);
        const wh = await this.db.one('SELECT id, store_id FROM warehouse WHERE id=? AND is_deleted=0', [warehouseId]);
        if (!wh)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '作业仓不存在');
        storeId = Number(wh.store_id) || storeId;
        let batches = [];
        if (Array.isArray(body?.batches) && body.batches.length) {
            batches = body.batches.map((n) => Number(n)).filter((n) => n > 0);
        }
        else {
            const total = Number(body?.totalQty || 0);
            const per = Number(body?.perBatch || 0);
            if (total <= 0)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填写排产总量');
            if (per > 0) {
                let left = total;
                while (left > 0.0001 && batches.length < 50) {
                    const one = Math.min(per, left);
                    batches.push(Number(one.toFixed(3)));
                    left = Number((left - one).toFixed(3));
                }
            }
            else
                batches = [total];
        }
        if (!batches.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '排产数量必须大于 0');
        if (batches.length > 50)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '一次最多排产 50 张单');
        const orderNos = [];
        const ids = [];
        for (const one of batches) {
            const items = await this.buildBomItems(storeId, warehouseId, bom, new decimal_js_1.default(one));
            const d = await this.createOrder({
                type: Number(bom.bom_type), warehouseId,
                finishedProductId: Number(bom.finished_product_id), bomId: Number(bom.id),
                planQty: one, costMode: Number(bom.cost_mode),
                remark: body?.remark || '按配方批量排产',
                items: items.map((i) => ({
                    direction: i.direction, productId: i.productId,
                    qty: i.qty, actualQty: i.actualQty, shareRatio: i.shareRatio,
                })),
            });
            orderNos.push(d.orderNo);
            ids.push(d.id);
        }
        return { ok: true, count: orderNos.length, orderNos, ids };
    }
    async summary(q) {
        const storeId = (0, context_1.currentStoreId)();
        const where = [];
        const params = [];
        if (storeId > 0) {
            where.push('o.store_id=?');
            params.push(storeId);
        }
        if (q.type) {
            where.push('o.type=?');
            params.push(Number(q.type));
        }
        if (q.status) {
            where.push('o.status=?');
            params.push(Number(q.status));
        }
        const kw = String(q.keyword || '').trim();
        if (kw) {
            const like = `%${kw}%`;
            where.push('(o.order_no LIKE ? OR p.name LIKE ? OR p.sku LIKE ?)');
            params.push(like, like, like);
        }
        if (q.dateFrom) {
            where.push('o.created_at>=?');
            params.push(`${q.dateFrom} 00:00:00`);
        }
        if (q.dateTo) {
            where.push('o.created_at<=?');
            params.push(`${q.dateTo} 23:59:59`);
        }
        const cond = where.length ? `WHERE ${where.join(' AND ')}` : '';
        const row = await this.db.one(`SELECT COUNT(*) orders,
              SUM(CASE WHEN o.status=1 THEN 1 ELSE 0 END) pending,
              SUM(CASE WHEN o.status=2 THEN o.total_cost ELSE 0 END) cost,
              SUM(CASE WHEN o.status=2 THEN o.actual_qty ELSE 0 END) out_qty
         FROM process_order o LEFT JOIN product p ON p.id=o.finished_product_id ${cond}`, params);
        return {
            orders: num(row?.orders), pending: num(row?.pending),
            cost: num(row?.cost), outQty: num(row?.out_qty),
        };
    }
    async listBoms(q) {
        const storeId = (0, context_1.currentStoreId)();
        const where = ['b.is_deleted=0'];
        const params = [];
        if (q.bomType) {
            where.push('b.bom_type=?');
            params.push(Number(q.bomType));
        }
        const kw = String(q.keyword || '').trim();
        if (kw) {
            where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?)');
            const like = `%${kw}%`;
            params.push(like, like, like);
        }
        const rows = await this.db.query(`SELECT b.*, p.name finished_name, p.sku finished_sku, p.spec finished_spec, p.sale_price,
              (SELECT COUNT(*) FROM process_bom_item i WHERE i.bom_id=b.id AND i.direction=1) mat_cnt,
              (SELECT COUNT(*) FROM process_bom_item i WHERE i.bom_id=b.id AND i.direction=2) out_cnt
         FROM process_bom b LEFT JOIN product p ON p.id=b.finished_product_id
        WHERE ${where.join(' AND ')} ORDER BY b.id DESC LIMIT 300`, params);
        return { rows: rows.map((r) => this.bomVO(r)) };
    }
    bomVO(r) {
        return {
            id: Number(r.id), bomType: Number(r.bom_type),
            finishedProductId: Number(r.finished_product_id),
            finishedName: r.finished_name || '', finishedSku: r.finished_sku || '',
            finishedSpec: r.finished_spec || '', salePrice: num(r.sale_price),
            outputQty: num(r.output_qty), outputUnit: r.output_unit || '',
            costMode: Number(r.cost_mode), lossRate: num(r.loss_rate),
            versionNo: Number(r.version_no), status: Number(r.status),
            effectiveFrom: r.effective_from ? (0, datetime_1.ymd)(r.effective_from) : '',
            matCount: num(r.mat_cnt), outCount: num(r.out_cnt),
            remark: r.remark || '',
        };
    }
    async bomDetail(id) {
        const b = await this.db.one(`SELECT b.*, p.name finished_name, p.sku finished_sku, p.spec finished_spec, p.sale_price
         FROM process_bom b LEFT JOIN product p ON p.id=b.finished_product_id WHERE b.id=?`, [id]);
        if (!b)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '配方不存在');
        const items = await this.db.query(`SELECT i.*, p.name product_name, p.sku, p.spec, p.sale_price, p.cost_price, pu.name unit_name
         FROM process_bom_item i
         LEFT JOIN product p ON p.id=i.material_product_id
         LEFT JOIN product_unit pu ON pu.id=p.unit_id
        WHERE i.bom_id=? ORDER BY i.direction DESC, i.sort, i.id`, [id]);
        const saleSum = items.filter((i) => Number(i.direction) === 2)
            .reduce((s, i) => s.add(new decimal_js_1.default(i.qty).mul(new decimal_js_1.default(i.sale_price ?? 0))), new decimal_js_1.default(0));
        const costSum = items.filter((i) => Number(i.direction) === 1)
            .reduce((s, i) => s.add(new decimal_js_1.default(i.qty).mul(new decimal_js_1.default(i.cost_price ?? 0))), new decimal_js_1.default(0));
        return {
            ...this.bomVO(b),
            items: items.map((i) => ({
                id: Number(i.id), direction: Number(i.direction), productId: Number(i.material_product_id),
                productName: i.product_name || '', sku: i.sku || '', spec: i.spec || '',
                unitName: i.unit_name || '', qty: num(i.qty), ratio: num(i.ratio),
                lossRate: num(i.loss_rate), salePrice: num(i.sale_price), costPrice: num(i.cost_price),
            })),
            stdCost: Number(costSum.toDecimalPlaces(2)),
            stdSale: Number(saleSum.toDecimalPlaces(2)),
        };
    }
    async findBom(storeId, productId, bomType) {
        const params = [productId];
        let sql = `SELECT * FROM process_bom WHERE finished_product_id=? AND status=1 AND is_deleted=0`;
        if (bomType) {
            sql += ' AND bom_type=?';
            params.push(bomType);
        }
        sql += ' AND (store_id=0 OR store_id=?) ORDER BY store_id DESC, id DESC LIMIT 1';
        params.push(storeId);
        return this.db.one(sql, params);
    }
    async saveBom(body, id) {
        (0, context_1.requirePerm)('process:bom', 'BOM配方维护');
        const storeId = (0, context_1.currentStoreId)();
        const finishedProductId = Number(body?.finishedProductId || 0);
        if (!finishedProductId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择成品');
        const bomType = Number(body?.bomType || 1);
        const items = Array.isArray(body?.items) ? body.items.filter((i) => Number(i.productId) > 0) : [];
        if (!items.some((i) => Number(i.direction) === 1))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '缺少投入原料');
        if (!items.some((i) => Number(i.direction) === 2))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '缺少产出商品');
        const outputQty = new decimal_js_1.default(body?.outputQty ?? 1);
        if (outputQty.lte(0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '标准产出数量必须大于 0');
        const dup = await this.db.one(storeId > 0
            ? `SELECT id FROM process_bom WHERE finished_product_id=? AND bom_type=? AND status=1 AND is_deleted=0
            AND (store_id=0 OR store_id=?) AND id<>? LIMIT 1`
            : `SELECT id FROM process_bom WHERE finished_product_id=? AND bom_type=? AND status=1 AND is_deleted=0
            AND id<>? LIMIT 1`, storeId > 0 ? [finishedProductId, bomType, storeId, id || 0] : [finishedProductId, bomType, id || 0]);
        if (dup)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该商品已有启用中的配方，请先停用旧配方再保存');
        const data = {
            store_id: storeId, finished_product_id: finishedProductId, bom_type: bomType,
            name: body?.name || null, output_qty: outputQty.toString(), output_unit: body?.outputUnit || null,
            cost_mode: Number(body?.costMode || 2), loss_rate: String(new decimal_js_1.default(body?.lossRate ?? 0)),
            status: 1, effective_from: body?.effectiveFrom || null, remark: body?.remark || null,
            created_by: (0, context_1.currentUser)().userId,
        };
        let bomId = id || 0;
        await this.db.transaction(async (tx) => {
            if (bomId) {
                const old = await tx.one('SELECT version_no FROM process_bom WHERE id=?', [bomId]);
                if (!old)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '配方不存在');
                await tx.execute(`UPDATE process_bom SET finished_product_id=?, bom_type=?, name=?, output_qty=?, output_unit=?,
             cost_mode=?, loss_rate=?, effective_from=?, remark=?, version_no=?, updated_at=NOW() WHERE id=?`, [data.finished_product_id, data.bom_type, data.name, data.output_qty, data.output_unit,
                    data.cost_mode, data.loss_rate, data.effective_from, data.remark, Number(old.version_no) + 1, bomId]);
                await tx.execute('DELETE FROM process_bom_item WHERE bom_id=?', [bomId]);
            }
            else {
                bomId = await tx.insert('process_bom', data);
            }
            let sort = 0;
            for (const it of items) {
                await tx.insert('process_bom_item', {
                    bom_id: bomId, direction: Number(it.direction),
                    material_product_id: Number(it.productId),
                    qty: String(new decimal_js_1.default(it.qty ?? 0)), unit: it.unitName || null,
                    ratio: String(new decimal_js_1.default(it.ratio ?? 0)), loss_rate: String(new decimal_js_1.default(it.lossRate ?? 0)),
                    sort: sort++,
                });
            }
        });
        return this.bomDetail(bomId);
    }
    async deleteBom(id) {
        (0, context_1.requirePerm)('process:bom', 'BOM配方维护');
        const used = await this.db.one('SELECT id FROM process_order WHERE bom_id=? AND status=2 LIMIT 1', [id]);
        if (used) {
            await this.db.execute('UPDATE process_bom SET status=2 WHERE id=?', [id]);
            return { ok: true, disabled: true };
        }
        await this.db.execute('UPDATE process_bom SET is_deleted=1, status=2 WHERE id=?', [id]);
        return { ok: true };
    }
    async defaultWarehouseId(storeId) {
        const w = await this.db.one('SELECT id FROM warehouse WHERE store_id=? AND is_deleted=0 ORDER BY is_default DESC, id LIMIT 1', [storeId]);
        if (w?.id)
            return Number(w.id);
        const hq = await this.db.one('SELECT id FROM warehouse WHERE store_id=0 AND is_deleted=0 ORDER BY is_default DESC, id LIMIT 1', []);
        return Number(hq?.id ?? 1);
    }
    async assertWarehouseUnlocked(orderId) {
        const o = await this.db.one('SELECT store_id, warehouse_id FROM process_order WHERE id=?', [orderId]);
        if (!o)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '加工单不存在');
        const row = await this.db.one('SELECT check_no FROM stock_check WHERE store_id=? AND warehouse_id=? AND lock_stock=1 AND status=1 LIMIT 1', [o.store_id, o.warehouse_id]);
        if (row) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, `仓库正在锁库盘点（${row.check_no}），请先完成盘点`);
        }
    }
    async insertStockChange(tx, storeId, warehouseId, prefix, type, relatedNo, lines) {
        if (!lines.length)
            return 0;
        const totalQty = lines.reduce((s, l) => s.add(l.qty), new decimal_js_1.default(0));
        const totalAmount = lines.reduce((s, l) => s.add(l.amount), new decimal_js_1.default(0));
        const id = await tx.insert('stock_change_order', {
            store_id: storeId, change_no: this.seq.orderNo(storeId, prefix), type,
            warehouse_id: warehouseId, related_no: relatedNo,
            total_qty: totalQty.toString(), total_amount: totalAmount.toFixed(2), status: 2,
            operator_id: (0, context_1.currentUser)().userId,
            remark: type === CHANGE_TYPE_OUT ? `加工领料 ${relatedNo}` : (type === CHANGE_TYPE_IN ? `加工入库 ${relatedNo}` : `加工作废 ${relatedNo}`),
            created_at: new Date(),
        });
        for (const l of lines) {
            await tx.insert('stock_change_item', {
                change_id: id, store_id: storeId, product_id: l.productId,
                qty: l.qty.toString(), cost_price: l.price.toFixed(2), amount: l.amount.toFixed(2), batch_no: null,
            });
        }
        return id;
    }
    async applyStock(tx, storeId, warehouseId, productId, qty, price) {
        const cur = await tx.one('SELECT * FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?', [storeId, warehouseId, productId]);
        if (cur) {
            const oldQty = new decimal_js_1.default(cur.quantity ?? 0);
            const newQty = oldQty.add(qty);
            const oldCost = new decimal_js_1.default(cur.cost_price ?? 0);
            const cost = newQty.gt(0) ? oldQty.mul(oldCost).add(qty.mul(price)).div(newQty).toDecimalPlaces(2) : oldCost;
            await tx.update('inventory', cur.id, {
                quantity: newQty.toString(),
                available_quantity: new decimal_js_1.default(cur.available_quantity ?? 0).add(qty).toString(),
                cost_price: cost.toString(),
            });
            await tx.execute('UPDATE product SET cost_price=? WHERE id=?', [cost.toString(), productId]);
        }
        else {
            await tx.insert('inventory', {
                store_id: storeId, warehouse_id: warehouseId, product_id: productId,
                quantity: qty.toString(), locked_quantity: '0.000', available_quantity: qty.toString(),
                cost_price: price.toString(), safety_stock: '0.000',
            });
            await tx.execute('UPDATE product SET cost_price=? WHERE id=?', [price.toString(), productId]);
        }
    }
};
exports.ProcessService = ProcessService;
exports.ProcessService = ProcessService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService, sequence_1.SequenceService])
], ProcessService);
//# sourceMappingURL=process.service.js.map