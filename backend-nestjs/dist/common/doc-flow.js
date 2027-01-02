"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DOC_FLOW_TABLE = exports.DOC_TRANSITIONS = exports.DOC_ACTION_LIST = exports.DOC_STATUS = void 0;
exports.nextStatus = nextStatus;
exports.isDocStatus = isDocStatus;
exports.statusTitle = statusTitle;
exports.statusColor = statusColor;
exports.actionTitle = actionTitle;
exports.actionsOf = actionsOf;
exports.canTransition = canTransition;
exports.pathTo = pathTo;
exports.isFinal = isFinal;
exports.logDocTransition = logDocTransition;
exports.DOC_STATUS = {
    DRAFT: 'draft',
    SUBMITTED: 'submitted',
    APPROVED: 'approved',
    COMPLETED: 'completed',
    VOIDED: 'voided',
};
const STATUS_TITLE = {
    draft: '草稿',
    submitted: '已提交',
    approved: '已审核',
    completed: '已完成',
    voided: '已作废',
};
const STATUS_COLOR = {
    draft: 'muted',
    submitted: 'info',
    approved: 'accent',
    completed: 'success',
    voided: 'danger',
};
exports.DOC_ACTION_LIST = ['submit', 'withdraw', 'approve', 'unapprove', 'complete', 'void'];
const ACTION_TITLE = {
    submit: '提交',
    withdraw: '撤回',
    approve: '审核',
    unapprove: '反审核',
    complete: '完成',
    void: '作废',
};
exports.DOC_TRANSITIONS = {
    draft: [
        { action: 'submit', to: 'submitted' },
        { action: 'void', to: 'voided' },
    ],
    submitted: [
        { action: 'approve', to: 'approved' },
        { action: 'withdraw', to: 'draft' },
        { action: 'void', to: 'voided' },
    ],
    approved: [
        { action: 'complete', to: 'completed' },
        { action: 'unapprove', to: 'submitted' },
        { action: 'void', to: 'voided' },
    ],
    completed: [],
    voided: [],
};
function nextStatus(from, action) {
    if (!isDocStatus(from))
        return null;
    const hit = exports.DOC_TRANSITIONS[from].find((t) => t.action === action);
    return hit ? hit.to : null;
}
function isDocStatus(v) {
    return typeof v === 'string' && Object.prototype.hasOwnProperty.call(STATUS_TITLE, v);
}
function statusTitle(status) {
    return isDocStatus(status) ? STATUS_TITLE[status] : (status || '');
}
function statusColor(status) {
    return isDocStatus(status) ? STATUS_COLOR[status] : 'muted';
}
function actionTitle(action) {
    return action && Object.prototype.hasOwnProperty.call(ACTION_TITLE, action)
        ? ACTION_TITLE[action]
        : (action || '');
}
function actionsOf(status) {
    if (!isDocStatus(status))
        return [];
    return exports.DOC_TRANSITIONS[status].map((t) => ({ ...t, label: ACTION_TITLE[t.action] }));
}
function canTransition(from, action) {
    if (!isDocStatus(from))
        return false;
    return exports.DOC_TRANSITIONS[from].some((t) => t.action === action);
}
function pathTo(from, to) {
    if (!isDocStatus(from) || !isDocStatus(to))
        return null;
    if (from === to)
        return [];
    const seen = new Set([from]);
    const queue = [{ at: from, path: [] }];
    while (queue.length) {
        const cur = queue.shift();
        for (const t of exports.DOC_TRANSITIONS[cur.at]) {
            if (seen.has(t.to))
                continue;
            const path = [...cur.path, t.action];
            if (t.to === to)
                return path;
            seen.add(t.to);
            queue.push({ at: t.to, path });
        }
    }
    return null;
}
function isFinal(status) {
    return status === exports.DOC_STATUS.COMPLETED || status === exports.DOC_STATUS.VOIDED;
}
exports.DOC_FLOW_TABLE = 'doc_flow_log';
async function logDocTransition(exec, e) {
    try {
        await exec.execute(`INSERT INTO ${exports.DOC_FLOW_TABLE}
        (kind, doc_no, doc_id, action, from_status, to_status, reason, operator_id, operator_name, store_id, source, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,NOW())`, [
            String(e.kind || '').slice(0, 40),
            String(e.docNo || '').slice(0, 64),
            e.docId == null ? null : Number(e.docId),
            String(e.action || '').slice(0, 20),
            e.from == null ? null : String(e.from).slice(0, 20),
            e.to == null ? null : String(e.to).slice(0, 20),
            e.reason == null ? null : String(e.reason).slice(0, 200),
            e.operatorId == null ? null : Number(e.operatorId),
            e.operatorName == null ? null : String(e.operatorName).slice(0, 64),
            e.storeId == null ? null : Number(e.storeId),
            String(e.source || 'legacy').slice(0, 20),
        ]);
    }
    catch {
    }
}
//# sourceMappingURL=doc-flow.js.map