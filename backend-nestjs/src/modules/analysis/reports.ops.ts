/**
 * 决策分析 · 促销优惠类 + 会员类
 *
 * 关键表：
 *   promotion / promotion_item   促销规则与命中明细（满减、折扣、换购等）
 *   coupon                       券模板（面额、门槛、有效期）
 *   sales_order / sales_order_item / sales_payment  销售额、优惠额、实收与付款方式
 *   member                       会员档案（开卡数、等级、余额/积分快照）
 *   member_account_log           余额与积分流水（积分口径以流水汇总为准，不看 member.points 快照）
 *
 * 口径提醒：优惠金额按 sales_order 上的各档优惠字段直接取，不要用「原价 - 实收」倒推，
 * 否则抹零、积分抵扣会被算进优惠里，和促销报表对不上。
 */
import { C, RepDef, addDays, like, n, pct, r2, ymd } from './reports.sales';

const PROMO_MODE: Record<string, string> = {
  discount: '折扣',
  special: '特价',
  reduce: '满减',
  gift: '满赠',
  exchange: '换购',
  coupon: '券',
  group: '组合',
  member: '会员专享',
};

export const PROMO_REPORTS: RepDef[] = [
  {
    key: 'promoEffect',
    name: '促销效果分析',
    group: '促销报表',
    desc: '每个方案带来多少单、多少让利、多少实收；让利/实收就是这次活动的投入产出',
    cols: [
      C('code', '方案号'),
      C('modeText', '方式'),
      C('scheme', '规则'),
      C('statusText', '状态'),
      C('orderCount', '参与单数', 'int'),
      C('saving', '让利', 'money'),
      C('paid', '带动实收', 'money'),
      C('avgTicket', '客单价', 'money'),
      C('ratio', '让利率', 'rate'),
    ],
    async run(c) {
      const rows = await c.q(
        `SELECT p.id pid, COALESCE(p.code,'-') code, p.mode, COALESCE(p.scheme,'-') scheme, p.status,
                COUNT(o.id) cnt, COALESCE(SUM(o.promotion_amount),0) saving,
                COALESCE(SUM(o.paid_amount),0) paid
         FROM promotion p
         LEFT JOIN sales_order o ON o.promotion_id=p.id AND o.status IN (2,3)
              AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         WHERE p.store_id=? AND p.is_deleted=0
         GROUP BY p.id, p.code, p.mode, p.scheme, p.status
         ORDER BY saving DESC`,
        [c.from, c.to, c.storeId],
      );
      const stMap: Record<number, string> = { 0: '草稿', 1: '进行中', 2: '已停用', 3: '已过期' };
      const out = rows.map((r) => ({
        code: r.code,
        modeText: PROMO_MODE[r.mode] || r.mode,
        scheme: r.scheme,
        statusText: stMap[Number(r.status)] || '-',
        orderCount: n(r.cnt),
        saving: r2(r.saving),
        paid: r2(r.paid),
        avgTicket: n(r.cnt) ? r2(n(r.paid) / n(r.cnt)) : 0,
        ratio: pct(r.saving, r.paid),
      }));
      return {
        rows: out,
        totals: [
          { label: '方案数', value: out.length, type: 'int' },
          { label: '让利合计', value: r2(out.reduce((s, r) => s + r.saving, 0)), type: 'money' },
          { label: '带动实收', value: r2(out.reduce((s, r) => s + r.paid, 0)), type: 'money' },
        ],
      };
    },
  },
  {
    key: 'promoItemSales',
    name: '促销商品动销',
    group: '促销报表',
    desc: '方案里配的促销价 vs 参考进价、参考毛利，配活动前先看会不会亏',
    cols: [
      C('promoCode', '方案号'),
      C('name', '商品'),
      C('barcode', '条码'),
      C('salePrice', '原价', 'money'),
      C('promoPrice', '促销价', 'money'),
      C('refIn', '参考进价', 'money'),
      C('gross', '参考毛利', 'money'),
      C('soldQty', '活动销量', 'qty'),
      C('saving', '实际让利', 'money'),
    ],
    async run(c) {
      const rows = await c.q(
        `SELECT COALESCE(p.code,'-') promoCode, i.name, COALESCE(i.barcode,'-') barcode,
                i.sale_price salePrice, i.promo_price promoPrice,
                i.ref_in_price refIn, i.ref_gross gross,
                COALESCE((SELECT SUM(it.qty) FROM sales_order_item it JOIN sales_order o ON o.id=it.order_id
                          WHERE it.promotion_id=p.id AND it.product_id=i.product_id
                            AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)),0) soldQty,
                COALESCE((SELECT SUM(it.promo_saving) FROM sales_order_item it JOIN sales_order o ON o.id=it.order_id
                          WHERE it.promotion_id=p.id AND it.product_id=i.product_id
                            AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)),0) saving
         FROM promotion_item i JOIN promotion p ON p.id=i.promotion_id
         WHERE p.store_id=? AND p.is_deleted=0
         ORDER BY p.id, i.sort LIMIT ${c.limit}`,
        [c.from, c.to, c.from, c.to, c.storeId],
      );
      const out = rows.map((r) => ({
        ...r,
        salePrice: r2(r.salePrice),
        promoPrice: r2(r.promoPrice),
        refIn: r2(r.refIn),
        gross: r2(r.gross),
        soldQty: r2(r.soldQty),
        saving: r2(r.saving),
      }));
      return {
        rows: out,
        totals: [
          { label: '促销品项', value: out.length, type: 'int' },
          { label: '活动让利', value: r2(out.reduce((s, r) => s + r.saving, 0)), type: 'money' },
        ],
      };
    },
  },
  {
    key: 'discountSummary',
    name: '优惠汇总',
    group: '促销报表',
    desc: '四类优惠分开展示：整单折扣、促销让利、抹零、积分抵扣。抹零看着小，一年下来不少',
    cols: [
      C('typeName', '优惠类型'),
      C('amount', '金额', 'money'),
      C('orderCount', '涉及单数', 'int'),
      C('paid', '对应实收', 'money'),
      C('ratio', '让利率', 'rate'),
    ],
    async run(c) {
      const t =
        (await c.one(
          `SELECT COALESCE(SUM(discount_amount),0) discount, COALESCE(SUM(promotion_amount),0) promotion,
                  COALESCE(SUM(rounding_amount),0) rounding, COALESCE(SUM(points_amount),0) points,
                  COALESCE(SUM(CASE WHEN discount_amount>0 THEN 1 ELSE 0 END),0) discountCnt,
                  COALESCE(SUM(CASE WHEN promotion_amount>0 THEN 1 ELSE 0 END),0) promotionCnt,
                  COALESCE(SUM(CASE WHEN rounding_amount>0 THEN 1 ELSE 0 END),0) roundingCnt,
                  COALESCE(SUM(CASE WHEN points_amount>0 THEN 1 ELSE 0 END),0) pointsCnt,
                  COALESCE(SUM(paid_amount),0) paid
           FROM sales_order
           WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)`,
          [c.storeId, c.from, c.to],
        )) || {};
      const paid = n(t.paid);
      const rows = [
        { typeName: '整单折扣', amount: n(t.discount), orderCount: n(t.discountCnt) },
        { typeName: '促销让利', amount: n(t.promotion), orderCount: n(t.promotionCnt) },
        { typeName: '抹零', amount: n(t.rounding), orderCount: n(t.roundingCnt) },
        { typeName: '积分抵扣', amount: n(t.points), orderCount: n(t.pointsCnt) },
      ].map((r) => ({ ...r, amount: r2(r.amount), paid: r2(paid), ratio: pct(r.amount, paid) }));
      const all = rows.reduce((s, r) => s + r.amount, 0);
      return {
        rows,
        totals: [
          { label: '优惠合计', value: r2(all), type: 'money' },
          { label: '实收', value: r2(paid), type: 'money' },
          { label: '整体让利率', value: pct(all, paid), type: 'rate' },
        ],
      };
    },
  },
  {
    key: 'discountDetail',
    name: '折扣明细',
    group: '促销报表',
    desc: '谁在打折、打了多少。按收银员汇总，权限收紧时就盯这张',
    cols: [
      C('cashier', '收银员'),
      C('orderCount', '单数', 'int'),
      C('discount', '整单折扣', 'money'),
      C('promotion', '促销让利', 'money'),
      C('rounding', '抹零', 'money'),
      C('saving', '优惠合计', 'money'),
      C('paid', '实收', 'money'),
      C('ratio', '让利率', 'rate'),
    ],
    async run(c) {
      const rows = await c.q(
        `SELECT COALESCE(u.real_name,'未知') cashier, COUNT(*) cnt,
                COALESCE(SUM(o.discount_amount),0) discount, COALESCE(SUM(o.promotion_amount),0) promotion,
                COALESCE(SUM(o.rounding_amount),0) rounding, COALESCE(SUM(o.paid_amount),0) paid
         FROM sales_order o LEFT JOIN sys_user u ON u.id=o.cashier_id
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY COALESCE(u.real_name,'未知') ORDER BY discount DESC`,
        [c.storeId, c.from, c.to],
      );
      return {
        rows: rows.map((r) => ({
          cashier: r.cashier,
          orderCount: n(r.cnt),
          discount: r2(r.discount),
          promotion: r2(r.promotion),
          rounding: r2(r.rounding),
          saving: r2(n(r.discount) + n(r.promotion) + n(r.rounding)),
          paid: r2(r.paid),
          ratio: pct(n(r.discount) + n(r.promotion) + n(r.rounding), r.paid),
        })),
        totals: [
          { label: '优惠合计', value: r2(rows.reduce((s, r) => s + n(r.discount) + n(r.promotion) + n(r.rounding), 0)), type: 'money' },
        ],
      };
    },
  },
  {
    key: 'couponUse',
    name: '优惠券核销',
    group: '促销报表',
    desc: '发放、使用、未用、过期四个数，核销率低的券就是在白印',
    cols: [
      C('name', '券'),
      C('typeText', '类型'),
      C('faceValue', '面额', 'money'),
      C('minAmount', '门槛', 'money'),
      C('issued', '发放', 'int'),
      C('used', '已用', 'int'),
      C('expired', '过期', 'int'),
      C('unused', '未用', 'int'),
      C('useRate', '核销率', 'rate'),
    ],
    async run(c) {
      const rows = await c.q(
        `SELECT cp.name, cp.coupon_type type, cp.face_value faceValue, cp.threshold_amount minAmount,
                COUNT(mc.id) issued,
                COALESCE(SUM(CASE WHEN mc.status=2 THEN 1 ELSE 0 END),0) used,
                COALESCE(SUM(CASE WHEN mc.status=3 THEN 1 ELSE 0 END),0) expired,
                COALESCE(SUM(CASE WHEN mc.status=1 THEN 1 ELSE 0 END),0) unused
         FROM coupon cp LEFT JOIN coupon_instance mc ON mc.coupon_id=cp.id
         WHERE cp.store_id=? AND cp.is_deleted=0
         GROUP BY cp.id, cp.name, cp.coupon_type, cp.face_value, cp.threshold_amount
         ORDER BY issued DESC`,
        [c.storeId],
      );
      const typeMap: Record<string, string> = { 1: '代金券', 2: '单品券', 3: '折扣券', 4: '兑换券' };
      const out = rows.map((r) => ({
        name: r.name,
        typeText: typeMap[r.type] || r.type,
        faceValue: r2(r.faceValue),
        minAmount: r2(r.minAmount),
        issued: n(r.issued),
        used: n(r.used),
        expired: n(r.expired),
        unused: n(r.unused),
        useRate: pct(r.used, r.issued),
      }));
      return {
        rows: out,
        totals: [
          { label: '发放', value: out.reduce((s, r) => s + r.issued, 0), type: 'int' },
          { label: '核销', value: out.reduce((s, r) => s + r.used, 0), type: 'int' },
        ],
      };
    },
  },
  {
    key: 'giftIssue',
    name: '赠品发放',
    group: '促销报表',
    desc: '满赠类方案的赠品与门槛，按单数核一下赠品成本',
    cols: [
      C('code', '方案号'),
      C('giftDesc', '赠品'),
      C('giftQty', '赠数', 'int'),
      C('thresholdAmount', '满额门槛', 'money'),
      C('thresholdQty', '满件门槛', 'int'),
      C('orderCount', '参与单数', 'int'),
      C('saving', '让利', 'money'),
    ],
    async run(c) {
      const rows = await c.q(
        `SELECT COALESCE(p.code,'-') code, COALESCE(p.gift_desc,'-') giftDesc, p.gift_qty giftQty,
                p.threshold_amount thresholdAmount, p.threshold_qty thresholdQty,
                COUNT(o.id) cnt, COALESCE(SUM(o.promotion_amount),0) saving
         FROM promotion p
         LEFT JOIN sales_order o ON o.promotion_id=p.id AND o.status IN (2,3)
              AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         WHERE p.store_id=? AND p.is_deleted=0 AND (p.mode='gift' OR p.gift_desc IS NOT NULL)
         GROUP BY p.id, p.code, p.gift_desc, p.gift_qty, p.threshold_amount, p.threshold_qty
         ORDER BY cnt DESC`,
        [c.from, c.to, c.storeId],
      );
      return {
        rows: rows.map((r) => ({
          ...r,
          giftQty: n(r.giftQty),
          thresholdAmount: r2(r.thresholdAmount),
          thresholdQty: n(r.thresholdQty),
          orderCount: n(r.cnt),
          saving: r2(r.saving),
        })),
        totals: [
          { label: '方案数', value: rows.length, type: 'int' },
          { label: '参与单数', value: rows.reduce((s, r) => s + n(r.cnt), 0), type: 'int' },
        ],
      };
    },
  },
];

/* -------------------------------- 会员类 -------------------------------- */

export const MEMBER_REPORTS: RepDef[] = [
  {
    key: 'memberRank',
    name: '会员消费排行',
    group: '会员报表',
    desc: '按消费额排序，带等级、余额、积分和最近一次消费，做重点客户维护用',
    cols: [
      C('rank', '名次', 'int'),
      C('name', '会员'),
      C('memberNo', '卡号'),
      C('levelName', '等级'),
      C('orderCount', '单数', 'int'),
      C('paid', '消费额', 'money'),
      C('avgTicket', '客单价', 'money'),
      C('balance', '储值余额', 'money'),
      C('points', '积分', 'int'),
      C('lastVisit', '最近消费'),
    ],
    async run(c) {
      // 1.38.6：会员档案的 store_id 可能是 0（全局会员，不绑门店），
      // 原来只认 m.store_id=? 会把全局会员全漏掉——同一批人「会员复购」算 5 个、
      // 「会员消费排行」只出 4 个，两张表对不上。这里放开成「本店 + 全局」。
      const rows = await c.q(
        `SELECT m.name, COALESCE(m.member_no,'-') memberNo, COALESCE(ml.name,'-') levelName,
                m.balance, m.points, COUNT(o.id) cnt, COALESCE(SUM(o.paid_amount),0) paid,
                DATE_FORMAT(MAX(o.created_at),'%Y-%m-%d') lastVisit
         FROM member m
         LEFT JOIN member_level ml ON ml.id=m.level_id
         LEFT JOIN sales_order o ON o.member_id=m.id AND o.status IN (2,3)
              AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         WHERE (m.store_id=? OR m.store_id=0) AND m.is_deleted=0
           AND (?='' OR m.name LIKE ? OR m.member_no LIKE ?)
         GROUP BY m.id, m.name, m.member_no, ml.name, m.balance, m.points
         HAVING cnt>0 ORDER BY paid DESC LIMIT ${c.limit}`,
        [c.from, c.to, c.storeId, c.storeId, c.keyword, like(c.keyword), like(c.keyword)],
      );
      const out = rows.map((r, i) => ({
        ...r,
        rank: i + 1,
        orderCount: n(r.cnt),
        paid: r2(r.paid),
        avgTicket: n(r.cnt) ? r2(n(r.paid) / n(r.cnt)) : 0,
        balance: r2(r.balance),
        points: n(r.points),
        lastVisit: r.lastVisit || '-',
      }));
      return {
        rows: out,
        totals: [
          { label: '消费会员', value: out.length, type: 'int' },
          { label: '消费总额', value: r2(out.reduce((s, r) => s + r.paid, 0)), type: 'money' },
        ],
      };
    },
  },
  {
    key: 'memberGrowth',
    name: '会员新增趋势',
    group: '会员报表',
    desc: '逐日新增会员，跟营业额并排看就知道拉新有没有带来销售',
    cols: [
      C('date', '日期', 'date'),
      C('newCount', '新增会员', 'int'),
      C('cumCount', '累计会员', 'int'),
      C('orderCount', '当日会员单数', 'int'),
      C('paid', '当日会员消费', 'money'),
    ],
    async run(c) {
      // 1.38.6：会员新增/累计也要把全局会员（store_id=0）算进本店
      const add = await c.q(
        `SELECT DATE(created_at) d, COUNT(*) cnt FROM member
         WHERE (store_id=? OR store_id=0) AND is_deleted=0 AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE(created_at)`,
        [c.storeId, c.from, c.to],
      );
      const sale = await c.q(
        `SELECT DATE(created_at) d, COUNT(*) cnt, COALESCE(SUM(paid_amount),0) paid FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND member_id>0 AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE(created_at)`,
        [c.storeId, c.from, c.to],
      );
      const before = await c.one(
        `SELECT COUNT(*) cnt FROM member WHERE (store_id=? OR store_id=0) AND is_deleted=0 AND created_at < DATE_ADD(?, INTERVAL 1 DAY)`,
        [c.storeId, c.from],
      );
      const addMap = new Map(add.map((r) => [ymd(r.d), n(r.cnt)]));
      const saleMap = new Map(sale.map((r) => [ymd(r.d), r]));
      let cum = n(before.cnt);
      const out: any[] = [];
      let cur = c.from;
      let guard = 0;
      while (cur <= c.to && guard++ < 400) {
        const nc = addMap.get(cur) || 0;
        cum += nc;
        const s = saleMap.get(cur);
        out.push({
          date: cur,
          newCount: nc,
          cumCount: cum,
          orderCount: s ? n(s.cnt) : 0,
          paid: s ? r2(s.paid) : 0,
        });
        cur = addDays(cur, 1);
      }
      return {
        rows: out,
        totals: [
          { label: '区间新增', value: out.reduce((s, r) => s + r.newCount, 0), type: 'int' },
          { label: '期末会员数', value: cum, type: 'int' },
        ],
      };
    },
  },
  {
    key: 'memberLevelMix',
    name: '会员等级分布',
    group: '会员报表',
    desc: '各等级的人数、消费、余额；高等级人少但贡献大是正常的',
    cols: [
      C('name', '等级'),
      C('discount', '折扣', 'rate'),
      C('memberCount', '人数', 'int'),
      C('orderCount', '单数', 'int'),
      C('paid', '消费额', 'money'),
      C('avgTicket', '客单价', 'money'),
      C('avgPaid', '人均消费', 'money'),
      C('balance', '储值余额', 'money'),
    ],
    async run(c) {
      const rows = await c.q(
        `SELECT COALESCE(ml.name,'未定级') name, COALESCE(ml.discount,100) discount,
                COUNT(DISTINCT m.id) memberCount, COUNT(o.id) cnt,
                COALESCE(SUM(o.paid_amount),0) paid, COALESCE(SUM(m.balance),0) balance
         FROM member m
         LEFT JOIN member_level ml ON ml.id=m.level_id
         LEFT JOIN sales_order o ON o.member_id=m.id AND o.status IN (2,3)
              AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         WHERE m.store_id=? AND m.is_deleted=0
         GROUP BY COALESCE(ml.name,'未定级'), COALESCE(ml.discount,100)
         ORDER BY paid DESC`,
        [c.from, c.to, c.storeId],
      );
      return {
        rows: rows.map((r) => ({
          name: r.name,
          discount: n(r.discount) ? r2(n(r.discount)) : 100,
          memberCount: n(r.memberCount),
          orderCount: n(r.cnt),
          paid: r2(r.paid),
          avgTicket: n(r.cnt) ? r2(n(r.paid) / n(r.cnt)) : 0,
          avgPaid: n(r.memberCount) ? r2(n(r.paid) / n(r.memberCount)) : 0,
          balance: r2(r.balance),
        })),
        totals: [
          { label: '会员数', value: rows.reduce((s, r) => s + n(r.memberCount), 0), type: 'int' },
          { label: '消费额', value: r2(rows.reduce((s, r) => s + n(r.paid), 0)), type: 'money' },
        ],
      };
    },
  },
  {
    key: 'memberRecharge',
    name: '储值充值消费',
    group: '会员报表',
    desc: '充值、消费、退款、调整四类流水分开，充值大于消费说明钱还没花出去（是负债）',
    cols: [
      C('typeName', '流水类型'),
      C('count', '笔数', 'int'),
      C('amount', '金额', 'money'),
      C('memberCount', '涉及会员', 'int'),
    ],
    async run(c) {
      const rows = await c.q(
        `SELECT change_type ct, COUNT(*) cnt, COALESCE(SUM(ABS(amount)),0) amount,
                COUNT(DISTINCT member_id) memberCount
         FROM member_account_log
         WHERE store_id=? AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY) AND amount<>0
         GROUP BY change_type ORDER BY amount DESC`,
        [c.storeId, c.from, c.to],
      );
      const map: Record<number, string> = { 1: '充值', 2: '消费', 3: '退款', 4: '调整', 5: '赠送' };
      const out = rows.map((r) => ({
        typeName: map[Number(r.ct)] || `类型${r.ct}`,
        count: n(r.cnt),
        amount: r2(r.amount),
        memberCount: n(r.memberCount),
      }));
      return {
        rows: out,
        totals: [
          { label: '流水笔数', value: out.reduce((s, r) => s + r.count, 0), type: 'int' },
          { label: '金额合计', value: r2(out.reduce((s, r) => s + r.amount, 0)), type: 'money' },
        ],
      };
    },
  },
  {
    key: 'memberPoints',
    name: '积分发放使用',
    group: '会员报表',
    desc: '积分发出去多少、用掉多少、抵扣了多少钱；发得多用得少是隐性负债',
    cols: [
      C('typeName', '类型'),
      C('count', '笔数', 'int'),
      C('points', '积分', 'int'),
      C('memberCount', '涉及会员', 'int'),
    ],
    async run(c) {
      const rows = await c.q(
        `SELECT change_type ct, COUNT(*) cnt, COALESCE(SUM(points),0) points,
                COUNT(DISTINCT member_id) memberCount
         FROM member_account_log
         WHERE store_id=? AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY) AND points<>0
         GROUP BY change_type ORDER BY points DESC`,
        [c.storeId, c.from, c.to],
      );
      const map: Record<number, string> = { 1: '充值送分', 2: '消费得分', 3: '积分抵扣', 4: '调整' };
      const out = rows.map((r) => ({
        typeName: map[Number(r.ct)] || `类型${r.ct}`,
        count: n(r.cnt),
        points: Math.round(n(r.points)),
        memberCount: n(r.memberCount),
      }));
      // 1.38.6：积分抵扣金额原来取 sales_order.points_amount，但收银台实际是把
      // 「积分抵扣」记成一条 sales_payment（channel='points', status 1/3/4），
      // 订单上的 points_used/points_amount 全是 0，导致这张表永远显示抵扣 0 元。
      // 现在改按支付流水统计，笔数按订单去重。
      const deduct = await c.one(
        `SELECT COUNT(DISTINCT p.order_id) cnt, COALESCE(SUM(p.amount),0) amount
         FROM sales_payment p
         WHERE p.store_id=? AND p.channel='points' AND p.status IN (1,3,4)
           AND p.paid_at >= ? AND p.paid_at < DATE_ADD(?, INTERVAL 1 DAY)`,
        [c.storeId, c.from, c.to],
      );
      return {
        rows: out,
        totals: [
          { label: '积分抵扣金额', value: r2(deduct.amount), type: 'money' },
          { label: '抵扣单数', value: n(deduct.cnt), type: 'int' },
        ],
      };
    },
  },
  {
    key: 'memberRepurchase',
    name: '会员复购分析',
    group: '会员报表',
    desc: '区间内买 1 次、2–3 次、4 次以上的会员各占多少，复购率 = 买两次以上的人 ÷ 消费会员',
    cols: [
      C('bucket', '消费次数'),
      C('memberCount', '会员数', 'int'),
      C('paid', '消费额', 'money'),
      C('avgPaid', '人均消费', 'money'),
      C('pct', '人数占比', 'rate'),
    ],
    async run(c) {
      const rows = await c.q(
        `SELECT CASE WHEN cnt=1 THEN '1 次' WHEN cnt<=3 THEN '2–3 次' WHEN cnt<=6 THEN '4–6 次' ELSE '7 次以上' END bucket,
                COUNT(*) memberCount, SUM(paid) paid, MIN(cnt) minCnt
         FROM (SELECT member_id, COUNT(*) cnt, SUM(paid_amount) paid
               FROM sales_order WHERE store_id=? AND status IN (2,3) AND member_id>0
                 AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
               GROUP BY member_id) t
         GROUP BY bucket ORDER BY minCnt`,
        [c.storeId, c.from, c.to],
      );
      const total = rows.reduce((s, r) => s + n(r.memberCount), 0);
      const repeat = rows.filter((r) => r.bucket !== '1 次').reduce((s, r) => s + n(r.memberCount), 0);
      return {
        rows: rows.map((r) => ({
          bucket: r.bucket,
          memberCount: n(r.memberCount),
          paid: r2(r.paid),
          avgPaid: n(r.memberCount) ? r2(n(r.paid) / n(r.memberCount)) : 0,
          pct: pct(r.memberCount, total),
        })),
        totals: [
          { label: '消费会员', value: total, type: 'int' },
          { label: '复购会员', value: repeat, type: 'int' },
          { label: '复购率', value: pct(repeat, total), type: 'rate' },
        ],
      };
    },
  },
];

