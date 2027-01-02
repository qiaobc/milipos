import { Injectable, Logger } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { assertStoreAccess, currentStoreId, currentUser, requirePerm, storeScopeIds } from '../../common/context';
import { BizException, Code } from '../../common/result';
import {
  FIN_BIZ_TITLE,
  LedgerEntry,
  accountOfChannel,
  accountTitle,
  dayOf,
  entriesOfPayment,
  entriesOfRecharge,
  entriesOfRefund,
  fromCents,
  periodOf,
  reconcile,
  reconcileSummary,
  reverseOf,
  toCents,
} from './fin-rules';

/**
 * 统一账务流水（账务中心）。
 *
 * 为什么单独建一层：储值、积分、券、退款、现金流水以前各记各的账，
 * 想核「今天到底收了多少钱」要翻四张表手工加。这里把每个业务动作都落成一条
 * fin_ledger，账户维度统一，配上期间月结与对账，差额一眼能看出来。
 *
 * 关键表：
 *   fin_ledger          账务流水（唯一键 biz_type+biz_no+line_no，重复回填不写重）
 *   fin_period          会计期间（打开/已月结；已月结的期间不允许再记账或冲销）
 *   fin_reconcile_run   每次对账的结果快照（谁在什么时候对出多少差额）
 *
 * 纪律：
 *   1. 记账幂等靠唯一键 + INSERT IGNORE，重跑回填不会翻倍；
 *   2. 冲销不改原流水，只把原流水标成「已冲红」并补一条反向流水；
 *   3. 月结必须先对平（除非显式强结），强结要留原因。
 */
@Injectable()
export class FinService {
  private readonly log = new Logger('Fin');
  private readyAt = 0;

  constructor(private readonly db: DbService) {}

  // ==========================================================
  //  建表：与 infra/schema-registry 声明一致，这里是兜底（老升级器不跑 SQL 时）
  // ==========================================================
  private async ensure() {
    if (this.readyAt && Date.now() - this.readyAt < 60000) return;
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

  /** 待补记表兜底建表（老升级器没跑 SQL 时也能正常工作，与 schema-registry 声明一致） */
  private async ensureFailTable() {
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

  // ==========================================================
  //  记账
  // ==========================================================

  /**
   * 批量记账（幂等）。
   * 已月结的期间直接拒绝：月结后再往里塞流水，报表和凭证就对不上了。
   *
   * 2026-12-27（1.33.0）：以前静默模式下失败只写 log.warn、被月结挡住只塞进返回值，
   * 而三处调用方全是 `void ...catch(() => null)` —— 账少了谁也看不见。现在凡是
   * 没落成账的分录，都往 fin_post_fail 留一条底（异常 / 期间已月结分开记原因），
   * 账务中心能列出、能一键补记、也能写明原因忽略。
   */
  async post(entries: LedgerEntry[], silent = true) {
    await this.ensure();
    await this.ensureFailTable();
    if (!entries.length) return { created: 0, dup: 0, blocked: [] as string[] };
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
        const r: any = await this.db.execute(
          `INSERT IGNORE INTO fin_ledger
            (store_id, biz_type, biz_no, biz_id, line_no, account, direction, amount, member_id,
             channel, period, occurred_at, remark, operator_id, operator_name)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            e.storeId || 0, e.bizType, e.bizNo, e.bizId, e.lineNo, e.account, e.direction,
            e.amount, e.memberId ?? null, e.channel || '', e.period, e.occurredAt,
            (e.remark || '').slice(0, 200), currentUser().userId ?? null, currentUser().realName || '',
          ],
        );
        if (Number(r?.affectedRows || 0) > 0) {
          created += 1;
          // 这条分录以前失败过、现在补上了：把待补记录标成已补记，避免重复补
          await this.db.execute(
            'UPDATE fin_post_fail SET status=1, handled_at=NOW() WHERE biz_type=? AND biz_no=? AND line_no=? AND status=0',
            [e.bizType, e.bizNo, e.lineNo],
          );
        } else dup += 1;
      } catch (err: any) {
        if (!silent) throw err;
        this.log.warn(`记账失败 ${e.bizType}:${e.bizNo} ${err?.message || err}`);
        await this.recordFail(e, 'error', String(err?.message ?? err));
      }
    }
    return { created, dup, blocked };
  }

  /** 把一条没落成账的分录留底（同一条分录只留一条，失败次数累加） */
  private async recordFail(e: LedgerEntry, reasonType: 'error' | 'period_closed', reason: string) {
    try {
      await this.db.execute(
        `INSERT INTO fin_post_fail
          (store_id, biz_type, biz_no, biz_id, line_no, account, direction, amount, member_id,
           channel, period, occurred_at, remark, reason_type, reason, status, retry_count, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,1,NOW())
         ON DUPLICATE KEY UPDATE reason_type=VALUES(reason_type), reason=VALUES(reason),
           retry_count=retry_count+1, status=IF(status=1, 1, 0)`,
        [
          e.storeId || 0, e.bizType, e.bizNo, e.bizId, e.lineNo, e.account, e.direction,
          e.amount, e.memberId ?? null, e.channel || '', e.period, e.occurredAt,
          (e.remark || '').slice(0, 200), reasonType, String(reason || '').slice(0, 300),
        ],
      );
    } catch (err: any) {
      // 连留底都写不进去只能记日志，不能把主业务带崩
      this.log.error(`记账失败留底也失败 ${e.bizType}:${e.bizNo} ${err?.message || err}`);
    }
  }

  /** 待补记列表（记账失败/被月结挡住的分录） */
  async pendingList(q: any = {}) {
    requirePerm('finance:ledger', '账务待补记');
    await this.ensure();
    const where: string[] = ['1=1'];
    const args: any[] = [];
    const status = Number(q.status ?? 0);
    if (Number.isFinite(status)) { where.push('f.status=?'); args.push(status); }
    if (q.period) { where.push('f.period=?'); args.push(String(q.period)); }
    // 查询串门店是客户端给的：门店账号传别家店 id 就能查别家待补账，先过归属校验再拼条件
    if (q.storeId) { assertStoreAccess(Number(q.storeId)); where.push('f.store_id=?'); args.push(Number(q.storeId)); }
    const kw = String(q.keyword || '').trim();
    if (kw) { where.push('(f.biz_no LIKE ? OR f.remark LIKE ?)'); args.push(`%${kw}%`, `%${kw}%`); }
    const rows = await this.db.query<any[]>(
      `SELECT f.id, f.store_id storeId, f.biz_type bizType, f.biz_no bizNo, f.account,
              f.direction, f.amount, f.period, f.occurred_at occurredAt, f.remark,
              f.reason_type reasonType, f.reason, f.status, f.retry_count retryCount,
              f.handled_by handledBy, f.created_at createdAt
         FROM fin_post_fail f WHERE ${where.join(' AND ')}
        ORDER BY f.id DESC LIMIT 500`, args,
    );
    const stat = await this.db.one<any>(
      'SELECT SUM(status=0) pending, SUM(status=1) done, SUM(status=2) ignored, COUNT(*) total FROM fin_post_fail',
    );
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

  /**
   * 补记：把待补记录重新记账。
   * 期间已月结的会再失败一次（原因照旧写回），所以补记前要么反月结，要么按当期补。
   */
  async pendingRetry(ids?: number[]) {
    requirePerm('finance:ledger:post', '账务补记');
    await this.ensure();
    const list = (ids || []).map((x) => Number(x)).filter((x) => x > 0).slice(0, 200);
    let sql = 'SELECT * FROM fin_post_fail WHERE status=0';
    const args: any[] = [];
    if (list.length) { sql += ` AND id IN (${list.map(() => '?').join(',')})`; args.push(...list); }
    const rows = await this.db.query<any[]>(`${sql} ORDER BY id LIMIT 200`, args);
    let created = 0;
    let failed = 0;
    for (const r of rows) {
      const entries: LedgerEntry[] = [{
        storeId: Number(r.store_id || 0),
        bizType: String(r.biz_type),
        bizNo: String(r.biz_no),
        bizId: Number(r.biz_id || 0),
        lineNo: Number(r.line_no || 1),
        account: String(r.account || 'OTHER'),
        direction: Number(r.direction) === 2 ? 2 : 1 as any,
        amount: Number(r.amount || 0).toFixed(2),
        memberId: r.member_id == null ? null : Number(r.member_id),
        channel: r.channel || '',
        period: String(r.period || ''),
        occurredAt: new Date(r.occurred_at),
        remark: r.remark || '',
      }];
      // 单条补记时把 silent 关掉：失败要靠异常把原因带回记录里
      const closed = await this.closedPeriods([entries[0].period]);
      if (closed.has(entries[0].period)) {
        failed += 1;
        await this.db.execute(
          'UPDATE fin_post_fail SET reason_type=?, reason=?, retry_count=retry_count+1 WHERE id=?',
          ['period_closed', `期间 ${entries[0].period} 仍是已月结，无法补记（请先反月结）`, r.id],
        );
        continue;
      }
      const res = await this.post(entries, false).catch(async (err: any) => {
        await this.db.execute(
          'UPDATE fin_post_fail SET reason=?, retry_count=retry_count+1 WHERE id=?',
          [String(err?.message ?? err).slice(0, 300), r.id],
        );
        return { created: 0 };
      });
      if (res.created > 0) created += 1;
      else failed += 1;
    }
    return { total: rows.length, created, failed };
  }

  /** 忽略一笔待补记录（必须写原因，账上少这笔是人决定的，不是系统丢了） */
  async pendingDiscard(id: number, reason: string) {
    requirePerm('finance:ledger:post', '账务待补忽略');
    await this.ensure();
    const note = String(reason || '').trim();
    if (note.length < 2) throw new BizException(Code.PARAM_ERROR, '请填写忽略原因');
    await this.db.execute(
      `UPDATE fin_post_fail SET status=2, reason=?, handled_by=?, handled_at=NOW() WHERE id=? AND status=0`,
      [note.slice(0, 300), currentUser().realName || currentUser().username || '', Number(id)],
    );
    return { id: Number(id) };
  }

  /** 已月结的期间集合 */
  private async closedPeriods(periods: string[]): Promise<Set<string>> {
    if (!periods.length) return new Set();
    const rows = await this.db.query<any[]>(
      'SELECT period FROM fin_period WHERE status=2 AND period IN (?)', [periods],
    );
    return new Set(rows.map((r) => String(r.period)));
  }

  /**
   * 历史回填：把指定日期区间内的销售收款、退款、会员充值补成流水。
   * 幂等，可以反复跑；期间已月结的会被挡住并回报。
   */
  async rebuild(q: { from?: string; to?: string; storeId?: number }) {
    requirePerm('finance:ledger:post', '账务回填');
    await this.ensure();
    const to = q.to || dayOf(new Date());
    const from = q.from || `${to.slice(0, 7)}-01`;
    const storeFilter = Number(q.storeId || 0);

    const payWhere = ['p.paid_at >= ? AND p.paid_at < DATE_ADD(?, INTERVAL 1 DAY)'];
    const payParams: any[] = [from, to];
    if (storeFilter) { payWhere.push('p.store_id=?'); payParams.push(storeFilter); }
    // 只回填真的收到钱的：1 成功 / 3 已退款 / 4 部分退款（3、4 也说明当初收过）
    payWhere.push('p.status IN (1,3,4)');
    const pays = await this.db.query<any[]>(
      `SELECT p.id, p.pay_no, p.store_id, p.channel, p.amount, p.paid_at, o.order_no, o.member_id
         FROM sales_payment p LEFT JOIN sales_order o ON o.id=p.order_id
        WHERE ${payWhere.join(' AND ')}`, payParams,
    );

    const rfWhere = ['r.refunded_at >= ? AND r.refunded_at < DATE_ADD(?, INTERVAL 1 DAY)', 'r.status=5'];
    const rfParams: any[] = [from, to];
    if (storeFilter) { rfWhere.push('r.store_id=?'); rfParams.push(storeFilter); }
    const refunds = await this.db.query<any[]>(
      `SELECT r.id, r.refund_no, r.store_id, r.channel, r.amount, r.refunded_at, o.order_no, o.member_id
         FROM sales_refund r LEFT JOIN sales_order o ON o.id=r.order_id
        WHERE ${rfWhere.join(' AND ')}`, rfParams,
    );

    const rcWhere = ['m.created_at >= ? AND m.created_at < DATE_ADD(?, INTERVAL 1 DAY)', 'm.status=1'];
    const rcParams: any[] = [from, to];
    if (storeFilter) { rcWhere.push('m.store_id=?'); rcParams.push(storeFilter); }
    const recharges = await this.db.query<any[]>(
      `SELECT m.id, m.recharge_no, m.store_id, m.member_id, m.amount, IFNULL(m.gift_amount,0) gift_amount,
              m.channel, m.created_at
         FROM member_recharge m WHERE ${rcWhere.join(' AND ')}`, rcParams,
    );

    const entries: LedgerEntry[] = [];
    for (const p of pays) {
      entries.push(...entriesOfPayment({
        id: Number(p.id), payNo: p.pay_no, orderNo: p.order_no, storeId: Number(p.store_id),
        memberId: p.member_id, channel: p.channel, amount: p.amount, paidAt: p.paid_at,
      }));
    }
    for (const r of refunds) {
      entries.push(...entriesOfRefund({
        id: Number(r.id), refundNo: r.refund_no, orderNo: r.order_no, storeId: Number(r.store_id),
        memberId: r.member_id, channel: r.channel, amount: r.amount, refundedAt: r.refunded_at,
      }));
    }
    for (const m of recharges) {
      entries.push(...entriesOfRecharge({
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

  // ==========================================================
  //  实时同步（交易提交后立刻记账）
  //
  //  为什么加这一段：账务中心以前只有 rebuild（按日期区间批量回填）一个入口，
  //  也就是「不点回填，fin_ledger 就是空的」。财务当天要看数、月结要对平，
  //  都得先手点一次回填，忘了点就是一张空账。
  //
  //  现在的口径：
  //    - 收款 / 退款 / 充值，业务事务提交成功之后，立刻按单号补一次流水；
  //    - 记账是旁路，失败只告警不回滚（钱已经收了，账没记上不能把单退掉），
  //      漏的那条仍然可以 POST /api/fin/rebuild 按区间补，靠唯一键不会写重；
  //    - 幂等靠 fin_ledger 的唯一键（biz_type+biz_no+line_no），
  //      所以「实时记账 + 事后回填」同时跑也不会翻倍。
  // ==========================================================

  /** 记账统一出口：吞掉异常只告警，保证业务主链路不受影响 */
  private async postSafe(entries: LedgerEntry[], tag: string) {
    if (!entries.length) return;
    try {
      const res = await this.post(entries, true);
      if (res.blocked.length) {
        this.log.warn(`[${tag}] 期间已月结，${res.blocked.length} 条未记账：${res.blocked.slice(0, 5).join('、')}`);
      }
    } catch (err: any) {
      this.log.warn(`[${tag}] 记账失败（不影响业务，可手工回填）：${err?.message || err}`);
    }
  }

  /**
   * 收款后同步：按订单把这张单所有「收到过钱」的支付行补成流水。
   * 按订单而不是按单笔，是为了混付（现金 2 + 储值 2.58 + 微信 2）一次补齐；
   * 状态 1 成功 / 3 已退款 / 4 部分退款都说明当初收过钱，都要有账。
   */
  async syncPaymentOfOrder(orderId: number) {
    try {
      const rows = await this.db.query<any[]>(
        `SELECT p.id, p.pay_no, p.store_id, p.channel, p.amount, p.paid_at,
                o.order_no, o.member_id
           FROM sales_payment p LEFT JOIN sales_order o ON o.id=p.order_id
          WHERE p.order_id=? AND p.status IN (1,3,4)`, [Number(orderId)],
      );
      const entries: LedgerEntry[] = [];
      for (const p of rows) {
        entries.push(...entriesOfPayment({
          id: Number(p.id), payNo: p.pay_no, orderNo: p.order_no, storeId: Number(p.store_id),
          memberId: p.member_id, channel: p.channel, amount: p.amount, paidAt: p.paid_at,
        }));
      }
      await this.postSafe(entries, `收款记账 订单${orderId}`);
    } catch (err: any) {
      this.log.warn(`[收款记账] 订单${orderId} 同步失败：${err?.message || err}`);
    }
  }

  /**
   * 退款完成后同步：按退款单号（或退款单 id）补一条原路出账的流水。
   * 允许传 id 是因为退款执行方法里退款单号只在事务闭包里拿得到，
   * 事务外再查一次号即可，避免为了记账去改事务结构。
   */
  async syncRefundOf(ref: string | number) {
    try {
      const byId = typeof ref === 'number';
      const r = await this.db.one<any>(
        `SELECT r.id, r.refund_no, r.store_id, r.channel, r.amount, r.refunded_at,
                o.order_no, o.member_id
           FROM sales_refund r LEFT JOIN sales_order o ON o.id=r.order_id
          WHERE ${byId ? 'r.id=?' : 'r.refund_no=?'} LIMIT 1`, [byId ? Number(ref) : String(ref)],
      );
      if (!r) return;
      await this.postSafe(entriesOfRefund({
        id: Number(r.id), refundNo: r.refund_no, orderNo: r.order_no, storeId: Number(r.store_id),
        memberId: r.member_id, channel: r.channel, amount: r.amount, refundedAt: r.refunded_at,
      }), `退款记账 ${r.refund_no}`);
    } catch (err: any) {
      this.log.warn(`[退款记账] ${ref} 同步失败：${err?.message || err}`);
    }
  }

  /** 充值完成后同步：实收一条 + 赠送一条（赠送不计营业额） */
  async syncRechargeOfNo(rechargeNo: string) {
    try {
      const m = await this.db.one<any>(
        `SELECT id, recharge_no, store_id, member_id, amount, gift_amount, channel, created_at
           FROM member_recharge WHERE recharge_no=? LIMIT 1`, [String(rechargeNo)],
      );
      if (!m) return;
      await this.postSafe(entriesOfRecharge({
        id: Number(m.id), rechargeNo: m.recharge_no, storeId: Number(m.store_id),
        memberId: Number(m.member_id), amount: m.amount, giftAmount: m.gift_amount,
        channel: m.channel, createdAt: m.created_at,
      }), `充值记账 ${rechargeNo}`);
    } catch (err: any) {
      this.log.warn(`[充值记账] ${rechargeNo} 同步失败：${err?.message || err}`);
    }
  }

  /** 冲销一张单的全部有效流水（红字，不删原账） */
  async reverse(bizType: string, bizNo: string, reason = '手工冲销') {
    requirePerm('finance:ledger:reverse', '账务冲销');
    await this.ensure();
    const rows = await this.db.query<any[]>(
      'SELECT * FROM fin_ledger WHERE biz_type=? AND biz_no=? AND status=1', [bizType, bizNo],
    );
    if (!rows.length) throw new BizException(Code.PARAM_ERROR, `没有找到有效流水：${bizType} ${bizNo}`);
    const closed = await this.closedPeriods(Array.from(new Set(rows.map((r) => String(r.period)))));
    if (closed.size) throw new BizException(Code.FORBIDDEN, `期间 ${[...closed].join('、')} 已月结，不能冲销`);

    let n = 0;
    for (const r of rows) {
      const rev = reverseOf({
        storeId: Number(r.store_id), bizType: r.biz_type, bizNo: r.biz_no, bizId: Number(r.biz_id),
        lineNo: Number(r.line_no), account: r.account, direction: Number(r.direction),
        amount: r.amount, memberId: r.member_id, channel: r.channel,
        period: String(r.period), occurredAt: r.occurred_at,
      }, reason);
      const before = await this.post([rev], false);
      if (!before.created) continue;
      const revRow = await this.db.one<any>(
        'SELECT id FROM fin_ledger WHERE biz_type=? AND biz_no=? AND line_no=?',
        [rev.bizType, rev.bizNo, rev.lineNo],
      );
      await this.db.execute(
        'UPDATE fin_ledger SET status=2, reverse_id=? WHERE id=?', [Number(revRow?.id || 0), Number(r.id)],
      );
      n += 1;
    }
    await this.opLog('账务冲销', `${bizType} ${bizNo}：${n} 条，原因 ${reason}`);
    return { reversed: n };
  }

  // ==========================================================
  //  查询
  // ==========================================================

  /** 台账列表 */
  async list(q: any) {
    await this.ensure();
    const where: string[] = ['1=1'];
    const params: any[] = [];
    const scope = storeScopeIds();
    if (scope && scope.length) { where.push('l.store_id IN (?)'); params.push(scope); }
    if (q.storeId) { assertStoreAccess(Number(q.storeId)); where.push('l.store_id=?'); params.push(Number(q.storeId)); }
    if (q.period) { where.push('l.period=?'); params.push(String(q.period)); }
    else if (q.from) { where.push('l.occurred_at >= ?'); params.push(String(q.from)); }
    if (!q.period && q.to) { where.push('l.occurred_at < DATE_ADD(?, INTERVAL 1 DAY)'); params.push(String(q.to)); }
    if (q.account) { where.push('l.account=?'); params.push(String(q.account)); }
    if (q.bizType) { where.push('l.biz_type=?'); params.push(String(q.bizType)); }
    if (q.direction) { where.push('l.direction=?'); params.push(Number(q.direction)); }
    if (q.status) { where.push('l.status=?'); params.push(Number(q.status)); }
    else { where.push('l.status=1'); }
    if (q.keyword) {
      where.push('(l.biz_no LIKE ? OR l.remark LIKE ?)');
      params.push(`%${q.keyword}%`, `%${q.keyword}%`);
    }
    const page = Math.max(Number(q.page) || 1, 1);
    const size = Math.min(Math.max(Number(q.size) || 20, 1), 200);
    const w = where.join(' AND ');
    const total = Number((await this.db.one<any>(`SELECT COUNT(*) n FROM fin_ledger l WHERE ${w}`, params))?.n || 0);
    const rows = await this.db.query<any[]>(
      `SELECT l.id, l.store_id AS storeId, l.biz_type AS bizType, l.biz_no AS bizNo, l.line_no AS lineNo,
              l.account, l.direction, l.amount, l.member_id AS memberId, l.channel, l.period,
              l.occurred_at AS occurredAt, l.status, l.remark, l.operator_name AS operatorName,
              s.name AS storeName
         FROM fin_ledger l LEFT JOIN store s ON s.id=l.store_id
        WHERE ${w} ORDER BY l.occurred_at DESC, l.id DESC LIMIT ${(page - 1) * size}, ${size}`,
      params,
    );
    const sum = await this.db.query<any[]>(
      `SELECT l.direction, SUM(l.amount) amt, COUNT(*) n FROM fin_ledger l WHERE ${w} GROUP BY l.direction`,
      params,
    );
    const inflow = Number(sum.find((s) => Number(s.direction) === 1)?.amt || 0);
    const outflow = Number(sum.find((s) => Number(s.direction) === 2)?.amt || 0);
    return {
      list: rows.map((r) => ({
        ...r,
        accountTitle: accountTitle(r.account),
        bizTypeTitle: FIN_BIZ_TITLE[r.bizType] || r.bizType,
        directionTitle: Number(r.direction) === 1 ? '流入' : '流出',
        statusTitle: Number(r.status) === 1 ? '有效' : '已冲红',
      })),
      total, page, size,
      summary: {
        inflow: fromCents(toCents(inflow)), outflow: fromCents(toCents(outflow)),
        net: fromCents(toCents(inflow) - toCents(outflow)),
        netProfit: fromCents(toCents(inflow) - toCents(outflow)),
      },
    };
  }

  /** 按账户汇总（台账页顶部卡片 + 图表用） */
  async summary(q: any) {
    await this.ensure();
    const { from, to } = this.rangeOf(q);
    const params: any[] = [from, to];
    let where = 'l.status=1 AND l.occurred_at >= ? AND l.occurred_at < DATE_ADD(?, INTERVAL 1 DAY)';
    const scope = storeScopeIds();
    if (scope && scope.length) { where += ' AND l.store_id IN (?)'; params.push(scope); }
    if (q.storeId) { assertStoreAccess(Number(q.storeId)); where += ' AND l.store_id=?'; params.push(Number(q.storeId)); }
    const byAccount = await this.db.query<any[]>(
      `SELECT l.account, l.direction, SUM(l.amount) amt, COUNT(*) n
         FROM fin_ledger l WHERE ${where} GROUP BY l.account, l.direction ORDER BY amt DESC`, params,
    );
    const byBiz = await this.db.query<any[]>(
      `SELECT l.biz_type AS bizType, l.direction, SUM(l.amount) amt, COUNT(*) n
         FROM fin_ledger l WHERE ${where} GROUP BY l.biz_type, l.direction`, params,
    );
    const accounts = byAccount.map((r) => ({
      account: r.account, accountTitle: accountTitle(r.account),
      direction: Number(r.direction), directionTitle: Number(r.direction) === 1 ? '流入' : '流出',
      amount: fromCents(toCents(r.amt)), count: Number(r.n),
    }));
    // 全期间合计（页面顶部四张卡直接用它，前端不再自己加一遍，免得口径不一致）
    const inflowC = accounts.filter((a) => a.direction === 1).reduce((s, a) => s + toCents(a.amount), 0);
    const outflowC = accounts.filter((a) => a.direction === 2).reduce((s, a) => s + toCents(a.amount), 0);
    return {
      from, to,
      accounts,
      bizTypes: byBiz.map((r) => ({
        bizType: r.bizType, bizTypeTitle: FIN_BIZ_TITLE[r.bizType] || r.bizType,
        direction: Number(r.direction), amount: fromCents(toCents(r.amt)), count: Number(r.n),
      })),
      totals: {
        inflow: fromCents(inflowC),
        outflow: fromCents(outflowC),
        net: fromCents(inflowC - outflowC),
        entryCount: accounts.reduce((s, a) => s + a.count, 0),
      },
    };
  }

  // ==========================================================
  //  对账 / 月结
  // ==========================================================

  /**
   * 对账：源表（支付流水 / 退款单 / 充值单）按账户汇总，跟台账逐项比。
   * 差异明细只回单号，方便直接去业务页面查那一单。
   */
  async reconcile(q: any) {
    await this.ensure();
    const { from, to } = this.rangeOf(q);
    const storeFilter = Number(q.storeId || 0);
    // 显式门店同属客户端输入：先校验归属，再当过滤条件用
    if (storeFilter) assertStoreAccess(storeFilter);
    const scope = storeScopeIds();
    // 数据范围：显式门店优先，其次按登录人门店范围
    const storeIds = storeFilter ? [storeFilter] : (scope && scope.length ? scope : null);

    const sp = storeIds ? ' AND p.store_id IN (?)' : '';
    const sr = storeIds ? ' AND r.store_id IN (?)' : '';
    const sm = storeIds ? ' AND m.store_id IN (?)' : '';
    const sp2 = storeIds ? [storeIds] : [];
    const sr2 = storeIds ? [storeIds] : [];
    const sm2 = storeIds ? [storeIds] : [];

    // 0 元支付单不产生账务流水（entriesOfPayment 会跳过空金额），源侧也必须排除，
    // 否则每次对账都会把它们当成「源有账无」报出来。
    const payAgg = await this.db.query<any[]>(
      `SELECT p.channel, COUNT(*) n, SUM(p.amount) amt FROM sales_payment p
        WHERE p.paid_at >= ? AND p.paid_at < DATE_ADD(?, INTERVAL 1 DAY) AND p.status IN (1,3,4) AND p.amount>0${sp} GROUP BY p.channel`,
      [from, to, ...sp2],
    );
    const rfAgg = await this.db.query<any[]>(
      `SELECT r.channel, COUNT(*) n, SUM(r.amount) amt FROM sales_refund r
        WHERE r.refunded_at >= ? AND r.refunded_at < DATE_ADD(?, INTERVAL 1 DAY) AND r.status=5 AND r.amount>0${sr} GROUP BY r.channel`,
      [from, to, ...sr2],
    );
    const rcAgg = await this.db.query<any[]>(
      `SELECT m.channel, COUNT(*) n, SUM(m.amount) amt FROM member_recharge m
        WHERE m.created_at >= ? AND m.created_at < DATE_ADD(?, INTERVAL 1 DAY) AND m.status=1 AND m.amount>0${sm} GROUP BY m.channel`,
      [from, to, ...sm2],
    );
    // 充值赠送：源表里是 member_recharge.gift_amount（不是一笔收款），
    // 台账侧记成 MEMBER_BALANCE 流出，源侧必须同一口径补上，否则月结永远差这一块。
    const giftAgg = await this.db.query<any[]>(
      `SELECT SUM(m.gift_amount) amt FROM member_recharge m
        WHERE m.created_at >= ? AND m.created_at < DATE_ADD(?, INTERVAL 1 DAY) AND m.status=1 AND m.gift_amount>0${sm}`,
      [from, to, ...sm2],
    );

    // 来源侧的账户映射：复用 fin-rules 的 accountOfChannel（避免两套口径）
    const srcRows: Array<{ account: string; direction: number; amount: any }> = [];
    for (const r of payAgg) srcRows.push({ account: accountOfChannel(r.channel), direction: 1, amount: r.amt });
    for (const r of rfAgg) srcRows.push({ account: accountOfChannel(r.channel), direction: 2, amount: r.amt });
    for (const r of rcAgg) srcRows.push({ account: accountOfChannel(r.channel), direction: 1, amount: r.amt });
    if (Number(giftAgg[0]?.amt || 0) > 0) {
      srcRows.push({ account: 'MEMBER_BALANCE', direction: 2, amount: giftAgg[0].amt });
    }

    const lWhere = ['l.status=1', 'l.occurred_at >= ? AND l.occurred_at < DATE_ADD(?, INTERVAL 1 DAY)', "l.biz_type<>'REVERSAL'"];
    const lParams: any[] = [from, to];
    if (storeIds) { lWhere.push('l.store_id IN (?)'); lParams.push(storeIds); }
    // 注意：聚合列必须起名 amount —— fin-rules 的 aggregate() 读的是 row.amount，
    // 之前用 amt 别名导致台账侧全部按 0 参与对账（表面上「源有账无」，实际是取错字段）。
    const ledRows = await this.db.query<any[]>(
      `SELECT l.account, l.direction, SUM(l.amount) AS amount FROM fin_ledger l
        WHERE ${lWhere.join(' AND ')} GROUP BY l.account, l.direction`, lParams,
    );

    const rows = reconcile(srcRows, ledRows);
    const sum = reconcileSummary(rows);
    // 差异单号：源有台账无（漏记）或台账有源无（多记），各取前 20 条
    // 对平时也要给同样的键（空数组），否则前端拿 diffDocs.sourceOnly 会拿到 undefined 直接把整页渲染打崩
    const missing = sum.balanced ? { sourceOnly: [] as string[], ledgerOnly: [] as string[] } : await this.diffDocs(from, to, storeIds);

    await this.db.query(
      `INSERT INTO fin_reconcile_run (period, store_id, row_count, diff_count, diff_amount, detail, operator_id, operator_name)
       VALUES (?,?,?,?,?,?,?,?)`,
      [periodOf(from), storeFilter, sum.rowCount, sum.diffCount, sum.diffTotal,
        JSON.stringify(rows.slice(0, 30)).slice(0, 60000),
        currentUser().userId ?? null, currentUser().realName || ''],
    );

    return { from, to, rows, ...sum, diffDocs: missing };
  }

  /** 差异定位：按单号找「源表有、台账没有」与「台账有、源表没有」 */
  private async diffDocs(from: string, to: string, storeIds: number[] | null) {
    const p = storeIds ? [from, to, storeIds] : [from, to];
    const sp = storeIds ? ' AND p.store_id IN (?)' : '';
    const src = await this.db.query<any[]>(
      `SELECT p.pay_no AS no FROM sales_payment p
        WHERE p.paid_at >= ? AND p.paid_at < DATE_ADD(?, INTERVAL 1 DAY) AND p.status IN (1,3,4) AND p.amount>0${sp}
          AND NOT EXISTS (SELECT 1 FROM fin_ledger l WHERE l.biz_type='SALE_PAY' AND l.biz_no=p.pay_no)
        LIMIT 20`, p,
    );
    const extra = await this.db.query<any[]>(
      `SELECT l.biz_no AS no FROM fin_ledger l
        WHERE l.status=1 AND l.biz_type='SALE_PAY' AND l.occurred_at >= ? AND l.occurred_at < DATE_ADD(?, INTERVAL 1 DAY)
          AND NOT EXISTS (SELECT 1 FROM sales_payment p WHERE p.pay_no=l.biz_no)
        LIMIT 20`, [from, to],
    );
    return {
      sourceOnly: src.map((r) => r.no),
      ledgerOnly: extra.map((r) => r.no),
    };
  }

  /** 期间列表：台账合计 + 当前状态（没结过的期间按台账实际值现算） */
  async periods(q: any) {
    await this.ensure();
    const scope = storeScopeIds();
    const params: any[] = [];
    let cond = '';
    if (scope && scope.length) { cond = ' AND store_id IN (?)'; params.push(scope); }
    const agg = await this.db.query<any[]>(
      `SELECT period,
              SUM(CASE WHEN direction=1 THEN amount ELSE 0 END) inflow,
              SUM(CASE WHEN direction=2 THEN amount ELSE 0 END) outflow,
              COUNT(*) n
         FROM fin_ledger WHERE status=1${cond} GROUP BY period ORDER BY period DESC LIMIT 24`, params,
    );
    const marks = await this.db.query<any[]>('SELECT * FROM fin_period ORDER BY period DESC LIMIT 60');
    const markMap = new Map(marks.map((m) => [String(m.period), m]));
    const list = agg.map((r) => {
      const m = markMap.get(String(r.period));
      return {
        period: r.period,
        inflow: fromCents(toCents(r.inflow)),
        outflow: fromCents(toCents(r.outflow)),
        net: fromCents(toCents(r.inflow) - toCents(r.outflow)),
        entryCount: Number(r.n),
        status: Number(m?.status || 1),
        statusTitle: Number(m?.status || 1) === 2 ? '已月结' : '打开',
        closedBy: m?.closed_by || '',
        closedAt: m?.closed_at || null,
        diffAmount: fromCents(toCents(m?.diff_amount || 0)),
        note: m?.note || '',
      };
    });
    return { list, currentPeriod: periodOf(new Date()) };
  }

  /**
   * 月结：先对账，差额为 0 才允许结；force=true 必须带原因，结完该期间冻结。
   */
  async closePeriod(period: string, force = false, note = '') {
    requirePerm('finance:period:close', '期间月结');
    await this.ensure();
    const p = String(period || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(p)) throw new BizException(Code.PARAM_ERROR, '期间格式应为 YYYY-MM');
    if (p > periodOf(new Date())) throw new BizException(Code.PARAM_ERROR, '不能结未来的期间');
    const exist = await this.db.one<any>('SELECT status FROM fin_period WHERE period=?', [p]);
    if (Number(exist?.status) === 2) throw new BizException(Code.FORBIDDEN, `${p} 已经月结过了`);

    const from = `${p}-01`;
    const to = `${p}-31`;
    const rec = await this.reconcile({ from, to });
    if (!rec.balanced && !force) {
      throw new BizException(Code.PARAM_ERROR,
        `对账不平（${rec.diffCount} 项差 ${rec.diffTotal}），先把差异处理完再结账；确需强结请填原因`);
    }
    if (!rec.balanced && force && !String(note || '').trim()) {
      throw new BizException(Code.PARAM_ERROR, '强结必须填写原因（留痕）');
    }
    const agg = await this.db.one<any>(
      `SELECT SUM(CASE WHEN direction=1 THEN amount ELSE 0 END) inflow,
              SUM(CASE WHEN direction=2 THEN amount ELSE 0 END) outflow, COUNT(*) n
         FROM fin_ledger WHERE status=1 AND period=?`, [p],
    );
    await this.db.execute(
      `INSERT INTO fin_period (period, status, inflow, outflow, entry_count, diff_amount, closed_by, closed_at, note)
       VALUES (?,2,?,?,?,?,?,NOW(),?)
       ON DUPLICATE KEY UPDATE status=2, inflow=VALUES(inflow), outflow=VALUES(outflow),
         entry_count=VALUES(entry_count), diff_amount=VALUES(diff_amount),
         closed_by=VALUES(closed_by), closed_at=NOW(), note=VALUES(note)`,
      [p, agg?.inflow || 0, agg?.outflow || 0, Number(agg?.n || 0),
        rec.diffTotal, currentUser().realName || currentUser().username || '', String(note || '').slice(0, 200)],
    );
    await this.opLog('期间月结', `${p} 流入 ${agg?.inflow || 0} 流出 ${agg?.outflow || 0}${rec.balanced ? '' : `，强结原因：${note}`}`);
    return { period: p, balanced: rec.balanced, diffTotal: rec.diffTotal, note };
  }

  /** 反月结：只允许最近一个已结期间，且要写原因（防止来回结账洗数据） */
  async reopenPeriod(period: string, note: string) {
    requirePerm('finance:period:close', '期间反月结');
    await this.ensure();
    const p = String(period || '').slice(0, 7);
    if (!String(note || '').trim()) throw new BizException(Code.PARAM_ERROR, '反月结必须填写原因');
    const latest = await this.db.one<any>(
      'SELECT period FROM fin_period WHERE status=2 ORDER BY period DESC LIMIT 1',
    );
    if (!latest || String(latest.period) !== p) {
      throw new BizException(Code.FORBIDDEN, '只能反结最近一个已月结的期间');
    }
    await this.db.execute(
      'UPDATE fin_period SET status=1, reopen_count=reopen_count+1, note=? WHERE period=?',
      [String(note).slice(0, 200), p],
    );
    await this.opLog('期间反月结', `${p}，原因：${note}`);
    return { period: p, status: 1 };
  }

  // ==========================================================
  //  小工具
  // ==========================================================
  private rangeOf(q: any) {
    const period = String(q.period || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(period)) return { from: `${period}-01`, to: `${period}-31` };
    const to = String(q.to || dayOf(new Date())).slice(0, 10);
    const from = String(q.from || `${to.slice(0, 7)}-01`).slice(0, 10);
    return { from, to };
  }

  /** 写日志中心（财务动作必须可追） */
  private async opLog(operation: string, detail: string) {
    try {
      const u = currentUser();
      await this.db.insert('sys_operation_log', {
        store_id: currentStoreId(), user_id: u.userId ?? null, module: '财务',
        operation: `账务中心${operation} ${detail || ''}`.slice(0, 190),
        method: 'POST', params: null, success: 1, cost_ms: 0, created_at: new Date(),
      });
    } catch { /* 日志失败不阻断 */ }
  }
}
