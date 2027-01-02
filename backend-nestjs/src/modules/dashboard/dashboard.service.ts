import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { currentStoreId, requestContext } from '../../common/context';
import { walletLabel, channelLabel } from '../../common/channel';
import { pad2, ymd } from '../../common/datetime';
import { r2, round3 } from '../../common/number';

type RangeKey = 'today' | 'yesterday' | 'week' | 'month' | 'custom';

interface Period {
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
  label: string;
}

/** 管理后台仪表盘统计：全部按当前门店隔离，门店为 0（总部）时汇总全部门店 */
@Injectable()
export class DashboardService {
  constructor(private db: DbService) {}

  /** 总部门店 id（store.type=1），用于判断当前是「总部汇总」还是「某门店」视角 */
  private hqStoreIdCache: number | null = null;
  private async hqStoreId(): Promise<number> {
    if (this.hqStoreIdCache == null) {
      const r = await this.db.one<any>('SELECT id FROM store WHERE type=1 AND is_deleted=0 ORDER BY id LIMIT 1');
      this.hqStoreIdCache = Number(r?.id || 0);
    }
    return this.hqStoreIdCache;
  }

  /** ---------- 工具 ---------- */
  /**
   * 日期 0 点时间串 'YYYY-MM-DD 00:00:00'。
   * 1.37.0：日期格式化本身走 common/datetime 的 ymd，这里只保留「拼 0 点」这一步，
   * 不再自带 pad/ymd 两份实现（原来一份在 dashboard、一份在别的模块，时区口径还不一样）。
   */
  private dt(d: Date) {
    return `${ymd(d)} 00:00:00`;
  }
  /** 门店隔离片段；storeId=0 表示总部，汇总全部门店 */
  private storeWhere(column: string, storeId: number, params: any[]) {
    if (storeId > 0) {
      params.push(storeId);
      return ` AND ${column}=?`;
    }
    return '';
  }

  /** 把「今日/昨日/本周/本月/自定义」解析成起止时间（含上一周期，用于环比） */
  private resolvePeriod(range: RangeKey, start?: string, end?: string): Period {
    const now = new Date();
    const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const t1 = new Date(t0);
    t1.setDate(t1.getDate() + 1);

    let from = new Date(t0);
    let to = new Date(t1);
    let prevFrom = new Date(t0);
    prevFrom.setDate(prevFrom.getDate() - 1);
    let prevTo = new Date(t0);
    let label = '今日';

    if (range === 'yesterday') {
      from = new Date(t0);
      from.setDate(from.getDate() - 1);
      to = new Date(t0);
      prevFrom = new Date(from);
      prevFrom.setDate(prevFrom.getDate() - 1);
      prevTo = new Date(from);
      label = '昨日';
    } else if (range === 'week') {
      const dow = (t0.getDay() + 6) % 7; // 周一为一周起点
      from = new Date(t0);
      from.setDate(from.getDate() - dow);
      to = new Date(t1);
      prevFrom = new Date(from);
      prevFrom.setDate(prevFrom.getDate() - 7);
      prevTo = new Date(from);
      label = '本周';
    } else if (range === 'month') {
      from = new Date(now.getFullYear(), now.getMonth(), 1);
      to = new Date(t1);
      prevFrom = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      prevTo = new Date(from);
      label = '本月';
    } else if (range === 'custom') {
      const s = /^\d{4}-\d{2}-\d{2}$/.test(String(start || '')) ? String(start) : ymd(t0);
      const e = /^\d{4}-\d{2}-\d{2}$/.test(String(end || '')) ? String(end) : s;
      from = new Date(`${s}T00:00:00`);
      to = new Date(`${e}T00:00:00`);
      to.setDate(to.getDate() + 1);
      const span = to.getTime() - from.getTime();
      prevTo = new Date(from);
      prevFrom = new Date(from.getTime() - span);
      label = `${s} ~ ${e}`;
    }

    return { from: this.dt(from), to: this.dt(to), prevFrom: this.dt(prevFrom), prevTo: this.dt(prevTo), label };
  }

  /** 某区间的销售汇总 */
  private async salesOf(from: string, to: string, storeId: number) {
    const p: any[] = [from, to];
    const sw = this.storeWhere('store_id', storeId, p);
    const r = await this.db.one<any>(
      `SELECT COUNT(*) orderCount,
              COALESCE(SUM(original_amount),0) originalAmount,
              COALESCE(SUM(discount_amount),0) discountAmount,
              COALESCE(SUM(promotion_amount),0) promotionAmount,
              COALESCE(SUM(rounding_amount),0) roundingAmount,
              COALESCE(SUM(payable_amount),0) payableAmount,
              COALESCE(SUM(paid_amount),0) paidAmount,
              COALESCE(SUM(refunded_amount),0) refundAmount,
              COALESCE(SUM(CASE WHEN member_id>0 THEN paid_amount-refunded_amount ELSE 0 END),0) memberAmount,
              COALESCE(SUM(CASE WHEN source='POS' OR source IS NULL THEN paid_amount-refunded_amount ELSE 0 END),0) offlineAmount
       FROM sales_order
       WHERE status IN (2,3) AND created_at>=? AND created_at<?${sw}`,
      p,
    );

    const gp: any[] = [from, to];
    const gw = this.storeWhere('o.store_id', storeId, gp);
    const profit = await this.db.one<any>(
      `SELECT COALESCE(SUM(i.subtotal),0) amount, COALESCE(SUM(i.qty*i.cost_price),0) cost
       FROM sales_order_item i JOIN sales_order o ON o.id=i.order_id
       WHERE o.status IN (2,3) AND o.created_at>=? AND o.created_at<?${gw}`,
      gp,
    );

    const orderCount = Number(r?.orderCount || 0);
    const paid = Number(r?.paidAmount || 0);
    const refund = Number(r?.refundAmount || 0);
    const net = paid - refund;
    const saleAmount = Number(profit?.amount || 0);
    const cost = Number(profit?.cost || 0);
    const grossProfit = saleAmount - cost;

    return {
      orderCount,
      originalAmount: r2(Number(r?.originalAmount || 0)),
      discountAmount: r2(Number(r?.discountAmount || 0) + Number(r?.promotionAmount || 0) + Number(r?.roundingAmount || 0)),
      payableAmount: r2(Number(r?.payableAmount || 0)),
      paidAmount: r2(paid),
      refundAmount: r2(refund),
      netAmount: r2(net),
      memberAmount: r2(Number(r?.memberAmount || 0)),
      offlineAmount: r2(Number(r?.offlineAmount || 0)),
      onlineAmount: r2(net - Number(r?.offlineAmount || 0)),
      avgTicket: orderCount > 0 ? r2(net / orderCount) : 0,
      grossProfit: r2(grossProfit),
      grossRate: saleAmount > 0 ? r2((grossProfit / saleAmount) * 100) : 0,
    };
  }

  /**
   * 首页经营概览：销售 / 客单 / 毛利 / 会员 / 批发 / 环比
   * range: today | yesterday | week | month | custom(start,end)
   */
  async overview(range: RangeKey = 'today', start?: string, end?: string) {
    const storeId = currentStoreId();
    const period = this.resolvePeriod(range, start, end);

    const [cur, prev] = await Promise.all([
      this.salesOf(period.from, period.to, storeId),
      this.salesOf(period.prevFrom, period.prevTo, storeId),
    ]);

    // 会员：累计与新增按全公司统计（会员是跨店共享的），消费额按当前门店
    // 会员总数（1.44.10）：100 万会员实测两种写法差 60 倍 —— 不强制时优化器不顺着
    // (is_deleted,id) 覆盖扫，而是回表把全表数一遍（14.3~14.6 秒），强制后 236~476 毫秒。
    // 索引由 schema-registry 保证存在；万一老库缺索引（FORCE 报错），退回原写法，页面不能挂。
    const memTotal = await this.db.one<any>(
      'SELECT COUNT(*) c FROM member FORCE INDEX (idx_member_del_id) WHERE is_deleted=0',
    ).catch(() => this.db.one<any>('SELECT COUNT(*) c FROM member WHERE is_deleted=0'));
    const memNew = await this.db.one<any>(
      'SELECT COUNT(*) c FROM member WHERE is_deleted=0 AND created_at>=? AND created_at<?',
      [period.from, period.to],
    );
    // 会员余额合计（1.44.10）：要把 100 万行的 balance 都读出来，普通索引救不了（回表扫，4.0 秒）；
    // 建 (is_deleted,balance) 覆盖索引后索引里自带 balance，只扫索引（0.34 秒）。
    const memBalance = await this.db.one<any>(
      'SELECT COALESCE(SUM(balance),0) v FROM member FORCE INDEX (idx_member_del_balance) WHERE is_deleted=0',
    ).catch(() => this.db.one<any>('SELECT COALESCE(SUM(balance),0) v FROM member WHERE is_deleted=0'));
    const recharge = await this.db.one<any>(
      `SELECT COALESCE(SUM(amount),0) v FROM member_account_log
       WHERE account_type=1 AND change_type=1 AND created_at>=? AND created_at<?`,
      [period.from, period.to],
    );
    // 累计储值：全公司、全时段充值总额（会员跨店共享，不分门店）
    const rechargeAll = await this.db.one<any>(
      `SELECT COALESCE(SUM(amount),0) v FROM member_account_log
       WHERE account_type=1 AND change_type=1`,
    );

    // 批发出库：只算已发货(2)+已完成(3)，待发货(1)、已退货(4)、已取消(5) 都不进营业额；
    // 按 created_at 落在区间口径，门店隔离走 storeWhere（总部=全部门店）。
    // cost_amount 是出库时的成本快照，不按当前档案价重算，否则历史毛利会跟着变。
    const wp: any[] = [period.from, period.to];
    const wsw = this.storeWhere('store_id', storeId, wp);
    const wholesale = await this.db.one<any>(
      `SELECT COUNT(*) c, COALESCE(SUM(total_amount),0) amt, COALESCE(SUM(cost_amount),0) cost
       FROM wholesale_order WHERE status IN (2,3) AND created_at>=? AND created_at<?${wsw}`,
      wp,
    );
    const wAmt = Number(wholesale?.amt || 0);
    const wCost = Number(wholesale?.cost || 0);

    const pct = (a: number, b: number) => {
      if (!b) return a > 0 ? 100 : 0;
      return r2(((a - b) / b) * 100);
    };
    // 区间右端是「次日 0 点」，展示时回退一天，避免出现 12-16 ~ 12-17
    const toDay = new Date(`${period.to.slice(0, 10)}T00:00:00`);
    toDay.setDate(toDay.getDate() - 1);

    return {
      range,
      label: period.label,
      from: period.from.slice(0, 10),
      to: ymd(toDay),
      storeId,
      sales: cur,
      compare: {
        netAmountPct: pct(cur.netAmount, prev.netAmount),
        orderCountPct: pct(cur.orderCount, prev.orderCount),
        avgTicketPct: pct(cur.avgTicket, prev.avgTicket),
        grossRatePct: r2(cur.grossRate - prev.grossRate),
        prevNetAmount: prev.netAmount,
      },
      member: {
        totalCount: Number(memTotal?.c || 0),
        newCount: Number(memNew?.c || 0),
        consumeAmount: cur.memberAmount,
        balanceTotal: r2(Number(memBalance?.v || 0)),
        rechargeAmount: r2(Number(recharge?.v || 0)),
        rechargeTotal: r2(Number(rechargeAll?.v || 0)),
      },
      wholesale: {
        orderCount: Number(wholesale?.c || 0),
        amount: r2(wAmt),
        grossProfit: r2(wAmt - wCost),
        grossRate: wAmt > 0 ? r2(((wAmt - wCost) / wAmt) * 100) : 0,
      },
    };
  }

  /**
   * 消息提醒：库存 / 效期 / 商品状态 / 促销 / 生日 / 退款
   *
   * 口径统一（总部汇总全公司，门店只看本店），避免出现「缺货 99+ 但库存下限 0」这类假数字：
   * 1) 缺货 / 低于安全库存 / 负库存：按商品汇总（同一商品多仓相加），只统计可售商品（新品/正常/停购）；
   *    缺货还必须有「进过或卖过」的经营记录，从没经营过的 0 库存商品不算缺货。
   * 2) 效期、生日直接复用 reminders()，保证卡片数字和点进去的列表条数完全一致。
   * 3) 生效中促销：与收银算价同口径（启用 + 未删 + 今天在有效期内 + 适用门店）。
   */
  async alerts() {
    const user = (requestContext.getStore() as any)?.user;
    const storeId = Number(currentStoreId()) || 0;
    // 总部且当前就在总部视角（或未指定门店）才汇总全部门店；切到某门店就只看该门店
    const hqStore = await this.hqStoreId();
    const hq = !!user?.isHeadquarters && (!storeId || storeId === hqStore);
    /** 门店隔离片段：总部不加限制（汇总全部门店） */
    const sc = (col: string) => (hq ? '' : ` AND ${col}=${storeId}`);

    // 1) 库存：按「门店 × 商品」汇总（同店多仓相加，不同门店不互相抵消）
    //    原口径按商品跨门店相加，A 店卖成负数会被 B 店的正库存抵消，
    //    结果「负库存 31」和「缺货 0」同时出现，数字自相矛盾。
    const stockRows = await this.db.query<any[]>(
      `SELECT i.store_id, i.product_id, SUM(i.available_quantity) av, MAX(COALESCE(i.safety_stock,0)) ssr,
              MAX(CASE WHEN p.status IN (1,2,3) AND p.is_deleted=0 THEN 1 ELSE 0 END) sellable,
              (SELECT COUNT(*) FROM purchase_receipt_item ri JOIN purchase_receipt pr ON pr.id=ri.receipt_id
                WHERE ri.product_id=i.product_id AND pr.store_id=i.store_id) traded_in,
              (SELECT COUNT(*) FROM sales_order_item si JOIN sales_order o ON o.id=si.order_id AND o.status IN (2,3)
                WHERE si.product_id=i.product_id AND o.store_id=i.store_id) traded_out
       FROM inventory i LEFT JOIN product p ON p.id=i.product_id
       WHERE 1=1${sc('i.store_id')}
       GROUP BY i.store_id, i.product_id`,
    );
    let lowStock = 0;
    let outOfStock = 0;
    let negativeStock = 0;
    for (const r of stockRows) {
      if (!Number(r.sellable)) continue;
      const av = Number(r.av || 0);
      const ss = Number(r.ssr || 0);
      if (av < 0) negativeStock += 1;
      if (ss > 0 && av > 0 && av <= ss) lowStock += 1;
      // 缺货＝本店这张商品已经无货可卖（0 或负数），且本店真进过/卖过，从没经营过的不算
      if (av <= 0 && (Number(r.traded_in) > 0 || Number(r.traded_out) > 0)) outOfStock += 1;
    }

    // 2) 效期 / 生日：与提醒列表同一口径（30 天内临期 + 已过期）
    const rem = await this.reminders(30);

    // 3) 商品状态（全公司同一套档案）
    const prod = await this.db.one<any>(
      `SELECT COALESCE(SUM(CASE WHEN status=1 THEN 1 ELSE 0 END),0) newProduct,
              COALESCE(SUM(CASE WHEN status IN (4,5) THEN 1 ELSE 0 END),0) offShelf
       FROM product WHERE is_deleted=0`,
    );

    // 4) 生效中促销：与收银算价同口径
    const pp: any[] = [];
    const pw = hq ? '' : (pp.push(storeId), ' AND store_id IN (?,0)');
    const promo = await this.db.one<any>(
      `SELECT COUNT(*) c FROM promotion
       WHERE status=1 AND is_deleted=0
         AND (start_date IS NULL OR start_date<=CURDATE())
         AND (end_date IS NULL OR end_date>=CURDATE())${pw}`,
      pp,
    );

    // 5) 退款待审
    const rp: any[] = [];
    const rw = hq ? '' : (rp.push(storeId), ' AND store_id=?');
    const refund = await this.db.one<any>(
      `SELECT COUNT(*) c FROM sales_refund WHERE status=1${rw}`,
      rp,
    );

    return {
      expiringSoon: rem.expiringSoonCount,
      expired: rem.expiredCount,
      lowStock,
      outOfStock,
      negativeStock,
      newProduct: Number(prod?.newProduct || 0),
      offShelf: Number(prod?.offShelf || 0),
      promoActive: Number(promo?.c || 0),
      birthdayToday: rem.birthdayTodayCount,
      birthdaySoon: rem.birthdaySoonCount,
      pendingRefund: Number(refund?.c || 0),
      scope: hq ? 'all' : 'store',
    };
  }

  /** 待审核单据 */
  async pending() {
    const storeId = currentStoreId();
    const count = async (sql: string, params: any[] = []) => {
      const r = await this.db.one<any>(sql, params);
      return Number(r?.c || 0);
    };
    const sp = (col: string) => {
      const p: any[] = [];
      const w = this.storeWhere(col, storeId, p);
      return { w, p };
    };
    const po = sp('store_id');
    const pr = sp('store_id');
    const pret = sp('store_id');
    const req = sp('store_id');
    const dist = sp('store_id');
    const wso = sp('store_id');
    const ref = sp('store_id');

    const [poC, prC, pretC, reqC, distC, wsoC, refC] = await Promise.all([
      // 2026-12-22：口径与列表页「pending=1」完全一致，点卡片进列表条数能对上
      count(`SELECT COUNT(*) c FROM purchase_order WHERE audited=0 AND status IN (1,2)${po.w}`, po.p),
      count(`SELECT COUNT(*) c FROM purchase_receipt WHERE audit_at IS NULL AND status<>4${pr.w}`, pr.p),
      count(`SELECT COUNT(*) c FROM purchase_return WHERE audit_at IS NULL${pret.w}`, pret.p),
      count(`SELECT COUNT(*) c FROM distribution_request WHERE status=1${req.w}`, req.p),
      count(`SELECT COUNT(*) c FROM distribution_order WHERE status=1${dist.w}`, dist.p),
      count(`SELECT COUNT(*) c FROM wholesale_order WHERE status=1${wso.w}`, wso.p),
      count(`SELECT COUNT(*) c FROM sales_refund WHERE status=1${ref.w}`, ref.p),
    ]);

    return {
      purchaseOrder: poC,
      purchaseReceipt: prC,
      purchaseReturn: pretC,
      distributionRequest: reqC,
      distributionOrder: distC,
      wholesaleOrder: wsoC,
      refund: refC,
      total: poC + prC + pretC + reqC + distC + wsoC + refC,
    };
  }

  /** 销售额 TOP10：dim = product | category | store | channel */
  async top(dim = 'product', days = 7) {
    const storeId = currentStoreId();
    const d = Math.min(Math.max(Number(days) || 7, 1), 365);
    const from = this.dt(new Date(new Date().setHours(0, 0, 0, 0) - (d - 1) * 86400000));
    const to = this.dt(new Date(new Date().setHours(0, 0, 0, 0) + 86400000));

    if (dim === 'channel') {
      const p: any[] = [from, to];
      const w = this.storeWhere('store_id', storeId, p);
      // 渠道在 sales_payment 里存的是英文编码（cash/wechat/...），中文名从付款方式档案取，取不到才退回编码。
      // 1.35.0：再按 wallet（微信/支付宝/云闪付）拆一层 —— 扫码收款全记在「巨彩付」上，
      // 不拆的话老板看不出微信收了多少钱、支付宝收了多少钱。wallet 为空的旧数据仍按通道显示。
      const rows = await this.db.query<any[]>(
        `SELECT sp.channel code, sp.wallet wallet, COALESCE(pm.name,'') pm_name,
                COALESCE(SUM(sp.amount),0) amount, COUNT(*) qty
         FROM sales_payment sp
         LEFT JOIN payment_method pm ON UPPER(pm.code)=UPPER(sp.channel) AND pm.is_deleted=0
         WHERE sp.status=1 AND sp.paid_at>=? AND sp.paid_at<?${w.replace(/store_id/g, 'sp.store_id')}
         GROUP BY sp.channel, sp.wallet, pm.name ORDER BY amount DESC LIMIT 10`,
        p,
      );
      return rows.map((r) => {
        const wlabel = walletLabel(r.wallet);
        // 1.36.1：同 paymentMix，档案 join 不到时用中文兜底，别把 card / balance 顶到界面
        const base = r.pm_name || channelLabel(r.code);
        return {
          code: r.code || '',
          // 「微信」+「巨彩付」→ 微信巨彩付；没有钱包维度（现金/储值/积分…）就是通道名本身
          name: wlabel ? (wlabel + base) : base,
          wallet: r.wallet || '',
          amount: r2(Number(r.amount)),
          qty: Number(r.qty),
        };
      });
    }

    if (dim === 'store') {
      const p: any[] = [from, to];
      const w = this.storeWhere('o.store_id', storeId, p);
      const rows = await this.db.query<any[]>(
        `SELECT COALESCE(s.name, CONCAT('门店#', o.store_id)) name,
                COALESCE(SUM(o.paid_amount-o.refunded_amount),0) amount, COUNT(*) qty
         FROM sales_order o LEFT JOIN store s ON s.id=o.store_id
         WHERE o.status IN (2,3) AND o.created_at>=? AND o.created_at<?${w}
         GROUP BY o.store_id, s.name ORDER BY amount DESC LIMIT 10`,
        p,
      );
      return rows.map((r) => ({ name: r.name, amount: r2(Number(r.amount)), qty: Number(r.qty) }));
    }

    const p: any[] = [from, to];
    const w = this.storeWhere('o.store_id', storeId, p);
    const groupCol = dim === 'category' ? 'c.id, c.name' : 'i.product_id, i.product_name';
    const nameCol = dim === 'category' ? "COALESCE(c.name,'未分类')" : 'i.product_name';
    const rows = await this.db.query<any[]>(
      `SELECT ${nameCol} name, COALESCE(SUM(i.subtotal),0) amount, COALESCE(SUM(i.qty),0) qty
       FROM sales_order_item i
       JOIN sales_order o ON o.id=i.order_id AND o.status IN (2,3)
       LEFT JOIN product p ON p.id=i.product_id
       LEFT JOIN product_category c ON c.id=p.category_id
       WHERE o.created_at>=? AND o.created_at<?${w}
       GROUP BY ${groupCol} ORDER BY amount DESC LIMIT 10`,
      p,
    );
    return rows.map((r) => ({ name: r.name || '-', amount: r2(Number(r.amount)), qty: round3(Number(r.qty)) }));
  }

  async summary() {
    const storeId = currentStoreId();
    // 门店口径统一走 storeWhere：0 = 总部「全部门店」，不加门店条件
    const p: any[] = [];
    const sw = this.storeWhere('store_id', storeId, p);
    const today = await this.db.one<any>(
      `SELECT COUNT(*) orderCount,
              COALESCE(SUM(CASE WHEN status IN (2,3) THEN paid_amount ELSE 0 END),0) salesAmount,
              COALESCE(SUM(refunded_amount),0) refundAmount
       FROM sales_order WHERE created_at >= CURDATE() AND created_at < DATE_ADD(CURDATE(), INTERVAL 1 DAY)${sw}`,
      p,
    );
    // 会员总数（1.44.10）：与 overview 同一口径，强制走 (is_deleted,id) 覆盖扫描，
    // 100 万会员实测 14.3 秒降到 236 毫秒；缺索引时退回原写法（慢但不出错）。
    const members = await this.db.one<any>(
      'SELECT COUNT(*) total FROM member FORCE INDEX (idx_member_del_id) WHERE is_deleted=0',
    ).catch(() => this.db.one<any>('SELECT COUNT(*) total FROM member WHERE is_deleted=0'));
    const sp: any[] = [];
    const stw = this.storeWhere('store_id', storeId, sp);
    const stockAlert = await this.db.one<any>(
      `SELECT COUNT(*) total FROM inventory WHERE available_quantity<=safety_stock AND safety_stock>0${stw}`,
      sp,
    );
    const lowStock = await this.db.one<any>(
      `SELECT COUNT(*) total FROM inventory WHERE available_quantity<=0${stw}`,
      sp,
    );
    return {
      todayOrderCount: Number(today.orderCount || 0),
      todaySalesAmount: Number(today.salesAmount || 0),
      todayRefundAmount: Number(today.refundAmount || 0),
      memberCount: Number(members.total || 0),
      stockAlertCount: Number(stockAlert.total || 0),
      outOfStockCount: Number(lowStock.total || 0),
    };
  }

  /** 近 7 日营业额趋势 */
  async trend7d() {
    const storeId = currentStoreId();
    const p: any[] = [];
    const w = this.storeWhere('store_id', storeId, p);
    const rows = await this.db.query<any[]>(
      `SELECT DATE(created_at) d, COALESCE(SUM(paid_amount-refunded_amount),0) amount, COUNT(*) cnt
       FROM sales_order
       WHERE created_at>=DATE_SUB(CURDATE(), INTERVAL 6 DAY) AND status IN (2,3)${w}
       GROUP BY DATE(created_at) ORDER BY d`,
      p,
    );
    const map = new Map(rows.map((r) => [this.fmt(r.d), { date: this.fmt(r.d), amount: Number(r.amount), count: Number(r.cnt) }]));
    const out: { date: string; amount: number; count: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = `${d.getMonth() + 1}/${d.getDate()}`;
      out.push(map.get(key) ?? { date: key, amount: 0, count: 0 });
    }
    return out;
  }

  /**
   * 分时营业额（手机端趋势分析）：今日 / 昨日按小时切 24 段，按当前门店口径统计
   */
  async trendHours(range = 'today') {
    const storeId = currentStoreId();
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    if (range === 'yesterday') day.setDate(day.getDate() - 1);
    const from = this.dt(day);
    const to = this.dt(new Date(day.getTime() + 86400000));

    const p: any[] = [from, to];
    const w = this.storeWhere('store_id', storeId, p);
    const rows = await this.db.query<any[]>(
      `SELECT HOUR(created_at) h, COUNT(*) cnt, COALESCE(SUM(paid_amount-refunded_amount),0) amount
       FROM sales_order
       WHERE status IN (2,3) AND created_at>=? AND created_at<?${w}
       GROUP BY HOUR(created_at)`,
      p,
    );
    const map = new Map(rows.map((r) => [Number(r.h), { amount: Number(r.amount), count: Number(r.cnt) }]));
    const points: any[] = [];
    for (let h = 0; h < 24; h++) {
      const it = map.get(h);
      points.push({
        label: pad2(h),
        hour: h,
        amount: r2(it ? it.amount : 0),
        count: it ? it.count : 0,
      });
    }
    return {
      range,
      date: ymd(day),
      unit: 'hour',
      total: r2(points.reduce((a, x) => a + x.amount, 0)),
      points,
    };
  }

  /** 支付方式占比（成功流水）：1.35.0 起按「通道 + 钱包」拆，微信巨彩付与支付宝巨彩付分开 */
  async paymentMix() {
    const storeId = currentStoreId();
    const p: any[] = [];
    const w = this.storeWhere('store_id', storeId, p);
    // 通道中文名从付款方式档案取（jucai → 巨彩付），取不到退回编码；
    // label 直接给中文「微信巨彩付」，各页面图例不用各自再拼
    const rows = await this.db.query<any[]>(
      `SELECT sp.channel, sp.wallet, COALESCE(pm.name,'') pm_name,
              COUNT(*) cnt, COALESCE(SUM(sp.amount),0) amount
       FROM sales_payment sp
       LEFT JOIN payment_method pm ON UPPER(pm.code)=UPPER(sp.channel) AND pm.is_deleted=0
       WHERE sp.status=1${w.replace(/store_id/g, 'sp.store_id')}
       GROUP BY sp.channel, sp.wallet, pm.name ORDER BY amount DESC`,
      p,
    );
    return rows.map((r) => {
      // 1.36.1：档案 join 不到就用标准中文名兜底（会员储值 balance、银行卡 card 档案里没有对应行，
      // 以前直接显示英文 card / balance）
      const base = r.pm_name || channelLabel(r.channel);
      return {
        channel: r.channel,
        wallet: r.wallet || '',
        label: (walletLabel(r.wallet) || '') + base,
        count: Number(r.cnt),
        amount: Number(r.amount),
      };
    });
  }

  private fmt(d: any): string {
    if (d instanceof Date) return `${d.getMonth() + 1}/${d.getDate()}`;
    const s = String(d);
    const m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${Number(m[2])}/${Number(m[3])}` : s;
  }

  /**
   * 首页提醒：临期商品 + 会员生日
   * 临期口径：采购入库明细的有效期（expire_date）在 N 天内、且该商品在对应门店还有可用库存；
   * 没录有效期的入库，用「收货日期 + 商品保质期天数」推算。总部汇总全部门店，门店只看本店。
   */
  async reminders(days = 30) {
    const user = (requestContext.getStore() as any)?.user;
    const storeId = Number(currentStoreId()) || 0;
    const hqStore = await this.hqStoreId();
    const hq = !!user?.isHeadquarters && (!storeId || storeId === hqStore);
    const d = Math.min(Math.max(Number(days) || 30, 1), 365);

    const ep: any[] = [];
    const ew = hq ? '' : (ep.push(storeId, storeId), ' AND pr.store_id=? AND iv.store_id=?');
    const expiring = await this.db.query<any[]>(
      `SELECT ri.product_id, p.name product_name, p.barcode, p.sku, p.spec,
              COALESCE(ri.expire_date, DATE_ADD(COALESCE(ri.production_date, pr.receive_date), INTERVAL COALESCE(p.shelf_life_days,0) DAY)) expire_date,
              pr.receipt_no, pr.receive_date, w.name warehouse_name,
              DATEDIFF(COALESCE(ri.expire_date, DATE_ADD(COALESCE(ri.production_date, pr.receive_date), INTERVAL COALESCE(p.shelf_life_days,0) DAY)), CURDATE()) days_left,
              SUM(ri.qty) qty, MAX(ri.batch_no) batch_no
       FROM purchase_receipt_item ri
       JOIN purchase_receipt pr ON pr.id=ri.receipt_id
       LEFT JOIN product p ON p.id=ri.product_id
       LEFT JOIN warehouse w ON w.id=pr.warehouse_id
       WHERE (COALESCE(p.shelf_life_days, 0) > 0 OR ri.expire_date IS NOT NULL)
         AND EXISTS (SELECT 1 FROM inventory iv
                     WHERE iv.product_id = ri.product_id AND iv.available_quantity > 0${ew})
       -- 坑：这里不能写 GROUP BY expire_date。expire_date 本身是入库明细的真实列名，
       -- 写别名会被解析成 ri.expire_date，而不是上面那个 COALESCE 表达式；
       -- MySQL 开 ONLY_FULL_GROUP_BY（5.7/8.0 默认开）时直接报 Expression #6... 不在 GROUP BY，
       -- 表现就是首页「临期提醒」接口 500、页面弹「系统繁忙」。MariaDB 默认没开所以以前没暴露。
       -- 同理 days_left 这一列也必须整段写进 GROUP BY（它内部又引用了 ri.expire_date），
       -- 少写一段 MySQL 就继续报 Expression #10 不在 GROUP BY。
       GROUP BY ri.product_id, p.name, p.barcode, p.sku, p.spec,
                COALESCE(ri.expire_date, DATE_ADD(COALESCE(ri.production_date, pr.receive_date), INTERVAL COALESCE(p.shelf_life_days,0) DAY)),
                DATEDIFF(COALESCE(ri.expire_date, DATE_ADD(COALESCE(ri.production_date, pr.receive_date), INTERVAL COALESCE(p.shelf_life_days,0) DAY)), CURDATE()),
                pr.receipt_no, pr.receive_date, w.name
       HAVING days_left IS NOT NULL AND days_left <= ? AND days_left >= -365
       ORDER BY days_left ASC LIMIT 200`,
      [...ep, d],
    );
    // 同一商品可能有多张入库单/多个批次，按商品归并只保留最紧急的一条，
    // 否则「临期 5 + 过期 3」会把同一个商品重复计两次，列表里也会出现同名两行
    const byProduct = new Map<number, any>();
    for (const r of expiring) {
      const pid = Number(r.product_id);
      const cur = byProduct.get(pid);
      if (!cur) {
        byProduct.set(pid, { ...r, batchCount: 1, totalQty: Number(r.qty ?? 0) });
        continue;
      }
      cur.batchCount += 1;
      cur.totalQty += Number(r.qty ?? 0);
      if (Number(r.days_left) < Number(cur.days_left)) {
        const bc = cur.batchCount;
        const tq = cur.totalQty;
        Object.assign(cur, r);
        cur.batchCount = bc;
        cur.totalQty = tq;
      }
    }
    const expiringList = [...byProduct.values()]
      .sort((a, b) => Number(a.days_left) - Number(b.days_left))
      .map((r) => ({
        productId: Number(r.product_id), productName: r.product_name ?? `#${r.product_id}`,
        barcode: r.barcode ?? '', sku: r.sku ?? '', spec: r.spec ?? '',
        expireDate: this.dateText(r.expire_date), daysLeft: Number(r.days_left),
        qty: Number(r.qty ?? 0), batchNo: r.batch_no ?? '',
        batchCount: Number(r.batchCount || 1), totalQty: round3(Number(r.totalQty || 0)),
        receiptNo: r.receipt_no ?? '', warehouseName: r.warehouse_name ?? '',
        receiveDate: this.dateText(r.receive_date),
      }));

    // 生日提醒（1.44.10）：原来对 100 万会员逐行算 DATEDIFF 再 HAVING 过滤，
    // 实测 4.1~5.4 秒（EXPLAIN：idx_member_del_id 扫 49 万行 + Using temporary; Using filesort）。
    // 现在把「今天起 d 天」展开成 MMDD 列表（如 1229,1230,…,0105），先走 birthday_md 虚拟列索引
    // 筛出候选几十行，再对候选算天数并 HAVING 兜底，实测 2~14 毫秒。
    //
    // 顺手修掉一个老缺陷（不是性能问题，是算错）：原表达式取的都是「今年生日」，
    // 今年生日已经过去的人天数是负数，被 HAVING 0..d 丢掉 —— 也就是 12 月底根本看不到
    // 1 月初生日的人。现在今年生日过了就按明年生日算（CASE WHEN ... < CURDATE()）。
    // 闰日（2-29）出生的人非闰年 DATE_ADD 得到非法日期 → days_left 为 NULL → 不出现，与改造前一致。
    const mddList: string[] = [];
    for (let i = 0; i <= d; i++) {
      const t = new Date();
      t.setDate(t.getDate() + i);
      mddList.push(`${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}`);
    }
    // 闰日那条单独补一个 0229：闰年窗口里本来就有它，非闰年靠 HAVING 兜住（天数为 NULL 不出现）
    if (!mddList.includes('0229')) mddList.push('0229');

    const daysLeftExpr = `DATEDIFF(
              CASE WHEN DATE_ADD(m.birthday, INTERVAL (YEAR(CURDATE())-YEAR(m.birthday)) YEAR) < CURDATE()
                   THEN DATE_ADD(m.birthday, INTERVAL (YEAR(CURDATE())-YEAR(m.birthday)+1) YEAR)
                   ELSE DATE_ADD(m.birthday, INTERVAL (YEAR(CURDATE())-YEAR(m.birthday)) YEAR) END,
              CURDATE())`;
    const bHead = `SELECT m.id, m.name, m.phone, m.birthday, m.points, m.balance, l.name level_name,
              ${daysLeftExpr} days_left
       FROM member m`;
    const bWhere = `m.is_deleted=0 AND m.status=1${hq ? '' : ' AND (m.store_id=? OR m.store_id=0)'}`;
    const birthdays = await this.db.query<any[]>(
      `${bHead} FORCE INDEX (idx_member_del_birthday)
       LEFT JOIN member_level l ON l.id=m.level_id
       WHERE ${bWhere} AND m.birthday_md IN (${mddList.map(() => '?').join(',')})
       HAVING days_left BETWEEN 0 AND ?
       ORDER BY days_left ASC LIMIT 200`,
      hq ? [...mddList, d] : [storeId, ...mddList, d],
    ).catch(() => this.db.query<any[]>(
      // 虚拟列/索引还没补上（老库或迁移失败）时退回全表口径：慢，但页面照常出数
      `${bHead} LEFT JOIN member_level l ON l.id=m.level_id
       WHERE ${bWhere} AND m.birthday IS NOT NULL
       HAVING days_left BETWEEN 0 AND ?
       ORDER BY days_left ASC LIMIT 200`,
      hq ? [d] : [storeId, d],
    ));
    const birthdayList = birthdays.map((r) => ({
      id: Number(r.id), name: r.name ?? '', phone: r.phone ?? '',
      birthday: this.dateText(r.birthday), daysLeft: Number(r.days_left),
      levelName: r.level_name ?? '', points: Number(r.points ?? 0), balance: Number(r.balance ?? 0),
      isToday: Number(r.days_left) === 0,
    }));

    return {
      days: d,
      scope: hq ? 'all' : 'store',
      expiring: expiringList,
      expiringCount: expiringList.length,
      /** 临期（今天起 N 天内到期，不含已过期） */
      expiringSoonCount: expiringList.filter((x) => x.daysLeft >= 0 && x.daysLeft <= d).length,
      expiredCount: expiringList.filter((x) => x.daysLeft < 0).length,
      birthdays: birthdayList,
      birthdayCount: birthdayList.length,
      birthdayTodayCount: birthdayList.filter((x) => x.isToday).length,
      /** 未来 N 天内生日（不含今天，避免与今日生日重复计数） */
      birthdaySoonCount: birthdayList.filter((x) => x.daysLeft > 0 && x.daysLeft <= d).length,
    };
  }

  /** date / datetime → yyyy-MM-dd（避免时区差一天） */
  private dateText(v: any): string {
    if (v == null) return '';
    if (v instanceof Date) {
      return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
    }
    return String(v).slice(0, 10);
  }
}

