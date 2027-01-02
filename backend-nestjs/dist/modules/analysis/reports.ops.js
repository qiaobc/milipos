"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MEMBER_REPORTS = exports.PROMO_REPORTS = void 0;
const reports_sales_1 = require("./reports.sales");
const PROMO_MODE = {
    discount: '折扣',
    special: '特价',
    reduce: '满减',
    gift: '满赠',
    exchange: '换购',
    coupon: '券',
    group: '组合',
    member: '会员专享',
};
exports.PROMO_REPORTS = [
    {
        key: 'promoEffect',
        name: '促销效果分析',
        group: '促销报表',
        desc: '每个方案带来多少单、多少让利、多少实收；让利/实收就是这次活动的投入产出',
        cols: [
            (0, reports_sales_1.C)('code', '方案号'),
            (0, reports_sales_1.C)('modeText', '方式'),
            (0, reports_sales_1.C)('scheme', '规则'),
            (0, reports_sales_1.C)('statusText', '状态'),
            (0, reports_sales_1.C)('orderCount', '参与单数', 'int'),
            (0, reports_sales_1.C)('saving', '让利', 'money'),
            (0, reports_sales_1.C)('paid', '带动实收', 'money'),
            (0, reports_sales_1.C)('avgTicket', '客单价', 'money'),
            (0, reports_sales_1.C)('ratio', '让利率', 'rate'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT p.id pid, COALESCE(p.code,'-') code, p.mode, COALESCE(p.scheme,'-') scheme, p.status,
                COUNT(o.id) cnt, COALESCE(SUM(o.promotion_amount),0) saving,
                COALESCE(SUM(o.paid_amount),0) paid
         FROM promotion p
         LEFT JOIN sales_order o ON o.promotion_id=p.id AND o.status IN (2,3)
              AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         WHERE p.store_id=? AND p.is_deleted=0
         GROUP BY p.id, p.code, p.mode, p.scheme, p.status
         ORDER BY saving DESC`, [c.from, c.to, c.storeId]);
            const stMap = { 0: '草稿', 1: '进行中', 2: '已停用', 3: '已过期' };
            const out = rows.map((r) => ({
                code: r.code,
                modeText: PROMO_MODE[r.mode] || r.mode,
                scheme: r.scheme,
                statusText: stMap[Number(r.status)] || '-',
                orderCount: (0, reports_sales_1.n)(r.cnt),
                saving: (0, reports_sales_1.r2)(r.saving),
                paid: (0, reports_sales_1.r2)(r.paid),
                avgTicket: (0, reports_sales_1.n)(r.cnt) ? (0, reports_sales_1.r2)((0, reports_sales_1.n)(r.paid) / (0, reports_sales_1.n)(r.cnt)) : 0,
                ratio: (0, reports_sales_1.pct)(r.saving, r.paid),
            }));
            return {
                rows: out,
                totals: [
                    { label: '方案数', value: out.length, type: 'int' },
                    { label: '让利合计', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.saving, 0)), type: 'money' },
                    { label: '带动实收', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.paid, 0)), type: 'money' },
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
            (0, reports_sales_1.C)('promoCode', '方案号'),
            (0, reports_sales_1.C)('name', '商品'),
            (0, reports_sales_1.C)('barcode', '条码'),
            (0, reports_sales_1.C)('salePrice', '原价', 'money'),
            (0, reports_sales_1.C)('promoPrice', '促销价', 'money'),
            (0, reports_sales_1.C)('refIn', '参考进价', 'money'),
            (0, reports_sales_1.C)('gross', '参考毛利', 'money'),
            (0, reports_sales_1.C)('soldQty', '活动销量', 'qty'),
            (0, reports_sales_1.C)('saving', '实际让利', 'money'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT COALESCE(p.code,'-') promoCode, i.name, COALESCE(i.barcode,'-') barcode,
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
         ORDER BY p.id, i.sort LIMIT ${c.limit}`, [c.from, c.to, c.from, c.to, c.storeId]);
            const out = rows.map((r) => ({
                ...r,
                salePrice: (0, reports_sales_1.r2)(r.salePrice),
                promoPrice: (0, reports_sales_1.r2)(r.promoPrice),
                refIn: (0, reports_sales_1.r2)(r.refIn),
                gross: (0, reports_sales_1.r2)(r.gross),
                soldQty: (0, reports_sales_1.r2)(r.soldQty),
                saving: (0, reports_sales_1.r2)(r.saving),
            }));
            return {
                rows: out,
                totals: [
                    { label: '促销品项', value: out.length, type: 'int' },
                    { label: '活动让利', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.saving, 0)), type: 'money' },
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
            (0, reports_sales_1.C)('typeName', '优惠类型'),
            (0, reports_sales_1.C)('amount', '金额', 'money'),
            (0, reports_sales_1.C)('orderCount', '涉及单数', 'int'),
            (0, reports_sales_1.C)('paid', '对应实收', 'money'),
            (0, reports_sales_1.C)('ratio', '让利率', 'rate'),
        ],
        async run(c) {
            const t = (await c.one(`SELECT COALESCE(SUM(discount_amount),0) discount, COALESCE(SUM(promotion_amount),0) promotion,
                  COALESCE(SUM(rounding_amount),0) rounding, COALESCE(SUM(points_amount),0) points,
                  COALESCE(SUM(CASE WHEN discount_amount>0 THEN 1 ELSE 0 END),0) discountCnt,
                  COALESCE(SUM(CASE WHEN promotion_amount>0 THEN 1 ELSE 0 END),0) promotionCnt,
                  COALESCE(SUM(CASE WHEN rounding_amount>0 THEN 1 ELSE 0 END),0) roundingCnt,
                  COALESCE(SUM(CASE WHEN points_amount>0 THEN 1 ELSE 0 END),0) pointsCnt,
                  COALESCE(SUM(paid_amount),0) paid
           FROM sales_order
           WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)`, [c.storeId, c.from, c.to])) || {};
            const paid = (0, reports_sales_1.n)(t.paid);
            const rows = [
                { typeName: '整单折扣', amount: (0, reports_sales_1.n)(t.discount), orderCount: (0, reports_sales_1.n)(t.discountCnt) },
                { typeName: '促销让利', amount: (0, reports_sales_1.n)(t.promotion), orderCount: (0, reports_sales_1.n)(t.promotionCnt) },
                { typeName: '抹零', amount: (0, reports_sales_1.n)(t.rounding), orderCount: (0, reports_sales_1.n)(t.roundingCnt) },
                { typeName: '积分抵扣', amount: (0, reports_sales_1.n)(t.points), orderCount: (0, reports_sales_1.n)(t.pointsCnt) },
            ].map((r) => ({ ...r, amount: (0, reports_sales_1.r2)(r.amount), paid: (0, reports_sales_1.r2)(paid), ratio: (0, reports_sales_1.pct)(r.amount, paid) }));
            const all = rows.reduce((s, r) => s + r.amount, 0);
            return {
                rows,
                totals: [
                    { label: '优惠合计', value: (0, reports_sales_1.r2)(all), type: 'money' },
                    { label: '实收', value: (0, reports_sales_1.r2)(paid), type: 'money' },
                    { label: '整体让利率', value: (0, reports_sales_1.pct)(all, paid), type: 'rate' },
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
            (0, reports_sales_1.C)('cashier', '收银员'),
            (0, reports_sales_1.C)('orderCount', '单数', 'int'),
            (0, reports_sales_1.C)('discount', '整单折扣', 'money'),
            (0, reports_sales_1.C)('promotion', '促销让利', 'money'),
            (0, reports_sales_1.C)('rounding', '抹零', 'money'),
            (0, reports_sales_1.C)('saving', '优惠合计', 'money'),
            (0, reports_sales_1.C)('paid', '实收', 'money'),
            (0, reports_sales_1.C)('ratio', '让利率', 'rate'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT COALESCE(u.real_name,'未知') cashier, COUNT(*) cnt,
                COALESCE(SUM(o.discount_amount),0) discount, COALESCE(SUM(o.promotion_amount),0) promotion,
                COALESCE(SUM(o.rounding_amount),0) rounding, COALESCE(SUM(o.paid_amount),0) paid
         FROM sales_order o LEFT JOIN sys_user u ON u.id=o.cashier_id
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY COALESCE(u.real_name,'未知') ORDER BY discount DESC`, [c.storeId, c.from, c.to]);
            return {
                rows: rows.map((r) => ({
                    cashier: r.cashier,
                    orderCount: (0, reports_sales_1.n)(r.cnt),
                    discount: (0, reports_sales_1.r2)(r.discount),
                    promotion: (0, reports_sales_1.r2)(r.promotion),
                    rounding: (0, reports_sales_1.r2)(r.rounding),
                    saving: (0, reports_sales_1.r2)((0, reports_sales_1.n)(r.discount) + (0, reports_sales_1.n)(r.promotion) + (0, reports_sales_1.n)(r.rounding)),
                    paid: (0, reports_sales_1.r2)(r.paid),
                    ratio: (0, reports_sales_1.pct)((0, reports_sales_1.n)(r.discount) + (0, reports_sales_1.n)(r.promotion) + (0, reports_sales_1.n)(r.rounding), r.paid),
                })),
                totals: [
                    { label: '优惠合计', value: (0, reports_sales_1.r2)(rows.reduce((s, r) => s + (0, reports_sales_1.n)(r.discount) + (0, reports_sales_1.n)(r.promotion) + (0, reports_sales_1.n)(r.rounding), 0)), type: 'money' },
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
            (0, reports_sales_1.C)('name', '券'),
            (0, reports_sales_1.C)('typeText', '类型'),
            (0, reports_sales_1.C)('faceValue', '面额', 'money'),
            (0, reports_sales_1.C)('minAmount', '门槛', 'money'),
            (0, reports_sales_1.C)('issued', '发放', 'int'),
            (0, reports_sales_1.C)('used', '已用', 'int'),
            (0, reports_sales_1.C)('expired', '过期', 'int'),
            (0, reports_sales_1.C)('unused', '未用', 'int'),
            (0, reports_sales_1.C)('useRate', '核销率', 'rate'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT cp.name, cp.coupon_type type, cp.face_value faceValue, cp.threshold_amount minAmount,
                COUNT(mc.id) issued,
                COALESCE(SUM(CASE WHEN mc.status=2 THEN 1 ELSE 0 END),0) used,
                COALESCE(SUM(CASE WHEN mc.status=3 THEN 1 ELSE 0 END),0) expired,
                COALESCE(SUM(CASE WHEN mc.status=1 THEN 1 ELSE 0 END),0) unused
         FROM coupon cp LEFT JOIN coupon_instance mc ON mc.coupon_id=cp.id
         WHERE cp.store_id=? AND cp.is_deleted=0
         GROUP BY cp.id, cp.name, cp.coupon_type, cp.face_value, cp.threshold_amount
         ORDER BY issued DESC`, [c.storeId]);
            const typeMap = { 1: '代金券', 2: '单品券', 3: '折扣券', 4: '兑换券' };
            const out = rows.map((r) => ({
                name: r.name,
                typeText: typeMap[r.type] || r.type,
                faceValue: (0, reports_sales_1.r2)(r.faceValue),
                minAmount: (0, reports_sales_1.r2)(r.minAmount),
                issued: (0, reports_sales_1.n)(r.issued),
                used: (0, reports_sales_1.n)(r.used),
                expired: (0, reports_sales_1.n)(r.expired),
                unused: (0, reports_sales_1.n)(r.unused),
                useRate: (0, reports_sales_1.pct)(r.used, r.issued),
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
            (0, reports_sales_1.C)('code', '方案号'),
            (0, reports_sales_1.C)('giftDesc', '赠品'),
            (0, reports_sales_1.C)('giftQty', '赠数', 'int'),
            (0, reports_sales_1.C)('thresholdAmount', '满额门槛', 'money'),
            (0, reports_sales_1.C)('thresholdQty', '满件门槛', 'int'),
            (0, reports_sales_1.C)('orderCount', '参与单数', 'int'),
            (0, reports_sales_1.C)('saving', '让利', 'money'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT COALESCE(p.code,'-') code, COALESCE(p.gift_desc,'-') giftDesc, p.gift_qty giftQty,
                p.threshold_amount thresholdAmount, p.threshold_qty thresholdQty,
                COUNT(o.id) cnt, COALESCE(SUM(o.promotion_amount),0) saving
         FROM promotion p
         LEFT JOIN sales_order o ON o.promotion_id=p.id AND o.status IN (2,3)
              AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         WHERE p.store_id=? AND p.is_deleted=0 AND (p.mode='gift' OR p.gift_desc IS NOT NULL)
         GROUP BY p.id, p.code, p.gift_desc, p.gift_qty, p.threshold_amount, p.threshold_qty
         ORDER BY cnt DESC`, [c.from, c.to, c.storeId]);
            return {
                rows: rows.map((r) => ({
                    ...r,
                    giftQty: (0, reports_sales_1.n)(r.giftQty),
                    thresholdAmount: (0, reports_sales_1.r2)(r.thresholdAmount),
                    thresholdQty: (0, reports_sales_1.n)(r.thresholdQty),
                    orderCount: (0, reports_sales_1.n)(r.cnt),
                    saving: (0, reports_sales_1.r2)(r.saving),
                })),
                totals: [
                    { label: '方案数', value: rows.length, type: 'int' },
                    { label: '参与单数', value: rows.reduce((s, r) => s + (0, reports_sales_1.n)(r.cnt), 0), type: 'int' },
                ],
            };
        },
    },
];
exports.MEMBER_REPORTS = [
    {
        key: 'memberRank',
        name: '会员消费排行',
        group: '会员报表',
        desc: '按消费额排序，带等级、余额、积分和最近一次消费，做重点客户维护用',
        cols: [
            (0, reports_sales_1.C)('rank', '名次', 'int'),
            (0, reports_sales_1.C)('name', '会员'),
            (0, reports_sales_1.C)('memberNo', '卡号'),
            (0, reports_sales_1.C)('levelName', '等级'),
            (0, reports_sales_1.C)('orderCount', '单数', 'int'),
            (0, reports_sales_1.C)('paid', '消费额', 'money'),
            (0, reports_sales_1.C)('avgTicket', '客单价', 'money'),
            (0, reports_sales_1.C)('balance', '储值余额', 'money'),
            (0, reports_sales_1.C)('points', '积分', 'int'),
            (0, reports_sales_1.C)('lastVisit', '最近消费'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT m.name, COALESCE(m.member_no,'-') memberNo, COALESCE(ml.name,'-') levelName,
                m.balance, m.points, COUNT(o.id) cnt, COALESCE(SUM(o.paid_amount),0) paid,
                DATE_FORMAT(MAX(o.created_at),'%Y-%m-%d') lastVisit
         FROM member m
         LEFT JOIN member_level ml ON ml.id=m.level_id
         LEFT JOIN sales_order o ON o.member_id=m.id AND o.status IN (2,3)
              AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         WHERE (m.store_id=? OR m.store_id=0) AND m.is_deleted=0
           AND (?='' OR m.name LIKE ? OR m.member_no LIKE ?)
         GROUP BY m.id, m.name, m.member_no, ml.name, m.balance, m.points
         HAVING cnt>0 ORDER BY paid DESC LIMIT ${c.limit}`, [c.from, c.to, c.storeId, c.storeId, c.keyword, (0, reports_sales_1.like)(c.keyword), (0, reports_sales_1.like)(c.keyword)]);
            const out = rows.map((r, i) => ({
                ...r,
                rank: i + 1,
                orderCount: (0, reports_sales_1.n)(r.cnt),
                paid: (0, reports_sales_1.r2)(r.paid),
                avgTicket: (0, reports_sales_1.n)(r.cnt) ? (0, reports_sales_1.r2)((0, reports_sales_1.n)(r.paid) / (0, reports_sales_1.n)(r.cnt)) : 0,
                balance: (0, reports_sales_1.r2)(r.balance),
                points: (0, reports_sales_1.n)(r.points),
                lastVisit: r.lastVisit || '-',
            }));
            return {
                rows: out,
                totals: [
                    { label: '消费会员', value: out.length, type: 'int' },
                    { label: '消费总额', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.paid, 0)), type: 'money' },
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
            (0, reports_sales_1.C)('date', '日期', 'date'),
            (0, reports_sales_1.C)('newCount', '新增会员', 'int'),
            (0, reports_sales_1.C)('cumCount', '累计会员', 'int'),
            (0, reports_sales_1.C)('orderCount', '当日会员单数', 'int'),
            (0, reports_sales_1.C)('paid', '当日会员消费', 'money'),
        ],
        async run(c) {
            const add = await c.q(`SELECT DATE(created_at) d, COUNT(*) cnt FROM member
         WHERE (store_id=? OR store_id=0) AND is_deleted=0 AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE(created_at)`, [c.storeId, c.from, c.to]);
            const sale = await c.q(`SELECT DATE(created_at) d, COUNT(*) cnt, COALESCE(SUM(paid_amount),0) paid FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND member_id>0 AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE(created_at)`, [c.storeId, c.from, c.to]);
            const before = await c.one(`SELECT COUNT(*) cnt FROM member WHERE (store_id=? OR store_id=0) AND is_deleted=0 AND created_at < DATE_ADD(?, INTERVAL 1 DAY)`, [c.storeId, c.from]);
            const addMap = new Map(add.map((r) => [(0, reports_sales_1.ymd)(r.d), (0, reports_sales_1.n)(r.cnt)]));
            const saleMap = new Map(sale.map((r) => [(0, reports_sales_1.ymd)(r.d), r]));
            let cum = (0, reports_sales_1.n)(before.cnt);
            const out = [];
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
                    orderCount: s ? (0, reports_sales_1.n)(s.cnt) : 0,
                    paid: s ? (0, reports_sales_1.r2)(s.paid) : 0,
                });
                cur = (0, reports_sales_1.addDays)(cur, 1);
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
            (0, reports_sales_1.C)('name', '等级'),
            (0, reports_sales_1.C)('discount', '折扣', 'rate'),
            (0, reports_sales_1.C)('memberCount', '人数', 'int'),
            (0, reports_sales_1.C)('orderCount', '单数', 'int'),
            (0, reports_sales_1.C)('paid', '消费额', 'money'),
            (0, reports_sales_1.C)('avgTicket', '客单价', 'money'),
            (0, reports_sales_1.C)('avgPaid', '人均消费', 'money'),
            (0, reports_sales_1.C)('balance', '储值余额', 'money'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT COALESCE(ml.name,'未定级') name, COALESCE(ml.discount,100) discount,
                COUNT(DISTINCT m.id) memberCount, COUNT(o.id) cnt,
                COALESCE(SUM(o.paid_amount),0) paid, COALESCE(SUM(m.balance),0) balance
         FROM member m
         LEFT JOIN member_level ml ON ml.id=m.level_id
         LEFT JOIN sales_order o ON o.member_id=m.id AND o.status IN (2,3)
              AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         WHERE m.store_id=? AND m.is_deleted=0
         GROUP BY COALESCE(ml.name,'未定级'), COALESCE(ml.discount,100)
         ORDER BY paid DESC`, [c.from, c.to, c.storeId]);
            return {
                rows: rows.map((r) => ({
                    name: r.name,
                    discount: (0, reports_sales_1.n)(r.discount) ? (0, reports_sales_1.r2)((0, reports_sales_1.n)(r.discount)) : 100,
                    memberCount: (0, reports_sales_1.n)(r.memberCount),
                    orderCount: (0, reports_sales_1.n)(r.cnt),
                    paid: (0, reports_sales_1.r2)(r.paid),
                    avgTicket: (0, reports_sales_1.n)(r.cnt) ? (0, reports_sales_1.r2)((0, reports_sales_1.n)(r.paid) / (0, reports_sales_1.n)(r.cnt)) : 0,
                    avgPaid: (0, reports_sales_1.n)(r.memberCount) ? (0, reports_sales_1.r2)((0, reports_sales_1.n)(r.paid) / (0, reports_sales_1.n)(r.memberCount)) : 0,
                    balance: (0, reports_sales_1.r2)(r.balance),
                })),
                totals: [
                    { label: '会员数', value: rows.reduce((s, r) => s + (0, reports_sales_1.n)(r.memberCount), 0), type: 'int' },
                    { label: '消费额', value: (0, reports_sales_1.r2)(rows.reduce((s, r) => s + (0, reports_sales_1.n)(r.paid), 0)), type: 'money' },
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
            (0, reports_sales_1.C)('typeName', '流水类型'),
            (0, reports_sales_1.C)('count', '笔数', 'int'),
            (0, reports_sales_1.C)('amount', '金额', 'money'),
            (0, reports_sales_1.C)('memberCount', '涉及会员', 'int'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT change_type ct, COUNT(*) cnt, COALESCE(SUM(ABS(amount)),0) amount,
                COUNT(DISTINCT member_id) memberCount
         FROM member_account_log
         WHERE store_id=? AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY) AND amount<>0
         GROUP BY change_type ORDER BY amount DESC`, [c.storeId, c.from, c.to]);
            const map = { 1: '充值', 2: '消费', 3: '退款', 4: '调整', 5: '赠送' };
            const out = rows.map((r) => ({
                typeName: map[Number(r.ct)] || `类型${r.ct}`,
                count: (0, reports_sales_1.n)(r.cnt),
                amount: (0, reports_sales_1.r2)(r.amount),
                memberCount: (0, reports_sales_1.n)(r.memberCount),
            }));
            return {
                rows: out,
                totals: [
                    { label: '流水笔数', value: out.reduce((s, r) => s + r.count, 0), type: 'int' },
                    { label: '金额合计', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.amount, 0)), type: 'money' },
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
            (0, reports_sales_1.C)('typeName', '类型'),
            (0, reports_sales_1.C)('count', '笔数', 'int'),
            (0, reports_sales_1.C)('points', '积分', 'int'),
            (0, reports_sales_1.C)('memberCount', '涉及会员', 'int'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT change_type ct, COUNT(*) cnt, COALESCE(SUM(points),0) points,
                COUNT(DISTINCT member_id) memberCount
         FROM member_account_log
         WHERE store_id=? AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY) AND points<>0
         GROUP BY change_type ORDER BY points DESC`, [c.storeId, c.from, c.to]);
            const map = { 1: '充值送分', 2: '消费得分', 3: '积分抵扣', 4: '调整' };
            const out = rows.map((r) => ({
                typeName: map[Number(r.ct)] || `类型${r.ct}`,
                count: (0, reports_sales_1.n)(r.cnt),
                points: Math.round((0, reports_sales_1.n)(r.points)),
                memberCount: (0, reports_sales_1.n)(r.memberCount),
            }));
            const deduct = await c.one(`SELECT COUNT(DISTINCT p.order_id) cnt, COALESCE(SUM(p.amount),0) amount
         FROM sales_payment p
         WHERE p.store_id=? AND p.channel='points' AND p.status IN (1,3,4)
           AND p.paid_at >= ? AND p.paid_at < DATE_ADD(?, INTERVAL 1 DAY)`, [c.storeId, c.from, c.to]);
            return {
                rows: out,
                totals: [
                    { label: '积分抵扣金额', value: (0, reports_sales_1.r2)(deduct.amount), type: 'money' },
                    { label: '抵扣单数', value: (0, reports_sales_1.n)(deduct.cnt), type: 'int' },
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
            (0, reports_sales_1.C)('bucket', '消费次数'),
            (0, reports_sales_1.C)('memberCount', '会员数', 'int'),
            (0, reports_sales_1.C)('paid', '消费额', 'money'),
            (0, reports_sales_1.C)('avgPaid', '人均消费', 'money'),
            (0, reports_sales_1.C)('pct', '人数占比', 'rate'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT CASE WHEN cnt=1 THEN '1 次' WHEN cnt<=3 THEN '2–3 次' WHEN cnt<=6 THEN '4–6 次' ELSE '7 次以上' END bucket,
                COUNT(*) memberCount, SUM(paid) paid, MIN(cnt) minCnt
         FROM (SELECT member_id, COUNT(*) cnt, SUM(paid_amount) paid
               FROM sales_order WHERE store_id=? AND status IN (2,3) AND member_id>0
                 AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
               GROUP BY member_id) t
         GROUP BY bucket ORDER BY minCnt`, [c.storeId, c.from, c.to]);
            const total = rows.reduce((s, r) => s + (0, reports_sales_1.n)(r.memberCount), 0);
            const repeat = rows.filter((r) => r.bucket !== '1 次').reduce((s, r) => s + (0, reports_sales_1.n)(r.memberCount), 0);
            return {
                rows: rows.map((r) => ({
                    bucket: r.bucket,
                    memberCount: (0, reports_sales_1.n)(r.memberCount),
                    paid: (0, reports_sales_1.r2)(r.paid),
                    avgPaid: (0, reports_sales_1.n)(r.memberCount) ? (0, reports_sales_1.r2)((0, reports_sales_1.n)(r.paid) / (0, reports_sales_1.n)(r.memberCount)) : 0,
                    pct: (0, reports_sales_1.pct)(r.memberCount, total),
                })),
                totals: [
                    { label: '消费会员', value: total, type: 'int' },
                    { label: '复购会员', value: repeat, type: 'int' },
                    { label: '复购率', value: (0, reports_sales_1.pct)(repeat, total), type: 'rate' },
                ],
            };
        },
    },
];
//# sourceMappingURL=reports.ops.js.map