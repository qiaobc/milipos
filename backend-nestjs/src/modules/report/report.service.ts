import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { currentStoreId } from '../../common/context';
import { walletLabel, channelLabel } from '../../common/channel';
import { r2, round3 } from '../../common/number';
import { addDaysYmd } from '../../common/datetime';

/**
 * 报表分析（销售汇总 / 销售分析 / 会员分析 / 进销存月报）。
 *
 * 口径统一按「已成交」：sales_order.status IN (2,3) —— 2=已支付、3=已退款。
 * 退款不冲减"当期销售额"，而是单列一栏：这样"昨天卖 1000、今天退 200"不会把昨天的营业额改小。
 * 全部按当前门店隔离（currentStoreId），日期一律按 created_at 的自然日。
 */
@Injectable()
export class ReportService {
  constructor(private db: DbService) {}

  /**
   * 门店口径：总部未切店（storeId=0）时按「全部门店」汇总，不能一条都不给。
   * 报表 SQL 里门店条件统一写成 store_id=?，这里把该占位符换成
   * IF(?=0, store_id, ?) 并把同一个门店参数补一份，其它参数顺序不动。
   * （与「决策分析」analysis.service.ts 的 scopeStore 同一套写法）
   */
  private scopeStore(sql: string, params: any[]) {
    if (currentStoreId() > 0) return { sql, params };
    const re = /([A-Za-z_]\w*\.)?store_id\s*=\s*\?/g;
    const next: any[] = [];
    let out = '';
    let last = 0;
    let pi = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(sql))) {
      for (const ch of sql.slice(last, m.index)) {
        out += ch;
        if (ch === '?') next.push(params[pi++]);
      }
      const alias = m[1] || '';
      out += `${alias}store_id=IF(?=0, ${alias}store_id, ?)`;
      next.push(0, 0);
      pi++; // 这个占位符原来吃的就是门店参数
      last = m.index + m[0].length;
    }
    for (const ch of sql.slice(last)) {
      out += ch;
      if (ch === '?') next.push(params[pi++]);
    }
    return { sql: out, params: next };
  }

  private q<T = any>(sql: string, params?: any[]) {
    const s = this.scopeStore(sql, params || []);
    return this.db.query<T>(s.sql, s.params);
  }

  private one<T = any>(sql: string, params?: any[]) {
    const s = this.scopeStore(sql, params || []);
    return this.db.one<T>(s.sql, s.params);
  }

  /* ============================ 销售汇总 ============================ */

  async salesSummary(q: any) {
    const storeId = currentStoreId();
    const { from, to } = this.range(q);

    const t =
      (await this.one<any>(
        `SELECT COUNT(*) orderCount,
                COALESCE(SUM(total_qty),0) qty,
                COALESCE(SUM(original_amount),0) original,
                COALESCE(SUM(discount_amount),0) discount,
                COALESCE(SUM(promotion_amount),0) promotion,
                COALESCE(SUM(payable_amount),0) payable,
                COALESCE(SUM(paid_amount),0) paid,
                COALESCE(SUM(refunded_amount),0) refund,
                COALESCE(SUM(CASE WHEN member_id IS NOT NULL AND member_id>0 THEN 1 ELSE 0 END),0) memberOrders,
                COALESCE(SUM(CASE WHEN member_id IS NOT NULL AND member_id>0 THEN paid_amount ELSE 0 END),0) memberPaid
         FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)`,
        [storeId, from, to],
      )) || {};

    const orderCount = Number(t.orderCount || 0);
    const paid = this.n(t.paid);
    const totals = {
      orderCount,
      qty: this.n(t.qty),
      original: this.n(t.original),
      discount: this.n(t.discount),
      promotion: this.n(t.promotion),
      payable: this.n(t.payable),
      paid,
      refund: this.n(t.refund),
      /** 客单价 = 实收 / 单数 */
      avgTicket: orderCount > 0 ? r2(paid / orderCount) : 0,
      /** 每单件数 */
      avgQty: orderCount > 0 ? r2(this.n(t.qty) / orderCount) : 0,
      memberOrders: Number(t.memberOrders || 0),
      memberPaid: this.n(t.memberPaid),
      /** 优惠合计 = 整单折扣 + 促销让利 */
      totalSaving: r2(this.n(t.discount) + this.n(t.promotion)),
    };

    // 每日明细（补齐没有营业的日期，趋势图才连续）
    const dailyRows = await this.q<any[]>(
      `SELECT DATE(created_at) d, COUNT(*) cnt, COALESCE(SUM(paid_amount),0) paid,
              COALESCE(SUM(promotion_amount),0) promotion, COALESCE(SUM(refunded_amount),0) refund
       FROM sales_order
       WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
       GROUP BY DATE(created_at) ORDER BY d`,
      [storeId, from, to],
    );
    const dailyMap = new Map(dailyRows.map((r) => [this.dateStr(r.d), r]));
    const daily: any[] = [];
    for (const d of this.eachDay(from, to)) {
      const r = dailyMap.get(d);
      daily.push({
        date: d,
        orderCount: r ? Number(r.cnt) : 0,
        paid: r ? this.n(r.paid) : 0,
        promotion: r ? this.n(r.promotion) : 0,
        refund: r ? this.n(r.refund) : 0,
      });
    }

    // 支付方式构成（成功流水才计；这张表只有 paid_at，没有 created_at）
    // 1.35.0：按「通道 + 钱包」拆，扫码收款能看出微信/支付宝/云闪付各收了多少；wallet 为空的旧数据按通道算。
    // 通道中文名从付款方式档案取（jucai → 巨彩付），label 给「微信巨彩付」这种可直接显示的串。
    const payRows = await this.q<any[]>(
      `SELECT sp.channel, sp.wallet, COALESCE(pm.name,'') pm_name,
              COUNT(*) cnt, COALESCE(SUM(sp.amount),0) amount
       FROM sales_payment sp
       LEFT JOIN payment_method pm ON UPPER(pm.code)=UPPER(sp.channel) AND pm.is_deleted=0
       WHERE sp.store_id=? AND sp.status=1 AND sp.paid_at >= ? AND sp.paid_at < DATE_ADD(?, INTERVAL 1 DAY)
       GROUP BY sp.channel, sp.wallet, pm.name ORDER BY amount DESC`,
      [storeId, from, to],
    );
    const payment = payRows.map((r) => ({
      channel: r.channel,
      wallet: r.wallet || '',
      // 1.36.1：档案 join 不到时用标准中文名兜底（会员储值 balance / 银行卡 card 档案里没有对应行）
      label: (walletLabel(r.wallet) || '') + (r.pm_name || channelLabel(r.channel)),
      count: Number(r.cnt),
      amount: this.n(r.amount),
    }));

    return { from, to, totals, daily, payment };
  }

  /* ============================ 销售分析 ============================ */

  async salesAnalysis(q: any) {
    const storeId = currentStoreId();
    const { from, to } = this.range(q);
    const by = ['product', 'category', 'hour'].includes(String(q.by)) ? String(q.by) : 'product';
    const limit = Math.min(Math.max(Number(q.limit) || 50, 5), 200);

    if (by === 'hour') {
      const rows = await this.q<any[]>(
        `SELECT HOUR(created_at) h, COUNT(*) cnt, COALESCE(SUM(paid_amount),0) paid
         FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY HOUR(created_at) ORDER BY h`,
        [storeId, from, to],
      );
      const map = new Map(rows.map((r) => [Number(r.h), r]));
      const out: any[] = [];
      for (let h = 0; h < 24; h++) {
        const r = map.get(h);
        out.push({
          name: `${String(h).padStart(2, '0')}:00`,
          orderCount: r ? Number(r.cnt) : 0,
          amount: r ? this.n(r.paid) : 0,
        });
      }
      return {
        from, to, by, rows: out,
        totalAmount: r2(out.reduce((s, x) => s + x.amount, 0)),
      };
    }

    if (by === 'category') {
      const rows = await this.q<any[]>(
        `SELECT COALESCE(c.name,'未分类') name,
                SUM(i.qty) qty,
                SUM(i.subtotal) amount,
                SUM(i.promo_saving) promo,
                SUM(i.subtotal - COALESCE(i.cost_price,0)*i.qty) profit
         FROM sales_order_item i
         JOIN sales_order o ON o.id=i.order_id AND o.status IN (2,3)
         LEFT JOIN product p ON p.id=i.product_id
         LEFT JOIN product_category c ON c.id=p.category_id
         WHERE o.store_id=? AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY COALESCE(c.name,'未分类')
         ORDER BY amount DESC LIMIT ${limit}`,
        [storeId, from, to],
      );
      return this.analysisOut(from, to, by, rows);
    }

    const rows = await this.q<any[]>(
      `SELECT i.product_name name, i.product_id productId,
              SUM(i.qty) qty, SUM(i.subtotal) amount,
              SUM(i.promo_saving) promo,
              SUM(i.subtotal - COALESCE(i.cost_price,0)*i.qty) profit
       FROM sales_order_item i
       JOIN sales_order o ON o.id=i.order_id AND o.status IN (2,3)
       WHERE o.store_id=? AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
       GROUP BY i.product_id, i.product_name
       ORDER BY amount DESC LIMIT ${limit}`,
      [storeId, from, to],
    );
    return this.analysisOut(from, to, by, rows);
  }

  private analysisOut(from: string, to: string, by: string, rows: any[]) {
    const out = rows.map((r) => ({
      name: r.name,
      productId: r.productId ? Number(r.productId) : undefined,
      qty: this.n(r.qty),
      amount: this.n(r.amount),
      promo: this.n(r.promo),
      profit: r2(this.n(r.profit)),
      /** 毛利率 = 毛利 / 销售额（%） */
      margin: this.n(r.amount) > 0 ? r2((this.n(r.profit) / this.n(r.amount)) * 100) : 0,
    }));
    return {
      from, to, by, rows: out,
      totalAmount: r2(out.reduce((s, x) => s + x.amount, 0)),
      totalProfit: r2(out.reduce((s, x) => s + x.profit, 0)),
    };
  }

  /* ============================ 会员分析 ============================ */

  async memberAnalysis(q: any) {
    const storeId = currentStoreId();
    const { from, to } = this.range(q);
    // 日期区间一律用「左闭右开」的 datetime 比较，不再写 col >= ? AND col < DATE_ADD(?, INTERVAL 1 DAY)：
    // 函数把列包住以后索引直接失效，100 万会员的库上本方法原来实测 19 秒（2026-12-30）。
    // to 加一天作为开区间上界，跨月/跨年由 addDaysYmd 自己进位。
    const startAt = `${from} 00:00:00`;
    const endAt = `${addDaysYmd(to, 1)} 00:00:00`;

    // 门店条件自己拼，不留给 scopeStore()：
    //   scopeStore 在总部未切店（storeId=0）时会把 `store_id=?` 改写成 `IF(0=0, store_id, 0)`，
    //   条件里出现 store_id 列，覆盖索引就用不上，只能回表读 100 万行 —— 实测 10.9 秒。
    //   会员这两条本来就只看两列（余额/积分、创建时间），总部视角直接把门店条件整条去掉，
    //   让它走 idx_member_del_points_balance / idx_member_del_created 纯索引扫，实测 0.7 秒。
    const storeCond = storeId > 0 ? ' AND store_id=?' : '';
    const storeParams: any[] = storeId > 0 ? [storeId] : [];

    const base =
      (await this.one<any>(
        `SELECT COUNT(*) total, COALESCE(SUM(balance),0) balance, COALESCE(SUM(points),0) points
         FROM member WHERE is_deleted=0${storeCond}`,
        [...storeParams],
      )) || {};

    const fresh =
      (await this.one<any>(
        `SELECT COUNT(*) c FROM member
         WHERE is_deleted=0${storeCond} AND created_at >= ? AND created_at < ?`,
        [...storeParams, startAt, endAt],
      )) || {};

    /** 期间内有消费的会员数（回头客口径，按人算不按单算） */
    const active =
      (await this.one<any>(
        `SELECT COUNT(DISTINCT member_id) c FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND member_id>0 AND created_at >= ? AND created_at < ?`,
        [storeId, startAt, endAt],
      )) || {};

    const paid =
      (await this.one<any>(
        `SELECT COALESCE(SUM(CASE WHEN member_id>0 THEN paid_amount ELSE 0 END),0) memberPaid,
                COALESCE(SUM(CASE WHEN member_id IS NULL OR member_id=0 THEN paid_amount ELSE 0 END),0) guestPaid,
                COALESCE(SUM(CASE WHEN member_id>0 THEN 1 ELSE 0 END),0) memberOrders,
                COUNT(*) allOrders
         FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < ?`,
        [storeId, startAt, endAt],
      )) || {};

    /** 储值充值（余额账户、充值类型） */
    const recharge =
      (await this.one<any>(
        `SELECT COALESCE(SUM(amount),0) amount, COUNT(*) cnt FROM member_account_log
         WHERE store_id=? AND account_type=1 AND change_type=1 AND created_at >= ? AND created_at < ?`,
        [storeId, startAt, endAt],
      )) || {};

    /** 余额支付（储值消费；sales_payment 只有 paid_at） */
    const balancePay =
      (await this.one<any>(
        `SELECT COALESCE(SUM(amount),0) amount, COUNT(*) cnt FROM sales_payment
         WHERE store_id=? AND status=1 AND channel='balance'
           AND paid_at >= ? AND paid_at < ?`,
        [storeId, startAt, endAt],
      )) || {};

    const top = await this.q<any[]>(
      `SELECT m.id, m.name, m.card_no cardNo, m.phone,
              COUNT(o.id) orders, COALESCE(SUM(o.paid_amount),0) paid
       FROM sales_order o JOIN member m ON m.id=o.member_id
       WHERE o.store_id=? AND o.status IN (2,3) AND o.member_id>0
         AND o.created_at >= ? AND o.created_at < ?
       GROUP BY m.id, m.name, m.card_no, m.phone
       ORDER BY paid DESC LIMIT 10`,
      [storeId, startAt, endAt],
    );

    const memberPaid = this.n(paid.memberPaid);
    const guestPaid = this.n(paid.guestPaid);
    const allPaid = r2(memberPaid + guestPaid);

    return {
      from, to,
      memberTotal: Number(base.total || 0),
      memberBalance: this.n(base.balance),
      memberPoints: Number(base.points || 0),
      newMembers: Number(fresh.c || 0),
      activeMembers: Number(active.c || 0),
      memberPaid,
      guestPaid,
      memberOrders: Number(paid.memberOrders || 0),
      guestOrders: Number(paid.allOrders || 0) - Number(paid.memberOrders || 0),
      /** 会员消费占比（%） */
      memberRatio: allPaid > 0 ? r2((memberPaid / allPaid) * 100) : 0,
      rechargeAmount: this.n(recharge.amount),
      rechargeCount: Number(recharge.cnt || 0),
      balancePayAmount: this.n(balancePay.amount),
      balancePayCount: Number(balancePay.cnt || 0),
      topMembers: top.map((r) => ({
        id: Number(r.id), name: r.name, cardNo: r.cardNo, phone: r.phone,
        orders: Number(r.orders), paid: this.n(r.paid),
      })),
    };
  }

  /* ============================ 进销存月报 ============================ */

  /**
   * 月末库存不靠定时任务刷日报表，而是用「当前库存 - 期后变动」倒推：
   *   期末 = 当前库存 - Σ(期末之后发生的 入-出)
   *   期初 = 期末 - 本期入 + 本期出
   * 只要 inventory 是准的，任意历史月份都能算出来（期后没有变动时，期末就等于当前库存）。
   */
  async inventoryMonthly(q: any) {
    const storeId = currentStoreId();
    const month = /^\d{4}-\d{2}$/.test(String(q.month)) ? String(q.month) : this.thisMonth();
    const [y, m] = month.split('-').map(Number);
    const start = `${month}-01`;
    const end = this.dateStr(new Date(y, m, 0));      // 当月最后一天
    const IN_TYPES = '(1,5)';                         // 采购入库 / 其他入库
    const OUT_TYPES = '(3,6,7)';                      // 销售出库 / 其他出库 / 报损

    const rows = await this.q<any[]>(
      `SELECT p.id productId, p.name, p.sku, p.barcode, u.name unitName,
              COALESCE(inv.qty,0) currentQty,
              COALESCE(mv.inQty,0) inQty, COALESCE(mv.outQty,0) outQty,
              COALESCE(mv.inAmount,0) inAmount, COALESCE(mv.outAmount,0) outAmount,
              COALESCE(mv.netAfter,0) netAfter
       FROM product p
       LEFT JOIN product_unit u ON u.id=p.unit_id
       LEFT JOIN (
         SELECT product_id, COALESCE(SUM(quantity),0) qty
         FROM inventory WHERE store_id=? GROUP BY product_id
       ) inv ON inv.product_id=p.id
       LEFT JOIN (
         SELECT i.product_id,
                SUM(CASE WHEN o.type IN ${IN_TYPES}  AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY) THEN i.qty ELSE 0 END) inQty,
                SUM(CASE WHEN o.type IN ${OUT_TYPES} AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY) THEN i.qty ELSE 0 END) outQty,
                SUM(CASE WHEN o.type IN ${IN_TYPES}  AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY) THEN i.amount ELSE 0 END) inAmount,
                SUM(CASE WHEN o.type IN ${OUT_TYPES} AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY) THEN i.amount ELSE 0 END) outAmount,
                SUM(CASE WHEN o.created_at > ?
                         THEN (CASE WHEN o.type IN ${IN_TYPES} THEN i.qty ELSE -i.qty END) ELSE 0 END) netAfter
         FROM stock_change_item i JOIN stock_change_order o ON o.id=i.change_id
         WHERE o.store_id=? AND o.status=2
         GROUP BY i.product_id
       ) mv ON mv.product_id=p.id
       WHERE p.store_id IN (0,?) AND p.is_deleted=0
       ORDER BY p.category_id, p.name`,
      [storeId, start, end, start, end, start, end, start, end, end, storeId, storeId],
    );

    // 既没库存、也没有任何出入库的商品不上版面（3000 个商品里大半从未入库）
    const list = rows
      .map((r) => {
        const inQty = this.n(r.inQty);
        const outQty = this.n(r.outQty);
        const netAfter = this.n(r.netAfter);
        const currentQty = this.n(r.currentQty);
        const endQty = round3(currentQty - netAfter);
        const beginQty = round3(endQty - inQty + outQty);
        return {
          productId: Number(r.productId),
          name: r.name,
          sku: r.sku,
          barcode: r.barcode,
          unit: r.unitName || '',
          beginQty,
          inQty: round3(inQty),
          outQty: round3(outQty),
          endQty,
          inAmount: this.n(r.inAmount),
          outAmount: this.n(r.outAmount),
          currentQty: round3(currentQty),
        };
      })
      .filter((r) => r.inQty !== 0 || r.outQty !== 0 || r.endQty !== 0 || r.beginQty !== 0);

    const totals = list.reduce(
      (a, r) => ({
        beginQty: round3(a.beginQty + r.beginQty),
        inQty: round3(a.inQty + r.inQty),
        outQty: round3(a.outQty + r.outQty),
        endQty: round3(a.endQty + r.endQty),
        inAmount: r2(a.inAmount + r.inAmount),
        outAmount: r2(a.outAmount + r.outAmount),
      }),
      { beginQty: 0, inQty: 0, outQty: 0, endQty: 0, inAmount: 0, outAmount: 0 },
    );

    return { month, start, end, rows: list, totals, activeRows: list.length };
  }

  /* ============================ 工具 ============================ */

  /** 日期区间：默认「本月 1 日 ~ 今天」；非法输入一律回落到默认，绝不把用户输入拼进 SQL */
  private range(q: any): { from: string; to: string } {
    const today = this.dateStr(new Date());
    const monthStart = today.slice(0, 8) + '01';
    const ok = (s: any) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
    let from = ok(q?.from) ? q.from : monthStart;
    let to = ok(q?.to) ? q.to : today;
    if (from > to) [from, to] = [to, from];
    return { from, to };
  }

  private dateStr(d: Date | string): string {
    // 坑（1.54.9）：SQL 里的 DATE(created_at) 经 mysql2 回来是字符串 '2027-01-01'，不是 Date 对象，
    // 直接调 getFullYear 会抛 TypeError，接口被全局过滤器包成「系统繁忙，请稍后重试」。
    // 销售汇总这类报表以前没取到过数据行，所以一直没暴露。字符串统一按前 10 位取。
    if (typeof d === 'string') return d.slice(0, 10);
    if (!(d instanceof Date) || Number.isNaN(d.getTime())) {
      const s = String(d ?? '').slice(0, 10);
      return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
    }
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  private thisMonth(): string {
    return this.dateStr(new Date()).slice(0, 7);
  }

  private eachDay(from: string, to: string): string[] {
    const out: string[] = [];
    const start = new Date(from + 'T00:00:00');
    const end = new Date(to + 'T00:00:00');
    for (let d = start; d <= end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      out.push(this.dateStr(d));
      if (out.length > 370) break;      // 防御：最多一年
    }
    return out;
  }

  /** mysql2 把 decimal 返回成字符串：统一转数字，免得前端出现字符串拼接 */
  private n(v: any): number {
    const x = Number(v ?? 0);
    return Number.isFinite(x) ? r2(x) : 0;
  }
  // 1.37.0：round2 / round3 两份私有实现已删，统一用 common/number（口径与看板一致）。
}
