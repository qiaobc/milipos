import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService, DbLike } from '../../infra/db';
import { CacheService } from '../../infra/cache';
import { SequenceService } from '../../infra/sequence';
import { assertStoreAccess, currentStoreId, currentUser, hasPerm, requirePerm, storeScopeIds } from '../../common/context';
import { BizException, Code } from '../../common/result';
import { PaymentService } from '../payment/payment.service';
import { OperationLogService } from '../system/operation-log.service';
import { writeMemberBalance, BALANCE_CHANGE } from '../../common/member-balance';
import { logDocTransition } from '../../common/doc-flow';
import { FinService } from '../fin/fin.service';
import { isBalanceChannel, normalizeChannel } from '../../common/channel';
// 1.46.1：退货入库要落批次账，注入批次核心（SupplyModule 已 exports）
import { BatchService } from '../supply/batch.service';

/** 退款自动审核开关（环境变量可关）；即便开着，也只有同时具备「退款审核」权限的人申请才自动通过 */
const AUTO_AUDIT = process.env.REFUND_AUTO_AUDIT !== 'false';

/** 退款核心：申请（幂等）→ 审核 → 执行（原路退回+回滚库存+冲回积分）→ 查询 */
@Injectable()
export class RefundService {
  constructor(
    private db: DbService,
    private cache: CacheService,
    private seq: SequenceService,
    private payment: PaymentService,
    private opLog: OperationLogService,
    /** 账务中心：退款落账后补一条原路出账流水（旁路，失败不影响退款） */
    private fin: FinService,
    /** 批次核心：退货入库回批（1.46.1，以前只回补 inventory，批次账会少） */
    private batch: BatchService,
  ) {}

  async refundable(orderId: number): Promise<number> {
    const o = await this.db.one<any>('SELECT paid_amount, refunded_amount, store_id FROM sales_order WHERE id=?', [orderId]);
    if (!o) throw new BizException(Code.ORDER_NOT_FOUND, '订单不存在');
    // P1：不能查别店订单的可退金额
    assertStoreAccess(o.store_id);
    return new Decimal(o.paid_amount ?? 0).sub(o.refunded_amount ?? 0).toDecimalPlaces(2).toNumber();
  }

  /** 申请退款：externalRefundNo 幂等；整单退(type=1) / 部分退(type=2 按明细) */
  async apply(body: any) {
    // P0：先验权限再算钱，无退款权限的人连可退金额都拿不到
    requirePerm('pos:refund', '退款');
    const orderId = Number(body.orderId);
    const extNo = body.externalRefundNo;
    if (!extNo) throw new BizException(Code.PARAM_ERROR, '退款单号不能为空');
    const exist = await this.db.one<any>('SELECT * FROM sales_refund WHERE external_refund_no=? LIMIT 1', [extNo]);
    if (exist) return this.detail(exist.id);

    const order = await this.db.one<any>('SELECT * FROM sales_order WHERE id=?', [orderId]);
    if (!order || order.status !== 2) throw new BizException(Code.ORDER_STATUS_ERROR, '订单不可退款');
    assertStoreAccess(order.store_id);
    const remain = new Decimal(order.paid_amount ?? 0).sub(order.refunded_amount ?? 0);

    // 订单级优惠（整单折扣/抹零/积分抵扣）按金额占比摊到明细，避免部分退款退多
    const paidRatio = new Decimal(order.payable_amount ?? 0).gt(0)
      ? new Decimal(order.paid_amount ?? 0).div(new Decimal(order.payable_amount)) : new Decimal(1);

    let amount: Decimal;
    let refundItems: any[] = [];
    if (body.refundType === 1) {
      amount = remain;
      const items = await this.db.query<any[]>('SELECT * FROM sales_order_item WHERE order_id=?', [orderId]);
      // 已退数量从 sales_refund_item 累计（订单明细表只记录 refund_qty）
      const refundedMap = new Map<number, Decimal>();
      const prevItems = await this.db.query<any[]>(
        `SELECT ri.order_item_id, SUM(ri.amount) amt FROM sales_refund_item ri
         JOIN sales_refund r ON r.id=ri.refund_id AND r.status IN (2,4,5)
         WHERE r.order_id=? GROUP BY ri.order_item_id`, [orderId],
      );
      for (const p of prevItems) refundedMap.set(p.order_item_id, new Decimal(p.amt ?? 0));
      refundItems = items.map((i) => ({
        order_item_id: i.id, product_id: i.product_id, product_name: i.product_name,
        refund_qty: new Decimal(i.qty).sub(i.refund_qty ?? 0).toString(),
        unit_price: i.unit_price,
        // P1-3：先部分退过几次再整单退时，这一行可能算出负数 —— 兜到 0，
        // 否则退款明细里会出现负金额行，顾客和报表都会看懵（总额本来就被上限拦住，钱不会多退）
        amount: Decimal.max(
          new Decimal(i.subtotal).mul(paidRatio).sub(refundedMap.get(i.id) ?? 0).toDecimalPlaces(2),
          new Decimal(0),
        ).toString(),
      }));
    } else {
      if (!body.items?.length) throw new BizException(Code.PARAM_ERROR, '部分退需提供明细');
      amount = new Decimal(0);
      for (const it of body.items) {
        const oi = await this.db.one<any>('SELECT * FROM sales_order_item WHERE id=? AND order_id=?', [it.orderItemId, orderId]);
        if (!oi) throw new BizException(Code.PARAM_ERROR, '退款明细对应的订单项不存在');
        const canRefund = new Decimal(oi.qty).sub(oi.refund_qty ?? 0);
        const qty = new Decimal(it.refundQty);
        if (qty.lte(0) || qty.gt(canRefund)) throw new BizException(Code.REFUND_AMOUNT_EXCEED, '退款数量超出可退范围');
        // 单价按折后实付口径分摊：明细小计 × 实付占比
        const unitPaid = new Decimal(oi.subtotal).mul(paidRatio).div(new Decimal(oi.qty));
        const amt = unitPaid.mul(qty).toDecimalPlaces(2);
        refundItems.push({
          order_item_id: oi.id, product_id: oi.product_id, product_name: oi.product_name,
          refund_qty: qty.toString(), unit_price: oi.unit_price, amount: amt.toString(),
        });
        amount = amount.add(amt);
      }
    }
    // P1-4：0 元单（券/积分全额抵扣、免费兑奖）实付是 0，可退金额也是 0。
    // 以前这里一律拒，顾客把兑奖商品拿回来退货时库存回不去、单子只能凭空消失。
    // 现在放行「只退库存、不退钱」的整单退（refundType=1，金额 0），通道分摊自然为空。
    const stockOnlyRefund = amount.lte(0);
    if (amount.lt(0) || amount.gt(remain)) throw new BizException(Code.REFUND_AMOUNT_EXCEED, '退款金额超出可退金额');
    if (stockOnlyRefund && Number(body.refundType) !== 1) {
      throw new BizException(Code.REFUND_AMOUNT_EXCEED, '退款金额必须大于 0（0 元单只能整单退库存）');
    }

    // P0：只有同时具备「退款审核」权限的人才允许自动通过；收银员只退钱不审核 → 生成申请中，等店长批
    const autoAudit = AUTO_AUDIT && hasPerm('pos:refund:audit');
    const refundNo = this.seq.refundNo();
    const status = autoAudit ? 2 : 1; // 2=已通过 1=申请中
    const pointsRefund = new Decimal(order.paid_amount ?? 0).gt(0)
      ? new Decimal(order.points_used ?? 0).mul(amount).div(new Decimal(order.paid_amount)).floor().toNumber() : 0;
    const refundId = await this.db.transaction(async (tx) => {
      // 并发/多次申请：锁订单行，把「已退 + 在途未完成退款」一起扣掉后再校验本次金额，
      // 避免两张待审核退款单加起来超过实付。
      const locked = await tx.one<any>('SELECT paid_amount, refunded_amount FROM sales_order WHERE id=? FOR UPDATE', [orderId]);
      const pending = await tx.one<any>(
        `SELECT COALESCE(SUM(amount),0) s FROM sales_refund
          WHERE order_id=? AND status IN (1,2,4)`, [orderId],
      );
      const remainNow = new Decimal(locked?.paid_amount ?? 0)
        .sub(locked?.refunded_amount ?? 0).sub(pending?.s ?? 0);
      if (amount.gt(remainNow)) {
        // 2026-12-27：额度被「在途退款单」占满时只说"最多可退 ¥0.00"，收银员看不出该干什么，
        // 只会再点一次退款、又报同一个错（线上实际踩过）。这里把在途单号与它卡在哪一步点出来。
        const inflight = await tx.one<any>(
          `SELECT refund_no, status, amount FROM sales_refund
            WHERE order_id=? AND status IN (1,2,4) ORDER BY id DESC LIMIT 1`, [orderId],
        );
        if (inflight && remainNow.lte(0)) {
          const stage = Number(inflight.status) === 1 ? '待审核'
            : Number(inflight.status) === 2 ? '已通过未执行' : '通道处理中';
          throw new BizException(Code.REFUND_AMOUNT_EXCEED,
            `该单已有在途退款单 ${inflight.refund_no}（${stage}，¥${Number(inflight.amount).toFixed(2)}），`
            + '请到「退款管理」审核/执行这一张，不要重复申请');
        }
        throw new BizException(Code.REFUND_AMOUNT_EXCEED,
          `退款金额超出可退金额（含在途退款，最多可退 ¥${Decimal.max(remainNow, 0).toFixed(2)}）`);
      }
      const id = await tx.insert('sales_refund', {
        store_id: order.store_id, refund_no: refundNo, external_refund_no: extNo,
        order_id: orderId, payment_id: null,
        refund_type: body.refundType === 1 ? 1 : 2,
        amount: amount.toString(), reason: body.reason ?? null,
        channel: order.payment_method ?? 'cash',
        points_refund: pointsRefund,
        status, audit_by: autoAudit ? currentUser().userId : null,
        audit_time: autoAudit ? new Date() : null,
        operator_id: currentUser().userId, created_at: new Date(),
      });
      for (const ri of refundItems) {
        await tx.insert('sales_refund_item', { ...ri, refund_id: id, refund_no: refundNo });
      }
      return id;
    });

    // 建单这一跳也进流转轨迹：直接进「已审核」的（自动审核）记 approve，
    // 留在「申请中」的记 submit。执行成功那一跳由 execute() 落账时补记。
    await logDocTransition(this.db, {
      kind: 'sales_refund',
      docNo: refundNo,
      docId: refundId,
      action: autoAudit ? 'approve' : 'submit',
      from: autoAudit ? 'submitted' : 'draft',
      to: autoAudit ? 'approved' : 'submitted',
      reason: autoAudit ? '申请时自动审核通过' : '提交退款申请',
      operatorId: currentUser().userId ?? null,
      operatorName: currentUser().realName || currentUser().username || '',
      storeId: Number(order.store_id || 0),
      source: 'legacy',
    });

    await this.opLog.write({
      module: 'POS', operation: autoAudit ? '退款并自动审核' : '申请退款（待审核）',
      params: { refundNo, orderNo: order.order_no, amount: amount.toString(), refundType: body.refundType, pointsRefund },
    });

    if (autoAudit) return this.execute(refundId);
    return this.detail(refundId);
  }

  async audit(id: number, pass: boolean, reason?: string) {
    // P0：审核退款必须单独授权，收银员不能自己申请自己批
    requirePerm('pos:refund:audit', '审核退款');
    const r = await this.db.one<any>('SELECT * FROM sales_refund WHERE id=?', [id]);
    if (!r) throw new BizException(Code.REFUND_NOT_FOUND, '退款单不存在');
    assertStoreAccess(r.store_id);
    if (r.status !== 1) throw new BizException(Code.REFUND_STATUS_ERROR, '退款单状态不允许审核');
    await this.db.update('sales_refund', id, {
      status: pass ? 2 : 3,
      audit_by: currentUser().userId, audit_time: new Date(),
      fail_reason: pass ? null : (reason ?? '审核拒绝'),
    });
    // 审核这一跳进单据流转轨迹：提交 → 已审核 / 已作废（拒绝）
    await logDocTransition(this.db, {
      kind: 'sales_refund',
      docNo: String(r.refund_no),
      docId: id,
      action: pass ? 'approve' : 'void',
      from: 'submitted',
      to: pass ? 'approved' : 'voided',
      reason: pass ? '审核通过' : (reason ?? '审核拒绝'),
      operatorId: currentUser().userId ?? null,
      operatorName: currentUser().realName || currentUser().username || '',
      storeId: Number(r.store_id || 0),
      source: 'legacy',
    });
    await this.opLog.write({
      module: 'POS', operation: pass ? '审核通过退款' : '审核拒绝退款',
      params: { refundId: id, refundNo: r.refund_no, amount: r.amount, reason: reason ?? null },
    });
    return pass ? this.execute(id) : this.detail(id);
  }

  /** 执行退款：通道退回 → 回滚库存（预售不回滚）→ 冲回积分 → 更新已退金额 */
  async execute(id: number) {
    // P0：执行退款要么有退款权限，要么有审核权限（审核通过后连带执行）
    if (!hasPerm('pos:refund') && !hasPerm('pos:refund:audit')) {
      throw new BizException(Code.FORBIDDEN, '无操作权限：执行退款，请联系店长授权');
    }
    const lockKey = `pos:refund:lock:${id}`;
    if (!this.cache.tryLock(lockKey, 15000)) throw new BizException(Code.IDEMPOTENT_CONFLICT, '退款正在处理中');
    try {
      // 阶段一：锁退款单与订单，先把状态推进到「退款中」占位，并重新校验金额上限。
      // 这样并发/重试都不会出现「同一笔退两次」或「累计退超实付」。
      const prep = await this.prepareRefund(id);
      if (prep.done) return this.detail(id);
      const r = prep.r;

      // 阶段二：逐渠道调用通道退款（每条分摊用 refund_no-行号 做幂等号）。
      // 混付订单（太米积分 + 微信/现金/储值）必须各退各的：以前按单一 payment_method 整额退，
      // 会出现「微信的钱拿去做太米积分退款、顾客微信一分钱没收到」这种事故。
      const channelResult = await this.runChannelRefunds(id, r, prep.needChannel);

      // 阶段三：落账（库存/积分/已退金额/退款状态），与阶段一的占位锁配合保证只落一次
      await this.db.transaction(async (tx) => {
        const cur = await tx.one<any>('SELECT * FROM sales_refund WHERE id=? FOR UPDATE', [id]);
        if (!cur || cur.status === 5) return;
        // P0-2 硬保护：通道还没确认退成功时，绝不能落账。
        // 以前只把退款单状态留成 4，但订单照样转「已退款」、金额照冲、库存照回、券照退——
        // 通道最终失败就是「钱没退给顾客、账上已经退了」，对不上账。这里只留受理号等人重试。
        if (channelResult.status === 'PROCESSING') {
          await tx.update('sales_refund', id, {
            status: 4,
            channel: cur.channel,
            channel_refund_no: channelResult.channelRefundNo ?? cur.channel_refund_no ?? null,
            fail_reason: '通道退款处理中，待通道确认后重新执行（此期间不要手工改单）',
          });
          return;
        }
        const order = await tx.one<any>('SELECT * FROM sales_order WHERE id=? FOR UPDATE', [r.order_id]);
        if (!order) throw new BizException(Code.ORDER_NOT_FOUND, '订单不存在');
        const amount = new Decimal(cur.amount);
        // 渠道分摊计划（阶段一已落库；历史单/异常单在这里补建）
        let planRows = await tx.query<any[]>(
          'SELECT * FROM sales_refund_payment WHERE refund_id=? ORDER BY id FOR UPDATE', [id],
        );
        if (!planRows.length) {
          planRows = await this.buildRefundPlan(tx, order, id, cur.refund_no, amount);
        }
        // 库里读出来是字符串，统一成 Decimal，后面比大小/累加才不会炸；
        // 通道名一并归一（老库里有 CASH/BALANCE 这类大写历史数据，后面按 'balance' 判断会漏）
        planRows = planRows.map((x) => ({ ...x, channel: normalizeChannel(x.channel), amount: new Decimal(x.amount ?? 0) }));
        const newRefunded = new Decimal(order.refunded_amount ?? 0).add(amount);
        if (newRefunded.gt(new Decimal(order.paid_amount ?? 0))) {
          throw new BizException(Code.REFUND_AMOUNT_EXCEED, '退款金额超出订单实付，已拦截');
        }

        await this.restoreRefundStock(tx, id, order, r);

        // 更新订单已退金额；全额退则订单转「已退款」
        const fullRefund = newRefunded.gte(new Decimal(order.paid_amount ?? 0));
        await tx.update('sales_order', order.id, {
          refunded_amount: newRefunded.toString(),
          status: fullRefund ? 3 : order.status,
        });

        // 优惠券回退：整单退完才把券退回「未使用」；部分退款视为券已消耗，不退
        if (fullRefund) {
          if (Number(order.coupon_instance_id) > 0) {
            await tx.execute(
              `UPDATE coupon_instance SET status=1, used_at=NULL, order_id=NULL, order_no=NULL, used_store_id=NULL
                WHERE id=? AND status=2 AND order_id=?`, [order.coupon_instance_id, order.id]);
          }
          if (Number(order.coupon_code_id) > 0) {
            await tx.execute(
              `UPDATE coupon_code SET status=1, used_at=NULL, order_id=NULL, order_no=NULL, used_store_id=NULL
                WHERE id=? AND status=2 AND order_id=?`, [order.coupon_code_id, order.id]);
          }
        }

        await this.revertMemberOnRefund(tx, order, r, planRows, amount);

        // 按渠道回写支付流水已退金额：每条支付行只认自己分摊到的那部分
        for (const row of planRows) {
          const payRow = await tx.one<any>('SELECT * FROM sales_payment WHERE id=? FOR UPDATE', [row.payment_id]);
          if (!payRow) continue;
          const refunded = new Decimal(payRow.refunded_amount ?? 0).add(row.amount);
          const fullyRefunded = refunded.gte(new Decimal(payRow.amount ?? 0).sub(new Decimal('0.005')));
          await tx.update('sales_payment', payRow.id, {
            refunded_amount: refunded.toDecimalPlaces(2).toString(),
            status: fullyRefunded ? 3 : 4,
          });
        }

        // 退款单主渠道 = 分摊金额最大的那条（仅用于列表/小票展示，不影响资金去向）
        const mainRow = planRows.length
          ? planRows.reduce((a, b) => (b.amount.gt(a.amount) ? b : a))
          : null;
        const channelRefNos = planRows
          .map((x) => x.channel_refund_no)
          .filter(Boolean)
          .join(',')
          .slice(0, 100);

        // 1.33.2：把这次退款挂到「执行人正在上的那一班」上。
        // 以前退款没有班次归属：当班退顾客 100 元，收银员点钞少 100，但任何班次的账上
        // 都没有这笔现金支出，交班差异只能靠回忆。后台账号没有未关班次时留空，不硬塞。
        const opUserId = Number(currentUser().userId || 0);
        const opShift = opUserId
          ? await tx.one<any>(
            `SELECT id FROM cashier_shift WHERE store_id=? AND cashier_id=? AND status=1 ORDER BY id DESC LIMIT 1`,
            [Number(cur.store_id || 0), opUserId],
          )
          : null;

        await tx.update('sales_refund', id, {
          // 通道已受理但未终态时保持「退款中」；落账只做一次，重试靠 channel_refund_no 判断
          status: channelResult.status === 'PROCESSING' ? 4 : 5,
          channel: mainRow?.channel ?? cur.channel,
          payment_id: mainRow?.payment_id ?? null,
          channel_refund_no: channelRefNos
            || channelResult.channelRefundNo
            || (channelResult.status === 'PROCESSING' ? `PENDING-${cur.refund_no}` : cur.channel_refund_no ?? null),
          refunded_at: new Date(),
          // 只在确实有班次时写，重试时不会把已挂的班次清掉
          ...(opShift ? { shift_id: Number(opShift.id) } : {}),
        });
        // 退款落账这一跳也记进单据流转轨迹（统一入口与老模块共用同一张轨迹表）
        await logDocTransition(tx, {
          kind: 'sales_refund',
          docNo: String(cur.refund_no),
          docId: id,
          action: channelResult.status === 'PROCESSING' ? 'approve' : 'complete',
          from: 'approved',
          to: channelResult.status === 'PROCESSING' ? 'approved' : 'completed',
          reason: channelResult.status === 'PROCESSING' ? '通道处理中，等待回调' : '退款已完成',
          operatorId: currentUser().userId ?? null,
          operatorName: currentUser().realName || currentUser().username || '',
          storeId: Number(cur.store_id || 0),
          source: 'legacy',
        });
      });
      // 账务流水：退款事务提交之后再记（放事务里会被回滚带走）。
      // 旁路调用，失败只告警；漏记可用 /api/fin/rebuild 补，唯一键保证不翻倍。
      void this.fin.syncRefundOf(id).catch(() => null);
      return this.detail(id);
    } catch (e: any) {
      // 2026-12-27（1.33.0）：以前只有 REFUND_CHANNEL_FAILED 才写状态和原因，
      // 其它异常（参数、库存、通道字典取不到……）一律直接 throw，单子停在 status=4「退款中」、
      // fail_reason 为空，后台看不出为什么卡住，收银员重试还是同样的结果。
      // 现在任何异常都落可见：状态置 6（退款失败）+ 失败原因，成功重试时 status 会被正常覆盖。
      const msg = String(e?.message ?? e ?? '退款失败').slice(0, 300);
      if (e instanceof BizException && e.code === Code.REFUND_CHANNEL_FAILED) {
        await this.db.update('sales_refund', id, { status: 6, fail_reason: e.message });
      } else {
        await this.db.update('sales_refund', id, { status: 6, fail_reason: msg })
          .catch(() => null); // 写状态失败不影响把原始异常抛给前端
      }
      throw e;
    } finally {
      this.cache.unlock(lockKey);
    }
  }

  async detail(id: number) {
    const r = await this.db.one<any>('SELECT * FROM sales_refund WHERE id=?', [id]);
    if (!r) throw new BizException(Code.REFUND_NOT_FOUND, '退款单不存在');
    assertStoreAccess(r.store_id);
    const items = await this.db.query<any[]>('SELECT * FROM sales_refund_item WHERE refund_id=?', [id]);
    return this.vo(r, items);
  }

  async byExternal(extNo: string) {
    const r = await this.db.one<any>('SELECT * FROM sales_refund WHERE external_refund_no=? LIMIT 1', [extNo]);
    if (!r) throw new BizException(Code.REFUND_NOT_FOUND, '退款单不存在');
    return this.detail(r.id);
  }

  async list(status?: number, page = 1, size = 20) {
    const where: string[] = ['1=1'];
    const params: any[] = [];
    // P1：退款单列表按门店隔离（总部切店时只列所选门店）
    const scoped = currentStoreId();
    if (scoped > 0) { where.push('store_id=?'); params.push(scoped); }
    // 机构数据权限：非「全部机构」的账号只能看授权门店
    const scopeIds = storeScopeIds();
    if (scopeIds) { where.push('store_id IN (?)'); params.push(scopeIds); }
    if (status != null) { where.push('status=?'); params.push(status); }
    const w = where.join(' AND ');
    const total = (await this.db.one<any>(`SELECT COUNT(*) c FROM sales_refund WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT * FROM sales_refund WHERE ${w} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return { records: rows.map((r) => this.vo(r, [])), total, page, size };
  }

  /** 门店默认仓库（退单反查不到原出库仓时兜底） */
  /**
   * 阶段一：锁退款单与订单、把状态推进到「退款中」占位、重校验退款上限、
   * 复用或补建渠道分摊计划（已建过绝不再建，防同一笔退款翻倍）。
   */
  private async prepareRefund(id: number): Promise<any> {
    return this.db.transaction(async (tx) => {
      const r0 = await tx.one<any>('SELECT * FROM sales_refund WHERE id=? FOR UPDATE', [id]);
      if (!r0) throw new BizException(Code.REFUND_NOT_FOUND, '退款单不存在');
      assertStoreAccess(r0.store_id);
      if (r0.status === 5) return { done: true as const };
      if (r0.status !== 2 && r0.status !== 4) {
        throw new BizException(Code.REFUND_STATUS_ERROR, '退款单状态不允许执行');
      }
      const order0 = await tx.one<any>('SELECT * FROM sales_order WHERE id=? FOR UPDATE', [r0.order_id]);
      if (!order0) throw new BizException(Code.ORDER_NOT_FOUND, '订单不存在');
      const newRefunded = new Decimal(order0.refunded_amount ?? 0).add(r0.amount);
      if (newRefunded.gt(new Decimal(order0.paid_amount ?? 0))) {
        throw new BizException(Code.REFUND_AMOUNT_EXCEED, '退款金额超出订单实付，已拦截');
      }
      if (r0.status === 2) await tx.update('sales_refund', id, { status: 4 });
      // 拆单退款计划：已经建过的直接复用，绝不再建
      // （以前 status=4 重试会重新 build，同一笔退款被插两套分摊行，金额直接翻倍）
      let plan = await tx.query<any[]>(
        'SELECT * FROM sales_refund_payment WHERE refund_id=? ORDER BY id', [id],
      );
      if (!plan.length) {
        plan = await this.buildRefundPlan(tx, order0, id, r0.refund_no, new Decimal(r0.amount));
      }
      // P0-1 / P0-2：走不走通道，不看退款单状态，只看分摊行里还有没有「没确认成功」的。
      // 这样两种断点都能被「重试」捞回来：
      //   ① 阶段一置了 4、进程在调通道前被杀（以前 needChannel=false → 钱没退、账记已退）
      //   ② 通道返回处理中（以前直接 return done → 永远卡在退款中）
      const pend = plan.filter((x) => Number(x.status) !== 1);
      return { done: false as const, needChannel: pend.length > 0, r: r0, orderNo: order0.order_no, plan };
    });
  }

  /**
   * 阶段二：逐条分摊行调通道退款（幂等号 = 退款单号-行号）。
   * 已成功的行跳过；上次「处理中」的行先查终态；任何一笔失败立即抛出，
   * 只要还有处理中的，整单就不能算已退款。
   */
  private async runChannelRefunds(
    id: number, r: any, needChannel: boolean,
  ): Promise<{ status: string; channelRefundNo?: string | null }> {
    let channelResult: { status: string; channelRefundNo?: string | null } = { status: 'SUCCESS' };
    if (needChannel) {
      const rows = await this.db.query<any[]>(
        'SELECT * FROM sales_refund_payment WHERE refund_id=? ORDER BY id', [id],
      );
      let anyProcessing = false;
      for (const row of rows) {
        // 已确认成功的行不再重复调通道
        if (Number(row.status) === 1) {
          channelResult = { status: 'SUCCESS', channelRefundNo: row.channel_refund_no };
          continue;
        }
        // P0-2：上次通道回「处理中」的行，先用退款单号去通道查终态。
        // 查到成功就补落账、查到失败就置失败让人重试，不再永远卡在「退款中」。
        if (Number(row.status) === 3) {
          // 【查询键口径】通道只认「提交退款时的幂等号」= 退款单号-分摊行id。
          // channel_refund_no 是通道回填号（历史上还被错存成原订单号），只能当兜底，不能当主键。
          const idem = `${r.refund_no}-${row.id}`;
          let q = await this.payment.channelQueryRefund(row.channel, idem, Number(r.store_id) || 0);
          if (q.status === 'FAILED' && row.channel_refund_no && String(row.channel_refund_no) !== idem) {
            q = await this.payment.channelQueryRefund(row.channel, String(row.channel_refund_no), Number(r.store_id) || 0);
          }
          if (q.status === 'SUCCESS') {
            await this.db.execute(
              'UPDATE sales_refund_payment SET status=1, channel_refund_no=?, fail_reason=NULL WHERE id=?',
              [q.channelRefundNo ?? row.channel_refund_no ?? null, row.id],
            );
            channelResult = { status: 'SUCCESS', channelRefundNo: q.channelRefundNo ?? row.channel_refund_no };
            continue;
          }
          if (q.status === 'FAILED') {
            await this.db.execute(
              'UPDATE sales_refund_payment SET status=2, fail_reason=? WHERE id=?',
              [String(q.message ?? '通道退款查询为失败').slice(0, 200), row.id],
            );
            throw new BizException(Code.REFUND_CHANNEL_FAILED,
              `通道退款未成功（${row.channel} ¥${Number(row.amount).toFixed(2)}）：${q.message ?? '查询结果为失败'}，请人工核对后再重试`);
          }
          anyProcessing = true;
          channelResult = { status: 'PROCESSING', channelRefundNo: row.channel_refund_no };
          continue;
        }
        const one = await this.payment.channelRefund(
          row.channel, row.channel_trade_no ?? '', `${r.refund_no}-${row.id}`,
          String(row.amount), Number(r.store_id) || 0,
        );
        if (one.status === 'FAILED') {
          await this.db.execute(
            'UPDATE sales_refund_payment SET status=2, fail_reason=? WHERE id=?',
            [String((one as any).message ?? '通道退款失败').slice(0, 200), row.id],
          );
          throw new BizException(Code.REFUND_CHANNEL_FAILED,
            `通道退款失败（${row.channel} ¥${Number(row.amount).toFixed(2)}）：${(one as any).message ?? ''}`);
        }
        if (one.status === 'PROCESSING') anyProcessing = true;
        await this.db.execute(
          'UPDATE sales_refund_payment SET status=?, channel_refund_no=?, fail_reason=NULL WHERE id=?',
          [one.status === 'PROCESSING' ? 3 : 1, one.channelRefundNo ?? null, row.id],
        );
        channelResult = { status: one.status, channelRefundNo: one.channelRefundNo };
      }
      // 只要还有一笔在处理中，整单就不能算已退款
      if (anyProcessing) {
        channelResult = { status: 'PROCESSING', channelRefundNo: channelResult.channelRefundNo };
      }
    }
    return channelResult;
  }

  /**
   * 退款落账时的库存回滚：按原出库仓库 + 原出库批次分笔加回去（库存行不存在就 upsert 建行，
   * 否则会出现「流水有入库、库存没加，钱已经退给顾客」），同时冲减订单明细已退数量，
   * 最后按仓库汇总写销售退单入库流水（type=4）。
   *
   * 1.50.2 改法：以前只取「最后一条出库明细」的仓库与批号，把整笔退款数量压回最后那一批，
   * 于是多批出货的销售退一次，A 批欠账、B 批多货，而且 addBack 走同批加权会把 B 批的单价也改掉，
   * 历史批成本与门店毛利报表跟着偏。现在按当初出库的每一段原样退回：一批一出、多少退多少、单价不动；
   * 同一订单行多次部分退货时用「已退数量」跳过前面已退的段，不会重复退进同一批。
   */
  private async restoreRefundStock(
    tx: DbLike, id: number, order: any, r: any,
  ): Promise<void> {
    // 回滚库存 + 冲减明细已退数量
    // 注意：与销售出库保持一致——按仓库维度还原，且不因预售标记跳过（售出即出库，退款即入库）
    const refundItems = await tx.query<any[]>('SELECT * FROM sales_refund_item WHERE refund_id=? FOR UPDATE', [id]);
    // 批次口径一单只读一次（1.46.1）：退款整单要么都动批次账、要么都不动
    const batchMethod = await this.batch.method(tx);
    const restored: Array<{ ri: any; oi: any; warehouseId: number; batchNo: string | null; qty: Decimal; price: Decimal }> = [];
    for (const ri of refundItems) {
      const oi = await tx.one<any>('SELECT * FROM sales_order_item WHERE id=? AND order_id=? FOR UPDATE', [ri.order_item_id, r.order_id]);
      if (!oi) continue;
      const qty = new Decimal(ri.refund_qty ?? 0);
      // 该商品在本单的全部出库段：仓库 / 批号 / 数量 / 成本，按出库顺序（一张单可能出过好几个批、好几个仓）
      const segRows = await tx.query<any[]>(
        `SELECT co.warehouse_id, ci.batch_no, ci.qty, ci.cost_price
           FROM stock_change_order co
           JOIN stock_change_item ci ON ci.change_id=co.id
          WHERE co.related_no=? AND co.type=3 AND ci.product_id=?
          ORDER BY co.id ASC, ci.id ASC`,
        [order.order_no, ri.product_id],
      );
      const segments = segRows.map((s) => ({
        warehouseId: Number(s.warehouse_id ?? 0) || 0,
        batchNo: s.batch_no ? String(s.batch_no) : null,
        qty: new Decimal(s.qty ?? 0),
        price: new Decimal(s.cost_price ?? 0),
      }));
      // 出库流水缺失（老单、手工改过的单）时用默认仓 + 明细成本兜底，数量一定要回得去
      const fallbackWh = segments.length
        ? segments[0].warehouseId
        : await this.defaultWarehouseId(tx, order.store_id);
      const alloc = this.batch.allocBack(segments, qty, new Decimal(oi.refund_qty ?? 0), {
        warehouseId: fallbackWh, price: new Decimal(oi.cost_price ?? 0),
      });

      // 库存行：按仓库汇总后一次 upsert（同一商品可能从两个仓出过货）。库存行不存在时
      // （负库存出货、库存行被合并/清理）也要建行，否则「流水有入库、库存没加」，而钱已经退给顾客。
      const byWh = new Map<number, Decimal>();
      for (const a of alloc) byWh.set(a.warehouseId, (byWh.get(a.warehouseId) ?? new Decimal(0)).add(a.qty));
      for (const [wh, q] of byWh) {
        const up = await tx.execute(
          `INSERT INTO inventory (store_id, warehouse_id, product_id, quantity, locked_quantity, available_quantity, cost_price, safety_stock)
           VALUES (?,?,?,?,0,?,?,0)
           ON DUPLICATE KEY UPDATE quantity=quantity+VALUES(quantity), available_quantity=available_quantity+VALUES(available_quantity)`,
          [order.store_id, wh, ri.product_id, q.toString(), q.toString(), new Decimal(oi.cost_price ?? 0).toString()],
        );
        if (!up.affectedRows) {
          throw new BizException(Code.PARAM_ERROR,
            `退货入库失败：商品 #${ri.product_id} 库存未能回写，已中止退款，请检查库存表`);
        }
      }

      // 批次：按分摊段逐段「原价回加」，不回写原批单价；没记批号的老单按退款单号新建一批
      const managed = await this.batch.managed(tx, Number(ri.product_id), batchMethod);
      for (const [idx, a] of alloc.entries()) {
        let batchNo: string | null = null;
        if (managed) {
          batchNo = await this.batch.addBackAtCost(tx, {
            storeId: Number(order.store_id), warehouseId: a.warehouseId, productId: Number(ri.product_id),
            batchNo: a.batchNo, qty: a.qty, price: a.price, sourceType: 5, sourceNo: r.refund_no,
            lineNo: Number(ri.id) * 10 + idx + 1,
          });
        }
        restored.push({ ri, oi, warehouseId: a.warehouseId, batchNo, qty: a.qty, price: a.price });
      }
      await tx.update('sales_order_item', oi.id, {
        refund_qty: new Decimal(oi.refund_qty ?? 0).add(ri.refund_qty).toString(),
      });
    }

    // 写入库流水（销售退单），保证出入库明细连续可查：一个仓库一张单，一行一个分摊段（带原批号与批成本）
    const byWarehouse = new Map<number, typeof restored>();
    for (const x of restored) {
      if (!byWarehouse.has(x.warehouseId)) byWarehouse.set(x.warehouseId, []);
      byWarehouse.get(x.warehouseId)!.push(x);
    }
    for (const [warehouseId, group] of byWarehouse) {
      const changeId = await tx.insert('stock_change_order', {
        store_id: order.store_id, change_no: this.seq.orderNo(order.store_id, 'XT'), type: 4,
        warehouse_id: warehouseId, related_no: r.refund_no,
        // Decimal 累加后回到数字：数量只有到小数点后 3 位，toNumber 不会带出浮点尾巴（金额才用 toFixed 字符串）
        total_qty: group.reduce((s, x) => s.add(x.qty), new Decimal(0)).toDecimalPlaces(3).toNumber(),
        total_amount: group.reduce((s, x) => s.add(x.qty.mul(x.price)), new Decimal(0)).toDecimalPlaces(2).toFixed(2),
        status: 2, operator_id: currentUser().userId, remark: '销售退单入库', created_at: new Date(),
      });
      for (const x of group) {
        await tx.insert('stock_change_item', {
          change_id: changeId, store_id: order.store_id, product_id: x.ri.product_id,
          qty: x.qty.toString(), cost_price: x.price.toDecimalPlaces(2).toString(),
          amount: x.qty.mul(x.price).toDecimalPlaces(2).toFixed(2),
          batch_no: x.batchNo ?? null,
        });
      }
    }
  }

  /**
   * 退款落账时的会员侧冲回：① 退回本单抵扣掉的积分 ② 按占比扣回本单赚的消费积分
   * ③ 储值渠道分摊到的那部分加回余额（混付时不能拿整笔退款额加回储值）。
   * 全部走 member_account_log 流水，账实可对。
   */
  private async revertMemberOnRefund(
    tx: DbLike, order: any, r: any, planRows: any[], amount: Decimal,
  ): Promise<void> {
    // 冲回会员积分/消费：全部按流水记账，账实可对
    if (order.member_id) {
      const m = await tx.one<any>(
        'SELECT id, points FROM member WHERE id=? AND is_deleted=0 FOR UPDATE', [order.member_id],
      );
      if (m) {
        let pts = Number(m.points ?? 0);
        // ① 本单抵扣掉的积分按退款金额占比退回（正数行）
        const backPoints = Number(r.points_refund ?? 0);
        if (backPoints > 0) {
          pts += backPoints;
          await tx.insert('member_account_log', {
            store_id: order.store_id, member_id: order.member_id,
            account_type: 2, change_type: 2, amount: null, points: backPoints, times: null,
            balance_after: null, points_after: pts, related_no: r.refund_no,
            remark: '退款退回抵扣积分', operator_id: currentUser().userId ?? null, created_at: new Date(),
          });
        }
        // ② 本单赚到的消费积分按退款占比扣回（负数行），以前是按退款「金额」当积分数扣，会多扣
        const earnedRow = await tx.one<any>(
          `SELECT COALESCE(SUM(points),0) p FROM member_account_log
           WHERE member_id=? AND account_type=2 AND change_type=3 AND related_no=?`,
          [order.member_id, order.order_no],
        );
        const earned = Number(earnedRow?.p ?? 0);
        const paid = new Decimal(order.paid_amount ?? 0);
        const claw = paid.gt(0) && earned > 0
          ? new Decimal(earned).mul(amount).div(paid).floor().toNumber() : 0;
        const clawReal = Math.min(claw, pts);
        if (clawReal > 0) {
          pts -= clawReal;
          await tx.insert('member_account_log', {
            store_id: order.store_id, member_id: order.member_id,
            account_type: 2, change_type: 3, amount: null, points: -clawReal, times: null,
            balance_after: null, points_after: pts, related_no: r.refund_no,
            remark: '退款扣回消费积分', operator_id: currentUser().userId ?? null, created_at: new Date(),
          });
        }
        await tx.execute(
          'UPDATE member SET total_consumption=GREATEST(total_consumption-?,0), points=? WHERE id=?',
          [amount.toNumber(), pts, order.member_id],
        );
      }
      // ③ 储值支付退回：按本单里「储值渠道」实际分摊到的金额加回余额
      //   （混付时不能拿整笔退款额加回储值，否则现金那部分也变成储值了）
      const balanceBack = planRows
        .filter((x) => isBalanceChannel(x.channel))
        .reduce((s, x) => s.add(x.amount), new Decimal(0));
      if (balanceBack.gt(0)) {
        await writeMemberBalance(tx, {
          memberId: Number(order.member_id), storeId: Number(order.store_id),
          amount: balanceBack, changeType: BALANCE_CHANGE.REFUND,
          relatedNo: r.refund_no, remark: '储值退款退回',
          operatorId: currentUser().userId ?? null,
        });
      }
    }
  }

  private async defaultWarehouseId(db: DbLike, storeId: number): Promise<number> {
    const w = await db.one<any>('SELECT id FROM warehouse WHERE store_id=? ORDER BY id LIMIT 1', [storeId]);
    return w?.id ?? 1;
  }

  /**
   * 生成退款渠道分摊计划：按各支付流水「还剩多少可退」比例分摊退款金额。
   *
   * 为什么必须拆：一笔订单可能是太米积分 + 微信/现金/储值混付，以前按订单主付款方式
   * 整额退，会把微信的钱拿去退太米积分（或反过来），顾客的钱退不回原渠道。
   * 分摊结果落在 sales_refund_payment，逐条调用通道退款，重试时已成功的行不再重复调。
   */
  private async buildRefundPlan(
    tx: DbLike, order: any, refundId: number, refundNo: string, amount: Decimal,
  ): Promise<any[]> {
    const pays = await tx.query<any[]>(
      'SELECT * FROM sales_payment WHERE order_id=? AND status IN (1,4) ORDER BY id', [order.id],
    );
    if (!pays.length) {
      // 0 元单（券/积分全额抵扣、免费兑奖）可能没有可退流水：只退库存，分摊计划为空
      if (amount.lte(0)) return [];
      throw new BizException(Code.REFUND_STATUS_ERROR, '订单没有可退的支付流水，无法退款');
    }
    // 其它退款单（申请中/在途/已退）已经占用的额度
    const used = await tx.query<any[]>(
      `SELECT rp.payment_id, COALESCE(SUM(rp.amount),0) s
         FROM sales_refund_payment rp
         JOIN sales_refund r ON r.id=rp.refund_id
        WHERE r.order_id=? AND rp.refund_id<>? AND r.status IN (1,2,4)
        GROUP BY rp.payment_id`, [order.id, refundId],
    );
    const usedMap = new Map<number, Decimal>();
    for (const u of used) usedMap.set(Number(u.payment_id), new Decimal(u.s ?? 0));
    const free = pays
      .map((p) => ({
        pay: p,
        avail: new Decimal(p.amount ?? 0)
          .sub(new Decimal(p.refunded_amount ?? 0))
          .sub(usedMap.get(Number(p.id)) ?? new Decimal(0))
          .toDecimalPlaces(2),
      }))
      .filter((x) => x.avail.gt(0));
    const totalFree = free.reduce((s, x) => s.add(x.avail), new Decimal(0));
    if (totalFree.lt(amount)) {
      throw new BizException(Code.REFUND_AMOUNT_EXCEED,
        `支付渠道可退额度不足（各渠道合计可退 ¥${totalFree.toFixed(2)}，本次需退 ¥${amount.toFixed(2)}）`);
    }
    const plan: Array<{ pay: any; amount: Decimal }> = [];
    let left = amount;
    free.forEach((x, i) => {
      if (left.lte(0)) return;
      const isLast = i === free.length - 1;
      let take = isLast ? left : amount.mul(x.avail).div(totalFree).toDecimalPlaces(2);
      if (take.gt(x.avail)) take = x.avail;
      if (take.gt(left)) take = left;
      if (take.gt(0)) {
        plan.push({ pay: x.pay, amount: take });
        left = left.sub(take);
      }
    });
    if (left.gt(0) && plan.length) {
      plan[plan.length - 1].amount = plan[plan.length - 1].amount.add(left);
    }
    const rows: any[] = [];
    for (const it of plan) {
      const id = await tx.insert('sales_refund_payment', {
        store_id: order.store_id, refund_id: refundId, refund_no: refundNo,
        payment_id: it.pay.id, channel: it.pay.channel,
        channel_trade_no: it.pay.channel_trade_no ?? null,
        amount: it.amount.toString(), status: 0, created_at: new Date(),
      });
      rows.push({
        id, refund_id: refundId, payment_id: it.pay.id, channel: it.pay.channel,
        channel_trade_no: it.pay.channel_trade_no ?? null, amount: it.amount, status: 0,
      });
    }
    return rows;
  }

  private vo(r: any, items: any[]) {
    const statusText = ['未知', '申请中', '已通过', '已拒绝', '退款中', '已退款', '退款失败'][r.status] ?? '未知';
    return {
      id: r.id, refundNo: r.refund_no, externalRefundNo: r.external_refund_no,
      orderId: r.order_id, refundType: r.refund_type, amount: Number(r.amount),
      reason: r.reason ?? undefined, channel: r.channel,
      status: r.status, statusText,
      pointsRefund: r.points_refund,
      refundedAt: r.refunded_at ?? undefined, createdAt: r.created_at,
      items: items.map((i) => ({
        orderItemId: i.order_item_id, productName: i.product_name ?? undefined,
        refundQty: Number(i.refund_qty), unitPrice: Number(i.unit_price), amount: Number(i.amount),
      })),
    };
  }
}
