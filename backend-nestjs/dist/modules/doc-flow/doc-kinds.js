"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DOC_KINDS = void 0;
exports.statusKey = statusKey;
exports.kindSummaries = kindSummaries;
exports.getKind = getKind;
function statusKey(v) {
    if (v === null || v === undefined)
        return '';
    return String(v).trim();
}
const PRODUCT_TRANSFER = {
    key: 'product_supplier_transfer',
    label: '商品转供应商单',
    table: 'product_supplier_transfer',
    keyCol: 'id',
    noCol: 'transfer_no',
    statusCol: 'status',
    timeCol: 'created_at',
    toDoc: { '1': 'submitted', '2': 'completed', '3': 'voided' },
    legacyTitle: { '1': '待审核', '2': '已生效', '3': '已作废' },
    actions: [
        { action: 'approve', label: '审核生效', to: '2', perm: 'product:transfer:audit' },
        { action: 'void', label: '作废', to: '3', perm: 'product:transfer:audit', danger: true },
    ],
    sort: 10,
};
const SALES_REFUND = {
    key: 'sales_refund',
    label: '退款单',
    table: 'sales_refund',
    keyCol: 'id',
    noCol: 'refund_no',
    statusCol: 'status',
    timeCol: 'created_at',
    toDoc: {
        '1': 'submitted',
        '2': 'approved',
        '3': 'voided',
        '4': 'approved',
        '5': 'completed',
        '6': 'submitted',
    },
    legacyTitle: {
        '1': '申请中', '2': '已通过', '3': '已拒绝', '4': '退款中', '5': '已退款', '6': '退款失败',
    },
    sort: 20,
};
const SALES_ORDER = {
    key: 'sales_order',
    label: '销售单',
    table: 'sales_order',
    keyCol: 'id',
    noCol: 'order_no',
    statusCol: 'status',
    timeCol: 'created_at',
    toDoc: { '1': 'draft', '2': 'completed', '3': 'voided', '4': 'voided', '5': 'draft' },
    legacyTitle: { '1': '待支付', '2': '已支付', '3': '已退款', '4': '已取消', '5': '挂单' },
    sort: 30,
};
const MEMBER_RECHARGE = {
    key: 'member_recharge',
    label: '会员充值单',
    table: 'member_recharge',
    keyCol: 'id',
    noCol: 'recharge_no',
    statusCol: 'status',
    timeCol: 'created_at',
    toDoc: { '1': 'completed', '2': 'voided' },
    legacyTitle: { '1': '正常', '2': '已撤销' },
    sort: 40,
};
exports.DOC_KINDS = {
    [PRODUCT_TRANSFER.key]: PRODUCT_TRANSFER,
    [SALES_REFUND.key]: SALES_REFUND,
    [SALES_ORDER.key]: SALES_ORDER,
    [MEMBER_RECHARGE.key]: MEMBER_RECHARGE,
};
function kindSummaries() {
    return Object.values(exports.DOC_KINDS)
        .sort((a, b) => (a.sort || 99) - (b.sort || 99))
        .map((k) => ({
        key: k.key,
        label: k.label,
        governed: !!k.actions?.length,
        actions: (k.actions || []).map((a) => ({ action: a.action, label: a.label, perm: a.perm || null, danger: !!a.danger })),
        statuses: Object.entries(k.legacyTitle).map(([v, title]) => ({
            value: v, title, docStatus: k.toDoc[v] || null,
        })),
    }));
}
function getKind(key) {
    return exports.DOC_KINDS[String(key || '').trim()] || null;
}
//# sourceMappingURL=doc-kinds.js.map