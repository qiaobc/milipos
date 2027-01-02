"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ymd = exports.C = exports.addDays = exports.like = exports.pct = exports.r2 = exports.n = exports.SALES_REPORTS = void 0;
const channel_1 = require("../../common/channel");
const client_source_1 = require("../../common/client-source");
const datetime_1 = require("../../common/datetime");
Object.defineProperty(exports, "ymd", { enumerable: true, get: function () { return datetime_1.ymd; } });
const number_1 = require("../../common/number");
Object.defineProperty(exports, "r2", { enumerable: true, get: function () { return number_1.r2; } });
const C = (k, label, type = 'text') => ({ k, label, type });
exports.C = C;
const n = number_1.toNum;
exports.n = n;
const pct = (a, b) => (n(b) > 0 ? (0, number_1.r2)((n(a) / n(b)) * 100) : 0);
exports.pct = pct;
const like = (kw) => (kw ? '%' + kw + '%' : '');
exports.like = like;
const SALES = [
    {
        key: 'salesDetail',
        name: '销售明细流水',
        group: '销售报表',
        desc: '区间内每一张已成交单，含收银员、会员、支付方式、优惠与退款',
        cols: [
            C('orderNo', '单号'),
            C('time', '交易时间', 'text'),
            C('cashier', '收银员'),
            C('memberName', '会员'),
            C('qty', '件数', 'qty'),
            C('original', '原价', 'money'),
            C('saving', '优惠', 'money'),
            C('paid', '实收', 'money'),
            C('refunded', '已退', 'money'),
            C('pay', '支付方式'),
            C('source', '来源'),
            C('statusText', '状态'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT o.order_no orderNo, DATE_FORMAT(o.created_at,'%Y-%m-%d %H:%i:%s') time,
                COALESCE(u.real_name,'-') cashier, COALESCE(m.name,'散客') memberName,
                o.total_qty qty, o.original_amount original,
                (o.discount_amount + o.promotion_amount) saving,
                o.paid_amount paid, o.refunded_amount refunded,
                COALESCE(o.payment_method,'-') pay, COALESCE(o.source,'-') source, o.status, o.order_type
         FROM sales_order o
         LEFT JOIN sys_user u ON u.id=o.cashier_id
         LEFT JOIN member m ON m.id=o.member_id
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
           AND (?='' OR o.order_no LIKE ? OR m.name LIKE ? OR u.real_name LIKE ?)
         ORDER BY o.created_at DESC LIMIT ${c.limit}`, [c.storeId, c.from, c.to, c.keyword, like(c.keyword), like(c.keyword), like(c.keyword)]);
            const t = await c.one(`SELECT COUNT(*) cnt, COALESCE(SUM(paid_amount),0) paid, COALESCE(SUM(total_qty),0) qty,
                COALESCE(SUM(discount_amount+promotion_amount),0) saving, COALESCE(SUM(refunded_amount),0) refunded
         FROM sales_order WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)`, [c.storeId, c.from, c.to]);
            return {
                rows: rows.map((r) => ({ ...r, source: (0, client_source_1.clientSourceText)(r.source), statusText: r.status === 3 ? '已退款' : '已支付' })),
                totals: [
                    { label: '单数', value: n(t.cnt), type: 'int' },
                    { label: '件数', value: n(t.qty), type: 'qty' },
                    { label: '实收合计', value: (0, number_1.r2)(t.paid), type: 'money' },
                    { label: '优惠合计', value: (0, number_1.r2)(t.saving), type: 'money' },
                    { label: '退款合计', value: (0, number_1.r2)(t.refunded), type: 'money' },
                    { label: '净销售', value: (0, number_1.r2)(n(t.paid) - n(t.refunded)), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'productRank',
        name: '商品销售排行',
        group: '销售报表',
        desc: '按销售额排序，毛利 = 行金额 − 成本快照 × 数量；生鲜分级（等级条码）的成本按主商品进价计，等级不单独摊成本',
        cols: [
            C('rank', '名次', 'int'),
            C('productName', '商品'),
            C('barcode', '条码'),
            C('qty', '销量', 'qty'),
            C('amount', '销售额', 'money'),
            C('cost', '成本', 'money'),
            C('profit', '毛利', 'money'),
            C('rate', '毛利率', 'rate'),
            C('saving', '促销让利', 'money'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT i.product_id productId, i.product_name productName, i.barcode,
                SUM(i.qty - IFNULL(rf.rq,0)) qty,
                SUM(i.subtotal - IFNULL(rf.ra,0)) amount,
                SUM((i.qty - IFNULL(rf.rq,0)) * i.cost_price) cost,
                SUM(i.subtotal - IFNULL(rf.ra,0) - (i.qty - IFNULL(rf.rq,0)) * i.cost_price) profit,
                SUM(i.promo_saving) saving
         FROM sales_order_item i
         JOIN sales_order o ON o.id=i.order_id
         LEFT JOIN (
           SELECT ri.order_item_id oid, SUM(ri.refund_qty) rq, SUM(ri.amount) ra
           FROM sales_refund_item ri JOIN sales_refund r ON r.id=ri.refund_id
           WHERE r.store_id=? AND r.status=5 AND r.refunded_at >= ? AND r.refunded_at < DATE_ADD(?, INTERVAL 1 DAY)
           GROUP BY ri.order_item_id
         ) rf ON rf.oid=i.id
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
           AND (?='' OR i.product_name LIKE ? OR i.barcode LIKE ?)
         GROUP BY i.product_id, i.product_name, i.barcode
         HAVING amount <> 0 OR qty <> 0
         ORDER BY amount DESC LIMIT ${c.limit}`, [
                c.storeId, c.from, c.to,
                c.storeId, c.from, c.to, c.keyword, like(c.keyword), like(c.keyword),
            ]);
            const t = await c.one(`SELECT COALESCE(SUM(i.qty - IFNULL(rf.rq,0)),0) qty,
                COALESCE(SUM(i.subtotal - IFNULL(rf.ra,0)),0) amount,
                COALESCE(SUM((i.qty - IFNULL(rf.rq,0)) * i.cost_price),0) cost,
                COALESCE(SUM(i.subtotal - IFNULL(rf.ra,0) - (i.qty - IFNULL(rf.rq,0)) * i.cost_price),0) profit
         FROM sales_order_item i
         JOIN sales_order o ON o.id=i.order_id
         LEFT JOIN (
           SELECT ri.order_item_id oid, SUM(ri.refund_qty) rq, SUM(ri.amount) ra
           FROM sales_refund_item ri JOIN sales_refund r ON r.id=ri.refund_id
           WHERE r.store_id=? AND r.status=5 AND r.refunded_at >= ? AND r.refunded_at < DATE_ADD(?, INTERVAL 1 DAY)
           GROUP BY ri.order_item_id
         ) rf ON rf.oid=i.id
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)`, [c.storeId, c.from, c.to, c.storeId, c.from, c.to]);
            return {
                rows: rows.map((r, i) => ({
                    ...r,
                    rank: i + 1,
                    qty: (0, number_1.r2)(r.qty),
                    amount: (0, number_1.r2)(r.amount),
                    cost: (0, number_1.r2)(r.cost),
                    profit: (0, number_1.r2)(r.profit),
                    saving: (0, number_1.r2)(r.saving),
                    rate: pct(r.profit, r.amount),
                })),
                totals: [
                    { label: '销量', value: (0, number_1.r2)(t.qty), type: 'qty' },
                    { label: '销售额', value: (0, number_1.r2)(t.amount), type: 'money' },
                    { label: '成本', value: (0, number_1.r2)(t.cost), type: 'money' },
                    { label: '毛利', value: (0, number_1.r2)(t.profit), type: 'money' },
                    { label: '毛利率', value: pct(t.profit, t.amount), type: 'rate' },
                ],
            };
        },
    },
    {
        key: 'categorySales',
        name: '类别销售汇总',
        group: '销售报表',
        desc: '三级类别按树向上拼接完整路径，一眼看出是「蔬菜/叶菜/小白菜」还是「酒水/白酒」',
        cols: [
            C('name', '类别'),
            C('path', '类别路径'),
            C('skuCount', '动销品项', 'int'),
            C('qty', '销量', 'qty'),
            C('amount', '销售额', 'money'),
            C('cost', '成本', 'money'),
            C('profit', '毛利', 'money'),
            C('rate', '毛利率', 'rate'),
            C('pct', '销售占比', 'rate'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT p.category_id catId, COALESCE(c.name,'未分类') name, COUNT(DISTINCT i.product_id) skuCount,
                SUM(i.qty - IFNULL(rf.rq,0)) qty,
                SUM(i.subtotal - IFNULL(rf.ra,0)) amount,
                SUM((i.qty - IFNULL(rf.rq,0)) * i.cost_price) cost,
                SUM(i.subtotal - IFNULL(rf.ra,0) - (i.qty - IFNULL(rf.rq,0)) * i.cost_price) profit
         FROM sales_order_item i
         JOIN sales_order o ON o.id=i.order_id
         LEFT JOIN product p ON p.id=i.product_id
         LEFT JOIN product_category c ON c.id=p.category_id
         LEFT JOIN (
           SELECT ri.order_item_id oid, SUM(ri.refund_qty) rq, SUM(ri.amount) ra
           FROM sales_refund_item ri JOIN sales_refund r ON r.id=ri.refund_id
           WHERE r.store_id=? AND r.status=5 AND r.refunded_at >= ? AND r.refunded_at < DATE_ADD(?, INTERVAL 1 DAY)
           GROUP BY ri.order_item_id
         ) rf ON rf.oid=i.id
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY p.category_id, COALESCE(c.name,'未分类')
         ORDER BY amount DESC`, [c.storeId, c.from, c.to, c.storeId, c.from, c.to]);
            const cats = await c.q(`SELECT id, name, parent_id parentId FROM product_category WHERE is_deleted=0`);
            const catMap = new Map(cats.map((r) => [String(r.id), r]));
            const pathOf = (id) => {
                const names = [];
                let cur = catMap.get(String(id));
                let guard = 0;
                while (cur && guard++ < 10) {
                    names.unshift(cur.name);
                    cur = cur.parentId ? catMap.get(String(cur.parentId)) : null;
                }
                return names.length ? names.join(' / ') : '未分类';
            };
            const all = rows.reduce((s, r) => s + n(r.amount), 0);
            return {
                rows: rows.map((r) => ({
                    name: r.name,
                    path: pathOf(r.catId),
                    skuCount: n(r.skuCount),
                    qty: (0, number_1.r2)(r.qty),
                    amount: (0, number_1.r2)(r.amount),
                    cost: (0, number_1.r2)(r.cost),
                    profit: (0, number_1.r2)(r.profit),
                    rate: pct(r.profit, r.amount),
                    pct: pct(r.amount, all),
                })),
                totals: [
                    { label: '类别数', value: rows.length, type: 'int' },
                    { label: '销售额', value: (0, number_1.r2)(all), type: 'money' },
                    { label: '毛利', value: (0, number_1.r2)(rows.reduce((s, r) => s + n(r.profit), 0)), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'brandSales',
        name: '品牌销售汇总',
        group: '销售报表',
        desc: '商品档案里挂了品牌的才计入，没挂的归「未设品牌」',
        cols: [
            C('name', '品牌'),
            C('skuCount', '动销品项', 'int'),
            C('qty', '销量', 'qty'),
            C('amount', '销售额', 'money'),
            C('profit', '毛利', 'money'),
            C('rate', '毛利率', 'rate'),
            C('pct', '销售占比', 'rate'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT COALESCE(b.name,'未设品牌') name, COUNT(DISTINCT i.product_id) skuCount,
                SUM(i.qty - IFNULL(rf.rq,0)) qty,
                SUM(i.subtotal - IFNULL(rf.ra,0)) amount,
                SUM(i.subtotal - IFNULL(rf.ra,0) - (i.qty - IFNULL(rf.rq,0)) * i.cost_price) profit
         FROM sales_order_item i
         JOIN sales_order o ON o.id=i.order_id
         LEFT JOIN product p ON p.id=i.product_id
         LEFT JOIN brand b ON b.id=p.brand_id
         LEFT JOIN (
           SELECT ri.order_item_id oid, SUM(ri.refund_qty) rq, SUM(ri.amount) ra
           FROM sales_refund_item ri JOIN sales_refund r ON r.id=ri.refund_id
           WHERE r.store_id=? AND r.status=5 AND r.refunded_at >= ? AND r.refunded_at < DATE_ADD(?, INTERVAL 1 DAY)
           GROUP BY ri.order_item_id
         ) rf ON rf.oid=i.id
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY COALESCE(b.name,'未设品牌')
         ORDER BY amount DESC`, [c.storeId, c.from, c.to, c.storeId, c.from, c.to]);
            const all = rows.reduce((s, r) => s + n(r.amount), 0);
            return {
                rows: rows.map((r) => ({
                    ...r,
                    qty: (0, number_1.r2)(r.qty),
                    amount: (0, number_1.r2)(r.amount),
                    profit: (0, number_1.r2)(r.profit),
                    rate: pct(r.profit, r.amount),
                    pct: pct(r.amount, all),
                })),
                totals: [
                    { label: '品牌数', value: rows.length, type: 'int' },
                    { label: '销售额', value: (0, number_1.r2)(all), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'supplierSales',
        name: '供应商销售汇总',
        group: '销售报表',
        desc: '按商品档案上挂的供应商归属销售，看哪个供应商的货卖得动',
        cols: [
            C('name', '供应商'),
            C('skuCount', '动销品项', 'int'),
            C('qty', '销量', 'qty'),
            C('amount', '销售额', 'money'),
            C('profit', '毛利', 'money'),
            C('rate', '毛利率', 'rate'),
            C('pct', '占比', 'rate'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT COALESCE(s.name,'未设供应商') name, COUNT(DISTINCT i.product_id) skuCount,
                SUM(i.qty - IFNULL(rf.rq,0)) qty,
                SUM(i.subtotal - IFNULL(rf.ra,0)) amount,
                SUM(i.subtotal - IFNULL(rf.ra,0) - (i.qty - IFNULL(rf.rq,0)) * i.cost_price) profit
         FROM sales_order_item i
         JOIN sales_order o ON o.id=i.order_id
         LEFT JOIN product p ON p.id=i.product_id
         LEFT JOIN supplier s ON s.id=p.supplier_id
         LEFT JOIN (
           SELECT ri.order_item_id oid, SUM(ri.refund_qty) rq, SUM(ri.amount) ra
           FROM sales_refund_item ri JOIN sales_refund r ON r.id=ri.refund_id
           WHERE r.store_id=? AND r.status=5 AND r.refunded_at >= ? AND r.refunded_at < DATE_ADD(?, INTERVAL 1 DAY)
           GROUP BY ri.order_item_id
         ) rf ON rf.oid=i.id
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY COALESCE(s.name,'未设供应商')
         ORDER BY amount DESC`, [c.storeId, c.from, c.to, c.storeId, c.from, c.to]);
            const all = rows.reduce((s, r) => s + n(r.amount), 0);
            return {
                rows: rows.map((r) => ({
                    ...r,
                    qty: (0, number_1.r2)(r.qty),
                    amount: (0, number_1.r2)(r.amount),
                    profit: (0, number_1.r2)(r.profit),
                    rate: pct(r.profit, r.amount),
                    pct: pct(r.amount, all),
                })),
                totals: [
                    { label: '供应商数', value: rows.length, type: 'int' },
                    { label: '销售额', value: (0, number_1.r2)(all), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'hourSales',
        name: '时段销售分析',
        group: '销售报表',
        desc: '0–23 点逐小时，没营业的小时补 0；用来排班和定高峰期人手',
        cols: [
            C('hour', '时段'),
            C('orderCount', '单数', 'int'),
            C('qty', '件数', 'qty'),
            C('amount', '销售额', 'money'),
            C('avgTicket', '客单价', 'money'),
            C('pct', '时段占比', 'rate'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT HOUR(created_at) h, COUNT(*) cnt, COALESCE(SUM(total_qty),0) qty, COALESCE(SUM(paid_amount),0) amount
         FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY HOUR(created_at)`, [c.storeId, c.from, c.to]);
            const map = new Map(rows.map((r) => [Number(r.h), r]));
            const all = rows.reduce((s, r) => s + n(r.amount), 0);
            const out = [];
            let peak = 0;
            for (let h = 0; h < 24; h++) {
                const r = map.get(h);
                const amount = r ? n(r.amount) : 0;
                if (amount > peak)
                    peak = amount;
                out.push({
                    hour: `${String(h).padStart(2, '0')}:00-${String(h).padStart(2, '0')}:59`,
                    orderCount: r ? n(r.cnt) : 0,
                    qty: r ? (0, number_1.r2)(r.qty) : 0,
                    amount: (0, number_1.r2)(amount),
                    avgTicket: r && n(r.cnt) ? (0, number_1.r2)(n(r.amount) / n(r.cnt)) : 0,
                    pct: pct(amount, all),
                });
            }
            return {
                rows: out,
                totals: [
                    { label: '合计销售额', value: (0, number_1.r2)(all), type: 'money' },
                    { label: '高峰时段', value: out.find((x) => x.amount === (0, number_1.r2)(peak))?.hour || '-', type: 'text' },
                ],
            };
        },
    },
    {
        key: 'weekdaySales',
        name: '星期销售分析',
        group: '销售报表',
        desc: '周一到周日，看哪天最旺；跨多周的区间取平均更有参考价值',
        cols: [
            C('weekday', '星期'),
            C('days', '天数', 'int'),
            C('orderCount', '单数', 'int'),
            C('amount', '销售额', 'money'),
            C('avgDay', '日均销售额', 'money'),
            C('pct', '占比', 'rate'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT WEEKDAY(created_at) w, COUNT(DISTINCT DATE(created_at)) days, COUNT(*) cnt, SUM(paid_amount) amount
         FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY WEEKDAY(created_at)`, [c.storeId, c.from, c.to]);
            const names = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
            const map = new Map(rows.map((r) => [Number(r.w), r]));
            const all = rows.reduce((s, r) => s + n(r.amount), 0);
            const out = [];
            for (let w = 0; w < 7; w++) {
                const r = map.get(w);
                const amount = r ? n(r.amount) : 0;
                const days = r ? n(r.days) : 0;
                out.push({
                    weekday: names[w],
                    days,
                    orderCount: r ? n(r.cnt) : 0,
                    amount: (0, number_1.r2)(amount),
                    avgDay: days ? (0, number_1.r2)(amount / days) : 0,
                    pct: pct(amount, all),
                });
            }
            return {
                rows: out,
                totals: [{ label: '区间销售额', value: (0, number_1.r2)(all), type: 'money' }],
            };
        },
    },
    {
        key: 'cashierSales',
        name: '收银员业绩',
        group: '销售报表',
        desc: '按收银员汇总，含退款与他经手的优惠，用来算提成和对账',
        cols: [
            C('cashier', '收银员'),
            C('orderCount', '单数', 'int'),
            C('qty', '件数', 'qty'),
            C('paid', '实收', 'money'),
            C('refunded', '退款', 'money'),
            C('net', '净收', 'money'),
            C('saving', '优惠', 'money'),
            C('avgTicket', '客单价', 'money'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT COALESCE(u.real_name,'未知收银员') cashier, COUNT(*) orderCount,
                COALESCE(SUM(o.total_qty),0) qty, COALESCE(SUM(o.paid_amount),0) paid,
                COALESCE(SUM(o.refunded_amount),0) refunded,
                COALESCE(SUM(o.discount_amount+o.promotion_amount),0) saving
         FROM sales_order o LEFT JOIN sys_user u ON u.id=o.cashier_id
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY COALESCE(u.real_name,'未知收银员')
         ORDER BY paid DESC`, [c.storeId, c.from, c.to]);
            return {
                rows: rows.map((r) => ({
                    ...r,
                    qty: (0, number_1.r2)(r.qty),
                    paid: (0, number_1.r2)(r.paid),
                    refunded: (0, number_1.r2)(r.refunded),
                    net: (0, number_1.r2)(n(r.paid) - n(r.refunded)),
                    saving: (0, number_1.r2)(r.saving),
                    avgTicket: n(r.orderCount) ? (0, number_1.r2)(n(r.paid) / n(r.orderCount)) : 0,
                })),
                totals: [
                    { label: '收银员', value: rows.length, type: 'int' },
                    { label: '单数', value: rows.reduce((s, r) => s + n(r.orderCount), 0), type: 'int' },
                    { label: '实收', value: (0, number_1.r2)(rows.reduce((s, r) => s + n(r.paid), 0)), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'paymentSummary',
        name: '支付方式汇总',
        group: '销售报表',
        desc: '按订单结算方式汇总（一笔单只认一种方式），实收取订单 paid_amount；无支付流水的单数单列，用来核对流水有没有漏记',
        cols: [
            C('channelText', '支付方式'),
            C('count', '笔数', 'int'),
            C('amount', '收款', 'money'),
            C('refunded', '退款', 'money'),
            C('net', '净收', 'money'),
            C('pct', '占比', 'rate'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT COALESCE(NULLIF(o.payment_method,''),'未指定') channel, COUNT(*) cnt,
                COALESCE(SUM(o.paid_amount),0) amount, COALESCE(SUM(o.refunded_amount),0) refunded
         FROM sales_order o
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
           AND (?='' OR o.order_no LIKE ?)
         GROUP BY COALESCE(NULLIF(o.payment_method,''),'未指定') ORDER BY amount DESC`, [c.storeId, c.from, c.to, c.keyword, like(c.keyword)]);
            const noPay = await c.one(`SELECT COUNT(*) c FROM sales_order o
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
           AND NOT EXISTS (SELECT 1 FROM sales_payment p WHERE p.order_id=o.id AND p.status IN (1,3,4))`, [c.storeId, c.from, c.to]);
            const map = {
                cash: '现金',
                wechat: '微信',
                alipay: '支付宝',
                balance: '储值',
                card: '银行卡',
                bank: '银行卡',
                member: '会员',
                points: '积分抵扣',
                coupon: '券抵扣',
                jucai: '巨彩付',
                taimi: '太米',
                congmingpay: '聪明付',
                usd: '外币付款',
            };
            const all = rows.reduce((s, r) => s + n(r.amount), 0);
            return {
                rows: rows.map((r) => ({
                    channelText: map[r.channel] || (0, channel_1.channelLabel)(r.channel),
                    count: n(r.cnt),
                    amount: (0, number_1.r2)(r.amount),
                    refunded: (0, number_1.r2)(r.refunded),
                    net: (0, number_1.r2)(n(r.amount) - n(r.refunded)),
                    pct: pct(r.amount, all),
                })),
                totals: [
                    { label: '收款合计', value: (0, number_1.r2)(all), type: 'money' },
                    { label: '单数', value: rows.reduce((s, r) => s + n(r.cnt), 0), type: 'int' },
                    { label: '无支付流水单数', value: n(noPay.c), type: 'int' },
                ],
            };
        },
    },
    {
        key: 'memberVsWalkin',
        name: '会员与散客对比',
        group: '销售报表',
        desc: '会员的单数和客单价通常比散客高，这张表就是拿来说服老板做会员',
        cols: [
            C('typeName', '顾客类型'),
            C('orderCount', '单数', 'int'),
            C('qty', '件数', 'qty'),
            C('paid', '实收', 'money'),
            C('avgTicket', '客单价', 'money'),
            C('orderPct', '单数占比', 'rate'),
            C('paidPct', '金额占比', 'rate'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT CASE WHEN member_id IS NOT NULL AND member_id>0 THEN '会员' ELSE '散客' END typeName,
                COUNT(*) cnt, COALESCE(SUM(total_qty),0) qty, COALESCE(SUM(paid_amount),0) paid
         FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY CASE WHEN member_id IS NOT NULL AND member_id>0 THEN '会员' ELSE '散客' END`, [c.storeId, c.from, c.to]);
            const cntAll = rows.reduce((s, r) => s + n(r.cnt), 0);
            const paidAll = rows.reduce((s, r) => s + n(r.paid), 0);
            return {
                rows: rows.map((r) => ({
                    typeName: r.typeName,
                    orderCount: n(r.cnt),
                    qty: (0, number_1.r2)(r.qty),
                    paid: (0, number_1.r2)(r.paid),
                    avgTicket: n(r.cnt) ? (0, number_1.r2)(n(r.paid) / n(r.cnt)) : 0,
                    orderPct: pct(r.cnt, cntAll),
                    paidPct: pct(r.paid, paidAll),
                })),
                totals: [
                    { label: '单数', value: cntAll, type: 'int' },
                    { label: '实收', value: (0, number_1.r2)(paidAll), type: 'money' },
                    { label: '整体客单价', value: cntAll ? (0, number_1.r2)(paidAll / cntAll) : 0, type: 'money' },
                ],
            };
        },
    },
    {
        key: 'ticketDist',
        name: '客单价区间分布',
        group: '销售报表',
        desc: '看门店的单子集中在哪个价位段，50 元以下居多说明是靠客流不是靠客单',
        cols: [
            C('range', '区间'),
            C('orderCount', '单数', 'int'),
            C('paid', '实收', 'money'),
            C('pct', '单数占比', 'rate'),
            C('amountPct', '金额占比', 'rate'),
        ],
        async run(c) {
            const bucket = `CASE
        WHEN paid_amount < 20 THEN '0-20'
        WHEN paid_amount < 50 THEN '20-50'
        WHEN paid_amount < 100 THEN '50-100'
        WHEN paid_amount < 200 THEN '100-200'
        WHEN paid_amount < 500 THEN '200-500'
        ELSE '500以上' END`;
            const rows = await c.q(`SELECT ${bucket} rangeName, COUNT(*) cnt, COALESCE(SUM(paid_amount),0) paid
         FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY ${bucket}
         ORDER BY MIN(paid_amount)`, [c.storeId, c.from, c.to]);
            const cntAll = rows.reduce((s, r) => s + n(r.cnt), 0);
            const paidAll = rows.reduce((s, r) => s + n(r.paid), 0);
            return {
                rows: rows.map((r) => ({
                    range: r.rangeName,
                    orderCount: n(r.cnt),
                    paid: (0, number_1.r2)(r.paid),
                    pct: pct(r.cnt, cntAll),
                    amountPct: pct(r.paid, paidAll),
                })),
                totals: [
                    { label: '单数', value: cntAll, type: 'int' },
                    { label: '实收', value: (0, number_1.r2)(paidAll), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'refundDetail',
        name: '退款明细',
        group: '销售报表',
        desc: '每一笔退款的原因、渠道、审批与操作人，配合「退款原因」看是不是某个商品老出问题',
        cols: [
            C('refundNo', '退款单号'),
            C('orderNo', '原单号'),
            C('time', '退款时间'),
            C('amount', '退款金额', 'money'),
            C('typeText', '退款方式'),
            C('channel', '渠道'),
            C('reason', '退款原因'),
            C('statusText', '状态'),
            C('operator', '操作人'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT r.refund_no refundNo, COALESCE(o.order_no,'-') orderNo,
                DATE_FORMAT(r.created_at,'%Y-%m-%d %H:%i:%s') time, r.amount,
                r.refund_type refundType, COALESCE(r.channel,'-') channel, COALESCE(r.reason,'-') reason,
                r.status, COALESCE(u.real_name,'-') operator
         FROM sales_refund r
         LEFT JOIN sales_order o ON o.id=r.order_id
         LEFT JOIN sys_user u ON u.id=r.operator_id
         WHERE r.store_id=? AND r.created_at >= ? AND r.created_at < DATE_ADD(?, INTERVAL 1 DAY)
           AND (?='' OR r.refund_no LIKE ? OR o.order_no LIKE ?)
         ORDER BY r.created_at DESC LIMIT ${c.limit}`, [c.storeId, c.from, c.to, c.keyword, like(c.keyword), like(c.keyword)]);
            const t = await c.one(`SELECT COUNT(*) allCnt,
                COALESCE(SUM(CASE WHEN status=5 THEN 1 ELSE 0 END),0) doneCnt,
                COALESCE(SUM(CASE WHEN status=5 THEN amount ELSE 0 END),0) doneAmt,
                COALESCE(SUM(CASE WHEN status IN (2,4) THEN 1 ELSE 0 END),0) doingCnt,
                COALESCE(SUM(CASE WHEN status=6 THEN 1 ELSE 0 END),0) failCnt
         FROM sales_refund
         WHERE store_id=? AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)`, [c.storeId, c.from, c.to]);
            const typeMap = { 1: '整单退', 2: '部分退' };
            const stMap = {
                1: '待审核', 2: '已通过待执行', 3: '已拒绝', 4: '通道处理中', 5: '已退款', 6: '退款失败', 9: '已作废',
            };
            return {
                rows: rows.map((r) => ({
                    ...r,
                    amount: (0, number_1.r2)(r.amount),
                    typeText: typeMap[Number(r.refundType)] || '部分退',
                    statusText: stMap[Number(r.status)] || '-',
                })),
                totals: [
                    { label: '已退款笔数', value: n(t.doneCnt), type: 'int' },
                    { label: '已退款金额', value: (0, number_1.r2)(t.doneAmt), type: 'money' },
                    { label: '处理中', value: n(t.doingCnt), type: 'int' },
                    { label: '退款失败', value: n(t.failCnt), type: 'int' },
                ],
            };
        },
    },
    {
        key: 'orderSource',
        name: '单据来源分析',
        group: '销售报表',
        desc: 'Windows 收银台 / 安卓收款机 / 自助收款机 / Web 各占多少；自助机无人值守，实收与单数单独一行，方便核对',
        cols: [
            C('sourceName', '来源'),
            C('typeName', '单据类型'),
            C('orderCount', '单数', 'int'),
            C('paid', '实收', 'money'),
            C('avgTicket', '客单价', 'money'),
            C('pct', '金额占比', 'rate'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT COALESCE(source,'-') src, order_type type, COUNT(*) cnt, COALESCE(SUM(paid_amount),0) paid
         FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY COALESCE(source,'-'), order_type ORDER BY paid DESC`, [c.storeId, c.from, c.to]);
            const all = rows.reduce((s, r) => s + n(r.paid), 0);
            const typeMap = { 1: '零售', 2: '批发', 3: '餐饮', 4: '配送' };
            return {
                rows: rows.map((r) => ({
                    sourceName: (0, client_source_1.clientSourceText)(r.src),
                    typeName: typeMap[Number(r.type)] || '零售',
                    orderCount: n(r.cnt),
                    paid: (0, number_1.r2)(r.paid),
                    avgTicket: n(r.cnt) ? (0, number_1.r2)(n(r.paid) / n(r.cnt)) : 0,
                    pct: pct(r.paid, all),
                })),
                totals: [{ label: '实收合计', value: (0, number_1.r2)(all), type: 'money' }],
            };
        },
    },
    {
        key: 'dailyTrend',
        name: '每日销售趋势',
        group: '销售报表',
        desc: '逐日的单数、实收、优惠、退款，没营业的日期补 0，图上不会断',
        cols: [
            C('date', '日期'),
            C('orderCount', '单数', 'int'),
            C('qty', '件数', 'qty'),
            C('original', '原价', 'money'),
            C('saving', '优惠', 'money'),
            C('paid', '实收', 'money'),
            C('refunded', '退款', 'money'),
            C('avgTicket', '客单价', 'money'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT DATE(created_at) d, COUNT(*) cnt, COALESCE(SUM(total_qty),0) qty,
                COALESCE(SUM(original_amount),0) original, COALESCE(SUM(discount_amount+promotion_amount),0) saving,
                COALESCE(SUM(paid_amount),0) paid, COALESCE(SUM(refunded_amount),0) refunded
         FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE(created_at) ORDER BY d`, [c.storeId, c.from, c.to]);
            const map = new Map(rows.map((r) => [(0, datetime_1.ymd)(r.d), r]));
            const out = [];
            let cur = c.from;
            let guard = 0;
            while (cur <= c.to && guard++ < 400) {
                const r = map.get(cur);
                out.push({
                    date: cur,
                    orderCount: r ? n(r.cnt) : 0,
                    qty: r ? (0, number_1.r2)(r.qty) : 0,
                    original: r ? (0, number_1.r2)(r.original) : 0,
                    saving: r ? (0, number_1.r2)(r.saving) : 0,
                    paid: r ? (0, number_1.r2)(r.paid) : 0,
                    refunded: r ? (0, number_1.r2)(r.refunded) : 0,
                    avgTicket: r && n(r.cnt) ? (0, number_1.r2)(n(r.paid) / n(r.cnt)) : 0,
                });
                cur = addDays(cur, 1);
            }
            return {
                rows: out,
                totals: [
                    { label: '天数', value: out.length, type: 'int' },
                    { label: '实收合计', value: (0, number_1.r2)(out.reduce((s, r) => s + r.paid, 0)), type: 'money' },
                    { label: '日均实收', value: out.length ? (0, number_1.r2)(out.reduce((s, r) => s + r.paid, 0) / out.length) : 0, type: 'money' },
                ],
            };
        },
    },
    {
        key: 'gradeProfit',
        name: '生鲜分级毛利',
        group: '销售报表',
        desc: '按主商品拆到等级看赚了多少：成本一律按主商品进价（等级不单独摊成本），'
            + '毛利额 = 该行销售额 − 主商品成本 × 数量，毛利率 = 毛利额 ÷ 销售额。'
            + '例：鸡蛋进价 2 元/kg，完整蛋 5kg 卖 4 元、破壳蛋 5kg 卖 2 元，收入 30 − 成本 20 = 毛利 10，毛利率 33.33%',
        cols: [
            C('mainName', '主商品'),
            C('gradeName', '等级'),
            C('barcode', '销售条码'),
            C('qty', '销量', 'qty'),
            C('amount', '销售额', 'money'),
            C('cost', '成本（按主商品进价）', 'money'),
            C('profit', '毛利', 'money'),
            C('rate', '毛利率', 'rate'),
            C('pct', '销售占比', 'rate'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT i.product_id productId, COALESCE(p.name, i.product_name) mainName,
                COALESCE(i.grade_name, '主商品（未分级）') gradeName,
                i.barcode barcode, i.grade_id gradeId,
                SUM(i.qty - IFNULL(rf.rq,0)) qty,
                SUM(i.subtotal - IFNULL(rf.ra,0)) amount,
                SUM((i.qty - IFNULL(rf.rq,0)) * i.cost_price) cost,
                SUM(i.subtotal - IFNULL(rf.ra,0) - (i.qty - IFNULL(rf.rq,0)) * i.cost_price) profit
         FROM sales_order_item i
         JOIN sales_order o ON o.id=i.order_id
         LEFT JOIN product p ON p.id=i.product_id
         LEFT JOIN (
           SELECT ri.order_item_id oid, SUM(ri.refund_qty) rq, SUM(ri.amount) ra
           FROM sales_refund_item ri JOIN sales_refund r ON r.id=ri.refund_id
           WHERE r.store_id=? AND r.status=5 AND r.refunded_at >= ? AND r.refunded_at < DATE_ADD(?, INTERVAL 1 DAY)
           GROUP BY ri.order_item_id
         ) rf ON rf.oid=i.id
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
           AND (?='' OR COALESCE(p.name,i.product_name) LIKE ? OR i.barcode LIKE ?)
           AND (i.grade_id IS NOT NULL OR p.grade_flag=1)
         GROUP BY i.product_id, COALESCE(p.name, i.product_name), i.grade_id, i.grade_name, i.barcode
         HAVING qty > 0
         ORDER BY mainName, i.grade_id IS NULL DESC, i.grade_id`, [c.storeId, c.from, c.to, c.storeId, c.from, c.to, c.keyword, like(c.keyword), like(c.keyword)]);
            const all = rows.reduce((s, r) => s + n(r.amount), 0);
            const cost = rows.reduce((s, r) => s + n(r.cost), 0);
            const profit = rows.reduce((s, r) => s + n(r.profit), 0);
            return {
                rows: rows.map((r) => ({
                    mainName: r.mainName,
                    gradeName: r.gradeName,
                    barcode: r.barcode,
                    qty: (0, number_1.r2)(r.qty),
                    amount: (0, number_1.r2)(r.amount),
                    cost: (0, number_1.r2)(r.cost),
                    profit: (0, number_1.r2)(r.profit),
                    rate: pct(r.profit, r.amount),
                    pct: pct(r.amount, all),
                })),
                totals: [
                    { label: '分级品项', value: rows.length, type: 'int' },
                    { label: '销售额', value: (0, number_1.r2)(all), type: 'money' },
                    { label: '成本', value: (0, number_1.r2)(cost), type: 'money' },
                    { label: '毛利', value: (0, number_1.r2)(profit), type: 'money' },
                    { label: '毛利率', value: pct(profit, all), type: 'rate' },
                ],
            };
        },
    },
];
exports.SALES_REPORTS = SALES;
const addDays = datetime_1.addDaysYmd;
exports.addDays = addDays;
//# sourceMappingURL=reports.sales.js.map