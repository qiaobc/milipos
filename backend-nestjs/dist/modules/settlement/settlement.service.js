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
exports.SettlementService = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const sequence_1 = require("../../infra/sequence");
const result_1 = require("../../common/result");
const context_1 = require("../../common/context");
const settle_ledger_1 = require("../../common/settle-ledger");
const datetime_1 = require("../../common/datetime");
const PARTY_TYPE_TEXT = ['', '供应商', '门店', '批发客户'];
const CHANGE_TYPE_TEXT = ['', '采购入库', '采购退货', '配送调拨', '结算付款', '扣款调整'];
const STATEMENT_STATUS_TEXT = ['未知', '待结算', '已结算'];
let SettlementService = class SettlementService {
    db;
    seq;
    constructor(db, seq) {
        this.db = db;
        this.seq = seq;
    }
    storeScope(allStores) {
        if (allStores && (0, context_1.currentUser)().isHeadquarters)
            return { clause: '1=1', params: [] };
        const storeId = (0, context_1.currentStoreId)();
        if ((0, context_1.currentUser)().isHeadquarters && !storeId)
            return { clause: '1=1', params: [] };
        return { clause: 'l.store_id=?', params: [storeId] };
    }
    async listLedger(opts) {
        const page = opts.page && opts.page > 0 ? opts.page : 1;
        const size = opts.size && opts.size > 0 ? opts.size : 20;
        const scope = this.storeScope(opts.allStores);
        const where = [scope.clause];
        const params = [...scope.params];
        if (opts.partyType) {
            where.push('l.party_type=?');
            params.push(opts.partyType);
        }
        if (opts.partyId) {
            where.push('l.party_id=?');
            params.push(opts.partyId);
        }
        if (opts.startDate) {
            where.push('l.created_at >= ?');
            params.push(opts.startDate);
        }
        if (opts.endDate) {
            where.push('l.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
            params.push(opts.endDate);
        }
        if (opts.keyword) {
            where.push('(l.related_no LIKE ? OR s.name LIKE ? OR st.name LIKE ?)');
            const k = `%${opts.keyword}%`;
            params.push(k, k, k);
        }
        const w = where.join(' AND ');
        const from = `FROM settle_ledger l
      LEFT JOIN supplier s ON s.id=l.party_id AND l.party_type=1
      LEFT JOIN store st ON st.id=l.party_id AND l.party_type=2
      LEFT JOIN store ls ON ls.id=l.store_id`;
        const total = (await this.db.one(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT l.*, s.name supplier_name, st.name store_name, ls.name owner_store_name ${from}
       WHERE ${w} ORDER BY l.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            records: rows.map((r) => ({
                id: Number(r.id),
                ownerStoreId: Number(r.store_id),
                ownerStoreName: r.owner_store_name ?? `门店${r.store_id}`,
                partyType: Number(r.party_type),
                partyTypeText: PARTY_TYPE_TEXT[Number(r.party_type)] ?? '其他',
                partyId: Number(r.party_id),
                partyName: r.supplier_name ?? r.store_name ?? `#${r.party_id}`,
                changeType: Number(r.change_type),
                changeTypeText: CHANGE_TYPE_TEXT[Number(r.change_type)] ?? '其他',
                amount: Number(r.amount ?? 0),
                balanceAfter: Number(r.balance_after ?? 0),
                relatedNo: r.related_no ?? undefined,
                statementNo: r.statement_no ?? undefined,
                remark: r.remark ?? undefined,
                createdAt: r.created_at,
            })),
            total: Number(total), page, size,
        };
    }
    async listBalances(partyType, allStores) {
        const scope = this.storeScope(allStores);
        const where = [scope.clause];
        const params = [...scope.params];
        if (partyType) {
            where.push('l.party_type=?');
            params.push(partyType);
        }
        const rows = await this.db.query(`SELECT l.party_type, l.party_id,
              SUM(l.amount) balance,
              SUM(CASE WHEN l.amount>0 THEN l.amount ELSE 0 END) debit_total,
              SUM(CASE WHEN l.amount<0 THEN -l.amount ELSE 0 END) credit_total,
              COUNT(*) flow_count, MAX(l.created_at) last_at,
              MAX(s.name) supplier_name, MAX(st.name) store_name
       FROM settle_ledger l
       LEFT JOIN supplier s ON s.id=l.party_id AND l.party_type=1
       LEFT JOIN store st ON st.id=l.party_id AND l.party_type=2
       WHERE ${where.join(' AND ')}
       GROUP BY l.party_type, l.party_id
       ORDER BY l.party_type, l.party_id`, params);
        return rows.map((r) => ({
            partyType: Number(r.party_type),
            partyTypeText: PARTY_TYPE_TEXT[Number(r.party_type)] ?? '其他',
            partyId: Number(r.party_id),
            partyName: r.supplier_name ?? r.store_name ?? `#${r.party_id}`,
            balance: Number(r.balance ?? 0),
            debitTotal: Number(r.debit_total ?? 0),
            creditTotal: Number(r.credit_total ?? 0),
            flowCount: Number(r.flow_count ?? 0),
            lastAt: r.last_at,
        }));
    }
    async listStatements(opts) {
        const page = opts.page && opts.page > 0 ? opts.page : 1;
        const size = opts.size && opts.size > 0 ? opts.size : 20;
        const scope = this.storeScope(opts.allStores);
        const where = [scope.clause.replace(/\bl\./g, 't.')];
        const params = [...scope.params];
        if (opts.partyType) {
            where.push('t.party_type=?');
            params.push(opts.partyType);
        }
        if (opts.status) {
            where.push('t.status=?');
            params.push(opts.status);
        }
        if (opts.keyword) {
            where.push('(t.statement_no LIKE ? OR s.name LIKE ? OR st.name LIKE ?)');
            const k = `%${opts.keyword}%`;
            params.push(k, k, k);
        }
        const w = where.join(' AND ');
        const from = `FROM settle_statement t
      LEFT JOIN supplier s ON s.id=t.party_id AND t.party_type=1
      LEFT JOIN store st ON st.id=t.party_id AND t.party_type=2`;
        const total = (await this.db.one(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT t.*, s.name supplier_name, st.name store_name ${from}
       WHERE ${w} ORDER BY t.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            records: rows.map((r) => this.statementVO(r)),
            total: Number(total), page, size,
        };
    }
    statementVO(r) {
        return {
            id: Number(r.id), statementNo: r.statement_no,
            partyType: Number(r.party_type),
            partyTypeText: PARTY_TYPE_TEXT[Number(r.party_type)] ?? '其他',
            partyId: Number(r.party_id),
            partyName: r.supplier_name ?? r.store_name ?? `#${r.party_id}`,
            periodStart: (0, datetime_1.ymd)(r.period_start), periodEnd: (0, datetime_1.ymd)(r.period_end),
            totalAmount: Number(r.total_amount ?? 0),
            deductAmount: Number(r.deduct_amount ?? 0),
            settleAmount: Number(r.settle_amount ?? 0),
            status: Number(r.status), statusText: STATEMENT_STATUS_TEXT[Number(r.status)] ?? '未知',
            settledAt: r.settled_at ?? undefined,
            createdAt: r.created_at,
        };
    }
    async statementDetail(id) {
        const r = await this.db.one(`SELECT t.*, s.name supplier_name, st.name store_name
       FROM settle_statement t
       LEFT JOIN supplier s ON s.id=t.party_id AND t.party_type=1
       LEFT JOIN store st ON st.id=t.party_id AND t.party_type=2
       WHERE t.id=?`, [id]);
        if (!r)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '结算单不存在');
        const items = await this.db.query('SELECT * FROM settle_statement_item WHERE statement_id=? ORDER BY id', [id]);
        return {
            ...this.statementVO(r),
            items: items.map((i) => ({
                id: Number(i.id), relatedNo: i.related_no,
                bizDate: (0, datetime_1.ymd)(i.biz_date) || undefined,
                amount: Number(i.amount ?? 0), remark: i.remark ?? undefined,
            })),
        };
    }
    async createStatement(body) {
        const ctxStore = (0, context_1.currentStoreId)();
        const isHq = !!(0, context_1.currentUser)().isHeadquarters;
        let storeId = Number(body?.storeId) || 0;
        if (!isHq) {
            if (storeId && ctxStore && storeId !== ctxStore) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '只能结算本门店的往来流水');
            }
            storeId = ctxStore || storeId;
        }
        else {
            storeId = storeId || ctxStore;
        }
        if (!storeId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先选择门店，再生成结算单');
        const partyType = Number(body?.partyType);
        const partyId = Number(body?.partyId);
        if (![1, 2, 3].includes(partyType))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '往来单位类型不正确');
        if (!partyId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择往来单位');
        const start = body?.periodStart || '1970-01-01';
        const end = body?.periodEnd || (0, datetime_1.todayYmd)();
        const pickedIds = this.parseLedgerIds(body?.ledgerIds);
        if (body?.ledgerIds !== undefined && !pickedIds.length) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请至少勾一笔要结算的流水');
        }
        const idSql = pickedIds.length ? ` AND id IN (${pickedIds.map(() => '?').join(',')})` : '';
        const idParams = pickedIds.length ? pickedIds : [];
        const party = await this.partyName(partyType, partyId);
        if (!party)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '往来单位不存在');
        const flows = await this.db.query(`SELECT * FROM settle_ledger
       WHERE store_id=? AND party_type=? AND party_id=?
         AND statement_no IS NULL
         AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)${idSql}
       ORDER BY id`, [storeId, partyType, partyId, start, end, ...idParams]);
        if (!flows.length) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, pickedIds.length
                ? '勾选的流水已经没有可结算的了（可能已被其它结算单占用），请重新试算'
                : '该期间没有待结算的往来流水');
        }
        const totalAmount = flows.reduce((s, f) => s.add(f.amount ?? 0), new decimal_js_1.default(0));
        const deductAmount = new decimal_js_1.default(body?.deductAmount ?? 0);
        if (deductAmount.lt(0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '扣款金额不能为负');
        const deductCap = totalAmount.isNegative() ? new decimal_js_1.default(0) : totalAmount;
        if (deductAmount.gt(deductCap)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `扣款金额（¥${deductAmount.toFixed(2)}）不能大于已勾流水的应付合计（¥${deductCap.toFixed(2)}）`);
        }
        const settleAmount = totalAmount.sub(deductAmount);
        const preview = {
            partyType, partyTypeText: PARTY_TYPE_TEXT[partyType], partyId,
            partyName: party.name, periodStart: start, periodEnd: end, storeId,
            flowCount: flows.length,
            totalAmount: totalAmount.toNumber(),
            deductAmount: deductAmount.toNumber(),
            settleAmount: settleAmount.toNumber(),
            items: flows.map((f) => ({
                id: Number(f.id),
                relatedNo: f.related_no ?? '', bizDate: (0, datetime_1.ymd)(f.created_at),
                amount: Number(f.amount ?? 0),
                remark: `${CHANGE_TYPE_TEXT[Number(f.change_type)] ?? '往来'}${f.remark ? ' · ' + f.remark : ''}`,
            })),
        };
        if (body?.confirm !== true)
            return preview;
        const statementNo = this.seq.orderNo(storeId, 'JS');
        return await this.db.transaction(async (tx) => {
            const locked = await tx.query(`SELECT * FROM settle_ledger
         WHERE store_id=? AND party_type=? AND party_id=?
           AND statement_no IS NULL
           AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)${idSql}
         ORDER BY id FOR UPDATE`, [storeId, partyType, partyId, start, end, ...idParams]);
            if (!locked.length) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这些流水已经没有可结算的（可能已被其它结算单占用），请刷新后重新试算');
            }
            const realTotal = locked.reduce((s, f) => s.add(f.amount ?? 0), new decimal_js_1.default(0));
            const realSettle = realTotal.sub(deductAmount);
            const id = await tx.insert('settle_statement', {
                store_id: storeId, statement_no: statementNo,
                party_type: partyType, party_id: partyId,
                period_start: start, period_end: end,
                total_amount: realTotal.toFixed(2),
                deduct_amount: deductAmount.toFixed(2),
                settle_amount: realSettle.toFixed(2),
                status: 1, created_at: new Date(),
            });
            for (const f of locked) {
                await tx.insert('settle_statement_item', {
                    statement_id: id, related_no: f.related_no ?? '',
                    biz_date: (0, datetime_1.ymd)(f.created_at), amount: f.amount,
                    remark: `${CHANGE_TYPE_TEXT[Number(f.change_type)] ?? '往来'}${f.remark ? ' · ' + f.remark : ''}`,
                });
                const claim = await tx.execute('UPDATE settle_ledger SET statement_no=? WHERE id=? AND statement_no IS NULL', [statementNo, Number(f.id)]);
                if (!claim.affectedRows) {
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '往来流水已被其它结算单占用，请刷新后重试');
                }
            }
            return {
                id, statementNo,
                ...preview,
                flowCount: locked.length,
                totalAmount: realTotal.toNumber(),
                settleAmount: realSettle.toNumber(),
                items: locked.map((f) => ({
                    id: Number(f.id),
                    relatedNo: f.related_no ?? '', bizDate: (0, datetime_1.ymd)(f.created_at),
                    amount: Number(f.amount ?? 0),
                    remark: `${CHANGE_TYPE_TEXT[Number(f.change_type)] ?? '往来'}${f.remark ? ' · ' + f.remark : ''}`,
                })),
                confirm: true,
            };
        });
    }
    parseLedgerIds(raw) {
        if (!Array.isArray(raw))
            return [];
        const out = [];
        for (const x of raw) {
            const n = Number(x);
            if (Number.isInteger(n) && n > 0 && !out.includes(n))
                out.push(n);
            if (out.length >= 2000)
                break;
        }
        return out;
    }
    async settleStatement(id, body) {
        let storeId = (0, context_1.currentStoreId)();
        if (!storeId) {
            const any0 = await this.db.one('SELECT store_id FROM settle_statement WHERE id=?', [id]);
            if (!any0)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '结算单不存在');
            storeId = Number(any0.store_id);
        }
        const st0 = await this.db.one('SELECT * FROM settle_statement WHERE id=? AND store_id=?', [id, storeId]);
        if (!st0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '结算单不存在');
        if (Number(st0.status) === 2)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该结算单已结算，请勿重复操作');
        return await this.db.transaction(async (tx) => {
            const st = await tx.one('SELECT * FROM settle_statement WHERE id=? AND store_id=? FOR UPDATE', [id, storeId]);
            if (!st)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '结算单不存在');
            if (Number(st.status) === 2)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该结算单已结算，请勿重复操作');
            const deduct = new decimal_js_1.default(st.deduct_amount ?? 0);
            const settle = new decimal_js_1.default(st.settle_amount ?? 0);
            const partyType = Number(st.party_type);
            const partyId = Number(st.party_id);
            if (deduct.gt(0)) {
                await this.writeLedger(tx, storeId, partyType, partyId, 5, deduct.neg(), st.statement_no, '结算扣款');
            }
            if (settle.gt(0)) {
                await this.writeLedger(tx, storeId, partyType, partyId, 4, settle.neg(), st.statement_no, '结算付款');
            }
            if (settle.lt(0)) {
                await this.writeLedger(tx, storeId, partyType, partyId, 4, settle.abs(), st.statement_no, '结算收款');
            }
            const upd = await tx.execute('UPDATE settle_statement SET status=2, settled_at=? WHERE id=? AND status=1', [new Date(), id]);
            if (!upd.affectedRows) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该结算单已被其它操作结算，请刷新后重试');
            }
            const balance = await tx.one(`SELECT SUM(amount) bal FROM settle_ledger
         WHERE store_id=? AND party_type=? AND party_id=?`, [storeId, partyType, partyId]);
            return {
                id, statementNo: st.statement_no, status: 2,
                settleAmount: settle.toNumber(), balanceAfter: Number(balance?.bal ?? 0),
                remark: body?.remark ?? undefined,
            };
        });
    }
    async partyName(partyType, partyId) {
        if (partyType === 1) {
            const r = await this.db.one('SELECT name FROM supplier WHERE id=?', [partyId]);
            return r ? { name: r.name } : null;
        }
        if (partyType === 2) {
            const r = await this.db.one('SELECT name FROM store WHERE id=?', [partyId]);
            return r ? { name: r.name } : null;
        }
        const r = await this.db.one('SELECT name FROM wholesale_customer WHERE id=?', [partyId]);
        return r ? { name: r.name } : null;
    }
    async writeLedger(tx, storeId, partyType, partyId, changeType, amount, relatedNo, remark) {
        await (0, settle_ledger_1.addSettleLedger)(tx, {
            storeId, partyType, partyId, changeType, amount, relatedNo, remark, statementNo: relatedNo,
        });
    }
};
exports.SettlementService = SettlementService;
exports.SettlementService = SettlementService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        sequence_1.SequenceService])
], SettlementService);
//# sourceMappingURL=settlement.service.js.map