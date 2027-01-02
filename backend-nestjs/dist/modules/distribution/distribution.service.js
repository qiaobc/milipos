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
exports.DistributionService = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const sequence_1 = require("../../infra/sequence");
const result_1 = require("../../common/result");
const store_policy_1 = require("../../common/store-policy");
const context_1 = require("../../common/context");
const settle_ledger_1 = require("../../common/settle-ledger");
const datetime_1 = require("../../common/datetime");
const batch_service_1 = require("../supply/batch.service");
const DIST_STATUS_TEXT = ['未知', '待发货', '在途', '已收货', '有差异', '已完成'];
const REQ_STATUS_TEXT = ['草稿', '待审核', '已审核', '已完成', '已取消'];
const REQ_SOURCE_TEXT = ['', '手工', '建议补货', '常购清单', '节日备货'];
const REQ_SOURCE_MAP = { manual: 1, suggest: 2, frequent: 3, holiday: 4 };
const DIST_TYPE_TEXT = ['未知', '配送', '调拨', '退货配送'];
let DistributionService = class DistributionService {
    db;
    seq;
    batch;
    constructor(db, seq, batch) {
        this.db = db;
        this.seq = seq;
        this.batch = batch;
    }
    async mainWarehouseId(db, storeId) {
        const w = await db.one(`SELECT id FROM warehouse WHERE store_id=? AND is_deleted=0
       ORDER BY is_default DESC, id ASC LIMIT 1`, [storeId]);
        if (w?.id)
            return Number(w.id);
        if (storeId !== 0) {
            const hq = await db.one(`SELECT id FROM warehouse WHERE store_id=0 AND is_deleted=0
         ORDER BY is_default DESC, id ASC LIMIT 1`, []);
            if (hq?.id)
                return Number(hq.id);
        }
        return null;
    }
    async headquartersStoreId(db) {
        const s = await db.one('SELECT id FROM store WHERE type=1 AND is_deleted=0 ORDER BY id LIMIT 1', []);
        return s?.id ? Number(s.id) : null;
    }
    async warehouseOptions(storeId) {
        if (Number(storeId) > 0)
            (0, context_1.assertStoreAccess)(Number(storeId));
        const rows = await this.db.query(`SELECT w.id, w.store_id, w.name, w.code, w.type, w.is_default, w.category,
              s.name store_name
       FROM warehouse w LEFT JOIN store s ON s.id=w.store_id
       WHERE w.is_deleted=0 AND w.status=1 ${storeId ? 'AND w.store_id=?' : ''}
       ORDER BY w.store_id, w.is_default DESC, w.id`, storeId ? [storeId] : []);
        return rows.map((r) => ({
            id: Number(r.id), storeId: Number(r.store_id),
            storeName: r.store_name ?? (Number(r.store_id) === 0 ? '总部' : `门店${r.store_id}`),
            name: r.name, code: r.code, type: Number(r.type),
            isDefault: Number(r.is_default) === 1, category: r.category ?? '',
        }));
    }
    async inTransitSummary() {
        const rows = await this.db.query(`SELECT d.to_store_id store_id, s.name store_name,
              COUNT(DISTINCT d.id) order_count, SUM(i.send_qty) qty
       FROM distribution_order d
       JOIN distribution_order_item i ON i.distribution_id=d.id
       LEFT JOIN store s ON s.id=d.to_store_id
       WHERE d.status=2
       GROUP BY d.to_store_id, s.name ORDER BY d.to_store_id`);
        return rows.map((r) => ({
            storeId: Number(r.store_id), storeName: r.store_name ?? `门店${r.store_id}`,
            orderCount: Number(r.order_count), qty: Number(r.qty ?? 0),
        }));
    }
    async listDistributions(opts) {
        const { type, status, keyword, distributionNo, fromStoreId, toStoreId, dateFrom, dateTo } = opts;
        const page = opts.page && opts.page > 0 ? opts.page : 1;
        const size = opts.size && opts.size > 0 ? opts.size : 20;
        const where = ['1=1'];
        const params = [];
        if (type) {
            where.push('d.type=?');
            params.push(type);
        }
        if (status) {
            where.push('d.status=?');
            params.push(status);
        }
        if (distributionNo) {
            where.push('d.distribution_no LIKE ?');
            params.push(`%${distributionNo}%`);
        }
        if (fromStoreId) {
            where.push('d.store_id=?');
            params.push(fromStoreId);
        }
        if (toStoreId) {
            where.push('d.to_store_id=?');
            params.push(toStoreId);
        }
        if (dateFrom) {
            where.push('d.created_at>=?');
            params.push(`${dateFrom} 00:00:00`);
        }
        if (dateTo) {
            where.push('d.created_at<=?');
            params.push(`${dateTo} 23:59:59`);
        }
        if (keyword) {
            where.push('(d.distribution_no LIKE ? OR d.related_request_no LIKE ? OR s1.name LIKE ? OR s2.name LIKE ?)');
            params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
        }
        const w = where.join(' AND ');
        const from = `FROM distribution_order d
      LEFT JOIN store s1 ON s1.id=d.store_id
      LEFT JOIN store s2 ON s2.id=d.to_store_id
      LEFT JOIN warehouse w1 ON w1.id=d.from_warehouse_id
      LEFT JOIN warehouse w2 ON w2.id=d.to_warehouse_id`;
        const total = (await this.db.one(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT d.*, s1.name from_store_name2, s2.name to_store_name2,
              w1.name from_wh_name, w2.name to_wh_name
       ${from} WHERE ${w} ORDER BY d.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            records: rows.map((r) => this.distributionVO(r)),
            total: Number(total), page, size,
        };
    }
    distributionVO(r) {
        return {
            id: Number(r.id),
            distributionNo: r.distribution_no,
            type: Number(r.type),
            typeText: DIST_TYPE_TEXT[Number(r.type)] ?? '未知',
            fromStoreId: Number(r.store_id),
            fromStoreName: r.from_store_name2 ?? r.from_store_name ?? `门店${r.store_id}`,
            toStoreId: Number(r.to_store_id),
            toStoreName: r.to_store_name2 ?? r.to_store_name ?? `门店${r.to_store_id}`,
            fromWarehouseId: r.from_warehouse_id ? Number(r.from_warehouse_id) : null,
            fromWarehouseName: r.from_wh_name ?? '-',
            toWarehouseId: r.to_warehouse_id ? Number(r.to_warehouse_id) : null,
            toWarehouseName: r.to_wh_name ?? '-',
            relatedRequestNo: r.related_request_no ?? undefined,
            totalQty: Number(r.total_qty ?? 0),
            totalAmount: Number(r.total_amount ?? 0),
            status: Number(r.status),
            statusText: DIST_STATUS_TEXT[Number(r.status)] ?? '未知',
            remark: r.remark ?? undefined,
            createdAt: r.created_at,
            receivedAt: r.received_at ?? undefined,
        };
    }
    async distributionDetail(id) {
        const o = await this.db.one(`SELECT d.*, s1.name from_store_name2, s2.name to_store_name2,
              w1.name from_wh_name, w2.name to_wh_name
       FROM distribution_order d
       LEFT JOIN store s1 ON s1.id=d.store_id
       LEFT JOIN store s2 ON s2.id=d.to_store_id
       LEFT JOIN warehouse w1 ON w1.id=d.from_warehouse_id
       LEFT JOIN warehouse w2 ON w2.id=d.to_warehouse_id
       WHERE d.id=?`, [id]);
        if (!o)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单据不存在');
        const items = await this.db.query(`SELECT i.*, p.name product_name2, p.sku sku2, p.barcode barcode2
       FROM distribution_order_item i LEFT JOIN product p ON p.id=i.product_id
       WHERE i.distribution_id=? ORDER BY i.id`, [id]);
        return {
            ...this.distributionVO(o),
            items: items.map((i) => ({
                id: Number(i.id), productId: Number(i.product_id),
                productName: i.product_name2 ?? i.product_name ?? `#${i.product_id}`,
                sku: i.sku2 ?? i.sku ?? undefined,
                barcode: i.barcode2 ?? undefined,
                sendQty: Number(i.send_qty), receiveQty: Number(i.receive_qty ?? 0),
                diffQty: Number(i.diff_qty ?? 0), costPrice: Number(i.cost_price ?? 0),
                price: Number(i.price ?? i.cost_price ?? 0),
                amount: Number((Number(i.price ?? i.cost_price ?? 0)
                    * (Number(i.receive_qty) > 0 ? Number(i.receive_qty) : Number(i.send_qty))).toFixed(2)),
            })),
        };
    }
    async updateItemPrices(id, body) {
        const o = await this.db.one('SELECT id, status, remark, total_amount FROM distribution_order WHERE id=?', [id]);
        if (!o)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单据不存在');
        if (Number(o.status) !== 1)
            throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, '只有待发货的单据能改配送价，在途/已收货的单据请走差异结案');
        const list = Array.isArray(body?.items) ? body.items : [];
        if (!list.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '没有要修改的明细');
        const wanted = [];
        for (const it of list) {
            const itemId = Number(it?.itemId ?? it?.id) || 0;
            const price = Math.round((Number(it?.price) || 0) * 100) / 100;
            if (!itemId)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '明细行 id 不能为空');
            if (!(price >= 0))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '配送价不能为负数');
            if (price > 999999)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '配送价超出合理范围');
            wanted.push({ itemId, price });
        }
        const me = (0, context_1.currentUser)();
        const out = await this.db.transaction(async (tx) => {
            for (const w of wanted) {
                const row = await tx.one('SELECT id, send_qty, cost_price, price FROM distribution_order_item WHERE id=? AND distribution_id=?', [w.itemId, id]);
                if (!row)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `明细行 ${w.itemId} 不属于这张单据`);
                await tx.update('distribution_order_item', w.itemId, { price: w.price.toFixed(2) });
            }
            const rows = await tx.query('SELECT send_qty, price, cost_price FROM distribution_order_item WHERE distribution_id=?', [id]);
            const total = rows
                .reduce((s, r) => {
                const p = new decimal_js_1.default(r.price ?? 0);
                const unit = p.gt(0) ? p : new decimal_js_1.default(r.cost_price ?? 0);
                return s.add(new decimal_js_1.default(r.send_qty ?? 0).mul(unit));
            }, new decimal_js_1.default(0))
                .toDecimalPlaces(2);
            const stamp = new Date();
            const at = `${stamp.getFullYear()}-${String(stamp.getMonth() + 1).padStart(2, '0')}-${String(stamp.getDate()).padStart(2, '0')} ${String(stamp.getHours()).padStart(2, '0')}:${String(stamp.getMinutes()).padStart(2, '0')}`;
            const note = `配送价调整 ${wanted.length} 行，合计 ${total.toString()}（${me?.realName || me?.username || ''} ${at}）`;
            const remark = `${o.remark ? `${o.remark} | ` : ''}${note}`.slice(0, 255);
            await tx.update('distribution_order', id, { total_amount: total.toString(), remark });
            return { totalAmount: total.toNumber(), changed: wanted.length, remark };
        });
        return out;
    }
    async createDistribution(body) {
        const type = Number(body?.type) === 1 ? 1 : 2;
        const curStore = (0, context_1.currentStoreId)();
        const fromStoreId = Number(body?.fromStoreId) || curStore;
        const toStoreId = Number(body?.toStoreId);
        if (!toStoreId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择调入门店');
        if (!body?.items?.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '明细不能为空');
        const fromStore = await this.db.one('SELECT * FROM store WHERE id=? AND is_deleted=0', [fromStoreId]);
        const toStore = await this.db.one('SELECT * FROM store WHERE id=? AND is_deleted=0', [toStoreId]);
        if (!fromStore)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '调出门店不存在');
        if (!toStore)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '调入门店不存在');
        await (0, store_policy_1.assertStoreCanDeliver)(this.db, fromStoreId);
        const fromWh = Number(body?.fromWarehouseId) || (await this.mainWarehouseId(this.db, fromStoreId));
        const toWh = Number(body?.toWarehouseId) || (await this.mainWarehouseId(this.db, toStoreId));
        if (!fromWh)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '调出门店未配置仓库');
        if (!toWh)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '调入门店未配置仓库');
        if (fromWh === toWh)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '调出仓与调入仓不能相同');
        const lines = [];
        for (const it of body.items) {
            const productId = Number(it.productId);
            const qty = new decimal_js_1.default(it.qty ?? 0);
            if (qty.lte(0))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '数量必须大于 0');
            const p = await this.db.one('SELECT id,name,sku FROM product WHERE id=? AND is_deleted=0', [productId]);
            if (!p)
                throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, `商品 #${productId} 不存在`);
            const inv = await this.db.one('SELECT cost_price, available_quantity FROM inventory WHERE warehouse_id=? AND product_id=?', [fromWh, productId]);
            if (!inv) {
                throw new result_1.BizException(result_1.Code.STOCK_NOT_ENOUGH, `商品「${p.name}」在调出仓没有库存`);
            }
            if (new decimal_js_1.default(inv.available_quantity ?? 0).lt(qty)) {
                throw new result_1.BizException(result_1.Code.STOCK_NOT_ENOUGH, `商品「${p.name}」调出仓可用 ${Number(inv.available_quantity ?? 0)}，不足 ${qty.toString()}`);
            }
            lines.push({
                productId, productName: p.name, sku: p.sku ?? null, qty,
                cost: new decimal_js_1.default(inv.cost_price ?? 0),
            });
        }
        const totalQty = lines.reduce((s, l) => s.add(l.qty), new decimal_js_1.default(0));
        const totalAmount = lines.reduce((s, l) => s.add(l.qty.mul(l.cost)), new decimal_js_1.default(0));
        const prefix = type === 1 ? 'PS' : 'DB';
        const distributionNo = this.seq.orderNo(fromStoreId, prefix);
        const sameStore = fromStoreId === toStoreId;
        return await this.db.transaction(async (tx) => {
            const id = await tx.insert('distribution_order', {
                store_id: fromStoreId, to_store_id: toStoreId,
                from_warehouse_id: fromWh, to_warehouse_id: toWh,
                from_store_name: fromStore.name, to_store_name: toStore.name,
                distribution_no: distributionNo, type,
                related_request_no: body?.relatedRequestNo ?? null,
                total_qty: totalQty.toString(), total_amount: totalAmount.toDecimalPlaces(2).toString(),
                status: 1, operator_id: (0, context_1.currentUser)().userId,
                remark: body?.remark ?? null, created_at: new Date(),
            });
            for (const l of lines) {
                await tx.insert('distribution_order_item', {
                    distribution_id: id, product_id: l.productId, product_name: l.productName,
                    sku: l.sku, send_qty: l.qty.toString(), receive_qty: '0.000', diff_qty: '0.000',
                    cost_price: l.cost.toFixed(2),
                    price: l.cost.toFixed(2),
                });
            }
            if (sameStore) {
                await this.doOut(tx, id, fromStoreId, fromWh, toWh, lines, distributionNo);
                await this.doIn(tx, id, toStoreId, toWh, fromWh, lines, distributionNo);
                await tx.execute('UPDATE distribution_order_item SET receive_qty=send_qty, diff_qty=0 WHERE distribution_id=?', [id]);
                await tx.update('distribution_order', id, {
                    status: 5, received_at: new Date(),
                });
            }
            return { id, distributionNo, status: sameStore ? 5 : 1 };
        });
    }
    async ship(id) {
        return await this.db.transaction(async (tx) => {
            const o = await tx.one('SELECT * FROM distribution_order WHERE id=?', [id]);
            if (!o)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单据不存在');
            if (Number(o.status) !== 1)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '只有待发货的单据可以发货');
            const items = await tx.query('SELECT * FROM distribution_order_item WHERE distribution_id=?', [id]);
            if (!items.length)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单据没有明细');
            const lines = items.map((i) => ({
                productId: Number(i.product_id),
                productName: i.product_name ?? `#${i.product_id}`,
                sku: i.sku ?? null,
                qty: new decimal_js_1.default(i.send_qty),
                cost: new decimal_js_1.default(i.cost_price ?? 0),
            }));
            const changeNo = await this.doOut(tx, id, Number(o.store_id), Number(o.from_warehouse_id), Number(o.to_warehouse_id), lines, o.distribution_no);
            await tx.update('distribution_order', id, { status: 2, out_change_no: changeNo });
            return { id, status: 2, outChangeNo: changeNo };
        });
    }
    async receive(id, body) {
        return await this.db.transaction(async (tx) => {
            const o = await tx.one('SELECT * FROM distribution_order WHERE id=?', [id]);
            if (!o)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单据不存在');
            if (Number(o.status) !== 2)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '只有在途的单据可以收货');
            const items = await tx.query('SELECT * FROM distribution_order_item WHERE distribution_id=? ORDER BY id', [id]);
            const receiveMap = new Map();
            if (body?.items?.length) {
                for (const it of body.items) {
                    const itemId = Number(it.itemId ?? it.id);
                    const q = new decimal_js_1.default(it.receiveQty ?? it.qty ?? 0);
                    if (q.lt(0))
                        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '实收数量不能为负');
                    receiveMap.set(itemId, q);
                }
            }
            const inLines = [];
            let hasDiff = false;
            let settleAmount = new decimal_js_1.default(0);
            for (const i of items) {
                const sendQty = new decimal_js_1.default(i.send_qty);
                const recvQty = receiveMap.has(Number(i.id)) ? receiveMap.get(Number(i.id)) : sendQty;
                if (recvQty.gt(sendQty)) {
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${i.product_name ?? i.product_id}」实收不能大于发货 ${sendQty.toString()}`);
                }
                const diff = sendQty.sub(recvQty);
                if (diff.gt(0))
                    hasDiff = true;
                await tx.update('distribution_order_item', Number(i.id), {
                    receive_qty: recvQty.toString(), diff_qty: diff.toString(),
                });
                if (recvQty.gt(0)) {
                    inLines.push({
                        productId: Number(i.product_id),
                        productName: i.product_name ?? `#${i.product_id}`,
                        sku: i.sku ?? null,
                        qty: recvQty,
                        cost: new decimal_js_1.default(i.cost_price ?? 0),
                    });
                    const unitPrice = new decimal_js_1.default(i.price ?? 0);
                    settleAmount = settleAmount.add(recvQty.mul(unitPrice.gt(0) ? unitPrice : new decimal_js_1.default(i.cost_price ?? 0)));
                }
            }
            let changeNo = null;
            if (inLines.length) {
                changeNo = await this.doIn(tx, id, Number(o.to_store_id), Number(o.to_warehouse_id), Number(o.from_warehouse_id), inLines, o.distribution_no);
            }
            const status = hasDiff ? 4 : 5;
            await tx.update('distribution_order', id, {
                status, received_at: new Date(), in_change_no: changeNo,
            });
            if (Number(o.store_id) !== Number(o.to_store_id)) {
                const amount = settleAmount.toDecimalPlaces(2);
                if (amount.gt(0)) {
                    await this.applySettleLedger(tx, Number(o.to_store_id), 2, Number(o.store_id), 3, amount, o.distribution_no, `${DIST_TYPE_TEXT[Number(o.type)] ?? '调拨'} 内部往来`);
                }
            }
            if (o.related_request_no) {
                await tx.execute('UPDATE distribution_request SET status=3 WHERE request_no=? AND status IN (1,2)', [o.related_request_no]);
            }
            return { id, status, statusText: DIST_STATUS_TEXT[status], inChangeNo: changeNo, hasDiff };
        });
    }
    async resolveDifference(id, body) {
        const action = String(body?.action || '').trim();
        const note = String(body?.remark || '').trim().slice(0, 200);
        if (action !== 'loss' && action !== 'receive') {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择差异处理方式：确认损耗 / 补收货');
        }
        return await this.db.transaction(async (tx) => {
            const o = await tx.one('SELECT * FROM distribution_order WHERE id=? FOR UPDATE', [id]);
            if (!o)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单据不存在');
            if (Number(o.status) !== 4)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '只有「有差异」的单据可以结案');
            const items = await tx.query('SELECT * FROM distribution_order_item WHERE distribution_id=? AND diff_qty > 0 ORDER BY id', [id]);
            if (!items.length)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这张单据没有差异明细');
            if (action === 'receive') {
                const lines = items.map((i) => ({
                    productId: Number(i.product_id),
                    productName: i.product_name ?? `#${i.product_id}`,
                    sku: i.sku ?? null,
                    qty: new decimal_js_1.default(i.diff_qty),
                    cost: new decimal_js_1.default(i.cost_price ?? 0),
                }));
                await this.doIn(tx, id, Number(o.to_store_id), Number(o.to_warehouse_id), Number(o.from_warehouse_id), lines, o.distribution_no);
                for (const i of items) {
                    await tx.execute('UPDATE distribution_order_item SET receive_qty=send_qty, diff_qty=0 WHERE id=?', [Number(i.id)]);
                }
                if (Number(o.store_id) !== Number(o.to_store_id)) {
                    const amount = lines.reduce((s, l) => s.add(l.qty.mul(l.cost)), new decimal_js_1.default(0)).toDecimalPlaces(2);
                    if (amount.gt(0)) {
                        await this.applySettleLedger(tx, Number(o.to_store_id), 2, Number(o.store_id), 3, amount, o.distribution_no, `${DIST_TYPE_TEXT[Number(o.type)] ?? '调拨'} 差异补收`);
                    }
                }
            }
            await tx.update('distribution_order', id, {
                status: 5,
                resolve_type: action === 'loss' ? 1 : 2,
                resolve_remark: note || (action === 'loss' ? '差异确认损耗' : '差异补收'),
                resolved_at: new Date(),
                resolved_by: (0, context_1.currentUser)().realName || (0, context_1.currentUser)().username || '',
            });
            return { id, status: 5, action };
        });
    }
    async deleteDistribution(id) {
        const o = await this.db.one('SELECT * FROM distribution_order WHERE id=?', [id]);
        if (!o)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单据不存在');
        if (Number(o.status) !== 1) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '已发货的单据不能删除，请走收货或差异处理');
        }
        await this.db.transaction(async (tx) => {
            await tx.execute('DELETE FROM distribution_order_item WHERE distribution_id=?', [id]);
            await tx.execute('DELETE FROM distribution_order WHERE id=?', [id]);
        });
        return { id };
    }
    async listDifferences(f = {}, page = 1, size = 20) {
        const where = ['d.status IN (4,5)', 'i.diff_qty > 0'];
        const params = [];
        const keyword = f.keyword;
        if (f.distributionNo) {
            where.push('d.distribution_no LIKE ?');
            params.push(`%${f.distributionNo}%`);
        }
        if (Number(f.type) > 0) {
            where.push('d.type=?');
            params.push(Number(f.type));
        }
        if (Number(f.toStoreId) > 0) {
            where.push('d.to_store_id=?');
            params.push(Number(f.toStoreId));
        }
        if (f.dateFrom) {
            where.push('d.received_at>=?');
            params.push(`${f.dateFrom} 00:00:00`);
        }
        if (f.dateTo) {
            where.push('d.received_at<=?');
            params.push(`${f.dateTo} 23:59:59`);
        }
        if (f.productName) {
            where.push('p.name LIKE ?');
            params.push(`%${f.productName}%`);
        }
        if (keyword) {
            where.push('(d.distribution_no LIKE ? OR s1.name LIKE ? OR s2.name LIKE ?)');
            params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
        }
        const w = where.join(' AND ');
        const from = `FROM distribution_order_item i
      JOIN distribution_order d ON d.id=i.distribution_id
      LEFT JOIN store s1 ON s1.id=d.store_id
      LEFT JOIN store s2 ON s2.id=d.to_store_id
      LEFT JOIN product p ON p.id=i.product_id`;
        const total = (await this.db.one(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT i.*, d.id did, d.status dstatus, d.resolve_type, d.resolve_remark,
              d.distribution_no, d.type, d.store_id, d.to_store_id, d.received_at,
              s1.name from_name, s2.name to_name, p.name pname
       ${from} WHERE ${w} ORDER BY d.id DESC, i.id LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            records: rows.map((r) => ({
                id: Number(r.id), distributionNo: r.distribution_no,
                distributionId: Number(r.did),
                docStatus: Number(r.dstatus),
                docStatusText: DIST_STATUS_TEXT[Number(r.dstatus)] ?? '',
                resolveType: Number(r.resolve_type || 0),
                resolveRemark: r.resolve_remark || '',
                typeText: DIST_TYPE_TEXT[Number(r.type)] ?? '未知',
                fromStoreName: r.from_name ?? `门店${r.store_id}`,
                toStoreName: r.to_name ?? `门店${r.to_store_id}`,
                productName: r.pname ?? r.product_name ?? `#${r.product_id}`,
                sendQty: Number(r.send_qty), receiveQty: Number(r.receive_qty ?? 0),
                diffQty: Number(r.diff_qty ?? 0), costPrice: Number(r.cost_price ?? 0),
                amount: new decimal_js_1.default(r.diff_qty ?? 0).mul(r.cost_price ?? 0).toDecimalPlaces(2).toNumber(),
                receivedAt: r.received_at,
            })),
            total: Number(total), page, size,
        };
    }
    async listRequests(opts) {
        const page = opts.page && opts.page > 0 ? opts.page : 1;
        const size = opts.size && opts.size > 0 ? opts.size : 20;
        const where = ['1=1'];
        const params = [];
        const stRaw = opts.status;
        if (stRaw !== undefined && stRaw !== null && String(stRaw) !== '') {
            where.push('r.status=?');
            params.push(Number(stRaw));
        }
        if (opts.requestNo) {
            where.push('r.request_no LIKE ?');
            params.push(`%${opts.requestNo}%`);
        }
        if (opts.storeId) {
            (0, context_1.assertStoreAccess)(Number(opts.storeId));
            where.push('r.store_id=?');
            params.push(opts.storeId);
        }
        if (opts.dateFrom) {
            where.push('r.created_at>=?');
            params.push(`${opts.dateFrom} 00:00:00`);
        }
        if (opts.dateTo) {
            where.push('r.created_at<=?');
            params.push(`${opts.dateTo} 23:59:59`);
        }
        if (opts.keyword) {
            where.push('(r.request_no LIKE ? OR s.name LIKE ?)');
            params.push(`%${opts.keyword}%`, `%${opts.keyword}%`);
        }
        const w = where.join(' AND ');
        const from = `FROM distribution_request r LEFT JOIN store s ON s.id=r.store_id`;
        const total = (await this.db.one(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT r.*, s.name store_name,
              -- 1.33.2：审核时被总部库存截断的缺口合计，列表直接标出来，
              -- 不然门店只看到「申请 10 收到 6」，单据上找不到原因
              (SELECT COALESCE(SUM(i.short_qty),0) FROM distribution_request_item i
                WHERE i.request_id=r.id) shortQty,
              (SELECT MAX(NULLIF(i.audit_note,'')) FROM distribution_request_item i
                WHERE i.request_id=r.id) auditNote
         ${from} WHERE ${w} ORDER BY r.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            records: rows.map((r) => ({
                id: Number(r.id), requestNo: r.request_no,
                storeId: Number(r.store_id), storeName: r.store_name ?? `门店${r.store_id}`,
                fromStoreId: r.from_store_id ? Number(r.from_store_id) : null,
                distributionNo: r.distribution_no ?? undefined,
                totalQty: Number(r.total_qty ?? 0),
                shortQty: Number(r.shortQty ?? 0), auditNote: r.auditNote || '',
                status: Number(r.status),
                statusText: REQ_STATUS_TEXT[Number(r.status)] ?? '未知',
                source: Number(r.source ?? 1),
                sourceText: REQ_SOURCE_TEXT[Number(r.source ?? 1)] || '手工',
                expectDate: (0, datetime_1.ymd)(r.expect_date) || undefined,
                remark: r.remark ?? undefined,
                createdAt: r.created_at, auditedAt: r.audited_at ?? undefined,
            })),
            total: Number(total), page, size,
        };
    }
    async requestDetail(id) {
        const r = await this.db.one('SELECT r.*, s.name store_name FROM distribution_request r LEFT JOIN store s ON s.id=r.store_id WHERE r.id=?', [id]);
        if (!r)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '要货单不存在');
        const items = await this.db.query(`SELECT i.*, p.name pname, p.sku psku, p.sale_price
       FROM distribution_request_item i LEFT JOIN product p ON p.id=i.product_id
       WHERE i.request_id=? ORDER BY i.id`, [id]);
        return {
            id: Number(r.id), requestNo: r.request_no,
            storeId: Number(r.store_id), storeName: r.store_name ?? `门店${r.store_id}`,
            fromStoreId: r.from_store_id ? Number(r.from_store_id) : null,
            distributionNo: r.distribution_no ?? undefined,
            totalQty: Number(r.total_qty ?? 0),
            status: Number(r.status), statusText: REQ_STATUS_TEXT[Number(r.status)] ?? '未知',
            source: Number(r.source ?? 1),
            sourceText: REQ_SOURCE_TEXT[Number(r.source ?? 1)] || '手工',
            expectDate: (0, datetime_1.ymd)(r.expect_date) || undefined,
            remark: r.remark ?? undefined, createdAt: r.created_at,
            items: items.map((i) => ({
                id: Number(i.id), productId: Number(i.product_id),
                productName: i.pname ?? i.product_name ?? `#${i.product_id}`,
                sku: i.psku ?? i.sku ?? undefined,
                qty: Number(i.qty), approvedQty: Number(i.approved_qty ?? 0),
                shortQty: Number(i.short_qty ?? 0), auditNote: i.audit_note || '',
                salePrice: Number(i.sale_price ?? 0),
                suggestQty: i.suggest_qty === null || i.suggest_qty === undefined ? null : Number(i.suggest_qty),
                saleQty: i.sale_qty === null || i.sale_qty === undefined ? null : Number(i.sale_qty),
                stockQty: i.stock_qty === null || i.stock_qty === undefined ? null : Number(i.stock_qty),
                calcNote: i.calc_note || '',
                manualAdjusted: Number(i.manual_adjusted) === 1,
            })),
        };
    }
    async createRequest(body) {
        const storeId = Number(body?.storeId) || (0, context_1.currentStoreId)();
        if (storeId > 0)
            (0, context_1.assertStoreAccess)(storeId);
        const store = await this.db.one('SELECT * FROM store WHERE id=? AND is_deleted=0', [storeId]);
        if (!store)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '要货门店不存在');
        const draft = body?.draft === true || Number(body?.status) === 0;
        if (!draft)
            await (0, store_policy_1.assertStoreRequest)(this.db, storeId);
        if (!body?.items?.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '要货明细不能为空');
        const hqId = await this.headquartersStoreId(this.db);
        const lines = [];
        for (const it of body.items) {
            const productId = Number(it.productId);
            const qty = new decimal_js_1.default(it.qty ?? 0);
            if (qty.lte(0))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '要货数量必须大于 0');
            const p = await this.db.one('SELECT id,name,sku FROM product WHERE id=? AND is_deleted=0', [productId]);
            if (!p)
                throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, `商品 #${productId} 不存在`);
            const num = (v) => (v === undefined || v === null || v === '' ? null : new decimal_js_1.default(v).toString());
            const sug = num(it.suggestQty);
            const sameAsSuggest = sug !== null && new decimal_js_1.default(sug).eq(qty);
            lines.push({
                productId, productName: p.name, sku: p.sku ?? null, qty,
                suggestQty: sug, saleQty: num(it.saleQty), stockQty: num(it.stockQty),
                calcNote: String(it.calcNote ?? '').slice(0, 255),
                manualAdjusted: it.manualAdjusted === true || it.manualAdjusted === 1 || (sug !== null && !sameAsSuggest) ? 1 : 0,
            });
        }
        const totalQty = lines.reduce((s, l) => s.add(l.qty), new decimal_js_1.default(0));
        const requestNo = this.seq.orderNo(storeId, 'YH');
        const sourceRaw = body?.source;
        const source = typeof sourceRaw === 'number'
            ? Math.max(1, Math.min(4, Math.round(sourceRaw)))
            : (REQ_SOURCE_MAP[String(sourceRaw || 'manual')] || 1);
        return await this.db.transaction(async (tx) => {
            const id = await tx.insert('distribution_request', {
                store_id: storeId, request_no: requestNo, from_store_id: hqId,
                total_qty: totalQty.toString(), status: draft ? 0 : 1,
                source,
                expect_date: body?.expectDate || null,
                operator_id: (0, context_1.currentUser)().userId, remark: body?.remark ?? null,
                created_at: new Date(),
            });
            for (const l of lines) {
                await tx.insert('distribution_request_item', {
                    request_id: id, product_id: l.productId, product_name: l.productName,
                    sku: l.sku, qty: l.qty.toString(), approved_qty: '0.000',
                    suggest_qty: l.suggestQty, sale_qty: l.saleQty, stock_qty: l.stockQty,
                    calc_note: l.calcNote, manual_adjusted: l.manualAdjusted,
                });
            }
            return { id, requestNo, status: draft ? 0 : 1 };
        });
    }
    async submitRequest(id) {
        const r = await this.db.one('SELECT * FROM distribution_request WHERE id=?', [id]);
        if (!r)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '要货单不存在');
        if (Number(r.status) !== 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '只有草稿才能提交');
        const items = await this.db.query('SELECT id FROM distribution_request_item WHERE request_id=? AND qty>0', [id]);
        if (!items.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '草稿里还没有商品，不能提交');
        await (0, store_policy_1.assertStoreRequest)(this.db, Number(r.store_id));
        await this.db.update('distribution_request', id, { status: 1 });
        return { id, status: 1, requestNo: r.request_no };
    }
    async auditRequest(id, body) {
        const r = await this.db.one('SELECT * FROM distribution_request WHERE id=?', [id]);
        if (!r)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '要货单不存在');
        if (Number(r.status) === 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这张还是草稿，门店没提交，不能审核');
        if (Number(r.status) !== 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该要货单已处理，不能重复审核');
        const items = await this.db.query('SELECT * FROM distribution_request_item WHERE request_id=? ORDER BY id', [id]);
        const approveMap = new Map();
        if (body?.items?.length) {
            for (const it of body.items) {
                approveMap.set(Number(it.itemId ?? it.id), new decimal_js_1.default(it.approvedQty ?? it.qty ?? 0));
            }
        }
        const approved = [];
        const zeroItems = [];
        for (const i of items) {
            const qty = approveMap.has(Number(i.id)) ? approveMap.get(Number(i.id)) : new decimal_js_1.default(i.qty);
            if (qty.lt(0))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '审核数量不能为负');
            if (qty.gt(0)) {
                approved.push({
                    itemId: Number(i.id),
                    productId: Number(i.product_id), productName: i.product_name ?? `#${i.product_id}`,
                    sku: i.sku ?? null, qty,
                });
            }
            else {
                zeroItems.push({ itemId: Number(i.id), qty });
            }
        }
        if (!approved.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '审核数量全为 0，无法生成配送单');
        const hqId = Number(r.from_store_id) || (await this.headquartersStoreId(this.db)) || 3;
        const fromWh = await this.mainWarehouseId(this.db, hqId);
        const toWh = await this.mainWarehouseId(this.db, Number(r.store_id));
        if (!fromWh || !toWh)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '总部或门店未配置仓库，无法配送');
        const pids = Array.from(new Set(approved.map((l) => l.productId)));
        const invRows = pids.length
            ? await this.db.query('SELECT product_id, available_quantity, cost_price FROM inventory WHERE warehouse_id=? AND product_id IN (?)', [fromWh, pids])
            : [];
        const invMap = new Map(invRows.map((x) => [Number(x.product_id), x]));
        const finalLines = [];
        const shortage = [];
        for (const l of approved) {
            const inv = invMap.get(l.productId);
            const avail = new decimal_js_1.default(inv?.available_quantity ?? 0);
            if (avail.lte(0)) {
                shortage.push(l.productName);
                continue;
            }
            const qty = decimal_js_1.default.min(l.qty, avail);
            if (qty.lt(l.qty))
                shortage.push(`${l.productName}(申请${l.qty.toString()}/可供${avail.toString()})`);
            finalLines.push({ ...l, qty, cost: new decimal_js_1.default(inv?.cost_price ?? 0), approveQty: l.qty });
        }
        if (!finalLines.length)
            throw new result_1.BizException(result_1.Code.STOCK_NOT_ENOUGH, '总部中心仓无可供商品，无法配送');
        const totalQty = finalLines.reduce((s, l) => s.add(l.qty), new decimal_js_1.default(0));
        const totalAmount = finalLines.reduce((s, l) => s.add(l.qty.mul(l.cost)), new decimal_js_1.default(0)).toDecimalPlaces(2);
        const distributionNo = this.seq.orderNo(hqId, 'PS');
        const store = await this.db.one('SELECT name FROM store WHERE id=?', [Number(r.store_id)]);
        const hqStore = await this.db.one('SELECT name FROM store WHERE id=?', [hqId]);
        return await this.db.transaction(async (tx) => {
            const claim = await tx.execute(`UPDATE distribution_request SET status=2, distribution_no=?, audited_at=NOW()
          WHERE id=? AND status=1`, [distributionNo, id]);
            if (!Number(claim?.affectedRows || 0)) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该要货单已被处理（可能刚被其他账号审核过），请刷新后再看');
            }
            for (const it of approved) {
                await tx.update('distribution_request_item', it.itemId, { approved_qty: it.qty.toString() });
            }
            for (const it of zeroItems) {
                await tx.update('distribution_request_item', it.itemId, {
                    approved_qty: '0', audit_note: '总部不供货（审核数量 0）',
                });
            }
            const distId = await tx.insert('distribution_order', {
                store_id: hqId, to_store_id: Number(r.store_id),
                from_warehouse_id: fromWh, to_warehouse_id: toWh,
                from_store_name: hqStore?.name ?? '总部', to_store_name: store?.name ?? `门店${r.store_id}`,
                distribution_no: distributionNo, type: 1,
                related_request_no: r.request_no,
                total_qty: totalQty.toString(), total_amount: totalAmount.toString(),
                status: 1, operator_id: (0, context_1.currentUser)().userId,
                remark: `由要货单 ${r.request_no} 审核生成`, created_at: new Date(),
            });
            for (const l of finalLines) {
                await tx.insert('distribution_order_item', {
                    distribution_id: distId, product_id: l.productId, product_name: l.productName,
                    sku: l.sku, send_qty: l.qty.toString(), receive_qty: '0.000', diff_qty: '0.000',
                    cost_price: l.cost.toFixed(2),
                    price: l.cost.toFixed(2),
                });
                if (l.qty.lt(l.approveQty)) {
                    const shortQty = l.approveQty.sub(l.qty);
                    await tx.execute(`UPDATE distribution_request_item
                SET approved_qty=?, short_qty=?, audit_note=?
              WHERE id=?`, [
                        l.qty.toString(), shortQty.toString(),
                        `总部库存不足：审核 ${l.approveQty.toString()}，实发 ${l.qty.toString()}，缺口 ${shortQty.toString()}`,
                        l.itemId,
                    ]);
                }
            }
            return { id: distId, distributionNo, requestNo: r.request_no, shortage };
        });
    }
    async cancelRequest(id) {
        const r = await this.db.one('SELECT * FROM distribution_request WHERE id=?', [id]);
        if (!r)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '要货单不存在');
        if (Number(r.status) === 3)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '已完成的要货单不能取消');
        if (Number(r.status) === 2)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '已生成配送单，请处理配送单');
        await this.db.update('distribution_request', id, { status: 4 });
        return { id, status: 4 };
    }
    async doOut(tx, distId, storeId, fromWh, toWh, lines, relatedNo) {
        const changeNo = this.seq.orderNo(storeId, 'DC');
        let totalQty = new decimal_js_1.default(0);
        let totalAmount = new decimal_js_1.default(0);
        const method = await this.batch.method(tx);
        const batchOf = new Map();
        for (const l of lines) {
            const inv = await tx.one('SELECT * FROM inventory WHERE warehouse_id=? AND product_id=?', [fromWh, l.productId]);
            if (!inv)
                throw new result_1.BizException(result_1.Code.STOCK_NOT_ENOUGH, `商品「${l.productName}」在调出仓没有库存`);
            const avail = new decimal_js_1.default(inv.available_quantity ?? 0);
            if (avail.lt(l.qty)) {
                throw new result_1.BizException(result_1.Code.STOCK_NOT_ENOUGH, `商品「${l.productName}」调出仓可用 ${avail.toString()}，不足 ${l.qty.toString()}`);
            }
            await tx.execute('UPDATE inventory SET quantity=quantity-?, available_quantity=available_quantity-? WHERE id=?', [l.qty.toString(), l.qty.toString(), inv.id]);
            if (await this.batch.managed(tx, l.productId, method)) {
                const batchStoreId = Number(inv.store_id) || storeId;
                await this.batch.ensureOpening(tx, {
                    storeId: batchStoreId, warehouseId: fromWh, productId: l.productId,
                    qty: new decimal_js_1.default(inv.quantity ?? 0), price: new decimal_js_1.default(inv.cost_price ?? 0),
                });
                const { hits } = await this.batch.deductFifo(tx, {
                    storeId: batchStoreId, warehouseId: fromWh, productId: l.productId, qty: l.qty,
                });
                if (hits.length)
                    batchOf.set(l.productId, hits[0].batchNo);
            }
            totalQty = totalQty.add(l.qty);
            totalAmount = totalAmount.add(l.qty.mul(l.cost));
        }
        const changeId = await tx.insert('stock_change_order', {
            store_id: storeId, change_no: changeNo, type: 8,
            warehouse_id: fromWh, to_warehouse_id: toWh, related_no: relatedNo,
            total_qty: totalQty.toString(), total_amount: totalAmount.toDecimalPlaces(2).toString(),
            status: 2, operator_id: (0, context_1.currentUser)().userId,
            remark: `调拨出库 ${relatedNo}`, created_at: new Date(),
        });
        for (const l of lines) {
            await tx.insert('stock_change_item', {
                change_id: changeId, store_id: storeId, product_id: l.productId,
                qty: l.qty.toString(), cost_price: l.cost.toFixed(2),
                amount: l.qty.mul(l.cost).toDecimalPlaces(2).toString(),
                batch_no: batchOf.get(l.productId) ?? null,
            });
        }
        return changeNo;
    }
    async doIn(tx, distId, storeId, toWh, fromWh, lines, relatedNo) {
        const changeNo = this.seq.orderNo(storeId, 'DR');
        let totalQty = new decimal_js_1.default(0);
        let totalAmount = new decimal_js_1.default(0);
        const method = await this.batch.method(tx);
        const batchOf = new Map();
        for (const [idx, l] of lines.entries()) {
            const inv = await tx.one('SELECT * FROM inventory WHERE warehouse_id=? AND product_id=?', [toWh, l.productId]);
            if (inv) {
                const oldQty = new decimal_js_1.default(inv.quantity ?? 0);
                const newQty = oldQty.add(l.qty);
                const oldCost = new decimal_js_1.default(inv.cost_price ?? 0);
                const cost = newQty.gt(0)
                    ? oldQty.mul(oldCost).add(l.qty.mul(l.cost)).div(newQty).toDecimalPlaces(2)
                    : oldCost;
                await tx.update('inventory', Number(inv.id), {
                    store_id: storeId,
                    quantity: newQty.toString(),
                    available_quantity: new decimal_js_1.default(inv.available_quantity ?? 0).add(l.qty).toString(),
                    cost_price: cost.toString(),
                });
            }
            else {
                await tx.insert('inventory', {
                    store_id: storeId, warehouse_id: toWh, product_id: l.productId,
                    quantity: l.qty.toString(), locked_quantity: '0.000', available_quantity: l.qty.toString(),
                    cost_price: l.cost.toFixed(2), safety_stock: '0.000',
                });
            }
            if (await this.batch.managed(tx, l.productId, method)) {
                const no = this.batch.batchNoOf(relatedNo, idx + 1, 'DB');
                await this.batch.addIn(tx, {
                    storeId, warehouseId: toWh, productId: l.productId, batchNo: no,
                    qty: l.qty, price: l.cost, sourceType: 5, sourceNo: relatedNo,
                });
                batchOf.set(l.productId, no);
            }
            totalQty = totalQty.add(l.qty);
            totalAmount = totalAmount.add(l.qty.mul(l.cost));
        }
        const changeId = await tx.insert('stock_change_order', {
            store_id: storeId, change_no: changeNo, type: 9,
            warehouse_id: toWh, to_warehouse_id: fromWh, related_no: relatedNo,
            total_qty: totalQty.toString(), total_amount: totalAmount.toDecimalPlaces(2).toString(),
            status: 2, operator_id: (0, context_1.currentUser)().userId,
            remark: `调拨入库 ${relatedNo}`, created_at: new Date(),
        });
        for (const l of lines) {
            await tx.insert('stock_change_item', {
                change_id: changeId, store_id: storeId, product_id: l.productId,
                qty: l.qty.toString(), cost_price: l.cost.toFixed(2),
                amount: l.qty.mul(l.cost).toDecimalPlaces(2).toString(),
                batch_no: batchOf.get(l.productId) ?? null,
            });
        }
        return changeNo;
    }
    async applySettleLedger(tx, storeId, partyType, partyId, changeType, amount, relatedNo, remark) {
        await (0, settle_ledger_1.addSettleLedger)(tx, {
            storeId, partyType, partyId, changeType, amount, relatedNo, remark,
        });
    }
};
exports.DistributionService = DistributionService;
exports.DistributionService = DistributionService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        sequence_1.SequenceService,
        batch_service_1.BatchService])
], DistributionService);
//# sourceMappingURL=distribution.service.js.map