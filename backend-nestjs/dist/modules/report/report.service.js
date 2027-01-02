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
exports.ReportService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const channel_1 = require("../../common/channel");
const number_1 = require("../../common/number");
const datetime_1 = require("../../common/datetime");
let ReportService = class ReportService {
    db;
    constructor(db) {
        this.db = db;
    }
    scopeStore(sql, params) {
        if ((0, context_1.currentStoreId)() > 0)
            return { sql, params };
        const re = /([A-Za-z_]\w*\.)?store_id\s*=\s*\?/g;
        const next = [];
        let out = '';
        let last = 0;
        let pi = 0;
        let m;
        while ((m = re.exec(sql))) {
            for (const ch of sql.slice(last, m.index)) {
                out += ch;
                if (ch === '?')
                    next.push(params[pi++]);
            }
            const alias = m[1] || '';
            out += `${alias}store_id=IF(?=0, ${alias}store_id, ?)`;
            next.push(0, 0);
            pi++;
            last = m.index + m[0].length;
        }
        for (const ch of sql.slice(last)) {
            out += ch;
            if (ch === '?')
                next.push(params[pi++]);
        }
        return { sql: out, params: next };
    }
    q(sql, params) {
        const s = this.scopeStore(sql, params || []);
        return this.db.query(s.sql, s.params);
    }
    one(sql, params) {
        const s = this.scopeStore(sql, params || []);
        return this.db.one(s.sql, s.params);
    }
    async salesSummary(q) {
        const storeId = (0, context_1.currentStoreId)();
        const { from, to } = this.range(q);
        const t = (await this.one(`SELECT COUNT(*) orderCount,
                COALESCE(SUM(total_qty),0) qty,
                COALESCE(SUM(original_amount),0) original,
                COALESCE(SUM(discount_amount),0) discount,
                COALESCE(SUM(promotion_amount),0) promotion,
                COALESCE(SUM(payable_amount),0) payable,
                COALESCE(SUM(paid_amount),0) paid,
                COALESCE(SUM(refunded_amount),0) refund,
                COALESCE(SUM(CASE WHEN member_id IS NOT NULL AND member_id>0 THEN 1 ELSE 0 END),0) memberOrders,
                COALESCE(SUM(CASE WHEN member_id IS NOT NULL AND member_id>0 THEN paid_amount ELSE 0 END),0) memberPaid
         FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)`, [storeId, from, to])) || {};
        const orderCount = Number(t.orderCount || 0);
        const paid = this.n(t.paid);
        const totals = {
            orderCount,
            qty: this.n(t.qty),
            original: this.n(t.original),
            discount: this.n(t.discount),
            promotion: this.n(t.promotion),
            payable: this.n(t.payable),
            paid,
            refund: this.n(t.refund),
            avgTicket: orderCount > 0 ? (0, number_1.r2)(paid / orderCount) : 0,
            avgQty: orderCount > 0 ? (0, number_1.r2)(this.n(t.qty) / orderCount) : 0,
            memberOrders: Number(t.memberOrders || 0),
            memberPaid: this.n(t.memberPaid),
            totalSaving: (0, number_1.r2)(this.n(t.discount) + this.n(t.promotion)),
        };
        const dailyRows = await this.q(`SELECT DATE(created_at) d, COUNT(*) cnt, COALESCE(SUM(paid_amount),0) paid,
              COALESCE(SUM(promotion_amount),0) promotion, COALESCE(SUM(refunded_amount),0) refund
       FROM sales_order
       WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
       GROUP BY DATE(created_at) ORDER BY d`, [storeId, from, to]);
        const dailyMap = new Map(dailyRows.map((r) => [this.dateStr(r.d), r]));
        const daily = [];
        for (const d of this.eachDay(from, to)) {
            const r = dailyMap.get(d);
            daily.push({
                date: d,
                orderCount: r ? Number(r.cnt) : 0,
                paid: r ? this.n(r.paid) : 0,
                promotion: r ? this.n(r.promotion) : 0,
                refund: r ? this.n(r.refund) : 0,
            });
        }
        const payRows = await this.q(`SELECT sp.channel, sp.wallet, COALESCE(pm.name,'') pm_name,
              COUNT(*) cnt, COALESCE(SUM(sp.amount),0) amount
       FROM sales_payment sp
       LEFT JOIN payment_method pm ON UPPER(pm.code)=UPPER(sp.channel) AND pm.is_deleted=0
       WHERE sp.store_id=? AND sp.status=1 AND sp.paid_at >= ? AND sp.paid_at < DATE_ADD(?, INTERVAL 1 DAY)
       GROUP BY sp.channel, sp.wallet, pm.name ORDER BY amount DESC`, [storeId, from, to]);
        const payment = payRows.map((r) => ({
            channel: r.channel,
            wallet: r.wallet || '',
            label: ((0, channel_1.walletLabel)(r.wallet) || '') + (r.pm_name || (0, channel_1.channelLabel)(r.channel)),
            count: Number(r.cnt),
            amount: this.n(r.amount),
        }));
        return { from, to, totals, daily, payment };
    }
    async salesAnalysis(q) {
        const storeId = (0, context_1.currentStoreId)();
        const { from, to } = this.range(q);
        const by = ['product', 'category', 'hour'].includes(String(q.by)) ? String(q.by) : 'product';
        const limit = Math.min(Math.max(Number(q.limit) || 50, 5), 200);
        if (by === 'hour') {
            const rows = await this.q(`SELECT HOUR(created_at) h, COUNT(*) cnt, COALESCE(SUM(paid_amount),0) paid
         FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY HOUR(created_at) ORDER BY h`, [storeId, from, to]);
            const map = new Map(rows.map((r) => [Number(r.h), r]));
            const out = [];
            for (let h = 0; h < 24; h++) {
                const r = map.get(h);
                out.push({
                    name: `${String(h).padStart(2, '0')}:00`,
                    orderCount: r ? Number(r.cnt) : 0,
                    amount: r ? this.n(r.paid) : 0,
                });
            }
            return {
                from, to, by, rows: out,
                totalAmount: (0, number_1.r2)(out.reduce((s, x) => s + x.amount, 0)),
            };
        }
        if (by === 'category') {
            const rows = await this.q(`SELECT COALESCE(c.name,'未分类') name,
                SUM(i.qty) qty,
                SUM(i.subtotal) amount,
                SUM(i.promo_saving) promo,
                SUM(i.subtotal - COALESCE(i.cost_price,0)*i.qty) profit
         FROM sales_order_item i
         JOIN sales_order o ON o.id=i.order_id AND o.status IN (2,3)
         LEFT JOIN product p ON p.id=i.product_id
         LEFT JOIN product_category c ON c.id=p.category_id
         WHERE o.store_id=? AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY COALESCE(c.name,'未分类')
         ORDER BY amount DESC LIMIT ${limit}`, [storeId, from, to]);
            return this.analysisOut(from, to, by, rows);
        }
        const rows = await this.q(`SELECT i.product_name name, i.product_id productId,
              SUM(i.qty) qty, SUM(i.subtotal) amount,
              SUM(i.promo_saving) promo,
              SUM(i.subtotal - COALESCE(i.cost_price,0)*i.qty) profit
       FROM sales_order_item i
       JOIN sales_order o ON o.id=i.order_id AND o.status IN (2,3)
       WHERE o.store_id=? AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
       GROUP BY i.product_id, i.product_name
       ORDER BY amount DESC LIMIT ${limit}`, [storeId, from, to]);
        return this.analysisOut(from, to, by, rows);
    }
    analysisOut(from, to, by, rows) {
        const out = rows.map((r) => ({
            name: r.name,
            productId: r.productId ? Number(r.productId) : undefined,
            qty: this.n(r.qty),
            amount: this.n(r.amount),
            promo: this.n(r.promo),
            profit: (0, number_1.r2)(this.n(r.profit)),
            margin: this.n(r.amount) > 0 ? (0, number_1.r2)((this.n(r.profit) / this.n(r.amount)) * 100) : 0,
        }));
        return {
            from, to, by, rows: out,
            totalAmount: (0, number_1.r2)(out.reduce((s, x) => s + x.amount, 0)),
            totalProfit: (0, number_1.r2)(out.reduce((s, x) => s + x.profit, 0)),
        };
    }
    async memberAnalysis(q) {
        const storeId = (0, context_1.currentStoreId)();
        const { from, to } = this.range(q);
        const startAt = `${from} 00:00:00`;
        const endAt = `${(0, datetime_1.addDaysYmd)(to, 1)} 00:00:00`;
        const storeCond = storeId > 0 ? ' AND store_id=?' : '';
        const storeParams = storeId > 0 ? [storeId] : [];
        const base = (await this.one(`SELECT COUNT(*) total, COALESCE(SUM(balance),0) balance, COALESCE(SUM(points),0) points
         FROM member WHERE is_deleted=0${storeCond}`, [...storeParams])) || {};
        const fresh = (await this.one(`SELECT COUNT(*) c FROM member
         WHERE is_deleted=0${storeCond} AND created_at >= ? AND created_at < ?`, [...storeParams, startAt, endAt])) || {};
        const active = (await this.one(`SELECT COUNT(DISTINCT member_id) c FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND member_id>0 AND created_at >= ? AND created_at < ?`, [storeId, startAt, endAt])) || {};
        const paid = (await this.one(`SELECT COALESCE(SUM(CASE WHEN member_id>0 THEN paid_amount ELSE 0 END),0) memberPaid,
                COALESCE(SUM(CASE WHEN member_id IS NULL OR member_id=0 THEN paid_amount ELSE 0 END),0) guestPaid,
                COALESCE(SUM(CASE WHEN member_id>0 THEN 1 ELSE 0 END),0) memberOrders,
                COUNT(*) allOrders
         FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < ?`, [storeId, startAt, endAt])) || {};
        const recharge = (await this.one(`SELECT COALESCE(SUM(amount),0) amount, COUNT(*) cnt FROM member_account_log
         WHERE store_id=? AND account_type=1 AND change_type=1 AND created_at >= ? AND created_at < ?`, [storeId, startAt, endAt])) || {};
        const balancePay = (await this.one(`SELECT COALESCE(SUM(amount),0) amount, COUNT(*) cnt FROM sales_payment
         WHERE store_id=? AND status=1 AND channel='balance'
           AND paid_at >= ? AND paid_at < ?`, [storeId, startAt, endAt])) || {};
        const top = await this.q(`SELECT m.id, m.name, m.card_no cardNo, m.phone,
              COUNT(o.id) orders, COALESCE(SUM(o.paid_amount),0) paid
       FROM sales_order o JOIN member m ON m.id=o.member_id
       WHERE o.store_id=? AND o.status IN (2,3) AND o.member_id>0
         AND o.created_at >= ? AND o.created_at < ?
       GROUP BY m.id, m.name, m.card_no, m.phone
       ORDER BY paid DESC LIMIT 10`, [storeId, startAt, endAt]);
        const memberPaid = this.n(paid.memberPaid);
        const guestPaid = this.n(paid.guestPaid);
        const allPaid = (0, number_1.r2)(memberPaid + guestPaid);
        return {
            from, to,
            memberTotal: Number(base.total || 0),
            memberBalance: this.n(base.balance),
            memberPoints: Number(base.points || 0),
            newMembers: Number(fresh.c || 0),
            activeMembers: Number(active.c || 0),
            memberPaid,
            guestPaid,
            memberOrders: Number(paid.memberOrders || 0),
            guestOrders: Number(paid.allOrders || 0) - Number(paid.memberOrders || 0),
            memberRatio: allPaid > 0 ? (0, number_1.r2)((memberPaid / allPaid) * 100) : 0,
            rechargeAmount: this.n(recharge.amount),
            rechargeCount: Number(recharge.cnt || 0),
            balancePayAmount: this.n(balancePay.amount),
            balancePayCount: Number(balancePay.cnt || 0),
            topMembers: top.map((r) => ({
                id: Number(r.id), name: r.name, cardNo: r.cardNo, phone: r.phone,
                orders: Number(r.orders), paid: this.n(r.paid),
            })),
        };
    }
    async inventoryMonthly(q) {
        const storeId = (0, context_1.currentStoreId)();
        const month = /^\d{4}-\d{2}$/.test(String(q.month)) ? String(q.month) : this.thisMonth();
        const [y, m] = month.split('-').map(Number);
        const start = `${month}-01`;
        const end = this.dateStr(new Date(y, m, 0));
        const IN_TYPES = '(1,5)';
        const OUT_TYPES = '(3,6,7)';
        const rows = await this.q(`SELECT p.id productId, p.name, p.sku, p.barcode, u.name unitName,
              COALESCE(inv.qty,0) currentQty,
              COALESCE(mv.inQty,0) inQty, COALESCE(mv.outQty,0) outQty,
              COALESCE(mv.inAmount,0) inAmount, COALESCE(mv.outAmount,0) outAmount,
              COALESCE(mv.netAfter,0) netAfter
       FROM product p
       LEFT JOIN product_unit u ON u.id=p.unit_id
       LEFT JOIN (
         SELECT product_id, COALESCE(SUM(quantity),0) qty
         FROM inventory WHERE store_id=? GROUP BY product_id
       ) inv ON inv.product_id=p.id
       LEFT JOIN (
         SELECT i.product_id,
                SUM(CASE WHEN o.type IN ${IN_TYPES}  AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY) THEN i.qty ELSE 0 END) inQty,
                SUM(CASE WHEN o.type IN ${OUT_TYPES} AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY) THEN i.qty ELSE 0 END) outQty,
                SUM(CASE WHEN o.type IN ${IN_TYPES}  AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY) THEN i.amount ELSE 0 END) inAmount,
                SUM(CASE WHEN o.type IN ${OUT_TYPES} AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY) THEN i.amount ELSE 0 END) outAmount,
                SUM(CASE WHEN o.created_at > ?
                         THEN (CASE WHEN o.type IN ${IN_TYPES} THEN i.qty ELSE -i.qty END) ELSE 0 END) netAfter
         FROM stock_change_item i JOIN stock_change_order o ON o.id=i.change_id
         WHERE o.store_id=? AND o.status=2
         GROUP BY i.product_id
       ) mv ON mv.product_id=p.id
       WHERE p.store_id IN (0,?) AND p.is_deleted=0
       ORDER BY p.category_id, p.name`, [storeId, start, end, start, end, start, end, start, end, end, storeId, storeId]);
        const list = rows
            .map((r) => {
            const inQty = this.n(r.inQty);
            const outQty = this.n(r.outQty);
            const netAfter = this.n(r.netAfter);
            const currentQty = this.n(r.currentQty);
            const endQty = (0, number_1.round3)(currentQty - netAfter);
            const beginQty = (0, number_1.round3)(endQty - inQty + outQty);
            return {
                productId: Number(r.productId),
                name: r.name,
                sku: r.sku,
                barcode: r.barcode,
                unit: r.unitName || '',
                beginQty,
                inQty: (0, number_1.round3)(inQty),
                outQty: (0, number_1.round3)(outQty),
                endQty,
                inAmount: this.n(r.inAmount),
                outAmount: this.n(r.outAmount),
                currentQty: (0, number_1.round3)(currentQty),
            };
        })
            .filter((r) => r.inQty !== 0 || r.outQty !== 0 || r.endQty !== 0 || r.beginQty !== 0);
        const totals = list.reduce((a, r) => ({
            beginQty: (0, number_1.round3)(a.beginQty + r.beginQty),
            inQty: (0, number_1.round3)(a.inQty + r.inQty),
            outQty: (0, number_1.round3)(a.outQty + r.outQty),
            endQty: (0, number_1.round3)(a.endQty + r.endQty),
            inAmount: (0, number_1.r2)(a.inAmount + r.inAmount),
            outAmount: (0, number_1.r2)(a.outAmount + r.outAmount),
        }), { beginQty: 0, inQty: 0, outQty: 0, endQty: 0, inAmount: 0, outAmount: 0 });
        return { month, start, end, rows: list, totals, activeRows: list.length };
    }
    range(q) {
        const today = this.dateStr(new Date());
        const monthStart = today.slice(0, 8) + '01';
        const ok = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
        let from = ok(q?.from) ? q.from : monthStart;
        let to = ok(q?.to) ? q.to : today;
        if (from > to)
            [from, to] = [to, from];
        return { from, to };
    }
    dateStr(d) {
        if (typeof d === 'string')
            return d.slice(0, 10);
        if (!(d instanceof Date) || Number.isNaN(d.getTime())) {
            const s = String(d ?? '').slice(0, 10);
            return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
        }
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    thisMonth() {
        return this.dateStr(new Date()).slice(0, 7);
    }
    eachDay(from, to) {
        const out = [];
        const start = new Date(from + 'T00:00:00');
        const end = new Date(to + 'T00:00:00');
        for (let d = start; d <= end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
            out.push(this.dateStr(d));
            if (out.length > 370)
                break;
        }
        return out;
    }
    n(v) {
        const x = Number(v ?? 0);
        return Number.isFinite(x) ? (0, number_1.r2)(x) : 0;
    }
};
exports.ReportService = ReportService;
exports.ReportService = ReportService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], ReportService);
//# sourceMappingURL=report.service.js.map