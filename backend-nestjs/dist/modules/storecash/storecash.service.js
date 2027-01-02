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
exports.StoreCashService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const sequence_1 = require("../../infra/sequence");
const result_1 = require("../../common/result");
const context_1 = require("../../common/context");
const datetime_1 = require("../../common/datetime");
const fin_service_1 = require("../fin/fin.service");
const fin_rules_1 = require("../fin/fin-rules");
let StoreCashService = class StoreCashService {
    db;
    seq;
    fin;
    constructor(db, seq, fin) {
        this.db = db;
        this.seq = seq;
        this.fin = fin;
    }
    storeScope(allStores, storeId) {
        const want = Number(storeId || 0) || (0, context_1.currentStoreId)();
        if (allStores && (0, context_1.currentUser)().isHeadquarters)
            return { clause: '1=1', params: [] };
        if ((0, context_1.currentUser)().isHeadquarters && !want)
            return { clause: '1=1', params: [] };
        if (want > 0)
            this.assertDocStore(want);
        return { clause: 't.store_id=?', params: [want] };
    }
    assertDocStore(storeId) {
        (0, context_1.assertStoreAccess)(Number(storeId || 0));
    }
    docAt(businessDay) {
        const day = (0, fin_rules_1.dayOf)(businessDay);
        const now = new Date();
        const p = (n) => String(n).padStart(2, '0');
        return new Date(`${day}T${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`);
    }
    pageArgs(page, size) {
        const p = page && page > 0 ? page : 1;
        const s = size && size > 0 ? size : 20;
        return { page: p, size: Math.min(s, 200), offset: (p - 1) * Math.min(s, 200) };
    }
    amountCents(raw, label = '金额') {
        const cents = (0, fin_rules_1.toCents)(raw);
        if (!cents || cents <= 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${label}必须大于 0`);
        return cents;
    }
    async reviveLedger(bizType, bizNo) {
        await this.db.execute(`UPDATE fin_ledger SET status=2 WHERE biz_type=? AND biz_no LIKE ? AND status=1`, ['REVERSAL', `${bizNo}-R%`]);
        await this.db.execute(`UPDATE fin_ledger SET status=1, reverse_id=NULL WHERE biz_type=? AND biz_no=? AND status=2`, [bizType, bizNo]);
    }
    async listDeposits(q = {}) {
        const scope = this.storeScope(q.allStores, q.storeId);
        const where = [scope.clause, 't.is_deleted=0'];
        const params = [...scope.params];
        if (q.startDate) {
            where.push('t.deposit_date>=?');
            params.push(q.startDate);
        }
        if (q.endDate) {
            where.push('t.deposit_date<=?');
            params.push(q.endDate);
        }
        if (q.status !== undefined && q.status !== null && q.status !== '') {
            where.push('t.status=?');
            params.push(Number(q.status));
        }
        if (q.keyword) {
            where.push('(t.deposit_no LIKE ? OR t.bank_account LIKE ? OR t.handler LIKE ? OR t.remark LIKE ?)');
            const k = `%${q.keyword}%`;
            params.push(k, k, k, k);
        }
        const w = where.join(' AND ');
        const { page, size, offset } = this.pageArgs(Number(q.page), Number(q.size));
        const total = Number((await this.db.one(`SELECT COUNT(*) n FROM store_deposit t WHERE ${w}`, params))?.n || 0);
        const rows = await this.db.query(`SELECT t.id, t.deposit_no AS depositNo, t.store_id AS storeId, s.name AS storeName,
              DATE_FORMAT(t.deposit_date,'%Y-%m-%d') AS depositDate, t.amount, t.deposit_way AS depositWay,
              t.bank_name AS bankName, t.bank_account AS bankAccount, t.handler, t.handover,
              t.status, t.posted, t.remark, DATE_FORMAT(t.created_at,'%Y-%m-%d %H:%i') AS createdAt,
              DATE_FORMAT(t.audited_at,'%Y-%m-%d %H:%i') AS auditedAt
         FROM store_deposit t LEFT JOIN store s ON s.id=t.store_id
        WHERE ${w} ORDER BY t.deposit_date DESC, t.id DESC LIMIT ? OFFSET ?`, [...params, size, offset]);
        return { list: rows, total, page, size };
    }
    async depositDetail(id) {
        const r = await this.db.one(`SELECT t.id, t.deposit_no AS depositNo, t.store_id AS storeId, s.name AS storeName,
              DATE_FORMAT(t.deposit_date,'%Y-%m-%d') AS depositDate, t.amount, t.deposit_way AS depositWay,
              t.bank_name AS bankName, t.bank_account AS bankAccount, t.handler, t.handover,
              t.status, t.posted, t.remark, DATE_FORMAT(t.created_at,'%Y-%m-%d %H:%i') AS createdAt,
              DATE_FORMAT(t.audited_at,'%Y-%m-%d %H:%i') AS auditedAt
         FROM store_deposit t LEFT JOIN store s ON s.id=t.store_id WHERE t.id=? AND t.is_deleted=0`, [id]);
        if (!r)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '存款单不存在');
        this.assertDocStore(r.storeId);
        return r;
    }
    async saveDeposit(body) {
        const id = Number(body.id || 0);
        const cents = this.amountCents(body.amount, '存款金额');
        const date = String(body.depositDate || '').slice(0, 10) || (0, datetime_1.todayYmd)();
        const way = Number(body.depositWay || 1);
        const payload = {
            amount: (0, fin_rules_1.fromCents)(cents),
            deposit_date: date,
            deposit_way: [1, 2, 3].includes(way) ? way : 1,
            bank_name: String(body.bankName || '').slice(0, 100),
            bank_account: String(body.bankAccount || '').slice(0, 64),
            handler: String(body.handler || '').slice(0, 50),
            handover: String(body.handover || '').slice(0, 50),
            remark: String(body.remark || '').slice(0, 200),
        };
        if (id) {
            const row = await this.db.one('SELECT * FROM store_deposit WHERE id=? AND is_deleted=0', [id]);
            if (!row)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '存款单不存在');
            this.assertDocStore(row.store_id);
            if (Number(row.status) !== 0)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '已审核或已作废的单据不能修改，请先反审核');
            await this.db.execute(`UPDATE store_deposit SET amount=?, deposit_date=?, deposit_way=?, bank_name=?, bank_account=?,
                handler=?, handover=?, remark=? WHERE id=?`, [payload.amount, payload.deposit_date, payload.deposit_way, payload.bank_name,
                payload.bank_account, payload.handler, payload.handover, payload.remark, id]);
            return { id };
        }
        const storeId = Number(body.storeId || 0) || (0, context_1.currentStoreId)();
        if (!storeId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先选择门店，再录存款单');
        this.assertDocStore(storeId);
        const no = this.seq.orderNo(storeId, 'CK');
        const user = (0, context_1.currentUser)();
        const res = await this.db.execute(`INSERT INTO store_deposit (deposit_no, store_id, deposit_date, amount, deposit_way, bank_name,
              bank_account, handler, handover, status, posted, remark, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,0,0,?,?)`, [no, storeId, payload.deposit_date, payload.amount, payload.deposit_way, payload.bank_name,
            payload.bank_account, payload.handler, payload.handover, payload.remark, Number(user?.id || 0) || null]);
        const newId = Number(res?.insertId || 0);
        if (body.confirm) {
            await this.auditDeposit(newId);
            return { id: newId, depositNo: no, audited: true };
        }
        return { id: newId, depositNo: no, audited: false };
    }
    async auditDeposit(id) {
        (0, context_1.requirePerm)('finance:cash:audit', '现金单据审核');
        const row = await this.db.one('SELECT * FROM store_deposit WHERE id=? AND is_deleted=0', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '存款单不存在');
        this.assertDocStore(row.store_id);
        if (Number(row.status) === 2)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单据已作废，不能审核');
        if (Number(row.status) === 1 && Number(row.posted) === 1)
            return { id, posted: true, repeat: true };
        const cents = (0, fin_rules_1.toCents)(row.amount);
        if (cents <= 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '存款金额必须大于 0');
        const at = this.docAt(row.deposit_date);
        const day = (0, fin_rules_1.dayOf)(at);
        const entries = [
            {
                storeId: Number(row.store_id || 0), bizType: fin_rules_1.FIN_BIZ.STORE_DEPOSIT, bizNo: String(row.deposit_no),
                bizId: Number(row.id), lineNo: 1, account: 'CASH', direction: fin_rules_1.FIN_DIRECTION.OUT,
                amount: (0, fin_rules_1.fromCents)(cents), channel: 'cash', period: (0, fin_rules_1.periodOf)(day), occurredAt: at,
                remark: `门店存款 ${row.deposit_no}`.slice(0, 200),
            },
            {
                storeId: Number(row.store_id || 0), bizType: fin_rules_1.FIN_BIZ.STORE_DEPOSIT, bizNo: String(row.deposit_no),
                bizId: Number(row.id), lineNo: 2, account: 'BANK', direction: fin_rules_1.FIN_DIRECTION.IN,
                amount: (0, fin_rules_1.fromCents)(cents), channel: 'bank', period: (0, fin_rules_1.periodOf)(day), occurredAt: at,
                remark: `门店存款进银行 ${row.bank_account || ''}`.slice(0, 200),
            },
        ];
        await this.reviveLedger(fin_rules_1.FIN_BIZ.STORE_DEPOSIT, String(row.deposit_no));
        await this.fin.post(entries, false);
        await this.db.execute('UPDATE store_deposit SET status=1, posted=1, audited_by=?, audited_at=NOW() WHERE id=?', [Number((0, context_1.currentUser)()?.id || 0) || null, id]);
        return { id, posted: true };
    }
    async cancelDeposit(id) {
        (0, context_1.requirePerm)('finance:cash:audit', '现金单据反审核');
        const row = await this.db.one('SELECT * FROM store_deposit WHERE id=? AND is_deleted=0', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '存款单不存在');
        this.assertDocStore(row.store_id);
        if (Number(row.status) !== 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '只有已审核的单据需要反审核');
        await this.fin.reverse(fin_rules_1.FIN_BIZ.STORE_DEPOSIT, String(row.deposit_no), '存款单反审核');
        await this.db.execute('UPDATE store_deposit SET status=0, posted=0, audited_at=NULL WHERE id=?', [id]);
        return { id, posted: false };
    }
    async voidDeposit(id) {
        (0, context_1.requirePerm)('finance:cash:void', '现金单据作废');
        const row = await this.db.one('SELECT * FROM store_deposit WHERE id=? AND is_deleted=0', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '存款单不存在');
        this.assertDocStore(row.store_id);
        if (Number(row.status) === 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '已审核的单据要先反审核再作废');
        await this.db.execute('UPDATE store_deposit SET status=2 WHERE id=?', [id]);
        return { id };
    }
    async listBills(q = {}) {
        const scope = this.storeScope(q.allStores, q.storeId);
        const where = [scope.clause, 't.is_deleted=0'];
        const params = [...scope.params];
        if (q.startDate) {
            where.push('t.bill_date>=?');
            params.push(q.startDate);
        }
        if (q.endDate) {
            where.push('t.bill_date<=?');
            params.push(q.endDate);
        }
        if (q.billType) {
            where.push('t.bill_type=?');
            params.push(Number(q.billType));
        }
        if (q.status !== undefined && q.status !== null && q.status !== '') {
            where.push('t.status=?');
            params.push(Number(q.status));
        }
        if (q.keyword) {
            where.push('(t.bill_no LIKE ? OR t.item_name LIKE ? OR t.party LIKE ? OR t.remark LIKE ?)');
            const k = `%${q.keyword}%`;
            params.push(k, k, k, k);
        }
        const w = where.join(' AND ');
        const { page, size, offset } = this.pageArgs(Number(q.page), Number(q.size));
        const total = Number((await this.db.one(`SELECT COUNT(*) n FROM store_cash_bill t WHERE ${w}`, params))?.n || 0);
        const rows = await this.db.query(`SELECT t.id, t.bill_no AS billNo, t.store_id AS storeId, s.name AS storeName,
              DATE_FORMAT(t.bill_date,'%Y-%m-%d') AS billDate, t.bill_type AS billType, t.item_name AS itemName,
              t.amount, t.pay_way AS payWay, t.party, t.handler, t.status, t.posted, t.remark,
              DATE_FORMAT(t.created_at,'%Y-%m-%d %H:%i') AS createdAt,
              DATE_FORMAT(t.audited_at,'%Y-%m-%d %H:%i') AS auditedAt
         FROM store_cash_bill t LEFT JOIN store s ON s.id=t.store_id
        WHERE ${w} ORDER BY t.bill_date DESC, t.id DESC LIMIT ? OFFSET ?`, [...params, size, offset]);
        return { list: rows, total, page, size };
    }
    async billDetail(id) {
        const r = await this.db.one(`SELECT t.id, t.bill_no AS billNo, t.store_id AS storeId, s.name AS storeName,
              DATE_FORMAT(t.bill_date,'%Y-%m-%d') AS billDate, t.bill_type AS billType, t.item_name AS itemName,
              t.amount, t.pay_way AS payWay, t.party, t.handler, t.status, t.posted, t.remark,
              DATE_FORMAT(t.created_at,'%Y-%m-%d %H:%i') AS createdAt,
              DATE_FORMAT(t.audited_at,'%Y-%m-%d %H:%i') AS auditedAt
         FROM store_cash_bill t LEFT JOIN store s ON s.id=t.store_id WHERE t.id=? AND t.is_deleted=0`, [id]);
        if (!r)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '收支单不存在');
        this.assertDocStore(r.storeId);
        return r;
    }
    async saveBill(body) {
        const id = Number(body.id || 0);
        const cents = this.amountCents(body.amount, '收支金额');
        const type = Number(body.billType || 2);
        if (![1, 2].includes(type))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '收支类型只能是收入或支出');
        const item = String(body.itemName || '').trim();
        if (!item)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填写收支项目');
        const date = String(body.billDate || '').slice(0, 10) || (0, datetime_1.todayYmd)();
        const way = Number(body.payWay || 1);
        const payload = {
            amount: (0, fin_rules_1.fromCents)(cents),
            bill_date: date,
            bill_type: type,
            item_name: item.slice(0, 50),
            pay_way: [1, 2, 3].includes(way) ? way : 1,
            party: String(body.party || '').slice(0, 100),
            handler: String(body.handler || '').slice(0, 50),
            remark: String(body.remark || '').slice(0, 200),
        };
        if (id) {
            const row = await this.db.one('SELECT * FROM store_cash_bill WHERE id=? AND is_deleted=0', [id]);
            if (!row)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '收支单不存在');
            this.assertDocStore(row.store_id);
            if (Number(row.status) !== 0)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '已审核或已作废的单据不能修改，请先反审核');
            await this.db.execute(`UPDATE store_cash_bill SET bill_date=?, bill_type=?, item_name=?, amount=?, pay_way=?,
                party=?, handler=?, remark=? WHERE id=?`, [payload.bill_date, payload.bill_type, payload.item_name, payload.amount, payload.pay_way,
                payload.party, payload.handler, payload.remark, id]);
            return { id };
        }
        const storeId = Number(body.storeId || 0) || (0, context_1.currentStoreId)();
        if (!storeId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先选择门店，再录收支单');
        this.assertDocStore(storeId);
        const no = this.seq.orderNo(storeId, 'SZ');
        const res = await this.db.execute(`INSERT INTO store_cash_bill (bill_no, store_id, bill_date, bill_type, item_name, amount, pay_way,
              party, handler, status, posted, remark, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,0,0,?,?)`, [no, storeId, payload.bill_date, payload.bill_type, payload.item_name, payload.amount, payload.pay_way,
            payload.party, payload.handler, payload.remark, Number((0, context_1.currentUser)()?.id || 0) || null]);
        const newId = Number(res?.insertId || 0);
        if (body.confirm) {
            await this.auditBill(newId);
            return { id: newId, billNo: no, audited: true };
        }
        return { id: newId, billNo: no, audited: false };
    }
    async auditBill(id) {
        (0, context_1.requirePerm)('finance:cash:audit', '现金单据审核');
        const row = await this.db.one('SELECT * FROM store_cash_bill WHERE id=? AND is_deleted=0', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '收支单不存在');
        this.assertDocStore(row.store_id);
        if (Number(row.status) === 2)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单据已作废，不能审核');
        if (Number(row.status) === 1 && Number(row.posted) === 1)
            return { id, posted: true, repeat: true };
        const cents = (0, fin_rules_1.toCents)(row.amount);
        if (cents <= 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '收支金额必须大于 0');
        const at = this.docAt(row.bill_date);
        const day = (0, fin_rules_1.dayOf)(at);
        const isIncome = Number(row.bill_type) === 1;
        const payWay = Number(row.pay_way) === 2 ? 2 : Number(row.pay_way) === 3 ? 3 : 1;
        const account = payWay === 2 ? 'BANK' : payWay === 3 ? 'OTHER' : 'CASH';
        const entries = [{
                storeId: Number(row.store_id || 0),
                bizType: isIncome ? fin_rules_1.FIN_BIZ.STORE_INCOME : fin_rules_1.FIN_BIZ.STORE_EXPENSE,
                bizNo: String(row.bill_no), bizId: Number(row.id), lineNo: 1,
                account, direction: isIncome ? fin_rules_1.FIN_DIRECTION.IN : fin_rules_1.FIN_DIRECTION.OUT,
                amount: (0, fin_rules_1.fromCents)(cents), channel: payWay === 1 ? 'cash' : payWay === 2 ? 'bank' : 'other',
                period: (0, fin_rules_1.periodOf)(day), occurredAt: at,
                remark: `${isIncome ? '门店收入' : '门店支出'} ${row.item_name || ''}`.slice(0, 200),
            }];
        await this.reviveLedger(isIncome ? fin_rules_1.FIN_BIZ.STORE_INCOME : fin_rules_1.FIN_BIZ.STORE_EXPENSE, String(row.bill_no));
        await this.fin.post(entries, false);
        await this.db.execute('UPDATE store_cash_bill SET status=1, posted=1, audited_by=?, audited_at=NOW() WHERE id=?', [Number((0, context_1.currentUser)()?.id || 0) || null, id]);
        return { id, posted: true };
    }
    async cancelBill(id) {
        (0, context_1.requirePerm)('finance:cash:audit', '现金单据反审核');
        const row = await this.db.one('SELECT * FROM store_cash_bill WHERE id=? AND is_deleted=0', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '收支单不存在');
        this.assertDocStore(row.store_id);
        if (Number(row.status) !== 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '只有已审核的单据需要反审核');
        await this.fin.reverse(Number(row.bill_type) === 1 ? fin_rules_1.FIN_BIZ.STORE_INCOME : fin_rules_1.FIN_BIZ.STORE_EXPENSE, String(row.bill_no), '收支单反审核');
        await this.db.execute('UPDATE store_cash_bill SET status=0, posted=0, audited_at=NULL WHERE id=?', [id]);
        return { id, posted: false };
    }
    async voidBill(id) {
        (0, context_1.requirePerm)('finance:cash:void', '现金单据作废');
        const row = await this.db.one('SELECT * FROM store_cash_bill WHERE id=? AND is_deleted=0', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '收支单不存在');
        this.assertDocStore(row.store_id);
        if (Number(row.status) === 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '已审核的单据要先反审核再作废');
        await this.db.execute('UPDATE store_cash_bill SET status=2 WHERE id=?', [id]);
        return { id };
    }
    async reconcile(q = {}) {
        const startDate = String(q.startDate || (0, datetime_1.todayYmd)()).slice(0, 10);
        const endDate = String(q.endDate || startDate).slice(0, 10);
        const storeId = Number(q.storeId || 0) || (0, context_1.currentStoreId)();
        const allStores = q.allStores === true || q.allStores === 'true' || q.allStores === '1';
        const hqAll = (allStores && (0, context_1.currentUser)().isHeadquarters) || ((0, context_1.currentUser)().isHeadquarters && !storeId);
        const where = ['l.account=?', 'l.status=1', 'l.occurred_at >= ? AND l.occurred_at < DATE_ADD(?, INTERVAL 1 DAY)'];
        const params = ['CASH', startDate, endDate];
        if (!hqAll && storeId) {
            this.assertDocStore(storeId);
            where.push('l.store_id=?');
            params.push(storeId);
        }
        const rows = await this.db.query(`SELECT DATE(l.occurred_at) AS day, l.biz_type AS bizType, l.direction AS direction, SUM(l.amount) AS amt
         FROM fin_ledger l
        WHERE ${where.join(' AND ')}
        GROUP BY day, l.biz_type, l.direction ORDER BY day`, params);
        const dayMap = new Map();
        for (const r of rows) {
            const day = (0, fin_rules_1.dayOf)(r.day);
            const cur = dayMap.get(day) || { day, saleCash: 0, refundCash: 0, income: 0, expense: 0, deposited: 0 };
            const cents = (0, fin_rules_1.toCents)(r.amt);
            const biz = String(r.bizType || '');
            const dir = Number(r.direction);
            if (biz === fin_rules_1.FIN_BIZ.SALE_PAY && dir === fin_rules_1.FIN_DIRECTION.IN)
                cur.saleCash += cents;
            else if (biz === fin_rules_1.FIN_BIZ.SALE_REFUND && dir === fin_rules_1.FIN_DIRECTION.OUT)
                cur.refundCash += cents;
            else if (biz === fin_rules_1.FIN_BIZ.STORE_INCOME && dir === fin_rules_1.FIN_DIRECTION.IN)
                cur.income += cents;
            else if (biz === fin_rules_1.FIN_BIZ.STORE_EXPENSE && dir === fin_rules_1.FIN_DIRECTION.OUT)
                cur.expense += cents;
            else if (biz === fin_rules_1.FIN_BIZ.STORE_DEPOSIT && dir === fin_rules_1.FIN_DIRECTION.OUT)
                cur.deposited += cents;
            dayMap.set(day, cur);
        }
        const list = Array.from(dayMap.values()).sort((a, b) => (a.day < b.day ? 1 : -1)).map((d) => {
            const should = d.saleCash - d.refundCash + d.income - d.expense;
            const diff = should - d.deposited;
            return {
                day: d.day,
                saleCash: (0, fin_rules_1.fromCents)(d.saleCash),
                refundCash: (0, fin_rules_1.fromCents)(d.refundCash),
                income: (0, fin_rules_1.fromCents)(d.income),
                expense: (0, fin_rules_1.fromCents)(d.expense),
                shouldDeposit: (0, fin_rules_1.fromCents)(should),
                deposited: (0, fin_rules_1.fromCents)(d.deposited),
                diff: (0, fin_rules_1.fromCents)(diff),
                ok: diff === 0,
            };
        });
        const total = (key) => (0, fin_rules_1.fromCents)(list.reduce((s, r) => s + (0, fin_rules_1.toCents)(r[key]), 0));
        return {
            startDate, endDate,
            list,
            summary: {
                saleCash: total('saleCash'), refundCash: total('refundCash'),
                income: total('income'), expense: total('expense'),
                shouldDeposit: total('shouldDeposit'), deposited: total('deposited'), diff: total('diff'),
                badDays: list.filter((r) => !r.ok).length,
            },
        };
    }
};
exports.StoreCashService = StoreCashService;
exports.StoreCashService = StoreCashService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        sequence_1.SequenceService,
        fin_service_1.FinService])
], StoreCashService);
//# sourceMappingURL=storecash.service.js.map