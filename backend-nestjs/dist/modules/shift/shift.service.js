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
exports.ShiftService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const result_1 = require("../../common/result");
const context_1 = require("../../common/context");
const sequence_1 = require("../../infra/sequence");
let ShiftService = class ShiftService {
    db;
    seq;
    constructor(db, seq) {
        this.db = db;
        this.seq = seq;
    }
    async list(q) {
        const storeId = (0, context_1.currentStoreId)();
        const page = Math.max(1, Number(q?.page) || 1);
        const size = Math.min(Math.max(Number(q?.size) || 20, 5), 200);
        const hqAll = (0, context_1.currentUser)().isHeadquarters && !storeId;
        const where = [hqAll ? '1=1' : 's.store_id=?'];
        const args = hqAll ? [] : [storeId];
        if (q?.start) {
            where.push('s.open_time >= ?');
            args.push(`${q.start} 00:00:00`);
        }
        if (q?.end) {
            where.push('s.open_time <= ?');
            args.push(`${q.end} 23:59:59`);
        }
        if (q?.cashierId) {
            where.push('s.cashier_id=?');
            args.push(Number(q.cashierId));
        }
        const kw = String(q?.keyword || '').trim();
        if (kw) {
            where.push('(s.shift_no LIKE ? OR u.real_name LIKE ? OR u.username LIKE ?)');
            args.push(`%${kw}%`, `%${kw}%`, `%${kw}%`);
        }
        const w = where.join(' AND ');
        const total = await this.db.one(`SELECT COUNT(*) c FROM cashier_shift s LEFT JOIN sys_user u ON u.id=s.cashier_id WHERE ${w}`, args);
        const baseSql = `SELECT s.id, s.shift_no shiftNo, s.cashier_id cashierId,
              COALESCE(u.real_name, u.username, '') cashierName,
              DATE_FORMAT(s.open_time,'%Y-%m-%d %H:%i:%s') openTime, DATE_FORMAT(s.close_time,'%Y-%m-%d %H:%i:%s') closeTime,
              s.open_amount openAmount, s.close_amount closeAmount,
              s.cash_amount cashSnapshot, s.recharge_cash rechargeSnapshot,
              s.order_count orderCount, s.total_amount totalAmount, s.status, s.remark,
              (SELECT COALESCE(SUM(p.amount - COALESCE(p.refunded_amount,0)),0)
                 FROM sales_payment p JOIN sales_order o ON o.id=p.order_id
                WHERE o.shift_id=s.id AND p.channel='cash')
              + (SELECT COALESCE(SUM(r.amount),0) FROM member_recharge r
                  WHERE r.shift_id=s.id AND r.channel='cash' AND r.status=1)
              - (SELECT COALESCE(SUM(f.amount),0) FROM sales_refund f JOIN sales_order fo ON fo.id=f.order_id
                  WHERE f.shift_id=s.id AND f.status=5 AND LOWER(f.channel)='cash'
                    AND (fo.shift_id IS NULL OR fo.shift_id=0 OR fo.shift_id<>f.shift_id)) cashLive,
              -- 1.33.2：当班现金退款（只算不是本班订单的退款；同班退的已在 refunded_amount 里扣过，不能再扣一次）
              (SELECT COALESCE(SUM(f.amount),0) FROM sales_refund f JOIN sales_order fo ON fo.id=f.order_id
                WHERE f.shift_id=s.id AND f.status=5 AND LOWER(f.channel)='cash'
                  AND (fo.shift_id IS NULL OR fo.shift_id=0 OR fo.shift_id<>f.shift_id)) refundCash,
              (SELECT COALESCE(SUM(r.amount),0) FROM member_recharge r
                  WHERE r.shift_id=s.id AND r.channel='cash' AND r.status=1) rechargeCash,
              -- 1.33.2：在班时单数/营业额也要实时看得见（open 时表里写的是 0，
              -- 不实时算的话收银员中途看列表全是 0 单 0 元，交班才突然有数）
              (SELECT COUNT(*) FROM sales_order o
                  WHERE o.shift_id=s.id AND o.status IN (2,3)) liveOrderCount,
              (SELECT COALESCE(SUM(o.paid_amount - COALESCE(o.refunded_amount,0)),0) FROM sales_order o
                  WHERE o.shift_id=s.id AND o.status IN (2,3)) liveTotalAmount
       FROM cashier_shift s LEFT JOIN sys_user u ON u.id=s.cashier_id
       WHERE ${w}`;
        const rows = await this.db.query(`${baseSql} ORDER BY s.open_time DESC, s.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, args);
        const statRows = Number(total?.c || 0) > size
            ? await this.db.query(`${baseSql} ORDER BY s.open_time DESC, s.id DESC`, args)
            : rows;
        const list = rows.map((r) => {
            const openAmount = Number(r.openAmount || 0);
            const cashAmount = Number(r.status) === 2 && r.cashSnapshot != null
                ? Number(r.cashSnapshot)
                : Number(r.cashLive || 0);
            const closeAmount = r.closeAmount == null ? null : Number(r.closeAmount);
            return {
                id: Number(r.id), shiftNo: r.shiftNo, cashierId: Number(r.cashierId),
                cashierName: r.cashierName || '', openTime: r.openTime, closeTime: r.closeTime,
                openAmount, closeAmount, cashAmount,
                rechargeCash: Math.round(Number(r.status === 2 && r.rechargeSnapshot != null ? r.rechargeSnapshot : r.rechargeCash) * 100) / 100,
                refundCash: Math.round(Number(r.refundCash || 0) * 100) / 100,
                diff: closeAmount == null ? null : Math.round((closeAmount - openAmount - cashAmount) * 100) / 100,
                orderCount: Number(r.status) === 2 ? Number(r.orderCount || 0) : Number(r.liveOrderCount || 0),
                totalAmount: Number(r.status) === 2 ? Number(r.totalAmount || 0) : Number(r.liveTotalAmount || 0),
                status: Number(r.status), remark: r.remark || '',
            };
        });
        const statList = statRows === rows ? list : statRows.map((r) => {
            const openAmount = Number(r.openAmount || 0);
            const cashAmount = Number(r.status) === 2 && r.cashSnapshot != null
                ? Number(r.cashSnapshot)
                : Number(r.cashLive || 0);
            const closeAmount = r.closeAmount == null ? null : Number(r.closeAmount);
            return {
                cashAmount,
                refundCash: Math.round(Number(r.refundCash || 0) * 100) / 100,
                orderCount: Number(r.status) === 2 ? Number(r.orderCount || 0) : Number(r.liveOrderCount || 0),
                totalAmount: Number(r.status) === 2 ? Number(r.totalAmount || 0) : Number(r.liveTotalAmount || 0),
                diff: closeAmount == null ? null : Math.round((closeAmount - openAmount - cashAmount) * 100) / 100,
            };
        });
        const sum = statList.reduce((a, s) => {
            a.shiftCount += 1;
            a.orderCount += s.orderCount;
            a.totalAmount += s.totalAmount;
            a.cashAmount += s.cashAmount;
            a.refundCash += s.refundCash || 0;
            if (s.diff != null)
                a.diff += s.diff;
            return a;
        }, { shiftCount: 0, orderCount: 0, totalAmount: 0, cashAmount: 0, refundCash: 0, diff: 0 });
        return {
            total: Number(total?.c || 0), page, size,
            stat: {
                shiftCount: sum.shiftCount,
                orderCount: sum.orderCount,
                totalAmount: Math.round(sum.totalAmount * 100) / 100,
                cashAmount: Math.round(sum.cashAmount * 100) / 100,
                refundCash: Math.round(sum.refundCash * 100) / 100,
                diff: Math.round(sum.diff * 100) / 100,
            },
            list,
        };
    }
    async byCashier(q) {
        const storeId = (0, context_1.currentStoreId)();
        const hqAll = (0, context_1.currentUser)().isHeadquarters && !storeId;
        const stWhere = hqAll ? '1=1' : 'o.store_id=?';
        const stArgs = hqAll ? [] : [storeId];
        const start = String(q?.start || '').trim() || this.dayStr(new Date());
        const end = String(q?.end || '').trim() || start;
        const rows = await this.db.query(`SELECT DATE(o.paid_at) d, o.cashier_id cashierId,
              COALESCE(u.real_name, u.username, '') cashierName,
              COUNT(*) orderCount,
              SUM(o.paid_amount) paidAmount,
              SUM(o.refunded_amount) refundedAmount,
              SUM(CASE WHEN o.shift_id IS NULL THEN 1 ELSE 0 END) noShiftCount
       FROM sales_order o LEFT JOIN sys_user u ON u.id=o.cashier_id
       WHERE ${stWhere} AND o.status IN (2,3) AND o.paid_at >= ? AND o.paid_at <= ?
       GROUP BY DATE(o.paid_at), o.cashier_id, cashierName
       ORDER BY d DESC, paidAmount DESC`, [...stArgs, `${start} 00:00:00`, `${end} 23:59:59`]);
        const cashRows = await this.db.query(`SELECT DATE(o.paid_at) d, o.cashier_id cashierId,
              SUM(p.amount - COALESCE(p.refunded_amount,0)) cashAmount
       FROM sales_payment p JOIN sales_order o ON o.id=p.order_id
       WHERE ${stWhere} AND o.status IN (2,3) AND p.channel='cash'
         AND o.paid_at >= ? AND o.paid_at <= ?
       GROUP BY DATE(o.paid_at), o.cashier_id`, [...stArgs, `${start} 00:00:00`, `${end} 23:59:59`]);
        const cashMap = new Map(cashRows.map((r) => [`${this.dateKey(r.d)}|${r.cashierId}`, Number(r.cashAmount || 0)]));
        const rechargeRows = await this.db.query(`SELECT DATE(created_at) d, operator_id cashierId, COALESCE(SUM(amount),0) cashAmount
       FROM member_recharge
       WHERE ${hqAll ? '1=1' : 'store_id=?'} AND channel='cash' AND status=1 AND created_at >= ? AND created_at <= ?
       GROUP BY DATE(created_at), operator_id`, [...stArgs, `${start} 00:00:00`, `${end} 23:59:59`]);
        for (const r of rechargeRows) {
            const key = `${this.dateKey(r.d)}|${r.cashierId}`;
            cashMap.set(key, (cashMap.get(key) || 0) + Number(r.cashAmount || 0));
        }
        return {
            start, end,
            list: rows.map((r) => ({
                date: this.dateKey(r.d), cashierId: Number(r.cashierId), cashierName: r.cashierName || '',
                orderCount: Number(r.orderCount || 0),
                paidAmount: Math.round(Number(r.paidAmount || 0) * 100) / 100,
                refundedAmount: Math.round(Number(r.refundedAmount || 0) * 100) / 100,
                cashAmount: Math.round((cashMap.get(`${this.dateKey(r.d)}|${r.cashierId}`) || 0) * 100) / 100,
                noShiftCount: Number(r.noShiftCount || 0),
            })),
        };
    }
    async cashiers() {
        const rows = await this.db.query(`SELECT id, COALESCE(real_name, username) name FROM sys_user WHERE status=1 ORDER BY id`);
        return rows.map((r) => ({ id: Number(r.id), name: r.name }));
    }
    async open(body) {
        const storeId = (0, context_1.currentStoreId)();
        const user = (0, context_1.currentUser)();
        const openAmount = Number(body?.openAmount || 0);
        const exist = await this.db.one(`SELECT id, shift_no, open_time, open_amount FROM cashier_shift
       WHERE store_id=? AND cashier_id=? AND status=1 ORDER BY id DESC LIMIT 1`, [storeId, user.userId]);
        if (exist) {
            return {
                id: Number(exist.id), shiftNo: exist.shift_no, openTime: exist.open_time,
                openAmount: Number(exist.open_amount || 0), reused: true,
            };
        }
        const shiftNo = this.seq.orderNo(storeId, 'JB');
        const id = await this.db.insert('cashier_shift', {
            store_id: storeId, shift_no: shiftNo, cashier_id: user.userId,
            open_time: new Date(), open_amount: openAmount.toFixed(2),
            order_count: 0, total_amount: '0.00', status: 1, remark: body?.remark || '',
        });
        return { id, shiftNo, openTime: new Date(), openAmount, reused: false };
    }
    async close(id, body) {
        const storeId = (0, context_1.currentStoreId)();
        const shift = await this.db.one('SELECT * FROM cashier_shift WHERE id=? AND store_id=?', [id, storeId]);
        if (!shift)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '班次不存在');
        if (Number(shift.status) !== 1)
            throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, '这个班次已经交过了');
        const closeAmount = body?.closeAmount == null ? null : Number(body.closeAmount);
        return this.db.transaction(async (tx) => {
            await tx.execute(`UPDATE sales_order SET shift_id=?
         WHERE store_id=? AND cashier_id=? AND status IN (2,3)
           AND paid_at >= ? AND (shift_id IS NULL OR shift_id=0)`, [id, storeId, shift.cashier_id, shift.open_time]);
            const agg = await tx.one(`SELECT COUNT(*) c,
                COALESCE(SUM(paid_amount - COALESCE(refunded_amount,0)),0) v
           FROM sales_order WHERE shift_id=? AND status IN (2,3)`, [id]);
            const orderCount = Number(agg?.c || 0);
            const totalAmount = Number(agg?.v || 0);
            await tx.execute(`UPDATE member_recharge SET shift_id=?
         WHERE store_id=? AND operator_id=? AND shift_id IS NULL AND status=1 AND created_at >= ?`, [id, storeId, shift.cashier_id, shift.open_time]);
            const cashRow = await tx.one(`SELECT COALESCE(SUM(p.amount - COALESCE(p.refunded_amount,0)),0) v
           FROM sales_payment p JOIN sales_order o ON o.id=p.order_id
          WHERE o.shift_id=? AND p.channel='cash'`, [id]);
            const rechargeRow = await tx.one(`SELECT COALESCE(SUM(amount),0) v FROM member_recharge
          WHERE shift_id=? AND channel='cash' AND status=1`, [id]);
            const refundRow = await tx.one(`SELECT COALESCE(SUM(f.amount),0) v
           FROM sales_refund f JOIN sales_order fo ON fo.id=f.order_id
          WHERE f.shift_id=? AND f.status=5 AND LOWER(f.channel)='cash'
            AND (fo.shift_id IS NULL OR fo.shift_id=0 OR fo.shift_id<>f.shift_id)`, [id]);
            const salesCash = Number(cashRow?.v || 0);
            const rechargeCash = Number(rechargeRow?.v || 0);
            const refundCash = Number(refundRow?.v || 0);
            const cashSnapshot = (salesCash + rechargeCash - refundCash).toFixed(2);
            const rechargeSnapshot = rechargeCash.toFixed(2);
            const upd = await tx.execute(`UPDATE cashier_shift
            SET close_time=NOW(), close_amount=?, order_count=?, total_amount=?, status=2,
                cash_amount=?, recharge_cash=?,
                remark=IF(?='', remark, ?)
          WHERE id=? AND status=1`, [
                closeAmount == null ? null : closeAmount.toFixed(2),
                orderCount, totalAmount.toFixed(2),
                cashSnapshot, rechargeSnapshot,
                body?.remark || '', body?.remark || '', id,
            ]);
            if (!upd.affectedRows)
                throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, '这个班次已经交过了');
            return {
                ok: true, orderCount, totalAmount: Math.round(totalAmount * 100) / 100,
                cashAmount: Number(cashSnapshot), rechargeCash: Number(rechargeSnapshot),
                salesCash: Math.round(salesCash * 100) / 100,
                refundCash: Math.round(refundCash * 100) / 100,
            };
        });
    }
    async current() {
        const storeId = (0, context_1.currentStoreId)();
        const user = (0, context_1.currentUser)();
        const row = await this.db.one(`SELECT id, shift_no shiftNo, DATE_FORMAT(open_time,'%Y-%m-%d %H:%i:%s') openTime, open_amount openAmount
       FROM cashier_shift WHERE store_id=? AND cashier_id=? AND status=1 ORDER BY id DESC LIMIT 1`, [storeId, user.userId]);
        return row ? {
            id: Number(row.id), shiftNo: row.shiftNo, openTime: row.openTime,
            openAmount: Number(row.openAmount || 0),
        } : null;
    }
    dayStr(d) {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    dateKey(v) {
        if (!v)
            return '';
        if (typeof v === 'string')
            return v.slice(0, 10);
        return this.dayStr(new Date(v));
    }
};
exports.ShiftService = ShiftService;
exports.ShiftService = ShiftService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService, sequence_1.SequenceService])
], ShiftService);
//# sourceMappingURL=shift.service.js.map