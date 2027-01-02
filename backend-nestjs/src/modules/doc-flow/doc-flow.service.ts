import { Injectable, Logger } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { currentStoreId, currentUser, hasPerm, storeScopeIds } from '../../common/context';
import { BizException, Code } from '../../common/result';
import {
  DOC_ACTION_LIST,
  DOC_FLOW_TABLE,
  actionTitle,
  isDocStatus,
  logDocTransition,
  nextStatus,
  pathTo,
  statusColor,
  statusTitle,
} from '../../common/doc-flow';
import { DOC_KINDS, DocKindDef, getKind, kindSummaries, statusKey } from './doc-kinds';

/**
 * 单据流转中心：统一状态机 + 轨迹查询 + 受管单据的统一流转入口。
 *
 * 关键表：doc_flow_log（轨迹）。业务表只在 governed 类型下由本服务写状态列，
 * 表名/列名一律取自 doc-kinds.ts 的登记表，不接受外部传入的表名，避免 SQL 注入。
 *
 * 三条纪律：
 *   1. 任何状态推进先过 DocFlow 校验（canTransition / pathTo），不看业务代码里的 if；
 *   2. 状态与日志必须同事务提交，状态变了日志没记等于没审计；
 *   3. 老模块自己推进状态时，也调 logDocTransition 补一条，保证轨迹完整。
 */
@Injectable()
export class DocFlowService {
  private readonly log = new Logger('DocFlow');

  constructor(private readonly db: DbService) {}

  /** 字典：单据类型 + 状态 + 动作（前端按钮与下拉直接读它） */
  meta() {
    return {
      statuses: Object.entries({
        draft: '草稿', submitted: '已提交', approved: '已审核', completed: '已完成', voided: '已作废',
      }).map(([value, title]) => ({ value, title, color: statusColor(value) })),
      actions: DOC_ACTION_LIST.map((a) => ({ value: a, title: actionsTitleSafe(a) })),
      kinds: kindSummaries(),
    };
  }

  /** 某张单的实时状态（按登记表翻译成 DocFlow 口径） */
  async current(kind: string, noOrId: string) {
    const def = this.needKind(kind);
    const key = String(noOrId || '').trim();
    if (!key) throw new BizException(Code.PARAM_ERROR, '请填写单号');
    // 单号或主键都认：纯数字先按单号查，查不到再按主键查
    let row = await this.db.one<any>(
      `SELECT ${def.keyCol} AS id, ${def.noCol} AS no, ${def.statusCol} AS st FROM ${def.table} WHERE ${def.noCol}=? LIMIT 1`,
      [key],
    );
    if (!row && /^\d+$/.test(key)) {
      row = await this.db.one<any>(
        `SELECT ${def.keyCol} AS id, ${def.noCol} AS no, ${def.statusCol} AS st FROM ${def.table} WHERE ${def.keyCol}=? LIMIT 1`,
        [Number(key)],
      );
    }
    if (!row) throw new BizException(Code.PARAM_ERROR, `没有找到这张${def.label}：${key}`);
    const st = statusKey(row.st);
    const docStatus = def.toDoc[st] || null;
    return {
      kind: def.key,
      label: def.label,
      id: Number(row.id),
      docNo: row.no,
      legacyStatus: st,
      legacyTitle: def.legacyTitle[st] || st,
      status: docStatus,
      statusTitle: docStatus ? statusTitle(docStatus) : '未登记状态',
      statusColor: statusColor(docStatus),
      canOperate: !!def.actions?.length,
      actions: (def.actions || []).map((a) => ({
        action: a.action,
        label: a.label,
        to: a.to,
        danger: !!a.danger,
        allowed: docStatus ? pathTo(docStatus, def.toDoc[a.to] || null) !== null : false,
        hasPerm: a.perm ? hasPerm(a.perm) : true,
      })),
    };
  }

  /** 轨迹：某张单的全部流转记录，按时间正序 */
  async timeline(kind: string, no: string) {
    const def = this.needKind(kind);
    const docNo = String(no || '').trim();
    if (!docNo) throw new BizException(Code.PARAM_ERROR, '请填写单号');
    const rows = await this.db.query<any[]>(
      `SELECT id, action, from_status AS fromStatus, to_status AS toStatus, reason,
              operator_name AS operatorName, source, created_at AS createdAt
         FROM ${DOC_FLOW_TABLE} WHERE kind=? AND doc_no=? ORDER BY id ASC LIMIT 200`,
      [def.key, docNo],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      action: r.action,
      actionTitle: actionsTitleSafe(r.action),
      fromStatus: r.fromStatus,
      fromTitle: r.fromStatus ? statusTitle(r.fromStatus) : '',
      toStatus: r.toStatus,
      toTitle: r.toStatus ? statusTitle(r.toStatus) : '',
      reason: r.reason || '',
      operatorName: r.operatorName || '',
      source: sourceLabel(r.source),
      createdAt: r.createdAt,
    }));
  }

  /** 最近流转（页面上"最新动态"，方便确认轨迹有没有在长） */
  async recent(limit = 20) {
    const n = Math.min(Math.max(Number(limit) || 20, 1), 100);
    const scope = storeScopeIds();
    const params: any[] = [];
    let where = 'WHERE 1=1';
    if (scope && scope.length) {
      where += ' AND (store_id IS NULL OR store_id IN (?))';
      params.push(scope);
    }
    const rows = await this.db.query<any[]>(
      `SELECT id, kind, doc_no AS docNo, action, from_status AS fromStatus, to_status AS toStatus,
              operator_name AS operatorName, source, created_at AS createdAt
         FROM ${DOC_FLOW_TABLE} ${where} ORDER BY id DESC LIMIT ${n}`,
      params,
    );
    return rows.map((r) => ({
      id: Number(r.id),
      kind: r.kind,
      kindLabel: DOC_KINDS[r.kind]?.label || r.kind,
      docNo: r.docNo,
      action: r.action,
      actionTitle: actionsTitleSafe(r.action),
      fromTitle: r.fromStatus ? statusTitle(r.fromStatus) : '',
      toTitle: r.toStatus ? statusTitle(r.toStatus) : '',
      operatorName: r.operatorName || '',
      source: sourceLabel(r.source),
      createdAt: r.createdAt,
    }));
  }

  /**
   * 统一流转入口：只对 governed 类型开放。
   *
   * 步骤：锁行 → 翻译当前状态 → 校验动作是否在登记的动作里 → 校验状态机能不能走到 →
   *      （能一步到位就一步，需要多步就逐步更新并逐步记日志，最后一条写到目标态）→ 提交。
   */
  async apply(input: { kind: string; id: number; action: string; reason?: string }) {
    const def = this.needKind(input.kind);
    if (!def.actions?.length) {
      throw new BizException(Code.FORBIDDEN, `${def.label}暂时只做轨迹展示，状态由业务模块自己推进`);
    }
    const act = def.actions.find((a) => a.action === input.action);
    if (!act) throw new BizException(Code.PARAM_ERROR, `${def.label}不支持「${input.action}」动作`);
    // 权限按动作校验：审核生效与作废是两把不同的钥匙，不共用菜单权限
    if (act.perm && !hasPerm(act.perm)) {
      throw new BizException(Code.FORBIDDEN, `无操作权限：${act.label}`);
    }
    const id = Number(input.id);
    if (!id) throw new BizException(Code.PARAM_ERROR, '缺少单据ID');

    const u = currentUser();
    const storeId = currentStoreId();

    return this.db.transaction(async (tx) => {
      const row = await tx.one<any>(
        `SELECT ${def.keyCol} AS id, ${def.noCol} AS no, ${def.statusCol} AS st FROM ${def.table} WHERE ${def.keyCol}=? FOR UPDATE`,
        [id],
      );
      if (!row) throw new BizException(Code.PARAM_ERROR, `${def.label}不存在`);
      const fromLegacy = statusKey(row.st);
      const from = def.toDoc[fromLegacy] || null;
      if (!isDocStatus(from)) {
        throw new BizException(Code.PARAM_ERROR, `当前状态「${def.legacyTitle[fromLegacy] || fromLegacy}」未登记，不能走统一入口`);
      }
      const to = def.toDoc[act.to] || null;
      const path = pathTo(from, to);
      if (!path) {
        throw new BizException(
          Code.FORBIDDEN,
          `状态不允许：${statusTitle(from)} 不能「${act.label}」`,
        );
      }
      // 逐步推进：中间态只记日志不落库，最后一步落目标状态，保持轨迹连续
      // 每一步的「从哪到哪」都按状态机现算（cursor），否则轨迹里会出现 — → — 看不出动作含义
      let cursor: string | null = from;
      for (let i = 0; i < path.length; i += 1) {
        const isLast = i === path.length - 1;
        const stepTo = nextStatus(cursor, path[i]);
        await logDocTransition(tx, {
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
          await tx.execute(
            `UPDATE ${def.table} SET ${def.statusCol}=? WHERE ${def.keyCol}=?`,
            [Number(act.to), id],
          );
        }
        if (stepTo) cursor = stepTo;
      }
      return this.current(def.key, String(id));
    });
  }

  /**
   * 历史单轨迹补录。
   *
   * 为什么要有：轨迹表是这次新加的，升级前已存在的单据一条轨迹都没有，
   * 「单据流转」页打开就是空白，看着像没做完。这里按单据当前状态反推一条最短路径
   * （草稿 → … → 当前态）补进轨迹，标注 source='backfill'、原因写「历史单补录」，
   * 一眼能看出不是当时记的。
   *
   * 幂等：只处理「轨迹表里一条都没有」的单据，重复点不会翻倍。
   * 注意：补录只写轨迹，不动业务表、不动状态，所以不会影响任何业务数据。
   */
  async backfill(opts: { kind?: string; limit?: number; includeOrders?: boolean } = {}) {
    const limit = Math.min(Math.max(Number(opts.limit) || 300, 1), 2000);
    const only = String(opts.kind || '').trim();
    // 销售单默认不补：量太大（每笔 POS 单一条），页面会被销售流水冲掉；
    // 需要的时候显式带 includeOrders=true
    const kinds = Object.values(DOC_KINDS)
      .filter((k) => (only ? k.key === only : true))
      .filter((k) => (only || opts.includeOrders ? true : k.key !== 'sales_order'))
      .sort((a, b) => (a.sort || 99) - (b.sort || 99));

    const result: Array<{ kind: string; label: string; docs: number; logs: number }> = [];
    for (const def of kinds) {
      const docs = await this.db.query<any[]>(
        `SELECT d.${def.keyCol} AS id, d.${def.noCol} AS no, d.${def.statusCol} AS st, d.${def.timeCol} AS t
           FROM ${def.table} d
          WHERE NOT EXISTS (SELECT 1 FROM ${DOC_FLOW_TABLE} l WHERE l.kind=? AND l.doc_no=d.${def.noCol})
          ORDER BY d.${def.keyCol} DESC LIMIT ${limit}`,
        [def.key],
      );
      let written = 0;
      for (const d of docs) {
        const st = statusKey(d.st);
        const to = def.toDoc[st] || null;
        if (!isDocStatus(to)) continue;
        // 所有单据都从草稿起步：按状态机算出一条到当前态的最短路径
        const path = pathTo('draft', to);
        if (!path || !path.length) continue;
        const at = d.t ? new Date(d.t) : new Date();
        // 从草稿起步，按状态机逐步推：每一步都写清 from→to，轨迹才读得懂
        let cursor: string | null = 'draft';
        for (let i = 0; i < path.length; i += 1) {
          // 时间按步错开 1 分钟，轨迹看起来才像一步步推过来的（且都早于单据当前时间）
          const when = new Date(at.getTime() + i * 60_000);
          const stepTo = nextStatus(cursor, path[i]);
          await this.db.execute(
            `INSERT INTO ${DOC_FLOW_TABLE}
              (kind, doc_no, doc_id, action, from_status, to_status, reason, operator_id, operator_name, store_id, source, created_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
            [
              def.key, String(d.no || '').slice(0, 64), Number(d.id), path[i],
              cursor,
              stepTo,
              '历史单补录（升级前无轨迹）', null, '系统补录', null, 'backfill', when,
            ],
          );
          if (stepTo) cursor = stepTo;
          written += 1;
        }
      }
      result.push({ kind: def.key, label: def.label, docs: docs.length, logs: written });
    }
    const totalLogs = result.reduce((s, r) => s + r.logs, 0);
    if (totalLogs) this.log.log(`历史单轨迹补录完成：${result.filter((r) => r.logs).map((r) => `${r.label}${r.docs}单/${r.logs}条`).join('、')}`);
    return { result, totalLogs };
  }

  /** 按类型取登记信息，未登记直接报错（不猜表名） */
  private needKind(kind: string): DocKindDef {
    const def = getKind(kind);
    if (!def) throw new BizException(Code.PARAM_ERROR, `未登记的单据类型：${kind}`);
    return def;
  }
}

/** 动作中文名（沿用 DocFlow 字典，避免两处维护） */
function actionsTitleSafe(action: any): string {
  return actionTitle(String(action || ''));
}

/** 轨迹来源的中文口径：谁写的这条轨迹，得让人一眼分清 */
function sourceLabel(source: any): string {
  const s = String(source || '');
  if (s === 'api') return '统一入口';
  if (s === 'backfill') return '历史补录';
  return '业务模块';
}
