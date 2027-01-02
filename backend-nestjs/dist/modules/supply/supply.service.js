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
exports.SupplyService = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const cache_1 = require("../../infra/cache");
const sequence_1 = require("../../infra/sequence");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const store_policy_1 = require("../../common/store-policy");
const package_util_1 = require("../../infra/package.util");
const batch_service_1 = require("./batch.service");
const code_1 = require("../../infra/code");
const settle_ledger_1 = require("../../common/settle-ledger");
const datetime_1 = require("../../common/datetime");
const PURCHASE_STATUS_TEXT = ['未知', '待入库', '部分入库', '已入库', '已取消'];
const STOCK_CHANGE_TEXT = [
    '未知', '采购入库', '采购退货', '销售出库', '销售退单', '其他入库',
    '其他出库', '报损', '转仓出', '转仓入', '成本调价', '盘盈盘亏',
];
let SupplyService = class SupplyService {
    db;
    cache;
    seq;
    codes;
    batch;
    constructor(db, cache, seq, codes, batch) {
        this.db = db;
        this.cache = cache;
        this.seq = seq;
        this.codes = codes;
        this.batch = batch;
    }
    summaryTimer;
    onModuleInit() {
        const t0 = setTimeout(() => void this.closeYesterdayQuietly(), 3 * 60_000);
        t0.unref?.();
        this.summaryTimer = setInterval(() => void this.closeYesterdayQuietly(), 30 * 60_000);
        this.summaryTimer.unref?.();
    }
    async closeYesterdayQuietly() {
        try {
            await this.ensureSummaryForDates(0, [(0, datetime_1.addDaysYmd)((0, datetime_1.todayYmd)(), -1)]);
        }
        catch {
        }
    }
    async listPurchaseOrders(status, keyword, page = 1, size = 20, audited, pending) {
        const storeId = (0, context_1.currentStoreId)();
        const allStores = !!(0, context_1.currentUser)().isHeadquarters && !storeId;
        const where = [allStores ? '1=1' : 'po.store_id=?'];
        const params = allStores ? [] : [storeId];
        if (status != null) {
            where.push('po.status=?');
            params.push(status);
        }
        if (pending) {
            where.push('po.audited=0 AND po.status IN (1,2)');
        }
        if (audited != null) {
            where.push('po.audited=?');
            params.push(Number(audited));
        }
        if (keyword) {
            where.push('(po.order_no LIKE ? OR s.name LIKE ?)');
            params.push(`%${keyword}%`, `%${keyword}%`);
        }
        const w = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM purchase_order po LEFT JOIN supplier s ON s.id=po.supplier_id WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT po.*, s.name supplier_name FROM purchase_order po
       LEFT JOIN supplier s ON s.id=po.supplier_id
       WHERE ${w} ORDER BY po.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            records: rows.map((r) => this.purchaseOrderVO(r)),
            total, page, size,
        };
    }
    async buildPurchaseLines(items, db) {
        const lines = [];
        let totalQty = new decimal_js_1.default(0);
        let totalAmount = new decimal_js_1.default(0);
        for (const it of items) {
            const productId = Number(it.productId);
            const product = await db.one('SELECT id, sale_price, member_price, attr_fresh, cost_price, is_weigh, price_type FROM product WHERE id=? AND is_deleted=0', [productId]);
            if (!product)
                throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, `商品 ${productId} 不存在`);
            const inputQty = new decimal_js_1.default(it.qty ?? 0);
            if (inputQty.lte(0))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '采购数量必须大于 0');
            const priceInput = new decimal_js_1.default(it.price ?? 0);
            if (priceInput.lt(0))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '进价不能为负数');
            {
                const me = (0, context_1.currentUser)();
                const baseCost = Number(product.cost_price ?? 0);
                const isFresh = Number(product.attr_fresh ?? 0) === 1;
                if (!me.isSuper && baseCost > 0 && priceInput.gt(0)) {
                    const limit = Math.max(0, Number(isFresh ? me.freshPriceUpLimit : me.purchasePriceUpLimit) || 0);
                    const top = baseCost * (1 + limit / 100);
                    if (priceInput.toNumber() > top + 0.0001) {
                        throw new result_1.BizException(result_1.Code.PARAM_ERROR, `商品 ${productId} 进价 ${priceInput.toFixed(2)} 元超过允许上限 ${top.toFixed(2)} 元（当前成本 ${baseCost.toFixed(2)} 元，${isFresh ? '生鲜' : '标品'}进价调高上限 ${limit}%）`);
                    }
                }
            }
            let packageId = null;
            let packageName = null;
            let packageFactor = 1;
            let qtyPkg = null;
            if (it.packageId) {
                const pk = await db.one('SELECT id,name,factor FROM product_package WHERE id=? AND product_id=? AND status=1', [Number(it.packageId), productId]);
                if (!pk)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '所选包装不存在或不属于该商品');
                packageId = Number(pk.id);
                packageName = pk.name;
                packageFactor = Number(pk.factor) || 1;
                qtyPkg = inputQty;
            }
            const qty = new decimal_js_1.default((0, package_util_1.toBaseQty)(inputQty.toNumber(), packageFactor));
            if (qty.lte(0))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '折算后的数量必须大于 0');
            const price = packageFactor > 1 ? priceInput.div(packageFactor).toDecimalPlaces(4) : priceInput;
            const amount = inputQty.mul(priceInput).toDecimalPlaces(2);
            lines.push({
                productId, qty, price, amount, packageId, packageName, packageFactor, qtyPkg,
                salePrice: Number(product.sale_price ?? 0), memberPrice: Number(product.member_price ?? 0),
                attrFresh: Number(product.attr_fresh ?? 0) === 1,
                isWeigh: Number(product.is_weigh ?? 0) === 1,
                priceType: Number(product.price_type ?? 1),
            });
            totalQty = totalQty.add(qty);
            totalAmount = totalAmount.add(amount);
        }
        return { lines, totalQty, totalAmount };
    }
    applyLineTare(lines, items) {
        const info = [];
        for (let i = 0; i < lines.length; i++) {
            const l = lines[i];
            const src = items?.[i] ?? {};
            const tare = new decimal_js_1.default(src?.tareWeight ?? 0);
            if (tare.lt(0))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '皮重不能为负数');
            const gross = l.qty;
            const isWeighted = l.attrFresh === true || l.isWeigh === true || [2, 3].includes(Number(l.priceType));
            if (!isWeighted || tare.lte(0)) {
                info.push({ gross, tare: new decimal_js_1.default(0), net: gross });
                continue;
            }
            if (tare.gte(gross)) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `第 ${i + 1} 行皮重不能大于等于数量，请核对`);
            }
            const net = gross.minus(tare).toDecimalPlaces(3);
            l.qty = net;
            l.amount = net.mul(l.price).toDecimalPlaces(2);
            info.push({ gross, tare, net });
        }
        return info;
    }
    sumLines(lines) {
        let qty = new decimal_js_1.default(0);
        let amount = new decimal_js_1.default(0);
        for (const l of lines) {
            qty = qty.add(l.qty);
            amount = amount.add(l.amount);
        }
        return { qty, amount };
    }
    async createPurchaseOrder(body) {
        const storeId = (0, context_1.currentStoreId)();
        const supplierId = Number(body?.supplierId);
        const supplier = await this.db.one('SELECT id FROM supplier WHERE id=? AND status=1 AND (store_id=? OR store_id=0)', [supplierId, storeId]);
        if (!supplier)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '供应商不存在');
        if (!body?.items?.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '采购明细不能为空');
        const { lines, totalQty, totalAmount } = await this.buildPurchaseLines(body.items, this.db);
        const d = new Date();
        const orderDate = body.orderDate || `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const orderNo = this.seq.orderNo(storeId, 'CG');
        const id = await this.db.transaction(async (tx) => {
            const orderId = await tx.insert('purchase_order', {
                store_id: storeId, order_no: orderNo, supplier_id: supplierId, order_date: orderDate,
                total_qty: totalQty.toString(), total_amount: totalAmount.toString(), received_amount: '0.00',
                status: 1, operator_id: (0, context_1.currentUser)().userId, remark: body.remark ?? null, created_at: new Date(),
            });
            for (const l of lines) {
                await tx.insert('purchase_order_item', {
                    order_id: orderId, store_id: storeId, product_id: l.productId,
                    qty: l.qty.toString(), received_qty: '0.000',
                    price: l.price.toString(), amount: l.amount.toString(),
                    package_id: l.packageId, package_name: l.packageName,
                    package_factor: l.packageFactor, qty_pkg: l.qtyPkg ? l.qtyPkg.toString() : null,
                });
            }
            return orderId;
        });
        return this.purchaseOrderDetail(id);
    }
    async updatePurchaseOrder(id, body) {
        const storeId = (0, context_1.currentStoreId)();
        const order = await this.db.one('SELECT * FROM purchase_order WHERE id=? AND store_id=?', [id, storeId]);
        if (!order)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '采购单不存在');
        if (Number(order.audited) === 1)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '已审核的采购单不能修改');
        if (Number(order.status) !== 1)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '已入库的采购单不能修改');
        const supplierId = Number(body?.supplierId);
        const supplier = await this.db.one('SELECT id FROM supplier WHERE id=? AND status=1 AND (store_id=? OR store_id=0)', [supplierId, storeId]);
        if (!supplier)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '供应商不存在');
        if (!body?.items?.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '采购明细不能为空');
        const { lines, totalQty, totalAmount } = await this.buildPurchaseLines(body.items, this.db);
        await this.db.transaction(async (tx) => {
            await tx.update('purchase_order', id, {
                supplier_id: supplierId, order_date: body.orderDate || order.order_date,
                total_qty: totalQty.toString(), total_amount: totalAmount.toString(), remark: body.remark ?? null,
            });
            await tx.execute('DELETE FROM purchase_order_item WHERE order_id=?', [id]);
            for (const l of lines) {
                await tx.insert('purchase_order_item', {
                    order_id: id, store_id: storeId, product_id: l.productId,
                    qty: l.qty.toString(), received_qty: '0.000',
                    price: l.price.toString(), amount: l.amount.toString(),
                    package_id: l.packageId, package_name: l.packageName,
                    package_factor: l.packageFactor, qty_pkg: l.qtyPkg ? l.qtyPkg.toString() : null,
                });
            }
        });
        return this.purchaseOrderDetail(id);
    }
    async deletePurchaseOrder(id) {
        const storeId = (0, context_1.currentStoreId)();
        const order = await this.db.one('SELECT * FROM purchase_order WHERE id=? AND store_id=?', [id, storeId]);
        if (!order)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '采购单不存在');
        if (Number(order.audited) === 1)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '已审核的采购单不能删除');
        if (Number(order.status) !== 1)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '已入库或已取消的采购单不能删除');
        await this.db.transaction(async (tx) => {
            await tx.execute('DELETE FROM purchase_order_item WHERE order_id=?', [id]);
            await tx.execute('DELETE FROM purchase_order WHERE id=?', [id]);
        });
        return { id };
    }
    async auditPurchaseOrder(id, audited) {
        const storeId = (0, context_1.currentStoreId)();
        const order = await this.db.one('SELECT * FROM purchase_order WHERE id=? AND store_id=?', [id, storeId]);
        if (!order)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '采购单不存在');
        if (Number(order.status) === 4)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '已取消的采购单不能审核');
        await this.db.update('purchase_order', id, { audited: audited ? 1 : 0 });
        return { id, audited: !!audited };
    }
    async receivePurchaseOrder(id, body) {
        const storeId = (0, context_1.currentStoreId)();
        const lockKey = `pos:purchase:lock:${id}`;
        if (!this.cache.tryLock(lockKey, 15000)) {
            throw new result_1.BizException(result_1.Code.IDEMPOTENT_CONFLICT, '采购单正在入库处理中');
        }
        try {
            return await this.db.transaction(async (tx) => {
                const order = await tx.one('SELECT * FROM purchase_order WHERE id=? AND store_id=?', [id, storeId]);
                if (!order)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '采购单不存在');
                if (order.status === 4)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '采购单已取消');
                if (order.status === 3)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '采购单已全部入库，请勿重复操作');
                const orderItems = await tx.query('SELECT * FROM purchase_order_item WHERE order_id=? ORDER BY id', [id]);
                const requested = [];
                if (body?.items?.length) {
                    for (const it of body.items) {
                        const orderItemId = Number(it.orderItemId);
                        let qty = new decimal_js_1.default(it.qty ?? 0);
                        let qtyPkg = null;
                        let packageName = null;
                        if (it.packageId) {
                            const oi = orderItems.find((x) => x.id === orderItemId);
                            if (!oi)
                                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '入库明细不属于该采购单');
                            const pk = await tx.one('SELECT id,name,factor FROM product_package WHERE id=? AND product_id=? AND status=1', [Number(it.packageId), oi.product_id]);
                            if (!pk)
                                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '所选包装不存在或不属于该商品');
                            qtyPkg = new decimal_js_1.default(it.packageQty ?? it.qty ?? 0);
                            packageName = pk.name;
                            qty = new decimal_js_1.default((0, package_util_1.toBaseQty)(qtyPkg.toNumber(), Number(pk.factor)));
                        }
                        requested.push({ orderItemId, qty, packageName, qtyPkg });
                    }
                }
                else {
                    for (const i of orderItems) {
                        const remain = new decimal_js_1.default(i.qty).sub(i.received_qty ?? 0);
                        if (remain.gt(0))
                            requested.push({ orderItemId: i.id, qty: remain });
                    }
                }
                if (!requested.length)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '没有可入库的商品');
                const warehouseId = Number(body?.warehouseId) || (await this.defaultWarehouseId(tx, storeId));
                const wh = await tx.one('SELECT id, store_id FROM warehouse WHERE id=? AND is_deleted=0', [warehouseId]);
                if (!wh)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '入库仓库不存在');
                if (Number(wh.store_id) !== 0 && Number(wh.store_id) !== storeId) {
                    throw new result_1.BizException(result_1.Code.FORBIDDEN, '入库仓库不属于当前门店');
                }
                await this.assertWarehouseUnlocked(tx, storeId, warehouseId);
                let totalQty = new decimal_js_1.default(0);
                let totalAmount = new decimal_js_1.default(0);
                const flowItems = [];
                for (const req of requested) {
                    const oi = orderItems.find((i) => i.id === req.orderItemId);
                    if (!oi)
                        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '入库明细不属于该采购单');
                    if (req.qty.lte(0))
                        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '入库数量必须大于 0');
                    const remain = new decimal_js_1.default(oi.qty).sub(oi.received_qty ?? 0);
                    if (req.qty.gt(remain))
                        throw new result_1.BizException(result_1.Code.PARAM_ERROR, `入库数量不能超过剩余 ${remain.toString()}件`);
                    const price = new decimal_js_1.default(oi.price);
                    const amount = req.qty.mul(price).toDecimalPlaces(2);
                    await tx.update('purchase_order_item', oi.id, {
                        received_qty: remain.sub(req.qty).lte(0)
                            ? oi.qty.toString()
                            : new decimal_js_1.default(oi.received_qty ?? 0).add(req.qty).toString(),
                    });
                    await this.applyStockChange(tx, storeId, warehouseId, oi.product_id, req.qty, price);
                    totalQty = totalQty.add(req.qty);
                    totalAmount = totalAmount.add(amount);
                    flowItems.push({
                        product_id: oi.product_id, qty: req.qty.toString(),
                        cost_price: price.toString(), amount: amount.toString(), batch_no: null,
                        package_name: req.packageName ?? null,
                        qty_pkg: req.qtyPkg ? req.qtyPkg.toString() : null,
                    });
                }
                const changeId = await tx.insert('stock_change_order', {
                    store_id: storeId, change_no: this.seq.orderNo(storeId, 'RK'), type: 1,
                    warehouse_id: warehouseId, related_no: order.order_no,
                    total_qty: totalQty.toString(), total_amount: totalAmount.toString(),
                    status: 2, operator_id: (0, context_1.currentUser)().userId, remark: body?.remark ?? '采购入库',
                    created_at: new Date(),
                });
                for (const item of flowItems) {
                    await tx.insert('stock_change_item', { ...item, change_id: changeId, store_id: storeId });
                }
                const allReceived = (await tx.query(`SELECT COUNT(*) c FROM purchase_order_item
           WHERE order_id=? AND received_qty < qty`, [id]))[0].c === 0;
                const receivedAmount = new decimal_js_1.default(order.received_amount ?? 0).add(totalAmount);
                await tx.update('purchase_order', id, {
                    received_amount: receivedAmount.toString(),
                    status: allReceived ? 3 : 2,
                });
                if (totalAmount.gt(0)) {
                    await this.applySettleLedger(tx, storeId, 1, Number(order.supplier_id), 1, totalAmount, order.order_no, '采购入库');
                }
                return this.purchaseOrderDetail(id, tx);
            });
        }
        finally {
            this.cache.unlock(lockKey);
        }
    }
    async listInventory(f = {}, page = 1, size = 100) {
        const user = (0, context_1.currentUser)();
        const storeId = user.isHeadquarters
            ? (Number(f.storeId) > 0 ? Number(f.storeId) : 0)
            : (0, context_1.currentStoreId)();
        const where = ['p.is_deleted=0'];
        const params = [];
        if (storeId > 0) {
            where.push('i.store_id=?');
            params.push(storeId);
        }
        if (Number(f.warehouseId) > 0) {
            where.push('i.warehouse_id=?');
            params.push(Number(f.warehouseId));
        }
        if (Number(f.categoryId) > 0) {
            const ids = await this.categoryDescendants(Number(f.categoryId));
            where.push('p.category_id IN (?)');
            params.push(ids);
        }
        if (Number(f.brandId) > 0) {
            where.push('p.brand_id=?');
            params.push(Number(f.brandId));
        }
        if (f.sku) {
            where.push('p.sku LIKE ?');
            params.push(`%${f.sku}%`);
        }
        if (f.barcode) {
            where.push('p.barcode LIKE ?');
            params.push(`%${f.barcode}%`);
        }
        if (f.name) {
            where.push('p.name LIKE ?');
            params.push(`%${f.name}%`);
        }
        if (Number(f.productStatus) > 0) {
            where.push('p.status=?');
            params.push(Number(f.productStatus));
        }
        const keyword = f.keyword;
        if (keyword) {
            where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?)');
            params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
        }
        const onlyAlert = f.onlyAlert === true || f.onlyAlert === 'true' || f.onlyAlert === '1' || Number(f.qtyStatus) === 2;
        if (onlyAlert)
            where.push('i.available_quantity<=i.safety_stock AND i.available_quantity>0');
        if (Number(f.qtyStatus) === 1)
            where.push('i.available_quantity>i.safety_stock');
        if (Number(f.qtyStatus) === 3)
            where.push('i.available_quantity<=0');
        if (f.qtyOp && f.qtyVal !== undefined && f.qtyVal !== null && String(f.qtyVal) !== '' && !Number.isNaN(Number(f.qtyVal))) {
            const op = { eq: '=', gt: '>', lt: '<', gte: '>=', lte: '<=' }[String(f.qtyOp)] ?? '=';
            where.push(`i.quantity ${op} ?`);
            params.push(Number(f.qtyVal));
        }
        const w = where.join(' AND ');
        const from = 'FROM inventory i LEFT JOIN product p ON p.id=i.product_id LEFT JOIN warehouse w ON w.id=i.warehouse_id';
        const total = (await this.db.one(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT i.*, p.name product_name, p.sku, p.barcode, w.name warehouse_name ${from}
       WHERE ${w} ORDER BY (i.available_quantity<=i.safety_stock) DESC, i.id LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        const pids = [...new Set(rows.map((r) => Number(r.product_id)))];
        const pkgMap = new Map();
        if (pids.length) {
            const pkgs = await this.db.query(`SELECT product_id,name,factor,is_base FROM product_package
         WHERE status=1 AND product_id IN (?) ORDER BY product_id, sort, id`, [pids]);
            for (const p of pkgs) {
                const k = Number(p.product_id);
                if (!pkgMap.has(k))
                    pkgMap.set(k, []);
                pkgMap.get(k).push(p);
            }
        }
        return {
            records: rows.map((r) => {
                const pkgs = pkgMap.get(Number(r.product_id)) ?? [];
                return {
                    id: r.id, storeId: r.store_id, warehouseId: r.warehouse_id,
                    warehouseName: r.warehouse_name ?? '默认仓', productId: r.product_id,
                    productName: r.product_name ?? `#${r.product_id}`, sku: r.sku ?? undefined,
                    barcode: r.barcode ?? undefined,
                    quantity: Number(r.quantity), lockedQuantity: Number(r.locked_quantity ?? 0),
                    availableQuantity: Number(r.available_quantity),
                    costPrice: Number(r.cost_price ?? 0), safetyStock: Number(r.safety_stock ?? 0),
                    maxStock: r.max_stock != null ? Number(r.max_stock) : undefined,
                    status: this.stockStatus(r),
                    packages: pkgs.map((p) => ({ name: p.name, factor: Number(p.factor), isBase: Number(p.is_base) === 1 })),
                    baseUnit: pkgs.find((p) => Number(p.is_base) === 1)?.name ?? '',
                    packageText: pkgs.length ? (0, package_util_1.splitQty)(r.quantity, pkgs) : '',
                    availableText: pkgs.length ? (0, package_util_1.splitQty)(r.available_quantity, pkgs) : '',
                };
            }),
            total, page, size,
        };
    }
    async listBatches(f = {}) {
        const user = (0, context_1.currentUser)();
        const storeId = user.isHeadquarters
            ? (Number(f.storeId) > 0 ? Number(f.storeId) : 0)
            : (0, context_1.currentStoreId)();
        return this.batch.list(this.db, {
            storeId: storeId || undefined,
            warehouseId: Number(f.warehouseId) > 0 ? Number(f.warehouseId) : undefined,
            productId: Number(f.productId) > 0 ? Number(f.productId) : undefined,
            keyword: f.keyword ? String(f.keyword).trim() : undefined,
            onlyStock: f.onlyStock === undefined ? true : String(f.onlyStock) !== '0',
            limit: Number(f.limit) > 0 ? Number(f.limit) : 200,
        });
    }
    async inventoryLedger(f = {}, page = 1, size = 20) {
        const user = (0, context_1.currentUser)();
        const storeId = user.isHeadquarters
            ? (Number(f.storeId) > 0 ? Number(f.storeId) : 0)
            : (0, context_1.currentStoreId)();
        const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
        const today = (0, datetime_1.todayYmd)();
        const monthStart = today.slice(0, 8) + '01';
        let from = isDate(f.from) ? String(f.from) : monthStart;
        let to = isDate(f.to) ? String(f.to) : today;
        if (from > to)
            [from, to] = [to, from];
        const warehouseId = Number(f.warehouseId) > 0 ? Number(f.warehouseId) : 0;
        const where = ['p.is_deleted=0', storeId > 0 ? 'p.store_id IN (0,?)' : '1=1'];
        const params = storeId > 0 ? [storeId] : [];
        if (Number(f.categoryId) > 0) {
            const ids = await this.categoryDescendants(Number(f.categoryId));
            where.push('p.category_id IN (?)');
            params.push(ids);
        }
        if (Number(f.brandId) > 0) {
            where.push('p.brand_id=?');
            params.push(Number(f.brandId));
        }
        if (f.sku) {
            where.push('p.sku LIKE ?');
            params.push(`%${f.sku}%`);
        }
        if (f.barcode) {
            where.push('p.barcode LIKE ?');
            params.push(`%${f.barcode}%`);
        }
        if (f.name) {
            where.push('p.name LIKE ?');
            params.push(`%${f.name}%`);
        }
        if (f.keyword) {
            where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?)');
            const k = `%${f.keyword}%`;
            params.push(k, k, k);
        }
        const invWhere = storeId > 0 ? ['store_id=?'] : ['1=1'];
        const invParams = storeId > 0 ? [storeId] : [];
        if (warehouseId) {
            invWhere.push('warehouse_id=?');
            invParams.push(warehouseId);
        }
        const flowWhere = ['o.status=2'];
        const flowParams = [];
        if (storeId > 0) {
            flowWhere.push('o.store_id=?');
            flowParams.push(storeId);
        }
        if (warehouseId) {
            flowWhere.push('o.warehouse_id=?');
            flowParams.push(warehouseId);
        }
        const sql = `
      SELECT p.id productId, p.name, p.sku, p.barcode, u.name unitName,
             pc.name categoryName, bd.name brandName, p.spec,
             COALESCE(inv.qty,0) curQty, COALESCE(inv.amt,0) curAmt,
             COALESCE(mv.inQty,0) inQty, COALESCE(mv.outQty,0) outQty,
             COALESCE(mv.inAmount,0) inAmount, COALESCE(mv.outAmount,0) outAmount,
             COALESCE(mv.netAfter,0) netAfter,
             COALESCE(mv.inPurchase,0) inPurchase, COALESCE(mv.inRefund,0) inRefund,
             COALESCE(mv.inOther,0) inOther, COALESCE(mv.inTransfer,0) inTransfer,
             COALESCE(mv.inCheck,0) inCheck,
             COALESCE(mv.outPurchase,0) outPurchase, COALESCE(mv.outSale,0) outSale,
             COALESCE(mv.outOther,0) outOther, COALESCE(mv.outDamage,0) outDamage,
             COALESCE(mv.outTransfer,0) outTransfer, COALESCE(mv.outCheck,0) outCheck
      FROM product p
      LEFT JOIN product_unit u ON u.id=p.unit_id
      LEFT JOIN product_category pc ON pc.id=p.category_id
      LEFT JOIN brand bd ON bd.id=p.brand_id
      LEFT JOIN (
        SELECT product_id, SUM(quantity) qty, SUM(quantity*cost_price) amt
        FROM inventory WHERE ${invWhere.join(' AND ')} GROUP BY product_id
      ) inv ON inv.product_id=p.id
      LEFT JOIN (
        SELECT product_id,
               SUM(CASE WHEN inP=1 AND dir=1  THEN qty ELSE 0 END) inQty,
               SUM(CASE WHEN inP=1 AND dir=-1 THEN qty ELSE 0 END) outQty,
               SUM(CASE WHEN inP=1 AND dir=1  THEN amt ELSE 0 END) inAmount,
               SUM(CASE WHEN inP=1 AND dir=-1 THEN amt ELSE 0 END) outAmount,
               SUM(CASE WHEN aftP=1 THEN dir*qty ELSE 0 END) netAfter,
               SUM(CASE WHEN inP=1 AND tcode=1 THEN qty ELSE 0 END) inPurchase,
               SUM(CASE WHEN inP=1 AND tcode=4 THEN qty ELSE 0 END) inRefund,
               SUM(CASE WHEN inP=1 AND tcode=5 THEN qty ELSE 0 END) inOther,
               SUM(CASE WHEN inP=1 AND tcode=9 THEN qty ELSE 0 END) inTransfer,
               SUM(CASE WHEN inP=1 AND tcode=11 AND dir=1 THEN qty ELSE 0 END) inCheck,
               SUM(CASE WHEN inP=1 AND tcode=2 THEN qty ELSE 0 END) outPurchase,
               SUM(CASE WHEN inP=1 AND tcode=3 THEN qty ELSE 0 END) outSale,
               SUM(CASE WHEN inP=1 AND tcode=6 THEN qty ELSE 0 END) outOther,
               SUM(CASE WHEN inP=1 AND tcode=7 THEN qty ELSE 0 END) outDamage,
               SUM(CASE WHEN inP=1 AND tcode=8 THEN qty ELSE 0 END) outTransfer,
               SUM(CASE WHEN inP=1 AND tcode=11 AND dir=-1 THEN qty ELSE 0 END) outCheck
        FROM (
          SELECT i.product_id, ABS(i.qty) qty, ABS(i.amount) amt, o.type tcode,
                 CASE WHEN o.type IN (1,4,5,9) THEN 1
                      WHEN o.type IN (2,3,6,7,8) THEN -1
                      WHEN o.type=11 AND o.change_no LIKE 'PDX%' THEN -1
                      WHEN o.type=11 THEN 1
                      ELSE 0 END dir,
                 CASE WHEN o.created_at>=? AND o.created_at<DATE_ADD(?, INTERVAL 1 DAY) THEN 1 ELSE 0 END inP,
                 CASE WHEN o.created_at>=DATE_ADD(?, INTERVAL 1 DAY) THEN 1 ELSE 0 END aftP
          FROM stock_change_item i JOIN stock_change_order o ON o.id=i.change_id
          WHERE ${flowWhere.join(' AND ')}
        ) x GROUP BY product_id
      ) mv ON mv.product_id=p.id
      WHERE ${where.join(' AND ')}`;
        const rows = await this.db.query(sql, [
            ...invParams, from, to, to, ...flowParams, ...params,
        ]);
        const n = (v) => {
            const x = Number(v ?? 0);
            return Number.isFinite(x) ? x : 0;
        };
        const r3 = (v) => Math.round(v * 1000) / 1000;
        const r2 = (v) => Math.round(v * 100) / 100;
        const list = rows
            .map((r) => {
            const curQty = n(r.curQty);
            const curAmt = n(r.curAmt);
            const inQty = n(r.inQty);
            const outQty = n(r.outQty);
            const endQty = r3(curQty - n(r.netAfter));
            const beginQty = r3(endQty - inQty + outQty);
            const costPrice = curQty > 0 ? r2(curAmt / curQty) : 0;
            const endAmount = r2(endQty * costPrice);
            const inAmount = r2(n(r.inAmount));
            const outAmount = r2(n(r.outAmount));
            return {
                productId: Number(r.productId),
                name: r.name,
                sku: r.sku ?? '',
                barcode: r.barcode ?? '',
                unit: r.unitName ?? '',
                categoryName: r.categoryName ?? '',
                brandName: r.brandName ?? '',
                spec: r.spec ?? '',
                costPrice,
                beginQty, inQty: r3(inQty), outQty: r3(outQty), endQty,
                inAmount, outAmount, endAmount,
                beginAmount: r2(endAmount - inAmount + outAmount),
                inDetail: {
                    purchase: r3(n(r.inPurchase)), refund: r3(n(r.inRefund)),
                    other: r3(n(r.inOther)), transfer: r3(n(r.inTransfer)), check: r3(n(r.inCheck)),
                },
                outDetail: {
                    purchase: r3(n(r.outPurchase)), sale: r3(n(r.outSale)), other: r3(n(r.outOther)),
                    damage: r3(n(r.outDamage)), transfer: r3(n(r.outTransfer)), check: r3(n(r.outCheck)),
                },
            };
        })
            .filter((r) => r.inQty !== 0 || r.outQty !== 0 || r.endQty !== 0 || r.beginQty !== 0);
        const totals = list.reduce((a, r) => ({
            beginQty: r3(a.beginQty + r.beginQty),
            inQty: r3(a.inQty + r.inQty),
            outQty: r3(a.outQty + r.outQty),
            endQty: r3(a.endQty + r.endQty),
            beginAmount: r2(a.beginAmount + r.beginAmount),
            inAmount: r2(a.inAmount + r.inAmount),
            outAmount: r2(a.outAmount + r.outAmount),
            endAmount: r2(a.endAmount + r.endAmount),
            productCount: a.productCount + 1,
        }), { beginQty: 0, inQty: 0, outQty: 0, endQty: 0, beginAmount: 0, inAmount: 0, outAmount: 0, endAmount: 0, productCount: 0 });
        const sumBy = (fn) => r3(list.reduce((s, r) => s + fn(r), 0));
        const inBreakdown = [
            { key: 'purchase', text: '采购入库', qty: sumBy((r) => r.inDetail.purchase) },
            { key: 'refund', text: '销售退单', qty: sumBy((r) => r.inDetail.refund) },
            { key: 'other', text: '其他入库', qty: sumBy((r) => r.inDetail.other) },
            { key: 'transfer', text: '转仓入', qty: sumBy((r) => r.inDetail.transfer) },
            { key: 'check', text: '盘盈', qty: sumBy((r) => r.inDetail.check) },
        ].filter((x) => x.qty !== 0);
        const outBreakdown = [
            { key: 'sale', text: '销售出库', qty: sumBy((r) => r.outDetail.sale) },
            { key: 'purchase', text: '采购退货', qty: sumBy((r) => r.outDetail.purchase) },
            { key: 'other', text: '其他出库', qty: sumBy((r) => r.outDetail.other) },
            { key: 'damage', text: '报损', qty: sumBy((r) => r.outDetail.damage) },
            { key: 'transfer', text: '转仓出', qty: sumBy((r) => r.outDetail.transfer) },
            { key: 'check', text: '盘亏', qty: sumBy((r) => r.outDetail.check) },
        ].filter((x) => x.qty !== 0);
        const safeSize = Math.min(Math.max(Number(size) || 20, 1), 200);
        const safePage = Math.max(Number(page) || 1, 1);
        return {
            from, to,
            totals,
            inBreakdown, outBreakdown,
            records: list.slice((safePage - 1) * safeSize, safePage * safeSize),
            total: list.length,
            page: safePage, size: safeSize,
        };
    }
    async categoryDescendants(categoryId) {
        const rows = await this.db.query('SELECT id, parent_id FROM product_category WHERE is_deleted=0');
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
    async searchInventory(f = {}, page = 1, size = 20) {
        const user = (0, context_1.currentUser)();
        const where = ['p.is_deleted=0'];
        const params = [];
        if (!user.isHeadquarters) {
            where.push('i.store_id=?');
            params.push(Number(user.storeId ?? 0));
        }
        else if (Number(f.storeId) > 0) {
            where.push('i.store_id=?');
            params.push(Number(f.storeId));
        }
        if (Number(f.warehouseId) > 0) {
            where.push('i.warehouse_id=?');
            params.push(Number(f.warehouseId));
        }
        if (f.sku) {
            where.push('p.sku LIKE ?');
            params.push(`%${f.sku}%`);
        }
        if (f.barcode) {
            where.push('p.barcode LIKE ?');
            params.push(`%${f.barcode}%`);
        }
        if (f.name) {
            where.push('p.name LIKE ?');
            params.push(`%${f.name}%`);
        }
        if (f.keyword) {
            where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?)');
            params.push(`%${f.keyword}%`, `%${f.keyword}%`, `%${f.keyword}%`);
        }
        if (Number(f.categoryId) > 0) {
            const ids = await this.categoryDescendants(Number(f.categoryId));
            where.push(`p.category_id IN (${ids.map(() => '?').join(',')})`);
            params.push(...ids);
        }
        if (Number(f.brandId) > 0) {
            where.push('p.brand_id=?');
            params.push(Number(f.brandId));
        }
        if (Number(f.supplierId) > 0) {
            where.push('p.supplier_id=?');
            params.push(Number(f.supplierId));
        }
        if (f.productStatus !== undefined && f.productStatus !== '' && f.productStatus != null) {
            where.push('p.status=?');
            params.push(Number(f.productStatus));
        }
        const qtyVal = f.qtyVal == null || f.qtyVal === '' ? null : Number(f.qtyVal);
        if (qtyVal != null && Number.isFinite(qtyVal)) {
            const opMap = { eq: '=', gt: '>', lt: '<', gte: '>=', lte: '<=' };
            where.push(`i.quantity ${opMap[String(f.qtyOp || 'eq')] || '='} ?`);
            params.push(qtyVal);
        }
        const w = where.join(' AND ');
        const from = `FROM inventory i
       JOIN product p ON p.id=i.product_id
       LEFT JOIN store s ON s.id=i.store_id
       LEFT JOIN warehouse w ON w.id=i.warehouse_id`;
        const orderBy = String(f.orderBy || 'product') === 'store'
            ? 'i.store_id, i.warehouse_id, p.sku, i.id'
            : 'p.sku, i.store_id, i.warehouse_id, i.id';
        const total = (await this.db.one(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT i.id, i.store_id, s.code store_code, s.name store_name,
              i.warehouse_id, w.name warehouse_name, w.code warehouse_code,
              i.product_id, p.sku, p.barcode, p.name product_name, p.spec, p.status product_status,
              p.sale_price, p.member_price, p.cost_price product_cost,
              i.quantity, i.available_quantity, i.locked_quantity, i.safety_stock, i.cost_price inventory_cost,
              u.name unit_name, c.code category_code, c.name category_name,
              b.name brand_name, sp.name supplier_name, sp.code supplier_code
       ${from}
       LEFT JOIN product_unit u ON u.id=p.unit_id
       LEFT JOIN product_category c ON c.id=p.category_id
       LEFT JOIN brand b ON b.id=p.brand_id
       LEFT JOIN supplier sp ON sp.id=p.supplier_id
       WHERE ${w}
       ORDER BY ${orderBy} LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        const pids = [...new Set(rows.map((r) => Number(r.product_id)))];
        const totals = new Map();
        if (pids.length) {
            const agg = await this.db.query(`SELECT i.product_id, SUM(i.quantity) q ${from} WHERE ${w} AND i.product_id IN (?)
         GROUP BY i.product_id`, [...params, pids]);
            agg.forEach((a) => totals.set(Number(a.product_id), Number(a.q || 0)));
        }
        const pkgMap = new Map();
        if (pids.length) {
            const pkgs = await this.db.query(`SELECT product_id,name,factor,is_base FROM product_package
         WHERE status=1 AND product_id IN (?) ORDER BY product_id, sort, id`, [pids]);
            for (const p of pkgs) {
                const k = Number(p.product_id);
                if (!pkgMap.has(k))
                    pkgMap.set(k, []);
                pkgMap.get(k).push(p);
            }
        }
        const sum = await this.db.query(`SELECT COUNT(DISTINCT i.store_id) store_cnt, COUNT(DISTINCT i.warehouse_id) wh_cnt,
              COUNT(DISTINCT i.product_id) product_cnt,
              COALESCE(SUM(i.quantity),0) qty_sum,
              COALESCE(SUM(i.quantity*COALESCE(i.cost_price,0)),0) amount_sum
       ${from} WHERE ${w}`, params);
        return {
            records: rows.map((r) => {
                const pkgs = pkgMap.get(Number(r.product_id)) ?? [];
                return {
                    id: r.id,
                    storeId: Number(r.store_id), storeCode: r.store_code ?? '', storeName: r.store_name ?? '',
                    warehouseId: Number(r.warehouse_id), warehouseName: r.warehouse_name ?? '默认仓',
                    productId: Number(r.product_id), sku: r.sku ?? '', barcode: r.barcode ?? '',
                    productName: r.product_name ?? `#${r.product_id}`, spec: r.spec ?? '',
                    unitName: r.unit_name ?? '', categoryCode: r.category_code ?? '', categoryName: r.category_name ?? '',
                    brandName: r.brand_name ?? '', supplierName: r.supplier_name ?? '', supplierCode: r.supplier_code ?? '',
                    productStatus: Number(r.product_status ?? 1),
                    quantity: Number(r.quantity), availableQuantity: Number(r.available_quantity ?? 0),
                    lockedQuantity: Number(r.locked_quantity ?? 0), safetyStock: Number(r.safety_stock ?? 0),
                    totalQuantity: totals.get(Number(r.product_id)) ?? Number(r.quantity),
                    costPrice: Number(r.inventory_cost ?? r.product_cost ?? 0),
                    salePrice: Number(r.sale_price ?? 0), memberPrice: r.member_price == null ? null : Number(r.member_price),
                    amount: Number((Number(r.quantity) * Number(r.inventory_cost ?? r.product_cost ?? 0)).toFixed(2)),
                    packageText: pkgs.length ? (0, package_util_1.splitQty)(r.quantity, pkgs) : '',
                    baseUnit: pkgs.find((p) => Number(p.is_base) === 1)?.name ?? '',
                    status: this.stockStatus(r),
                };
            }),
            summary: {
                storeCount: Number(sum[0]?.store_cnt ?? 0),
                warehouseCount: Number(sum[0]?.wh_cnt ?? 0),
                productCount: Number(sum[0]?.product_cnt ?? 0),
                qtySum: Number(sum[0]?.qty_sum ?? 0),
                amountSum: Number(sum[0]?.amount_sum ?? 0),
            },
            total, page, size,
        };
    }
    async listStockFlows(f = {}, page = 1, size = 100) {
        const user = (0, context_1.currentUser)();
        const storeId = user.isHeadquarters
            ? (Number(f.storeId) > 0 ? Number(f.storeId) : 0)
            : (0, context_1.currentStoreId)();
        const where = storeId > 0 ? ['co.store_id=?'] : ['1=1'];
        const params = storeId > 0 ? [storeId] : [];
        const type = f.type !== undefined && f.type !== null && String(f.type) !== '' ? Number(f.type) : undefined;
        if (type != null && !Number.isNaN(type)) {
            where.push('co.type=?');
            params.push(type);
        }
        if (Number(f.warehouseId) > 0) {
            where.push('co.warehouse_id=?');
            params.push(Number(f.warehouseId));
        }
        const dir = String(f.direction || '');
        if (dir === 'in')
            where.push('ci.qty>0');
        if (dir === 'out')
            where.push('ci.qty<0');
        if (f.no) {
            where.push('co.change_no LIKE ?');
            params.push(`%${f.no}%`);
        }
        if (f.productName) {
            where.push('p.name LIKE ?');
            params.push(`%${f.productName}%`);
        }
        if (f.barcode) {
            where.push('p.barcode LIKE ?');
            params.push(`%${f.barcode}%`);
        }
        if (f.dateFrom) {
            where.push('co.created_at>=?');
            params.push(`${f.dateFrom} 00:00:00`);
        }
        if (f.dateTo) {
            where.push('co.created_at<=?');
            params.push(`${f.dateTo} 23:59:59`);
        }
        const keyword = f.keyword;
        if (keyword) {
            where.push('(co.change_no LIKE ? OR co.related_no LIKE ? OR p.name LIKE ?)');
            params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
        }
        const w = where.join(' AND ');
        const from = `FROM stock_change_item ci
      JOIN stock_change_order co ON co.id=ci.change_id
      LEFT JOIN product p ON p.id=ci.product_id
      LEFT JOIN warehouse w ON w.id=co.warehouse_id`;
        const total = (await this.db.one(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT ci.id, co.change_no, co.type, co.related_no, co.remark, co.created_at,
              ci.qty, ci.cost_price, ci.amount, ci.package_name, ci.qty_pkg,
              p.name product_name, w.name warehouse_name
       ${from} WHERE ${w} ORDER BY co.created_at DESC, co.id DESC, ci.id LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            records: rows.map((r) => ({
                id: r.id, changeNo: r.change_no, type: r.type, typeText: STOCK_CHANGE_TEXT[r.type] ?? '其他',
                relatedNo: r.related_no ?? undefined, productName: r.product_name ?? `#${r.id}`,
                warehouseName: r.warehouse_name ?? '默认仓', qty: Number(r.qty),
                costPrice: Number(r.cost_price ?? 0), amount: Number(r.amount ?? 0),
                packageName: r.package_name ?? undefined, qtyPkg: r.qty_pkg != null ? Number(r.qty_pkg) : undefined,
                remark: r.remark ?? undefined, createdAt: r.created_at,
            })),
            total, page, size,
        };
    }
    async listStockAlerts(f = {}) {
        const user = (0, context_1.currentUser)();
        const filterStore = Number(f.storeId) > 0 ? Number(f.storeId) : 0;
        const storeId = filterStore > 0 ? filterStore : (0, context_1.currentStoreId)();
        const hqRow = await this.db.one('SELECT id FROM store WHERE type=1 AND is_deleted=0 ORDER BY id LIMIT 1');
        const hqStoreId = Number(hqRow?.id || 0);
        const hq = !!user.isHeadquarters && filterStore === 0 && (!storeId || storeId === hqStoreId);
        const type = Number(f.alertType) || 0;
        const innerWhere = [];
        const params = [];
        if (!hq) {
            innerWhere.push('i.store_id=?');
            params.push(storeId);
        }
        if (Number(f.warehouseId) > 0) {
            innerWhere.push('i.warehouse_id=?');
            params.push(Number(f.warehouseId));
        }
        const innerW = innerWhere.length ? `WHERE ${innerWhere.join(' AND ')}` : '';
        const where = [];
        const lowCond = '(g.av>0 AND g.ss>0 AND g.av<=g.ss)';
        const outCond = '(g.av<=0 AND (g.traded_in>0 OR g.traded_out>0))';
        const negCond = '(g.av<0)';
        if (type === 1)
            where.push(lowCond);
        else if (type === 2)
            where.push(outCond);
        else if (type === 3)
            where.push(negCond);
        else
            where.push(`(${lowCond} OR ${outCond})`);
        if (Number(f.categoryId) > 0) {
            const ids = await this.categoryDescendants(Number(f.categoryId));
            where.push('p.category_id IN (?)');
            params.push(ids);
        }
        if (Number(f.brandId) > 0) {
            where.push('p.brand_id=?');
            params.push(Number(f.brandId));
        }
        if (f.keyword) {
            where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?)');
            params.push(`%${f.keyword}%`, `%${f.keyword}%`, `%${f.keyword}%`);
        }
        const rows = await this.db.query(`SELECT g.*, p.name product_name, p.sku, p.barcode, s.name store_name, w.name warehouse_name
       FROM (
         SELECT i.store_id, i.product_id,
                SUM(i.available_quantity) av, MAX(COALESCE(i.safety_stock,0)) ss,
                COUNT(*) wh_count, MIN(i.id) min_id, MIN(i.warehouse_id) min_wh,
                (SELECT COUNT(*) FROM purchase_receipt_item ri JOIN purchase_receipt pr ON pr.id=ri.receipt_id
                  WHERE ri.product_id=i.product_id AND pr.store_id=i.store_id) traded_in,
                (SELECT COUNT(*) FROM sales_order_item si JOIN sales_order o ON o.id=si.order_id AND o.status IN (2,3)
                  WHERE si.product_id=i.product_id AND o.store_id=i.store_id) traded_out
         FROM inventory i ${innerW}
         GROUP BY i.store_id, i.product_id
       ) g
       JOIN product p ON p.id=g.product_id AND p.is_deleted=0 AND p.status IN (1,2,3)
       LEFT JOIN store s ON s.id=g.store_id
       LEFT JOIN warehouse w ON w.id=g.min_wh
       WHERE ${where.join(' AND ')}
       ORDER BY g.store_id, g.av ASC`, params);
        return rows.map((r) => {
            const av = Number(r.av ?? 0);
            const whCount = Number(r.wh_count || 1);
            return {
                id: `${r.store_id}-${r.product_id}`,
                inventoryId: Number(r.min_id),
                productId: Number(r.product_id), productName: r.product_name ?? `#${r.product_id}`,
                sku: r.sku ?? undefined, barcode: r.barcode ?? undefined,
                storeId: Number(r.store_id), storeName: r.store_name ?? `门店#${r.store_id}`,
                warehouseName: whCount > 1 ? `多仓合计（${whCount} 仓）` : (r.warehouse_name ?? '默认仓'),
                alertType: av <= 0 ? 2 : 1,
                alertText: av < 0 ? '缺货·负库存' : (av === 0 ? '缺货' : '低于安全库存'),
                currentValue: String(av), thresholdValue: String(r.ss ?? 0),
                status: 1,
            };
        });
    }
    async setSafetyStockByProduct(storeId, productId, value) {
        const v = Number(value);
        if (!(storeId > 0) || !(productId > 0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '门店或商品不存在');
        (0, context_1.assertStoreAccess)(Number(storeId));
        if (!Number.isFinite(v) || v < 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '安全库存必须是不小于 0 的数字');
        const row = await this.db.one('SELECT id FROM inventory WHERE store_id=? AND product_id=? LIMIT 1', [storeId, productId]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '库存记录不存在');
        await this.db.execute('UPDATE inventory SET safety_stock=? WHERE store_id=? AND product_id=?', [v.toFixed(3), storeId, productId]);
        return { storeId, productId, safetyStock: v.toFixed(3) };
    }
    async setSafetyStock(id, value) {
        const v = Number(value);
        if (!(id > 0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '库存记录不存在');
        if (!Number.isFinite(v) || v < 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '安全库存必须是不小于 0 的数字');
        const row = await this.db.one('SELECT id FROM inventory WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '库存记录不存在');
        await this.db.execute('UPDATE inventory SET safety_stock=? WHERE id=?', [v.toFixed(3), id]);
        return { id, safetyStock: v.toFixed(3) };
    }
    receiptVO(r) {
        return {
            id: r.id, receiptNo: r.receipt_no, supplierId: r.supplier_id ?? null,
            supplierName: r.supplier_name ?? '', supplierCode: r.supplier_code ?? '',
            supplierPhone: r.supplier_phone ?? '', supplierAddress: r.supplier_address ?? '',
            orderNo: r.order_no ?? '',
            receiveDate: (0, datetime_1.ymd)(r.receive_date), payDate: (0, datetime_1.ymd)(r.pay_date),
            warehouseId: Number(r.warehouse_id),
            warehouseName: r.warehouse_name ?? '', warehouseCode: r.warehouse_code ?? '',
            totalQty: Number(r.total_qty ?? 0), totalAmount: Number(r.total_amount ?? 0),
            feeShareMode: Number(r.fee_share_mode ?? 0), purchaseFee: Number(r.purchase_fee ?? 0),
            roundOff: Number(r.round_off ?? 0),
            payable: Number((Number(r.total_amount ?? 0)
                + (Number(r.fee_share_mode ?? 0) > 0 ? Number(r.purchase_fee ?? 0) : 0)
                - Number(r.round_off ?? 0)).toFixed(2)),
            buyer: r.buyer ?? '', validityNo: r.validity_no ?? '',
            operatorName: r.operator_name ?? '', operatorCode: r.operator_code ?? '',
            storeName: r.store_name ?? '', storeCode: r.store_code ?? '',
            createdAt: r.created_at,
            auditBy: r.audit_name || r.audit_by || '', auditByCode: r.audit_code ?? '',
            auditAt: r.audit_at ?? null,
            status: Number(r.status ?? 1), printCount: Number(r.print_count ?? 0),
            settleStatus: Number(r.settle_status ?? 0), reconcileStatus: Number(r.reconcile_status ?? 0),
            voidStatus: Number(r.void_status ?? 0),
            grossWeight: Number(r.gross_weight ?? 0), tareWeight: Number(r.tare_weight ?? 0),
            netWeight: Number(r.net_weight ?? 0),
            itemCount: r.item_count != null ? Number(r.item_count) : undefined,
            remark: r.remark ?? '',
        };
    }
    async listPurchaseReceipts(f = {}, page = 1, size = 20) {
        const storeId = (0, context_1.currentStoreId)();
        const allStores = !!(0, context_1.currentUser)().isHeadquarters && !storeId;
        const where = [allStores ? '1=1' : 'pr.store_id=?'];
        const params = allStores ? [] : [storeId];
        const like = (v) => `%${String(v).trim()}%`;
        const itemExists = (cond) => `EXISTS(SELECT 1 FROM purchase_receipt_item ri JOIN product p ON p.id=ri.product_id
              WHERE ri.receipt_id=pr.id AND (${cond}))`;
        if (f.keyword) {
            where.push(`(pr.receipt_no LIKE ? OR pr.order_no LIKE ? OR s.name LIKE ? OR ${itemExists('p.name LIKE ? OR p.barcode LIKE ? OR p.sku LIKE ?')})`);
            const kw = like(f.keyword);
            params.push(kw, kw, kw, kw, kw, kw);
        }
        if (f.receiptNo) {
            where.push('pr.receipt_no LIKE ?');
            params.push(like(f.receiptNo));
        }
        if (f.orderNo) {
            where.push('pr.order_no LIKE ?');
            params.push(like(f.orderNo));
        }
        if (f.barcode) {
            where.push(itemExists('p.barcode LIKE ? OR p.sku LIKE ?'));
            params.push(like(f.barcode), like(f.barcode));
        }
        if (f.productName) {
            where.push(itemExists('p.name LIKE ?'));
            params.push(like(f.productName));
        }
        if (f.supplierId) {
            where.push('pr.supplier_id=?');
            params.push(Number(f.supplierId));
        }
        if (f.supplierName) {
            where.push('s.name LIKE ?');
            params.push(like(f.supplierName));
        }
        if (f.warehouseId) {
            where.push('pr.warehouse_id=?');
            params.push(Number(f.warehouseId));
        }
        const dateCol = f.dateMode === 'audit' ? 'pr.audit_at' : (f.dateMode === 'create' ? 'pr.created_at' : 'pr.receive_date');
        if (f.dateFrom) {
            where.push(`${dateCol}>=?`);
            params.push(f.dateFrom);
        }
        if (f.dateTo) {
            where.push(`${dateCol}<DATE_ADD(?, INTERVAL 1 DAY)`);
            params.push(f.dateTo);
        }
        if (f.operator) {
            where.push('(op.real_name LIKE ? OR op.username LIKE ?)');
            params.push(like(f.operator), like(f.operator));
        }
        if (f.auditBy) {
            where.push('pr.audit_by LIKE ?');
            params.push(like(f.auditBy));
        }
        if (f.auditStatus === '1' || Number(f.auditStatus) === 1)
            where.push('pr.audit_at IS NULL AND pr.status<>4');
        if (f.auditStatus === '2' || Number(f.auditStatus) === 2)
            where.push('pr.audit_at IS NOT NULL');
        if (f.voidStatus === '0' || Number(f.voidStatus) === 0)
            where.push('IFNULL(pr.void_status,0)=0');
        if (f.voidStatus === '1' || Number(f.voidStatus) === 1)
            where.push('IFNULL(pr.void_status,0)=1');
        if (f.remark) {
            where.push('pr.remark LIKE ?');
            params.push(like(f.remark));
        }
        if (f.minAmount !== undefined && f.minAmount !== null && f.minAmount !== '') {
            where.push('pr.total_amount>=?');
            params.push(Number(f.minAmount));
        }
        if (f.maxAmount !== undefined && f.maxAmount !== null && f.maxAmount !== '') {
            where.push('pr.total_amount<=?');
            params.push(Number(f.maxAmount));
        }
        const w = where.join(' AND ');
        const from = `FROM purchase_receipt pr
      LEFT JOIN supplier s ON s.id=pr.supplier_id
      LEFT JOIN warehouse w ON w.id=pr.warehouse_id
      LEFT JOIN sys_user op ON op.id=pr.operator_id
      LEFT JOIN sys_user au ON au.id=pr.audit_by_id`;
        const sum = await this.db.one(`SELECT COUNT(*) c, IFNULL(SUM(pr.total_amount),0) amount, IFNULL(SUM(pr.total_qty),0) qty ${from} WHERE ${w}`, params);
        const rows = await this.db.query(`SELECT pr.*, s.name supplier_name, s.code supplier_code, s.phone supplier_phone, s.address supplier_address,
              w.name warehouse_name, w.code warehouse_code, op.real_name operator_name, op.username operator_code,
              au.real_name audit_name, au.username audit_code,
              (SELECT COUNT(*) FROM purchase_receipt_item ri WHERE ri.receipt_id=pr.id) item_count
       ${from} WHERE ${w} ORDER BY pr.receive_date DESC, pr.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            records: rows.map((r) => this.receiptVO(r)),
            total: Number(sum?.c ?? 0), page, size,
            summary: { amountSum: Number(sum?.amount ?? 0), qtySum: Number(sum?.qty ?? 0) },
        };
    }
    async purchaseReceiptDetail(id) {
        const storeId = (0, context_1.currentStoreId)();
        const o = await this.db.one(`SELECT pr.*, s.name supplier_name, s.code supplier_code, s.phone supplier_phone, s.address supplier_address,
              w.name warehouse_name, w.code warehouse_code, op.real_name operator_name, op.username operator_code,
              au.real_name audit_name, au.username audit_code,
              st.name store_name, st.code store_code
       FROM purchase_receipt pr
       LEFT JOIN supplier s ON s.id=pr.supplier_id
       LEFT JOIN warehouse w ON w.id=pr.warehouse_id
       LEFT JOIN sys_user op ON op.id=pr.operator_id
       LEFT JOIN sys_user au ON au.id=pr.audit_by_id
       LEFT JOIN store st ON st.id=pr.store_id
       WHERE pr.id=? AND (?=0 OR pr.store_id=?)`, [id, storeId, storeId]);
        if (!o)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '入库单不存在');
        const items = await this.db.query(`SELECT ri.*, p.name product_name, p.sku, p.barcode, p.spec, p.sale_price, p.member_price, p.attr_fresh,
              p.is_weigh, p.price_type,
              p.ext_json,
              u.name unit_name,
              IFNULL((SELECT SUM(si.quantity) FROM inventory si WHERE si.product_id=ri.product_id AND si.warehouse_id=?), 0) stock_qty
       FROM purchase_receipt_item ri
       LEFT JOIN product p ON p.id=ri.product_id
       LEFT JOIN product_unit u ON u.id=p.unit_id
       WHERE ri.receipt_id=? ORDER BY ri.id`, [o.warehouse_id, id]);
        return {
            ...this.receiptVO(o),
            warehouseName: o.warehouse_name ?? '',
            items: items.map((i) => ({
                id: i.id, productId: i.product_id, productName: i.product_name ?? `#${i.product_id}`,
                sku: i.sku ?? '', barcode: i.barcode ?? '', spec: i.spec ?? '', unitName: i.unit_name ?? '',
                qty: Number(i.qty), price: Number(i.price ?? 0), amount: Number(i.amount ?? 0),
                feeAmount: Number(i.fee_amount ?? 0), costPrice: Number(i.cost_price ?? 0),
                taxRate: Number(i.tax_rate ?? 0),
                retailPrice: Number(i.retail_price ?? i.sale_price ?? 0), memberPrice: Number(i.member_price ?? 0),
                specialPrice: Number(i.special_price ?? 0),
                stockQty: Number(i.stock_qty ?? 0),
                attrFresh: Number(i.attr_fresh ?? 0),
                isWeigh: Number(i.is_weigh ?? 0),
                priceType: Number(i.price_type ?? 1),
                tareWeight: Number(i.tare_weight ?? 0),
                netWeight: i.net_weight != null ? Number(i.net_weight) : null,
                grossQty: i.gross_qty != null ? Number(i.gross_qty) : Number(i.qty),
                packageId: i.package_id ?? null, packageName: i.package_name ?? '',
                packageFactor: Number(i.package_factor ?? 1),
                qtyPkg: i.qty_pkg != null ? Number(i.qty_pkg) : null,
                batchNo: i.batch_no ?? '', productionDate: (0, datetime_1.ymd)(i.production_date),
                expireDate: (0, datetime_1.ymd)(i.expire_date),
                productExt: i.ext_json ?? '',
            })),
        };
    }
    async createPurchaseReceipt(body) {
        const bodyStoreId = Number(body?.storeId || 0);
        const storeId = bodyStoreId > 0 ? bodyStoreId : (0, context_1.currentStoreId)();
        if (bodyStoreId > 0)
            (0, context_1.assertStoreAccess)(bodyStoreId);
        await (0, store_policy_1.assertStoreInout)(this.db, storeId);
        const supplierId = body?.supplierId ? Number(body.supplierId) : null;
        if (supplierId) {
            const sup = await this.db.one('SELECT id FROM supplier WHERE id=? AND (store_id=? OR store_id=0)', [supplierId, storeId]);
            if (!sup)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该门店不能使用这个供应商');
        }
        if (!body?.items?.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '入库明细不能为空');
        const built = await this.buildPurchaseLines(body.items, this.db);
        const lines = built.lines;
        const lineW = this.applyLineTare(lines, body.items);
        const sum = this.sumLines(lines);
        const totalQty = sum.qty;
        const totalAmount = sum.amount;
        const warehouseId = Number(body?.warehouseId) || (await this.defaultWarehouseId(this.db, storeId)) || 0;
        const wh = await this.db.one('SELECT id, store_id FROM warehouse WHERE id=? AND is_deleted=0', [warehouseId]);
        if (!wh)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '入库仓库不存在');
        if (Number(wh.store_id) !== 0 && Number(wh.store_id) !== storeId) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '入库仓库不属于当前门店');
        }
        await this.assertWarehouseUnlocked(this.db, storeId, warehouseId);
        const gross = new decimal_js_1.default(body?.grossWeight ?? 0);
        const tare = new decimal_js_1.default(body?.tareWeight ?? 0);
        if (gross.lt(0) || tare.lt(0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '毛重、皮重不能为负数');
        if (tare.gt(gross))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '皮重不能大于毛重');
        const net = gross.sub(tare);
        const receiveDate = body?.receiveDate || (0, datetime_1.todayYmd)();
        const orderNo = body?.orderNo ? String(body.orderNo).trim() : '';
        const receiptNo = this.seq.orderNo(storeId, 'RK');
        const feeMode = [0, 1, 2].includes(Number(body?.feeShareMode)) ? Number(body.feeShareMode) : 0;
        const fee = new decimal_js_1.default(body?.purchaseFee ?? 0);
        if (fee.lt(0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '采购费用不能为负数');
        const fees = lines.map(() => new decimal_js_1.default(0));
        if (feeMode > 0 && fee.gt(0) && lines.length) {
            let acc = new decimal_js_1.default(0);
            lines.forEach((l, i) => {
                let share = new decimal_js_1.default(0);
                if (i < lines.length - 1) {
                    if (feeMode === 1 && totalAmount.gt(0))
                        share = fee.mul(l.amount).div(totalAmount).toDecimalPlaces(2);
                    if (feeMode === 2 && totalQty.gt(0))
                        share = fee.mul(l.qty).div(totalQty).toDecimalPlaces(2);
                    acc = acc.add(share);
                }
                else {
                    share = fee.sub(acc);
                }
                fees[i] = share;
            });
        }
        const payable = totalAmount.add(feeMode > 0 ? fee : new decimal_js_1.default(0)).toDecimalPlaces(2);
        const roundOff = new decimal_js_1.default(body?.roundOff ?? 0).toDecimalPlaces(2);
        if (roundOff.lt(0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '抹零金额不能为负数');
        if (roundOff.gt(payable))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '抹零金额不能大于应付合计');
        const payFinal = payable.sub(roundOff).toDecimalPlaces(2);
        const autoAudit = body?.autoAudit === true;
        const operatorName = (0, context_1.currentUser)().realName || (0, context_1.currentUser)().username || '';
        const id = await this.db.transaction(async (tx) => {
            const receiptId = await tx.insert('purchase_receipt', {
                store_id: storeId, receipt_no: receiptNo, supplier_id: supplierId, warehouse_id: warehouseId,
                order_no: orderNo || null, receive_date: receiveDate,
                pay_date: body?.payDate || null, validity_no: body?.validityNo || null,
                buyer: body?.buyer || null,
                total_qty: totalQty.toString(), total_amount: totalAmount.toString(),
                fee_share_mode: feeMode, purchase_fee: fee.toString(), round_off: roundOff.toString(),
                gross_weight: gross.toString(), tare_weight: tare.toString(), net_weight: net.toString(),
                status: autoAudit ? 2 : 1,
                stock_posted: autoAudit ? 1 : 0,
                audit_by: autoAudit ? operatorName : null,
                audit_by_id: autoAudit ? (0, context_1.currentUser)().userId : null,
                audit_at: autoAudit ? new Date() : null,
                operator_id: (0, context_1.currentUser)().userId, remark: body?.remark ?? null, created_at: new Date(),
            });
            const stockLines = [];
            const shelfMap = new Map();
            if (lines.some((l, i) => (body.items[i] ?? {}).productionDate && !(body.items[i] ?? {}).expireDate)) {
                const pids = Array.from(new Set(lines.map((l) => Number(l.productId))));
                const prows = await this.db.query(`SELECT id, shelf_life_days FROM product WHERE id IN (${pids.map(() => '?').join(',')})`, pids);
                for (const r of prows)
                    shelfMap.set(Number(r.id), Number(r.shelf_life_days) || 0);
            }
            for (let i = 0; i < lines.length; i++) {
                const l = lines[i];
                const src = body.items[i] ?? {};
                const prodDate = src.productionDate ? (0, datetime_1.ymd)(src.productionDate) : null;
                let expDate = src.expireDate ? (0, datetime_1.ymd)(src.expireDate) : null;
                if (prodDate && !expDate) {
                    const days = shelfMap.get(Number(l.productId)) || 0;
                    if (days > 0)
                        expDate = (0, datetime_1.addDaysYmd)(prodDate, days) || null;
                }
                if (prodDate && expDate && expDate < prodDate) {
                    const p = await this.db.one('SELECT name FROM product WHERE id=?', [l.productId]);
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `商品「${p?.name ?? '#' + l.productId}」的有效期至（${expDate}）不能早于生产日期（${prodDate}）`);
                }
                const costPrice = l.qty.gt(0)
                    ? l.amount.add(fees[i]).div(l.qty).toDecimalPlaces(4)
                    : new decimal_js_1.default(0);
                const lineAmount = l.amount.add(fees[i]).toDecimalPlaces(2);
                const w = lineW[i];
                await tx.insert('purchase_receipt_item', {
                    gross_qty: w.gross.toDecimalPlaces(3).toString(),
                    tare_weight: w.tare.toDecimalPlaces(3).toString(),
                    net_weight: w.net.toDecimalPlaces(3).toString(),
                    receipt_id: receiptId, store_id: storeId, product_id: l.productId,
                    qty: l.qty.toString(), price: l.price.toString(), amount: l.amount.toString(),
                    fee_amount: fees[i].toString(), cost_price: costPrice.toString(),
                    tax_rate: src.taxRate != null && src.taxRate !== '' ? Number(src.taxRate) : 0,
                    retail_price: src.retailPrice != null && src.retailPrice !== '' ? Number(src.retailPrice) : l.salePrice,
                    member_price: src.memberPrice != null && src.memberPrice !== '' ? Number(src.memberPrice) : l.memberPrice,
                    special_price: src.specialPrice != null && src.specialPrice !== '' ? Number(src.specialPrice) : 0,
                    package_id: l.packageId, package_name: l.packageName,
                    package_factor: l.packageFactor, qty_pkg: l.qtyPkg ? l.qtyPkg.toString() : null,
                    batch_no: src.batchNo ?? null,
                    production_date: prodDate, expire_date: expDate,
                });
                stockLines.push({ productId: l.productId, qty: l.qty, price: costPrice, amount: lineAmount });
            }
            if (autoAudit) {
                await this.postReceiptAccounting(tx, {
                    storeId, receiptId, receiptNo, supplierId, warehouseId,
                    orderNo: orderNo || null, payFinal, totalAmount,
                }, stockLines);
            }
            if (orderNo) {
                const po = await tx.one('SELECT * FROM purchase_order WHERE store_id=? AND order_no=? FOR UPDATE', [storeId, orderNo]);
                if (po) {
                    if (Number(po.status) === 4)
                        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '采购单已取消，不能入库');
                    if (Number(po.status) === 3) {
                        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该采购单已全部入库，请勿重复入库');
                    }
                    const poItems = await tx.query('SELECT * FROM purchase_order_item WHERE order_id=? ORDER BY id', [Number(po.id)]);
                    const pendingQty = await this.pendingReceiptQtyByProduct(tx, storeId, orderNo, receiptId);
                    for (const l of lines) {
                        const remainQty = poItems
                            .filter((p) => Number(p.product_id) === Number(l.productId))
                            .reduce((s, p) => s.add(new decimal_js_1.default(p.qty).sub(p.received_qty ?? 0)), new decimal_js_1.default(0));
                        const occupied = pendingQty.get(Number(l.productId)) ?? new decimal_js_1.default(0);
                        if (l.qty.gt(remainQty.sub(occupied).add('0.0005'))) {
                            const p = await tx.one('SELECT name FROM product WHERE id=?', [l.productId]);
                            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `商品「${p?.name ?? '#' + l.productId}」入库数量超出采购单剩余（剩余 ${remainQty.sub(occupied).toString()}），请核对`);
                        }
                    }
                }
            }
            await this.refreshStoreSupplier(tx, storeId, lines.map((l) => l.productId));
            return receiptId;
        });
        return this.purchaseReceiptDetail(id);
    }
    async pendingReceiptQtyByProduct(tx, storeId, orderNo, excludeReceiptId = 0) {
        const rows = await tx.query(`SELECT i.product_id, IFNULL(SUM(i.qty),0) qty
         FROM purchase_receipt r JOIN purchase_receipt_item i ON i.receipt_id=r.id
        WHERE r.store_id=? AND r.order_no=? AND IFNULL(r.void_status,0)=0
          AND IFNULL(r.stock_posted,1)=0 AND r.id<>?
        GROUP BY i.product_id`, [storeId, orderNo, Number(excludeReceiptId) || 0]);
        const map = new Map();
        for (const r of rows)
            map.set(Number(r.product_id), new decimal_js_1.default(r.qty ?? 0));
        return map;
    }
    async postReceiptAccounting(tx, p, items) {
        const { storeId, receiptId, receiptNo } = p;
        const detailRows = await tx.query(`SELECT id, product_id, batch_no, production_date, expire_date
         FROM purchase_receipt_item WHERE receipt_id=? ORDER BY id`, [receiptId]);
        const rowsByProduct = new Map();
        for (const r of detailRows) {
            const k = Number(r.product_id);
            const list = rowsByProduct.get(k) ?? [];
            list.push(r);
            rowsByProduct.set(k, list);
        }
        const method = await this.batch.method(tx);
        const lines = [];
        let lineNo = 0;
        for (const it of items) {
            lineNo += 1;
            const dr = (rowsByProduct.get(Number(it.productId)) ?? []).shift();
            const autoNo = this.batch.batchNoOf(receiptNo, lineNo);
            await this.applyStockChange(tx, storeId, p.warehouseId, it.productId, it.qty, it.price, {
                batchNo: dr?.batch_no ? String(dr.batch_no) : autoNo,
                productionDate: dr?.production_date ? (0, datetime_1.ymd)(dr.production_date) : null,
                expireDate: dr?.expire_date ? (0, datetime_1.ymd)(dr.expire_date) : null,
                sourceType: 1, sourceNo: receiptNo, lineNo,
            });
            const managedNow = await this.batch.managed(tx, Number(it.productId), method);
            lines.push({ ...it, batchNo: managedNow ? (dr?.batch_no ? String(dr.batch_no) : autoNo) : undefined });
        }
        await this.insertStockChange(tx, storeId, p.warehouseId, 'RK', 1, receiptNo, lines);
        if (p.payFinal.gt(0) && p.supplierId) {
            await this.applySettleLedger(tx, storeId, 1, p.supplierId, 1, p.payFinal, receiptNo, '采购入库');
        }
        if (p.orderNo) {
            const po = await tx.one('SELECT * FROM purchase_order WHERE store_id=? AND order_no=? FOR UPDATE', [storeId, p.orderNo]);
            if (po) {
                if (Number(po.status) === 4)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '采购单已取消，不能记账入库');
                const poItems = await tx.query('SELECT * FROM purchase_order_item WHERE order_id=? ORDER BY id', [Number(po.id)]);
                for (const it of items) {
                    const remainQty = poItems
                        .filter((x) => Number(x.product_id) === Number(it.productId))
                        .reduce((s, x) => s.add(new decimal_js_1.default(x.qty).sub(x.received_qty ?? 0)), new decimal_js_1.default(0));
                    if (it.qty.gt(remainQty.add('0.0005'))) {
                        const pr = await tx.one('SELECT name FROM product WHERE id=?', [it.productId]);
                        throw new result_1.BizException(result_1.Code.PARAM_ERROR, `商品「${pr?.name ?? '#' + it.productId}」入库数量超出采购单剩余（剩余 ${remainQty.toString()}），请核对`);
                    }
                }
                for (const it of items) {
                    let left = it.qty;
                    for (const x of poItems) {
                        if (left.lte(0))
                            break;
                        if (Number(x.product_id) !== Number(it.productId))
                            continue;
                        const remain = new decimal_js_1.default(x.qty).sub(x.received_qty ?? 0);
                        if (remain.lte(0))
                            continue;
                        const take = decimal_js_1.default.min(remain, left);
                        x.received_qty = new decimal_js_1.default(x.received_qty ?? 0).add(take).toString();
                        left = left.minus(take);
                        await tx.update('purchase_order_item', Number(x.id), { received_qty: x.received_qty });
                    }
                }
                const allReceived = poItems.every((x) => new decimal_js_1.default(x.received_qty ?? 0).gte(new decimal_js_1.default(x.qty)));
                const received = new decimal_js_1.default(po.received_amount ?? 0).add(p.totalAmount).toDecimalPlaces(2);
                await tx.update('purchase_order', Number(po.id), {
                    received_amount: received.toString(),
                    status: allReceived ? 3 : 2,
                });
            }
        }
        await tx.execute('UPDATE purchase_receipt SET stock_posted=1 WHERE id=? AND store_id=?', [receiptId, storeId]);
    }
    async refreshStoreSupplier(db, storeId, productIds) {
        const ids = Array.from(new Set((productIds || []).map((n) => Number(n)).filter((n) => n > 0)));
        if (!ids.length || !(Number(storeId) > 0))
            return;
        for (const pid of ids) {
            const agg = await db.one(`SELECT COUNT(DISTINCT r.id) times, IFNULL(SUM(i.qty),0) qty
         FROM purchase_receipt r JOIN purchase_receipt_item i ON i.receipt_id=r.id
         WHERE r.store_id=? AND i.product_id=? AND IFNULL(r.void_status,0)=0
           AND IFNULL(r.stock_posted,1)=1`, [storeId, pid]);
            const times = Number(agg?.times || 0);
            const cur = await db.one('SELECT id, manual FROM product_store_supplier WHERE product_id=? AND store_id=?', [pid, storeId]);
            if (!times) {
                if (cur && Number(cur.manual) === 1) {
                    await db.execute('UPDATE product_store_supplier SET in_times=0, in_qty=0, last_receipt_no=NULL, last_receipt_at=NULL, updated_at=NOW() WHERE id=?', [cur.id]);
                }
                else if (cur) {
                    await db.execute('DELETE FROM product_store_supplier WHERE id=?', [cur.id]);
                }
                continue;
            }
            const last = await db.one(`SELECT r.receipt_no, r.receive_date, r.supplier_id
         FROM purchase_receipt r JOIN purchase_receipt_item i ON i.receipt_id=r.id
         WHERE r.store_id=? AND i.product_id=? AND IFNULL(r.void_status,0)=0
           AND IFNULL(r.stock_posted,1)=1
         ORDER BY r.receive_date DESC, r.id DESC LIMIT 1`, [storeId, pid]);
            const lastSupplierId = Number(last?.supplier_id || 0);
            const stats = {
                in_times: times,
                in_qty: String(agg?.qty ?? 0),
                last_receipt_no: last?.receipt_no ?? null,
                last_receipt_at: last?.receive_date ?? null,
                updated_at: new Date(),
            };
            if (cur) {
                await db.update('product_store_supplier', Number(cur.id), Number(cur.manual) === 1 ? stats : { ...stats, ...(lastSupplierId > 0 ? { supplier_id: lastSupplierId } : {}) });
            }
            else if (lastSupplierId > 0) {
                await db.insert('product_store_supplier', {
                    product_id: pid, store_id: storeId, supplier_id: lastSupplierId, manual: 0, ...stats,
                });
            }
        }
    }
    async inventoryQty(warehouseId, productId) {
        const storeId = (0, context_1.currentStoreId)();
        if (!warehouseId || !productId)
            return { qty: 0 };
        const r = await this.db.one('SELECT IFNULL(SUM(quantity),0) q FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?', [storeId, warehouseId, productId]);
        return { qty: Number(r?.q ?? 0) };
    }
    async auditPurchaseReceipts(ids) {
        const storeId = (0, context_1.currentStoreId)();
        const list = (ids || []).map((x) => Number(x)).filter((x) => x > 0);
        if (!list.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先勾选要审核的单据');
        const name = (0, context_1.currentUser)().realName || (0, context_1.currentUser)().username || '';
        let audited = 0;
        const skips = [];
        for (const id of list) {
            const r = await this.db.one('SELECT * FROM purchase_receipt WHERE id=? AND (?=0 OR store_id=?)', [id, storeId, storeId]);
            if (!r) {
                skips.push({ id, reason: '单据不存在或不属于本门店' });
                continue;
            }
            if (Number(r.void_status ?? 0) === 1) {
                skips.push({ id, no: r.receipt_no, reason: '已作废' });
                continue;
            }
            if (Number(r.status) === 2) {
                skips.push({ id, no: r.receipt_no, reason: '已审核' });
                continue;
            }
            const rid = Number(r.store_id);
            if (Number(r.stock_posted ?? 1) === 0) {
                const items = await this.db.query('SELECT * FROM purchase_receipt_item WHERE receipt_id=? ORDER BY id', [id]);
                const payFinal = new decimal_js_1.default(r.total_amount ?? 0)
                    .add(r.purchase_fee ?? 0).sub(r.round_off ?? 0).toDecimalPlaces(2);
                await this.db.transaction(async (tx) => {
                    await this.postReceiptAccounting(tx, {
                        storeId: rid, receiptId: id, receiptNo: String(r.receipt_no), supplierId: Number(r.supplier_id ?? 0),
                        warehouseId: Number(r.warehouse_id), orderNo: r.order_no ?? null,
                        payFinal, totalAmount: new decimal_js_1.default(r.total_amount ?? 0),
                    }, items.map((it) => ({
                        productId: Number(it.product_id),
                        qty: new decimal_js_1.default(it.qty ?? 0),
                        price: new decimal_js_1.default(it.cost_price ?? it.price ?? 0),
                        amount: new decimal_js_1.default(it.amount ?? 0).add(it.fee_amount ?? 0),
                    })));
                    await tx.execute('UPDATE purchase_receipt SET status=2, audit_by=?, audit_by_id=?, audit_at=NOW() WHERE id=? AND store_id=?', [name, (0, context_1.currentUser)().userId, id, rid]);
                    await this.refreshStoreSupplier(tx, rid, items.map((it) => Number(it.product_id)));
                });
            }
            else {
                await this.db.execute('UPDATE purchase_receipt SET status=2, audit_by=?, audit_by_id=?, audit_at=NOW() WHERE id=? AND store_id=?', [name, (0, context_1.currentUser)().userId, id, rid]);
            }
            audited += 1;
        }
        return { audited, skipped: skips.length, skips };
    }
    async writeOpLog(operation, target, params) {
        try {
            const u = (0, context_1.currentUser)();
            await this.db.insert('sys_operation_log', {
                store_id: (0, context_1.currentStoreId)(),
                user_id: u.userId ?? null,
                module: '采购管理',
                operation: `${operation} ${target || ''}`.trim().slice(0, 190),
                method: 'POST',
                params: params === undefined ? null : JSON.stringify(params).slice(0, 60000),
                success: 1,
                cost_ms: 0,
                created_at: new Date(),
            });
        }
        catch {
        }
    }
    async unauditPurchaseReceipt(id) {
        (0, context_1.requirePerm)('purchase:receive:unaudit', '入库单反审核');
        const storeId0 = (0, context_1.currentStoreId)();
        const r = await this.db.one('SELECT * FROM purchase_receipt WHERE id=? AND (?=0 OR store_id=?)', [id, storeId0, storeId0]);
        if (!r)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '入库单不存在');
        const storeId = Number(r.store_id) || storeId0;
        if (Number(r.void_status ?? 0) === 1)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '单据已作废，不能反审核');
        if (Number(r.status) !== 2)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '单据未审核，无需反审核');
        if (Number(r.settle_status ?? 0) > 0) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '单据已进入结算，不能反审核；请先在结算管理取消结算');
        }
        if (Number(r.reconcile_status ?? 0) > 0) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '单据已对账，不能反审核；请先取消对账');
        }
        const posted = Number(r.stock_posted ?? 1) === 1;
        const items = await this.db.query('SELECT * FROM purchase_receipt_item WHERE receipt_id=? ORDER BY id', [id]);
        if (posted) {
            for (const it of items) {
                const inv = await this.db.one('SELECT available_quantity FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?', [storeId, Number(r.warehouse_id), Number(it.product_id)]);
                if (!inv || new decimal_js_1.default(inv.available_quantity ?? 0).lt(new decimal_js_1.default(it.qty))) {
                    const p = await this.db.one('SELECT name FROM product WHERE id=?', [Number(it.product_id)]);
                    throw new result_1.BizException(result_1.Code.STOCK_NOT_ENOUGH, `${p?.name ?? '商品'} 这批货已出库，库存不足，不能反审核；如需退货请走采购退货单`);
                }
            }
        }
        const payFinal = new decimal_js_1.default(r.total_amount ?? 0)
            .add(r.purchase_fee ?? 0).sub(r.round_off ?? 0).toDecimalPlaces(2);
        await this.db.transaction(async (tx) => {
            if (posted) {
                for (const it of items) {
                    await this.applyStockChange(tx, storeId, Number(r.warehouse_id), Number(it.product_id), new decimal_js_1.default(it.qty).neg(), new decimal_js_1.default(it.cost_price ?? it.price ?? 0));
                }
                await this.reverseStockChange(tx, storeId, r.receipt_no, 1);
                if (payFinal.gt(0) && r.supplier_id) {
                    await this.applySettleLedger(tx, storeId, 1, Number(r.supplier_id), 2, payFinal.neg(), r.receipt_no, '入库单反审核冲回');
                }
                if (r.order_no)
                    await this.revertPurchaseOrderReceipt(tx, storeId, r.order_no, items, r.total_amount);
            }
            await tx.execute(`UPDATE purchase_receipt SET status=1, stock_posted=0,
           audit_by=NULL, audit_by_id=NULL, audit_at=NULL WHERE id=? AND store_id=?`, [id, storeId]);
            await this.refreshStoreSupplier(tx, storeId, items.map((it) => Number(it.product_id)));
        });
        await this.writeOpLog('反审核采购入库单', r.receipt_no, { id, reversed: posted });
        return { id, status: 1, reversed: posted };
    }
    async voidPurchaseReceipt(id, reason) {
        (0, context_1.requirePerm)('purchase:receive:void', '入库单作废');
        const storeId0 = (0, context_1.currentStoreId)();
        const r = await this.db.one('SELECT * FROM purchase_receipt WHERE id=? AND (?=0 OR store_id=?)', [id, storeId0, storeId0]);
        if (!r)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '入库单不存在');
        const storeId = Number(r.store_id) || storeId0;
        if (Number(r.void_status ?? 0) === 1)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '单据已作废，请勿重复操作');
        if (Number(r.status) === 2)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '已审核单据不能直接作废，请先反审核');
        if (Number(r.settle_status ?? 0) > 0)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '单据已进入结算，不能作废');
        if (Number(r.reconcile_status ?? 0) > 0)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '单据已对账，不能作废');
        const items = await this.db.query('SELECT * FROM purchase_receipt_item WHERE receipt_id=?', [id]);
        const posted = Number(r.stock_posted ?? 1) === 1;
        if (posted) {
            for (const it of items) {
                const inv = await this.db.one('SELECT available_quantity FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?', [storeId, Number(r.warehouse_id), Number(it.product_id)]);
                if (!inv || new decimal_js_1.default(inv.available_quantity ?? 0).lt(new decimal_js_1.default(it.qty))) {
                    const p = await this.db.one('SELECT name FROM product WHERE id=?', [Number(it.product_id)]);
                    throw new result_1.BizException(result_1.Code.STOCK_NOT_ENOUGH, `${p?.name ?? '商品'} 已出库，库存不足，不能作废该入库单`);
                }
            }
        }
        const payFinal = new decimal_js_1.default(r.total_amount ?? 0)
            .add(r.purchase_fee ?? 0).sub(r.round_off ?? 0).toDecimalPlaces(2);
        await this.db.transaction(async (tx) => {
            if (posted) {
                for (const it of items) {
                    await this.applyStockChange(tx, storeId, Number(r.warehouse_id), Number(it.product_id), new decimal_js_1.default(it.qty).neg(), new decimal_js_1.default(it.cost_price ?? it.price ?? 0));
                }
                await this.reverseStockChange(tx, storeId, r.receipt_no, 1);
                if (payFinal.gt(0) && r.supplier_id) {
                    await this.applySettleLedger(tx, storeId, 1, Number(r.supplier_id), 2, payFinal.neg(), r.receipt_no, '入库单作废冲回');
                }
                if (r.order_no)
                    await this.revertPurchaseOrderReceipt(tx, storeId, r.order_no, items, r.total_amount);
            }
            await tx.execute('UPDATE purchase_receipt SET void_status=1, status=5, stock_posted=0, remark=CONCAT(IFNULL(remark,\'\'), ?) WHERE id=? AND store_id=?', [` [作废${reason ? '：' + reason : ''}]`, id, storeId]);
            await this.refreshStoreSupplier(tx, storeId, items.map((it) => Number(it.product_id)));
        });
        await this.writeOpLog('作废采购入库单', r.receipt_no, { id, reason });
        return { id, voidStatus: 1 };
    }
    async voidPurchaseReturn(id, reason) {
        (0, context_1.requirePerm)('purchase:return:void', '退货单作废');
        const storeId0 = (0, context_1.currentStoreId)();
        const r = await this.db.one('SELECT * FROM purchase_return WHERE id=? AND (?=0 OR store_id=?)', [id, storeId0, storeId0]);
        if (!r)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '退货单不存在');
        const storeId = Number(r.store_id) || storeId0;
        if (Number(r.void_status ?? 0) === 1)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '单据已作废，请勿重复操作');
        if (Number(r.status) === 2)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '已审核单据不能直接作废，请先反审核');
        const posted = Number(r.stock_posted ?? 1) === 1;
        const items = await this.db.query('SELECT * FROM purchase_return_item WHERE return_id=?', [id]);
        const wh = Number(r.warehouse_id ?? 0) || await this.defaultWarehouseId(this.db, storeId);
        await this.db.transaction(async (tx) => {
            if (posted) {
                for (const it of items) {
                    await this.applyStockChange(tx, storeId, wh, Number(it.product_id), new decimal_js_1.default(it.qty), new decimal_js_1.default(it.cost_price ?? it.price ?? 0));
                }
                await this.reverseStockChange(tx, storeId, r.return_no, 2);
                if (r.supplier_id) {
                    await this.applySettleLedger(tx, storeId, 1, Number(r.supplier_id), 1, new decimal_js_1.default(r.total_amount ?? 0), r.return_no, '退货单作废冲回');
                }
            }
            await tx.execute('UPDATE purchase_return SET void_status=1, remark=CONCAT(IFNULL(remark,\'\'), ?) WHERE id=? AND store_id=?', [` [作废${reason ? '：' + reason : ''}]`, id, storeId]);
        });
        await this.writeOpLog('作废采购退货单', r.return_no, { id, reason, reversed: posted });
        return { id, voidStatus: 1 };
    }
    async reverseStockChange(tx, storeId, relatedNo, type) {
        const order = await tx.one(`SELECT * FROM stock_change_order WHERE store_id=? AND related_no=? AND type=?
       ORDER BY id DESC LIMIT 1`, [storeId, relatedNo, type]);
        if (!order)
            return;
        const items = await tx.query('SELECT * FROM stock_change_item WHERE change_id=?', [order.id]);
        const lines = items.map((i) => ({
            productId: Number(i.product_id),
            qty: new decimal_js_1.default(i.qty ?? 0).neg(),
            price: new decimal_js_1.default(i.cost_price ?? 0),
            amount: new decimal_js_1.default(i.amount ?? 0).neg(),
        }));
        if (!lines.length)
            return;
        await this.insertStockChange(tx, storeId, Number(order.warehouse_id), 'HZ', type, relatedNo, lines);
    }
    async revertPurchaseOrderReceipt(tx, storeId, orderNo, items, receiptAmount) {
        const po = await tx.one('SELECT * FROM purchase_order WHERE store_id=? AND order_no=? FOR UPDATE', [storeId, orderNo]);
        if (!po)
            return;
        const poItems = await tx.query('SELECT * FROM purchase_order_item WHERE order_id=? ORDER BY id', [Number(po.id)]);
        for (const it of items) {
            let left = new decimal_js_1.default(it.qty);
            for (const p of poItems) {
                if (left.lte(0))
                    break;
                if (Number(p.product_id) !== Number(it.product_id))
                    continue;
                const cur = new decimal_js_1.default(p.received_qty ?? 0);
                if (cur.lte(0))
                    continue;
                const back = decimal_js_1.default.min(cur, left);
                p.received_qty = cur.sub(back).toString();
                left = left.minus(back);
                await tx.update('purchase_order_item', Number(p.id), { received_qty: p.received_qty });
            }
        }
        const rest = new decimal_js_1.default(po.received_amount ?? 0).sub(new decimal_js_1.default(receiptAmount ?? 0));
        const fixed = rest.lt(0) ? new decimal_js_1.default(0) : rest;
        const anyReceived = poItems.some((p) => new decimal_js_1.default(p.received_qty ?? 0).gt(0));
        await tx.update('purchase_order', Number(po.id), {
            received_amount: fixed.toDecimalPlaces(2).toString(),
            status: anyReceived ? 2 : 1,
        });
    }
    async exportPurchaseReceipts(f = {}) {
        const data = await this.listPurchaseReceipts(f, 1, 5000);
        const head = ['单据编号', '审核状态', '供应商编码', '供应商', '收货仓', '制单人', '制单日期',
            '收货日期', '采购费用', '分摊模式', '单据金额', '实际金额', '审核人', '审核日期', '备注'];
        const modeText = (m) => (m === 1 ? '按金额分摊' : (m === 2 ? '按数量分摊' : '不分摊'));
        const rows = data.records.map((r) => [
            r.receiptNo, r.status === 2 ? '已审核' : '未审核', r.supplierCode, r.supplierName,
            r.warehouseName, r.operatorName, this.dateTimeText(r.createdAt), r.receiveDate,
            Number(r.purchaseFee || 0).toFixed(2), modeText(r.feeShareMode),
            Number(r.totalAmount || 0).toFixed(2),
            Number(r.payable ?? 0).toFixed(2),
            r.auditBy, r.auditAt ? this.dateTimeText(r.auditAt) : '', r.remark,
        ]);
        const csv = '\uFEFF' + [head, ...rows]
            .map((row) => row.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
            .join('\r\n');
        return csv;
    }
    dateTimeText(v) {
        if (!v)
            return '';
        const d = v instanceof Date ? v : new Date(v);
        if (Number.isNaN(d.getTime()))
            return String(v).replace('T', ' ').slice(0, 19);
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }
    async deletePurchaseReceipt(id) {
        const storeId = (0, context_1.currentStoreId)();
        const r = await this.db.one('SELECT * FROM purchase_receipt WHERE id=? AND store_id=?', [id, storeId]);
        if (!r)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '入库单不存在');
        if (Number(r.status) === 2) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '单据已审核，不能删除；如需删除请先反审核');
        }
        if (Number(r.void_status ?? 0) === 1) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '单据已作废，不能重复操作');
        }
        await this.assertWarehouseUnlocked(this.db, storeId, Number(r.warehouse_id));
        const items = await this.db.query('SELECT * FROM purchase_receipt_item WHERE receipt_id=?', [id]);
        for (const it of items) {
            const inv = await this.db.one('SELECT quantity, available_quantity FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?', [storeId, Number(r.warehouse_id), Number(it.product_id)]);
            if (!inv || new decimal_js_1.default(inv.available_quantity ?? 0).lt(new decimal_js_1.default(it.qty))) {
                const p = await this.db.one('SELECT name FROM product WHERE id=?', [Number(it.product_id)]);
                throw new result_1.BizException(result_1.Code.STOCK_NOT_ENOUGH, `${p?.name ?? '商品'} 已出库，库存不足，不能删除该入库单`);
            }
        }
        await this.db.transaction(async (tx) => {
            for (const it of items) {
                await this.applyStockChange(tx, storeId, Number(r.warehouse_id), Number(it.product_id), new decimal_js_1.default(it.qty).neg(), new decimal_js_1.default(it.cost_price ?? it.price ?? 0));
            }
            await tx.execute('DELETE FROM purchase_receipt_item WHERE receipt_id=?', [id]);
            await tx.execute('DELETE FROM purchase_receipt WHERE id=?', [id]);
            await tx.execute('DELETE FROM stock_change_item WHERE change_id IN (SELECT id FROM stock_change_order WHERE related_no=? AND type=1)', [r.receipt_no]);
            await tx.execute('DELETE FROM stock_change_order WHERE related_no=? AND type=1', [r.receipt_no]);
            await tx.execute('DELETE FROM settle_ledger WHERE related_no=? AND change_type=1', [r.receipt_no]);
            await this.refreshStoreSupplier(tx, storeId, items.map((it) => Number(it.product_id)));
            if (r.order_no) {
                const po = await tx.one('SELECT * FROM purchase_order WHERE store_id=? AND order_no=? FOR UPDATE', [storeId, r.order_no]);
                if (po) {
                    const poItems = await tx.query('SELECT * FROM purchase_order_item WHERE order_id=? ORDER BY id', [Number(po.id)]);
                    for (const it of items) {
                        let left = new decimal_js_1.default(it.qty);
                        for (const p of poItems) {
                            if (left.lte(0))
                                break;
                            if (Number(p.product_id) !== Number(it.product_id))
                                continue;
                            const cur = new decimal_js_1.default(p.received_qty ?? 0);
                            if (cur.lte(0))
                                continue;
                            const back = decimal_js_1.default.min(cur, left);
                            p.received_qty = cur.sub(back).toString();
                            left = left.minus(back);
                            await tx.update('purchase_order_item', Number(p.id), { received_qty: p.received_qty });
                        }
                    }
                    const rest = new decimal_js_1.default(po.received_amount ?? 0).sub(new decimal_js_1.default(r.total_amount ?? 0));
                    const fixed = rest.lt(0) ? new decimal_js_1.default(0) : rest;
                    const anyReceived = poItems.some((p) => new decimal_js_1.default(p.received_qty ?? 0).gt(0));
                    await tx.update('purchase_order', Number(po.id), {
                        received_amount: fixed.toDecimalPlaces(2).toString(),
                        status: anyReceived ? 2 : 1,
                    });
                }
            }
        });
        return { id };
    }
    returnVO(r) {
        return {
            id: r.id, returnNo: r.return_no, supplierId: r.supplier_id ?? null,
            supplierName: r.supplier_name ?? '', supplierCode: r.supplier_code ?? '',
            supplierPhone: r.supplier_phone ?? '', supplierAddress: r.supplier_address ?? '',
            relatedNo: r.related_no ?? '',
            warehouseId: Number(r.warehouse_id ?? 0),
            warehouseName: r.warehouse_name ?? '', warehouseCode: r.warehouse_code ?? '',
            returnDate: (0, datetime_1.ymd)(r.return_date) || (0, datetime_1.ymd)(r.created_at),
            totalQty: Number(r.total_qty ?? 0), totalAmount: Number(r.total_amount ?? 0),
            buyer: r.buyer ?? '', validityNo: r.validity_no ?? '',
            operatorName: r.operator_name ?? '', operatorCode: r.operator_code ?? '',
            storeName: r.store_name ?? '', storeCode: r.store_code ?? '',
            createdAt: r.created_at,
            auditBy: r.audit_name || r.audit_by || '', auditByCode: r.audit_code ?? '',
            auditAt: r.audit_at ?? null,
            status: Number(r.status ?? 1), statusText: Number(r.status) === 2 ? '已生效' : '待审核',
            stockPosted: Number(r.stock_posted ?? 1),
            voidStatus: Number(r.void_status ?? 0),
            printCount: Number(r.print_count ?? 0),
            grossWeight: Number(r.gross_weight ?? 0), tareWeight: Number(r.tare_weight ?? 0),
            netWeight: Math.max(0, Number((Number(r.gross_weight ?? 0) - Number(r.tare_weight ?? 0)).toFixed(3))),
            itemCount: r.item_count != null ? Number(r.item_count) : undefined,
            remark: r.remark ?? '',
        };
    }
    async listPurchaseReturns(f = {}, page = 1, size = 20) {
        const storeId = (0, context_1.currentStoreId)();
        const allStores = !!(0, context_1.currentUser)().isHeadquarters && !storeId;
        const where = [allStores ? '1=1' : 'pr.store_id=?'];
        const params = allStores ? [] : [storeId];
        const like = (v) => `%${String(v).trim()}%`;
        const itemExists = (cond) => `EXISTS(SELECT 1 FROM purchase_return_item pi JOIN product p ON p.id=pi.product_id
              WHERE pi.return_id=pr.id AND (${cond}))`;
        if (f.keyword) {
            where.push(`(pr.return_no LIKE ? OR pr.related_no LIKE ? OR s.name LIKE ? OR ${itemExists('p.name LIKE ? OR p.barcode LIKE ? OR p.sku LIKE ?')})`);
            const kw = like(f.keyword);
            params.push(kw, kw, kw, kw, kw, kw);
        }
        if (f.returnNo) {
            where.push('pr.return_no LIKE ?');
            params.push(like(f.returnNo));
        }
        if (f.relatedNo) {
            where.push('pr.related_no LIKE ?');
            params.push(like(f.relatedNo));
        }
        if (f.barcode) {
            where.push(itemExists('p.barcode LIKE ? OR p.sku LIKE ?'));
            params.push(like(f.barcode), like(f.barcode));
        }
        if (f.productName) {
            where.push(itemExists('p.name LIKE ?'));
            params.push(like(f.productName));
        }
        if (f.supplierId) {
            where.push('pr.supplier_id=?');
            params.push(Number(f.supplierId));
        }
        if (f.supplierName) {
            where.push('s.name LIKE ?');
            params.push(like(f.supplierName));
        }
        if (f.warehouseId) {
            where.push('pr.warehouse_id=?');
            params.push(Number(f.warehouseId));
        }
        const dateCol = f.dateMode === 'audit' ? 'pr.audit_at'
            : (f.dateMode === 'create' ? 'pr.created_at' : 'pr.return_date');
        if (f.dateFrom) {
            where.push(`${dateCol}>=?`);
            params.push(f.dateFrom);
        }
        if (f.dateTo) {
            where.push(`${dateCol}<DATE_ADD(?, INTERVAL 1 DAY)`);
            params.push(f.dateTo);
        }
        if (f.operator) {
            where.push('(op.real_name LIKE ? OR op.username LIKE ?)');
            params.push(like(f.operator), like(f.operator));
        }
        if (f.auditBy) {
            where.push('(au.real_name LIKE ? OR pr.audit_by LIKE ?)');
            params.push(like(f.auditBy), like(f.auditBy));
        }
        if (f.auditStatus === '1' || Number(f.auditStatus) === 1)
            where.push('pr.audit_at IS NULL');
        if (f.auditStatus === '2' || Number(f.auditStatus) === 2)
            where.push('pr.audit_at IS NOT NULL');
        if (f.remark) {
            where.push('pr.remark LIKE ?');
            params.push(like(f.remark));
        }
        if (f.voidStatus === '1' || Number(f.voidStatus) === 1)
            where.push('IFNULL(pr.void_status,0)=1');
        if (f.voidStatus === '0' || Number(f.voidStatus) === 0)
            where.push('IFNULL(pr.void_status,0)=0');
        if (f.minAmount !== undefined && f.minAmount !== null && f.minAmount !== '') {
            where.push('pr.total_amount>=?');
            params.push(Number(f.minAmount));
        }
        if (f.maxAmount !== undefined && f.maxAmount !== null && f.maxAmount !== '') {
            where.push('pr.total_amount<=?');
            params.push(Number(f.maxAmount));
        }
        const w = where.join(' AND ');
        const from = `FROM purchase_return pr
      LEFT JOIN supplier s ON s.id=pr.supplier_id
      LEFT JOIN warehouse w ON w.id=pr.warehouse_id
      LEFT JOIN sys_user op ON op.id=pr.operator_id
      LEFT JOIN sys_user au ON au.id=pr.audit_by_id`;
        const sum = await this.db.one(`SELECT COUNT(*) c, IFNULL(SUM(pr.total_amount),0) amount, IFNULL(SUM(pr.total_qty),0) qty ${from} WHERE ${w}`, params);
        const rows = await this.db.query(`SELECT pr.*, s.name supplier_name, s.code supplier_code, s.phone supplier_phone, s.address supplier_address,
              w.name warehouse_name, w.code warehouse_code,
              op.real_name operator_name, op.username operator_code,
              au.real_name audit_name, au.username audit_code,
              (SELECT COUNT(*) FROM purchase_return_item pi WHERE pi.return_id=pr.id) item_count
       ${from} WHERE ${w} ORDER BY pr.return_date DESC, pr.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            records: rows.map((r) => this.returnVO(r)),
            total: Number(sum?.c ?? 0), page, size,
            summary: { amountSum: Number(sum?.amount ?? 0), qtySum: Number(sum?.qty ?? 0) },
        };
    }
    async purchaseReturnDetail(id) {
        const storeId = (0, context_1.currentStoreId)();
        const o = await this.db.one(`SELECT pr.*, s.name supplier_name, s.code supplier_code, s.phone supplier_phone, s.address supplier_address,
              w.name warehouse_name, w.code warehouse_code,
              op.real_name operator_name, op.username operator_code,
              au.real_name audit_name, au.username audit_code,
              st.name store_name, st.code store_code,
              (SELECT sc.change_no FROM stock_change_order sc WHERE sc.related_no=pr.return_no AND sc.type=2 ORDER BY sc.id DESC LIMIT 1) flow_no
       FROM purchase_return pr
       LEFT JOIN supplier s ON s.id=pr.supplier_id
       LEFT JOIN warehouse w ON w.id=pr.warehouse_id
       LEFT JOIN sys_user op ON op.id=pr.operator_id
       LEFT JOIN sys_user au ON au.id=pr.audit_by_id
       LEFT JOIN store st ON st.id=pr.store_id
       WHERE pr.id=? AND (?=0 OR pr.store_id=?)`, [id, storeId, storeId]);
        if (!o)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '退货单不存在');
        const items = await this.db.query(`SELECT pi.*, p.name product_name, p.sku, p.barcode, p.spec, p.attr_fresh, p.is_weigh, p.price_type, p.ext_json, u.name unit_name,
              IFNULL((SELECT SUM(si.quantity) FROM inventory si WHERE si.product_id=pi.product_id AND si.warehouse_id=?), 0) stock_qty
       FROM purchase_return_item pi
       LEFT JOIN product p ON p.id=pi.product_id
       LEFT JOIN product_unit u ON u.id=p.unit_id
       WHERE pi.return_id=? ORDER BY pi.id`, [o.warehouse_id, id]);
        return {
            ...this.returnVO(o),
            flowNo: o.flow_no ?? '',
            items: items.map((i) => ({
                id: i.id, productId: i.product_id, productName: i.product_name ?? `#${i.product_id}`,
                sku: i.sku ?? '', barcode: i.barcode ?? '', spec: i.spec ?? '', unitName: i.unit_name ?? '',
                qty: Number(i.qty), price: Number(i.price ?? 0), amount: Number(i.amount ?? 0),
                taxRate: Number(i.tax_rate ?? 0), costPrice: Number(i.cost_price ?? 0),
                retailPrice: Number(i.retail_price ?? 0), memberPrice: Number(i.member_price ?? 0),
                specialPrice: Number(i.special_price ?? 0),
                stockQty: Number(i.stock_qty ?? 0),
                attrFresh: Number(i.attr_fresh ?? 0),
                isWeigh: Number(i.is_weigh ?? 0),
                priceType: Number(i.price_type ?? 1),
                tareWeight: Number(i.tare_weight ?? 0),
                netWeight: i.net_weight != null ? Number(i.net_weight) : null,
                grossQty: i.gross_qty != null ? Number(i.gross_qty) : Number(i.qty),
                packageId: i.package_id ?? null, packageName: i.package_name ?? '',
                packageFactor: Number(i.package_factor ?? 1),
                qtyPkg: i.qty_pkg != null ? Number(i.qty_pkg) : null,
                productExt: i.ext_json ?? '',
            })),
        };
    }
    async createPurchaseReturn(body) {
        const storeId = (0, context_1.currentStoreId)();
        const supplierId = Number(body?.supplierId);
        if (!Number.isFinite(supplierId) || supplierId <= 0) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先选择供应商再保存退货单');
        }
        const supplier = await this.db.one('SELECT id FROM supplier WHERE id=? AND (store_id=? OR store_id=0)', [supplierId, storeId]);
        if (!supplier)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '供应商不存在');
        if (!body?.items?.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '退货明细不能为空');
        const warehouseId = Number(body?.warehouseId) || (await this.defaultWarehouseId(this.db, storeId));
        const whRow = await this.db.one('SELECT id, store_id FROM warehouse WHERE id=? AND is_deleted=0', [warehouseId]);
        if (!whRow)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '退货仓库不存在');
        if (Number(whRow.store_id) !== 0 && Number(whRow.store_id) !== storeId) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '退货仓库不属于当前门店');
        }
        await this.assertWarehouseUnlocked(this.db, storeId, warehouseId);
        const builtRet = await this.buildPurchaseLines(body.items, this.db);
        const lines = builtRet.lines;
        const lineW = this.applyLineTare(lines, body.items);
        const sumRet = this.sumLines(lines);
        const totalQty = sumRet.qty;
        const totalAmount = sumRet.amount;
        for (const l of lines) {
            const inv = await this.db.one('SELECT available_quantity FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?', [storeId, warehouseId, l.productId]);
            if (!inv || new decimal_js_1.default(inv.available_quantity ?? 0).lt(l.qty)) {
                const p = await this.db.one('SELECT name FROM product WHERE id=?', [l.productId]);
                throw new result_1.BizException(result_1.Code.STOCK_NOT_ENOUGH, `${p?.name ?? '商品'} 库存不足，无法退货`);
            }
        }
        const gross = new decimal_js_1.default(body?.grossWeight ?? 0);
        const tare = new decimal_js_1.default(body?.tareWeight ?? 0);
        if (gross.lt(0) || tare.lt(0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '毛重、皮重不能为负数');
        if (tare.gt(gross))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '皮重不能大于毛重');
        const returnDate = body?.returnDate || (0, datetime_1.todayYmd)();
        const autoAudit = !!body?.autoAudit;
        const returnNo = this.seq.orderNo(storeId, 'TH');
        const u = (0, context_1.currentUser)();
        const created = await this.db.transaction(async (tx) => {
            const id = await tx.insert('purchase_return', {
                store_id: storeId, return_no: returnNo, supplier_id: supplierId,
                related_no: body?.relatedNo ? String(body.relatedNo).trim() : null,
                warehouse_id: warehouseId, return_date: returnDate,
                total_qty: totalQty.toString(), total_amount: totalAmount.toString(),
                status: autoAudit ? 2 : 1,
                stock_posted: autoAudit ? 1 : 0,
                gross_weight: gross.toString(), tare_weight: tare.toString(),
                operator_id: u.userId, print_count: 0, created_at: new Date(),
                audit_by: autoAudit ? (u.realName || u.username || '') : null,
                audit_at: autoAudit ? new Date() : null,
                audit_by_id: autoAudit ? u.userId : null,
            });
            for (let i = 0; i < lines.length; i++) {
                const l = lines[i];
                const w = lineW[i];
                const srcLine = (body?.items || [])[i] ?? {};
                await tx.insert('purchase_return_item', {
                    return_id: id, store_id: storeId, product_id: l.productId,
                    qty: l.qty.toString(), price: l.price.toString(), amount: l.amount.toString(),
                    package_id: l.packageId, package_name: l.packageName, package_factor: l.packageFactor,
                    qty_pkg: l.qtyPkg ? l.qtyPkg.toString() : null,
                    gross_qty: w.gross.toDecimalPlaces(3).toString(),
                    tare_weight: w.tare.toDecimalPlaces(3).toString(),
                    net_weight: w.net.toDecimalPlaces(3).toString(),
                    tax_rate: String(Number(srcLine?.taxRate) || 0),
                    cost_price: l.price.toString(),
                    retail_price: String(l.salePrice ?? 0), member_price: String(l.memberPrice ?? 0),
                    special_price: '0.00',
                });
            }
            if (autoAudit) {
                await this.postReturnAccounting(tx, {
                    storeId, returnId: id, returnNo, supplierId, warehouseId, totalAmount,
                }, lines.map((l) => ({ productId: l.productId, qty: l.qty, price: l.price, amount: l.amount })));
            }
            return { id, returnNo, status: autoAudit ? 2 : 1 };
        });
        await this.writeOpLog(autoAudit ? '新建并审核采购退货单' : '新建采购退货单', created.returnNo, { id: created.id });
        return created;
    }
    async postReturnAccounting(tx, p, items) {
        for (const it of items) {
            await this.applyStockChange(tx, p.storeId, p.warehouseId, it.productId, it.qty.neg(), it.price);
        }
        await this.insertStockChange(tx, p.storeId, p.warehouseId, 'TH', 2, p.returnNo, items);
        await this.applySettleLedger(tx, p.storeId, 1, p.supplierId, 2, p.totalAmount.neg(), p.returnNo, '采购退货冲减');
        await tx.execute('UPDATE purchase_return SET stock_posted=1 WHERE id=? AND store_id=?', [p.returnId, p.storeId]);
    }
    async markPrinted(kind, id) {
        const storeId = (0, context_1.currentStoreId)();
        const table = kind === 'return' ? 'purchase_return' : 'purchase_receipt';
        const row = await this.db.one(`SELECT id, print_count FROM ${table} WHERE id=? AND store_id=?`, [id, storeId]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单据不存在');
        await this.db.execute(`UPDATE ${table} SET print_count=IFNULL(print_count,0)+1 WHERE id=? AND store_id=?`, [id, storeId]);
        return { printCount: Number(row.print_count ?? 0) + 1 };
    }
    async deletePurchaseReturn(id) {
        const storeId0 = (0, context_1.currentStoreId)();
        const row = await this.db.one('SELECT * FROM purchase_return WHERE id=? AND (?=0 OR store_id=?)', [id, storeId0, storeId0]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '采购退货单不存在');
        const storeId = Number(row.store_id) || storeId0;
        if (Number(row.status) === 2) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '退货单已生效，不能删除；如需删除请先反审核');
        }
        const items = await this.db.query('SELECT * FROM purchase_return_item WHERE return_id=?', [id]);
        const posted = Number(row.stock_posted ?? 1) === 1;
        const flow = await this.db.one('SELECT warehouse_id FROM stock_change_order WHERE related_no=? AND type=2 ORDER BY id DESC LIMIT 1', [row.return_no]);
        const warehouseId = Number(flow?.warehouse_id) || (await this.defaultWarehouseId(this.db, storeId));
        if (posted)
            await this.assertWarehouseUnlocked(this.db, storeId, warehouseId);
        await this.db.transaction(async (tx) => {
            if (posted) {
                for (const it of items) {
                    await this.applyStockChange(tx, storeId, warehouseId, Number(it.product_id), new decimal_js_1.default(it.qty), new decimal_js_1.default(it.price ?? 0));
                }
            }
            await tx.execute('DELETE FROM purchase_return_item WHERE return_id=?', [id]);
            await tx.execute('DELETE FROM purchase_return WHERE id=?', [id]);
            await tx.execute('DELETE FROM stock_change_item WHERE change_id IN (SELECT id FROM stock_change_order WHERE related_no=? AND type=2)', [row.return_no]);
            await tx.execute('DELETE FROM stock_change_order WHERE related_no=? AND type=2', [row.return_no]);
            await tx.execute('DELETE FROM settle_ledger WHERE related_no=? AND change_type=2', [row.return_no]);
        });
        return { id };
    }
    async unauditPurchaseReturn(id) {
        (0, context_1.requirePerm)('purchase:return:unaudit', '退货单反审核');
        const storeId0 = (0, context_1.currentStoreId)();
        const row = await this.db.one('SELECT * FROM purchase_return WHERE id=? AND (?=0 OR store_id=?)', [id, storeId0, storeId0]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '采购退货单不存在');
        const storeId = Number(row.store_id) || storeId0;
        if (Number(row.void_status ?? 0) === 1)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '单据已作废，不能反审核');
        if (Number(row.status) !== 2)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '退货单未审核，无需反审核');
        const posted = Number(row.stock_posted ?? 1) === 1;
        const items = await this.db.query('SELECT * FROM purchase_return_item WHERE return_id=?', [id]);
        const wh = Number(row.warehouse_id) || (await this.defaultWarehouseId(this.db, storeId));
        await this.assertWarehouseUnlocked(this.db, storeId, wh);
        await this.db.transaction(async (tx) => {
            if (posted) {
                for (const it of items) {
                    await this.applyStockChange(tx, storeId, wh, Number(it.product_id), new decimal_js_1.default(it.qty), new decimal_js_1.default(it.price ?? 0));
                }
                await this.reverseStockChange(tx, storeId, String(row.return_no), 2);
                if (Number(row.total_amount ?? 0) > 0 && row.supplier_id) {
                    await this.applySettleLedger(tx, storeId, 1, Number(row.supplier_id), 1, new decimal_js_1.default(row.total_amount ?? 0), String(row.return_no), '退货单反审核冲回');
                }
            }
            await tx.execute('UPDATE purchase_return SET status=1, stock_posted=0, audit_by=NULL, audit_at=NULL, audit_by_id=NULL WHERE id=? AND store_id=?', [id, storeId]);
        });
        await this.writeOpLog('反审核采购退货单', row.return_no, { id, reversed: posted });
        return { id, status: 1, reversed: posted };
    }
    async auditPurchaseReturn(id) {
        (0, context_1.requirePerm)('purchase:return', '采购退货单');
        const storeId = (0, context_1.currentStoreId)();
        const row = await this.db.one('SELECT * FROM purchase_return WHERE id=? AND (?=0 OR store_id=?)', [id, storeId, storeId]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '采购退货单不存在');
        if (Number(row.void_status ?? 0) === 1)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '单据已作废，不能审核');
        if (Number(row.status) === 2)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '退货单已生效，无需重复审核');
        const name = (0, context_1.currentUser)().realName || (0, context_1.currentUser)().username || '';
        const rid = Number(row.store_id);
        await this.postPendingReturn(row);
        await this.db.execute('UPDATE purchase_return SET status=2, audit_by=?, audit_at=NOW(), audit_by_id=? WHERE id=? AND store_id=?', [name, (0, context_1.currentUser)().userId, id, rid]);
        await this.writeOpLog('审核采购退货单', row.return_no, { id });
        return { id, status: 2 };
    }
    async auditPurchaseReturns(ids) {
        (0, context_1.requirePerm)('purchase:return', '采购退货单');
        const storeId = (0, context_1.currentStoreId)();
        if (!Array.isArray(ids) || !ids.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先选择要审核的单据');
        const name = (0, context_1.currentUser)().realName || (0, context_1.currentUser)().username || '';
        let count = 0;
        const skipped = [];
        const skips = [];
        for (const id of ids) {
            const row = await this.db.one('SELECT * FROM purchase_return WHERE id=? AND (?=0 OR store_id=?)', [Number(id), storeId, storeId]);
            if (!row) {
                skips.push({ id: Number(id), reason: '单据不存在或不属于本门店' });
                continue;
            }
            if (Number(row.void_status ?? 0) === 1) {
                skipped.push(row.return_no);
                skips.push({ id: Number(id), no: row.return_no, reason: '已作废' });
                continue;
            }
            if (Number(row.status) === 2) {
                skipped.push(row.return_no);
                skips.push({ id: Number(id), no: row.return_no, reason: '已审核' });
                continue;
            }
            await this.postPendingReturn(row);
            await this.db.execute('UPDATE purchase_return SET status=2, audit_by=?, audit_at=NOW(), audit_by_id=? WHERE id=? AND store_id=?', [name, (0, context_1.currentUser)().userId, Number(id), Number(row.store_id)]);
            await this.writeOpLog('审核采购退货单', row.return_no, { id: Number(id) });
            count += 1;
        }
        return { count, skipped, skips };
    }
    async postPendingReturn(row) {
        if (Number(row.stock_posted ?? 1) === 1)
            return false;
        const storeId = Number(row.store_id);
        const returnId = Number(row.id);
        const items = await this.db.query('SELECT * FROM purchase_return_item WHERE return_id=? ORDER BY id', [returnId]);
        const wh = Number(row.warehouse_id) || (await this.defaultWarehouseId(this.db, storeId));
        await this.assertWarehouseUnlocked(this.db, storeId, wh);
        for (const it of items) {
            const inv = await this.db.one('SELECT available_quantity FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?', [storeId, wh, Number(it.product_id)]);
            if (!inv || new decimal_js_1.default(inv.available_quantity ?? 0).lt(new decimal_js_1.default(it.qty))) {
                const p = await this.db.one('SELECT name FROM product WHERE id=?', [Number(it.product_id)]);
                throw new result_1.BizException(result_1.Code.STOCK_NOT_ENOUGH, `${p?.name ?? '商品'} 库存不足，无法审核这张退货单`);
            }
        }
        await this.db.transaction(async (tx) => {
            await this.postReturnAccounting(tx, {
                storeId, returnId, returnNo: String(row.return_no),
                supplierId: Number(row.supplier_id ?? 0), warehouseId: wh,
                totalAmount: new decimal_js_1.default(row.total_amount ?? 0),
            }, items.map((it) => ({
                productId: Number(it.product_id),
                qty: new decimal_js_1.default(it.qty ?? 0),
                price: new decimal_js_1.default(it.price ?? 0),
                amount: new decimal_js_1.default(it.amount ?? 0),
            })));
        });
        return true;
    }
    async exportPurchaseReturns(f = {}) {
        const data = await this.listPurchaseReturns(f, 1, 5000);
        const head = ['退货单号', '审核状态', '供应商编码', '供应商', '退货仓', '关联单号', '制单人', '制单日期',
            '退货日期', '数量合计', '单据金额', '审核人', '审核日期', '备注'];
        const rows = data.records.map((r) => [
            r.returnNo, r.status === 2 ? '已生效' : '待审核', r.supplierCode, r.supplierName,
            r.warehouseName, r.relatedNo, r.operatorName, this.dateTimeText(r.createdAt), r.returnDate,
            Number(r.totalQty || 0).toFixed(3), Number(r.totalAmount || 0).toFixed(2),
            r.auditBy, r.auditAt ? this.dateTimeText(r.auditAt) : '', r.remark,
        ]);
        const csv = '\uFEFF' + [head, ...rows]
            .map((row) => row.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
            .join('\r\n');
        return csv;
    }
    async listOtherStocks(type, f = {}, page = 1, size = 20) {
        if (![5, 6, 7].includes(Number(type))) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '缺少单据类型 type（5 入库 / 6 出库 / 7 报损）');
        }
        const user = (0, context_1.currentUser)();
        const storeId = user.isHeadquarters
            ? (Number(f.storeId) > 0 ? Number(f.storeId) : 0)
            : (0, context_1.currentStoreId)();
        const where = storeId > 0 ? ['co.store_id=?', 'co.type=?'] : ['co.type=?'];
        const params = storeId > 0 ? [storeId, type] : [type];
        if (Number(f.warehouseId) > 0) {
            where.push('co.warehouse_id=?');
            params.push(Number(f.warehouseId));
        }
        if (f.no) {
            where.push('co.change_no LIKE ?');
            params.push(`%${f.no}%`);
        }
        if (f.productName) {
            where.push('p.name LIKE ?');
            params.push(`%${f.productName}%`);
        }
        if (f.dateFrom) {
            where.push('co.created_at>=?');
            params.push(`${f.dateFrom} 00:00:00`);
        }
        if (f.dateTo) {
            where.push('co.created_at<=?');
            params.push(`${f.dateTo} 23:59:59`);
        }
        const keyword = f.keyword;
        if (keyword) {
            where.push('(co.change_no LIKE ? OR p.name LIKE ?)');
            params.push(`%${keyword}%`, `%${keyword}%`);
        }
        const w = where.join(' AND ');
        const from = `FROM stock_change_order co LEFT JOIN stock_change_item ci ON ci.change_id=co.id
      LEFT JOIN product p ON p.id=ci.product_id`;
        const total = (await this.db.one(`SELECT COUNT(DISTINCT co.id) c ${from} WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT co.*, GROUP_CONCAT(p.name) product_names, SUM(ci.qty) total_qty ${from}
       WHERE ${w} GROUP BY co.id ORDER BY co.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        const text = type === 5 ? '其他入库' : type === 6 ? '其他出库' : '报损';
        return {
            records: rows.map((r) => ({
                id: r.id, changeNo: r.change_no, type: Number(r.type), typeText: text,
                productNames: r.product_names ?? '', totalQty: Number(r.total_qty ?? 0),
                totalAmount: Number(r.total_amount ?? 0), remark: r.remark ?? undefined,
                createdAt: r.created_at,
            })),
            total, page, size,
        };
    }
    async createOtherStock(type, body) {
        const storeId = (0, context_1.currentStoreId)();
        await (0, store_policy_1.assertStoreInout)(this.db, storeId);
        const warehouseId = Number(body?.warehouseId) || await this.defaultWarehouseId(this.db, storeId);
        await this.assertWarehouseUnlocked(this.db, storeId, warehouseId);
        if (![5, 6, 7].includes(type))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单据类型不支持');
        if (!body?.items?.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '明细不能为空');
        const sign = type === 5 ? 1 : -1;
        const lines = [];
        let totalQty = new decimal_js_1.default(0);
        let totalAmount = new decimal_js_1.default(0);
        for (const it of body.items) {
            const productId = Number(it.productId);
            let qty = new decimal_js_1.default(it.qty);
            let packageName = null;
            let qtyPkg = null;
            if (it.packageId) {
                const pk = await this.db.one('SELECT id,name,factor FROM product_package WHERE id=? AND product_id=? AND status=1', [Number(it.packageId), productId]);
                if (!pk)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '所选包装不存在或不属于该商品');
                packageName = pk.name;
                qtyPkg = new decimal_js_1.default(it.qty);
                qty = new decimal_js_1.default((0, package_util_1.toBaseQty)(qtyPkg.toNumber(), Number(pk.factor)));
            }
            if (qty.lte(0))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '数量必须大于 0');
            const inv = await this.db.one('SELECT cost_price, available_quantity FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?', [storeId, warehouseId, productId]);
            if (sign < 0 && (!inv || new decimal_js_1.default(inv.available_quantity ?? 0).lt(qty))) {
                throw new result_1.BizException(result_1.Code.STOCK_NOT_ENOUGH, '商品库存不足');
            }
            const price = new decimal_js_1.default(it.price ?? inv?.cost_price ?? 0);
            const amount = qty.mul(price).toDecimalPlaces(2);
            lines.push({ productId, qty, price, amount, packageName, qtyPkg });
            totalQty = totalQty.add(qty);
            totalAmount = totalAmount.add(amount);
        }
        const changeNo = this.seq.orderNo(storeId, type === 5 ? 'QR' : type === 6 ? 'QC' : 'BS');
        return await this.db.transaction(async (tx) => {
            for (const l of lines) {
                await this.applyStockChange(tx, storeId, warehouseId, l.productId, l.qty.mul(sign), l.price);
            }
            const changeId = await tx.insert('stock_change_order', {
                store_id: storeId, change_no: changeNo, type, warehouse_id: warehouseId,
                total_qty: totalQty.toString(), total_amount: totalAmount.toString(), status: 2,
                operator_id: (0, context_1.currentUser)().userId, remark: body.remark ?? null, created_at: new Date(),
            });
            for (const l of lines) {
                await tx.insert('stock_change_item', {
                    change_id: changeId, store_id: storeId, product_id: l.productId,
                    qty: l.qty.mul(sign).toString(), cost_price: l.price.toString(), amount: l.amount.toString(), batch_no: null,
                    package_name: l.packageName, qty_pkg: l.qtyPkg ? l.qtyPkg.toString() : null,
                });
            }
            return { id: changeId, changeNo };
        });
    }
    async deleteOtherStock(id) {
        const storeId = (0, context_1.currentStoreId)();
        const row = await this.db.one('SELECT * FROM stock_change_order WHERE id=? AND store_id=?', [id, storeId]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单据不存在');
        if (![5, 6, 7].includes(Number(row.type)))
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '该单据不允许删除');
        await this.assertWarehouseUnlocked(this.db, storeId, Number(row.warehouse_id));
        await this.db.transaction(async (tx) => {
            const items = await tx.query('SELECT * FROM stock_change_item WHERE change_id=?', [id]);
            for (const it of items) {
                await this.applyStockChange(tx, storeId, Number(row.warehouse_id), Number(it.product_id), new decimal_js_1.default(it.qty).neg(), new decimal_js_1.default(it.cost_price ?? 0));
            }
            await tx.execute('DELETE FROM stock_change_item WHERE change_id=?', [id]);
            await tx.execute('DELETE FROM stock_change_order WHERE id=?', [id]);
        });
        return { id };
    }
    checkScopeText(scope, scopeName) {
        const map = { 1: '全店盘点', 2: '类别盘点', 3: '品牌盘点', 4: '供应商盘点', 5: '指定商品' };
        const base = map[Number(scope)] || '全店盘点';
        return scopeName ? `${base}（${scopeName}）` : base;
    }
    checkStatusText(status) {
        const s = Number(status);
        if (s === 2)
            return '已审核';
        if (s === 4)
            return '已作废';
        return '盘点中';
    }
    checkVO(r) {
        return {
            id: Number(r.id), checkNo: r.check_no,
            checkType: Number(r.check_type || 2),
            scope: Number(r.check_scope || 1),
            scopeId: Number(r.scope_id || 0),
            scopeName: r.scope_name || '',
            scopeText: this.checkScopeText(Number(r.check_scope || 1), r.scope_name),
            storeId: Number(r.store_id), storeName: r.store_name || '',
            warehouseId: Number(r.warehouse_id), warehouseName: r.warehouse_name || '默认仓',
            checkDate: (0, datetime_1.ymd)(r.check_date_only || r.check_date),
            itemCount: Number(r.item_count || 0),
            totalBookQty: Number(r.total_book_qty || 0),
            totalActualQty: Number(r.total_actual_qty || 0),
            diffQty: Number(r.diff_qty || 0),
            diffAmount: Number(r.diff_amount || 0),
            lockStock: Number(r.lock_stock || 0), lockText: Number(r.lock_stock) === 1 ? '锁库' : '不锁库',
            bizMode: Number(r.biz_mode || 1), bizText: Number(r.biz_mode) === 2 ? '营业中盘点' : '停业盘点',
            status: Number(r.status), statusText: this.checkStatusText(Number(r.status)),
            operatorName: r.operator_name || '',
            auditBy: r.audit_by || '',
            auditAt: r.audit_at ? ((0, datetime_1.ymdhms)(r.audit_at) || '') : '',
            remark: r.remark || '', createdAt: r.created_at,
        };
    }
    async listStockChecks(f = {}, page = 1, size = 20) {
        const user = (0, context_1.currentUser)();
        const storeId = user.isHeadquarters
            ? (Number(f.storeId) > 0 ? Number(f.storeId) : 0)
            : (0, context_1.currentStoreId)();
        const where = storeId > 0 ? ['sc.store_id=?'] : ['1=1'];
        const params = storeId > 0 ? [storeId] : [];
        if (Number(f.warehouseId) > 0) {
            where.push('sc.warehouse_id=?');
            params.push(Number(f.warehouseId));
        }
        if (Number(f.scope) > 0) {
            where.push('sc.check_scope=?');
            params.push(Number(f.scope));
        }
        if (Number(f.status) > 0) {
            where.push('sc.status=?');
            params.push(Number(f.status));
        }
        const kw = f.keyword || f.checkNo;
        if (kw) {
            where.push('(sc.check_no LIKE ? OR sc.scope_name LIKE ?)');
            params.push(`%${kw}%`, `%${kw}%`);
        }
        if (f.dateFrom) {
            where.push('COALESCE(sc.check_date_only, sc.check_date)>=?');
            params.push(f.dateFrom);
        }
        if (f.dateTo) {
            where.push('COALESCE(sc.check_date_only, sc.check_date)<DATE_ADD(?, INTERVAL 1 DAY)');
            params.push(f.dateTo);
        }
        if (f.operator) {
            where.push('sc.operator_name LIKE ?');
            params.push(`%${f.operator}%`);
        }
        if (f.auditBy) {
            where.push('sc.audit_by LIKE ?');
            params.push(`%${f.auditBy}%`);
        }
        if (f.remark) {
            where.push('sc.remark LIKE ?');
            params.push(`%${f.remark}%`);
        }
        if (Number(f.auditStatus) === 1)
            where.push('sc.status<>2');
        if (Number(f.auditStatus) === 2)
            where.push('sc.status=2');
        if (Number(f.minAmount) !== 0 && !Number.isNaN(Number(f.minAmount))) {
            where.push('sc.diff_amount>=?');
            params.push(Number(f.minAmount));
        }
        if (Number(f.maxAmount) > 0) {
            where.push('sc.diff_amount<=?');
            params.push(Number(f.maxAmount));
        }
        const w = where.join(' AND ');
        const sum = await this.db.one(`SELECT COUNT(*) c, COALESCE(SUM(sc.diff_amount),0) amt, COALESCE(SUM(sc.diff_qty),0) qty
       FROM stock_check sc WHERE ${w}`, params);
        const rows = await this.db.query(`SELECT sc.*, w.name warehouse_name, s.name store_name FROM stock_check sc
       LEFT JOIN warehouse w ON w.id=sc.warehouse_id
       LEFT JOIN store s ON s.id=sc.store_id
       WHERE ${w} ORDER BY sc.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            records: rows.map((r) => this.checkVO(r)),
            total: sum.c, page, size,
            summary: { amount: Number(sum.amt) || 0, qty: Number(sum.qty) || 0 },
        };
    }
    async stockCheckDetail(id) {
        const storeId = (0, context_1.currentStoreId)();
        const r = await this.db.one(`SELECT sc.*, w.name warehouse_name, s.name store_name FROM stock_check sc
       LEFT JOIN warehouse w ON w.id=sc.warehouse_id
       LEFT JOIN store s ON s.id=sc.store_id
       WHERE sc.id=? AND sc.store_id=?`, [id, storeId]);
        if (!r)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '盘点单不存在');
        const items = await this.db.query('SELECT * FROM stock_check_item WHERE check_id=? ORDER BY id', [id]);
        return {
            ...this.checkVO(r),
            items: items.map((it) => ({
                id: Number(it.id), productId: Number(it.product_id),
                productCode: it.product_code || '', barcode: it.barcode || '',
                productName: it.product_name || '', spec: it.spec || '', unitName: it.unit_name || '',
                bookQty: Number(it.book_qty || 0), actualQty: Number(it.actual_qty || 0),
                diffQty: Number(it.diff_qty || 0), costPrice: Number(it.cost_price || 0),
                diffAmount: Number(it.diff_amount || 0), remark: it.remark || '',
            })),
        };
    }
    async createStockCheck(body) {
        const user = (0, context_1.currentUser)();
        const storeId = user.isHeadquarters && Number(body?.storeId) > 0 ? Number(body.storeId) : (0, context_1.currentStoreId)();
        await (0, store_policy_1.assertStoreInout)(this.db, storeId);
        const warehouseId = Number(body?.warehouseId) || await this.defaultWarehouseId(this.db, storeId);
        const scope = Number(body?.checkScope) || 1;
        const scopeId = Number(body?.scopeId) || 0;
        const blank = String(body?.mode || '') === 'blank';
        let scopeName = blank ? '空白录入' : '全部商品';
        if (!blank && scope === 2 && scopeId) {
            const c = await this.db.one('SELECT name FROM product_category WHERE id=?', [scopeId]);
            scopeName = c?.name || '类别';
        }
        else if (!blank && scope === 3 && scopeId) {
            const b = await this.db.one('SELECT name FROM brand WHERE id=?', [scopeId]);
            scopeName = b?.name || '品牌';
        }
        else if (!blank && scope === 4 && scopeId) {
            const s = await this.db.one('SELECT name FROM supplier WHERE id=?', [scopeId]);
            scopeName = s?.name || '供应商';
        }
        else if (!blank && scope === 5) {
            scopeName = body?.scopeName || '指定商品';
        }
        const where = ['p.is_deleted=0', 'COALESCE(p.status,1)<>0'];
        const params = [];
        if (scope === 2 && scopeId) {
            where.push('p.category_id=?');
            params.push(scopeId);
        }
        if (scope === 3 && scopeId) {
            where.push('p.brand_id=?');
            params.push(scopeId);
        }
        if (scope === 4 && scopeId) {
            where.push('p.supplier_id=?');
            params.push(scopeId);
        }
        if (scope === 5) {
            const ids = (body?.productIds || []).map((x) => Number(x)).filter((x) => x > 0);
            if (!ids.length)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '指定商品盘点至少要选 1 个商品');
            where.push(`p.id IN (${ids.join(',')})`);
        }
        const includeZero = Number(body?.includeZero) === 1;
        const rows = blank ? [] : await this.db.query(`SELECT p.id product_id, p.sku, p.barcode, p.name, p.spec, pu.name unit_name,
              COALESCE(i.quantity,0) qty, COALESCE(i.cost_price, p.cost_price, 0) cost_price
       FROM product p
       LEFT JOIN product_unit pu ON pu.id=p.unit_id
       LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=? AND i.warehouse_id=?
       WHERE ${where.join(' AND ')} ${includeZero ? '' : 'AND COALESCE(i.quantity,0)<>0'}
       ORDER BY p.id`, [storeId, warehouseId, ...params]);
        if (!blank && !rows.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '所选范围内没有库存商品，无法生成盘点单');
        const checkNo = this.seq.orderNo(storeId, 'PD');
        const asBook = Number(body?.actualAsBook ?? 0) === 1;
        return await this.db.transaction(async (tx) => {
            const id = await tx.insert('stock_check', {
                store_id: storeId, check_no: checkNo, check_type: scope === 5 ? 1 : 2,
                warehouse_id: warehouseId, check_date: new Date(),
                check_date_only: body?.checkDate || (0, datetime_1.ymd)(new Date()),
                status: 1,
                operator_id: user.userId, operator_name: user.realName || user.username || '',
                remark: body?.remark ?? null, created_at: new Date(),
                check_scope: scope, scope_id: scopeId || null, scope_name: scopeName,
                lock_stock: Number(body?.lockStock) === 1 ? 1 : 0,
                biz_mode: Number(body?.bizMode) === 2 ? 2 : 1,
                item_count: rows.length,
                total_book_qty: '0', total_actual_qty: '0', diff_qty: '0', diff_amount: '0',
            });
            let totalBook = new decimal_js_1.default(0);
            let totalActual = new decimal_js_1.default(0);
            let totalAmt = new decimal_js_1.default(0);
            const lines = rows.map((p) => {
                const book = new decimal_js_1.default(p.qty || 0);
                const actual = asBook ? book : new decimal_js_1.default(0);
                const diff = actual.sub(book);
                const cost = new decimal_js_1.default(p.cost_price || 0);
                totalBook = totalBook.add(book);
                totalActual = totalActual.add(actual);
                totalAmt = totalAmt.add(diff.mul(cost));
                return {
                    check_id: id, store_id: storeId, product_id: p.product_id,
                    book_qty: book.toString(), actual_qty: actual.toString(), diff_qty: diff.toString(),
                    product_code: p.sku, barcode: p.barcode, product_name: p.name,
                    spec: p.spec, unit_name: p.unit_name, cost_price: cost.toFixed(2),
                    diff_amount: diff.mul(cost).toDecimalPlaces(2).toString(),
                };
            });
            const COLS = ['check_id', 'store_id', 'product_id', 'book_qty', 'actual_qty', 'diff_qty',
                'product_code', 'barcode', 'product_name', 'spec', 'unit_name', 'cost_price', 'diff_amount'];
            const CHUNK = 300;
            for (let i = 0; i < lines.length; i += CHUNK) {
                const part = lines.slice(i, i + CHUNK);
                const params = [];
                const values = part.map((row) => '(' + COLS.map((c) => { params.push(row[c] ?? null); return '?'; }).join(',') + ')');
                await tx.execute(`INSERT INTO stock_check_item (${COLS.join(',')}) VALUES ${values.join(',')}`, params);
            }
            await tx.update('stock_check', id, {
                total_book_qty: totalBook.toString(), total_actual_qty: totalActual.toString(),
                diff_qty: totalActual.sub(totalBook).toString(),
                diff_amount: totalAmt.toDecimalPlaces(2).toString(),
            });
            return { id, checkNo, itemCount: rows.length, scope, scopeName };
        });
    }
    async saveStockCheck(id, body) {
        const storeId = (0, context_1.currentStoreId)();
        const check = await this.db.one('SELECT * FROM stock_check WHERE id=? AND store_id=?', [id, storeId]);
        if (!check)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '盘点单不存在');
        if (Number(check.status) === 2)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '盘点单已审核，不能修改');
        const items = body?.items || [];
        if (!items.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '盘点明细不能为空');
        return await this.db.transaction(async (tx) => {
            const existRows = await tx.query('SELECT id, product_id, book_qty, cost_price FROM stock_check_item WHERE check_id=?', [id]);
            const exist = new Map();
            for (const r of existRows)
                exist.set(Number(r.product_id), r);
            const ids = [];
            const actArr = [];
            const difArr = [];
            const amtArr = [];
            for (const it of items) {
                const productId = Number(it.productId);
                if (!(productId > 0))
                    continue;
                const actual = new decimal_js_1.default(it.actualQty ?? 0);
                if (actual.lt(-1000000))
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '实盘数量异常');
                const row = exist.get(productId);
                if (row) {
                    const bookQ = new decimal_js_1.default(row.book_qty || 0);
                    const cost = new decimal_js_1.default(row.cost_price || 0);
                    ids.push(Number(row.id));
                    actArr.push(actual.toString());
                    difArr.push(actual.sub(bookQ).toString());
                    amtArr.push(actual.sub(bookQ).mul(cost).toDecimalPlaces(2).toString());
                }
                else {
                    const p = await tx.one(`SELECT p.id, p.sku, p.barcode, p.name, p.spec, pu.name unit_name,
                    COALESCE(i.quantity,0) qty, COALESCE(i.cost_price, p.cost_price, 0) cost_price
             FROM product p
             LEFT JOIN product_unit pu ON pu.id=p.unit_id
             LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=? AND i.warehouse_id=?
             WHERE p.id=?`, [storeId, check.warehouse_id, productId]);
                    if (!p)
                        continue;
                    const bookQ = new decimal_js_1.default(p.qty || 0);
                    const cost = new decimal_js_1.default(p.cost_price || 0);
                    await tx.insert('stock_check_item', {
                        check_id: id, store_id: storeId, product_id: productId,
                        book_qty: bookQ.toString(), actual_qty: actual.toString(),
                        diff_qty: actual.sub(bookQ).toString(),
                        product_code: p.sku, barcode: p.barcode, product_name: p.name, spec: p.spec,
                        unit_name: p.unit_name, cost_price: cost.toFixed(2),
                        diff_amount: actual.sub(bookQ).mul(cost).toDecimalPlaces(2).toString(),
                        remark: it.remark ?? null,
                    });
                }
            }
            const CHUNK = 300;
            for (let i = 0; i < ids.length; i += CHUNK) {
                const chunkIds = ids.slice(i, i + CHUNK);
                const caseOf = (arr) => 'CASE id ' + chunkIds
                    .map((cid, k) => `WHEN ${cid} THEN '${arr[i + k]}'`).join(' ') + ' END';
                await tx.execute(`UPDATE stock_check_item SET actual_qty=${caseOf(actArr)}, diff_qty=${caseOf(difArr)}, diff_amount=${caseOf(amtArr)}
           WHERE check_id=? AND id IN (${chunkIds.join(',')})`, [id]);
            }
            const keep = new Set();
            for (const it of items) {
                const pid = Number(it.productId);
                if (pid > 0)
                    keep.add(pid);
            }
            const dropIds = existRows
                .filter((r) => !keep.has(Number(r.product_id)))
                .map((r) => Number(r.id));
            for (let i = 0; i < dropIds.length; i += CHUNK) {
                const chunk = dropIds.slice(i, i + CHUNK);
                await tx.execute(`DELETE FROM stock_check_item WHERE check_id=? AND id IN (${chunk.join(',')})`, [id]);
            }
            await tx.query(`UPDATE stock_check sc SET
           item_count=(SELECT COUNT(*) FROM stock_check_item WHERE check_id=?),
           total_book_qty=(SELECT COALESCE(SUM(book_qty),0) FROM stock_check_item WHERE check_id=?),
           total_actual_qty=(SELECT COALESCE(SUM(actual_qty),0) FROM stock_check_item WHERE check_id=?),
           diff_qty=(SELECT COALESCE(SUM(diff_qty),0) FROM stock_check_item WHERE check_id=?),
           diff_amount=(SELECT COALESCE(SUM(diff_amount),0) FROM stock_check_item WHERE check_id=?),
           updated_at=NOW()
         WHERE id=?`, [id, id, id, id, id, id]);
            const sum = await tx.one('SELECT item_count, diff_amount FROM stock_check WHERE id=?', [id]);
            return { id, itemCount: Number(sum?.item_count || 0), diffAmount: Number(sum?.diff_amount || 0) };
        });
    }
    async auditStockCheck(id) {
        const user = (0, context_1.currentUser)();
        const storeId = (0, context_1.currentStoreId)();
        const check = await this.db.one('SELECT * FROM stock_check WHERE id=? AND store_id=?', [id, storeId]);
        if (!check)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '盘点单不存在');
        if (Number(check.status) === 2)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '盘点单已审核');
        const items = await this.db.query('SELECT * FROM stock_check_item WHERE check_id=?', [id]);
        await this.db.transaction(async (tx) => {
            const lines = [];
            for (const it of items) {
                const diff = new decimal_js_1.default(it.diff_qty ?? 0);
                if (diff.eq(0))
                    continue;
                const price = new decimal_js_1.default(it.cost_price ?? 0);
                await this.applyStockChange(tx, storeId, Number(check.warehouse_id), Number(it.product_id), diff, price);
                lines.push({ productId: Number(it.product_id), qty: diff.abs(), price, amount: diff.abs().mul(price).toDecimalPlaces(2) });
            }
            if (lines.length) {
                await this.insertStockChange(tx, storeId, Number(check.warehouse_id), 'PD', 11, check.check_no, lines);
            }
            await tx.update('stock_check', id, {
                status: 2, audit_by: user.realName || user.username || '',
                audit_by_id: user.userId ?? null, audit_at: new Date(),
            });
        });
        await this.insertAuditLog('盘点单审核', check.check_no, { id, diffAmount: check.diff_amount });
        return { id, status: 2 };
    }
    async unauditStockCheck(id) {
        (0, context_1.requirePerm)('stock:check:unaudit', '盘点反审核');
        const storeId = (0, context_1.currentStoreId)();
        const check = await this.db.one('SELECT * FROM stock_check WHERE id=? AND store_id=?', [id, storeId]);
        if (!check)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '盘点单不存在');
        if (Number(check.status) !== 2)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '盘点单未审核，无需反审核');
        const items = await this.db.query('SELECT * FROM stock_check_item WHERE check_id=?', [id]);
        await this.db.transaction(async (tx) => {
            const lines = [];
            for (const it of items) {
                const diff = new decimal_js_1.default(it.diff_qty ?? 0);
                if (diff.eq(0))
                    continue;
                const price = new decimal_js_1.default(it.cost_price ?? 0);
                await this.applyStockChange(tx, storeId, Number(check.warehouse_id), Number(it.product_id), diff.neg(), price);
                lines.push({ productId: Number(it.product_id), qty: diff.abs(), price, amount: diff.abs().mul(price).toDecimalPlaces(2) });
            }
            if (lines.length) {
                await this.insertStockChange(tx, storeId, Number(check.warehouse_id), 'PDX', 11, check.check_no, lines);
            }
            await tx.update('stock_check', id, { status: 1, audit_by: null, audit_by_id: null, audit_at: null });
        });
        await this.insertAuditLog('盘点单反审核', check.check_no, { id });
        return { id, status: 1 };
    }
    async deleteStockCheck(id) {
        const storeId = (0, context_1.currentStoreId)();
        const row = await this.db.one('SELECT * FROM stock_check WHERE id=? AND store_id=?', [id, storeId]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '盘点单不存在');
        if (Number(row.status) === 2)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '已审核的盘点单不能删除；如需删除请先反审核');
        await this.db.transaction(async (tx) => {
            await tx.execute('DELETE FROM stock_check_item WHERE check_id=?', [id]);
            await tx.execute('DELETE FROM stock_check WHERE id=?', [id]);
        });
        return { id };
    }
    async stockCheckDiffReport(q = {}) {
        const storeId = (0, context_1.currentStoreId)();
        const where = storeId > 0 ? ['sc.status=2', 'sc.store_id=?'] : ['sc.status=2'];
        const params = storeId > 0 ? [storeId] : [];
        if (q.from) {
            where.push('sc.check_date_only>=?');
            params.push(q.from);
        }
        if (q.to) {
            where.push('sc.check_date_only<=?');
            params.push(q.to);
        }
        if (Number(q.warehouseId) > 0) {
            where.push('sc.warehouse_id=?');
            params.push(Number(q.warehouseId));
        }
        if (q.keyword) {
            where.push('(sc.check_no LIKE ? OR i.product_name LIKE ? OR i.barcode LIKE ? OR i.product_code LIKE ?)');
            const k = `%${q.keyword}%`;
            params.push(k, k, k, k);
        }
        const onlyDiff = q.onlyDiff === undefined ? true : Number(q.onlyDiff) === 1;
        const w = where.join(' AND ') + (onlyDiff ? ' AND i.diff_qty<>0' : '');
        const page = Math.max(1, Number(q.page) || 1);
        const size = Math.min(1000, Math.max(1, Number(q.size) || 50));
        const agg = await this.db.one(`SELECT COUNT(*) rows_cnt,
              COALESCE(SUM(CASE WHEN i.diff_qty>0 THEN i.diff_qty ELSE 0 END),0) gain_qty,
              COALESCE(SUM(CASE WHEN i.diff_qty>0 THEN i.diff_amount ELSE 0 END),0) gain_amount,
              COALESCE(SUM(CASE WHEN i.diff_qty<0 THEN i.diff_qty ELSE 0 END),0) loss_qty,
              COALESCE(SUM(CASE WHEN i.diff_qty<0 THEN i.diff_amount ELSE 0 END),0) loss_amount,
              COALESCE(SUM(i.diff_qty),0) net_qty,
              COALESCE(SUM(i.diff_amount),0) net_amount,
              COUNT(DISTINCT sc.id) check_cnt
         FROM stock_check_item i JOIN stock_check sc ON sc.id=i.check_id
        WHERE ${w}`, params);
        const rows = await this.db.query(`SELECT i.id, i.check_id, sc.check_no, sc.check_date_only check_date, sc.biz_mode,
              sc.warehouse_id, w.name warehouse_name, sc.audit_at,
              i.product_code, i.barcode, i.product_name, i.spec, i.unit_name,
              i.book_qty, i.actual_qty, i.diff_qty, i.cost_price, i.diff_amount
         FROM stock_check_item i
         JOIN stock_check sc ON sc.id=i.check_id
         LEFT JOIN warehouse w ON w.id=sc.warehouse_id
        WHERE ${w}
        ORDER BY sc.check_date_only DESC, sc.id DESC, i.id
        LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            records: rows.map((r) => ({
                id: Number(r.id), checkId: Number(r.check_id), checkNo: r.check_no,
                checkDate: (0, datetime_1.ymd)(r.check_date), warehouseName: r.warehouse_name || '',
                auditTime: r.audit_at ? (0, datetime_1.ymdhms)(r.audit_at) : null,
                productCode: r.product_code || '', barcode: r.barcode || '', productName: r.product_name || '',
                spec: r.spec || '', unitName: r.unit_name || '',
                bookQty: Number(r.book_qty || 0), actualQty: Number(r.actual_qty || 0),
                diffQty: Number(r.diff_qty || 0), costPrice: Number(r.cost_price || 0),
                diffAmount: Number(r.diff_amount || 0),
            })),
            total: Number(agg?.rows_cnt || 0),
            page, size,
            totals: {
                checkCount: Number(agg?.check_cnt || 0),
                gainQty: Number(agg?.gain_qty || 0), gainAmount: Number(agg?.gain_amount || 0),
                lossQty: Number(agg?.loss_qty || 0), lossAmount: Number(agg?.loss_amount || 0),
                netQty: Number(agg?.net_qty || 0), netAmount: Number(agg?.net_amount || 0),
            },
        };
    }
    async exportStockChecks(f = {}) {
        const data = await this.listStockChecks(f, 1, 5000);
        const head = ['盘点单号', '盘点类型', '范围', '盘点机构', '盘点仓库', '盘点日期', '明细数',
            '账面数量', '实盘数量', '差异数量', '盈亏金额', '锁库', '盘点方式', '状态', '制单人', '审核人', '审核时间', '备注'];
        const lines = [head.join(',')];
        for (const r of data.records) {
            lines.push([
                r.checkNo, r.checkType === 1 ? '快速盘点' : '盘点单', r.scopeText, r.storeName, r.warehouseName,
                r.checkDate, r.itemCount, r.totalBookQty, r.totalActualQty, r.diffQty, r.diffAmount,
                r.lockText, r.bizText, r.statusText, r.operatorName, r.auditBy, r.auditAt,
                String(r.remark || '').replace(/[,\r\n]/g, ' '),
            ].join(','));
        }
        return '\uFEFF' + lines.join('\r\n');
    }
    async quickCheckProducts(f = {}) {
        const storeId = (0, context_1.currentStoreId)();
        const warehouseId = Number(f.warehouseId) || await this.defaultWarehouseId(this.db, storeId);
        const where = ['p.is_deleted=0', 'COALESCE(p.status,1)<>0'];
        const params = [storeId, warehouseId];
        const kw = f.keyword || f.productName;
        if (kw) {
            where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ? OR p.mnemonic LIKE ?)');
            params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`);
        }
        if (f.barcode) {
            where.push('p.barcode LIKE ?');
            params.push(`%${f.barcode}%`);
        }
        if (f.code) {
            where.push('p.sku LIKE ?');
            params.push(`%${f.code}%`);
        }
        if (f.productName) {
            where.push('p.name LIKE ?');
            params.push(`%${f.productName}%`);
        }
        if (Number(f.categoryId) > 0) {
            where.push('p.category_id=?');
            params.push(Number(f.categoryId));
        }
        if (Number(f.onlyStock) === 1)
            where.push('COALESCE(i.quantity,0)<>0');
        const page = Math.max(1, Number(f.page) || 1);
        const size = Math.min(500, Number(f.size) || 50);
        const w = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM product p
       LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=? AND i.warehouse_id=?
       WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT p.id product_id, p.sku, p.barcode, p.name, p.spec, p.mnemonic,
              pu.name unit_name, pc.name category_name,
              COALESCE(i.quantity,0) qty, COALESCE(i.locked_quantity,0) locked_qty,
              COALESCE(i.cost_price, p.cost_price, 0) cost_price, p.sale_price
       FROM product p
       LEFT JOIN product_unit pu ON pu.id=p.unit_id
       LEFT JOIN product_category pc ON pc.id=p.category_id
       LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=? AND i.warehouse_id=?
       WHERE ${w} ORDER BY p.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            warehouseId, total, page, size,
            records: rows.map((r) => ({
                productId: Number(r.product_id), productCode: r.sku, barcode: r.barcode || '',
                productName: r.name, spec: r.spec || '', unitName: r.unit_name || '',
                categoryName: r.category_name || '', mnemonic: r.mnemonic || '',
                bookQty: Number(r.qty || 0), lockedQty: Number(r.locked_qty || 0),
                costPrice: Number(r.cost_price || 0), salePrice: Number(r.sale_price || 0),
            })),
        };
    }
    async submitQuickCheck(body) {
        const items = (body?.items || []).filter((i) => Number(i.productId) > 0);
        if (!items.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请至少选择一个盘点商品并录入实盘数量');
        const created = await this.createStockCheck({
            storeId: body?.storeId, warehouseId: body?.warehouseId, checkScope: 5,
            scopeName: '快速盘点', productIds: items.map((i) => Number(i.productId)),
            actualAsBook: 0, remark: body?.remark, checkDate: body?.checkDate,
            bizMode: body?.bizMode, lockStock: 0,
        });
        await this.saveStockCheck(created.id, { items });
        if (Number(body?.autoAudit) === 1)
            await this.auditStockCheck(created.id);
        return { ...created, audited: Number(body?.autoAudit) === 1 };
    }
    async insertAuditLog(operation, target, params) {
        try {
            const u = (0, context_1.currentUser)();
            await this.db.insert('sys_operation_log', {
                store_id: (0, context_1.currentStoreId)(),
                user_id: u.userId ?? null,
                module: '库存管理',
                operation: `${operation} ${target || ''}`.trim().slice(0, 190),
                method: 'POST',
                params: params === undefined ? null : JSON.stringify(params).slice(0, 2000),
                success: 1,
                cost_ms: 0,
                created_at: new Date(),
            });
        }
        catch { }
    }
    async rebuildInventorySummary(date) {
        const statDate = date || (0, datetime_1.todayYmd)();
        const sid = (0, context_1.currentStoreId)();
        if (sid > 0)
            return this.rebuildSummaryOne(sid, statDate);
        const stores = await this.db.query('SELECT id FROM store WHERE is_deleted=0 OR is_deleted IS NULL');
        let count = 0;
        let products = 0;
        for (const s of stores) {
            const r = await this.rebuildSummaryOne(Number(s.id), statDate);
            count += 1;
            products += r.count;
        }
        return { date: statDate, stores: count, count: products };
    }
    async rebuildSummaryOne(storeId, statDate) {
        const rows = await this.db.query(`SELECT i.product_id,
              SUM(i.quantity) quantity,
              CASE WHEN SUM(i.quantity)<>0
                   THEN SUM(i.quantity*i.cost_price)/SUM(i.quantity)
                   ELSE AVG(i.cost_price) END cost_price,
              MAX(p.name) product_name
       FROM inventory i LEFT JOIN product p ON p.id=i.product_id
       WHERE i.store_id=? GROUP BY i.product_id`, [storeId]);
        const flow = await this.db.query(`SELECT ci.product_id,
              SUM(CASE WHEN co.type IN (1,5,11) THEN ci.qty
                       WHEN co.type=9 AND IFNULL(tw.store_id,-1)<>co.store_id THEN ci.qty
                       ELSE 0 END) in_qty,
              SUM(CASE WHEN co.type IN (2,3,6,7,10) THEN ci.qty
                       WHEN co.type=8 AND IFNULL(tw.store_id,-1)<>co.store_id THEN ci.qty
                       ELSE 0 END) out_qty,
              SUM(CASE WHEN co.type=4 THEN ci.qty ELSE 0 END) refund_qty
       FROM stock_change_item ci
       JOIN stock_change_order co ON co.id=ci.change_id
       LEFT JOIN warehouse tw ON tw.id=co.to_warehouse_id
       WHERE co.store_id=? AND co.status=2 AND co.created_at >= ? AND co.created_at < DATE_ADD(?, INTERVAL 1 DAY)
       GROUP BY ci.product_id`, [storeId, statDate, statDate]);
        const flowMap = new Map(flow.map((f) => [Number(f.product_id), f]));
        let inserted = 0;
        await this.db.transaction(async (tx) => {
            await tx.execute('DELETE FROM rpt_inventory_summary WHERE store_id=? AND stat_date=?', [storeId, statDate]);
            for (const r of rows) {
                const f = flowMap.get(Number(r.product_id));
                const inQty = new decimal_js_1.default(f?.in_qty ?? 0);
                const outQty = new decimal_js_1.default(f?.out_qty ?? 0);
                const refundQty = new decimal_js_1.default(f?.refund_qty ?? 0);
                const endQty = new decimal_js_1.default(r.quantity ?? 0);
                const netOut = outQty.sub(refundQty);
                const beginQty = endQty.sub(inQty).add(netOut);
                if (endQty.isZero() && inQty.isZero() && netOut.isZero())
                    continue;
                await tx.insert('rpt_inventory_summary', {
                    store_id: storeId, stat_date: statDate, product_id: r.product_id,
                    begin_qty: beginQty.toString(), in_qty: inQty.toString(), out_qty: netOut.toString(),
                    end_qty: endQty.toString(),
                    cost_amount: endQty.mul(r.cost_price ?? 0).toFixed(2),
                });
                inserted += 1;
            }
        });
        return { date: statDate, count: inserted };
    }
    async ensureSummaryForDates(storeId, dates) {
        const days = dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')));
        if (!days.length)
            return 0;
        const stores = storeId > 0
            ? [storeId]
            : (await this.db.query('SELECT id FROM store WHERE is_deleted=0 OR is_deleted IS NULL')).map((s) => Number(s.id));
        let made = 0;
        for (const sid of stores) {
            const existRows = await this.db.query('SELECT DISTINCT stat_date d FROM rpt_inventory_summary WHERE store_id=? AND stat_date IN (?)', [sid, days]);
            const exist = new Set(existRows.map((r) => (0, datetime_1.ymd)(r.d)));
            const missing = days.filter((d) => !exist.has(d));
            if (!missing.length)
                continue;
            const dayLo = missing.slice().sort()[0];
            const dayHi = missing.slice().sort()[missing.length - 1];
            const flowRows = await this.db.query(`SELECT DISTINCT DATE(created_at) d FROM stock_change_order
          WHERE store_id=? AND status=2 AND created_at>=? AND created_at<DATE_ADD(?, INTERVAL 1 DAY)`, [sid, dayLo, dayHi]);
            for (const f of flowRows) {
                const d = (0, datetime_1.ymd)(f.d);
                if (!missing.includes(d))
                    continue;
                await this.rebuildSummaryOne(sid, d);
                made += 1;
            }
        }
        return made;
    }
    async listInventorySummary(f = {}, page = 1, size = 20) {
        const user = (0, context_1.currentUser)();
        const storeId = user.isHeadquarters
            ? (Number(f.storeId) > 0 ? Number(f.storeId) : 0)
            : (0, context_1.currentStoreId)();
        const today = (0, datetime_1.todayYmd)();
        const fillDays = [];
        if (f.date)
            fillDays.push(String(f.date));
        else {
            const from = f.dateFrom ? String(f.dateFrom) : '';
            const to = f.dateTo ? String(f.dateTo) : '';
            const yesterday = (0, datetime_1.addDaysYmd)(today, -1);
            for (const d of [from, to])
                if (d === today || d === yesterday)
                    fillDays.push(d);
        }
        if (fillDays.length)
            await this.ensureSummaryForDates(storeId, fillDays);
        const where = storeId > 0 ? ['s.store_id=?'] : ['1=1'];
        const params = storeId > 0 ? [storeId] : [];
        if (f.date) {
            where.push('s.stat_date=?');
            params.push(f.date);
        }
        if (f.dateFrom) {
            where.push('s.stat_date>=?');
            params.push(f.dateFrom);
        }
        if (f.dateTo) {
            where.push('s.stat_date<=?');
            params.push(f.dateTo);
        }
        if (String(f.all) !== '1')
            where.push('(s.in_qty<>0 OR s.out_qty<>0)');
        if (Number(f.categoryId) > 0) {
            const ids = await this.categoryDescendants(Number(f.categoryId));
            where.push('p.category_id IN (?)');
            params.push(ids);
        }
        if (f.sku) {
            where.push('p.sku LIKE ?');
            params.push(`%${f.sku}%`);
        }
        const keyword = f.keyword;
        if (keyword) {
            where.push('(p.name LIKE ? OR p.sku LIKE ?)');
            params.push(`%${keyword}%`, `%${keyword}%`);
        }
        const w = where.join(' AND ');
        const from = `FROM rpt_inventory_summary s LEFT JOIN product p ON p.id=s.product_id
       LEFT JOIN store st ON st.id=s.store_id`;
        const total = (await this.db.one(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT s.*, p.name product_name, p.sku, st.name store_name, st.code store_code ${from} WHERE ${w}
       ORDER BY s.stat_date DESC, s.store_id, s.id LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            records: rows.map((r) => ({
                id: r.id, statDate: (0, datetime_1.ymd)(r.stat_date),
                storeId: r.store_id,
                storeName: r.store_name || (r.store_code ? `未命名门店 ${r.store_code}` : `#${r.store_id}`),
                productId: r.product_id, productName: r.product_name ?? `#${r.product_id}`, sku: r.sku ?? undefined,
                beginQty: Number(r.begin_qty), inQty: Number(r.in_qty), outQty: Number(r.out_qty),
                endQty: Number(r.end_qty), costAmount: Number(r.cost_amount),
            })),
            total, page, size,
        };
    }
    async defaultWarehouseId(tx, storeId) {
        const w = await tx.one('SELECT id FROM warehouse WHERE store_id=? AND is_deleted=0 ORDER BY is_default DESC, id LIMIT 1', [storeId]);
        if (w?.id)
            return Number(w.id);
        const hq = await tx.one('SELECT id FROM warehouse WHERE store_id=0 AND is_deleted=0 ORDER BY is_default DESC, id LIMIT 1', []);
        return hq?.id ?? 1;
    }
    async insertStockChange(tx, storeId, warehouseId, prefix, type, relatedNo, lines) {
        const totalQty = lines.reduce((s, l) => s.add(l.qty), new decimal_js_1.default(0));
        const totalAmount = lines.reduce((s, l) => s.add(l.amount), new decimal_js_1.default(0));
        const changeId = await tx.insert('stock_change_order', {
            store_id: storeId, change_no: this.seq.orderNo(storeId, prefix), type,
            warehouse_id: warehouseId, related_no: relatedNo,
            total_qty: totalQty.toString(), total_amount: totalAmount.toString(), status: 2,
            operator_id: (0, context_1.currentUser)().userId, remark: `${STOCK_CHANGE_TEXT[type] ?? '库存变动'} ${relatedNo}`,
            created_at: new Date(),
        });
        for (const l of lines) {
            await tx.insert('stock_change_item', {
                change_id: changeId, store_id: storeId, product_id: l.productId,
                qty: l.qty.toString(), cost_price: l.price.toString(), amount: l.amount.toString(),
                batch_no: l.batchNo ?? null,
            });
        }
        return changeId;
    }
    async applySettleLedger(tx, storeId, partyType, partyId, changeType, amount, relatedNo, remark) {
        await (0, settle_ledger_1.addSettleLedger)(tx, {
            storeId, partyType, partyId, changeType, amount, relatedNo, remark: remark ?? null,
        });
    }
    async lockedCheckNo(db, storeId, warehouseId) {
        const row = await db.one('SELECT check_no FROM stock_check WHERE store_id=? AND warehouse_id=? AND lock_stock=1 AND status=1 ORDER BY id DESC LIMIT 1', [storeId, warehouseId]);
        return row ? String(row.check_no) : null;
    }
    async assertWarehouseUnlocked(db, storeId, warehouseId) {
        const no = await this.lockedCheckNo(db, storeId, warehouseId);
        if (no) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, `仓库正在进行锁库盘点（盘点单 ${no}），请先完成盘点或关闭锁库后再操作`);
        }
    }
    async applyStockChange(tx, storeId, warehouseId, productId, qty, price, opts) {
        const cur = await tx.one('SELECT * FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=? FOR UPDATE', [storeId, warehouseId, productId]);
        let openingQty = new decimal_js_1.default(0);
        let openingCost = new decimal_js_1.default(0);
        if (cur) {
            const oldQty = new decimal_js_1.default(cur.quantity ?? 0);
            const newQty = oldQty.add(qty);
            const oldCost = new decimal_js_1.default(cur.cost_price ?? 0);
            openingQty = oldQty;
            openingCost = oldCost;
            const cost = qty.gt(0) && newQty.gt(0)
                ? oldQty.mul(oldCost).add(qty.mul(price)).div(newQty).toDecimalPlaces(2)
                : oldCost;
            await tx.update('inventory', cur.id, {
                quantity: newQty.toString(),
                available_quantity: new decimal_js_1.default(cur.available_quantity ?? 0).add(qty).toString(),
                cost_price: cost.toString(),
            });
            if (qty.gt(0)) {
                await tx.execute('UPDATE product SET cost_price=? WHERE id=? AND (cost_price IS NULL OR cost_price<=0)', [cost.toString(), productId]);
            }
        }
        else {
            await tx.insert('inventory', {
                store_id: storeId, warehouse_id: warehouseId, product_id: productId,
                quantity: qty.toString(), locked_quantity: '0.000', available_quantity: qty.toString(),
                cost_price: price.toString(), safety_stock: '0.000',
            });
            if (qty.gt(0)) {
                await tx.execute('UPDATE product SET cost_price=? WHERE id=? AND (cost_price IS NULL OR cost_price<=0)', [price.toString(), productId]);
            }
        }
        const method = await this.batch.method(tx);
        if (await this.batch.managed(tx, productId, method)) {
            if (qty.gt(0)) {
                await this.batch.ensureOpening(tx, { storeId, warehouseId, productId, qty: openingQty, price: openingCost });
                await this.batch.addIn(tx, {
                    storeId, warehouseId, productId, qty, price,
                    batchNo: opts?.batchNo || this.batch.batchNoOf(opts?.sourceNo, opts?.lineNo ?? 1),
                    productionDate: opts?.productionDate ?? null,
                    expireDate: opts?.expireDate ?? null,
                    sourceType: opts?.sourceType ?? 5, sourceNo: opts?.sourceNo ?? null,
                });
            }
            else if (qty.lt(0)) {
                await this.batch.deductFifo(tx, { storeId, warehouseId, productId, qty: qty.abs() });
            }
        }
    }
    stockStatus(r) {
        const available = new decimal_js_1.default(r.available_quantity ?? 0);
        if (available.lte(0))
            return 3;
        if (available.lte(new decimal_js_1.default(r.safety_stock ?? 0)))
            return 2;
        return 1;
    }
    purchaseOrderVO(r) {
        return {
            id: r.id, orderNo: r.order_no, supplierId: r.supplier_id,
            supplierName: r.supplier_name ?? `#${r.supplier_id}`,
            orderDate: (0, datetime_1.ymd)(r.order_date),
            totalQty: Number(r.total_qty), totalAmount: Number(r.total_amount),
            receivedAmount: Number(r.received_amount ?? 0), status: r.status,
            audited: Number(r.audited ?? 0) === 1,
            statusText: PURCHASE_STATUS_TEXT[r.status] ?? '未知',
            remark: r.remark ?? undefined, createdAt: r.created_at,
        };
    }
    async purchaseOrderDetail(id, db = this.db) {
        const storeId = (0, context_1.currentStoreId)();
        const o = await db.one(`SELECT po.*, s.name supplier_name FROM purchase_order po
       LEFT JOIN supplier s ON s.id=po.supplier_id
       WHERE po.id=? AND (?=0 OR po.store_id=?)`, [id, storeId, storeId]);
        if (!o)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '采购单不存在');
        const items = await db.query(`SELECT oi.*, p.name product_name, p.sku FROM purchase_order_item oi
       LEFT JOIN product p ON p.id=oi.product_id WHERE oi.order_id=? ORDER BY oi.id`, [id]);
        const pids = [...new Set(items.map((i) => Number(i.product_id)))];
        const pkgs = pids.length ? await db.query(`SELECT id,product_id,name,factor,is_base FROM product_package
       WHERE status=1 AND product_id IN (?) ORDER BY product_id, sort, id`, [pids]) : [];
        return {
            ...this.purchaseOrderVO(o),
            items: items.map((i) => {
                const mine = pkgs.filter((p) => Number(p.product_id) === Number(i.product_id));
                return {
                    id: i.id, productId: i.product_id, productName: i.product_name ?? `#${i.product_id}`,
                    sku: i.sku ?? undefined, qty: Number(i.qty), receivedQty: Number(i.received_qty ?? 0),
                    remainQty: new decimal_js_1.default(i.qty).sub(i.received_qty ?? 0).toNumber(),
                    price: Number(i.price), amount: Number(i.amount),
                    packageId: i.package_id ?? null, packageName: i.package_name ?? '',
                    packageFactor: i.package_factor != null ? Number(i.package_factor) : 1,
                    qtyPkg: i.qty_pkg != null ? Number(i.qty_pkg) : null,
                    packages: mine.map((p) => ({ id: p.id, name: p.name, factor: Number(p.factor), isBase: Number(p.is_base) === 1 })),
                };
            }),
        };
    }
};
exports.SupplyService = SupplyService;
exports.SupplyService = SupplyService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        cache_1.CacheService,
        sequence_1.SequenceService,
        code_1.CodeService,
        batch_service_1.BatchService])
], SupplyService);
//# sourceMappingURL=supply.service.js.map