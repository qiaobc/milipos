import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService, DbLike } from '../../infra/db';
import { SequenceService } from '../../infra/sequence';
import { BizException, Code } from '../../common/result';
import { currentStoreId, currentUser } from '../../common/context';
import { addSettleLedger } from '../../common/settle-ledger';
import { todayYmd, ymd } from '../../common/datetime';

const PARTY_TYPE_TEXT = ['', '供应商', '门店', '批发客户'];
const CHANGE_TYPE_TEXT = ['', '采购入库', '采购退货', '配送调拨', '结算付款', '扣款调整'];
const STATEMENT_STATUS_TEXT = ['未知', '待结算', '已结算'];

// 日期口径统一走 common/datetime（1.37.0）：本文件原来的 localDate / todayLocal 已删除。

/**
 * 结算与对账：往来账（settle_ledger）→ 结算单（settle_statement）→ 核销。
 *
 * 口径说明：
 * 1. 往来账是全量流水，amount 正数=应付/欠款增加，负数=减少（退货、扣款、付款）。
 *    某往来单位当前余额 = 其所有流水 amount 之和，与 balance_after 的最后一条一致。
 * 2. 结算单只汇总「期间内尚未被任何结算单覆盖」的流水（statement_no 为空），
 *    生成后把参与核对的流水打上 statement_no，避免重复结算。
 * 3. 确认结算时补两条流水：扣款（change_type=5，负数）与付款（change_type=4，负数），
 *    使余额回到 0，账实闭环。
 */
@Injectable()
export class SettlementService {
  constructor(
    private db: DbService,
    private seq: SequenceService,
  ) {}

  /**
   * 门店数据范围：
   * 总部用户勾选「全部门店」时不按门店过滤（总部统一对账），
   * 其余情况按当前门店隔离，避免跨店看到别人的往来账。
   */
  private storeScope(allStores?: boolean): { clause: string; params: any[] } {
    if (allStores && currentUser().isHeadquarters) return { clause: '1=1', params: [] };
    // 总部账号未选门店时 currentStoreId() 是 0，绑 0 会让往来账/余额永远空一屏。
    // 总部本来就是跨店对账，这里直接放开全部门店。
    const storeId = currentStoreId();
    if (currentUser().isHeadquarters && !storeId) return { clause: '1=1', params: [] };
    return { clause: 'l.store_id=?', params: [storeId] };
  }

  // ============================================================
  // 往来账查询
  // ============================================================

  /** 往来账明细（可按往来单位过滤） */
  async listLedger(opts: {
    partyType?: number; partyId?: number; keyword?: string;
    startDate?: string; endDate?: string; page?: number; size?: number; allStores?: boolean;
  }) {
    const page = opts.page && opts.page > 0 ? opts.page : 1;
    const size = opts.size && opts.size > 0 ? opts.size : 20;
    const scope = this.storeScope(opts.allStores);
    const where = [scope.clause];
    const params: any[] = [...scope.params];
    if (opts.partyType) { where.push('l.party_type=?'); params.push(opts.partyType); }
    if (opts.partyId) { where.push('l.party_id=?'); params.push(opts.partyId); }
    if (opts.startDate) { where.push('l.created_at >= ?'); params.push(opts.startDate); }
    if (opts.endDate) { where.push('l.created_at < DATE_ADD(?, INTERVAL 1 DAY)'); params.push(opts.endDate); }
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
    const total = (await this.db.one<any>(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT l.*, s.name supplier_name, st.name store_name, ls.name owner_store_name ${from}
       WHERE ${w} ORDER BY l.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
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

  /** 往来单位余额汇总（对账总览） */
  async listBalances(partyType?: number, allStores?: boolean) {
    const scope = this.storeScope(allStores);
    const where = [scope.clause];
    const params: any[] = [...scope.params];
    if (partyType) { where.push('l.party_type=?'); params.push(partyType); }
    const rows = await this.db.query<any[]>(
      `SELECT l.party_type, l.party_id,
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
       ORDER BY l.party_type, l.party_id`,
      params,
    );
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

  // ============================================================
  // 结算单
  // ============================================================

  async listStatements(opts: {
    partyType?: number; status?: number; keyword?: string; page?: number; size?: number; allStores?: boolean;
  }) {
    const page = opts.page && opts.page > 0 ? opts.page : 1;
    const size = opts.size && opts.size > 0 ? opts.size : 20;
    const scope = this.storeScope(opts.allStores);
    const where = [scope.clause.replace(/\bl\./g, 't.')];
    const params: any[] = [...scope.params];
    if (opts.partyType) { where.push('t.party_type=?'); params.push(opts.partyType); }
    if (opts.status) { where.push('t.status=?'); params.push(opts.status); }
    if (opts.keyword) {
      where.push('(t.statement_no LIKE ? OR s.name LIKE ? OR st.name LIKE ?)');
      const k = `%${opts.keyword}%`;
      params.push(k, k, k);
    }
    const w = where.join(' AND ');
    const from = `FROM settle_statement t
      LEFT JOIN supplier s ON s.id=t.party_id AND t.party_type=1
      LEFT JOIN store st ON st.id=t.party_id AND t.party_type=2`;
    const total = (await this.db.one<any>(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT t.*, s.name supplier_name, st.name store_name ${from}
       WHERE ${w} ORDER BY t.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return {
      records: rows.map((r) => this.statementVO(r)),
      total: Number(total), page, size,
    };
  }

  private statementVO(r: any) {
    return {
      id: Number(r.id), statementNo: r.statement_no,
      partyType: Number(r.party_type),
      partyTypeText: PARTY_TYPE_TEXT[Number(r.party_type)] ?? '其他',
      partyId: Number(r.party_id),
      partyName: r.supplier_name ?? r.store_name ?? `#${r.party_id}`,
      periodStart: ymd(r.period_start), periodEnd: ymd(r.period_end),
      totalAmount: Number(r.total_amount ?? 0),
      deductAmount: Number(r.deduct_amount ?? 0),
      settleAmount: Number(r.settle_amount ?? 0),
      status: Number(r.status), statusText: STATEMENT_STATUS_TEXT[Number(r.status)] ?? '未知',
      settledAt: r.settled_at ?? undefined,
      createdAt: r.created_at,
    };
  }

  async statementDetail(id: number) {
    const r = await this.db.one<any>(
      `SELECT t.*, s.name supplier_name, st.name store_name
       FROM settle_statement t
       LEFT JOIN supplier s ON s.id=t.party_id AND t.party_type=1
       LEFT JOIN store st ON st.id=t.party_id AND t.party_type=2
       WHERE t.id=?`, [id],
    );
    if (!r) throw new BizException(Code.PARAM_ERROR, '结算单不存在');
    const items = await this.db.query<any[]>(
      'SELECT * FROM settle_statement_item WHERE statement_id=? ORDER BY id', [id],
    );
    return {
      ...this.statementVO(r),
      items: items.map((i) => ({
        id: Number(i.id), relatedNo: i.related_no,
        bizDate: ymd(i.biz_date) || undefined,
        amount: Number(i.amount ?? 0), remark: i.remark ?? undefined,
      })),
    };
  }

  /**
   * 生成结算单：汇总往来单位在指定期间内、尚未被结算覆盖的流水。
   * 返回预览结果；confirm=true 时才真正落库（避免误操作）。
   */
  async createStatement(body: any) {
    // 门店以页面里选的门店为准：总部账号可以给任意门店生成结算单，
    // 店里自己的账号只能用本门店，清空时不传就用当前上下文门店。
    const ctxStore = currentStoreId();
    const isHq = !!currentUser().isHeadquarters;
    let storeId = Number(body?.storeId) || 0;
    if (!isHq) {
      if (storeId && ctxStore && storeId !== ctxStore) {
        throw new BizException(Code.PARAM_ERROR, '只能结算本门店的往来流水');
      }
      storeId = ctxStore || storeId;
    } else {
      storeId = storeId || ctxStore;
    }
    if (!storeId) throw new BizException(Code.PARAM_ERROR, '请先选择门店，再生成结算单');
    const partyType = Number(body?.partyType);
    const partyId = Number(body?.partyId);
    if (![1, 2, 3].includes(partyType)) throw new BizException(Code.PARAM_ERROR, '往来单位类型不正确');
    if (!partyId) throw new BizException(Code.PARAM_ERROR, '请选择往来单位');

    const start = body?.periodStart || '1970-01-01';
    const end = body?.periodEnd || todayYmd();

    // 勾单结算：只结用户勾上的流水 id，没勾的下次还能继续结（statement_no 仍为空）
    const pickedIds = this.parseLedgerIds(body?.ledgerIds);
    if (body?.ledgerIds !== undefined && !pickedIds.length) {
      throw new BizException(Code.PARAM_ERROR, '请至少勾一笔要结算的流水');
    }
    const idSql = pickedIds.length ? ` AND id IN (${pickedIds.map(() => '?').join(',')})` : '';
    const idParams = pickedIds.length ? pickedIds : [];

    const party = await this.partyName(partyType, partyId);
    if (!party) throw new BizException(Code.PARAM_ERROR, '往来单位不存在');

    const flows = await this.db.query<any[]>(
      `SELECT * FROM settle_ledger
       WHERE store_id=? AND party_type=? AND party_id=?
         AND statement_no IS NULL
         AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)${idSql}
       ORDER BY id`,
      [storeId, partyType, partyId, start, end, ...idParams],
    );
    if (!flows.length) {
      throw new BizException(Code.PARAM_ERROR, pickedIds.length
        ? '勾选的流水已经没有可结算的了（可能已被其它结算单占用），请重新试算'
        : '该期间没有待结算的往来流水');
    }
    const totalAmount = flows.reduce((s, f) => s.add(f.amount ?? 0), new Decimal(0));
    const deductAmount = new Decimal(body?.deductAmount ?? 0);
    if (deductAmount.lt(0)) throw new BizException(Code.PARAM_ERROR, '扣款金额不能为负');
    // 扣款只能从「应付」里扣：勾选合计为负（对方欠我方）时不允许再填扣款
    const deductCap = totalAmount.isNegative() ? new Decimal(0) : totalAmount;
    if (deductAmount.gt(deductCap)) {
      throw new BizException(Code.PARAM_ERROR, `扣款金额（¥${deductAmount.toFixed(2)}）不能大于已勾流水的应付合计（¥${deductCap.toFixed(2)}）`);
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
        relatedNo: f.related_no ?? '', bizDate: ymd(f.created_at),
        amount: Number(f.amount ?? 0),
        remark: `${CHANGE_TYPE_TEXT[Number(f.change_type)] ?? '往来'}${f.remark ? ' · ' + f.remark : ''}`,
      })),
    };
    if (body?.confirm !== true) return preview;

    const statementNo = this.seq.orderNo(storeId, 'JS');
    return await this.db.transaction(async (tx) => {
      // 关键：流水必须在事务内加锁重读。否则两个终端同时「确认生成」会读到同一批
      // statement_no IS NULL 的流水，后提交的把前一张单的明细抢走，两张单都能各自去付款
      const locked = await tx.query<any[]>(
        `SELECT * FROM settle_ledger
         WHERE store_id=? AND party_type=? AND party_id=?
           AND statement_no IS NULL
           AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)${idSql}
         ORDER BY id FOR UPDATE`,
        [storeId, partyType, partyId, start, end, ...idParams],
      );
      if (!locked.length) {
        throw new BizException(Code.PARAM_ERROR, '这些流水已经没有可结算的（可能已被其它结算单占用），请刷新后重新试算');
      }
      const realTotal = locked.reduce((s, f) => s.add(f.amount ?? 0), new Decimal(0));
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
          biz_date: ymd(f.created_at), amount: f.amount,
          remark: `${CHANGE_TYPE_TEXT[Number(f.change_type)] ?? '往来'}${f.remark ? ' · ' + f.remark : ''}`,
        });
        // 条件占用：只有还是「未结算」的流水才能被本单占用，抢不到就整单回滚
        const claim = await tx.execute(
          'UPDATE settle_ledger SET statement_no=? WHERE id=? AND statement_no IS NULL',
          [statementNo, Number(f.id)],
        );
        if (!claim.affectedRows) {
          throw new BizException(Code.PARAM_ERROR, '往来流水已被其它结算单占用，请刷新后重试');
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
          relatedNo: f.related_no ?? '', bizDate: ymd(f.created_at),
          amount: Number(f.amount ?? 0),
          remark: `${CHANGE_TYPE_TEXT[Number(f.change_type)] ?? '往来'}${f.remark ? ' · ' + f.remark : ''}`,
        })),
        confirm: true,
      };
    });
  }

  /** 勾单 id 归一：去重、扔掉非正整数，最多 2000 条，防超长 IN */
  private parseLedgerIds(raw: any): number[] {
    if (!Array.isArray(raw)) return [];
    const out: number[] = [];
    for (const x of raw) {
      const n = Number(x);
      if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n);
      if (out.length >= 2000) break;
    }
    return out;
  }

  /** 确认结算：写扣款与付款流水，余额归零 */
  async settleStatement(id: number, body: any) {
    // 总部未选门店时 currentStoreId()=0：这里要能打开任意门店的结算单，
    // 否则总部在页面上点「结算」永远提示「结算单不存在」。实际归属门店用单据自身的 store_id。
    let storeId = currentStoreId();
    if (!storeId) {
      const any0 = await this.db.one<any>('SELECT store_id FROM settle_statement WHERE id=?', [id]);
      if (!any0) throw new BizException(Code.PARAM_ERROR, '结算单不存在');
      storeId = Number(any0.store_id);
    }
    // 先做一次快速校验给出友好提示，真正的并发防护在事务内的 FOR UPDATE + 条件更新
    const st0 = await this.db.one<any>(
      'SELECT * FROM settle_statement WHERE id=? AND store_id=?', [id, storeId],
    );
    if (!st0) throw new BizException(Code.PARAM_ERROR, '结算单不存在');
    if (Number(st0.status) === 2) throw new BizException(Code.PARAM_ERROR, '该结算单已结算，请勿重复操作');

    return await this.db.transaction(async (tx) => {
      // 事务内重新锁定并校验状态：双击/双终端同时点「结算」时，只有一个能进去
      const st = await tx.one<any>(
        'SELECT * FROM settle_statement WHERE id=? AND store_id=? FOR UPDATE', [id, storeId],
      );
      if (!st) throw new BizException(Code.PARAM_ERROR, '结算单不存在');
      if (Number(st.status) === 2) throw new BizException(Code.PARAM_ERROR, '该结算单已结算，请勿重复操作');

      const deduct = new Decimal(st.deduct_amount ?? 0);
      const settle = new Decimal(st.settle_amount ?? 0);
      const partyType = Number(st.party_type);
      const partyId = Number(st.party_id);

      if (deduct.gt(0)) {
        await this.writeLedger(tx, storeId, partyType, partyId, 5, deduct.neg(), st.statement_no, '结算扣款');
      }
      if (settle.gt(0)) {
        await this.writeLedger(tx, storeId, partyType, partyId, 4, settle.neg(), st.statement_no, '结算付款');
      }
      // 应付为负（对方欠我方）时，用正数流水冲平
      if (settle.lt(0)) {
        await this.writeLedger(tx, storeId, partyType, partyId, 4, settle.abs(), st.statement_no, '结算收款');
      }
      // 条件更新兜底：状态已经不是 1 就整单回滚，绝不重复记账
      const upd = await tx.execute(
        'UPDATE settle_statement SET status=2, settled_at=? WHERE id=? AND status=1',
        [new Date(), id],
      );
      if (!upd.affectedRows) {
        throw new BizException(Code.PARAM_ERROR, '该结算单已被其它操作结算，请刷新后重试');
      }
      const balance = await tx.one<any>(
        `SELECT SUM(amount) bal FROM settle_ledger
         WHERE store_id=? AND party_type=? AND party_id=?`,
        [storeId, partyType, partyId],
      );
      return {
        id, statementNo: st.statement_no, status: 2,
        settleAmount: settle.toNumber(), balanceAfter: Number(balance?.bal ?? 0),
        remark: body?.remark ?? undefined,
      };
    });
  }

  private async partyName(partyType: number, partyId: number): Promise<{ name: string } | null> {
    if (partyType === 1) {
      const r = await this.db.one<any>('SELECT name FROM supplier WHERE id=?', [partyId]);
      return r ? { name: r.name } : null;
    }
    if (partyType === 2) {
      const r = await this.db.one<any>('SELECT name FROM store WHERE id=?', [partyId]);
      return r ? { name: r.name } : null;
    }
    const r = await this.db.one<any>('SELECT name FROM wholesale_customer WHERE id=?', [partyId]);
    return r ? { name: r.name } : null;
  }

  private async writeLedger(
    tx: DbLike, storeId: number, partyType: number, partyId: number,
    changeType: number, amount: Decimal, relatedNo: string, remark: string,
  ) {
    // 统一走余额表 + 行锁，避免并发写往来时 balance_after 串账
    await addSettleLedger(tx, {
      storeId, partyType, partyId, changeType, amount, relatedNo, remark, statementNo: relatedNo,
    });
  }
}
