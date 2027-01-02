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
exports.WholesaleService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const result_1 = require("../../common/result");
const context_1 = require("../../common/context");
const sequence_1 = require("../../infra/sequence");
const inventory_core_service_1 = require("../supply/inventory-core.service");
const batch_service_1 = require("../supply/batch.service");
const decimal_js_1 = __importDefault(require("decimal.js"));
const code_1 = require("../../infra/code");
const PRICE_FROM_TEXT = {
    customer: '专属价', level: '等级价', discount: '等级折扣', sale: '零售价',
};
const CREDIT_BIZ_TEXT = {
    1: '批发挂账', 2: '客户还款', 3: '退货冲减', 4: '期初/调整',
};
let WholesaleService = class WholesaleService {
    db;
    seq;
    inv;
    codes;
    batch;
    constructor(db, seq, inv, codes, batch) {
        this.db = db;
        this.seq = seq;
        this.inv = inv;
        this.codes = codes;
        this.batch = batch;
    }
    async levels() {
        const storeId = (0, context_1.currentStoreId)();
        const rows = await this.db.query(`SELECT id, store_id storeId, name, discount_rate rate, is_default isDefault, remark, status
       FROM wholesale_level WHERE store_id IN (0,?) ORDER BY is_default DESC, discount_rate ASC, id ASC`, [storeId]);
        return rows.map((r) => ({
            id: Number(r.id), storeId: Number(r.storeId), name: r.name,
            rate: Number(r.rate), isDefault: Number(r.isDefault) === 1, remark: r.remark || '',
            status: Number(r.status),
        }));
    }
    async saveLevel(body) {
        const storeId = (0, context_1.currentStoreId)();
        const name = String(body?.name || '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '等级名称不能为空');
        const rate = Number(body?.rate);
        if (!(rate > 0 && rate <= 100))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '折扣率必须是 0~100 之间的数字（100=不打折）');
        const id = Number(body?.id) || 0;
        if (id) {
            await this.db.execute('UPDATE wholesale_level SET name=?, discount_rate=?, remark=?, status=? WHERE id=? AND store_id IN (0,?)', [name, rate.toFixed(2), body?.remark || '', Number(body?.status ?? 1), id, storeId]);
        }
        else {
            const row = await this.db.insert('wholesale_level', {
                store_id: storeId, name, discount_rate: rate.toFixed(2),
                is_default: 0, remark: body?.remark || '', status: 1,
            });
            return { id: row };
        }
        if (body?.isDefault)
            await this.setDefaultLevel(id, storeId);
        return { id };
    }
    async setDefaultLevel(id, storeId) {
        await this.db.execute('UPDATE wholesale_level SET is_default=0 WHERE store_id IN (0,?)', [storeId]);
        await this.db.execute('UPDATE wholesale_level SET is_default=1 WHERE id=?', [id]);
    }
    async deleteLevel(id) {
        const storeId = (0, context_1.currentStoreId)();
        const used = await this.db.one('SELECT COUNT(*) c FROM wholesale_customer WHERE level_id=? AND is_deleted=0', [id]);
        if (Number(used?.c || 0) > 0) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `还有 ${used.c} 个客户在用这个等级，先给客户换等级再删`);
        }
        await this.db.execute('DELETE FROM wholesale_level WHERE id=? AND store_id IN (0,?)', [id, storeId]);
        return { ok: true };
    }
    async customersPaged(q) {
        const storeId = (0, context_1.currentStoreId)();
        const page = Math.max(1, Number(q?.page) || 1);
        const size = Math.min(Math.max(Number(q?.size) || 20, 5), 200);
        const kw = String(q?.keyword || '').trim();
        const where = ['c.is_deleted=0', 'c.store_id=?'];
        const args = [storeId];
        if (kw) {
            where.push('(c.name LIKE ? OR c.code LIKE ? OR c.phone LIKE ? OR c.contact LIKE ?)');
            args.push(`%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`);
        }
        if (q?.levelId) {
            where.push('c.level_id=?');
            args.push(Number(q.levelId));
        }
        const w = where.join(' AND ');
        const total = await this.db.one(`SELECT COUNT(*) c FROM wholesale_customer c WHERE ${w}`, args);
        const rows = await this.db.query(`SELECT c.id, c.name, c.code, c.area, c.level_id levelId, c.contact, c.phone, c.address,
              c.remark, c.balance, c.credit_limit, c.credit_balance, c.status, c.created_at createdAt,
              COALESCE(l.name, c.level, '') levelName, COALESCE(l.discount_rate, 100) rate
       FROM wholesale_customer c
       LEFT JOIN wholesale_level l ON l.id=c.level_id
       WHERE ${w}
       ORDER BY c.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, args);
        return {
            total: Number(total?.c || 0), page, size,
            list: rows.map((r) => ({
                id: Number(r.id), name: r.name, code: r.code || '', area: r.area || '',
                levelId: r.levelId ? Number(r.levelId) : null, levelName: r.levelName || '',
                rate: Number(r.rate || 100),
                contact: r.contact || '', phone: r.phone || '', address: r.address || '',
                remark: r.remark || '', balance: Number(r.balance || 0), status: Number(r.status),
                creditLimit: Number(r.credit_limit || 0),
                creditBalance: Number(r.credit_balance || 0),
                creditAvailable: Math.round((Number(r.credit_limit || 0) - Number(r.credit_balance || 0)) * 100) / 100,
                createdAt: r.createdAt,
            })),
        };
    }
    async saveCustomer(body) {
        const storeId = (0, context_1.currentStoreId)();
        const name = String(body?.name || '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '客户名称不能为空');
        let levelId = body?.levelId ? Number(body.levelId) : 0;
        let levelName = '';
        if (!levelId) {
            const def = await this.db.one('SELECT id, name FROM wholesale_level WHERE store_id IN (0,?) ORDER BY is_default DESC, id LIMIT 1', [storeId]);
            levelId = def ? Number(def.id) : 0;
            levelName = def?.name || '';
        }
        else {
            const l = await this.db.one('SELECT name FROM wholesale_level WHERE id=?', [levelId]);
            levelName = l?.name || '';
        }
        const data = {
            store_id: storeId,
            name,
            code: body?.code || '',
            area: body?.area || '',
            level_id: levelId || null,
            level: levelName,
            contact: body?.contact || '',
            phone: body?.phone || '',
            address: body?.address || '',
            remark: body?.remark || '',
            status: Number(body?.status ?? 1),
            balance: Number(body?.balance || 0).toFixed(2),
            credit_limit: Number(body?.creditLimit || 0).toFixed(2),
            is_deleted: 0,
        };
        const id = Number(body?.id) || 0;
        if (id) {
            await this.db.update('wholesale_customer', id, data);
            return { id };
        }
        if (!data.code) {
            const cfg = await this.codes.settings();
            if (cfg.customer.auto) {
                data.code = await this.codes.next('customer', { area: String(body?.area || ''), storeId });
            }
        }
        data.created_at = new Date();
        const newId = await this.db.insert('wholesale_customer', data);
        return { id: newId };
    }
    async deleteCustomer(id) {
        const storeId = (0, context_1.currentStoreId)();
        const used = await this.db.one('SELECT COUNT(*) c FROM wholesale_order WHERE customer_id=? AND store_id=?', [id, storeId]);
        if (Number(used?.c || 0) > 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该客户已有批发单，不能删除（可停用）');
        await this.db.execute('UPDATE wholesale_customer SET is_deleted=1 WHERE id=? AND store_id=?', [id, storeId]);
        return { ok: true };
    }
    async productsFor(q) {
        const storeId = (0, context_1.currentStoreId)();
        const kw = String(q?.keyword || '').trim();
        const limit = Math.min(Math.max(Number(q?.limit) || 20, 1), 100);
        const levelId = Number(q?.levelId) || 0;
        const customerId = Number(q?.customerId) || 0;
        const rate = levelId
            ? Number((await this.db.one('SELECT discount_rate r FROM wholesale_level WHERE id=?', [levelId]))?.r ?? 100)
            : 100;
        const where = ['p.is_deleted=0', 'p.status IN (1,2,3)', 'p.store_id IN (0,?)'];
        const args = [storeId];
        if (kw) {
            where.push('(p.name LIKE ? OR p.barcode=? OR p.sku=?)');
            args.push(`%${kw}%`, kw, kw);
        }
        const rows = await this.db.query(`SELECT p.id, p.name, p.sku, p.barcode, p.sale_price salePrice, p.cost_price costPrice,
              COALESCE(u.name,'') unit,
              (SELECT pp.price FROM product_price pp
                WHERE pp.product_id=p.id AND pp.price_type=2 AND pp.status=1 AND pp.level_id=?
                ORDER BY pp.id DESC LIMIT 1) levelPrice,
              (SELECT cp.price FROM wholesale_customer_price cp
                WHERE cp.customer_id=? AND cp.product_id=p.id) custPrice
       FROM product p LEFT JOIN product_unit u ON u.id=p.unit_id
       WHERE ${where.join(' AND ')}
       ORDER BY p.id ASC LIMIT ${limit}`, [levelId || -1, customerId || 0, ...args]);
        return rows.map((r) => {
            const sale = Number(r.salePrice || 0);
            const lp = r.levelPrice;
            const cp = r.custPrice;
            const price = cp != null ? Number(cp)
                : (lp != null ? Number(lp) : Math.round(sale * rate) / 100);
            const priceFrom = cp != null ? 'customer' : (lp != null ? 'level' : (rate < 100 ? 'discount' : 'sale'));
            return {
                productId: Number(r.id), name: r.name, sku: r.sku, barcode: r.barcode || '',
                unit: r.unit, salePrice: sale, costPrice: Number(r.costPrice || 0),
                price: Math.round(price * 100) / 100,
                priceFrom,
                priceFromText: PRICE_FROM_TEXT[priceFrom] || '',
            };
        });
    }
    async ordersPaged(q) {
        const storeId = (0, context_1.currentStoreId)();
        const page = Math.max(1, Number(q?.page) || 1);
        const size = Math.min(Math.max(Number(q?.size) || 20, 5), 200);
        const kw = String(q?.keyword || '').trim();
        const allStores = !!(0, context_1.currentUser)().isHeadquarters && !storeId;
        const where = [allStores ? '1=1' : 'o.store_id=?'];
        const args = allStores ? [] : [storeId];
        if (kw) {
            where.push('(o.order_no LIKE ? OR c.name LIKE ?)');
            args.push(`%${kw}%`, `%${kw}%`);
        }
        if (q?.status) {
            where.push('o.status=?');
            args.push(Number(q.status));
        }
        if (q?.customerId) {
            where.push('o.customer_id=?');
            args.push(Number(q.customerId));
        }
        const w = where.join(' AND ');
        const total = await this.db.one(`SELECT COUNT(*) c FROM wholesale_order o LEFT JOIN wholesale_customer c ON c.id=o.customer_id WHERE ${w}`, args);
        const rows = await this.db.query(`SELECT o.id, o.order_no orderNo, o.customer_id customerId, c.name customerName,
              COALESCE(o.level_name, c.level, '') levelName,
              o.total_qty totalQty, o.total_amount totalAmount, o.cost_amount costAmount,
              o.profit_amount profitAmount, o.return_amount returnAmount, o.status, o.remark,
              DATE_FORMAT(o.created_at,'%Y-%m-%d %H:%i:%s') createdAt, DATE_FORMAT(o.shipped_at,'%Y-%m-%d %H:%i:%s') shippedAt
       FROM wholesale_order o LEFT JOIN wholesale_customer c ON c.id=o.customer_id
       WHERE ${w} ORDER BY o.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, args);
        return {
            total: Number(total?.c || 0), page, size,
            list: rows.map((r) => ({
                id: Number(r.id), orderNo: r.orderNo, customerId: Number(r.customerId),
                customerName: r.customerName || '', levelName: r.levelName || '',
                totalQty: Number(r.totalQty || 0), totalAmount: Number(r.totalAmount || 0),
                costAmount: Number(r.costAmount || 0), profitAmount: Number(r.profitAmount || 0),
                returnAmount: Number(r.returnAmount || 0), status: Number(r.status),
                remark: r.remark || '', createdAt: r.createdAt, shippedAt: r.shippedAt,
            })),
        };
    }
    async orderDetail(id) {
        const storeId = (0, context_1.currentStoreId)();
        const o = await this.db.one(`SELECT o.*, DATE_FORMAT(o.created_at,'%Y-%m-%d %H:%i:%s') created_s, DATE_FORMAT(o.shipped_at,'%Y-%m-%d %H:%i:%s') shipped_s, c.name customerName, c.phone, c.contact
       FROM wholesale_order o LEFT JOIN wholesale_customer c ON c.id=o.customer_id
       WHERE o.id=? AND (?=0 OR o.store_id=?)`, [id, storeId, storeId]);
        if (!o)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '批发单不存在');
        const items = await this.db.query('SELECT * FROM wholesale_order_item WHERE order_id=? ORDER BY id', [id]);
        return {
            id: Number(o.id), orderNo: o.order_no, customerId: Number(o.customer_id),
            customerName: o.customerName || '', contact: o.contact || '', phone: o.phone || '',
            levelName: o.level_name || '', totalQty: Number(o.total_qty || 0),
            totalAmount: Number(o.total_amount || 0), costAmount: Number(o.cost_amount || 0),
            profitAmount: Number(o.profit_amount || 0), returnAmount: Number(o.return_amount || 0),
            status: Number(o.status), remark: o.remark || '', createdAt: o.created_s, shippedAt: o.shipped_s,
            items: items.map((i) => ({
                productId: Number(i.product_id), productName: i.product_name || '',
                qty: Number(i.qty), price: Number(i.price), amount: Number(i.amount),
                costPrice: Number(i.cost_price || 0),
            })),
        };
    }
    async createOrder(body) {
        const storeId = (0, context_1.currentStoreId)();
        const customerId = Number(body?.customerId) || 0;
        if (!customerId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先选批发客户');
        const cust = await this.assertCustomer(customerId);
        if (Number(cust.status) !== 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该客户已停用，不能开单');
        const payType = Number(body?.payType) === 2 ? 2 : 1;
        const rawItems = Array.isArray(body?.items) ? body.items : [];
        const items = rawItems
            .map((i) => ({
            productId: Number(i.productId) || 0,
            qty: Number(i.qty) || 0,
            price: Number(i.price) || 0,
        }))
            .filter((i) => i.productId > 0 && i.qty > 0);
        if (!items.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '批发单至少要有一样商品');
        const priced = await this.priceItems(cust.level_id, items, customerId);
        const totalQty = priced.reduce((s, i) => s + i.qty, 0);
        const totalAmount = priced.reduce((s, i) => s + i.amount, 0);
        const costAmount = priced.reduce((s, i) => s + i.costPrice * i.qty, 0);
        const orderNo = this.seq.orderNo(storeId, 'PF');
        const newId = await this.db.transaction(async (tx) => {
            if (payType === 2) {
                const c = await tx.one('SELECT credit_limit, credit_balance FROM wholesale_customer WHERE id=? FOR UPDATE', [customerId]);
                const limit = Number(c?.credit_limit || 0);
                const used = Number(c?.credit_balance || 0);
                if (limit <= 0)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该客户没有开赊账额度，不能挂账，请先到客户档案设额度');
                if (used + totalAmount > limit + 0.001) {
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `超出赊账额度：额度 ${limit.toFixed(2)}，已挂 ${used.toFixed(2)}，本单 ${totalAmount.toFixed(2)}`);
                }
            }
            const oid = await tx.insert('wholesale_order', {
                store_id: storeId,
                order_no: orderNo,
                customer_id: customerId,
                level_id: cust.level_id || null,
                level_name: cust.level || '',
                total_qty: totalQty.toFixed(3),
                total_amount: totalAmount.toFixed(2),
                pay_type: payType,
                cost_amount: costAmount.toFixed(2),
                profit_amount: (totalAmount - costAmount).toFixed(2),
                return_amount: '0.00',
                status: 1,
                operator_id: (0, context_1.currentUser)().userId,
                remark: body?.remark || '',
                created_at: new Date(),
            });
            for (const it of priced) {
                await tx.insert('wholesale_order_item', {
                    order_id: oid, product_id: it.productId, product_name: it.productName,
                    qty: it.qty.toFixed(3), price: it.price.toFixed(2),
                    cost_price: it.costPrice.toFixed(2), amount: it.amount.toFixed(2),
                });
            }
            if (payType === 2 && totalAmount > 0) {
                await this.writeCreditLedger(tx, {
                    storeId, customerId, bizType: 1, billNo: orderNo,
                    amount: totalAmount, remark: '批发单挂账', operator: this.operatorName(),
                });
            }
            for (const it of priced) {
                if (!it.manual)
                    continue;
                await tx.execute(`INSERT INTO wholesale_customer_price
             (store_id, customer_id, product_id, price, source, last_order_no, updated_by, created_at)
           VALUES (?, ?, ?, ?, 1, ?, ?, NOW())
           ON DUPLICATE KEY UPDATE price=VALUES(price), last_order_no=VALUES(last_order_no),
                                   source=1, updated_by=VALUES(updated_by)`, [storeId, customerId, it.productId, it.price.toFixed(2), orderNo, this.operatorName()]);
            }
            return oid;
        });
        return { id: newId, orderNo, payType };
    }
    operatorName() {
        const me = (0, context_1.currentUser)();
        return me?.realName || me?.username || '';
    }
    async assertCustomer(customerId) {
        const cid = Number(customerId) || 0;
        if (!cid)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先选批发客户');
        const c = await this.db.one(`SELECT id, name, level_id, level, status, store_id, credit_limit, credit_balance
         FROM wholesale_customer WHERE id=? AND is_deleted=0`, [cid]);
        if (!c)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '批发客户不存在');
        const sid = Number(c.store_id ?? 0);
        if (sid > 0)
            (0, context_1.assertStoreAccess)(sid);
        return c;
    }
    async writeCreditLedger(tx, p) {
        const c = await tx.one('SELECT credit_balance FROM wholesale_customer WHERE id=? FOR UPDATE', [p.customerId]);
        if (!c)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '批发客户不存在');
        const before = Number(c.credit_balance || 0);
        const after = Math.round((before + p.amount) * 100) / 100;
        await tx.execute('UPDATE wholesale_customer SET credit_balance=? WHERE id=?', [after.toFixed(2), p.customerId]);
        await tx.insert('wholesale_credit_ledger', {
            store_id: p.storeId, customer_id: p.customerId, biz_type: p.bizType,
            bill_no: p.billNo, amount: p.amount.toFixed(2), balance: after.toFixed(2),
            remark: p.remark || '', operator: p.operator || '', created_at: new Date(),
        });
        return { before, after };
    }
    async priceItems(levelId, items, customerId = 0) {
        const ids = items.map((i) => i.productId);
        const rows = await this.db.query(`SELECT p.id, p.name, p.sale_price salePrice, p.cost_price costPrice,
              (SELECT pp.price FROM product_price pp
                 WHERE pp.product_id=p.id AND pp.price_type=2 AND pp.status=1 AND pp.level_id=?
                 ORDER BY pp.id DESC LIMIT 1) levelPrice,
              (SELECT cp.price FROM wholesale_customer_price cp
                 WHERE cp.customer_id=? AND cp.product_id=p.id) custPrice
       FROM product p WHERE p.id IN (${ids.map(() => '?').join(',')}) AND p.is_deleted=0`, [Number(levelId) || -1, Number(customerId) || 0, ...ids]);
        const map = new Map(rows.map((r) => [Number(r.id), r]));
        const rate = levelId
            ? Number((await this.db.one('SELECT discount_rate r FROM wholesale_level WHERE id=?', [levelId]))?.r ?? 100)
            : 100;
        return items.map((i) => {
            const p = map.get(i.productId);
            if (!p)
                throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, `商品 ${i.productId} 不存在或已删除`);
            const sale = Number(p.salePrice || 0);
            const auto = p.custPrice != null ? Number(p.custPrice)
                : (p.levelPrice != null ? Number(p.levelPrice) : Math.round(sale * rate) / 100);
            const price = Math.round((i.price > 0 ? i.price : auto) * 100) / 100;
            const manual = i.price > 0 && Math.abs(price - auto) >= 0.01;
            if (manual && auto > 0) {
                const me = (0, context_1.currentUser)();
                if (!me.isSuper) {
                    const limit = Math.max(0, Number(me.wholesalePriceDownLimit || 0));
                    const lowest = Math.round(auto * (100 - limit)) / 100;
                    if (price < lowest - 0.001) {
                        throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${p.name}」批发价 ${price.toFixed(2)} 元低于允许下限 ${lowest.toFixed(2)} 元（批发价 ${auto.toFixed(2)} 元下浮上限 ${limit}%）`);
                    }
                }
            }
            return {
                productId: i.productId,
                productName: p.name,
                qty: Math.round(i.qty * 1000) / 1000,
                price,
                auto: Math.round(auto * 100) / 100,
                manual,
                priceFrom: p.custPrice != null ? 'customer' : (p.levelPrice != null ? 'level' : (rate < 100 ? 'discount' : 'sale')),
                costPrice: Number(p.costPrice || 0),
                amount: Math.round(price * i.qty * 100) / 100,
            };
        });
    }
    async shipOrder(id) {
        const storeId0 = (0, context_1.currentStoreId)();
        const o = await this.db.one('SELECT * FROM wholesale_order WHERE id=? AND (?=0 OR store_id=?)', [id, storeId0, storeId0]);
        if (!o)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '批发单不存在');
        const storeId = Number(o.store_id) || storeId0;
        if (Number(o.status) !== 1)
            throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, '这张单不是待出库状态');
        const items = await this.db.query('SELECT product_id, product_name, qty, cost_price FROM wholesale_order_item WHERE order_id=?', [id]);
        const payload = items.map((i) => ({
            product_id: Number(i.product_id), product_name: i.product_name,
            qty: String(i.qty), cost_price: Number(i.cost_price || 0).toFixed(2),
        }));
        await this.db.transaction(async (tx) => {
            const deducted = await this.inv.deduct(tx, storeId, payload, true);
            await this.inv.writeSalesOutbound(tx, storeId, o.order_no, deducted);
            const r = await tx.execute('UPDATE wholesale_order SET status=2, shipped_at=NOW() WHERE id=? AND status=1', [id]);
            if (!r.affectedRows)
                throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, '这张单已经被出库过了');
        });
        return { ok: true };
    }
    async cancelOrder(id) {
        const storeId = (0, context_1.currentStoreId)();
        const row = await this.db.one('SELECT id, order_no, store_id, status FROM wholesale_order WHERE id=? AND (?=0 OR store_id=?)', [id, storeId, storeId]);
        if (!row)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '批发单不存在，或不属于当前门店');
        const st = Number(row.status);
        if (st === 9)
            throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, `批发单 ${row.order_no} 已作废，不用再作废一次`);
        if (st !== 1) {
            const label = this.orderStatusText(st);
            throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, `只有待出库的单子能作废，${row.order_no} 当前是「${label}」`);
        }
        const r = await this.db.execute('UPDATE wholesale_order SET status=9 WHERE id=? AND store_id=? AND status=1', [id, Number(row.store_id)]);
        if (!r.affectedRows) {
            const now = await this.db.one('SELECT status FROM wholesale_order WHERE id=?', [id]);
            throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, `批发单状态已变化（当前「${this.orderStatusText(Number(now?.status ?? 9))}」），请刷新后再试`);
        }
        return { ok: true };
    }
    orderStatusText(st) {
        if (st === 1)
            return '待出库';
        if (st === 2)
            return '已出库';
        if (st === 3)
            return '已结算';
        if (st === 9)
            return '已作废';
        return '未知状态';
    }
    async returnsPaged(q) {
        const storeId = (0, context_1.currentStoreId)();
        const page = Math.max(1, Number(q?.page) || 1);
        const size = Math.min(Math.max(Number(q?.size) || 20, 5), 200);
        const hqAll = (0, context_1.currentUser)().isHeadquarters && !storeId;
        const where = [hqAll ? '1=1' : 'r.store_id=?'];
        const args = hqAll ? [] : [storeId];
        const kw = String(q?.keyword || '').trim();
        if (kw) {
            where.push('(r.return_no LIKE ? OR r.related_no LIKE ? OR c.name LIKE ?)');
            args.push(`%${kw}%`, `%${kw}%`, `%${kw}%`);
        }
        if (q?.status) {
            where.push('r.status=?');
            args.push(Number(q.status));
        }
        const w = where.join(' AND ');
        const total = await this.db.one(`SELECT COUNT(*) c FROM wholesale_return r LEFT JOIN wholesale_customer c ON c.id=r.customer_id WHERE ${w}`, args);
        const rows = await this.db.query(`SELECT r.id, r.return_no returnNo, r.related_no relatedNo, r.customer_id customerId,
              c.name customerName, r.total_amount totalAmount, r.status, r.remark, DATE_FORMAT(r.created_at,'%Y-%m-%d %H:%i:%s') createdAt
       FROM wholesale_return r LEFT JOIN wholesale_customer c ON c.id=r.customer_id
       WHERE ${w} ORDER BY r.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, args);
        return {
            total: Number(total?.c || 0), page, size,
            list: rows.map((r) => ({
                id: Number(r.id), returnNo: r.returnNo, relatedNo: r.relatedNo || '',
                customerId: Number(r.customerId), customerName: r.customerName || '',
                totalAmount: Number(r.totalAmount || 0), status: Number(r.status),
                remark: r.remark || '', createdAt: r.createdAt,
            })),
        };
    }
    async returnDetail(id) {
        const storeId = (0, context_1.currentStoreId)();
        const r = await this.db.one(`SELECT r.*, DATE_FORMAT(r.created_at,'%Y-%m-%d %H:%i:%s') created_s, c.name customerName FROM wholesale_return r
       LEFT JOIN wholesale_customer c ON c.id=r.customer_id
       WHERE r.id=? AND IF(?=0, 1=1, r.store_id=?)`, [id, storeId, storeId]);
        if (!r)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '退货单不存在');
        const items = await this.db.query('SELECT * FROM wholesale_return_item WHERE return_id=?', [id]);
        return {
            id: Number(r.id), returnNo: r.return_no, relatedNo: r.related_no || '',
            customerId: Number(r.customer_id), customerName: r.customerName || '',
            totalAmount: Number(r.total_amount || 0), status: Number(r.status),
            remark: r.remark || '', createdAt: r.created_s,
            items: items.map((i) => ({
                productId: Number(i.product_id), productName: i.product_name || '',
                qty: Number(i.qty), price: Number(i.price), amount: Number(i.amount),
            })),
        };
    }
    async returnable(orderId) {
        const storeId = (0, context_1.currentStoreId)();
        const o = await this.db.one('SELECT id, order_no, customer_id, status, store_id FROM wholesale_order WHERE id=? AND IF(?=0, 1=1, store_id=?)', [orderId, storeId, storeId]);
        if (!o)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '批发单不存在');
        if (Number(o.status) !== 2)
            throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, '只有已出库的批发单才能退货');
        const items = await this.db.query(`SELECT i.product_id productId, i.product_name productName, i.qty qty, i.price price,
              COALESCE((SELECT SUM(ri.qty) FROM wholesale_return_item ri
                          JOIN wholesale_return r ON r.id=ri.return_id
                         WHERE r.order_id=? AND r.status=2 AND ri.product_id=i.product_id),0) returned
       FROM wholesale_order_item i WHERE i.order_id=? ORDER BY i.id`, [orderId, orderId]);
        return {
            orderId: Number(o.id), orderNo: o.order_no, customerId: Number(o.customer_id),
            items: items.map((i) => ({
                productId: Number(i.productId), productName: i.productName,
                qty: Number(i.qty), returned: Number(i.returned || 0),
                canReturn: Math.max(0, Number(i.qty) - Number(i.returned || 0)),
                price: Number(i.price),
            })).filter((i) => i.canReturn > 0),
        };
    }
    async createReturn(body) {
        const storeId = (0, context_1.currentStoreId)();
        const orderId = Number(body?.orderId) || 0;
        if (!orderId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择要退的原批发单');
        const avail = await this.returnable(orderId);
        const availMap = new Map(avail.items.map((i) => [i.productId, i]));
        const items = (Array.isArray(body?.items) ? body.items : [])
            .map((i) => ({ productId: Number(i.productId) || 0, qty: Number(i.qty) || 0 }))
            .filter((i) => i.productId > 0 && i.qty > 0);
        if (!items.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '至少退一样商品');
        const lines = items.map((i) => {
            const src = availMap.get(i.productId);
            if (!src)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这件商品不在这张批发单里');
            if (i.qty > src.canReturn) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${src.productName}」最多还能退 ${src.canReturn}`);
            }
            return {
                productId: i.productId, productName: src.productName,
                qty: Math.round(i.qty * 1000) / 1000, price: src.price,
                amount: new decimal_js_1.default(src.price).mul(i.qty).toDecimalPlaces(2),
            };
        });
        const totalAmount = lines.reduce((s, l) => s.add(l.amount), new decimal_js_1.default(0)).toDecimalPlaces(2);
        const returnNo = this.seq.orderNo(storeId, 'PT');
        const newId = await this.db.transaction(async (tx) => {
            const rid = await tx.insert('wholesale_return', {
                store_id: storeId, return_no: returnNo, order_id: orderId,
                customer_id: avail.customerId, related_no: avail.orderNo,
                total_amount: totalAmount.toFixed(2), status: 1,
                operator_id: (0, context_1.currentUser)().userId, remark: body?.remark || '', created_at: new Date(),
            });
            for (const l of lines) {
                await tx.insert('wholesale_return_item', {
                    return_id: rid, product_id: l.productId, product_name: l.productName,
                    qty: l.qty.toFixed(3), price: l.price.toFixed(2), amount: l.amount.toFixed(2),
                });
            }
            return rid;
        });
        return { id: newId, returnNo };
    }
    async confirmReturn(id) {
        let storeId = (0, context_1.currentStoreId)();
        if (!storeId) {
            const any0 = await this.db.one('SELECT store_id FROM wholesale_return WHERE id=?', [id]);
            if (!any0)
                throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '退货单不存在');
            storeId = Number(any0.store_id);
        }
        const r = await this.db.one('SELECT * FROM wholesale_return WHERE id=? AND store_id=?', [id, storeId]);
        if (!r)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '退货单不存在');
        if (Number(r.status) !== 1)
            throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, '这张退货单不是待确认状态');
        const items = await this.db.query('SELECT * FROM wholesale_return_item WHERE return_id=?', [id]);
        await this.db.transaction(async (tx) => {
            const defaultWh = await this.inv.defaultWarehouseId(tx, storeId);
            const segMap = new Map();
            if (r.related_no) {
                const orig = await tx.query(`SELECT ci.product_id, ci.batch_no, ci.qty, ci.cost_price, h.warehouse_id
             FROM stock_change_item ci
             JOIN stock_change_order h ON h.id = ci.change_id
            WHERE h.related_no=? AND h.type=3 AND h.store_id=?
            ORDER BY h.id ASC, ci.id ASC`, [r.related_no, storeId]);
                for (const x of orig) {
                    const pid = Number(x.product_id);
                    if (!segMap.has(pid))
                        segMap.set(pid, []);
                    segMap.get(pid).push({
                        warehouseId: Number(x.warehouse_id) || defaultWh,
                        batchNo: x.batch_no ? String(x.batch_no) : null,
                        qty: new decimal_js_1.default(x.qty ?? 0),
                        price: new decimal_js_1.default(x.cost_price ?? 0),
                    });
                }
            }
            const method = await this.batch.method(tx);
            const allocByWh = new Map();
            let lineNo = 0;
            for (const i of items) {
                const qty = new decimal_js_1.default(i.qty ?? 0);
                if (qty.lte(0))
                    continue;
                const pid = Number(i.product_id);
                const productRow = await tx.one('SELECT cost_price c FROM product WHERE id=?', [pid]);
                const productCost = new decimal_js_1.default(productRow?.c ?? 0);
                const fallbackPrice = productCost.gt(0) ? productCost : new decimal_js_1.default(i.price || 0);
                const alloc = this.batch.allocBack(segMap.get(pid) ?? [], qty, new decimal_js_1.default(0), {
                    warehouseId: defaultWh, price: fallbackPrice,
                });
                const managed = await this.batch.managed(tx, pid, method);
                for (const a of alloc) {
                    lineNo += 1;
                    let batchNo = null;
                    if (managed) {
                        batchNo = await this.batch.addBackAtCost(tx, {
                            storeId, warehouseId: a.warehouseId, productId: pid, batchNo: a.batchNo,
                            qty: a.qty, price: a.price, sourceType: 5, sourceNo: r.return_no, lineNo,
                        });
                    }
                    if (!allocByWh.has(a.warehouseId))
                        allocByWh.set(a.warehouseId, []);
                    allocByWh.get(a.warehouseId).push({ productId: pid, batchNo, qty: a.qty, price: a.price });
                }
            }
            for (const [wh, list] of allocByWh) {
                const byProduct = new Map();
                for (const x of list)
                    byProduct.set(x.productId, (byProduct.get(x.productId) ?? new decimal_js_1.default(0)).add(x.qty));
                for (const [pid, q] of byProduct) {
                    const productRow = await tx.one('SELECT cost_price c FROM product WHERE id=?', [pid]);
                    const cp = new decimal_js_1.default(productRow?.c ?? 0);
                    await tx.execute(`INSERT INTO inventory (store_id, warehouse_id, product_id, quantity, locked_quantity, available_quantity, cost_price, safety_stock)
             VALUES (?, ?, ?, ?, '0.000', ?, ?, '0.000')
             ON DUPLICATE KEY UPDATE quantity=quantity+VALUES(quantity),
                                     available_quantity=available_quantity+VALUES(available_quantity)`, [storeId, wh, pid, q.toFixed(3), q.toFixed(3), cp.toDecimalPlaces(2).toFixed(2)]);
                }
            }
            for (const [wh, list] of allocByWh) {
                const totalQty = list.reduce((s, x) => s.add(x.qty), new decimal_js_1.default(0));
                const totalAmount = list.reduce((s, x) => s.add(x.qty.mul(x.price)), new decimal_js_1.default(0));
                const changeId = await tx.insert('stock_change_order', {
                    store_id: storeId, change_no: this.seq.orderNo(storeId, 'QR'), type: 5,
                    warehouse_id: wh, related_no: r.return_no,
                    total_qty: totalQty.toFixed(3), total_amount: totalAmount.toDecimalPlaces(2).toFixed(2),
                    status: 2, operator_id: (0, context_1.currentUser)().userId, remark: '批发退货入库', created_at: new Date(),
                });
                for (const x of list) {
                    await tx.insert('stock_change_item', {
                        change_id: changeId, store_id: storeId, product_id: x.productId,
                        qty: x.qty.toFixed(3), cost_price: x.price.toDecimalPlaces(2).toFixed(2),
                        amount: x.qty.mul(x.price).toDecimalPlaces(2).toFixed(2),
                        batch_no: x.batchNo ?? null,
                    });
                }
            }
            const upd = await tx.execute('UPDATE wholesale_return SET status=2 WHERE id=? AND status=1', [id]);
            if (!upd.affectedRows)
                throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, '这张退货单已经确认过了');
            if (r.order_id) {
                await tx.execute('UPDATE wholesale_order SET return_amount = return_amount + ? WHERE id=?', [Number(r.total_amount).toFixed(2), r.order_id]);
                const ord = await tx.one('SELECT order_no, pay_type, customer_id FROM wholesale_order WHERE id=?', [r.order_id]);
                if (ord && Number(ord.pay_type) === 2 && Number(r.total_amount) > 0) {
                    await this.writeCreditLedger(tx, {
                        storeId, customerId: Number(ord.customer_id), bizType: 3,
                        billNo: r.return_no, amount: -Number(r.total_amount),
                        remark: `退货冲减（原单 ${ord.order_no}）`, operator: this.operatorName(),
                    });
                }
            }
        });
        return { ok: true };
    }
    async cancelReturn(id) {
        const storeId = (0, context_1.currentStoreId)();
        const row = await this.db.one('SELECT id, return_no, store_id, status FROM wholesale_return WHERE id=? AND (?=0 OR store_id=?)', [id, storeId, storeId]);
        if (!row)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '批发退货单不存在，或不属于当前门店');
        const st = Number(row.status);
        if (st === 9)
            throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, `退货单 ${row.return_no} 已作废，不用再作废一次`);
        if (st !== 1) {
            throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, `只有待确认的退货单能作废，${row.return_no} 当前是「${st === 2 ? '已确认入库' : '未知状态'}」`);
        }
        const r = await this.db.execute('UPDATE wholesale_return SET status=9 WHERE id=? AND store_id=? AND status=1', [id, Number(row.store_id)]);
        if (!r.affectedRows)
            throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, '退货单状态已变化，请刷新后再试');
        return { ok: true };
    }
    async customerPrices(customerId, q) {
        const cid = Number(customerId) || 0;
        if (!cid)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先选批发客户');
        const cust = await this.assertCustomer(cid);
        const kw = String(q?.keyword || '').trim();
        const where = ['cp.customer_id=?'];
        const args = [cid];
        if (kw) {
            where.push('(p.name LIKE ? OR p.barcode=? OR p.sku=?)');
            args.push(`%${kw}%`, kw, kw);
        }
        const rows = await this.db.query(`SELECT cp.id, cp.product_id, cp.price, cp.source, cp.last_order_no, cp.updated_at, cp.updated_by,
              p.name product_name, p.barcode, p.sku, p.sale_price,
              (SELECT pp.price FROM product_price pp
                WHERE pp.product_id=p.id AND pp.price_type=2 AND pp.status=1 AND pp.level_id=?
                ORDER BY pp.id DESC LIMIT 1) level_price
       FROM wholesale_customer_price cp JOIN product p ON p.id=cp.product_id
       WHERE ${where.join(' AND ')}
       ORDER BY cp.updated_at DESC, cp.id DESC LIMIT 500`, [Number(cust.level_id) || -1, ...args]);
        return {
            customerId: cid,
            customerName: cust.name,
            creditLimit: Number(cust.credit_limit || 0),
            creditBalance: Number(cust.credit_balance || 0),
            records: rows.map((r) => ({
                id: Number(r.id), productId: Number(r.product_id), productName: r.product_name,
                barcode: r.barcode || '', sku: r.sku || '',
                salePrice: Number(r.sale_price || 0),
                levelPrice: r.level_price != null ? Number(r.level_price) : null,
                price: Number(r.price),
                source: Number(r.source), sourceText: Number(r.source) === 2 ? '档案维护' : '开单改价记住',
                lastOrderNo: r.last_order_no || '', updatedAt: r.updated_at, updatedBy: r.updated_by || '',
            })),
        };
    }
    async saveCustomerPrice(body) {
        const storeId = (0, context_1.currentStoreId)();
        const customerId = Number(body?.customerId) || 0;
        const productId = Number(body?.productId) || 0;
        const price = Number(body?.price);
        if (!customerId || !productId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '客户和商品都要选');
        if (!(price > 0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '专属单价必须大于 0');
        await this.assertCustomer(customerId);
        const p = await this.db.one('SELECT id FROM product WHERE id=? AND is_deleted=0', [productId]);
        if (!p)
            throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, '商品不存在');
        await this.db.execute(`INSERT INTO wholesale_customer_price
         (store_id, customer_id, product_id, price, source, updated_by, created_at)
       VALUES (?, ?, ?, ?, 2, ?, NOW())
       ON DUPLICATE KEY UPDATE price=VALUES(price), source=2, updated_by=VALUES(updated_by)`, [storeId, customerId, productId, price.toFixed(2), this.operatorName()]);
        return { ok: true };
    }
    async deleteCustomerPrice(customerId, productId) {
        await this.assertCustomer(customerId);
        const r = await this.db.execute('DELETE FROM wholesale_customer_price WHERE customer_id=? AND product_id=?', [Number(customerId) || 0, Number(productId) || 0]);
        if (!r.affectedRows)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这条专属价已经不在了');
        return { ok: true };
    }
    async creditOverview(q) {
        const storeId = (0, context_1.currentStoreId)();
        const kw = String(q?.keyword || '').trim();
        const page = Math.max(1, Number(q?.page) || 1);
        const size = Math.min(Math.max(Number(q?.size) || 20, 1), 200);
        const where = ['c.is_deleted=0', 'c.store_id IN (0,?)'];
        const args = [storeId];
        if (kw) {
            where.push('(c.name LIKE ? OR c.code=? OR c.phone=?)');
            args.push(`%${kw}%`, kw, kw);
        }
        const onlyDebt = String(q?.onlyDebt || '') === '1';
        if (onlyDebt)
            where.push('c.credit_balance > 0');
        const total = Number((await this.db.one(`SELECT COUNT(*) n FROM wholesale_customer c WHERE ${where.join(' AND ')}`, args))?.n || 0);
        const rows = await this.db.query(`SELECT c.id, c.name, c.code, c.phone, c.level, c.credit_limit, c.credit_balance,
              COALESCE(l.name, c.level, '') level_name
       FROM wholesale_customer c LEFT JOIN wholesale_level l ON l.id=c.level_id
       WHERE ${where.join(' AND ')}
       ORDER BY c.credit_balance DESC, c.id ASC LIMIT ${size} OFFSET ${(page - 1) * size}`, args);
        const stat = await this.db.one(`SELECT COALESCE(SUM(credit_balance),0) debt, COALESCE(SUM(credit_limit),0) quota,
              COALESCE(SUM(CASE WHEN credit_balance>0 THEN 1 ELSE 0 END),0) debtCustomers
       FROM wholesale_customer WHERE is_deleted=0 AND store_id IN (0,?)`, [storeId]);
        return {
            list: rows.map((r) => ({
                id: Number(r.id), name: r.name, code: r.code || '', phone: r.phone || '',
                levelName: r.level_name || '',
                creditLimit: Number(r.credit_limit || 0),
                creditBalance: Number(r.credit_balance || 0),
                creditAvailable: Math.round((Number(r.credit_limit || 0) - Number(r.credit_balance || 0)) * 100) / 100,
            })),
            total,
            summary: {
                debt: Number(stat?.debt || 0), quota: Number(stat?.quota || 0),
                debtCustomers: Number(stat?.debtCustomers || 0),
            },
        };
    }
    async creditLedger(q) {
        const customerId = Number(q?.customerId) || 0;
        if (!customerId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先选批发客户');
        const page = Math.max(1, Number(q?.page) || 1);
        const size = Math.min(Math.max(Number(q?.size) || 20, 1), 200);
        const cust = await this.assertCustomer(customerId);
        const total = Number((await this.db.one('SELECT COUNT(*) n FROM wholesale_credit_ledger WHERE customer_id=?', [customerId]))?.n || 0);
        const rows = await this.db.query(`SELECT * FROM wholesale_credit_ledger WHERE customer_id=?
       ORDER BY id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, [customerId]);
        return {
            customerId, customerName: cust.name,
            creditLimit: Number(cust.credit_limit || 0),
            creditBalance: Number(cust.credit_balance || 0),
            list: rows.map((r) => ({
                id: Number(r.id), bizType: Number(r.biz_type),
                bizTypeText: CREDIT_BIZ_TEXT[Number(r.biz_type)] || '',
                billNo: r.bill_no || '', amount: Number(r.amount), balance: Number(r.balance),
                remark: r.remark || '', operator: r.operator || '', createdAt: r.created_at,
            })),
            total,
        };
    }
    async createRepay(body) {
        const storeId = (0, context_1.currentStoreId)();
        const customerId = Number(body?.customerId) || 0;
        const amount = Math.round((Number(body?.amount) || 0) * 100) / 100;
        const payMethod = String(body?.payMethod || '现金').slice(0, 30);
        if (!customerId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先选批发客户');
        if (!(amount > 0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '还款金额必须大于 0');
        const cust = await this.assertCustomer(customerId);
        const debt = Number(cust.credit_balance || 0);
        if (debt <= 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这个客户当前没有欠款，不用还款');
        if (amount > debt + 0.001)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `还款金额不能超过当前应收 ${debt.toFixed(2)}`);
        const repayNo = this.seq.orderNo(storeId, 'HK');
        const out = await this.db.transaction(async (tx) => {
            const r = await this.writeCreditLedger(tx, {
                storeId, customerId, bizType: 2, billNo: repayNo,
                amount: -amount, remark: body?.remark || '客户还款', operator: this.operatorName(),
            });
            await tx.insert('wholesale_credit_repay', {
                store_id: storeId, repay_no: repayNo, customer_id: customerId,
                amount: amount.toFixed(2), pay_method: payMethod,
                before_balance: r.before.toFixed(2), after_balance: r.after.toFixed(2),
                remark: body?.remark || '', operator: this.operatorName(),
                status: 1, created_at: new Date(),
            });
            return r;
        });
        return { repayNo, before: out.before, after: out.after };
    }
    async repays(q) {
        const storeId = (0, context_1.currentStoreId)();
        const page = Math.max(1, Number(q?.page) || 1);
        const size = Math.min(Math.max(Number(q?.size) || 20, 1), 200);
        const where = ['r.store_id IN (0,?)'];
        const args = [storeId];
        const customerId = Number(q?.customerId) || 0;
        if (customerId) {
            where.push('r.customer_id=?');
            args.push(customerId);
        }
        const kw = String(q?.keyword || '').trim();
        if (kw) {
            where.push('(r.repay_no LIKE ? OR c.name LIKE ?)');
            args.push(`%${kw}%`, `%${kw}%`);
        }
        const total = Number((await this.db.one(`SELECT COUNT(*) n FROM wholesale_credit_repay r LEFT JOIN wholesale_customer c ON c.id=r.customer_id
       WHERE ${where.join(' AND ')}`, args))?.n || 0);
        const rows = await this.db.query(`SELECT r.*, c.name customer_name FROM wholesale_credit_repay r
       LEFT JOIN wholesale_customer c ON c.id=r.customer_id
       WHERE ${where.join(' AND ')} ORDER BY r.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, args);
        return {
            list: rows.map((r) => ({
                id: Number(r.id), repayNo: r.repay_no, customerId: Number(r.customer_id),
                customerName: r.customer_name || '', amount: Number(r.amount), payMethod: r.pay_method || '',
                beforeBalance: Number(r.before_balance), afterBalance: Number(r.after_balance),
                remark: r.remark || '', operator: r.operator || '', status: Number(r.status),
                createdAt: r.created_at,
            })),
            total,
        };
    }
};
exports.WholesaleService = WholesaleService;
exports.WholesaleService = WholesaleService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        sequence_1.SequenceService,
        inventory_core_service_1.InventoryCoreService,
        code_1.CodeService,
        batch_service_1.BatchService])
], WholesaleService);
//# sourceMappingURL=wholesale.service.js.map