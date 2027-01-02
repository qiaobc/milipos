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
exports.InventoryCoreService = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const sequence_1 = require("../../infra/sequence");
const result_1 = require("../../common/result");
const context_1 = require("../../common/context");
const batch_service_1 = require("./batch.service");
function currentOperatorId() {
    return context_1.requestContext.getStore()?.user?.userId ?? null;
}
let InventoryCoreService = class InventoryCoreService {
    seq;
    batch;
    constructor(seq, batch) {
        this.seq = seq;
        this.batch = batch;
    }
    async deduct(tx, storeId, items, allowNegative) {
        const result = [];
        const method = await this.batch.method(tx);
        const managedCache = new Map();
        for (const it of items) {
            let remain = new decimal_js_1.default(it.qty ?? 0);
            if (remain.lte(0))
                continue;
            const productName = it.product_name ?? it.productId;
            const rows = await tx.query(`SELECT * FROM inventory WHERE store_id=? AND product_id=?
         ORDER BY available_quantity DESC, id ASC FOR UPDATE`, [storeId, it.product_id]);
            let totalAvailable = new decimal_js_1.default(0);
            for (const inv of rows) {
                const available = new decimal_js_1.default(inv.available_quantity ?? 0);
                if (available.lte(0))
                    continue;
                totalAvailable = totalAvailable.add(available);
                if (remain.lte(0))
                    continue;
                const take = decimal_js_1.default.min(available, remain);
                await tx.execute('UPDATE inventory SET quantity=quantity-?, available_quantity=available_quantity-? WHERE id=?', [take.toString(), take.toString(), inv.id]);
                result.push(...await this.splitByBatch(tx, {
                    storeId, warehouseId: Number(inv.warehouse_id), productId: Number(it.product_id),
                    qty: take, fallbackCost: new decimal_js_1.default(inv.cost_price ?? 0),
                }, it, method, managedCache));
                remain = remain.minus(take);
            }
            if (remain.lte(0))
                continue;
            if (!allowNegative) {
                throw new result_1.BizException(result_1.Code.STOCK_NOT_ENOUGH, `商品「${productName}」库存不足，可用 ${totalAvailable.toString()}，需要 ${new decimal_js_1.default(it.qty).toString()}`);
            }
            if (rows.length) {
                const target = rows[0];
                await tx.execute('UPDATE inventory SET quantity=quantity-?, available_quantity=available_quantity-? WHERE id=?', [remain.toString(), remain.toString(), target.id]);
                result.push(...await this.splitByBatch(tx, {
                    storeId, warehouseId: Number(target.warehouse_id), productId: Number(it.product_id),
                    qty: remain, fallbackCost: new decimal_js_1.default(target.cost_price ?? 0),
                }, it, method, managedCache));
                continue;
            }
            const wh = await this.defaultWarehouseId(tx, storeId);
            await tx.execute(`INSERT INTO inventory
           (store_id, warehouse_id, product_id, quantity, locked_quantity, available_quantity, cost_price, safety_stock)
         VALUES (?, ?, ?, ?, '0.000', ?, ?, '0.000')
         ON DUPLICATE KEY UPDATE
           quantity = quantity + VALUES(quantity),
           available_quantity = available_quantity + VALUES(available_quantity),
           cost_price = VALUES(cost_price)`, [storeId, wh, it.product_id, remain.neg().toString(), remain.neg().toString(), it.cost_price ?? '0.00']);
            result.push(...await this.splitByBatch(tx, {
                storeId, warehouseId: wh, productId: Number(it.product_id),
                qty: remain, fallbackCost: new decimal_js_1.default(it.cost_price ?? 0),
            }, it, method, managedCache));
        }
        return result;
    }
    async splitByBatch(tx, p, item, method, cache) {
        let managed = cache.get(p.productId);
        if (managed === undefined) {
            managed = await this.batch.managed(tx, p.productId, method);
            cache.set(p.productId, managed);
        }
        if (!managed) {
            return [{ item, warehouseId: p.warehouseId, qty: p.qty, cost: p.fallbackCost }];
        }
        const { hits, remain } = await this.batch.deductFifo(tx, {
            storeId: p.storeId, warehouseId: p.warehouseId, productId: p.productId, qty: p.qty,
        });
        const out = hits.map((h) => ({
            item, warehouseId: p.warehouseId, qty: h.qty, cost: h.cost, batchNo: h.batchNo,
        }));
        if (remain.gt(0)) {
            out.push({ item, warehouseId: p.warehouseId, qty: remain, cost: p.fallbackCost });
        }
        return out;
    }
    async writeSalesOutbound(tx, storeId, relatedNo, deducted) {
        const byWarehouse = new Map();
        for (const d of deducted) {
            if (!byWarehouse.has(d.warehouseId))
                byWarehouse.set(d.warehouseId, []);
            byWarehouse.get(d.warehouseId).push(d);
        }
        const changeIds = [];
        for (const [warehouseId, group] of byWarehouse) {
            const totalQty = group.reduce((s, d) => s.plus(d.qty), new decimal_js_1.default(0));
            const costOf = (d) => d.cost ?? new decimal_js_1.default(d.item.cost_price ?? 0);
            const totalAmount = group.reduce((s, d) => s.plus(d.qty.mul(costOf(d)).toDecimalPlaces(2)), new decimal_js_1.default(0));
            const changeId = await tx.insert('stock_change_order', {
                store_id: storeId, change_no: this.seq.orderNo(storeId, 'XS'), type: 3,
                warehouse_id: warehouseId, related_no: relatedNo,
                total_qty: totalQty.toString(), total_amount: totalAmount.toFixed(2),
                status: 2, operator_id: currentOperatorId(), remark: '销售出库', created_at: new Date(),
            });
            for (const d of group) {
                const cost = costOf(d).toFixed(4);
                await tx.insert('stock_change_item', {
                    change_id: changeId, store_id: storeId, product_id: d.item.product_id,
                    qty: d.qty.toString(), cost_price: cost,
                    amount: d.qty.mul(cost).toDecimalPlaces(2).toFixed(2), batch_no: d.batchNo ?? null,
                });
            }
            changeIds.push(changeId);
        }
        return changeIds;
    }
    async findInventoryRow(db, storeId, productId, forUpdate = false) {
        return db.one(`SELECT * FROM inventory WHERE store_id=? AND product_id=?
       ORDER BY available_quantity DESC, id ASC LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`, [storeId, productId]);
    }
    async defaultWarehouseId(db, storeId) {
        const w = await db.one('SELECT id FROM warehouse WHERE store_id=? ORDER BY id LIMIT 1', [storeId]);
        if (w?.id)
            return w.id;
        const hq = await db.one('SELECT id FROM warehouse WHERE store_id=0 ORDER BY id LIMIT 1', []);
        return hq?.id ?? 1;
    }
};
exports.InventoryCoreService = InventoryCoreService;
exports.InventoryCoreService = InventoryCoreService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [sequence_1.SequenceService, batch_service_1.BatchService])
], InventoryCoreService);
//# sourceMappingURL=inventory-core.service.js.map