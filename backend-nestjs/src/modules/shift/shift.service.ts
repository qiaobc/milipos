import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { BizException, Code } from '../../common/result';
import { currentStoreId, currentUser } from '../../common/context';
import { SequenceService } from '../../infra/sequence';

/**
 * 交班管理（后台只做汇总，不做交班动作）。
 * 交班动作在收银台侧完成：收银员关班时把「班次 + 收款汇总」写进 cashier_shift，
 * 并把当班的销售单记上 shift_id；后台这里只按班次/按收银员读出来对账。
 *
 * open / close 两个接口是留给收银台（.exe）调的：开班建班次、关班结算并把当班
 * 销售单归到班次上。后台页面不提供交班按钮，避免后台把收银员的钱「代交」了。
 */
@Injectable()
export class ShiftService {
  constructor(private db: DbService, private seq: SequenceService) {}

  /** 交班记录（含当班现金实收、现金差异） */
  async list(q: any) {
    const storeId = currentStoreId();
    const page = Math.max(1, Number(q?.page) || 1);
    const size = Math.min(Math.max(Number(q?.size) || 20, 5), 200);

    // 总部账号未选门店（storeId=0）时绑 0 会一屏空白：总部要能看所有门店的交班。
    const hqAll = currentUser().isHeadquarters && !storeId;
    const where = [hqAll ? '1=1' : 's.store_id=?'];
    const args: any[] = hqAll ? [] : [storeId];
    if (q?.start) { where.push('s.open_time >= ?'); args.push(`${q.start} 00:00:00`); }
    if (q?.end) { where.push('s.open_time <= ?'); args.push(`${q.end} 23:59:59`); }
    if (q?.cashierId) { where.push('s.cashier_id=?'); args.push(Number(q.cashierId)); }
    const kw = String(q?.keyword || '').trim();
    if (kw) { where.push('(s.shift_no LIKE ? OR u.real_name LIKE ? OR u.username LIKE ?)'); args.push(`%${kw}%`, `%${kw}%`, `%${kw}%`); }
    const w = where.join(' AND ');

    const total = await this.db.one<any>(
      `SELECT COUNT(*) c FROM cashier_shift s LEFT JOIN sys_user u ON u.id=s.cashier_id WHERE ${w}`, args,
    );
    const baseSql = `SELECT s.id, s.shift_no shiftNo, s.cashier_id cashierId,
              COALESCE(u.real_name, u.username, '') cashierName,
              DATE_FORMAT(s.open_time,'%Y-%m-%d %H:%i:%s') openTime, DATE_FORMAT(s.close_time,'%Y-%m-%d %H:%i:%s') closeTime,
              s.open_amount openAmount, s.close_amount closeAmount,
              s.cash_amount cashSnapshot, s.recharge_cash rechargeSnapshot,
              s.order_count orderCount, s.total_amount totalAmount, s.status, s.remark,
              (SELECT COALESCE(SUM(p.amount - COALESCE(p.refunded_amount,0)),0)
                 FROM sales_payment p JOIN sales_order o ON o.id=p.order_id
                WHERE o.shift_id=s.id AND p.channel='cash')
              + (SELECT COALESCE(SUM(r.amount),0) FROM member_recharge r
                  WHERE r.shift_id=s.id AND r.channel='cash' AND r.status=1)
              - (SELECT COALESCE(SUM(f.amount),0) FROM sales_refund f JOIN sales_order fo ON fo.id=f.order_id
                  WHERE f.shift_id=s.id AND f.status=5 AND LOWER(f.channel)='cash'
                    AND (fo.shift_id IS NULL OR fo.shift_id=0 OR fo.shift_id<>f.shift_id)) cashLive,
              -- 1.33.2：当班现金退款（只算不是本班订单的退款；同班退的已在 refunded_amount 里扣过，不能再扣一次）
              (SELECT COALESCE(SUM(f.amount),0) FROM sales_refund f JOIN sales_order fo ON fo.id=f.order_id
                WHERE f.shift_id=s.id AND f.status=5 AND LOWER(f.channel)='cash'
                  AND (fo.shift_id IS NULL OR fo.shift_id=0 OR fo.shift_id<>f.shift_id)) refundCash,
              (SELECT COALESCE(SUM(r.amount),0) FROM member_recharge r
                  WHERE r.shift_id=s.id AND r.channel='cash' AND r.status=1) rechargeCash,
              -- 1.33.2：在班时单数/营业额也要实时看得见（open 时表里写的是 0，
              -- 不实时算的话收银员中途看列表全是 0 单 0 元，交班才突然有数）
              (SELECT COUNT(*) FROM sales_order o
                  WHERE o.shift_id=s.id AND o.status IN (2,3)) liveOrderCount,
              (SELECT COALESCE(SUM(o.paid_amount - COALESCE(o.refunded_amount,0)),0) FROM sales_order o
                  WHERE o.shift_id=s.id AND o.status IN (2,3)) liveTotalAmount
       FROM cashier_shift s LEFT JOIN sys_user u ON u.id=s.cashier_id
       WHERE ${w}`;
    const rows = await this.db.query<any[]>(
      `${baseSql} ORDER BY s.open_time DESC, s.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`,
      args,
    );
    // 合计要按整个查询结果算，不能只算当前页（翻到第 2 页时「合计金额」会突然变小）
    const statRows = Number(total?.c || 0) > size
      ? await this.db.query<any[]>(`${baseSql} ORDER BY s.open_time DESC, s.id DESC`, args)
      : rows;

    const list = rows.map((r) => {
      const openAmount = Number(r.openAmount || 0);
      // 已关班的班次读关班快照（历史事实，不再被次日的退款改写）；
      // 还在开着的班次才用实时数，方便收银员随时看当班收了多少现金。
      const cashAmount = Number(r.status) === 2 && r.cashSnapshot != null
        ? Number(r.cashSnapshot)
        : Number(r.cashLive || 0);
      const closeAmount = r.closeAmount == null ? null : Number(r.closeAmount);
      return {
        id: Number(r.id), shiftNo: r.shiftNo, cashierId: Number(r.cashierId),
        cashierName: r.cashierName || '', openTime: r.openTime, closeTime: r.closeTime,
        openAmount, closeAmount, cashAmount,
        rechargeCash: Math.round(Number(
          r.status === 2 && r.rechargeSnapshot != null ? r.rechargeSnapshot : r.rechargeCash,
        ) * 100) / 100,
        // 1.33.2：当班现金退款（退给顾客的现金，已从 cashAmount 里扣掉，单独列出来让人看得见）
        refundCash: Math.round(Number(r.refundCash || 0) * 100) / 100,
        // 差异 = 交班时点数 − (备用金 + 当班现金实收)，只有已关班才算得出来
        diff: closeAmount == null ? null : Math.round((closeAmount - openAmount - cashAmount) * 100) / 100,
        orderCount: Number(r.status) === 2 ? Number(r.orderCount || 0) : Number(r.liveOrderCount || 0),
        totalAmount: Number(r.status) === 2 ? Number(r.totalAmount || 0) : Number(r.liveTotalAmount || 0),
        status: Number(r.status), remark: r.remark || '',
      };
    });

    const statList = statRows === rows ? list : statRows.map((r) => {
      const openAmount = Number(r.openAmount || 0);
      const cashAmount = Number(r.status) === 2 && r.cashSnapshot != null
        ? Number(r.cashSnapshot)
        : Number(r.cashLive || 0);
      const closeAmount = r.closeAmount == null ? null : Number(r.closeAmount);
      return {
        cashAmount,
        refundCash: Math.round(Number(r.refundCash || 0) * 100) / 100,
        orderCount: Number(r.status) === 2 ? Number(r.orderCount || 0) : Number(r.liveOrderCount || 0),
        totalAmount: Number(r.status) === 2 ? Number(r.totalAmount || 0) : Number(r.liveTotalAmount || 0),
        diff: closeAmount == null ? null : Math.round((closeAmount - openAmount - cashAmount) * 100) / 100,
      };
    });
    const sum = statList.reduce((a: any, s: any) => {
      a.shiftCount += 1;
      a.orderCount += s.orderCount;
      a.totalAmount += s.totalAmount;
      a.cashAmount += s.cashAmount;
      a.refundCash += s.refundCash || 0;
      if (s.diff != null) a.diff += s.diff;
      return a;
    }, { shiftCount: 0, orderCount: 0, totalAmount: 0, cashAmount: 0, refundCash: 0, diff: 0 });

    return {
      total: Number(total?.c || 0), page, size,
      stat: {
        shiftCount: sum.shiftCount,
        orderCount: sum.orderCount,
        totalAmount: Math.round(sum.totalAmount * 100) / 100,
        cashAmount: Math.round(sum.cashAmount * 100) / 100,
        refundCash: Math.round(sum.refundCash * 100) / 100,
        diff: Math.round(sum.diff * 100) / 100,
      },
      list,
    };
  }

  /**
   * 按收银员汇总（从销售单倒推，不依赖有没有交班记录）：
   * 谁在什么日子收了多少、现金多少、退了多少、还有几单没归到班次。
   */
  async byCashier(q: any) {
    const storeId = currentStoreId();
    // 总部未选门店时按全部门店汇总（否则这张按收银员的表也是空白）
    const hqAll = currentUser().isHeadquarters && !storeId;
    const stWhere = hqAll ? '1=1' : 'o.store_id=?';
    const stArgs: any[] = hqAll ? [] : [storeId];
    const start = String(q?.start || '').trim() || this.dayStr(new Date());
    const end = String(q?.end || '').trim() || start;

    // 拆两条 SQL 再在内存里按「日期 + 收银员」合并：5.7 下把支付汇总塞成相关子查询
    // 容易踩 ONLY_FULL_GROUP_BY，拆开更稳，也不会拖慢小机器
    const rows = await this.db.query<any[]>(
      `SELECT DATE(o.paid_at) d, o.cashier_id cashierId,
              COALESCE(u.real_name, u.username, '') cashierName,
              COUNT(*) orderCount,
              SUM(o.paid_amount) paidAmount,
              SUM(o.refunded_amount) refundedAmount,
              SUM(CASE WHEN o.shift_id IS NULL THEN 1 ELSE 0 END) noShiftCount
       FROM sales_order o LEFT JOIN sys_user u ON u.id=o.cashier_id
       WHERE ${stWhere} AND o.status IN (2,3) AND o.paid_at >= ? AND o.paid_at <= ?
       GROUP BY DATE(o.paid_at), o.cashier_id, cashierName
       ORDER BY d DESC, paidAmount DESC`,
      [...stArgs, `${start} 00:00:00`, `${end} 23:59:59`],
    );

    const cashRows = await this.db.query<any[]>(
      `SELECT DATE(o.paid_at) d, o.cashier_id cashierId,
              SUM(p.amount - COALESCE(p.refunded_amount,0)) cashAmount
       FROM sales_payment p JOIN sales_order o ON o.id=p.order_id
       WHERE ${stWhere} AND o.status IN (2,3) AND p.channel='cash'
         AND o.paid_at >= ? AND o.paid_at <= ?
       GROUP BY DATE(o.paid_at), o.cashier_id`,
      [...stArgs, `${start} 00:00:00`, `${end} 23:59:59`],
    );
    const cashMap = new Map(cashRows.map((r) => [`${this.dateKey(r.d)}|${r.cashierId}`, Number(r.cashAmount || 0)]));

    // 会员充值收的现金也要算进收银员当天现金，否则抽屉里的钱比账上多
    const rechargeRows = await this.db.query<any[]>(
      `SELECT DATE(created_at) d, operator_id cashierId, COALESCE(SUM(amount),0) cashAmount
       FROM member_recharge
       WHERE ${hqAll ? '1=1' : 'store_id=?'} AND channel='cash' AND status=1 AND created_at >= ? AND created_at <= ?
       GROUP BY DATE(created_at), operator_id`,
      [...stArgs, `${start} 00:00:00`, `${end} 23:59:59`],
    );
    for (const r of rechargeRows) {
      const key = `${this.dateKey(r.d)}|${r.cashierId}`;
      cashMap.set(key, (cashMap.get(key) || 0) + Number(r.cashAmount || 0));
    }

    return {
      start, end,
      list: rows.map((r) => ({
        date: this.dateKey(r.d), cashierId: Number(r.cashierId), cashierName: r.cashierName || '',
        orderCount: Number(r.orderCount || 0),
        paidAmount: Math.round(Number(r.paidAmount || 0) * 100) / 100,
        refundedAmount: Math.round(Number(r.refundedAmount || 0) * 100) / 100,
        cashAmount: Math.round((cashMap.get(`${this.dateKey(r.d)}|${r.cashierId}`) || 0) * 100) / 100,
        noShiftCount: Number(r.noShiftCount || 0),
      })),
    };
  }

  /** 收银员下拉（只取能登录的启用用户） */
  async cashiers() {
    const rows = await this.db.query<any[]>(
      `SELECT id, COALESCE(real_name, username) name FROM sys_user WHERE status=1 ORDER BY id`,
    );
    return rows.map((r) => ({ id: Number(r.id), name: r.name }));
  }

  /**
   * 开班（收银台调）：同一个收银员已有未关的班次时直接返回那一班，
   * 避免网络重试在系统里堆出两个并行班次。
   */
  async open(body: any) {
    const storeId = currentStoreId();
    const user = currentUser();
    const openAmount = Number(body?.openAmount || 0);

    const exist = await this.db.one<any>(
      `SELECT id, shift_no, open_time, open_amount FROM cashier_shift
       WHERE store_id=? AND cashier_id=? AND status=1 ORDER BY id DESC LIMIT 1`,
      [storeId, user.userId],
    );
    if (exist) {
      return {
        id: Number(exist.id), shiftNo: exist.shift_no, openTime: exist.open_time,
        openAmount: Number(exist.open_amount || 0), reused: true,
      };
    }

    const shiftNo = this.seq.orderNo(storeId, 'JB');
    const id = await this.db.insert('cashier_shift', {
      store_id: storeId, shift_no: shiftNo, cashier_id: user.userId,
      open_time: new Date(), open_amount: openAmount.toFixed(2),
      order_count: 0, total_amount: '0.00', status: 1, remark: body?.remark || '',
    });
    return { id, shiftNo, openTime: new Date(), openAmount, reused: false };
  }

  /**
   * 关班（收银台调）：算当班单数与收款，把这段时间内该收银员没归班的销售单
   * 归到这个班次上，再写交班点数。差异由后台按「点数 − 备用金 − 当班现金」算。
   */
  async close(id: number, body: any) {
    const storeId = currentStoreId();
    const shift = await this.db.one<any>(
      'SELECT * FROM cashier_shift WHERE id=? AND store_id=?', [id, storeId],
    );
    if (!shift) throw new BizException(Code.ORDER_NOT_FOUND, '班次不存在');
    if (Number(shift.status) !== 1) throw new BizException(Code.ORDER_STATUS_ERROR, '这个班次已经交过了');

    const closeAmount = body?.closeAmount == null ? null : Number(body.closeAmount);

    return this.db.transaction(async (tx) => {
      // ① 归班：把当班时段内该收银员「还没挂班次」的销售单补挂到这个班。
      //    收银台开单时一般已经写了 shift_id（见 order.service），这里只是兜底，
      //    防止客户端没开班就卖货、或老数据没挂班导致单子漏在班外。
      await tx.execute(
        `UPDATE sales_order SET shift_id=?
         WHERE store_id=? AND cashier_id=? AND status IN (2,3)
           AND paid_at >= ? AND (shift_id IS NULL OR shift_id=0)`,
        [id, storeId, shift.cashier_id, shift.open_time],
      );
      // ② 统计：按「挂在本班上的销售单」汇总，而不是按刚归班了几行。
      //    1.33.2 实测踩到过：开单时就挂班的单，归班 UPDATE 影响 0 行，
      //    交班后后台「单数/营业额」永远显示 0，只剩现金金额对得上。
      //    金额按净额（实收 − 已退）：当班收 1000 退了 200，交班应显示 800。
      const agg = await tx.one<any>(
        `SELECT COUNT(*) c,
                COALESCE(SUM(paid_amount - COALESCE(refunded_amount,0)),0) v
           FROM sales_order WHERE shift_id=? AND status IN (2,3)`, [id],
      );
      const orderCount = Number(agg?.c || 0);
      const totalAmount = Number(agg?.v || 0);

      // 当班时段内该收银员的会员充值单（未挂班次的）也归班，交班现金才算得全
      await tx.execute(
        `UPDATE member_recharge SET shift_id=?
         WHERE store_id=? AND operator_id=? AND shift_id IS NULL AND status=1 AND created_at >= ?`,
        [id, storeId, shift.cashier_id, shift.open_time],
      );

      // 关班时把「当班现金」算准并落成快照（1.33.0）。
      // 以前列表里的当班现金是实时 SUM(amount - refunded_amount)：次日在旧单上退款，
      // 昨天已交班的短款/长款金额会被追溯改写。关班这一刻算出来的数才是当班事实。
      const cashRow = await tx.one<any>(
        `SELECT COALESCE(SUM(p.amount - COALESCE(p.refunded_amount,0)),0) v
           FROM sales_payment p JOIN sales_order o ON o.id=p.order_id
          WHERE o.shift_id=? AND p.channel='cash'`, [id],
      );
      const rechargeRow = await tx.one<any>(
        `SELECT COALESCE(SUM(amount),0) v FROM member_recharge
          WHERE shift_id=? AND channel='cash' AND status=1`, [id],
      );
      // 1.33.2：当班退给顾客的现金也要从现金里减掉，否则收银员点钞少的那笔钱在账上找不到。
      // 只算「不是本班订单」的退款：同班卖出又同班退的，金额已经在上面 refunded_amount 里扣过，
      // 再减一次会把当班现金扣两遍。
      const refundRow = await tx.one<any>(
        `SELECT COALESCE(SUM(f.amount),0) v
           FROM sales_refund f JOIN sales_order fo ON fo.id=f.order_id
          WHERE f.shift_id=? AND f.status=5 AND LOWER(f.channel)='cash'
            AND (fo.shift_id IS NULL OR fo.shift_id=0 OR fo.shift_id<>f.shift_id)`, [id],
      );
      const salesCash = Number(cashRow?.v || 0);
      const rechargeCash = Number(rechargeRow?.v || 0);
      const refundCash = Number(refundRow?.v || 0);
      // 快照口径与列表里的实时值保持一致：销售现金净额 + 现金充值 − 现金退款
      const cashSnapshot = (salesCash + rechargeCash - refundCash).toFixed(2);
      const rechargeSnapshot = rechargeCash.toFixed(2);
      const upd = await tx.execute(
        `UPDATE cashier_shift
            SET close_time=NOW(), close_amount=?, order_count=?, total_amount=?, status=2,
                cash_amount=?, recharge_cash=?,
                remark=IF(?='', remark, ?)
          WHERE id=? AND status=1`,
        [
          closeAmount == null ? null : closeAmount.toFixed(2),
          orderCount, totalAmount.toFixed(2),
          cashSnapshot, rechargeSnapshot,
          body?.remark || '', body?.remark || '', id,
        ],
      );
      if (!upd.affectedRows) throw new BizException(Code.ORDER_STATUS_ERROR, '这个班次已经交过了');
      return {
        ok: true, orderCount, totalAmount: Math.round(totalAmount * 100) / 100,
        cashAmount: Number(cashSnapshot), rechargeCash: Number(rechargeSnapshot),
        // 明细拆分给收银台：现金里有多少是卖货收的、多少是充值收的、多少是退出去的
        salesCash: Math.round(salesCash * 100) / 100,
        refundCash: Math.round(refundCash * 100) / 100,
      };
    });
  }

  /** 收银台当前未关的班次（收银员一进来就知道自己在哪一班） */
  async current() {
    const storeId = currentStoreId();
    const user = currentUser();
    const row = await this.db.one<any>(
      `SELECT id, shift_no shiftNo, DATE_FORMAT(open_time,'%Y-%m-%d %H:%i:%s') openTime, open_amount openAmount
       FROM cashier_shift WHERE store_id=? AND cashier_id=? AND status=1 ORDER BY id DESC LIMIT 1`,
      [storeId, user.userId],
    );
    return row ? {
      id: Number(row.id), shiftNo: row.shiftNo, openTime: row.openTime,
      openAmount: Number(row.openAmount || 0),
    } : null;
  }

  private dayStr(d: Date) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /** DATE() 出来的可能是 Date 也可能是字符串，统一成 YYYY-MM-DD 好做 key */
  private dateKey(v: any) {
    if (!v) return '';
    if (typeof v === 'string') return v.slice(0, 10);
    return this.dayStr(new Date(v));
  }
}

