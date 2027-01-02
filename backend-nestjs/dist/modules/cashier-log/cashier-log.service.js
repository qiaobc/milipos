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
exports.CashierLogService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const log_actions_1 = require("./log-actions");
const MAX_BATCH = 500;
let CashierLogService = class CashierLogService {
    db;
    tableState = 0;
    tableCheckedAt = 0;
    constructor(db) {
        this.db = db;
    }
    async ping() {
        return { ok: true, tables: await this.hasTable(true) };
    }
    async hasTable(force = false) {
        const now = Date.now();
        if (!force && this.tableState && now - this.tableCheckedAt < 60000)
            return this.tableState === 1;
        try {
            const row = await this.db.one("SHOW TABLES LIKE 'pos_cashier_log'");
            this.tableState = row ? 1 : 2;
        }
        catch {
            this.tableState = 2;
        }
        this.tableCheckedAt = now;
        return this.tableState === 1;
    }
    async saveBatch(logs, ip = '') {
        const empty = { ok: false, created: 0, dup: 0, failed: [], msg: '' };
        if (!Array.isArray(logs) || !logs.length)
            return { ...empty, ok: true };
        if (!(await this.hasTable())) {
            return { ...empty, msg: '后台还没建收银日志表 pos_cashier_log，请先在后台执行一次升级脚本' };
        }
        const tokenStoreId = (0, context_1.currentStoreId)() || 0;
        let created = 0;
        let dup = 0;
        const failed = [];
        for (const raw of logs.slice(0, MAX_BATCH)) {
            const l = raw || {};
            const logNo = this.cut(l.log_no, 40);
            if (!logNo) {
                failed.push({ log_no: '', msg: '缺 log_no' });
                continue;
            }
            const action = this.cut(l.action, 40);
            if (!action) {
                failed.push({ log_no: logNo, msg: '缺 action' });
                continue;
            }
            try {
                const r = await this.db.execute('INSERT IGNORE INTO `pos_cashier_log` ' +
                    '(log_no,store_id,device_no,cashier_code,cashier_name,ticket_no,order_no,`type`,action,action_name,' +
                    'risk,sku,barcode,goods_name,qty_before,qty_after,price_before_cents,price_after_cents,' +
                    'total_before_cents,total_after_cents,diff_cents,detail,extra,log_at,ip) ' +
                    'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [
                    logNo,
                    tokenStoreId || this.int(l.store_id) || 0,
                    this.cut(l.device_no, 40),
                    this.cut(l.cashier_code, 40),
                    this.cut(l.cashier_name, 60),
                    this.cut(l.ticket_no, 40),
                    this.cut(l.order_no, 40),
                    this.cut(l.type || (0, log_actions_1.actionTypeOf)(action), 16),
                    action,
                    this.cut(l.action_name || (0, log_actions_1.actionNameOf)(action), 60),
                    this.riskOf(l.risk, action),
                    this.cut(l.sku, 40),
                    this.cut(l.barcode, 60),
                    this.cut(l.goods_name, 120),
                    this.num(l.qty_before, 3),
                    this.num(l.qty_after, 3),
                    this.int(l.price_before_cents),
                    this.int(l.price_after_cents),
                    this.int(l.total_before_cents),
                    this.int(l.total_after_cents),
                    this.int(l.diff_cents),
                    this.cut(l.detail, 500),
                    this.cut(l.extra, 20000),
                    this.time(l.log_at),
                    ip.slice(0, 45),
                ]);
                if (r && r.affectedRows > 0)
                    created++;
                else
                    dup++;
            }
            catch (e) {
                failed.push({ log_no: logNo, msg: String(e?.message || e).slice(0, 120) });
            }
        }
        return { ok: true, created, dup, failed, msg: '' };
    }
    cut(v, n) {
        if (v === null || v === undefined)
            return '';
        return String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n);
    }
    num(v, d) {
        const n = Number(v);
        if (!isFinite(n))
            return 0;
        const base = Math.pow(10, d);
        return Math.round(n * base) / base;
    }
    int(v) {
        const n = Math.round(Number(v));
        if (!isFinite(n))
            return 0;
        return Math.max(-99999999, Math.min(99999999, n));
    }
    riskOf(v, action) {
        const n = Math.round(Number(v));
        if (n === 0 || n === 1 || n === 2)
            return n;
        return (0, log_actions_1.actionRiskOf)(action);
    }
    time(v) {
        const s = String(v || '').trim();
        if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(s))
            return s.replace('T', ' ').slice(0, 19);
        const d = new Date();
        const p = (n) => (n < 10 ? '0' + n : String(n));
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }
    buildWhere(q) {
        const storeId = (0, context_1.currentStoreId)();
        const hqAll = (0, context_1.currentUser)()?.isHeadquarters && !storeId;
        const where = [hqAll ? '1=1' : 'l.store_id=?'];
        const args = hqAll ? [] : [storeId];
        if (q?.storeId && Number(q.storeId) > 0 && hqAll) {
            where.push('l.store_id=?');
            args.push(Number(q.storeId));
        }
        if (q?.start) {
            where.push('l.log_at >= ?');
            args.push(`${q.start} 00:00:00`);
        }
        if (q?.end) {
            where.push('l.log_at <= ?');
            args.push(`${q.end} 23:59:59`);
        }
        const type = String(q?.type || 'all');
        if (type && type !== 'all') {
            where.push('l.`type`=?');
            args.push(type);
        }
        if (q?.action && q.action !== 'all') {
            where.push('l.action=?');
            args.push(String(q.action));
        }
        if (q?.risk === 'high')
            where.push('l.risk>=2');
        else if (q?.risk === 'warn')
            where.push('l.risk=1');
        else if (q?.risk === 'normal')
            where.push('l.risk=0');
        if (q?.cashier) {
            where.push('(l.cashier_code LIKE ? OR l.cashier_name LIKE ?)');
            const k = `%${String(q.cashier).trim()}%`;
            args.push(k, k);
        }
        const kw = String(q?.kw || '').trim();
        if (kw) {
            where.push('(l.ticket_no LIKE ? OR l.order_no LIKE ? OR l.goods_name LIKE ? OR l.barcode LIKE ? OR l.detail LIKE ?)');
            const k = `%${kw}%`;
            args.push(k, k, k, k, k);
        }
        return { sql: where.join(' AND '), args, hqAll, storeId };
    }
    async list(q) {
        const page = Math.max(1, Number(q?.page) || 1);
        const size = Math.min(Math.max(Number(q?.size) || 20, 5), 200);
        const w = this.buildWhere(q);
        const totalRow = await this.db.one(`SELECT COUNT(*) n FROM pos_cashier_log l WHERE ${w.sql}`, w.args);
        const total = Number(totalRow?.n || 0);
        const rows = await this.db.query(`SELECT l.*, s.name store_name FROM pos_cashier_log l
         LEFT JOIN store s ON s.id=l.store_id
        WHERE ${w.sql}
        ORDER BY l.log_at DESC, l.id DESC
        LIMIT ? OFFSET ?`, [...w.args, size, (page - 1) * size]);
        return {
            total,
            page,
            size,
            list: rows.map((r) => this.decorate(r)),
        };
    }
    decorate(r) {
        const risk = Number(r.risk) || 0;
        return {
            id: Number(r.id),
            logNo: r.log_no,
            storeId: Number(r.store_id) || 0,
            storeName: r.store_name || '',
            deviceNo: r.device_no || '',
            cashierCode: r.cashier_code || '',
            cashierName: r.cashier_name || '',
            ticketNo: r.ticket_no || '',
            orderNo: r.order_no || '',
            type: r.type || '',
            action: r.action || '',
            actionName: r.action_name || (0, log_actions_1.actionNameOf)(r.action),
            risk,
            riskText: risk >= 2 ? '高危' : risk === 1 ? '关注' : '正常',
            sku: r.sku || '',
            barcode: r.barcode || '',
            goodsName: r.goods_name || '',
            qtyBefore: Number(r.qty_before) || 0,
            qtyAfter: Number(r.qty_after) || 0,
            priceBefore: (Number(r.price_before_cents) || 0) / 100,
            priceAfter: (Number(r.price_after_cents) || 0) / 100,
            totalBefore: (Number(r.total_before_cents) || 0) / 100,
            totalAfter: (Number(r.total_after_cents) || 0) / 100,
            diff: (Number(r.diff_cents) || 0) / 100,
            detail: r.detail || '',
            extra: r.extra || '',
            logAt: r.log_at ? this.fmt(r.log_at) : '',
            createdAt: r.created_at ? this.fmt(r.created_at) : '',
            ip: r.ip || '',
        };
    }
    fmt(v) {
        if (!v)
            return '';
        if (typeof v === 'string')
            return v.slice(0, 19).replace('T', ' ');
        const d = v instanceof Date ? v : new Date(v);
        if (isNaN(d.getTime()))
            return String(v);
        const p = (n) => (n < 10 ? '0' + n : String(n));
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }
    async summary(q) {
        const w = this.buildWhere(q);
        const row = await this.db.one(`SELECT COUNT(*) total,
              SUM(l.risk>=2) high,
              SUM(l.action='line.price') priceTimes,
              SUM(l.action IN ('line.discount','bill.discount')) discountTimes,
              SUM(l.action='hold.create') holdTimes,
              SUM(l.action='hold.delete') holdDropTimes,
              SUM(l.action='perm.auth') authTimes,
              SUM(l.diff_cents) diffCents
         FROM pos_cashier_log l WHERE ${w.sql}`, w.args);
        const today = await this.db.one(`SELECT COUNT(*) n, SUM(l.risk>=2) high
         FROM pos_cashier_log l
        WHERE ${w.hqAll ? '1=1' : 'l.store_id=?'} AND l.log_at >= CURDATE() AND l.log_at < DATE_ADD(CURDATE(), INTERVAL 1 DAY)`, w.hqAll ? [] : [w.storeId]);
        return {
            total: Number(row?.total || 0),
            high: Number(row?.high || 0),
            priceTimes: Number(row?.priceTimes || 0),
            discountTimes: Number(row?.discountTimes || 0),
            holdTimes: Number(row?.holdTimes || 0),
            holdDropTimes: Number(row?.holdDropTimes || 0),
            authTimes: Number(row?.authTimes || 0),
            diff: (Number(row?.diffCents) || 0) / 100,
            today: Number(today?.n || 0),
            todayHigh: Number(today?.high || 0),
        };
    }
};
exports.CashierLogService = CashierLogService;
exports.CashierLogService = CashierLogService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], CashierLogService);
//# sourceMappingURL=cashier-log.service.js.map