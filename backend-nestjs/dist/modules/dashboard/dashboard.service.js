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
exports.DashboardService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const channel_1 = require("../../common/channel");
const datetime_1 = require("../../common/datetime");
const number_1 = require("../../common/number");
let DashboardService = class DashboardService {
    db;
    constructor(db) {
        this.db = db;
    }
    hqStoreIdCache = null;
    async hqStoreId() {
        if (this.hqStoreIdCache == null) {
            const r = await this.db.one('SELECT id FROM store WHERE type=1 AND is_deleted=0 ORDER BY id LIMIT 1');
            this.hqStoreIdCache = Number(r?.id || 0);
        }
        return this.hqStoreIdCache;
    }
    dt(d) {
        return `${(0, datetime_1.ymd)(d)} 00:00:00`;
    }
    storeWhere(column, storeId, params) {
        if (storeId > 0) {
            params.push(storeId);
            return ` AND ${column}=?`;
        }
        return '';
    }
    resolvePeriod(range, start, end) {
        const now = new Date();
        const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const t1 = new Date(t0);
        t1.setDate(t1.getDate() + 1);
        let from = new Date(t0);
        let to = new Date(t1);
        let prevFrom = new Date(t0);
        prevFrom.setDate(prevFrom.getDate() - 1);
        let prevTo = new Date(t0);
        let label = '今日';
        if (range === 'yesterday') {
            from = new Date(t0);
            from.setDate(from.getDate() - 1);
            to = new Date(t0);
            prevFrom = new Date(from);
            prevFrom.setDate(prevFrom.getDate() - 1);
            prevTo = new Date(from);
            label = '昨日';
        }
        else if (range === 'week') {
            const dow = (t0.getDay() + 6) % 7;
            from = new Date(t0);
            from.setDate(from.getDate() - dow);
            to = new Date(t1);
            prevFrom = new Date(from);
            prevFrom.setDate(prevFrom.getDate() - 7);
            prevTo = new Date(from);
            label = '本周';
        }
        else if (range === 'month') {
            from = new Date(now.getFullYear(), now.getMonth(), 1);
            to = new Date(t1);
            prevFrom = new Date(now.getFullYear(), now.getMonth() - 1, 1);
            prevTo = new Date(from);
            label = '本月';
        }
        else if (range === 'custom') {
            const s = /^\d{4}-\d{2}-\d{2}$/.test(String(start || '')) ? String(start) : (0, datetime_1.ymd)(t0);
            const e = /^\d{4}-\d{2}-\d{2}$/.test(String(end || '')) ? String(end) : s;
            from = new Date(`${s}T00:00:00`);
            to = new Date(`${e}T00:00:00`);
            to.setDate(to.getDate() + 1);
            const span = to.getTime() - from.getTime();
            prevTo = new Date(from);
            prevFrom = new Date(from.getTime() - span);
            label = `${s} ~ ${e}`;
        }
        return { from: this.dt(from), to: this.dt(to), prevFrom: this.dt(prevFrom), prevTo: this.dt(prevTo), label };
    }
    async salesOf(from, to, storeId) {
        const p = [from, to];
        const sw = this.storeWhere('store_id', storeId, p);
        const r = await this.db.one(`SELECT COUNT(*) orderCount,
              COALESCE(SUM(original_amount),0) originalAmount,
              COALESCE(SUM(discount_amount),0) discountAmount,
              COALESCE(SUM(promotion_amount),0) promotionAmount,
              COALESCE(SUM(rounding_amount),0) roundingAmount,
              COALESCE(SUM(payable_amount),0) payableAmount,
              COALESCE(SUM(paid_amount),0) paidAmount,
              COALESCE(SUM(refunded_amount),0) refundAmount,
              COALESCE(SUM(CASE WHEN member_id>0 THEN paid_amount-refunded_amount ELSE 0 END),0) memberAmount,
              COALESCE(SUM(CASE WHEN source='POS' OR source IS NULL THEN paid_amount-refunded_amount ELSE 0 END),0) offlineAmount
       FROM sales_order
       WHERE status IN (2,3) AND created_at>=? AND created_at<?${sw}`, p);
        const gp = [from, to];
        const gw = this.storeWhere('o.store_id', storeId, gp);
        const profit = await this.db.one(`SELECT COALESCE(SUM(i.subtotal),0) amount, COALESCE(SUM(i.qty*i.cost_price),0) cost
       FROM sales_order_item i JOIN sales_order o ON o.id=i.order_id
       WHERE o.status IN (2,3) AND o.created_at>=? AND o.created_at<?${gw}`, gp);
        const orderCount = Number(r?.orderCount || 0);
        const paid = Number(r?.paidAmount || 0);
        const refund = Number(r?.refundAmount || 0);
        const net = paid - refund;
        const saleAmount = Number(profit?.amount || 0);
        const cost = Number(profit?.cost || 0);
        const grossProfit = saleAmount - cost;
        return {
            orderCount,
            originalAmount: (0, number_1.r2)(Number(r?.originalAmount || 0)),
            discountAmount: (0, number_1.r2)(Number(r?.discountAmount || 0) + Number(r?.promotionAmount || 0) + Number(r?.roundingAmount || 0)),
            payableAmount: (0, number_1.r2)(Number(r?.payableAmount || 0)),
            paidAmount: (0, number_1.r2)(paid),
            refundAmount: (0, number_1.r2)(refund),
            netAmount: (0, number_1.r2)(net),
            memberAmount: (0, number_1.r2)(Number(r?.memberAmount || 0)),
            offlineAmount: (0, number_1.r2)(Number(r?.offlineAmount || 0)),
            onlineAmount: (0, number_1.r2)(net - Number(r?.offlineAmount || 0)),
            avgTicket: orderCount > 0 ? (0, number_1.r2)(net / orderCount) : 0,
            grossProfit: (0, number_1.r2)(grossProfit),
            grossRate: saleAmount > 0 ? (0, number_1.r2)((grossProfit / saleAmount) * 100) : 0,
        };
    }
    async overview(range = 'today', start, end) {
        const storeId = (0, context_1.currentStoreId)();
        const period = this.resolvePeriod(range, start, end);
        const [cur, prev] = await Promise.all([
            this.salesOf(period.from, period.to, storeId),
            this.salesOf(period.prevFrom, period.prevTo, storeId),
        ]);
        const memTotal = await this.db.one('SELECT COUNT(*) c FROM member FORCE INDEX (idx_member_del_id) WHERE is_deleted=0').catch(() => this.db.one('SELECT COUNT(*) c FROM member WHERE is_deleted=0'));
        const memNew = await this.db.one('SELECT COUNT(*) c FROM member WHERE is_deleted=0 AND created_at>=? AND created_at<?', [period.from, period.to]);
        const memBalance = await this.db.one('SELECT COALESCE(SUM(balance),0) v FROM member FORCE INDEX (idx_member_del_balance) WHERE is_deleted=0').catch(() => this.db.one('SELECT COALESCE(SUM(balance),0) v FROM member WHERE is_deleted=0'));
        const recharge = await this.db.one(`SELECT COALESCE(SUM(amount),0) v FROM member_account_log
       WHERE account_type=1 AND change_type=1 AND created_at>=? AND created_at<?`, [period.from, period.to]);
        const rechargeAll = await this.db.one(`SELECT COALESCE(SUM(amount),0) v FROM member_account_log
       WHERE account_type=1 AND change_type=1`);
        const wp = [period.from, period.to];
        const wsw = this.storeWhere('store_id', storeId, wp);
        const wholesale = await this.db.one(`SELECT COUNT(*) c, COALESCE(SUM(total_amount),0) amt, COALESCE(SUM(cost_amount),0) cost
       FROM wholesale_order WHERE status IN (2,3) AND created_at>=? AND created_at<?${wsw}`, wp);
        const wAmt = Number(wholesale?.amt || 0);
        const wCost = Number(wholesale?.cost || 0);
        const pct = (a, b) => {
            if (!b)
                return a > 0 ? 100 : 0;
            return (0, number_1.r2)(((a - b) / b) * 100);
        };
        const toDay = new Date(`${period.to.slice(0, 10)}T00:00:00`);
        toDay.setDate(toDay.getDate() - 1);
        return {
            range,
            label: period.label,
            from: period.from.slice(0, 10),
            to: (0, datetime_1.ymd)(toDay),
            storeId,
            sales: cur,
            compare: {
                netAmountPct: pct(cur.netAmount, prev.netAmount),
                orderCountPct: pct(cur.orderCount, prev.orderCount),
                avgTicketPct: pct(cur.avgTicket, prev.avgTicket),
                grossRatePct: (0, number_1.r2)(cur.grossRate - prev.grossRate),
                prevNetAmount: prev.netAmount,
            },
            member: {
                totalCount: Number(memTotal?.c || 0),
                newCount: Number(memNew?.c || 0),
                consumeAmount: cur.memberAmount,
                balanceTotal: (0, number_1.r2)(Number(memBalance?.v || 0)),
                rechargeAmount: (0, number_1.r2)(Number(recharge?.v || 0)),
                rechargeTotal: (0, number_1.r2)(Number(rechargeAll?.v || 0)),
            },
            wholesale: {
                orderCount: Number(wholesale?.c || 0),
                amount: (0, number_1.r2)(wAmt),
                grossProfit: (0, number_1.r2)(wAmt - wCost),
                grossRate: wAmt > 0 ? (0, number_1.r2)(((wAmt - wCost) / wAmt) * 100) : 0,
            },
        };
    }
    async alerts() {
        const user = context_1.requestContext.getStore()?.user;
        const storeId = Number((0, context_1.currentStoreId)()) || 0;
        const hqStore = await this.hqStoreId();
        const hq = !!user?.isHeadquarters && (!storeId || storeId === hqStore);
        const sc = (col) => (hq ? '' : ` AND ${col}=${storeId}`);
        const stockRows = await this.db.query(`SELECT i.store_id, i.product_id, SUM(i.available_quantity) av, MAX(COALESCE(i.safety_stock,0)) ssr,
              MAX(CASE WHEN p.status IN (1,2,3) AND p.is_deleted=0 THEN 1 ELSE 0 END) sellable,
              (SELECT COUNT(*) FROM purchase_receipt_item ri JOIN purchase_receipt pr ON pr.id=ri.receipt_id
                WHERE ri.product_id=i.product_id AND pr.store_id=i.store_id) traded_in,
              (SELECT COUNT(*) FROM sales_order_item si JOIN sales_order o ON o.id=si.order_id AND o.status IN (2,3)
                WHERE si.product_id=i.product_id AND o.store_id=i.store_id) traded_out
       FROM inventory i LEFT JOIN product p ON p.id=i.product_id
       WHERE 1=1${sc('i.store_id')}
       GROUP BY i.store_id, i.product_id`);
        let lowStock = 0;
        let outOfStock = 0;
        let negativeStock = 0;
        for (const r of stockRows) {
            if (!Number(r.sellable))
                continue;
            const av = Number(r.av || 0);
            const ss = Number(r.ssr || 0);
            if (av < 0)
                negativeStock += 1;
            if (ss > 0 && av > 0 && av <= ss)
                lowStock += 1;
            if (av <= 0 && (Number(r.traded_in) > 0 || Number(r.traded_out) > 0))
                outOfStock += 1;
        }
        const rem = await this.reminders(30);
        const prod = await this.db.one(`SELECT COALESCE(SUM(CASE WHEN status=1 THEN 1 ELSE 0 END),0) newProduct,
              COALESCE(SUM(CASE WHEN status IN (4,5) THEN 1 ELSE 0 END),0) offShelf
       FROM product WHERE is_deleted=0`);
        const pp = [];
        const pw = hq ? '' : (pp.push(storeId), ' AND store_id IN (?,0)');
        const promo = await this.db.one(`SELECT COUNT(*) c FROM promotion
       WHERE status=1 AND is_deleted=0
         AND (start_date IS NULL OR start_date<=CURDATE())
         AND (end_date IS NULL OR end_date>=CURDATE())${pw}`, pp);
        const rp = [];
        const rw = hq ? '' : (rp.push(storeId), ' AND store_id=?');
        const refund = await this.db.one(`SELECT COUNT(*) c FROM sales_refund WHERE status=1${rw}`, rp);
        return {
            expiringSoon: rem.expiringSoonCount,
            expired: rem.expiredCount,
            lowStock,
            outOfStock,
            negativeStock,
            newProduct: Number(prod?.newProduct || 0),
            offShelf: Number(prod?.offShelf || 0),
            promoActive: Number(promo?.c || 0),
            birthdayToday: rem.birthdayTodayCount,
            birthdaySoon: rem.birthdaySoonCount,
            pendingRefund: Number(refund?.c || 0),
            scope: hq ? 'all' : 'store',
        };
    }
    async pending() {
        const storeId = (0, context_1.currentStoreId)();
        const count = async (sql, params = []) => {
            const r = await this.db.one(sql, params);
            return Number(r?.c || 0);
        };
        const sp = (col) => {
            const p = [];
            const w = this.storeWhere(col, storeId, p);
            return { w, p };
        };
        const po = sp('store_id');
        const pr = sp('store_id');
        const pret = sp('store_id');
        const req = sp('store_id');
        const dist = sp('store_id');
        const wso = sp('store_id');
        const ref = sp('store_id');
        const [poC, prC, pretC, reqC, distC, wsoC, refC] = await Promise.all([
            count(`SELECT COUNT(*) c FROM purchase_order WHERE audited=0 AND status IN (1,2)${po.w}`, po.p),
            count(`SELECT COUNT(*) c FROM purchase_receipt WHERE audit_at IS NULL AND status<>4${pr.w}`, pr.p),
            count(`SELECT COUNT(*) c FROM purchase_return WHERE audit_at IS NULL${pret.w}`, pret.p),
            count(`SELECT COUNT(*) c FROM distribution_request WHERE status=1${req.w}`, req.p),
            count(`SELECT COUNT(*) c FROM distribution_order WHERE status=1${dist.w}`, dist.p),
            count(`SELECT COUNT(*) c FROM wholesale_order WHERE status=1${wso.w}`, wso.p),
            count(`SELECT COUNT(*) c FROM sales_refund WHERE status=1${ref.w}`, ref.p),
        ]);
        return {
            purchaseOrder: poC,
            purchaseReceipt: prC,
            purchaseReturn: pretC,
            distributionRequest: reqC,
            distributionOrder: distC,
            wholesaleOrder: wsoC,
            refund: refC,
            total: poC + prC + pretC + reqC + distC + wsoC + refC,
        };
    }
    async top(dim = 'product', days = 7) {
        const storeId = (0, context_1.currentStoreId)();
        const d = Math.min(Math.max(Number(days) || 7, 1), 365);
        const from = this.dt(new Date(new Date().setHours(0, 0, 0, 0) - (d - 1) * 86400000));
        const to = this.dt(new Date(new Date().setHours(0, 0, 0, 0) + 86400000));
        if (dim === 'channel') {
            const p = [from, to];
            const w = this.storeWhere('store_id', storeId, p);
            const rows = await this.db.query(`SELECT sp.channel code, sp.wallet wallet, COALESCE(pm.name,'') pm_name,
                COALESCE(SUM(sp.amount),0) amount, COUNT(*) qty
         FROM sales_payment sp
         LEFT JOIN payment_method pm ON UPPER(pm.code)=UPPER(sp.channel) AND pm.is_deleted=0
         WHERE sp.status=1 AND sp.paid_at>=? AND sp.paid_at<?${w.replace(/store_id/g, 'sp.store_id')}
         GROUP BY sp.channel, sp.wallet, pm.name ORDER BY amount DESC LIMIT 10`, p);
            return rows.map((r) => {
                const wlabel = (0, channel_1.walletLabel)(r.wallet);
                const base = r.pm_name || (0, channel_1.channelLabel)(r.code);
                return {
                    code: r.code || '',
                    name: wlabel ? (wlabel + base) : base,
                    wallet: r.wallet || '',
                    amount: (0, number_1.r2)(Number(r.amount)),
                    qty: Number(r.qty),
                };
            });
        }
        if (dim === 'store') {
            const p = [from, to];
            const w = this.storeWhere('o.store_id', storeId, p);
            const rows = await this.db.query(`SELECT COALESCE(s.name, CONCAT('门店#', o.store_id)) name,
                COALESCE(SUM(o.paid_amount-o.refunded_amount),0) amount, COUNT(*) qty
         FROM sales_order o LEFT JOIN store s ON s.id=o.store_id
         WHERE o.status IN (2,3) AND o.created_at>=? AND o.created_at<?${w}
         GROUP BY o.store_id, s.name ORDER BY amount DESC LIMIT 10`, p);
            return rows.map((r) => ({ name: r.name, amount: (0, number_1.r2)(Number(r.amount)), qty: Number(r.qty) }));
        }
        const p = [from, to];
        const w = this.storeWhere('o.store_id', storeId, p);
        const groupCol = dim === 'category' ? 'c.id, c.name' : 'i.product_id, i.product_name';
        const nameCol = dim === 'category' ? "COALESCE(c.name,'未分类')" : 'i.product_name';
        const rows = await this.db.query(`SELECT ${nameCol} name, COALESCE(SUM(i.subtotal),0) amount, COALESCE(SUM(i.qty),0) qty
       FROM sales_order_item i
       JOIN sales_order o ON o.id=i.order_id AND o.status IN (2,3)
       LEFT JOIN product p ON p.id=i.product_id
       LEFT JOIN product_category c ON c.id=p.category_id
       WHERE o.created_at>=? AND o.created_at<?${w}
       GROUP BY ${groupCol} ORDER BY amount DESC LIMIT 10`, p);
        return rows.map((r) => ({ name: r.name || '-', amount: (0, number_1.r2)(Number(r.amount)), qty: (0, number_1.round3)(Number(r.qty)) }));
    }
    async summary() {
        const storeId = (0, context_1.currentStoreId)();
        const p = [];
        const sw = this.storeWhere('store_id', storeId, p);
        const today = await this.db.one(`SELECT COUNT(*) orderCount,
              COALESCE(SUM(CASE WHEN status IN (2,3) THEN paid_amount ELSE 0 END),0) salesAmount,
              COALESCE(SUM(refunded_amount),0) refundAmount
       FROM sales_order WHERE created_at >= CURDATE() AND created_at < DATE_ADD(CURDATE(), INTERVAL 1 DAY)${sw}`, p);
        const members = await this.db.one('SELECT COUNT(*) total FROM member FORCE INDEX (idx_member_del_id) WHERE is_deleted=0').catch(() => this.db.one('SELECT COUNT(*) total FROM member WHERE is_deleted=0'));
        const sp = [];
        const stw = this.storeWhere('store_id', storeId, sp);
        const stockAlert = await this.db.one(`SELECT COUNT(*) total FROM inventory WHERE available_quantity<=safety_stock AND safety_stock>0${stw}`, sp);
        const lowStock = await this.db.one(`SELECT COUNT(*) total FROM inventory WHERE available_quantity<=0${stw}`, sp);
        return {
            todayOrderCount: Number(today.orderCount || 0),
            todaySalesAmount: Number(today.salesAmount || 0),
            todayRefundAmount: Number(today.refundAmount || 0),
            memberCount: Number(members.total || 0),
            stockAlertCount: Number(stockAlert.total || 0),
            outOfStockCount: Number(lowStock.total || 0),
        };
    }
    async trend7d() {
        const storeId = (0, context_1.currentStoreId)();
        const p = [];
        const w = this.storeWhere('store_id', storeId, p);
        const rows = await this.db.query(`SELECT DATE(created_at) d, COALESCE(SUM(paid_amount-refunded_amount),0) amount, COUNT(*) cnt
       FROM sales_order
       WHERE created_at>=DATE_SUB(CURDATE(), INTERVAL 6 DAY) AND status IN (2,3)${w}
       GROUP BY DATE(created_at) ORDER BY d`, p);
        const map = new Map(rows.map((r) => [this.fmt(r.d), { date: this.fmt(r.d), amount: Number(r.amount), count: Number(r.cnt) }]));
        const out = [];
        for (let i = 6; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            const key = `${d.getMonth() + 1}/${d.getDate()}`;
            out.push(map.get(key) ?? { date: key, amount: 0, count: 0 });
        }
        return out;
    }
    async trendHours(range = 'today') {
        const storeId = (0, context_1.currentStoreId)();
        const day = new Date();
        day.setHours(0, 0, 0, 0);
        if (range === 'yesterday')
            day.setDate(day.getDate() - 1);
        const from = this.dt(day);
        const to = this.dt(new Date(day.getTime() + 86400000));
        const p = [from, to];
        const w = this.storeWhere('store_id', storeId, p);
        const rows = await this.db.query(`SELECT HOUR(created_at) h, COUNT(*) cnt, COALESCE(SUM(paid_amount-refunded_amount),0) amount
       FROM sales_order
       WHERE status IN (2,3) AND created_at>=? AND created_at<?${w}
       GROUP BY HOUR(created_at)`, p);
        const map = new Map(rows.map((r) => [Number(r.h), { amount: Number(r.amount), count: Number(r.cnt) }]));
        const points = [];
        for (let h = 0; h < 24; h++) {
            const it = map.get(h);
            points.push({
                label: (0, datetime_1.pad2)(h),
                hour: h,
                amount: (0, number_1.r2)(it ? it.amount : 0),
                count: it ? it.count : 0,
            });
        }
        return {
            range,
            date: (0, datetime_1.ymd)(day),
            unit: 'hour',
            total: (0, number_1.r2)(points.reduce((a, x) => a + x.amount, 0)),
            points,
        };
    }
    async paymentMix() {
        const storeId = (0, context_1.currentStoreId)();
        const p = [];
        const w = this.storeWhere('store_id', storeId, p);
        const rows = await this.db.query(`SELECT sp.channel, sp.wallet, COALESCE(pm.name,'') pm_name,
              COUNT(*) cnt, COALESCE(SUM(sp.amount),0) amount
       FROM sales_payment sp
       LEFT JOIN payment_method pm ON UPPER(pm.code)=UPPER(sp.channel) AND pm.is_deleted=0
       WHERE sp.status=1${w.replace(/store_id/g, 'sp.store_id')}
       GROUP BY sp.channel, sp.wallet, pm.name ORDER BY amount DESC`, p);
        return rows.map((r) => {
            const base = r.pm_name || (0, channel_1.channelLabel)(r.channel);
            return {
                channel: r.channel,
                wallet: r.wallet || '',
                label: ((0, channel_1.walletLabel)(r.wallet) || '') + base,
                count: Number(r.cnt),
                amount: Number(r.amount),
            };
        });
    }
    fmt(d) {
        if (d instanceof Date)
            return `${d.getMonth() + 1}/${d.getDate()}`;
        const s = String(d);
        const m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
        return m ? `${Number(m[2])}/${Number(m[3])}` : s;
    }
    async reminders(days = 30) {
        const user = context_1.requestContext.getStore()?.user;
        const storeId = Number((0, context_1.currentStoreId)()) || 0;
        const hqStore = await this.hqStoreId();
        const hq = !!user?.isHeadquarters && (!storeId || storeId === hqStore);
        const d = Math.min(Math.max(Number(days) || 30, 1), 365);
        const ep = [];
        const ew = hq ? '' : (ep.push(storeId, storeId), ' AND pr.store_id=? AND iv.store_id=?');
        const expiring = await this.db.query(`SELECT ri.product_id, p.name product_name, p.barcode, p.sku, p.spec,
              COALESCE(ri.expire_date, DATE_ADD(COALESCE(ri.production_date, pr.receive_date), INTERVAL COALESCE(p.shelf_life_days,0) DAY)) expire_date,
              pr.receipt_no, pr.receive_date, w.name warehouse_name,
              DATEDIFF(COALESCE(ri.expire_date, DATE_ADD(COALESCE(ri.production_date, pr.receive_date), INTERVAL COALESCE(p.shelf_life_days,0) DAY)), CURDATE()) days_left,
              SUM(ri.qty) qty, MAX(ri.batch_no) batch_no
       FROM purchase_receipt_item ri
       JOIN purchase_receipt pr ON pr.id=ri.receipt_id
       LEFT JOIN product p ON p.id=ri.product_id
       LEFT JOIN warehouse w ON w.id=pr.warehouse_id
       WHERE (COALESCE(p.shelf_life_days, 0) > 0 OR ri.expire_date IS NOT NULL)
         AND EXISTS (SELECT 1 FROM inventory iv
                     WHERE iv.product_id = ri.product_id AND iv.available_quantity > 0${ew})
       -- 坑：这里不能写 GROUP BY expire_date。expire_date 本身是入库明细的真实列名，
       -- 写别名会被解析成 ri.expire_date，而不是上面那个 COALESCE 表达式；
       -- MySQL 开 ONLY_FULL_GROUP_BY（5.7/8.0 默认开）时直接报 Expression #6... 不在 GROUP BY，
       -- 表现就是首页「临期提醒」接口 500、页面弹「系统繁忙」。MariaDB 默认没开所以以前没暴露。
       -- 同理 days_left 这一列也必须整段写进 GROUP BY（它内部又引用了 ri.expire_date），
       -- 少写一段 MySQL 就继续报 Expression #10 不在 GROUP BY。
       GROUP BY ri.product_id, p.name, p.barcode, p.sku, p.spec,
                COALESCE(ri.expire_date, DATE_ADD(COALESCE(ri.production_date, pr.receive_date), INTERVAL COALESCE(p.shelf_life_days,0) DAY)),
                DATEDIFF(COALESCE(ri.expire_date, DATE_ADD(COALESCE(ri.production_date, pr.receive_date), INTERVAL COALESCE(p.shelf_life_days,0) DAY)), CURDATE()),
                pr.receipt_no, pr.receive_date, w.name
       HAVING days_left IS NOT NULL AND days_left <= ? AND days_left >= -365
       ORDER BY days_left ASC LIMIT 200`, [...ep, d]);
        const byProduct = new Map();
        for (const r of expiring) {
            const pid = Number(r.product_id);
            const cur = byProduct.get(pid);
            if (!cur) {
                byProduct.set(pid, { ...r, batchCount: 1, totalQty: Number(r.qty ?? 0) });
                continue;
            }
            cur.batchCount += 1;
            cur.totalQty += Number(r.qty ?? 0);
            if (Number(r.days_left) < Number(cur.days_left)) {
                const bc = cur.batchCount;
                const tq = cur.totalQty;
                Object.assign(cur, r);
                cur.batchCount = bc;
                cur.totalQty = tq;
            }
        }
        const expiringList = [...byProduct.values()]
            .sort((a, b) => Number(a.days_left) - Number(b.days_left))
            .map((r) => ({
            productId: Number(r.product_id), productName: r.product_name ?? `#${r.product_id}`,
            barcode: r.barcode ?? '', sku: r.sku ?? '', spec: r.spec ?? '',
            expireDate: this.dateText(r.expire_date), daysLeft: Number(r.days_left),
            qty: Number(r.qty ?? 0), batchNo: r.batch_no ?? '',
            batchCount: Number(r.batchCount || 1), totalQty: (0, number_1.round3)(Number(r.totalQty || 0)),
            receiptNo: r.receipt_no ?? '', warehouseName: r.warehouse_name ?? '',
            receiveDate: this.dateText(r.receive_date),
        }));
        const mddList = [];
        for (let i = 0; i <= d; i++) {
            const t = new Date();
            t.setDate(t.getDate() + i);
            mddList.push(`${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}`);
        }
        if (!mddList.includes('0229'))
            mddList.push('0229');
        const daysLeftExpr = `DATEDIFF(
              CASE WHEN DATE_ADD(m.birthday, INTERVAL (YEAR(CURDATE())-YEAR(m.birthday)) YEAR) < CURDATE()
                   THEN DATE_ADD(m.birthday, INTERVAL (YEAR(CURDATE())-YEAR(m.birthday)+1) YEAR)
                   ELSE DATE_ADD(m.birthday, INTERVAL (YEAR(CURDATE())-YEAR(m.birthday)) YEAR) END,
              CURDATE())`;
        const bHead = `SELECT m.id, m.name, m.phone, m.birthday, m.points, m.balance, l.name level_name,
              ${daysLeftExpr} days_left
       FROM member m`;
        const bWhere = `m.is_deleted=0 AND m.status=1${hq ? '' : ' AND (m.store_id=? OR m.store_id=0)'}`;
        const birthdays = await this.db.query(`${bHead} FORCE INDEX (idx_member_del_birthday)
       LEFT JOIN member_level l ON l.id=m.level_id
       WHERE ${bWhere} AND m.birthday_md IN (${mddList.map(() => '?').join(',')})
       HAVING days_left BETWEEN 0 AND ?
       ORDER BY days_left ASC LIMIT 200`, hq ? [...mddList, d] : [storeId, ...mddList, d]).catch(() => this.db.query(`${bHead} LEFT JOIN member_level l ON l.id=m.level_id
       WHERE ${bWhere} AND m.birthday IS NOT NULL
       HAVING days_left BETWEEN 0 AND ?
       ORDER BY days_left ASC LIMIT 200`, hq ? [d] : [storeId, d]));
        const birthdayList = birthdays.map((r) => ({
            id: Number(r.id), name: r.name ?? '', phone: r.phone ?? '',
            birthday: this.dateText(r.birthday), daysLeft: Number(r.days_left),
            levelName: r.level_name ?? '', points: Number(r.points ?? 0), balance: Number(r.balance ?? 0),
            isToday: Number(r.days_left) === 0,
        }));
        return {
            days: d,
            scope: hq ? 'all' : 'store',
            expiring: expiringList,
            expiringCount: expiringList.length,
            expiringSoonCount: expiringList.filter((x) => x.daysLeft >= 0 && x.daysLeft <= d).length,
            expiredCount: expiringList.filter((x) => x.daysLeft < 0).length,
            birthdays: birthdayList,
            birthdayCount: birthdayList.length,
            birthdayTodayCount: birthdayList.filter((x) => x.isToday).length,
            birthdaySoonCount: birthdayList.filter((x) => x.daysLeft > 0 && x.daysLeft <= d).length,
        };
    }
    dateText(v) {
        if (v == null)
            return '';
        if (v instanceof Date) {
            return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
        }
        return String(v).slice(0, 10);
    }
};
exports.DashboardService = DashboardService;
exports.DashboardService = DashboardService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], DashboardService);
//# sourceMappingURL=dashboard.service.js.map