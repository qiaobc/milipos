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
exports.DocFlowService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const doc_flow_1 = require("../../common/doc-flow");
const doc_kinds_1 = require("./doc-kinds");
let DocFlowService = class DocFlowService {
    db;
    log = new common_1.Logger('DocFlow');
    constructor(db) {
        this.db = db;
    }
    meta() {
        return {
            statuses: Object.entries({
                draft: '草稿', submitted: '已提交', approved: '已审核', completed: '已完成', voided: '已作废',
            }).map(([value, title]) => ({ value, title, color: (0, doc_flow_1.statusColor)(value) })),
            actions: doc_flow_1.DOC_ACTION_LIST.map((a) => ({ value: a, title: actionsTitleSafe(a) })),
            kinds: (0, doc_kinds_1.kindSummaries)(),
        };
    }
    async current(kind, noOrId) {
        const def = this.needKind(kind);
        const key = String(noOrId || '').trim();
        if (!key)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填写单号');
        let row = await this.db.one(`SELECT ${def.keyCol} AS id, ${def.noCol} AS no, ${def.statusCol} AS st FROM ${def.table} WHERE ${def.noCol}=? LIMIT 1`, [key]);
        if (!row && /^\d+$/.test(key)) {
            row = await this.db.one(`SELECT ${def.keyCol} AS id, ${def.noCol} AS no, ${def.statusCol} AS st FROM ${def.table} WHERE ${def.keyCol}=? LIMIT 1`, [Number(key)]);
        }
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `没有找到这张${def.label}：${key}`);
        const st = (0, doc_kinds_1.statusKey)(row.st);
        const docStatus = def.toDoc[st] || null;
        return {
            kind: def.key,
            label: def.label,
            id: Number(row.id),
            docNo: row.no,
            legacyStatus: st,
            legacyTitle: def.legacyTitle[st] || st,
            status: docStatus,
            statusTitle: docStatus ? (0, doc_flow_1.statusTitle)(docStatus) : '未登记状态',
            statusColor: (0, doc_flow_1.statusColor)(docStatus),
            canOperate: !!def.actions?.length,
            actions: (def.actions || []).map((a) => ({
                action: a.action,
                label: a.label,
                to: a.to,
                danger: !!a.danger,
                allowed: docStatus ? (0, doc_flow_1.pathTo)(docStatus, def.toDoc[a.to] || null) !== null : false,
                hasPerm: a.perm ? (0, context_1.hasPerm)(a.perm) : true,
            })),
        };
    }
    async timeline(kind, no) {
        const def = this.needKind(kind);
        const docNo = String(no || '').trim();
        if (!docNo)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填写单号');
        const rows = await this.db.query(`SELECT id, action, from_status AS fromStatus, to_status AS toStatus, reason,
              operator_name AS operatorName, source, created_at AS createdAt
         FROM ${doc_flow_1.DOC_FLOW_TABLE} WHERE kind=? AND doc_no=? ORDER BY id ASC LIMIT 200`, [def.key, docNo]);
        return rows.map((r) => ({
            id: Number(r.id),
            action: r.action,
            actionTitle: actionsTitleSafe(r.action),
            fromStatus: r.fromStatus,
            fromTitle: r.fromStatus ? (0, doc_flow_1.statusTitle)(r.fromStatus) : '',
            toStatus: r.toStatus,
            toTitle: r.toStatus ? (0, doc_flow_1.statusTitle)(r.toStatus) : '',
            reason: r.reason || '',
            operatorName: r.operatorName || '',
            source: sourceLabel(r.source),
            createdAt: r.createdAt,
        }));
    }
    async recent(limit = 20) {
        const n = Math.min(Math.max(Number(limit) || 20, 1), 100);
        const scope = (0, context_1.storeScopeIds)();
        const params = [];
        let where = 'WHERE 1=1';
        if (scope && scope.length) {
            where += ' AND (store_id IS NULL OR store_id IN (?))';
            params.push(scope);
        }
        const rows = await this.db.query(`SELECT id, kind, doc_no AS docNo, action, from_status AS fromStatus, to_status AS toStatus,
              operator_name AS operatorName, source, created_at AS createdAt
         FROM ${doc_flow_1.DOC_FLOW_TABLE} ${where} ORDER BY id DESC LIMIT ${n}`, params);
        return rows.map((r) => ({
            id: Number(r.id),
            kind: r.kind,
            kindLabel: doc_kinds_1.DOC_KINDS[r.kind]?.label || r.kind,
            docNo: r.docNo,
            action: r.action,
            actionTitle: actionsTitleSafe(r.action),
            fromTitle: r.fromStatus ? (0, doc_flow_1.statusTitle)(r.fromStatus) : '',
            toTitle: r.toStatus ? (0, doc_flow_1.statusTitle)(r.toStatus) : '',
            operatorName: r.operatorName || '',
            source: sourceLabel(r.source),
            createdAt: r.createdAt,
        }));
    }
    async apply(input) {
        const def = this.needKind(input.kind);
        if (!def.actions?.length) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, `${def.label}暂时只做轨迹展示，状态由业务模块自己推进`);
        }
        const act = def.actions.find((a) => a.action === input.action);
        if (!act)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${def.label}不支持「${input.action}」动作`);
        if (act.perm && !(0, context_1.hasPerm)(act.perm)) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, `无操作权限：${act.label}`);
        }
        const id = Number(input.id);
        if (!id)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '缺少单据ID');
        const u = (0, context_1.currentUser)();
        const storeId = (0, context_1.currentStoreId)();
        return this.db.transaction(async (tx) => {
            const row = await tx.one(`SELECT ${def.keyCol} AS id, ${def.noCol} AS no, ${def.statusCol} AS st FROM ${def.table} WHERE ${def.keyCol}=? FOR UPDATE`, [id]);
            if (!row)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${def.label}不存在`);
            const fromLegacy = (0, doc_kinds_1.statusKey)(row.st);
            const from = def.toDoc[fromLegacy] || null;
            if (!(0, doc_flow_1.isDocStatus)(from)) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `当前状态「${def.legacyTitle[fromLegacy] || fromLegacy}」未登记，不能走统一入口`);
            }
            const to = def.toDoc[act.to] || null;
            const path = (0, doc_flow_1.pathTo)(from, to);
            if (!path) {
                throw new result_1.BizException(result_1.Code.FORBIDDEN, `状态不允许：${(0, doc_flow_1.statusTitle)(from)} 不能「${act.label}」`);
            }
            let cursor = from;
            for (let i = 0; i < path.length; i += 1) {
                const isLast = i === path.length - 1;
                const stepTo = (0, doc_flow_1.nextStatus)(cursor, path[i]);
                await (0, doc_flow_1.logDocTransition)(tx, {
                    kind: def.key,
                    docNo: row.no,
                    docId: id,
                    action: path[i],
                    from: cursor,
                    to: stepTo,
                    reason: input.reason || null,
                    operatorId: u.userId ?? null,
                    operatorName: u.realName || u.username || '',
                    storeId,
                    source: 'api',
                });
                if (isLast) {
                    await tx.execute(`UPDATE ${def.table} SET ${def.statusCol}=? WHERE ${def.keyCol}=?`, [Number(act.to), id]);
                }
                if (stepTo)
                    cursor = stepTo;
            }
            return this.current(def.key, String(id));
        });
    }
    async backfill(opts = {}) {
        const limit = Math.min(Math.max(Number(opts.limit) || 300, 1), 2000);
        const only = String(opts.kind || '').trim();
        const kinds = Object.values(doc_kinds_1.DOC_KINDS)
            .filter((k) => (only ? k.key === only : true))
            .filter((k) => (only || opts.includeOrders ? true : k.key !== 'sales_order'))
            .sort((a, b) => (a.sort || 99) - (b.sort || 99));
        const result = [];
        for (const def of kinds) {
            const docs = await this.db.query(`SELECT d.${def.keyCol} AS id, d.${def.noCol} AS no, d.${def.statusCol} AS st, d.${def.timeCol} AS t
           FROM ${def.table} d
          WHERE NOT EXISTS (SELECT 1 FROM ${doc_flow_1.DOC_FLOW_TABLE} l WHERE l.kind=? AND l.doc_no=d.${def.noCol})
          ORDER BY d.${def.keyCol} DESC LIMIT ${limit}`, [def.key]);
            let written = 0;
            for (const d of docs) {
                const st = (0, doc_kinds_1.statusKey)(d.st);
                const to = def.toDoc[st] || null;
                if (!(0, doc_flow_1.isDocStatus)(to))
                    continue;
                const path = (0, doc_flow_1.pathTo)('draft', to);
                if (!path || !path.length)
                    continue;
                const at = d.t ? new Date(d.t) : new Date();
                let cursor = 'draft';
                for (let i = 0; i < path.length; i += 1) {
                    const when = new Date(at.getTime() + i * 60_000);
                    const stepTo = (0, doc_flow_1.nextStatus)(cursor, path[i]);
                    await this.db.execute(`INSERT INTO ${doc_flow_1.DOC_FLOW_TABLE}
              (kind, doc_no, doc_id, action, from_status, to_status, reason, operator_id, operator_name, store_id, source, created_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [
                        def.key, String(d.no || '').slice(0, 64), Number(d.id), path[i],
                        cursor,
                        stepTo,
                        '历史单补录（升级前无轨迹）', null, '系统补录', null, 'backfill', when,
                    ]);
                    if (stepTo)
                        cursor = stepTo;
                    written += 1;
                }
            }
            result.push({ kind: def.key, label: def.label, docs: docs.length, logs: written });
        }
        const totalLogs = result.reduce((s, r) => s + r.logs, 0);
        if (totalLogs)
            this.log.log(`历史单轨迹补录完成：${result.filter((r) => r.logs).map((r) => `${r.label}${r.docs}单/${r.logs}条`).join('、')}`);
        return { result, totalLogs };
    }
    needKind(kind) {
        const def = (0, doc_kinds_1.getKind)(kind);
        if (!def)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `未登记的单据类型：${kind}`);
        return def;
    }
};
exports.DocFlowService = DocFlowService;
exports.DocFlowService = DocFlowService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], DocFlowService);
function actionsTitleSafe(action) {
    return (0, doc_flow_1.actionTitle)(String(action || ''));
}
function sourceLabel(source) {
    const s = String(source || '');
    if (s === 'api')
        return '统一入口';
    if (s === 'backfill')
        return '历史补录';
    return '业务模块';
}
//# sourceMappingURL=doc-flow.service.js.map