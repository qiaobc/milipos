/**
 * 统一单据状态机 DocFlow（对标 ERPLite 的 Documents/DocFlow.cs）。
 *
 * 为什么要有它：以前订单、退款、批发、转供应商单各自在自己 service 里写
 * 「if status===1 才能审核」这种判断，同一种状态在四个模块里叫四个名字，
 * 前端按钮顺序也各写一遍，结果就是「页面能点、后端拒绝」或者「后端能改、页面不刷新」。
 * 现在状态与动作只在这里定义一次：界面按钮、后端校验、流转日志全读这份字典。
 *
 * 关键表：doc_flow_log（单据流转轨迹，见 schema-registry），不存业务数据，
 * 只存「谁在什么时候把哪张单从哪个状态推到哪个状态、原因是什么」。
 *
 * 约定：
 *   1. 状态值是英文常量（入库也是这五个），中文只在展示层出现；
 *   2. 任何状态变更必须先过 canTransition / pathTo 校验，不允许直接 UPDATE status；
 *   3. 历史单据状态是数字（1/2/3…）的，由 doc-kinds.ts 里的映射表翻译，不改老表数据。
 */

/** 五种单据状态：草稿 → 已提交 → 已审核 → 已完成，任意未完成态可作废；已完成、已作废是终态 */
export const DOC_STATUS = {
  DRAFT: 'draft',
  SUBMITTED: 'submitted',
  APPROVED: 'approved',
  COMPLETED: 'completed',
  VOIDED: 'voided',
} as const;

export type DocStatus = (typeof DOC_STATUS)[keyof typeof DOC_STATUS];

/** 状态中文名（界面用） */
const STATUS_TITLE: Record<DocStatus, string> = {
  draft: '草稿',
  submitted: '已提交',
  approved: '已审核',
  completed: '已完成',
  voided: '已作废',
};

/** 状态配色（前端标签用，不在前端各写一份） */
const STATUS_COLOR: Record<DocStatus, string> = {
  draft: 'muted',
  submitted: 'info',
  approved: 'accent',
  completed: 'success',
  voided: 'danger',
};

/** 单据动作 */
export type DocAction = 'submit' | 'withdraw' | 'approve' | 'unapprove' | 'complete' | 'void';

/** 全部动作（界面下拉、字典接口用） */
export const DOC_ACTION_LIST: DocAction[] = ['submit', 'withdraw', 'approve', 'unapprove', 'complete', 'void'];

/** 动作中文名 */
const ACTION_TITLE: Record<DocAction, string> = {
  submit: '提交',
  withdraw: '撤回',
  approve: '审核',
  unapprove: '反审核',
  complete: '完成',
  void: '作废',
};

/**
 * 状态迁移表：顺序即界面按钮顺序。
 * 与 ERPLite 的差异：那边 submit/approve 都单独一步；我们零售单据量小、
 * 「审核」往往连带完成（如退款审核通过就执行退款），所以允许 pathTo 走多步。
 */
export const DOC_TRANSITIONS: Record<DocStatus, Array<{ action: DocAction; to: DocStatus }>> = {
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

/**
 * 动作执行后到达的状态（状态机唯一口径）。
 * 用途：补录历史单、业务一步到位推进时，要按路径把每一步的「从哪到哪」都写清，
 * 不能只记首尾——否则轨迹页出现「— → —」，看不出这一步干了什么。
 */
export function nextStatus(from: string | null | undefined, action: DocAction | string): DocStatus | null {
  if (!isDocStatus(from)) return null;
  const hit = DOC_TRANSITIONS[from].find((t) => t.action === action);
  return hit ? hit.to : null;
}

/** 是否为合法状态值 */
export function isDocStatus(v: any): v is DocStatus {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(STATUS_TITLE, v);
}

export function statusTitle(status: string | null | undefined): string {
  return isDocStatus(status) ? STATUS_TITLE[status] : (status || '');
}

export function statusColor(status: string | null | undefined): string {
  return isDocStatus(status) ? STATUS_COLOR[status] : 'muted';
}

export function actionTitle(action: string | null | undefined): string {
  return action && Object.prototype.hasOwnProperty.call(ACTION_TITLE, action)
    ? ACTION_TITLE[action as DocAction]
    : (action || '');
}

/** 当前状态下可执行的动作（界面按钮就照这个渲染） */
export function actionsOf(status: string | null | undefined): Array<{ action: DocAction; to: DocStatus; label: string }> {
  if (!isDocStatus(status)) return [];
  return DOC_TRANSITIONS[status].map((t) => ({ ...t, label: ACTION_TITLE[t.action] }));
}

/** 某个动作在当前状态下是否允许 */
export function canTransition(from: string | null | undefined, action: DocAction): boolean {
  if (!isDocStatus(from)) return false;
  return DOC_TRANSITIONS[from].some((t) => t.action === action);
}

/**
 * 从 from 走到 to 的最短动作序列（BFS）。
 * 返回 null 表示走不到，返回 [] 表示本来就在目标状态。
 * 用途：业务上一步到位（提交→完成）时，仍然按状态机的路径逐步记账，不留断点。
 */
export function pathTo(from: string | null | undefined, to: string | null | undefined): DocAction[] | null {
  if (!isDocStatus(from) || !isDocStatus(to)) return null;
  if (from === to) return [];
  const seen = new Set<string>([from]);
  const queue: Array<{ at: DocStatus; path: DocAction[] }> = [{ at: from, path: [] }];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const t of DOC_TRANSITIONS[cur.at]) {
      if (seen.has(t.to)) continue;
      const path = [...cur.path, t.action];
      if (t.to === to) return path;
      seen.add(t.to);
      queue.push({ at: t.to, path });
    }
  }
  return null;
}

/** 终态判断：已完成 / 已作废不能再动 */
export function isFinal(status: string | null | undefined): boolean {
  return status === DOC_STATUS.COMPLETED || status === DOC_STATUS.VOIDED;
}

/** 流转日志表名（建表 DDL 在 infra/schema-registry） */
export const DOC_FLOW_TABLE = 'doc_flow_log';

/** 一条流转日志 */
export interface DocFlowLogEntry {
  kind: string;              // 单据类型 key，见 doc-kinds.ts
  docNo: string;             // 业务单号
  docId?: number | null;     // 业务主键
  action: DocAction | string;
  from?: string | null;      // 源状态（DocStatus 或老数字态转出来的）
  to?: string | null;        // 目标状态
  reason?: string | null;
  operatorId?: number | null;
  operatorName?: string | null;
  storeId?: number | null;
  source?: string;           // 'api' 统一入口 / 'legacy' 老模块回写
}

/**
 * 写一条流转日志。
 *
 * 传入的是「执行器」而不是 DbService，因为老模块（退款、转供应商单）是在自己的
 * 事务里推进状态的，日志必须跟着同一个事务提交，否则会出现「状态变了日志没记」。
 * 日志失败不抛错——审计留痕不能反过来把业务搞挂。
 */
export async function logDocTransition(
  exec: { execute: (sql: string, params?: any[]) => Promise<any> },
  e: DocFlowLogEntry,
): Promise<void> {
  try {
    await exec.execute(
      `INSERT INTO ${DOC_FLOW_TABLE}
        (kind, doc_no, doc_id, action, from_status, to_status, reason, operator_id, operator_name, store_id, source, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,NOW())`,
      [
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
      ],
    );
  } catch {
    /* 日志失败不阻断业务 */
  }
}
