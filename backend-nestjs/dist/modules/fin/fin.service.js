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
exports.FinService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const fin_rules_1 = require("./fin-rules");
let FinService = class FinService {
    db;
    log = new common_1.Logger('Fin');
    readyAt = 0;
    constructor(db) {
        this.db = db;
    }
    async ensure() {
        if (this.readyAt && Date.now() - this.readyAt < 60000)
            return;
        await this.db.query(`CREATE TABLE IF NOT EXISTS fin_ledger (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      store_id BIGINT NOT NULL DEFAULT 0,
      biz_type VARCHAR(32) NOT NULL COMMENT '来源类型：SALE_PAY/SALE_REFUND/MEMBER_RECHARGE/RECHARGE_GIFT/REVERSAL',
      biz_no VARCHAR(64) NOT NULL COMMENT '业务单号',
      biz_id BIGINT NOT NULL DEFAULT 0,
      line_no INT NOT NULL DEFAULT 1 COMMENT '同一单号下的分录序号',
      account VARCHAR(32) NOT NULL COMMENT '账套账户：CASH/BANK/WECHAT/.../MEMBER_BALANCE',
      direction TINYINT NOT NULL COMMENT '1 流入 2 流出',
      amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      member_id BIGINT NULL,
      channel VARCHAR(30) NOT NULL DEFAULT '',
      period CHAR(7) NOT NULL COMMENT '会计期间 YYYY-MM',
      occurred_at DATETIME NOT NULL,
      status TINYINT NOT NULL DEFAULT 1 COMMENT '1 有效 2 已冲红',
      reverse_id BIGINT NULL COMMENT '冲销它的那条流水id',
      remark VARCHAR(200) NOT NULL DEFAULT '',
      operator_id BIGINT NULL,
      operator_name VARCHAR(64) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uk_biz_line (biz_type, biz_no, line_no),
      KEY idx_period (period),
      KEY idx_store_time (store_id, occurred_at),
      KEY idx_account (account),
      KEY idx_member (member_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='统一账务流水'`);
        await this.db.query(`CREATE TABLE IF NOT EXISTS fin_period (
      period CHAR(7) NOT NULL COMMENT 'YYYY-MM',
      status TINYINT NOT NULL DEFAULT 1 COMMENT '1 打开 2 已月结',
      inflow DECIMAL(16,2) NOT NULL DEFAULT 0.00,
      outflow DECIMAL(16,2) NOT NULL DEFAULT 0.00,
      entry_count INT NOT NULL DEFAULT 0,
      diff_amount DECIMAL(16,2) NOT NULL DEFAULT 0.00 COMMENT '结账时的对账差额',
      closed_by VARCHAR(64) NULL,
      closed_at DATETIME NULL,
      reopen_count INT NOT NULL DEFAULT 0,
      note VARCHAR(200) NOT NULL DEFAULT '',
      PRIMARY KEY (period)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会计期间（月结）'`);
        await this.db.query(`CREATE TABLE IF NOT EXISTS fin_reconcile_run (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      period CHAR(7) NOT NULL,
      store_id BIGINT NOT NULL DEFAULT 0 COMMENT '0=全部门店',
      row_count INT NOT NULL DEFAULT 0,
      diff_count INT NOT NULL DEFAULT 0,
      diff_amount DECIMAL(16,2) NOT NULL DEFAULT 0.00,
      detail TEXT NULL COMMENT '差异明细(JSON)',
      operator_id BIGINT NULL,
      operator_name VARCHAR(64) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_period (period)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='对账结果快照'`);
        this.readyAt = Date.now();
    }
    async ensureFailTable() {
        await this.db.query(`CREATE TABLE IF NOT EXISTS fin_post_fail (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      store_id BIGINT NOT NULL DEFAULT 0,
      biz_type VARCHAR(32) NOT NULL,
      biz_no VARCHAR(64) NOT NULL,
      biz_id BIGINT NOT NULL DEFAULT 0,
      line_no INT NOT NULL DEFAULT 1,
      account VARCHAR(32) NOT NULL DEFAULT '',
      direction TINYINT NOT NULL DEFAULT 1,
      amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      member_id BIGINT NULL,
      channel VARCHAR(30) NOT NULL DEFAULT '',
      period CHAR(7) NOT NULL DEFAULT '',
      occurred_at DATETIME NOT NULL,
      remark VARCHAR(200) NOT NULL DEFAULT '',
      reason_type VARCHAR(12) NOT NULL DEFAULT 'error',
      reason VARCHAR(300) NOT NULL DEFAULT '',
      status TINYINT NOT NULL DEFAULT 0,
      retry_count INT NOT NULL DEFAULT 0,
      handled_by VARCHAR(64) NULL,
      handled_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uk_biz_line (biz_type, biz_no, line_no),
      KEY idx_status (status, id),
      KEY idx_period (period)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='记账失败待补'`);
    }
    async post(entries, silent = true) {
        await this.ensure();
        await this.ensureFailTable();
        if (!entries.length)
            return { created: 0, dup: 0, blocked: [] };
        const periods = Array.from(new Set(entries.map((e) => e.period)));
        const closed = await this.closedPeriods(periods);
        const allowed = entries.filter((e) => !closed.has(e.period));
        const blockedEntries = entries.filter((e) => closed.has(e.period));
        const blocked = blockedEntries.map((e) => `${e.bizType}:${e.bizNo}`);
        let created = 0;
        let dup = 0;
        for (const e of blockedEntries) {
            await this.recordFail(e, 'period_closed', `期间 ${e.period} 已月结，分录被拦截，需要反月结或补记到当期`);
        }
        for (const e of allowed) {
            try {
                const r = await this.db.execute(`INSERT IGNORE INTO fin_ledger
            (store_id, biz_type, biz_no, biz_id, line_no, account, direction, amount, member_id,
             channel, period, occurred_at, remark, operator_id, operator_name)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
                    e.storeId || 0, e.bizType, e.bizNo, e.bizId, e.lineNo, e.account, e.direction,
                    e.amount, e.memberId ?? null, e.channel || '', e.period, e.occurredAt,
                    (e.remark || '').slice(0, 200), (0, context_1.currentUser)().userId ?? null, (0, context_1.currentUser)().realName || '',
                ]);
                if (Number(r?.affectedRows || 0) > 0) {
                    created += 1;
                    await this.db.execute('UPDATE fin_post_fail SET status=1, handled_at=NOW() WHERE biz_type=? AND biz_no=? AND line_no=? AND status=0', [e.bizType, e.bizNo, e.lineNo]);
                }
                else
                    dup += 1;
            }
            catch (err) {
                if (!silent)
                    throw err;
                this.log.warn(`记账失败 ${e.bizType}:${e.bizNo} ${err?.message || err}`);
                await this.recordFail(e, 'error', String(err?.message ?? err));
            }
        }
        return { created, dup, blocked };
    }
    async recordFail(e, reasonType, reason) {
        try {
            await this.db.execute(`INSERT INTO fin_post_fail
          (store_id, biz_type, biz_no, biz_id, line_no, account, direction, amount, member_id,
           channel, period, occurred_at, remark, reason_type, reason, status, retry_count, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,1,NOW())
         ON DUPLICATE KEY UPDATE reason_type=VALUES(reason_type), reason=VALUES(reason),
           retry_count=retry_count+1, status=IF(status=1, 1, 0)`, [
                e.storeId || 0, e.bizType, e.bizNo, e.bizId, e.lineNo, e.account, e.direction,
                e.amount, e.memberId ?? null, e.channel || '', e.period, e.occurredAt,
                (e.remark || '').slice(0, 200), reasonType, String(reason || '').slice(0, 300),
            ]);
        }
        catch (err) {
            this.log.error(`记账失败留底也失败 ${e.bizType}:${e.bizNo} ${err?.message || err}`);
        }
    }
    async pendingList(q = {}) {
        (0, context_1.requirePerm)('finance:ledger', '账务待补记');
        await this.ensure();
        const where = ['1=1'];
        const args = [];
        const status = Number(q.status ?? 0);
        if (Number.isFinite(status)) {
            where.push('f.status=?');
            args.push(status);
        }
        if (q.period) {
            where.push('f.period=?');
            args.push(String(q.period));
        }
        if (q.storeId) {
            (0, context_1.assertStoreAccess)(Number(q.storeId));
            where.push('f.store_id=?');
            args.push(Number(q.storeId));
        }
        const kw = String(q.keyword || '').trim();
        if (kw) {
            where.push('(f.biz_no LIKE ? OR f.remark LIKE ?)');
            args.push(`%${kw}%`, `%${kw}%`);
        }
        const rows = await this.db.query(`SELECT f.id, f.store_id storeId, f.biz_type bizType, f.biz_no bizNo, f.account,
              f.direction, f.amount, f.period, f.occurred_at occurredAt, f.remark,
              f.reason_type reasonType, f.reason, f.status, f.retry_count retryCount,
              f.handled_by handledBy, f.created_at createdAt
         FROM fin_post_fail f WHERE ${where.join(' AND ')}
        ORDER BY f.id DESC LIMIT 500`, args);
        const stat = await this.db.one('SELECT SUM(status=0) pending, SUM(status=1) done, SUM(status=2) ignored, COUNT(*) total FROM fin_post_fail');
        return {
            list: rows,
            stat: {
                pending: Number(stat?.pending || 0),
                done: Number(stat?.done || 0),
                ignored: Number(stat?.ignored || 0),
                total: Number(stat?.total || 0),
            },
        };
    }
    async pendingRetry(ids) {
        (0, context_1.requirePerm)('finance:ledger:post', '账务补记');
        await this.ensure();
        const list = (ids || []).map((x) => Number(x)).filter((x) => x > 0).slice(0, 200);
        let sql = 'SELECT * FROM fin_post_fail WHERE status=0';
        const args = [];
        if (list.length) {
            sql += ` AND id IN (${list.map(() => '?').join(',')})`;
            args.push(...list);
        }
        const rows = await this.db.query(`${sql} ORDER BY id LIMIT 200`, args);
        let created = 0;
        let failed = 0;
        for (const r of rows) {
            const entries = [{
                    storeId: Number(r.store_id || 0),
                    bizType: String(r.biz_type),
                    bizNo: String(r.biz_no),
                    bizId: Number(r.biz_id || 0),
                    lineNo: Number(r.line_no || 1),
                    account: String(r.account || 'OTHER'),
                    direction: Number(r.direction) === 2 ? 2 : 1,
                    amount: Number(r.amount || 0).toFixed(2),
                    memberId: r.member_id == null ? null : Number(r.member_id),
                    channel: r.channel || '',
                    period: String(r.period || ''),
                    occurredAt: new Date(r.occurred_at),
                    remark: r.remark || '',
                }];
            const closed = await this.closedPeriods([entries[0].period]);
            if (closed.has(entries[0].period)) {
                failed += 1;
                await this.db.execute('UPDATE fin_post_fail SET reason_type=?, reason=?, retry_count=retry_count+1 WHERE id=?', ['period_closed', `期间 ${entries[0].period} 仍是已月结，无法补记（请先反月结）`, r.id]);
                continue;
            }
            const res = await this.post(entries, false).catch(async (err) => {
                await this.db.execute('UPDATE fin_post_fail SET reason=?, retry_count=retry_count+1 WHERE id=?', [String(err?.message ?? err).slice(0, 300), r.id]);
                return { created: 0 };
            });
            if (res.created > 0)
                created += 1;
            else
                failed += 1;
        }
        return { total: rows.length, created, failed };
    }
    async pendingDiscard(id, reason) {
        (0, context_1.requirePerm)('finance:ledger:post', '账务待补忽略');
        await this.ensure();
        const note = String(reason || '').trim();
        if (note.length < 2)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填写忽略原因');
        await this.db.execute(`UPDATE fin_post_fail SET status=2, reason=?, handled_by=?, handled_at=NOW() WHERE id=? AND status=0`, [note.slice(0, 300), (0, context_1.currentUser)().realName || (0, context_1.currentUser)().username || '', Number(id)]);
        return { id: Number(id) };
    }
    async closedPeriods(periods) {
        if (!periods.length)
            return new Set();
        const rows = await this.db.query('SELECT period FROM fin_period WHERE status=2 AND period IN (?)', [periods]);
        return new Set(rows.map((r) => String(r.period)));
    }
    async rebuild(q) {
        (0, context_1.requirePerm)('finance:ledger:post', '账务回填');
        await this.ensure();
        const to = q.to || (0, fin_rules_1.dayOf)(new Date());
        const from = q.from || `${to.slice(0, 7)}-01`;
        const storeFilter = Number(q.storeId || 0);
        const payWhere = ['p.paid_at >= ? AND p.paid_at < DATE_ADD(?, INTERVAL 1 DAY)'];
        const payParams = [from, to];
        if (storeFilter) {
            payWhere.push('p.store_id=?');
            payParams.push(storeFilter);
        }
        payWhere.push('p.status IN (1,3,4)');
        const pays = await this.db.query(`SELECT p.id, p.pay_no, p.store_id, p.channel, p.amount, p.paid_at, o.order_no, o.member_id
         FROM sales_payment p LEFT JOIN sales_order o ON o.id=p.order_id
        WHERE ${payWhere.join(' AND ')}`, payParams);
        const rfWhere = ['r.refunded_at >= ? AND r.refunded_at < DATE_ADD(?, INTERVAL 1 DAY)', 'r.status=5'];
        const rfParams = [from, to];
        if (storeFilter) {
            rfWhere.push('r.store_id=?');
            rfParams.push(storeFilter);
        }
        const refunds = await this.db.query(`SELECT r.id, r.refund_no, r.store_id, r.channel, r.amount, r.refunded_at, o.order_no, o.member_id
         FROM sales_refund r LEFT JOIN sales_order o ON o.id=r.order_id
        WHERE ${rfWhere.join(' AND ')}`, rfParams);
        const rcWhere = ['m.created_at >= ? AND m.created_at < DATE_ADD(?, INTERVAL 1 DAY)', 'm.status=1'];
        const rcParams = [from, to];
        if (storeFilter) {
            rcWhere.push('m.store_id=?');
            rcParams.push(storeFilter);
        }
        const recharges = await this.db.query(`SELECT m.id, m.recharge_no, m.store_id, m.member_id, m.amount, IFNULL(m.gift_amount,0) gift_amount,
              m.channel, m.created_at
         FROM member_recharge m WHERE ${rcWhere.join(' AND ')}`, rcParams);
        const entries = [];
        for (const p of pays) {
            entries.push(...(0, fin_rules_1.entriesOfPayment)({
                id: Number(p.id), payNo: p.pay_no, orderNo: p.order_no, storeId: Number(p.store_id),
                memberId: p.member_id, channel: p.channel, amount: p.amount, paidAt: p.paid_at,
            }));
        }
        for (const r of refunds) {
            entries.push(...(0, fin_rules_1.entriesOfRefund)({
                id: Number(r.id), refundNo: r.refund_no, orderNo: r.order_no, storeId: Number(r.store_id),
                memberId: r.member_id, channel: r.channel, amount: r.amount, refundedAt: r.refunded_at,
            }));
        }
        for (const m of recharges) {
            entries.push(...(0, fin_rules_1.entriesOfRecharge)({
                id: Number(m.id), rechargeNo: m.recharge_no, storeId: Number(m.store_id),
                memberId: Number(m.member_id), amount: m.amount, giftAmount: m.gift_amount,
                channel: m.channel, createdAt: m.created_at,
            }));
        }
        const res = await this.post(entries, false);
        await this.opLog('账务回填', `${from}~${to}：新增 ${res.created} 条，重复 ${res.dup} 条`);
        return {
            from, to,
            source: { pays: pays.length, refunds: refunds.length, recharges: recharges.length },
            created: res.created, dup: res.dup, blocked: res.blocked.slice(0, 20),
        };
    }
    async postSafe(entries, tag) {
        if (!entries.length)
            return;
        try {
            const res = await this.post(entries, true);
            if (res.blocked.length) {
                this.log.warn(`[${tag}] 期间已月结，${res.blocked.length} 条未记账：${res.blocked.slice(0, 5).join('、')}`);
            }
        }
        catch (err) {
            this.log.warn(`[${tag}] 记账失败（不影响业务，可手工回填）：${err?.message || err}`);
        }
    }
    async syncPaymentOfOrder(orderId) {
        try {
            const rows = await this.db.query(`SELECT p.id, p.pay_no, p.store_id, p.channel, p.amount, p.paid_at,
                o.order_no, o.member_id
           FROM sales_payment p LEFT JOIN sales_order o ON o.id=p.order_id
          WHERE p.order_id=? AND p.status IN (1,3,4)`, [Number(orderId)]);
            const entries = [];
            for (const p of rows) {
                entries.push(...(0, fin_rules_1.entriesOfPayment)({
                    id: Number(p.id), payNo: p.pay_no, orderNo: p.order_no, storeId: Number(p.store_id),
                    memberId: p.member_id, channel: p.channel, amount: p.amount, paidAt: p.paid_at,
                }));
            }
            await this.postSafe(entries, `收款记账 订单${orderId}`);
        }
        catch (err) {
            this.log.warn(`[收款记账] 订单${orderId} 同步失败：${err?.message || err}`);
        }
    }
    async syncRefundOf(ref) {
        try {
            const byId = typeof ref === 'number';
            const r = await this.db.one(`SELECT r.id, r.refund_no, r.store_id, r.channel, r.amount, r.refunded_at,
                o.order_no, o.member_id
           FROM sales_refund r LEFT JOIN sales_order o ON o.id=r.order_id
          WHERE ${byId ? 'r.id=?' : 'r.refund_no=?'} LIMIT 1`, [byId ? Number(ref) : String(ref)]);
            if (!r)
                return;
            await this.postSafe((0, fin_rules_1.entriesOfRefund)({
                id: Number(r.id), refundNo: r.refund_no, orderNo: r.order_no, storeId: Number(r.store_id),
                memberId: r.member_id, channel: r.channel, amount: r.amount, refundedAt: r.refunded_at,
            }), `退款记账 ${r.refund_no}`);
        }
        catch (err) {
            this.log.warn(`[退款记账] ${ref} 同步失败：${err?.message || err}`);
        }
    }
    async syncRechargeOfNo(rechargeNo) {
        try {
            const m = await this.db.one(`SELECT id, recharge_no, store_id, member_id, amount, gift_amount, channel, created_at
           FROM member_recharge WHERE recharge_no=? LIMIT 1`, [String(rechargeNo)]);
            if (!m)
                return;
            await this.postSafe((0, fin_rules_1.entriesOfRecharge)({
                id: Number(m.id), rechargeNo: m.recharge_no, storeId: Number(m.store_id),
                memberId: Number(m.member_id), amount: m.amount, giftAmount: m.gift_amount,
                channel: m.channel, createdAt: m.created_at,
            }), `充值记账 ${rechargeNo}`);
        }
        catch (err) {
            this.log.warn(`[充值记账] ${rechargeNo} 同步失败：${err?.message || err}`);
        }
    }
    async reverse(bizType, bizNo, reason = '手工冲销') {
        (0, context_1.requirePerm)('finance:ledger:reverse', '账务冲销');
        await this.ensure();
        const rows = await this.db.query('SELECT * FROM fin_ledger WHERE biz_type=? AND biz_no=? AND status=1', [bizType, bizNo]);
        if (!rows.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `没有找到有效流水：${bizType} ${bizNo}`);
        const closed = await this.closedPeriods(Array.from(new Set(rows.map((r) => String(r.period)))));
        if (closed.size)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, `期间 ${[...closed].join('、')} 已月结，不能冲销`);
        let n = 0;
        for (const r of rows) {
            const rev = (0, fin_rules_1.reverseOf)({
                storeId: Number(r.store_id), bizType: r.biz_type, bizNo: r.biz_no, bizId: Number(r.biz_id),
                lineNo: Number(r.line_no), account: r.account, direction: Number(r.direction),
                amount: r.amount, memberId: r.member_id, channel: r.channel,
                period: String(r.period), occurredAt: r.occurred_at,
            }, reason);
            const before = await this.post([rev], false);
            if (!before.created)
                continue;
            const revRow = await this.db.one('SELECT id FROM fin_ledger WHERE biz_type=? AND biz_no=? AND line_no=?', [rev.bizType, rev.bizNo, rev.lineNo]);
            await this.db.execute('UPDATE fin_ledger SET status=2, reverse_id=? WHERE id=?', [Number(revRow?.id || 0), Number(r.id)]);
            n += 1;
        }
        await this.opLog('账务冲销', `${bizType} ${bizNo}：${n} 条，原因 ${reason}`);
        return { reversed: n };
    }
    async list(q) {
        await this.ensure();
        const where = ['1=1'];
        const params = [];
        const scope = (0, context_1.storeScopeIds)();
        if (scope && scope.length) {
            where.push('l.store_id IN (?)');
            params.push(scope);
        }
        if (q.storeId) {
            (0, context_1.assertStoreAccess)(Number(q.storeId));
            where.push('l.store_id=?');
            params.push(Number(q.storeId));
        }
        if (q.period) {
            where.push('l.period=?');
            params.push(String(q.period));
        }
        else if (q.from) {
            where.push('l.occurred_at >= ?');
            params.push(String(q.from));
        }
        if (!q.period && q.to) {
            where.push('l.occurred_at < DATE_ADD(?, INTERVAL 1 DAY)');
            params.push(String(q.to));
        }
        if (q.account) {
            where.push('l.account=?');
            params.push(String(q.account));
        }
        if (q.bizType) {
            where.push('l.biz_type=?');
            params.push(String(q.bizType));
        }
        if (q.direction) {
            where.push('l.direction=?');
            params.push(Number(q.direction));
        }
        if (q.status) {
            where.push('l.status=?');
            params.push(Number(q.status));
        }
        else {
            where.push('l.status=1');
        }
        if (q.keyword) {
            where.push('(l.biz_no LIKE ? OR l.remark LIKE ?)');
            params.push(`%${q.keyword}%`, `%${q.keyword}%`);
        }
        const page = Math.max(Number(q.page) || 1, 1);
        const size = Math.min(Math.max(Number(q.size) || 20, 1), 200);
        const w = where.join(' AND ');
        const total = Number((await this.db.one(`SELECT COUNT(*) n FROM fin_ledger l WHERE ${w}`, params))?.n || 0);
        const rows = await this.db.query(`SELECT l.id, l.store_id AS storeId, l.biz_type AS bizType, l.biz_no AS bizNo, l.line_no AS lineNo,
              l.account, l.direction, l.amount, l.member_id AS memberId, l.channel, l.period,
              l.occurred_at AS occurredAt, l.status, l.remark, l.operator_name AS operatorName,
              s.name AS storeName
         FROM fin_ledger l LEFT JOIN store s ON s.id=l.store_id
        WHERE ${w} ORDER BY l.occurred_at DESC, l.id DESC LIMIT ${(page - 1) * size}, ${size}`, params);
        const sum = await this.db.query(`SELECT l.direction, SUM(l.amount) amt, COUNT(*) n FROM fin_ledger l WHERE ${w} GROUP BY l.direction`, params);
        const inflow = Number(sum.find((s) => Number(s.direction) === 1)?.amt || 0);
        const outflow = Number(sum.find((s) => Number(s.direction) === 2)?.amt || 0);
        return {
            list: rows.map((r) => ({
                ...r,
                accountTitle: (0, fin_rules_1.accountTitle)(r.account),
                bizTypeTitle: fin_rules_1.FIN_BIZ_TITLE[r.bizType] || r.bizType,
                directionTitle: Number(r.direction) === 1 ? '流入' : '流出',
                statusTitle: Number(r.status) === 1 ? '有效' : '已冲红',
            })),
            total, page, size,
            summary: {
                inflow: (0, fin_rules_1.fromCents)((0, fin_rules_1.toCents)(inflow)), outflow: (0, fin_rules_1.fromCents)((0, fin_rules_1.toCents)(outflow)),
                net: (0, fin_rules_1.fromCents)((0, fin_rules_1.toCents)(inflow) - (0, fin_rules_1.toCents)(outflow)),
                netProfit: (0, fin_rules_1.fromCents)((0, fin_rules_1.toCents)(inflow) - (0, fin_rules_1.toCents)(outflow)),
            },
        };
    }
    async summary(q) {
        await this.ensure();
        const { from, to } = this.rangeOf(q);
        const params = [from, to];
        let where = 'l.status=1 AND l.occurred_at >= ? AND l.occurred_at < DATE_ADD(?, INTERVAL 1 DAY)';
        const scope = (0, context_1.storeScopeIds)();
        if (scope && scope.length) {
            where += ' AND l.store_id IN (?)';
            params.push(scope);
        }
        if (q.storeId) {
            (0, context_1.assertStoreAccess)(Number(q.storeId));
            where += ' AND l.store_id=?';
            params.push(Number(q.storeId));
        }
        const byAccount = await this.db.query(`SELECT l.account, l.direction, SUM(l.amount) amt, COUNT(*) n
         FROM fin_ledger l WHERE ${where} GROUP BY l.account, l.direction ORDER BY amt DESC`, params);
        const byBiz = await this.db.query(`SELECT l.biz_type AS bizType, l.direction, SUM(l.amount) amt, COUNT(*) n
         FROM fin_ledger l WHERE ${where} GROUP BY l.biz_type, l.direction`, params);
        const accounts = byAccount.map((r) => ({
            account: r.account, accountTitle: (0, fin_rules_1.accountTitle)(r.account),
            direction: Number(r.direction), directionTitle: Number(r.direction) === 1 ? '流入' : '流出',
            amount: (0, fin_rules_1.fromCents)((0, fin_rules_1.toCents)(r.amt)), count: Number(r.n),
        }));
        const inflowC = accounts.filter((a) => a.direction === 1).reduce((s, a) => s + (0, fin_rules_1.toCents)(a.amount), 0);
        const outflowC = accounts.filter((a) => a.direction === 2).reduce((s, a) => s + (0, fin_rules_1.toCents)(a.amount), 0);
        return {
            from, to,
            accounts,
            bizTypes: byBiz.map((r) => ({
                bizType: r.bizType, bizTypeTitle: fin_rules_1.FIN_BIZ_TITLE[r.bizType] || r.bizType,
                direction: Number(r.direction), amount: (0, fin_rules_1.fromCents)((0, fin_rules_1.toCents)(r.amt)), count: Number(r.n),
            })),
            totals: {
                inflow: (0, fin_rules_1.fromCents)(inflowC),
                outflow: (0, fin_rules_1.fromCents)(outflowC),
                net: (0, fin_rules_1.fromCents)(inflowC - outflowC),
                entryCount: accounts.reduce((s, a) => s + a.count, 0),
            },
        };
    }
    async reconcile(q) {
        await this.ensure();
        const { from, to } = this.rangeOf(q);
        const storeFilter = Number(q.storeId || 0);
        if (storeFilter)
            (0, context_1.assertStoreAccess)(storeFilter);
        const scope = (0, context_1.storeScopeIds)();
        const storeIds = storeFilter ? [storeFilter] : (scope && scope.length ? scope : null);
        const sp = storeIds ? ' AND p.store_id IN (?)' : '';
        const sr = storeIds ? ' AND r.store_id IN (?)' : '';
        const sm = storeIds ? ' AND m.store_id IN (?)' : '';
        const sp2 = storeIds ? [storeIds] : [];
        const sr2 = storeIds ? [storeIds] : [];
        const sm2 = storeIds ? [storeIds] : [];
        const payAgg = await this.db.query(`SELECT p.channel, COUNT(*) n, SUM(p.amount) amt FROM sales_payment p
        WHERE p.paid_at >= ? AND p.paid_at < DATE_ADD(?, INTERVAL 1 DAY) AND p.status IN (1,3,4) AND p.amount>0${sp} GROUP BY p.channel`, [from, to, ...sp2]);
        const rfAgg = await this.db.query(`SELECT r.channel, COUNT(*) n, SUM(r.amount) amt FROM sales_refund r
        WHERE r.refunded_at >= ? AND r.refunded_at < DATE_ADD(?, INTERVAL 1 DAY) AND r.status=5 AND r.amount>0${sr} GROUP BY r.channel`, [from, to, ...sr2]);
        const rcAgg = await this.db.query(`SELECT m.channel, COUNT(*) n, SUM(m.amount) amt FROM member_recharge m
        WHERE m.created_at >= ? AND m.created_at < DATE_ADD(?, INTERVAL 1 DAY) AND m.status=1 AND m.amount>0${sm} GROUP BY m.channel`, [from, to, ...sm2]);
        const giftAgg = await this.db.query(`SELECT SUM(m.gift_amount) amt FROM member_recharge m
        WHERE m.created_at >= ? AND m.created_at < DATE_ADD(?, INTERVAL 1 DAY) AND m.status=1 AND m.gift_amount>0${sm}`, [from, to, ...sm2]);
        const srcRows = [];
        for (const r of payAgg)
            srcRows.push({ account: (0, fin_rules_1.accountOfChannel)(r.channel), direction: 1, amount: r.amt });
        for (const r of rfAgg)
            srcRows.push({ account: (0, fin_rules_1.accountOfChannel)(r.channel), direction: 2, amount: r.amt });
        for (const r of rcAgg)
            srcRows.push({ account: (0, fin_rules_1.accountOfChannel)(r.channel), direction: 1, amount: r.amt });
        if (Number(giftAgg[0]?.amt || 0) > 0) {
            srcRows.push({ account: 'MEMBER_BALANCE', direction: 2, amount: giftAgg[0].amt });
        }
        const lWhere = ['l.status=1', 'l.occurred_at >= ? AND l.occurred_at < DATE_ADD(?, INTERVAL 1 DAY)', "l.biz_type<>'REVERSAL'"];
        const lParams = [from, to];
        if (storeIds) {
            lWhere.push('l.store_id IN (?)');
            lParams.push(storeIds);
        }
        const ledRows = await this.db.query(`SELECT l.account, l.direction, SUM(l.amount) AS amount FROM fin_ledger l
        WHERE ${lWhere.join(' AND ')} GROUP BY l.account, l.direction`, lParams);
        const rows = (0, fin_rules_1.reconcile)(srcRows, ledRows);
        const sum = (0, fin_rules_1.reconcileSummary)(rows);
        const missing = sum.balanced ? { sourceOnly: [], ledgerOnly: [] } : await this.diffDocs(from, to, storeIds);
        await this.db.query(`INSERT INTO fin_reconcile_run (period, store_id, row_count, diff_count, diff_amount, detail, operator_id, operator_name)
       VALUES (?,?,?,?,?,?,?,?)`, [(0, fin_rules_1.periodOf)(from), storeFilter, sum.rowCount, sum.diffCount, sum.diffTotal,
            JSON.stringify(rows.slice(0, 30)).slice(0, 60000),
            (0, context_1.currentUser)().userId ?? null, (0, context_1.currentUser)().realName || '']);
        return { from, to, rows, ...sum, diffDocs: missing };
    }
    async diffDocs(from, to, storeIds) {
        const p = storeIds ? [from, to, storeIds] : [from, to];
        const sp = storeIds ? ' AND p.store_id IN (?)' : '';
        const src = await this.db.query(`SELECT p.pay_no AS no FROM sales_payment p
        WHERE p.paid_at >= ? AND p.paid_at < DATE_ADD(?, INTERVAL 1 DAY) AND p.status IN (1,3,4) AND p.amount>0${sp}
          AND NOT EXISTS (SELECT 1 FROM fin_ledger l WHERE l.biz_type='SALE_PAY' AND l.biz_no=p.pay_no)
        LIMIT 20`, p);
        const extra = await this.db.query(`SELECT l.biz_no AS no FROM fin_ledger l
        WHERE l.status=1 AND l.biz_type='SALE_PAY' AND l.occurred_at >= ? AND l.occurred_at < DATE_ADD(?, INTERVAL 1 DAY)
          AND NOT EXISTS (SELECT 1 FROM sales_payment p WHERE p.pay_no=l.biz_no)
        LIMIT 20`, [from, to]);
        return {
            sourceOnly: src.map((r) => r.no),
            ledgerOnly: extra.map((r) => r.no),
        };
    }
    async periods(q) {
        await this.ensure();
        const scope = (0, context_1.storeScopeIds)();
        const params = [];
        let cond = '';
        if (scope && scope.length) {
            cond = ' AND store_id IN (?)';
            params.push(scope);
        }
        const agg = await this.db.query(`SELECT period,
              SUM(CASE WHEN direction=1 THEN amount ELSE 0 END) inflow,
              SUM(CASE WHEN direction=2 THEN amount ELSE 0 END) outflow,
              COUNT(*) n
         FROM fin_ledger WHERE status=1${cond} GROUP BY period ORDER BY period DESC LIMIT 24`, params);
        const marks = await this.db.query('SELECT * FROM fin_period ORDER BY period DESC LIMIT 60');
        const markMap = new Map(marks.map((m) => [String(m.period), m]));
        const list = agg.map((r) => {
            const m = markMap.get(String(r.period));
            return {
                period: r.period,
                inflow: (0, fin_rules_1.fromCents)((0, fin_rules_1.toCents)(r.inflow)),
                outflow: (0, fin_rules_1.fromCents)((0, fin_rules_1.toCents)(r.outflow)),
                net: (0, fin_rules_1.fromCents)((0, fin_rules_1.toCents)(r.inflow) - (0, fin_rules_1.toCents)(r.outflow)),
                entryCount: Number(r.n),
                status: Number(m?.status || 1),
                statusTitle: Number(m?.status || 1) === 2 ? '已月结' : '打开',
                closedBy: m?.closed_by || '',
                closedAt: m?.closed_at || null,
                diffAmount: (0, fin_rules_1.fromCents)((0, fin_rules_1.toCents)(m?.diff_amount || 0)),
                note: m?.note || '',
            };
        });
        return { list, currentPeriod: (0, fin_rules_1.periodOf)(new Date()) };
    }
    async closePeriod(period, force = false, note = '') {
        (0, context_1.requirePerm)('finance:period:close', '期间月结');
        await this.ensure();
        const p = String(period || '').slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(p))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '期间格式应为 YYYY-MM');
        if (p > (0, fin_rules_1.periodOf)(new Date()))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '不能结未来的期间');
        const exist = await this.db.one('SELECT status FROM fin_period WHERE period=?', [p]);
        if (Number(exist?.status) === 2)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, `${p} 已经月结过了`);
        const from = `${p}-01`;
        const to = `${p}-31`;
        const rec = await this.reconcile({ from, to });
        if (!rec.balanced && !force) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `对账不平（${rec.diffCount} 项差 ${rec.diffTotal}），先把差异处理完再结账；确需强结请填原因`);
        }
        if (!rec.balanced && force && !String(note || '').trim()) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '强结必须填写原因（留痕）');
        }
        const agg = await this.db.one(`SELECT SUM(CASE WHEN direction=1 THEN amount ELSE 0 END) inflow,
              SUM(CASE WHEN direction=2 THEN amount ELSE 0 END) outflow, COUNT(*) n
         FROM fin_ledger WHERE status=1 AND period=?`, [p]);
        await this.db.execute(`INSERT INTO fin_period (period, status, inflow, outflow, entry_count, diff_amount, closed_by, closed_at, note)
       VALUES (?,2,?,?,?,?,?,NOW(),?)
       ON DUPLICATE KEY UPDATE status=2, inflow=VALUES(inflow), outflow=VALUES(outflow),
         entry_count=VALUES(entry_count), diff_amount=VALUES(diff_amount),
         closed_by=VALUES(closed_by), closed_at=NOW(), note=VALUES(note)`, [p, agg?.inflow || 0, agg?.outflow || 0, Number(agg?.n || 0),
            rec.diffTotal, (0, context_1.currentUser)().realName || (0, context_1.currentUser)().username || '', String(note || '').slice(0, 200)]);
        await this.opLog('期间月结', `${p} 流入 ${agg?.inflow || 0} 流出 ${agg?.outflow || 0}${rec.balanced ? '' : `，强结原因：${note}`}`);
        return { period: p, balanced: rec.balanced, diffTotal: rec.diffTotal, note };
    }
    async reopenPeriod(period, note) {
        (0, context_1.requirePerm)('finance:period:close', '期间反月结');
        await this.ensure();
        const p = String(period || '').slice(0, 7);
        if (!String(note || '').trim())
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '反月结必须填写原因');
        const latest = await this.db.one('SELECT period FROM fin_period WHERE status=2 ORDER BY period DESC LIMIT 1');
        if (!latest || String(latest.period) !== p) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '只能反结最近一个已月结的期间');
        }
        await this.db.execute('UPDATE fin_period SET status=1, reopen_count=reopen_count+1, note=? WHERE period=?', [String(note).slice(0, 200), p]);
        await this.opLog('期间反月结', `${p}，原因：${note}`);
        return { period: p, status: 1 };
    }
    rangeOf(q) {
        const period = String(q.period || '').slice(0, 7);
        if (/^\d{4}-\d{2}$/.test(period))
            return { from: `${period}-01`, to: `${period}-31` };
        const to = String(q.to || (0, fin_rules_1.dayOf)(new Date())).slice(0, 10);
        const from = String(q.from || `${to.slice(0, 7)}-01`).slice(0, 10);
        return { from, to };
    }
    async opLog(operation, detail) {
        try {
            const u = (0, context_1.currentUser)();
            await this.db.insert('sys_operation_log', {
                store_id: (0, context_1.currentStoreId)(), user_id: u.userId ?? null, module: '财务',
                operation: `账务中心${operation} ${detail || ''}`.slice(0, 190),
                method: 'POST', params: null, success: 1, cost_ms: 0, created_at: new Date(),
            });
        }
        catch { }
    }
};
exports.FinService = FinService;
exports.FinService = FinService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], FinService);
//# sourceMappingURL=fin.service.js.map