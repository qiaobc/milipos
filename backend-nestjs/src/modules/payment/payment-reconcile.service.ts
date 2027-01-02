import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { LoginUser, requestContext } from '../../common/context';
import { PaymentService } from './payment.service';

/**
 * 支付挂起的后台自动核对（1.36.1）
 * ----------------------------------------------------------------------------
 * 表：payment_pending（支付预登记 / 待核对台账）
 *   status 0=预登记后没回写（进程中断） 1=已记账 2=记账失败待核对
 *          3=收银台等待超时、通道结果未确认 4=顾客取消/通道关闭
 *
 * 为什么要有这个定时器：
 *   收银台等 30 秒拿不到结果就落一条 status=3 让收银员别干等，顾客却在第 40 秒
 *   才输完密码付成功。以前只能等收银员或店长想起去后台点「核对」，一旦忘了，
 *   这笔钱就是「通道收到、系统没记」，日结对不上。现在后台每分钟自己查一次通道，
 *   成功就补记账、明确取消就写清原因，人只需要处理「还在支付中」的单。
 *
 * 口径（与手动「重新核对」完全一致，复用 PaymentService.reconfirmPending）：
 *   - 只查 3 类待办：0 / 2 / 3；已记账(1)、已取消(4) 不再动；
 *   - 记录创建满 60 秒才查（顾客可能正在输密码，太早查只会拿到「支付中」）；
 *   - 同一条记录上次被查过不到 120 秒就跳过，别把通道当轮询器打；
 *   - status=2（记账失败）只自动跟 24 小时，超过 24 小时的交人工，避免长期刷日志；
 *   - 单轮最多 30 条；一轮没跑完下一轮不重入。
 *
 * 环境变量：PAY_RECONCILE_DISABLED=1 可整体关掉（排障、压测时用）。
 * 没有请求上下文时，本服务用「系统账号」伪造一份上下文跑核对：
 * 复用 confirmPay 时会用到 currentUser()/currentStoreId()，不伪造会直接抛「未登录」。
 */
@Injectable()
export class PaymentReconcileService implements OnModuleInit {
  private readonly logger = new Logger('PayReconcile');
  private timer?: ReturnType<typeof setInterval>;
  /** 重入锁：上一轮还在查通道时不再开新的一轮 */
  private running = false;

  constructor(private db: DbService, private pay: PaymentService) {}

  onModuleInit() {
    if (process.env.PAY_RECONCILE_DISABLED === '1') {
      this.logger.warn('支付挂起自动核对已按环境变量关闭（PAY_RECONCILE_DISABLED=1）');
      return;
    }
    // 启动 90 秒后先跑一轮（错开启动时的自迁移/缓存预热），之后每 60 秒一轮
    const first = setTimeout(() => void this.tick(), 90_000);
    if (typeof (first as any).unref === 'function') (first as any).unref();
    this.timer = setInterval(() => void this.tick(), 60_000);
    if (typeof (this.timer as any).unref === 'function') (this.timer as any).unref();
  }

  private async tick() {
    try {
      const r = await this.runOnce();
      // 只有真的补记了或判定为「没收到钱」才写日志，避免每分钟刷一条空跑记录
      if (r.paid || r.closed || r.failed) {
        this.logger.log(
          `支付自动核对：查 ${r.checked} 条，补记账 ${r.paid} 条，仍在支付中 ${r.paying} 条，` +
          `顾客取消/关闭 ${r.closed} 条，失败 ${r.failed} 条`,
        );
      }
    } catch (e: any) {
      this.logger.warn('支付自动核对失败：' + (e?.message || e));
    }
  }

  /**
   * 跑一轮核对。storeId>0 时只看这家门店（后台手动触发时按当前所选门店传）。
   * 返回各类结果计数，供接口与日志使用。
   */
  async runOnce(opts?: { storeId?: number; limit?: number }): Promise<{
    checked: number; paid: number; paying: number; closed: number; failed: number; errors: number;
  }> {
    const result = { checked: 0, paid: 0, paying: 0, closed: 0, failed: 0, errors: 0 };
    if (this.running) return result;
    this.running = true;
    try {
      const limit = Math.max(1, Math.min(200, Math.floor(Number(opts?.limit) || 30)));
      const storeId = Math.max(0, Math.floor(Number(opts?.storeId) || 0));
      // 通道流水号是查单的唯一依据，没有流水号的本地通道（现金/储值/积分/券）本来就不会入这张表
      const where = [
        'status IN (0,2,3)',
        "channel_trade_no IS NOT NULL AND channel_trade_no <> ''",
        'created_at <= (NOW() - INTERVAL 60 SECOND)',
        // 复查间隔按状态分开：等超时(3)/预登记(0) 2 分钟一次就够；已判「没收到钱」(2) 半小时一次，
        // 别把通道当轮询器打。updated_at 是可空列（老记录、手工插的都空），NULL 当「很久没查过」放过。
        '((status <> 2 AND (updated_at IS NULL OR updated_at <= (NOW() - INTERVAL 120 SECOND)))'
        + ' OR (status = 2 AND (updated_at IS NULL OR updated_at <= (NOW() - INTERVAL 1800 SECOND))))',
        // 记账失败(2) 只自动跟 24 小时，更早的交人工处理
        '(status <> 2 OR created_at >= (NOW() - INTERVAL 24 HOUR))',
      ];
      const params: any[] = [];
      if (storeId > 0) { where.push('store_id=?'); params.push(storeId); }
      const rows = await this.db.query<any[]>(
        `SELECT id, store_id, channel, channel_trade_no, amount, status
         FROM payment_pending WHERE ${where.join(' AND ')} ORDER BY id ASC LIMIT ?`,
        [...params, limit],
      );
      for (const row of rows) {
        const id = Number(row.id);
        const rowStore = Number(row.store_id) || 0;
        result.checked++;
        let res: any;
        try {
          // 伪造「系统超管 + 该门店」的请求上下文：reconfirmPending/confirmPay 内部会取
          // currentUser()、currentStoreId() 做门店归属校验和 pos:sell 权限校验
          res = await requestContext.run(
            { user: this.systemUser(), storeId: rowStore },
            () => this.pay.reconfirmPending(id),
          );
        } catch (e: any) {
          // 「订单正在处理中」这类并发冲突不算错，下一轮再来
          const msg = String(e?.message || e);
          if (msg.includes('正在处理中')) continue;
          result.errors++;
          this.logger.warn(`支付自动核对 #${id} 失败：${msg.slice(0, 160)}`);
          continue;
        }
        const st = String(res?.status || '').toUpperCase();
        if (st === 'PAID') result.paid++;
        else if (st === 'PAYING' || st === 'PROCESSING') result.paying++;
        else if (st === 'CANCELLED' || st === 'NOTFOUND') result.closed++;
        else result.failed++;
      }
      return result;
    } finally {
      this.running = false;
    }
  }

  /**
   * 定时任务用的系统账号：超管身份、总部视角，门店由 requestContext.storeId 指定。
   * 不是真实用户，只用于让权限校验与门店归属校验通过；所有动作仍写进 payment_pending 备注。
   */
  private systemUser(): LoginUser {
    return {
      userId: 0,
      username: 'system',
      realName: '系统自动核对',
      storeId: null,
      userType: 3,
      isHeadquarters: true,
      roles: [],
      permCodes: [],
      isSuper: true,
      limits: { maxDiscountRate: 0, maxPriceChangeRate: 0, allowBelowCost: true },
    };
  }
}
