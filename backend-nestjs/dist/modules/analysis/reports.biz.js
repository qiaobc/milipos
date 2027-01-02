"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FINANCE_REPORTS = exports.WHOLESALE_REPORTS = exports.PURCHASE_REPORTS = void 0;
const reports_sales_1 = require("./reports.sales");
const WS_STATUS = { 1: '待出库', 2: '已出库', 9: '已作废' };
const WS_RETURN_STATUS = { 1: '待确认', 2: '已入库', 9: '已作废' };
exports.PURCHASE_REPORTS = [
    {
        key: 'purchaseSummary',
        name: '采购汇总',
        group: '采购报表',
        desc: '按供应商汇已入库的采购额、退货额、净入库；只算入库单（status=2），作废单不计',
        cols: [
            (0, reports_sales_1.C)('supplier', '供应商'),
            (0, reports_sales_1.C)('orderCount', '入库单数', 'int'),
            (0, reports_sales_1.C)('qty', '入库量', 'qty'),
            (0, reports_sales_1.C)('amount', '入库金额', 'money'),
            (0, reports_sales_1.C)('returnAmount', '退货额', 'money'),
            (0, reports_sales_1.C)('net', '净入库', 'money'),
            (0, reports_sales_1.C)('pct', '占比', 'rate'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT COALESCE(s.name,'未设供应商') supplier, COUNT(DISTINCT r.id) cnt,
                COALESCE(SUM(ri.qty),0) qty, COALESCE(SUM(ri.amount),0) amount
         FROM purchase_receipt r
         JOIN purchase_receipt_item ri ON ri.receipt_id=r.id
         LEFT JOIN supplier s ON s.id=r.supplier_id
         WHERE r.store_id=? AND r.status=2 AND COALESCE(r.void_status,0)<>1
           AND r.receive_date >= ? AND r.receive_date < DATE_ADD(?, INTERVAL 1 DAY)
           AND (?='' OR s.name LIKE ? OR r.receipt_no LIKE ?)
         GROUP BY COALESCE(s.name,'未设供应商') ORDER BY amount DESC`, [c.storeId, c.from, c.to, c.keyword, (0, reports_sales_1.like)(c.keyword), (0, reports_sales_1.like)(c.keyword)]);
            const rets = await c.q(`SELECT COALESCE(s.name,'未设供应商') supplier, COALESCE(SUM(r.total_amount),0) amount
         FROM purchase_return r LEFT JOIN supplier s ON s.id=r.supplier_id
         WHERE r.store_id=? AND r.status=2 AND COALESCE(r.void_status,0)<>1
           AND COALESCE(r.return_date, r.created_at) >= ? AND COALESCE(r.return_date, r.created_at) < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY COALESCE(s.name,'未设供应商')`, [c.storeId, c.from, c.to]);
            const retMap = new Map(rets.map((r) => [r.supplier, (0, reports_sales_1.n)(r.amount)]));
            const all = rows.reduce((s, r) => s + (0, reports_sales_1.n)(r.amount), 0);
            const out = rows.map((r) => {
                const ret = retMap.get(r.supplier) || 0;
                return {
                    supplier: r.supplier,
                    orderCount: (0, reports_sales_1.n)(r.cnt),
                    qty: (0, reports_sales_1.r2)(r.qty),
                    amount: (0, reports_sales_1.r2)(r.amount),
                    returnAmount: (0, reports_sales_1.r2)(ret),
                    net: (0, reports_sales_1.r2)((0, reports_sales_1.n)(r.amount) - ret),
                    pct: (0, reports_sales_1.pct)(r.amount, all),
                };
            });
            return {
                rows: out,
                totals: [
                    { label: '入库金额', value: (0, reports_sales_1.r2)(all), type: 'money' },
                    { label: '退货金额', value: (0, reports_sales_1.r2)(rets.reduce((s, r) => s + (0, reports_sales_1.n)(r.amount), 0)), type: 'money' },
                    { label: '供应商数', value: out.length, type: 'int' },
                ],
            };
        },
    },
    {
        key: 'purchaseDetail',
        name: '采购明细',
        group: '采购报表',
        desc: '每张入库单的每一行，带进价、金额、批次与效期；核对进价和追溯批次都用这张',
        cols: [
            (0, reports_sales_1.C)('orderNo', '入库单号'),
            (0, reports_sales_1.C)('orderDate', '入库日期'),
            (0, reports_sales_1.C)('supplier', '供应商'),
            (0, reports_sales_1.C)('productName', '商品'),
            (0, reports_sales_1.C)('batchNo', '批次'),
            (0, reports_sales_1.C)('qty', '数量', 'qty'),
            (0, reports_sales_1.C)('price', '进价', 'money'),
            (0, reports_sales_1.C)('amount', '金额', 'money'),
            (0, reports_sales_1.C)('productionDate', '生产日期'),
            (0, reports_sales_1.C)('expireDate', '到期日'),
            (0, reports_sales_1.C)('statusText', '状态'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT r.receipt_no orderNo, DATE_FORMAT(r.receive_date,'%Y-%m-%d') orderDate,
                COALESCE(s.name,'-') supplier, p.name productName,
                COALESCE(ri.batch_no,'-') batchNo,
                ri.qty, ri.price, ri.amount,
                DATE_FORMAT(ri.production_date,'%Y-%m-%d') productionDate,
                DATE_FORMAT(ri.expire_date,'%Y-%m-%d') expireDate,
                r.status
         FROM purchase_receipt_item ri
         JOIN purchase_receipt r ON r.id=ri.receipt_id
         JOIN product p ON p.id=ri.product_id
         LEFT JOIN supplier s ON s.id=r.supplier_id
         WHERE r.store_id=? AND r.status=2 AND COALESCE(r.void_status,0)<>1
           AND r.receive_date >= ? AND r.receive_date < DATE_ADD(?, INTERVAL 1 DAY)
           AND (?='' OR r.receipt_no LIKE ? OR p.name LIKE ?)
         ORDER BY r.receive_date DESC, r.id DESC, ri.id ASC LIMIT ${c.limit}`, [c.storeId, c.from, c.to, c.keyword, (0, reports_sales_1.like)(c.keyword), (0, reports_sales_1.like)(c.keyword)]);
            const stMap = { 1: '待审核', 2: '已入库', 5: '已作废', 9: '已作废' };
            const out = rows.map((r) => ({
                ...r,
                qty: (0, reports_sales_1.r2)(r.qty),
                price: (0, reports_sales_1.r2)(r.price),
                amount: (0, reports_sales_1.r2)(r.amount),
                productionDate: r.productionDate || '-',
                expireDate: r.expireDate || '-',
                statusText: stMap[Number(r.status)] || '-',
            }));
            return {
                rows: out,
                totals: [
                    { label: '明细行', value: out.length, type: 'int' },
                    { label: '金额', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.amount, 0)), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'purchaseReturn',
        name: '采购退货汇总',
        group: '采购报表',
        desc: '按供应商汇总退货额，退货率高的供应商要谈',
        cols: [
            (0, reports_sales_1.C)('returnNo', '退货单号'),
            (0, reports_sales_1.C)('time', '日期'),
            (0, reports_sales_1.C)('supplier', '供应商'),
            (0, reports_sales_1.C)('relatedNo', '原采购单'),
            (0, reports_sales_1.C)('amount', '退货金额', 'money'),
            (0, reports_sales_1.C)('statusText', '状态'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT r.return_no returnNo, DATE_FORMAT(COALESCE(r.return_date, r.created_at),'%Y-%m-%d') time,
                COALESCE(s.name,'-') supplier, COALESCE(r.related_no,'-') relatedNo,
                r.total_amount amount, r.status
         FROM purchase_return r LEFT JOIN supplier s ON s.id=r.supplier_id
         WHERE r.store_id=? AND r.created_at >= ? AND r.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         ORDER BY r.created_at DESC LIMIT ${c.limit}`, [c.storeId, c.from, c.to]);
            const out = rows.map((r) => ({
                ...r,
                amount: (0, reports_sales_1.r2)(r.amount),
                statusText: Number(r.status) === 2 ? '已完成' : Number(r.status) === 9 ? '已作废' : '进行中',
            }));
            return {
                rows: out,
                totals: [
                    { label: '退货单数', value: out.length, type: 'int' },
                    { label: '退货金额', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.amount, 0)), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'supplierRank',
        name: '供应商供货排行',
        group: '采购报表',
        desc: '供货额、退货额、净供货、品项数一起看，选主供应商用这张',
        cols: [
            (0, reports_sales_1.C)('supplier', '供应商'),
            (0, reports_sales_1.C)('skuCount', '供货品项', 'int'),
            (0, reports_sales_1.C)('orderCount', '采购单数', 'int'),
            (0, reports_sales_1.C)('amount', '供货金额', 'money'),
            (0, reports_sales_1.C)('returnAmount', '退货金额', 'money'),
            (0, reports_sales_1.C)('net', '净供货', 'money'),
            (0, reports_sales_1.C)('pct', '占比', 'rate'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT COALESCE(s.name,'未设供应商') supplier, COUNT(DISTINCT ri.product_id) skuCount,
                COUNT(DISTINCT r.id) cnt, COALESCE(SUM(ri.amount),0) amount
         FROM purchase_receipt_item ri
         JOIN purchase_receipt r ON r.id=ri.receipt_id
         LEFT JOIN supplier s ON s.id=r.supplier_id
         WHERE r.store_id=? AND r.status=2 AND COALESCE(r.void_status,0)<>1
           AND r.receive_date >= ? AND r.receive_date < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY COALESCE(s.name,'未设供应商') ORDER BY amount DESC`, [c.storeId, c.from, c.to]);
            const rets = await c.q(`SELECT COALESCE(s.name,'未设供应商') supplier, COALESCE(SUM(r.total_amount),0) amount
         FROM purchase_return r LEFT JOIN supplier s ON s.id=r.supplier_id
         WHERE r.store_id=? AND r.status=2 AND COALESCE(r.void_status,0)<>1
           AND COALESCE(r.return_date, r.created_at) >= ? AND COALESCE(r.return_date, r.created_at) < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY COALESCE(s.name,'未设供应商')`, [c.storeId, c.from, c.to]);
            const rMap = new Map(rets.map((r) => [r.supplier, (0, reports_sales_1.n)(r.amount)]));
            const all = rows.reduce((s, r) => s + (0, reports_sales_1.n)(r.amount), 0);
            const out = rows.map((r) => {
                const ret = rMap.get(r.supplier) || 0;
                return {
                    supplier: r.supplier,
                    skuCount: (0, reports_sales_1.n)(r.skuCount),
                    orderCount: (0, reports_sales_1.n)(r.cnt),
                    amount: (0, reports_sales_1.r2)(r.amount),
                    returnAmount: (0, reports_sales_1.r2)(ret),
                    net: (0, reports_sales_1.r2)((0, reports_sales_1.n)(r.amount) - ret),
                    pct: (0, reports_sales_1.pct)(r.amount, all),
                };
            });
            return {
                rows: out,
                totals: [
                    { label: '供货金额', value: (0, reports_sales_1.r2)(all), type: 'money' },
                    { label: '退货金额', value: (0, reports_sales_1.r2)(rets.reduce((s, r) => s + (0, reports_sales_1.n)(r.amount), 0)), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'priceTrend',
        name: '进价波动',
        group: '采购报表',
        desc: '同一商品最近几次进价，价差大的要盯；按商品看最新价、最高价、最低价',
        cols: [
            (0, reports_sales_1.C)('productName', '商品'),
            (0, reports_sales_1.C)('barcode', '条码'),
            (0, reports_sales_1.C)('times', '进货次数', 'int'),
            (0, reports_sales_1.C)('lastPrice', '最近进价', 'money'),
            (0, reports_sales_1.C)('minPrice', '最低', 'money'),
            (0, reports_sales_1.C)('maxPrice', '最高', 'money'),
            (0, reports_sales_1.C)('avgPrice', '均价', 'money'),
            (0, reports_sales_1.C)('diff', '价差', 'money'),
            (0, reports_sales_1.C)('lastDate', '最近进货'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT p.name productName, p.barcode, COUNT(*) times,
                SUBSTRING_INDEX(GROUP_CONCAT(ri.price ORDER BY r.receive_date DESC, ri.id DESC), ',', 1) lastPrice,
                MIN(ri.price) minPrice, MAX(ri.price) maxPrice, AVG(ri.price) avgPrice,
                DATE_FORMAT(MAX(r.receive_date),'%Y-%m-%d') lastDate
         FROM purchase_receipt_item ri
         JOIN purchase_receipt r ON r.id=ri.receipt_id
         JOIN product p ON p.id=ri.product_id
         WHERE r.store_id=? AND r.status=2 AND COALESCE(r.void_status,0)<>1
           AND r.receive_date >= ? AND r.receive_date < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY p.name, p.barcode HAVING times>1
         ORDER BY (MAX(ri.price) - MIN(ri.price)) DESC, p.name LIMIT ${c.limit}`, [c.storeId, c.from, c.to]);
            const out = rows.map((r) => ({
                ...r,
                times: (0, reports_sales_1.n)(r.times),
                lastPrice: (0, reports_sales_1.r2)(r.lastPrice),
                minPrice: (0, reports_sales_1.r2)(r.minPrice),
                maxPrice: (0, reports_sales_1.r2)(r.maxPrice),
                avgPrice: (0, reports_sales_1.r2)(r.avgPrice),
                diff: (0, reports_sales_1.r2)((0, reports_sales_1.n)(r.maxPrice) - (0, reports_sales_1.n)(r.minPrice)),
            }));
            return {
                rows: out,
                totals: [{ label: '存在价差的商品', value: out.length, type: 'int' }],
            };
        },
    },
];
exports.WHOLESALE_REPORTS = [
    {
        key: 'wsSummary',
        name: '批发销售汇总',
        group: '批发报表',
        desc: '批发单按日汇总，含成本、毛利、退货；作废单不计',
        cols: [
            (0, reports_sales_1.C)('date', '日期', 'date'),
            (0, reports_sales_1.C)('orderCount', '单数', 'int'),
            (0, reports_sales_1.C)('qty', '数量', 'qty'),
            (0, reports_sales_1.C)('amount', '批发金额', 'money'),
            (0, reports_sales_1.C)('cost', '成本', 'money'),
            (0, reports_sales_1.C)('profit', '毛利', 'money'),
            (0, reports_sales_1.C)('rate', '毛利率', 'rate'),
            (0, reports_sales_1.C)('returnAmount', '已退金额', 'money'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT DATE(created_at) d, COUNT(*) cnt, COALESCE(SUM(total_qty),0) qty,
                COALESCE(SUM(total_amount),0) amount, COALESCE(SUM(cost_amount),0) cost,
                COALESCE(SUM(profit_amount),0) profit, COALESCE(SUM(return_amount),0) returnAmount
         FROM wholesale_order
         WHERE store_id=? AND status IN (1,2) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE(created_at) ORDER BY d`, [c.storeId, c.from, c.to]);
            const map = new Map(rows.map((r) => [(0, reports_sales_1.ymd)(r.d), r]));
            const out = [];
            let cur = c.from;
            let guard = 0;
            while (cur <= c.to && guard++ < 400) {
                const r = map.get(cur);
                out.push({
                    date: cur,
                    orderCount: r ? (0, reports_sales_1.n)(r.cnt) : 0,
                    qty: r ? (0, reports_sales_1.r2)(r.qty) : 0,
                    amount: r ? (0, reports_sales_1.r2)(r.amount) : 0,
                    cost: r ? (0, reports_sales_1.r2)(r.cost) : 0,
                    profit: r ? (0, reports_sales_1.r2)(r.profit) : 0,
                    rate: r ? (0, reports_sales_1.pct)(r.profit, r.amount) : 0,
                    returnAmount: r ? (0, reports_sales_1.r2)(r.returnAmount) : 0,
                });
                cur = (0, reports_sales_1.addDays)(cur, 1);
            }
            return {
                rows: out,
                totals: [
                    { label: '批发单数', value: out.reduce((s, r) => s + r.orderCount, 0), type: 'int' },
                    { label: '批发金额', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.amount, 0)), type: 'money' },
                    { label: '毛利', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.profit, 0)), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'wsCustomerRank',
        name: '批发客户排行',
        group: '批发报表',
        desc: '按客户看开单数、金额、毛利、已退；等级折扣低的客户未必赚得多',
        cols: [
            (0, reports_sales_1.C)('rank', '名次', 'int'),
            (0, reports_sales_1.C)('name', '客户'),
            (0, reports_sales_1.C)('code', '编号'),
            (0, reports_sales_1.C)('levelName', '等级'),
            (0, reports_sales_1.C)('orderCount', '单数', 'int'),
            (0, reports_sales_1.C)('qty', '数量', 'qty'),
            (0, reports_sales_1.C)('amount', '批发金额', 'money'),
            (0, reports_sales_1.C)('profit', '毛利', 'money'),
            (0, reports_sales_1.C)('rate', '毛利率', 'rate'),
            (0, reports_sales_1.C)('returnAmount', '已退', 'money'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT cu.name, COALESCE(cu.code,'-') code, COALESCE(o.level_name,'-') levelName,
                COUNT(o.id) cnt, COALESCE(SUM(o.total_qty),0) qty,
                COALESCE(SUM(o.total_amount),0) amount, COALESCE(SUM(o.profit_amount),0) profit,
                COALESCE(SUM(o.return_amount),0) returnAmount
         FROM wholesale_customer cu
         LEFT JOIN wholesale_order o ON o.customer_id=cu.id AND o.status IN (1,2)
              AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         WHERE cu.store_id=? AND cu.is_deleted=0 AND (?='' OR cu.name LIKE ? OR cu.code LIKE ?)
         GROUP BY cu.id, cu.name, cu.code, o.level_name
         ORDER BY amount DESC LIMIT ${c.limit}`, [c.from, c.to, c.storeId, c.keyword, (0, reports_sales_1.like)(c.keyword), (0, reports_sales_1.like)(c.keyword)]);
            const out = rows.map((r, i) => ({
                rank: i + 1,
                name: r.name,
                code: r.code,
                levelName: r.levelName,
                orderCount: (0, reports_sales_1.n)(r.cnt),
                qty: (0, reports_sales_1.r2)(r.qty),
                amount: (0, reports_sales_1.r2)(r.amount),
                profit: (0, reports_sales_1.r2)(r.profit),
                rate: (0, reports_sales_1.pct)(r.profit, r.amount),
                returnAmount: (0, reports_sales_1.r2)(r.returnAmount),
            }));
            return {
                rows: out,
                totals: [
                    { label: '客户数', value: out.filter((r) => r.orderCount > 0).length, type: 'int' },
                    { label: '批发金额', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.amount, 0)), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'wsProfit',
        name: '批发毛利分析',
        group: '批发报表',
        desc: '单级毛利明细：批发金额 − 成本，扣掉已退后才是净毛利',
        cols: [
            (0, reports_sales_1.C)('orderNo', '批发单号'),
            (0, reports_sales_1.C)('time', '开单时间'),
            (0, reports_sales_1.C)('customer', '客户'),
            (0, reports_sales_1.C)('levelName', '等级'),
            (0, reports_sales_1.C)('qty', '数量', 'qty'),
            (0, reports_sales_1.C)('amount', '批发金额', 'money'),
            (0, reports_sales_1.C)('cost', '成本', 'money'),
            (0, reports_sales_1.C)('profit', '毛利', 'money'),
            (0, reports_sales_1.C)('rate', '毛利率', 'rate'),
            (0, reports_sales_1.C)('statusText', '状态'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT o.order_no orderNo, DATE_FORMAT(o.created_at,'%Y-%m-%d %H:%i') time,
                COALESCE(cu.name,'-') customer, COALESCE(o.level_name,'-') levelName,
                o.total_qty qty, o.total_amount amount, o.cost_amount cost, o.profit_amount profit, o.status
         FROM wholesale_order o LEFT JOIN wholesale_customer cu ON cu.id=o.customer_id
         WHERE o.store_id=? AND o.status IN (1,2) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         ORDER BY o.created_at DESC LIMIT ${c.limit}`, [c.storeId, c.from, c.to]);
            const out = rows.map((r) => ({
                ...r,
                qty: (0, reports_sales_1.r2)(r.qty),
                amount: (0, reports_sales_1.r2)(r.amount),
                cost: (0, reports_sales_1.r2)(r.cost),
                profit: (0, reports_sales_1.r2)(r.profit),
                rate: (0, reports_sales_1.pct)(r.profit, r.amount),
                statusText: WS_STATUS[Number(r.status)] || '-',
            }));
            return {
                rows: out,
                totals: [
                    { label: '批发金额', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.amount, 0)), type: 'money' },
                    { label: '毛利', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.profit, 0)), type: 'money' },
                    { label: '毛利率', value: (0, reports_sales_1.pct)(out.reduce((s, r) => s + r.profit, 0), out.reduce((s, r) => s + r.amount, 0)), type: 'rate' },
                ],
            };
        },
    },
    {
        key: 'wsReturn',
        name: '批发退货汇总',
        group: '批发报表',
        desc: '退货单按客户汇总，引用原单可追溯；已入库的才计金额',
        cols: [
            (0, reports_sales_1.C)('returnNo', '退货单号'),
            (0, reports_sales_1.C)('time', '建单时间'),
            (0, reports_sales_1.C)('customer', '客户'),
            (0, reports_sales_1.C)('relatedNo', '引用原单'),
            (0, reports_sales_1.C)('amount', '退货金额', 'money'),
            (0, reports_sales_1.C)('statusText', '状态'),
            (0, reports_sales_1.C)('remark', '备注'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT r.return_no returnNo, DATE_FORMAT(r.created_at,'%Y-%m-%d %H:%i') time,
                COALESCE(cu.name,'-') customer, COALESCE(r.related_no,'-') relatedNo,
                r.total_amount amount, r.status, COALESCE(r.remark,'-') remark
         FROM wholesale_return r LEFT JOIN wholesale_customer cu ON cu.id=r.customer_id
         WHERE r.store_id=? AND r.created_at >= ? AND r.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         ORDER BY r.created_at DESC LIMIT ${c.limit}`, [c.storeId, c.from, c.to]);
            const out = rows.map((r) => ({
                ...r,
                amount: (0, reports_sales_1.r2)(r.amount),
                statusText: WS_RETURN_STATUS[Number(r.status)] || '-',
            }));
            return {
                rows: out,
                totals: [
                    { label: '退货单数', value: out.length, type: 'int' },
                    { label: '退货金额', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + (r.statusText === '已入库' ? r.amount : 0), 0)), type: 'money' },
                ],
            };
        },
    },
];
exports.FINANCE_REPORTS = [
    {
        key: 'profitDaily',
        name: '每日毛利表',
        group: '财务报表',
        desc: '销售额 − 成本 = 毛利，成本取销售行上的快照价，商品后来改成本不影响历史；生鲜分级的等级行同样按主商品成本快照计',
        cols: [
            (0, reports_sales_1.C)('date', '日期', 'date'),
            (0, reports_sales_1.C)('orderCount', '单数', 'int'),
            (0, reports_sales_1.C)('amount', '销售额', 'money'),
            (0, reports_sales_1.C)('cost', '成本', 'money'),
            (0, reports_sales_1.C)('profit', '毛利', 'money'),
            (0, reports_sales_1.C)('rate', '毛利率', 'rate'),
            (0, reports_sales_1.C)('saving', '让利', 'money'),
            (0, reports_sales_1.C)('refund', '退款', 'money'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT DATE(o.created_at) d, COUNT(DISTINCT o.id) cnt,
                COALESCE(SUM(i.subtotal),0) amount, COALESCE(SUM(i.cost_price*i.qty),0) cost,
                COALESCE(SUM(i.subtotal - i.cost_price*i.qty),0) profit, COALESCE(SUM(i.promo_saving),0) saving
         FROM sales_order_item i JOIN sales_order o ON o.id=i.order_id
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE(o.created_at) ORDER BY d`, [c.storeId, c.from, c.to]);
            const refunds = await c.q(`SELECT DATE(created_at) d, COALESCE(SUM(refunded_amount),0) refund FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE(created_at)`, [c.storeId, c.from, c.to]);
            const rMap = new Map(refunds.map((r) => [(0, reports_sales_1.ymd)(r.d), (0, reports_sales_1.n)(r.refund)]));
            const out = rows.map((r) => {
                const d = (0, reports_sales_1.ymd)(r.d);
                return {
                    date: d,
                    orderCount: (0, reports_sales_1.n)(r.cnt),
                    amount: (0, reports_sales_1.r2)(r.amount),
                    cost: (0, reports_sales_1.r2)(r.cost),
                    profit: (0, reports_sales_1.r2)(r.profit),
                    rate: (0, reports_sales_1.pct)(r.profit, r.amount),
                    saving: (0, reports_sales_1.r2)(r.saving),
                    refund: (0, reports_sales_1.r2)(rMap.get(d) || 0),
                };
            });
            const amt = out.reduce((s, r) => s + r.amount, 0);
            const pft = out.reduce((s, r) => s + r.profit, 0);
            return {
                rows: out,
                totals: [
                    { label: '销售额', value: (0, reports_sales_1.r2)(amt), type: 'money' },
                    { label: '成本', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.cost, 0)), type: 'money' },
                    { label: '毛利', value: (0, reports_sales_1.r2)(pft), type: 'money' },
                    { label: '毛利率', value: (0, reports_sales_1.pct)(pft, amt), type: 'rate' },
                ],
            };
        },
    },
    {
        key: 'ledgerSummary',
        name: '往来账汇总',
        group: '财务报表',
        desc: '往来账流水按客户/供应商汇总，最后余额即当前应收应付',
        cols: [
            (0, reports_sales_1.C)('partyText', '往来对象'),
            (0, reports_sales_1.C)('partyName', '名称'),
            (0, reports_sales_1.C)('count', '笔数', 'int'),
            (0, reports_sales_1.C)('debit', '发生额', 'money'),
            (0, reports_sales_1.C)('balance', '当前余额', 'money'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT l.party_type partyType, l.party_id partyId, COUNT(*) cnt,
                COALESCE(SUM(ABS(l.amount)),0) debit,
                SUBSTRING_INDEX(GROUP_CONCAT(l.balance_after ORDER BY l.created_at DESC, l.id DESC), ',', 1) balance
         FROM settle_ledger l
         WHERE l.store_id=? AND l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY l.party_type, l.party_id ORDER BY debit DESC`, [c.storeId, c.from, c.to]);
            const names = await c.q(`SELECT 1 t, id, name FROM supplier WHERE store_id=? UNION ALL SELECT 2 t, id, name FROM member WHERE store_id=?`, [c.storeId, c.storeId]);
            const nMap = new Map(names.map((r) => [`${r.t}:${r.id}`, r.name]));
            const out = rows.map((r) => ({
                partyText: Number(r.partyType) === 1 ? '供应商' : '客户/会员',
                partyName: nMap.get(`${r.partyType}:${r.partyId}`) || `#${r.partyId}`,
                count: (0, reports_sales_1.n)(r.cnt),
                debit: (0, reports_sales_1.r2)(r.debit),
                balance: (0, reports_sales_1.r2)(r.balance),
            }));
            return {
                rows: out,
                totals: [
                    { label: '往来对象', value: out.length, type: 'int' },
                    { label: '余额合计', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.balance, 0)), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'shiftReport',
        name: '交班对账报表',
        group: '财务报表',
        desc: '已完成交班的班次，差异 = 交班点数 −（备用金 + 当班现金）；当班现金只算现金收款，微信/储值等不算',
        cols: [
            (0, reports_sales_1.C)('shiftNo', '班次号'),
            (0, reports_sales_1.C)('cashier', '收银员'),
            (0, reports_sales_1.C)('openTime', '开班'),
            (0, reports_sales_1.C)('closeTime', '交班'),
            (0, reports_sales_1.C)('openAmount', '备用金', 'money'),
            (0, reports_sales_1.C)('cashAmount', '当班现金', 'money'),
            (0, reports_sales_1.C)('closeAmount', '交班点数', 'money'),
            (0, reports_sales_1.C)('diff', '差异', 'money'),
            (0, reports_sales_1.C)('orderCount', '单数', 'int'),
            (0, reports_sales_1.C)('totalPaid', '当班实收', 'money'),
            (0, reports_sales_1.C)('totalAmount', '班次收款', 'money'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT t.*, (t.closeAmount - t.openAmount - t.cashAmount) diff FROM (
           SELECT s.shift_no shiftNo, COALESCE(u.real_name,'-') cashier,
                  DATE_FORMAT(s.open_time,'%Y-%m-%d %H:%i') openTime,
                  DATE_FORMAT(s.close_time,'%Y-%m-%d %H:%i') closeTime,
                  s.open_amount openAmount, s.close_amount closeAmount,
                  s.order_count orderCount, s.total_amount totalAmount,
                  COALESCE(SUM(CASE WHEN o.payment_method='cash' THEN o.paid_amount ELSE 0 END),0) cashAmount,
                  COALESCE(SUM(o.paid_amount),0) totalPaid
           FROM cashier_shift s
           LEFT JOIN sys_user u ON u.id=s.cashier_id
           LEFT JOIN sales_order o ON o.shift_id=s.id AND o.status IN (2,3)
           WHERE s.store_id=? AND s.status=2 AND s.open_time >= ? AND s.open_time < DATE_ADD(?, INTERVAL 1 DAY)
           GROUP BY s.id, s.shift_no, u.real_name, s.open_time, s.close_time,
                    s.open_amount, s.close_amount, s.order_count, s.total_amount
         ) t ORDER BY t.openTime DESC`, [c.storeId, c.from, c.to]);
            return {
                rows: rows.map((r) => ({
                    ...r,
                    openAmount: (0, reports_sales_1.r2)(r.openAmount),
                    cashAmount: (0, reports_sales_1.r2)(r.cashAmount),
                    closeAmount: (0, reports_sales_1.r2)(r.closeAmount),
                    diff: (0, reports_sales_1.r2)(r.diff),
                    totalPaid: (0, reports_sales_1.r2)(r.totalPaid),
                    totalAmount: (0, reports_sales_1.r2)(r.totalAmount),
                })),
                totals: [
                    { label: '交班笔数', value: rows.length, type: 'int' },
                    { label: '当班实收合计', value: (0, reports_sales_1.r2)(rows.reduce((s, r) => s + (0, reports_sales_1.n)(r.totalPaid), 0)), type: 'money' },
                    { label: '差异合计', value: (0, reports_sales_1.r2)(rows.reduce((s, r) => s + (0, reports_sales_1.n)(r.diff), 0)), type: 'money' },
                ],
            };
        },
    },
];
//# sourceMappingURL=reports.biz.js.map