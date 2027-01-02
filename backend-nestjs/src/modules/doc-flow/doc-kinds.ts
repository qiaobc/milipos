/**
 * 单据类型登记表：把「业务表里的老数字状态」翻译成 DocFlow 的五种状态。
 *
 * 为什么要这张表：不迁数据、不改老表，只在读的时候翻译一次。
 * 这样老单据的 1/2/3 原样留着，收银台、报表、导出全不受影响；
 * 而界面按钮、流转校验、轨迹展示统一走 DocFlow 的口径。
 *
 * governed = true 的类型（目前是商品转供应商单）由统一入口写状态；
 * governed = false 的类型（销售单、退款单、充值单）只做「翻译 + 轨迹展示」，
 * 状态仍由各自模块推进，避免一次改动掀翻收银主链路。
 */

import { DocAction, DocStatus } from '../../common/doc-flow';

export interface DocKindDef {
  key: string;
  /** 菜单/页面显示名 */
  label: string;
  /** 业务表名（只允许这里登记的固定表名，禁止外部拼接） */
  table: string;
  /** 主键列名 */
  keyCol: string;
  /** 单号列名（轨迹按单号查） */
  noCol: string;
  /** 状态列名 */
  statusCol: string;
  /** 建单时间列名（历史单补录轨迹时用它当第一步的时间，轨迹才与业务时间对得上） */
  timeCol: string;
  /** 老状态值 → DocFlow 状态 */
  toDoc: Record<string, DocStatus>;
  /** 老状态值 → 中文名（老口径的原文，界面上跟 DocStatus 一起显示） */
  legacyTitle: Record<string, string>;
  /** 统一入口允许的动作；不填表示只读 */
  actions?: Array<{
    action: DocAction;
    /** 动作显示名 */
    label: string;
    /** 目标老状态值 */
    to: string;
    /** 需要的按钮权限码，不填表示登录即可 */
    perm?: string;
    /** 危险动作（前端加二次确认） */
    danger?: boolean;
  }>;
  /** 默认排序：列表里越靠前越常用 */
  sort?: number;
}

/** 老状态值统一转字符串 key（数据库 tinyint 可能是 1 或 '1'） */
export function statusKey(v: any): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

/** 商品转供应商单：待审核 → 已生效 / 已作废 */
const PRODUCT_TRANSFER: DocKindDef = {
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

/** 退款单：申请中 → 已通过 → 退款中 → 已退款；拒绝/失败按作废/退回处理 */
const SALES_REFUND: DocKindDef = {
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

/** 销售单：挂单=草稿、已支付=完成、退款/取消=作废 */
const SALES_ORDER: DocKindDef = {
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

/** 会员充值单：正常=完成、撤销=作废 */
const MEMBER_RECHARGE: DocKindDef = {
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

/** 全部登记的单据类型 */
export const DOC_KINDS: Record<string, DocKindDef> = {
  [PRODUCT_TRANSFER.key]: PRODUCT_TRANSFER,
  [SALES_REFUND.key]: SALES_REFUND,
  [SALES_ORDER.key]: SALES_ORDER,
  [MEMBER_RECHARGE.key]: MEMBER_RECHARGE,
};

/** 用于前端下拉/列表的概要（不带 SQL 细节） */
export function kindSummaries() {
  return Object.values(DOC_KINDS)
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

/** 取单据类型；未登记的返回 null（调用方自行报错，绝不猜表名） */
export function getKind(key: string): DocKindDef | null {
  return DOC_KINDS[String(key || '').trim()] || null;
}
