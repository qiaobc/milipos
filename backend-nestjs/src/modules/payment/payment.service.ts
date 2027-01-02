import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService, DbLike } from '../../infra/db';
import { CacheService } from '../../infra/cache';
import { SequenceService } from '../../infra/sequence';
import { ProductRulesService } from '../../infra/product-rules';
import { BizException, Code } from '../../common/result';
import { allowNegativeForStore } from '../../common/store-policy';
import { normalizeChannel, normalizeWallet } from '../../common/channel';
import { currentUser, currentStoreId, requirePerm, requestContext } from '../../common/context';
import { ChannelFactory } from './channel.factory';
import { RefundResult } from './channel.interface';
import { OrganizationService } from '../organization/organization.service';
import { InventoryCoreService } from '../supply/inventory-core.service';
import { PointsService } from '../points/points.service';
import { TaimiService } from '../taimi/taimi.service';
import { isTaimiFamily } from '../taimi/taimi-channels';
import { writeMemberBalance, memberBalanceOf, BALANCE_CHANGE } from '../../common/member-balance';
import { FinService } from '../fin/fin.service';

/** 只有这几家通道支持「异步回调」；现金等本地通道没有回调，禁止走 notify 接口 */
const NOTIFY_CHANNELS = new Set(['jucai', 'congmingpay', 'wechat', 'alipay', 'card']);

/** 支付核心：下单 / 确认（幂等：写流水→扣库存→更新订单→加积分）/ 回调 / 查询 */
@Injectable()
export class PaymentService {
  constructor(
    private db: DbService,
    private cache: CacheService,
    private seq: SequenceService,
    private channels: ChannelFactory,
    private org: OrganizationService,
    private rules: ProductRulesService,
    private invCore: InventoryCoreService,
    private points: PointsService,
    private taimi: TaimiService,
    /** 账务中心：收款成功后补一条资金流水（旁路，失败不影响收款） */
    private fin: FinService,
  ) {}

  /** 剩余应收 = 应收 − 已收（混付时扫码/刷卡只能按这个金额下发，否则会多收顾客钱） */
  private remainOf(order: any): Decimal {
    return new Decimal(order.payable_amount ?? 0)
      .sub(new Decimal(order.paid_amount ?? 0))
      .toDecimalPlaces(2);
  }

  /** 统一下单：先核对订单归属与金额，避免把 0.01 元的单下到 100 元的订单上 */
  async createPayment(channel: string, orderNo: string, amount: string, storeId: number, opts?: any) {
    const order = await this.loadOrderScoped(orderNo, storeId);
    this.assertOrderAmount(order, amount);
    const remain = this.remainOf(order);
    if (remain.lte(0)) throw new BizException(Code.PAY_AMOUNT_ERROR, '订单已收满，无需再付款');
    const ch = this.channels.get(channel);
    // 按「剩余应收」下发，不再用整单应收：太米积分先抵一部分后，扫码只该收剩下的钱
    return ch.createPayment(orderNo, remain.toString(), Number(order.store_id), opts);
  }

  /** C扫B 二维码支付（巨彩/聪明付） */
  async createQr(channel: string, orderNo: string, amount: string, opts?: any) {
    const ch: any = this.channels.get(channel);
    if (typeof ch.createQr !== 'function') throw new BizException(Code.PARAM_ERROR, '该支付方式不支持二维码支付');
    const order = await this.loadOrderScoped(orderNo, currentStoreId());
    this.assertOrderAmount(order, amount);
    const remain = this.remainOf(order);
    if (remain.lte(0)) throw new BizException(Code.PAY_AMOUNT_ERROR, '订单已收满，无需再付款');
    // 门店维度：通道参数按订单所属门店取（1 店一套商户号，2 店另一套）
    return ch.createQr(orderNo, remain.toString(), Number(order.store_id) || 0, opts);
  }

  /** 查询通道侧交易（订单状态核对用） */
  queryPayment(channel: string, tradeNo: string) {
    return this.channels.get(channel).query(tradeNo);
  }

  private async loadOrderScoped(orderNo: string, storeId: number): Promise<any> {
    if (!orderNo) throw new BizException(Code.PARAM_ERROR, '订单号不能为空');
    const order = await this.db.one<any>('SELECT * FROM sales_order WHERE order_no=? LIMIT 1', [orderNo]);
    if (!order) throw new BizException(Code.ORDER_NOT_FOUND, '订单不存在');
    const me = currentUser();
    // P0：别店订单不能拿来下单/支付（总部切店时同样只认所选门店）
    if (me.isHeadquarters) {
      if (storeId > 0 && Number(order.store_id) !== Number(storeId)) {
        throw new BizException(Code.FORBIDDEN, '该订单不属于当前所选门店');
      }
    } else if (Number(order.store_id) !== Number(currentStoreId())) {
      throw new BizException(Code.FORBIDDEN, '该订单不属于本门店，拒绝访问');
    }
    return order;
  }

  private assertOrderAmount(order: any, amount: string) {
    const payable = new Decimal(order.payable_amount);
    const given = new Decimal(amount ?? 0);
    if (!given.isFinite() || given.lte(0)) throw new BizException(Code.PAY_AMOUNT_ERROR, '支付金额不合法');
    // 只拦「超出整单应收」和非法值；下发给通道的金额统一用剩余应收（见 createPayment/createQr）
    if (given.gt(payable)) throw new BizException(Code.PAY_AMOUNT_ERROR, '支付金额超出订单应收金额');
  }

  /**
   * 外币收款：前端报的是「顾客实付多少外币」，人民币金额一律用库里的汇率重算，
   * 不信前端传的金额和汇率（否则改一下页面就能少收钱）。
   */
  private async resolveFxAmount(channel: string, amount: Decimal, extra?: any): Promise<{ amount: Decimal; extra?: any }> {
    const fxAmount = extra?.fxAmount != null ? Number(extra.fxAmount) : NaN;
    if (!Number.isFinite(fxAmount) || fxAmount <= 0) return { amount, extra };
    const row = await this.db.one<any>(
      `SELECT code,name,fx_enabled,fx_currency,fx_rate FROM payment_method
        WHERE UPPER(code)=? AND is_deleted=0 LIMIT 1`,
      [String(channel || '').toUpperCase()],
    );
    if (!row) throw new BizException(Code.PARAM_ERROR, '找不到这个收款方式，请刷新后重试');
    if (Number(row.fx_enabled) !== 1) {
      throw new BizException(Code.PARAM_ERROR, `「${row.name}」不是外币收款方式，请按人民币金额收款`);
    }
    const rate = Number(row.fx_rate || 0);
    if (!(rate > 0)) {
      throw new BizException(Code.PARAM_ERROR, `「${row.name}」没有设置折算汇率，请先到收付款方式里补上`);
    }
    const cny = new Decimal(fxAmount).mul(rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    return {
      amount: cny,
      extra: {
        ...(extra || {}), fxAmount, fxRate: rate,
        fxCurrency: row.fx_currency || '', fxName: row.name,
      },
    };
  }

  /** 支付确认（幂等 + 本地锁 + 事务），供 Win exe 主动确认与回调共用 */
  async confirmPay(orderId: number, channel: string, channelTradeNo: string | undefined, amount: Decimal, extra?: any) {
    requirePerm('pos:sell', '收款确认');
    // 通道名先归一：客户端可能传 BALANCE / WxPay / 微信 这类写法，
    // 不归一会出现「储值通道没扣余额」「退款时通道字典取不到」两种坑（见 common/channel.ts）
    channel = normalizeChannel(channel);
    // 外币：先按库中汇率把外币金额折成人民币，后面混付/找零/落库全按人民币走
    const fx = await this.resolveFxAmount(channel, amount, extra);
    amount = fx.amount;
    extra = fx.extra;
    const lockKey = `pos:pay:lock:${orderId}`;
    if (!this.cache.tryLock(lockKey, 10000)) {
      throw new BizException(Code.IDEMPOTENT_CONFLICT, '订单正在处理中，请稍后重试');
    }
    let pendingId = 0;
    try {
      // P0-3：通道已经扣了顾客的钱，本地事务却可能失败（积分不足、库存不足、DB 抖动）。
      // 事务一回滚，sales_payment 也一起没了，交易号只剩客户端内存里 → 顾客被扣款、系统还显示待支付，
      // 收银员再扫一次就是二次扣款。所以先在事务外落一条「支付预登记」，成功/失败都回写状态。
      pendingId = await this.recordPayPending(orderId, channel, channelTradeNo, amount);
      try {
      await this.db.transaction(async (tx) => {
        // 资金幂等以数据库行锁为准：进程内锁只是快速失败，重启/多实例时靠不住
        const order = await tx.one<any>('SELECT * FROM sales_order WHERE id=? FOR UPDATE', [orderId]);
        if (!order) throw new BizException(Code.ORDER_NOT_FOUND, '订单不存在');
        // P0：只能给自己门店的订单收款
        const me = currentUser();
        const scoped = currentStoreId();
        if (me.isHeadquarters) {
          if (scoped > 0 && Number(order.store_id) !== Number(scoped)) {
            throw new BizException(Code.FORBIDDEN, '该订单不属于当前所选门店');
          }
        } else if (Number(order.store_id) !== Number(scoped)) {
          throw new BizException(Code.FORBIDDEN, '该订单不属于本门店，拒绝收款');
        }
        if (order.status === 2) return; // 幂等：已支付直接返回
        if (order.status !== 1) throw new BizException(Code.ORDER_STATUS_ERROR, '订单状态不允许支付');
        const remain = new Decimal(order.payable_amount).sub(new Decimal(order.paid_amount ?? 0));
        // 0 元单（免费兑奖、券或积分全额抵扣）：没有应收也必须往下走，
        // 否则库存不扣、出库流水不写，单子永远挂在「待支付」
        const isZeroOrder = new Decimal(order.payable_amount).lte(0);
        if (remain.lte(0) && !isZeroOrder) return;
        // 混付：允许一笔只收一部分，剩下的由后面的付款方式补（现金 3.00 + 微信 3.58）。
        // 以前这里要求非积分通道必须一次收齐剩余，收银台把混付拆成两笔一提交就整单回滚，
        // 顾客钱收了、后台一笔记不上。收多少记多少，缺的继续挂「待支付」，见 settlePayment。
        if (!isTaimiFamily(channel) && (!amount.isFinite() || amount.lte(0))) {
          throw new BizException(Code.PAY_AMOUNT_ERROR, '支付金额不合法');
        }
        await this.settlePayment(tx, order, channel, channelTradeNo, amount, extra);
      });
      } catch (e) {
        // 记账失败：预登记留着（status=2），后台「支付核对」能看到这笔通道交易号，人工决定退款或补记
        if (pendingId) {
          await this.db.execute(
            'UPDATE payment_pending SET status=2, fail_reason=?, updated_at=NOW() WHERE id=?',
            [String((e as any)?.message ?? e).slice(0, 200), pendingId],
          ).catch(() => null);
        }
        throw e;
      }
      if (pendingId) {
        await this.db.execute('UPDATE payment_pending SET status=1, updated_at=NOW() WHERE id=?', [pendingId]).catch(() => null);
      }
      // 账务流水：事务提交之后再记（放在事务里会被回滚带走，也可能把账记在没落库的单上）。
      // 旁路调用，不 await 成功也不影响收款响应；漏记可用 /api/fin/rebuild 按区间补，唯一键保证不翻倍。
      void this.fin.syncPaymentOfOrder(orderId).catch(() => null);
    } finally {
      this.cache.unlock(lockKey);
    }
  }

  /** 结算落库：支付流水 + 扣库存 + 出库流水 + 订单状态 + 会员储值/积分（主动收款与通道回调共用） */
  private async settlePayment(
    tx: DbLike, order: any, channel: string, channelTradeNo: string | undefined, amount: Decimal, extra?: any,
  ) {
    // 兜底再归一一次：这个函数也被兼容层/回调分支直接调用，入口漏了就靠这里
    channel = normalizeChannel(channel);
    const payable = new Decimal(order.payable_amount);
    const paidBefore = new Decimal(order.paid_amount ?? 0);
    const remain = payable.sub(paidBefore);
    // 0 元单照常落库出库（remain=0 也要扣库存、写流水、把状态置为已支付）
    if (remain.lte(0) && !payable.lte(0)) return;
    // applied：本笔真正抵掉的应收；change：现金多收的找零
    let applied = remain;
    let change = new Decimal(0);
    // 太米积分：外部积分账户实时扣减，扣减成功才继续落库（失败抛错，事务回滚，不白扣库存）
    if (isTaimiFamily(channel)) {
      // 同一单只允许扣一次：客户端重试/重复提交不能再扣顾客的积分
      // （两家积分通道都算：先扣太米再扣鲸有米，等于让收银员绕过「一单只扣一次」）
      const dup = await tx.one<any>(
        "SELECT id FROM sales_payment WHERE order_id=? AND channel IN ('taimi','jingyoumi') AND status=1 LIMIT 1", [order.id],
      );
      if (dup) throw new BizException(Code.PARAM_ERROR, '本单已扣过积分，剩余金额请改用其他付款方式');
      const r = await this.taimi.deduct(tx, order, String(extra?.taimiPhone || ''), remain, channel);
      channelTradeNo = r.bizNo;
      // 太米按整分抵扣（8.01 元 → 8 分 = 8.00 元），只记它真正抵掉的部分，差额留给其他付款方式
      applied = new Decimal(r.covered ?? 0);
      if (applied.lte(0)) throw new BizException(Code.PARAM_ERROR, '太米积分折算后不足抵扣，请改用其他付款方式');
      // 太米会员手机号写进订单备注：万一外部扣分异常，凭小票单号就能查到手机号，再去太米后台核对/人工补扣
      // 备注列 varchar(200)，超长时截断原备注，保证手机号这段一定留得下
      const note = `${(r as any).channelName || '积分'} ${r.phone} 扣${r.points}分`;
      const head = String(order.remark || '').trim();
      let remark = note;
      if (head) {
        const room = 200 - note.length - 3;
        remark = room > 0 ? `${head.slice(0, room)} | ${note}` : note;
      }
      await tx.update('sales_order', order.id, { remark });
      order.remark = remark;
      // 新客自动建档：太米会员第一次到店消费时，本地还没有这个会员，就按太米资料自动建一张会员卡，
      // 之后这单的消费金额、消费次数、本地积分都会记到他名下，下次来直接按手机号就能识别。
      if (!order.member_id) {
        // 先连「已删除」的一起查：会员号 M+手机号 是全局唯一的，以前删过这张卡时如果只查
        // is_deleted=0 就会走新建，撞 uk_member_no 直接抛错把整笔收款回滚掉（这单付不出去）。
        const old = await tx.one<any>(
          'SELECT id, is_deleted FROM member WHERE phone=? ORDER BY (is_deleted=0) DESC, id LIMIT 1', [r.phone],
        );
        let memberId = Number(old?.id || 0);
        if (memberId && Number(old.is_deleted) !== 0) {
          // 老档案复活：保留历史消费与积分，只把删除标记清掉（2026-12-23）
          await tx.execute('UPDATE member SET is_deleted=0, status=1 WHERE id=?', [memberId]);
        }
        if (!memberId) {
          const name = String(r.memberName || '').trim() || `积分会员${r.phone.slice(-4)}`;
          memberId = await tx.insert('member', {
            // 太米会员是全公司共享的会员池：store_id=0 表示不归属单店，所有门店都能按手机号识别
            store_id: 0,
            member_no: `M${r.phone}`,
            name: name.slice(0, 50),
            phone: r.phone,
            card_type: 1,
            register_source: String((r as any).channelName || '积分通道').slice(0, 20),
            remark: `积分通道同步建档 会员ID ${r.memberId}`.slice(0, 200),
            balance: 0, points: 0, total_consumption: 0, consumption_count: 0, status: 1,
          });
        }
        order.member_id = memberId;
        await tx.update('sales_order', order.id, { member_id: memberId });
      }
    }
    // 储值支付必须有会员：没有会员就没有余额可扣，以前不校验会直接「免单」。
    const isBalance = channel === 'balance';
    if (isBalance && !order.member_id) {
      throw new BizException(Code.PARAM_ERROR, '储值支付需要先识别会员，请重新结算');
    }
    if (isBalance) {
      // 先按流水汇总查一次余额，余额不足立刻提示（不白扣库存、不白写流水）。
      // 混付时储值只承担一部分，按「本笔实际要抵的金额」校验，不是整单剩余。
      const bal = await memberBalanceOf(tx, Number(order.member_id));
      const need = Decimal.min(amount, remain);
      if (bal.lt(need)) {
        throw new BizException(Code.PAY_AMOUNT_ERROR,
          `会员储值余额不足：当前 ¥${bal.toFixed(2)}，本单还需收 ¥${need.toFixed(2)}`);
      }
    }
    if (!isTaimiFamily(channel)) {
      // 现金/扫码等：本笔最多抵掉剩余应收，缺的留给下一笔（混付），多收的是找零。
      // 以前这里 amount<remain 直接抛「支付金额不足」，混付第二笔永远进不来。
      applied = Decimal.min(amount, remain);
      change = amount.gt(remain) ? amount.sub(remain) : new Decimal(0);
    }

    // P1-2：同一订单 + 同一通道交易号只能入账一次。
    // 不做数据库唯一索引的原因：积分通道 Demo 模式对任何订单都返回同一个固定交易号
    // （本地库实测 4 张不同订单共用 TAIMI-SELFTEST），唯一索引会误伤这些正常单。
    if (channelTradeNo && !isTaimiFamily(channel)) {
      const dupPay = await tx.one<any>(
        'SELECT id FROM sales_payment WHERE order_id=? AND channel=? AND channel_trade_no=? AND status=1 LIMIT 1',
        [order.id, channel, channelTradeNo],
      );
      if (dupPay) {
        throw new BizException(Code.IDEMPOTENT_CONFLICT, '该笔通道交易已入账，请勿重复收款');
      }
    }

    // 支付流水：金额写实际到账，不写整单应收，否则多笔支付加起来会超过订单金额
    // 外币收款：amount 仍是人民币（对账口径不变），另外存币种/汇率/外币金额快照，事后能复核
    const fxAmount = extra?.fxAmount != null ? Number(extra.fxAmount) : null;
    const fxSnapshot = fxAmount && fxAmount > 0
      ? { fx_currency: extra?.fxCurrency || null, fx_rate: extra?.fxRate != null ? String(extra.fxRate) : null, fx_amount: fxAmount.toFixed(2) }
      : {};
    // 钱包类型（1.35.0）：扫码收款时顾客用的是微信/支付宝/云闪付。
    // 只认白名单，空或乱七八糟的值一律写 null——报表按 channel+wallet 分组，
    // 脏值会把「微信巨彩付」拆成几十个小项，统计页就废了。
    const wallet = normalizeWallet(extra?.wallet);
    await tx.insert('sales_payment', {
      store_id: order.store_id, order_id: order.id, pay_no: this.seq.payNo(),
      channel, channel_trade_no: channelTradeNo ?? null, wallet,
      amount: applied.toString(), refunded_amount: '0.00', status: 1, paid_at: new Date(),
      ...fxSnapshot,
    });

    // 储值：每一笔储值收款当场扣余额。
    // 以前这段在「收满才落库」的块里，混付时储值常常是中间那一笔，被上面的提前 return 跳过，
    // 最后收满的是微信/现金 → 储值一分没扣、顾客白付（本地实测现金2+储值2.58+微信2 余额没动）。
    if (isBalance && order.member_id) {
      await writeMemberBalance(tx, {
        memberId: Number(order.member_id), storeId: Number(order.store_id),
        amount: applied.neg(), changeType: BALANCE_CHANGE.CONSUME,
        relatedNo: order.order_no, remark: '储值支付',
        operatorId: requestContext.getStore()?.user?.userId ?? null,
      });
    }

    const paidNow = paidBefore.add(applied);
    // 还没收满（典型：太米抵了 8.00，还差 0.01）：订单继续挂在「待支付」，库存不扣，等补收完再落库
    if (paidNow.lt(payable.sub(new Decimal('0.005')))) {
      await tx.update('sales_order', order.id, {
        payment_method: order.payment_method || channel,
        paid_amount: paidNow.toString(), change_amount: change.toString(),
      });
      return;
    }

    // 扣库存（所有商品均扣，含预售：零售场景下预售同样是出库）
    // 口径统一走 InventoryCoreService，保证与其它出库入口一致
    const items = await tx.query<any[]>('SELECT * FROM sales_order_item WHERE order_id=?', [order.id]);
    // 是否允许负库存：门店档案里选了「允许/不允许」就以门店为准，否则回落系统设置
    const allowNegative = await allowNegativeForStore(this.db, order.store_id, this.rules);
    const deducted = await this.invCore.deduct(tx, order.store_id, items, allowNegative);
    // 写出库流水，供「出入库明细 / 进销存汇总」查询
    await this.invCore.writeSalesOutbound(tx, order.store_id, order.order_no, deducted);
    // 1.46.0 批次结算：按批管理的商品，出库成本按「被扣那一批的单价」算。
    // 这里把实际出库成本回写到销售明细，否则毛利表仍按移动加权成本算，批次结算等于白做。
    // 同一商品多行时折成平均单价回写（成本总额仍然正确）；没命中任何批次就保持原值。
    const costAgg = new Map<number, { qty: Decimal; amount: Decimal }>();
    for (const d of deducted) {
      const pid = Number(d.item?.product_id || 0);
      if (!pid) continue;
      const cur = costAgg.get(pid) ?? { qty: new Decimal(0), amount: new Decimal(0) };
      cur.qty = cur.qty.add(d.qty);
      cur.amount = cur.amount.add(d.qty.mul(d.cost ?? 0));
      costAgg.set(pid, cur);
    }
    for (const [pid, agg] of costAgg) {
      if (agg.qty.lte(0)) continue;
      const unit = agg.amount.div(agg.qty).toDecimalPlaces(2);
      await tx.execute(
        'UPDATE sales_order_item SET cost_price=? WHERE order_id=? AND product_id=?',
        [unit.toString(), order.id, pid],
      );
    }

    await tx.update('sales_order', order.id, {
      status: 2, payment_method: order.payment_method || channel, paid_amount: payable.toString(),
      change_amount: change.toString(), refunded_amount: '0.00', paid_at: new Date(),
    });

    // 会员积分：先扣抵扣积分，再按实收金额累加消费积分（都要落账户流水）
    if (order.member_id) {
      const member = await tx.one<any>(
        'SELECT id, points FROM member WHERE id=? AND is_deleted=0 FOR UPDATE', [order.member_id],
      );
      if (!member) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
      let points = Number(member.points ?? 0);
      const used = Number(order.points_used ?? 0);
      if (used > 0) {
        if (points < used) throw new BizException(Code.POINTS_NOT_ENOUGH, '会员积分不足，无法完成积分抵扣');
        points -= used;
        await tx.insert('member_account_log', {
          store_id: order.store_id, member_id: order.member_id,
          account_type: 2, change_type: 2, amount: null, points: -used, times: null,
          balance_after: null, points_after: points, related_no: order.order_no,
          remark: '积分抵扣', created_at: new Date(),
        });
      }
      // 储值扣款已上移到「插入支付流水之后」当场执行（混付中间笔也要扣），这里不再重复
      // 消费积分：按积分规则逐行计算（可区分会员卡 / 品类 / 品牌 / 商品 / 供应商 / 会员日倍数）
      const earnRes = await this.points.earnForOrder(tx, order);
      const earn = Number(earnRes.points) || 0;
      if (earn > 0) {
        points += earn;
        await tx.insert('member_account_log', {
          store_id: order.store_id, member_id: order.member_id,
          account_type: 2, change_type: 3, amount: null, points: earn, times: null,
          balance_after: null, points_after: points, related_no: order.order_no,
          remark: '消费积分', created_at: new Date(),
        });
      }
      // P1-6：积分改成增量回写（points=points+delta），不再把读出来的绝对值写回去 ——
      // 否则并发路径（太米同步、后台手工调分、冲正）刚加的积分会被这一笔覆盖掉。
      // P2-6：金额一律以字符串进 SQL，不经过 JS float。
      const pointsDelta = points - Number(member.points ?? 0);
      await tx.execute(
        'UPDATE member SET total_consumption=total_consumption+?, consumption_count=consumption_count+1, points=points+? WHERE id=?',
        [payable.toString(), pointsDelta, order.member_id],
      );
    }
  }

  /** 支付回调：验签 → 解析订单号 → 幂等确认 */
  async handleNotify(channel: string, params: Record<string, string>) {
    // P0：现金等本地收款没有异步回调，不允许通过 notify 把订单改成「已支付」（否则可伪造回调白嫖）
    if (!NOTIFY_CHANNELS.has(channel)) {
      throw new BizException(Code.PARAM_ERROR, `支付方式 ${channel} 不支持异步回调`);
    }
    const ch = this.channels.get(channel);
    const orderNo = params.mchOrderNo || params.outTradeNo || params.out_trade_no || params.orderNo;
    const tradeNo = params.transactionId || params.tradeNo || params.trade_no || params.transaction_id || params.traceNo;
    const order = await this.db.one<any>('SELECT * FROM sales_order WHERE order_no=? LIMIT 1', [orderNo]);
    if (!order) throw new BizException(Code.ORDER_NOT_FOUND, '回调订单不存在');
    // 注入通道密钥供验签使用（不落库、不外泄）；每家门店可能各有一套商户号/密钥，按订单门店取
    const verifyParams = { ...params };
    if (channel === 'jucai' || channel === 'congmingpay') {
      const { config } = await this.org.channelConfig(
        channel === 'jucai' ? 'JUCAI' : 'CONGMINGPAY', Number(order.store_id) || 0,
      );
      if (channel === 'jucai') (verifyParams as any).__config = config;
      else (verifyParams as any).__secret = config.key || config.secret;
    }
    if (!params?.sign || !ch.verifyNotify(verifyParams, params.sign)) {
      throw new BizException(Code.SIGN_ERROR, '支付回调签名验证失败');
    }
    // 巨彩回调口径：mchOrderNo / returnCode=000000 / amount 单位「分」
    if (channel === 'jucai') {
      const rc = String(params.returnCode ?? params.return_code ?? '');
      if (rc && rc !== '000000' && rc !== '0') {
        throw new BizException(Code.PAY_AMOUNT_ERROR, '支付未成功（' + rc + '）');
      }
    }
    // P2-5：聪明付（及其他带状态字段的通道）回调也要校验交易状态。
    // 以前只有巨彩校验了状态，通道推一条 NOTPAY/CLOSED 也会被当成收款成功入账。
    if (channel === 'congmingpay') {
      const st = String(params.transStat ?? params.tradeStatus ?? params.trade_status ?? params.status ?? '').toUpperCase();
      const okStates = ['', 'SUCCESS', 'TRADE_SUCCESS', 'PAID', 'PAY_SUCCESS', '2', '3'];
      if (!okStates.includes(st)) {
        throw new BizException(Code.PAY_AMOUNT_ERROR, `支付未成功（状态 ${st}），不予入账`);
      }
    }
    let amountStr = params.amount || params.total_fee || params.total_amount;
    // 巨彩金额是「分」整数，转成元再比对/入账，否则会把 3.80 记成 380 元
    if (channel === 'jucai' && amountStr) amountStr = new Decimal(amountStr).div(100).toString();
    if (Number(order.status) !== 1) return { ok: true, idempotent: true };  // 已支付/已关闭：回调重复到达直接确认
    // 混付时通道回调上来的是「剩余应收」（太米积分先抵掉一部分后剩下的钱），
    // 不能再拿整单应收当基准，否则混付订单的回调会被误判成「金额不足」而拒掉
    const remain = this.remainOf(order);
    if (remain.lte(0)) return { ok: true, idempotent: true };
    const amount = amountStr ? new Decimal(amountStr) : remain;
    if (!amount.isFinite() || amount.lte(0)) {
      throw new BizException(Code.PAY_AMOUNT_ERROR, '回调金额不合法');
    }
    // 容忍 1 分的四舍五入误差，超出上下界都不入账，留给人工核对
    if (amount.lt(remain.sub(new Decimal('0.01')))) {
      throw new BizException(Code.PAY_AMOUNT_ERROR, `回调金额 ¥${amount.toFixed(2)} 小于剩余应收 ¥${remain.toFixed(2)}，请人工核对`);
    }
    if (amount.gt(remain.add(new Decimal('0.01')))) {
      throw new BizException(Code.PAY_AMOUNT_ERROR, `回调金额 ¥${amount.toFixed(2)} 大于剩余应收 ¥${remain.toFixed(2)}，已拦截，请人工核对`);
    }
    // 回调是通道发起的，没有登录态：这里按订单所属门店落上下文内的门店校验
    // 钱包类型：巨彩回调带 wayCode，顺手记下来（回调先到、收银台后查也能拿到明细）
    await this.confirmPayByNotify(order.id, channel, tradeNo, amount, normalizeWallet(params.wayCode) ?? undefined);
  }

  /** 回调专用确认：不要求登录态，但仍走同一套幂等/扣库存逻辑 */
  private async confirmPayByNotify(
    orderId: number, channel: string, tradeNo: string | undefined, amount: Decimal, wallet?: string,
  ) {
    channel = normalizeChannel(channel);
    const lockKey = `pos:pay:lock:${orderId}`;
    if (!this.cache.tryLock(lockKey, 10000)) throw new BizException(Code.IDEMPOTENT_CONFLICT, '订单正在处理中，请稍后重试');
    try {
      await this.db.transaction(async (tx) => {
        const order = await tx.one<any>('SELECT * FROM sales_order WHERE id=? FOR UPDATE', [orderId]);
        if (!order) throw new BizException(Code.ORDER_NOT_FOUND, '订单不存在');
        if (Number(order.status) === 2) return;
        if (Number(order.status) !== 1) throw new BizException(Code.ORDER_STATUS_ERROR, '订单状态不允许支付');
        await this.settlePayment(tx, order, channel, tradeNo, amount, { wallet });
      });
    } finally {
      this.cache.unlock(lockKey);
    }
  }

  /**
   * P0-3 支付预登记：只登记「通道已扣款、带外部交易号」的收款。
   * 现金/储值/积分没有外部交易号，丢了也能按订单重算，不需要。
   * 预登记写失败绝不能挡住收款本身，所以整体吞异常返回 0。
   */
  private async recordPayPending(
    orderId: number, channel: string, tradeNo: string | undefined, amount: Decimal,
  ): Promise<number> {
    const no = String(tradeNo || '').trim();
    if (!no) return 0;
    try {
      const o = await this.db.one<any>('SELECT order_no, store_id FROM sales_order WHERE id=?', [orderId]);
      if (!o) return 0;
      return await this.db.insert('payment_pending', {
        store_id: o.store_id, order_id: orderId, order_no: o.order_no,
        channel, channel_trade_no: no, amount: amount.toString(),
        status: 0, created_at: new Date(),
      });
    } catch {
      // trade_no 撞唯一键 = 同一笔重试/重复回调，不重复登记
      return 0;
    }
  }

  /** P0-3 待核对支付：status 2=记账失败（钱可能已扣）、0=预登记后没有回写（进程中断）
   *  2026-12-27（1.34.8）新增 3=收银台等待超时、通道结果未确认（顾客可能仍在输入密码）
   *  2026-12-27（1.35.1）新增 4=顾客主动取消 / 通道已关闭这笔订单（明确没收到钱，不需要核对补记）
   *
   * 为什么要单独记一条「取消」：收银台以前只知道「付款失败」，后台也当普通失败；
   * 店长想查「今天有多少单是顾客扫了又取消」时无从查起，只能靠猜。
   * 记成 4 之后既不占「待核对」列表（status=3 才是要人跟进的），又能统计与追溯。
   */
  async reportWaiting(dto: {
    orderNo?: string; orderId?: number; channel: string; tradeNo: string;
    amount?: string | number; hint?: string; result?: string;
  }) {
    requirePerm('pos:sell', '支付结果上报');
    const channel = normalizeChannel(String(dto?.channel || ''));
    const tradeNo = String(dto?.tradeNo || '').trim();
    if (!tradeNo) throw new BizException(Code.PARAM_ERROR, '通道流水号不能为空');
    // 只认本门店的订单：总部切店时也按所选门店校验
    const order = Number(dto?.orderId) > 0
      ? await this.db.one<any>('SELECT id, order_no, store_id, payable_amount FROM sales_order WHERE id=?', [Number(dto.orderId)])
      : await this.db.one<any>('SELECT id, order_no, store_id, payable_amount FROM sales_order WHERE order_no=? LIMIT 1', [String(dto?.orderNo || '')]);
    if (!order) throw new BizException(Code.ORDER_NOT_FOUND, '订单不存在');
    const scope = currentStoreId();
    if (scope > 0 && Number(order.store_id) !== Number(scope)) {
      throw new BizException(Code.FORBIDDEN, '该订单不属于当前所选门店');
    }
    const amount = new Decimal(dto?.amount ?? order.payable_amount ?? 0).toDecimalPlaces(2);
    // 上报类型：cancel=顾客取消/订单已关闭（终态，不用核对）；其余按「等待超时、结果未确认」
    const cancelled = String(dto?.result || '').toLowerCase() === 'cancelled';
    const status = cancelled ? 4 : 3;
    const why = String(dto?.hint
      || (cancelled ? '顾客在手机上取消了支付（通道已关闭这笔订单），没有收到钱' : '收银台等待超时，通道结果未确认（顾客可能仍在输入支付密码）')
    ).slice(0, 200);
    const exist = await this.db.one<any>(
      'SELECT id, status FROM payment_pending WHERE channel=? AND channel_trade_no=? LIMIT 1', [channel, tradeNo],
    );
    if (exist) {
      // 已经入账（status=1）的不能被「未确认 / 取消」覆盖；重复上报只刷新原因
      if (Number(exist.status) !== 1) {
        await this.db.execute(
          'UPDATE payment_pending SET status=?, fail_reason=?, updated_at=NOW() WHERE id=?', [status, why, exist.id],
        ).catch(() => null);
      }
      return { id: Number(exist.id), created: false };
    }
    const id = await this.db.insert('payment_pending', {
      store_id: order.store_id, order_id: order.id, order_no: order.order_no,
      channel, channel_trade_no: tradeNo, amount: amount.gt(0) ? amount.toString() : '0.00',
      status, fail_reason: why, created_at: new Date(),
    });
    return { id, created: true };
  }

  /**
   * 后台「支付核对」里对一条待核对记录重新查通道并补记账（1.34.8）。
   * 场景：收银台扫码后等待超时（顾客在手机上输密码超过 90 秒），收银台先记成
   * 「等待超时结果未确认」；顾客其实付款成功了。后台点一下核对，通道回成功就直接补记，
   * 不用收银员跑到收银台重扫（重扫就是二次扣款）。
   */
  async reconfirmPending(id: number) {
    requirePerm('pos:sell', '支付核对');
    const row = await this.db.one<any>('SELECT * FROM payment_pending WHERE id=?', [id]);
    if (!row) throw new BizException(Code.ORDER_NOT_FOUND, '核对记录不存在');
    const scoped = currentStoreId();
    if (scoped > 0 && Number(row.store_id) !== Number(scoped)) {
      throw new BizException(Code.FORBIDDEN, '该记录不属于当前所选门店');
    }
    // 已入账的直接回「已记账」，避免重复补记
    if (Number(row.status) === 1) return { status: 'PAID', message: '这笔已经记账，无需再核对' };
    const channel = normalizeChannel(String(row.channel || ''));
    const tradeNo = String(row.channel_trade_no || '').trim();
    if (!tradeNo) throw new BizException(Code.PARAM_ERROR, '这条记录没有通道流水号，无法查通道');
    let q: any;
    try {
      q = await this.channels.get(channel).query(tradeNo);
    } catch (e: any) {
      // 通道查询失败（网络/参数）不当成「没付款」，只把原因写回去让后台看得见
      await this.db.execute(
        'UPDATE payment_pending SET fail_reason=?, updated_at=NOW() WHERE id=?',
        [`通道查询失败：${String(e?.message || e).slice(0, 150)}`, id],
      ).catch(() => null);
      throw new BizException(Code.CHANNEL_ERROR, `通道查询失败：${e?.message || e}`);
    }
    const st = String(q?.status || '').toUpperCase();
    if (st === 'SUCCESS') {
      // 补记走正常记账通道（幂等：订单已支付会直接返回），成功后才把核对记录置为已记账
      await this.confirmPay(
        Number(row.order_id), channel, tradeNo,
        new Decimal(row.amount ?? 0), { fromReconfirm: true },
      );
      await this.db.execute(
        'UPDATE payment_pending SET status=1, fail_reason=NULL, updated_at=NOW() WHERE id=?', [id],
      ).catch(() => null);
      return { status: 'PAID', message: '通道已确认收款，已补记账（订单余额同步更新）' };
    }
    if (st === 'PAYING' || st === 'PROCESSING') {
      await this.db.execute(
        'UPDATE payment_pending SET fail_reason=?, updated_at=NOW() WHERE id=?',
        ['通道仍在支付中（顾客可能还在输密码），稍后再点核对', id],
      ).catch(() => null);
      return { status: 'PAYING', message: '通道仍在支付中，稍后再核对一次' };
    }
    // 顾客已取消 / 通道已关闭 / 查无此单：都是「这笔没收到钱」的终态，收银员该重新收款（1.35.1）
    if (st === 'CANCELLED' || st === 'NOTFOUND') {
      const label = st === 'CANCELLED' ? '顾客已取消支付（通道已关闭这笔订单）' : '通道查不到这笔支付记录';
      await this.db.execute(
        'UPDATE payment_pending SET status=2, fail_reason=?, updated_at=NOW() WHERE id=?',
        [`${label}，这笔没收到钱，需要重新收款`, id],
      ).catch(() => null);
      return { status: st, message: `${label}，这笔没收到钱，需要重新收款` };
    }
    // 通道明确失败/查无此单：保留记录，写清原因，由收银员决定是否重新收款
    await this.db.execute(
      'UPDATE payment_pending SET status=2, fail_reason=?, updated_at=NOW() WHERE id=?',
      [`通道返回「${q?.message || st || '未知'}」，这笔没收到钱，需要重新收款`, id],
    ).catch(() => null);
    return { status: 'FAILED', message: q?.message || '通道查无此单或已关闭，需要重新收款' };
  }

  async listPayPending(status?: number, page = 1, size = 20) {
    requirePerm('pos:sell');
    const where: string[] = ['1=1'];
    const params: any[] = [];
    const scoped = currentStoreId();
    if (scoped > 0) { where.push('store_id=?'); params.push(scoped); }
    if (status != null) { where.push('status=?'); params.push(status); }
    const w = where.join(' AND ');
    const total = (await this.db.one<any>(`SELECT COUNT(*) c FROM payment_pending WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT * FROM payment_pending WHERE ${w} ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return {
      records: rows.map((r) => ({
        id: Number(r.id), orderId: Number(r.order_id), orderNo: r.order_no,
        channel: r.channel, channelTradeNo: r.channel_trade_no,
        amount: Number(r.amount), status: Number(r.status),
        statusText: ['预登记', '已记账', '记账失败待核对', '等待超时结果未确认', '顾客已取消/订单已关闭'][Number(r.status)] ?? '未知',
        failReason: r.fail_reason ?? undefined, createdAt: r.created_at,
      })),
      total, page, size,
    };
  }

  /** 通道退款（供 RefundService 调用）；storeId 用于取该门店的通道商户参数 */
  async channelRefund(channel: string, tradeNo: string, refundNo: string, amount: string, storeId = 0): Promise<RefundResult> {
    return (this.channels.get(channel) as any).refund(tradeNo, refundNo, amount, storeId);
  }

  /**
   * 通道退款结果查询（P0-2）：给「退款中」的单核对终态用。
   * 通道没实现查询、或查询本身报错时一律回 PROCESSING —— 宁可不落账，也不能猜成已退。
   */
  async channelQueryRefund(channel: string, refundNo: string, storeId = 0): Promise<RefundResult> {
    const ch: any = this.channels.get(channel);
    if (!ch || typeof ch.queryRefund !== 'function') {
      return { status: 'PROCESSING', message: '该通道不支持退款结果查询，请到通道后台人工确认' };
    }
    try {
      return await ch.queryRefund(refundNo, storeId);
    } catch (e: any) {
      return { status: 'PROCESSING', message: e?.message || '退款查询失败' };
    }
  }

  /** 读取全局数值配置（sys_config.store_id=0） */
  private async configNumber(db: any, key: string, fallback: number): Promise<Decimal> {
    const row: any = await db.one(
      'SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=? LIMIT 1', [key],
    );
    const v = Number(row?.config_value);
    return new Decimal(Number.isFinite(v) ? v : fallback);
  }
}
