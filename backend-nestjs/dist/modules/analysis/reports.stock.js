"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ABNORMAL_REPORTS = exports.STOCK_REPORTS = void 0;
const reports_sales_1 = require("./reports.sales");
exports.STOCK_REPORTS = [
    {
        key: 'stockNow',
        name: '库存现况表',
        group: '库存报表',
        desc: '按仓库 + 商品列现存量、可用量、成本金额，安全库存与上限一并列出',
        cols: [
            (0, reports_sales_1.C)('warehouse', '仓库'),
            (0, reports_sales_1.C)('productName', '商品'),
            (0, reports_sales_1.C)('barcode', '条码'),
            (0, reports_sales_1.C)('spec', '规格'),
            (0, reports_sales_1.C)('quantity', '现存量', 'qty'),
            (0, reports_sales_1.C)('available', '可用量', 'qty'),
            (0, reports_sales_1.C)('locked', '锁定', 'qty'),
            (0, reports_sales_1.C)('costPrice', '成本价', 'money'),
            (0, reports_sales_1.C)('amount', '成本金额', 'money'),
            (0, reports_sales_1.C)('safetyStock', '安全库存', 'qty'),
            (0, reports_sales_1.C)('maxStock', '库存上限', 'qty'),
            (0, reports_sales_1.C)('stateText', '状态'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT w.name warehouse, p.name productName, p.barcode, COALESCE(p.spec,'-') spec,
                i.quantity, i.available_quantity available, i.locked_quantity locked,
                i.cost_price costPrice, (i.quantity*i.cost_price) amount,
                i.safety_stock safetyStock, i.max_stock maxStock
         FROM inventory i
         JOIN product p ON p.id=i.product_id
         LEFT JOIN warehouse w ON w.id=i.warehouse_id
         WHERE i.store_id=? AND (?='' OR p.name LIKE ? OR p.barcode LIKE ?)
         ORDER BY amount DESC LIMIT ${c.limit}`, [c.storeId, c.keyword, (0, reports_sales_1.like)(c.keyword), (0, reports_sales_1.like)(c.keyword)]);
            const t = await c.one(`SELECT COALESCE(SUM(i.quantity),0) qty, COALESCE(SUM(i.quantity*i.cost_price),0) amount, COUNT(*) sku
         FROM inventory i WHERE i.store_id=?`, [c.storeId]);
            return {
                rows: rows.map((r) => {
                    const q = (0, reports_sales_1.n)(r.quantity);
                    const safe = (0, reports_sales_1.n)(r.safetyStock);
                    const max = (0, reports_sales_1.n)(r.maxStock);
                    const state = q < 0 ? '负库存' : q === 0 ? '零库存' : safe > 0 && q <= safe ? '低于安全库存' : max > 0 && q > max ? '超储' : '正常';
                    return {
                        ...r,
                        quantity: (0, reports_sales_1.r2)(q),
                        available: (0, reports_sales_1.r2)(r.available),
                        locked: (0, reports_sales_1.r2)(r.locked),
                        costPrice: (0, reports_sales_1.r2)(r.costPrice),
                        amount: (0, reports_sales_1.r2)(r.amount),
                        safetyStock: (0, reports_sales_1.r2)(safe),
                        maxStock: (0, reports_sales_1.r2)(max),
                        stateText: state,
                    };
                }),
                totals: [
                    { label: '库存品项', value: (0, reports_sales_1.n)(t.sku), type: 'int' },
                    { label: '库存总量', value: (0, reports_sales_1.r2)(t.qty), type: 'qty' },
                    { label: '库存成本', value: (0, reports_sales_1.r2)(t.amount), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'stockByCategory',
        name: '库存金额分布',
        group: '库存报表',
        desc: '钱压在哪个类别上一目了然，占比高的类别要盯周转',
        cols: [
            (0, reports_sales_1.C)('name', '类别'),
            (0, reports_sales_1.C)('sku', '品项', 'int'),
            (0, reports_sales_1.C)('qty', '库存量', 'qty'),
            (0, reports_sales_1.C)('amount', '成本金额', 'money'),
            (0, reports_sales_1.C)('pct', '金额占比', 'rate'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT COALESCE(cat.name,'未分类') name, COUNT(*) sku, COALESCE(SUM(i.quantity),0) qty,
                COALESCE(SUM(i.quantity*i.cost_price),0) amount
         FROM inventory i
         JOIN product p ON p.id=i.product_id
         LEFT JOIN product_category cat ON cat.id=p.category_id
         WHERE i.store_id=? GROUP BY COALESCE(cat.name,'未分类') ORDER BY amount DESC`, [c.storeId]);
            const all = rows.reduce((s, r) => s + (0, reports_sales_1.n)(r.amount), 0);
            return {
                rows: rows.map((r) => ({ ...r, qty: (0, reports_sales_1.r2)(r.qty), amount: (0, reports_sales_1.r2)(r.amount), pct: (0, reports_sales_1.pct)(r.amount, all) })),
                totals: [
                    { label: '类别数', value: rows.length, type: 'int' },
                    { label: '库存成本', value: (0, reports_sales_1.r2)(all), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'abcAnalysis',
        name: '商品 ABC 分析',
        group: '库存报表',
        desc: '按销售额累计占比分档：A 累到 70%、B 到 90%、剩下是 C。A 类断货要命，C 类该清',
        cols: [
            (0, reports_sales_1.C)('rank', '名次', 'int'),
            (0, reports_sales_1.C)('productName', '商品'),
            (0, reports_sales_1.C)('barcode', '条码'),
            (0, reports_sales_1.C)('qty', '销量', 'qty'),
            (0, reports_sales_1.C)('amount', '销售额', 'money'),
            (0, reports_sales_1.C)('profit', '毛利', 'money'),
            (0, reports_sales_1.C)('share', '占比', 'rate'),
            (0, reports_sales_1.C)('cumShare', '累计占比', 'rate'),
            (0, reports_sales_1.C)('cls', 'ABC'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT i.product_name productName, i.barcode,
                SUM(i.qty - IFNULL(rf.rq,0)) qty,
                SUM(i.subtotal - IFNULL(rf.ra,0)) amount,
                SUM(i.subtotal - IFNULL(rf.ra,0) - (i.qty - IFNULL(rf.rq,0)) * i.cost_price) profit
         FROM sales_order_item i JOIN sales_order o ON o.id=i.order_id
         LEFT JOIN (
           SELECT ri.order_item_id oid, SUM(ri.refund_qty) rq, SUM(ri.amount) ra
           FROM sales_refund_item ri JOIN sales_refund r ON r.id=ri.refund_id
           WHERE r.store_id=? AND r.status=5 AND r.refunded_at >= ? AND r.refunded_at < DATE_ADD(?, INTERVAL 1 DAY)
           GROUP BY ri.order_item_id
         ) rf ON rf.oid=i.id
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY i.product_name, i.barcode
         HAVING amount > 0
         ORDER BY amount DESC`, [c.storeId, c.from, c.to, c.storeId, c.from, c.to]);
            const all = rows.reduce((s, r) => s + (0, reports_sales_1.n)(r.amount), 0);
            let cum = 0;
            let prevCum = 0;
            const out = rows.map((r, i) => {
                const amount = (0, reports_sales_1.n)(r.amount);
                prevCum = cum;
                cum += amount;
                const cumShare = all ? (cum / all) * 100 : 0;
                return {
                    rank: i + 1,
                    productName: r.productName,
                    barcode: r.barcode,
                    qty: (0, reports_sales_1.r2)(r.qty),
                    amount: (0, reports_sales_1.r2)(amount),
                    profit: (0, reports_sales_1.r2)(r.profit),
                    share: (0, reports_sales_1.pct)(amount, all),
                    cumShare: (0, reports_sales_1.r2)(cumShare),
                    cls: prevCum < 70 ? 'A' : prevCum < 90 ? 'B' : 'C',
                };
            });
            const cnt = (k) => out.filter((x) => x.cls === k).length;
            return {
                rows: out,
                totals: [
                    { label: 'A 类品项', value: cnt('A'), type: 'int' },
                    { label: 'B 类品项', value: cnt('B'), type: 'int' },
                    { label: 'C 类品项', value: cnt('C'), type: 'int' },
                    { label: '销售额', value: (0, reports_sales_1.r2)(all), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'turnOver',
        name: '库存周转分析',
        group: '库存报表',
        desc: '周转率 = 期间出库成本 ÷ 当前库存成本；周转天数 = 期间天数 ÷ 周转率。数字越小越压货',
        cols: [
            (0, reports_sales_1.C)('productName', '商品'),
            (0, reports_sales_1.C)('barcode', '条码'),
            (0, reports_sales_1.C)('outQty', '出库量', 'qty'),
            (0, reports_sales_1.C)('outCost', '出库成本', 'money'),
            (0, reports_sales_1.C)('stockQty', '现存', 'qty'),
            (0, reports_sales_1.C)('stockCost', '库存成本', 'money'),
            (0, reports_sales_1.C)('turns', '周转率', 'rate'),
            (0, reports_sales_1.C)('turnDays', '周转天数', 'int'),
        ],
        async run(c) {
            const out = await c.q(`SELECT p.name productName, p.barcode,
                COALESCE(SUM(si.qty),0) outQty, COALESCE(SUM(si.amount),0) outCost
         FROM stock_change_item si
         JOIN stock_change_order so ON so.id=si.change_id
         JOIN product p ON p.id=si.product_id
         WHERE so.store_id=? AND so.status=2 AND so.type IN (3,6) AND so.created_at >= ? AND so.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY p.name, p.barcode
         ORDER BY outCost DESC LIMIT ${c.limit}`, [c.storeId, c.from, c.to]);
            const stock = await c.q(`SELECT p.name productName, COALESCE(SUM(i.quantity),0) qty, COALESCE(SUM(i.quantity*i.cost_price),0) cost
         FROM inventory i JOIN product p ON p.id=i.product_id WHERE i.store_id=? GROUP BY p.name`, [c.storeId]);
            const sMap = new Map(stock.map((r) => [r.productName, r]));
            const days = Math.max(1, Math.round((new Date(c.to).getTime() - new Date(c.from).getTime()) / 86400000) + 1);
            return {
                rows: out.map((r) => {
                    const s = sMap.get(r.productName) || {};
                    const turns = (0, reports_sales_1.n)(s.cost) > 0 ? (0, reports_sales_1.r2)((0, reports_sales_1.n)(r.outCost) / (0, reports_sales_1.n)(s.cost)) : 0;
                    return {
                        productName: r.productName,
                        barcode: r.barcode,
                        outQty: (0, reports_sales_1.r2)(r.outQty),
                        outCost: (0, reports_sales_1.r2)(r.outCost),
                        stockQty: (0, reports_sales_1.r2)(s.qty),
                        stockCost: (0, reports_sales_1.r2)(s.cost),
                        turns,
                        turnDays: turns > 0 ? Math.round(days / turns) : 0,
                    };
                }),
                totals: [{ label: '统计天数', value: days, type: 'int' }],
            };
        },
    },
    {
        key: 'lossReport',
        name: '报损汇总',
        group: '库存报表',
        desc: '报损单（库存变动类型 7）按商品汇总，含金额；生鲜重点看这张',
        cols: [
            (0, reports_sales_1.C)('time', '报损时间'),
            (0, reports_sales_1.C)('changeNo', '报损单号'),
            (0, reports_sales_1.C)('productName', '商品'),
            (0, reports_sales_1.C)('qty', '数量', 'qty'),
            (0, reports_sales_1.C)('costPrice', '成本价', 'money'),
            (0, reports_sales_1.C)('amount', '报损金额', 'money'),
            (0, reports_sales_1.C)('remark', '备注'),
            (0, reports_sales_1.C)('operator', '操作人'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT DATE_FORMAT(so.created_at,'%Y-%m-%d %H:%i:%s') time, so.change_no changeNo,
                p.name productName, si.qty, si.cost_price costPrice, si.amount,
                COALESCE(so.remark,'-') remark, COALESCE(u.real_name,'-') operator
         FROM stock_change_item si
         JOIN stock_change_order so ON so.id=si.change_id
         JOIN product p ON p.id=si.product_id
         LEFT JOIN sys_user u ON u.id=so.operator_id
         WHERE so.store_id=? AND so.type=7 AND so.status=2 AND so.created_at >= ? AND so.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         ORDER BY so.created_at DESC LIMIT ${c.limit}`, [c.storeId, c.from, c.to]);
            const t = await c.one(`SELECT COALESCE(SUM(si.qty),0) qty, COALESCE(SUM(si.amount),0) amount, COUNT(DISTINCT so.id) cnt
         FROM stock_change_item si JOIN stock_change_order so ON so.id=si.change_id
         WHERE so.store_id=? AND so.type=7 AND so.status=2 AND so.created_at >= ? AND so.created_at < DATE_ADD(?, INTERVAL 1 DAY)`, [c.storeId, c.from, c.to]);
            return {
                rows: rows.map((r) => ({ ...r, qty: (0, reports_sales_1.r2)(r.qty), costPrice: (0, reports_sales_1.r2)(r.costPrice), amount: (0, reports_sales_1.r2)(r.amount) })),
                totals: [
                    { label: '报损单数', value: (0, reports_sales_1.n)(t.cnt), type: 'int' },
                    { label: '报损数量', value: (0, reports_sales_1.r2)(t.qty), type: 'qty' },
                    { label: '报损金额', value: (0, reports_sales_1.r2)(t.amount), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'inOutCompare',
        name: '进销对比分析',
        group: '库存报表',
        desc: '同一商品：本期进货量 vs 销量 vs 现存，进得比卖得快就是压货',
        cols: [
            (0, reports_sales_1.C)('productName', '商品'),
            (0, reports_sales_1.C)('barcode', '条码'),
            (0, reports_sales_1.C)('inQty', '进货量', 'qty'),
            (0, reports_sales_1.C)('inAmount', '进货金额', 'money'),
            (0, reports_sales_1.C)('saleQty', '销量', 'qty'),
            (0, reports_sales_1.C)('saleAmount', '销售额', 'money'),
            (0, reports_sales_1.C)('stockQty', '现存', 'qty'),
            (0, reports_sales_1.C)('gap', '进-销', 'qty'),
        ],
        async run(c) {
            const inRows = await c.q(`SELECT ri.product_id pid, p.name productName, p.barcode,
                COALESCE(SUM(ri.qty),0) qty, COALESCE(SUM(ri.amount),0) amount
         FROM purchase_receipt_item ri
         JOIN purchase_receipt r ON r.id=ri.receipt_id
         JOIN product p ON p.id=ri.product_id
         WHERE r.store_id=? AND r.status=2 AND COALESCE(r.void_status,0)<>1
           AND r.receive_date >= ? AND r.receive_date < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY ri.product_id, p.name, p.barcode`, [c.storeId, c.from, c.to]);
            const saleRows = await c.q(`SELECT i.product_id pid,
                COALESCE(SUM(i.qty - IFNULL(rf.rq,0)),0) qty,
                COALESCE(SUM(i.subtotal - IFNULL(rf.ra,0)),0) amount
         FROM sales_order_item i JOIN sales_order o ON o.id=i.order_id
         LEFT JOIN (
           SELECT ri.order_item_id oid, SUM(ri.refund_qty) rq, SUM(ri.amount) ra
           FROM sales_refund_item ri JOIN sales_refund r ON r.id=ri.refund_id
           WHERE r.store_id=? AND r.status=5 AND r.refunded_at >= ? AND r.refunded_at < DATE_ADD(?, INTERVAL 1 DAY)
           GROUP BY ri.order_item_id
         ) rf ON rf.oid=i.id
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY i.product_id`, [c.storeId, c.from, c.to, c.storeId, c.from, c.to]);
            const stockRows = await c.q(`SELECT product_id pid, COALESCE(SUM(quantity),0) qty FROM inventory WHERE store_id=? GROUP BY product_id`, [c.storeId]);
            const map = new Map();
            const put = (pid, name, barcode, key, val) => {
                const k = String(pid);
                const o = map.get(k) || { productName: name, barcode, inQty: 0, inAmount: 0, saleQty: 0, saleAmount: 0, stockQty: 0 };
                o[key] = val;
                map.set(k, o);
            };
            inRows.forEach((r) => put(r.pid, r.productName, r.barcode, 'inQty', (0, reports_sales_1.n)(r.qty)));
            inRows.forEach((r) => put(r.pid, r.productName, r.barcode, 'inAmount', (0, reports_sales_1.n)(r.amount)));
            saleRows.forEach((r) => {
                const o = map.get(String(r.pid));
                if (o) {
                    o.saleQty = (0, reports_sales_1.n)(r.qty);
                    o.saleAmount = (0, reports_sales_1.n)(r.amount);
                }
            });
            stockRows.forEach((r) => {
                const o = map.get(String(r.pid));
                if (o)
                    o.stockQty = (0, reports_sales_1.n)(r.qty);
            });
            const out = [...map.values()]
                .map((o) => ({
                ...o,
                inQty: (0, reports_sales_1.r2)(o.inQty), inAmount: (0, reports_sales_1.r2)(o.inAmount), saleQty: (0, reports_sales_1.r2)(o.saleQty),
                saleAmount: (0, reports_sales_1.r2)(o.saleAmount), stockQty: (0, reports_sales_1.r2)(o.stockQty), gap: (0, reports_sales_1.r2)(o.inQty - o.saleQty),
            }))
                .sort((a, b) => b.gap - a.gap);
            return {
                rows: out,
                totals: [
                    { label: '进货金额', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.inAmount, 0)), type: 'money' },
                    { label: '销售额', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.saleAmount, 0)), type: 'money' },
                ],
            };
        },
    },
];
exports.ABNORMAL_REPORTS = [
    {
        key: 'abnNegativeStock',
        name: '异常01 负库存',
        group: '七大异常',
        desc: '库存被扣成负数，说明有单没入库就卖了，或者盘点录错；先查这张再入库',
        cols: [
            (0, reports_sales_1.C)('productName', '商品'),
            (0, reports_sales_1.C)('barcode', '条码'),
            (0, reports_sales_1.C)('warehouse', '仓库'),
            (0, reports_sales_1.C)('quantity', '库存', 'qty'),
            (0, reports_sales_1.C)('costPrice', '成本价', 'money'),
            (0, reports_sales_1.C)('amount', '金额', 'money'),
            (0, reports_sales_1.C)('updatedAt', '最后变动'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT p.name productName, p.barcode, COALESCE(w.name,'-') warehouse,
                i.quantity, i.cost_price costPrice, (i.quantity*i.cost_price) amount,
                DATE_FORMAT(i.updated_at,'%Y-%m-%d %H:%i') updatedAt
         FROM inventory i JOIN product p ON p.id=i.product_id LEFT JOIN warehouse w ON w.id=i.warehouse_id
         WHERE i.store_id=? AND i.quantity<0 ORDER BY i.quantity ASC LIMIT ${c.limit}`, [c.storeId]);
            return {
                rows: rows.map((r) => ({ ...r, quantity: (0, reports_sales_1.r2)(r.quantity), costPrice: (0, reports_sales_1.r2)(r.costPrice), amount: (0, reports_sales_1.r2)(r.amount) })),
                totals: [
                    { label: '负库存品项', value: rows.length, type: 'int' },
                    { label: '负库存金额', value: (0, reports_sales_1.r2)(rows.reduce((s, r) => s + (0, reports_sales_1.n)(r.amount), 0)), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'abnSlowMoving',
        name: '异常02 滞销商品',
        group: '七大异常',
        desc: '有库存但最近 N 天（默认 30）一个都没卖，按库存金额从大到小排',
        cols: [
            (0, reports_sales_1.C)('productName', '商品'),
            (0, reports_sales_1.C)('barcode', '条码'),
            (0, reports_sales_1.C)('quantity', '库存', 'qty'),
            (0, reports_sales_1.C)('costPrice', '成本价', 'money'),
            (0, reports_sales_1.C)('amount', '占用金额', 'money'),
            (0, reports_sales_1.C)('lastSale', '最后销售'),
            (0, reports_sales_1.C)('idleDays', '滞销天数'),
        ],
        async run(c) {
            const days = c.days || 30;
            const rows = await c.q(`SELECT p.name productName, p.barcode, i.quantity, i.cost_price costPrice,
                (i.quantity*i.cost_price) amount,
                DATE_FORMAT(ls.last_date,'%Y-%m-%d') lastSale,
                DATEDIFF(?, COALESCE(ls.last_date, DATE_SUB(?, INTERVAL 3650 DAY))) idleDays
         FROM inventory i
         JOIN product p ON p.id=i.product_id
         LEFT JOIN (SELECT it.product_id, MAX(DATE(o.created_at)) last_date
                    FROM sales_order_item it JOIN sales_order o ON o.id=it.order_id
                    WHERE o.store_id=? AND o.status IN (2,3) GROUP BY it.product_id) ls ON ls.product_id=i.product_id
         WHERE i.store_id=? AND i.quantity>0
           AND (ls.last_date IS NULL OR ls.last_date < DATE_SUB(?, INTERVAL ? DAY))
         ORDER BY amount DESC LIMIT ${c.limit}`, [c.to, c.to, c.storeId, c.storeId, c.to, days]);
            return {
                rows: rows.map((r) => ({
                    ...r,
                    quantity: (0, reports_sales_1.r2)(r.quantity),
                    costPrice: (0, reports_sales_1.r2)(r.costPrice),
                    amount: (0, reports_sales_1.r2)(r.amount),
                    lastSale: r.lastSale || '从未销售',
                    idleDays: Number(r.idleDays) > 3000 ? '—' : Number(r.idleDays),
                })),
                totals: [
                    { label: '滞销品项', value: rows.length, type: 'int' },
                    { label: '占用资金', value: (0, reports_sales_1.r2)(rows.reduce((s, r) => s + (0, reports_sales_1.n)(r.amount), 0)), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'abnOverStock',
        name: '异常03 超储商品',
        group: '七大异常',
        desc: '现存超过库存上限，货架放不下也压资金；上限在商品档案里维护',
        cols: [
            (0, reports_sales_1.C)('productName', '商品'),
            (0, reports_sales_1.C)('barcode', '条码'),
            (0, reports_sales_1.C)('quantity', '现存', 'qty'),
            (0, reports_sales_1.C)('maxStock', '上限', 'qty'),
            (0, reports_sales_1.C)('overQty', '超出', 'qty'),
            (0, reports_sales_1.C)('amount', '占用金额', 'money'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT p.name productName, p.barcode, i.quantity, i.max_stock maxStock,
                (i.quantity-i.max_stock) overQty, (i.quantity*i.cost_price) amount
         FROM inventory i JOIN product p ON p.id=i.product_id
         WHERE i.store_id=? AND i.max_stock>0 AND i.quantity>i.max_stock
         ORDER BY overQty DESC LIMIT ${c.limit}`, [c.storeId]);
            const miss = await c.one(`SELECT COUNT(*) allCnt, SUM(CASE WHEN COALESCE(max_stock,0)=0 THEN 1 ELSE 0 END) noMax
         FROM inventory WHERE store_id=?`, [c.storeId]);
            return {
                rows: rows.map((r) => ({ ...r, quantity: (0, reports_sales_1.r2)(r.quantity), maxStock: (0, reports_sales_1.r2)(r.maxStock), overQty: (0, reports_sales_1.r2)(r.overQty), amount: (0, reports_sales_1.r2)(r.amount) })),
                totals: [
                    { label: '超储品项', value: rows.length, type: 'int' },
                    { label: '未设库存上限', value: (0, reports_sales_1.n)(miss.noMax), type: 'int' },
                ],
            };
        },
    },
    {
        key: 'abnOutOfStock',
        name: '异常04 断货商品',
        group: '七大异常',
        desc: '卖得动但存量已经跌到安全库存以下（含 0），该补货了',
        cols: [
            (0, reports_sales_1.C)('productName', '商品'),
            (0, reports_sales_1.C)('barcode', '条码'),
            (0, reports_sales_1.C)('quantity', '现存', 'qty'),
            (0, reports_sales_1.C)('safetyStock', '安全库存', 'qty'),
            (0, reports_sales_1.C)('shortQty', '缺口', 'qty'),
            (0, reports_sales_1.C)('saleQty', '期间销量', 'qty'),
            (0, reports_sales_1.C)('lastSale', '最后销售'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT p.name productName, p.barcode, i.quantity, i.safety_stock safetyStock,
                GREATEST(i.safety_stock - i.quantity, 0) shortQty,
                COALESCE(sl.qty,0) saleQty, DATE_FORMAT(sl.last_date,'%Y-%m-%d') lastSale
         FROM inventory i
         JOIN product p ON p.id=i.product_id
         LEFT JOIN (SELECT it.product_id, SUM(it.qty) qty, MAX(DATE(o.created_at)) last_date
                    FROM sales_order_item it JOIN sales_order o ON o.id=it.order_id
                    WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
                    GROUP BY it.product_id) sl ON sl.product_id=i.product_id
         WHERE i.store_id=? AND i.safety_stock>0 AND i.quantity<=i.safety_stock AND COALESCE(sl.qty,0)>0
         ORDER BY sl.qty DESC LIMIT ${c.limit}`, [c.storeId, c.from, c.to, c.storeId]);
            const missSafe = await c.one(`SELECT SUM(CASE WHEN COALESCE(safety_stock,0)=0 THEN 1 ELSE 0 END) noSafe
         FROM inventory WHERE store_id=?`, [c.storeId]);
            return {
                rows: rows.map((r) => ({
                    ...r,
                    quantity: (0, reports_sales_1.r2)(r.quantity),
                    safetyStock: (0, reports_sales_1.r2)(r.safetyStock),
                    shortQty: (0, reports_sales_1.r2)(r.shortQty),
                    saleQty: (0, reports_sales_1.r2)(r.saleQty),
                    lastSale: r.lastSale || '-',
                })),
                totals: [
                    { label: '断货品项', value: rows.length, type: 'int' },
                    { label: '未设安全库存', value: (0, reports_sales_1.n)(missSafe.noSafe), type: 'int' },
                ],
            };
        },
    },
    {
        key: 'abnNegativeProfit',
        name: '异常05 负毛利商品',
        group: '七大异常',
        desc: '卖一件亏一件：售价低于成本，多半是促销价配错或改价没管',
        cols: [
            (0, reports_sales_1.C)('productName', '商品'),
            (0, reports_sales_1.C)('barcode', '条码'),
            (0, reports_sales_1.C)('qty', '销量', 'qty'),
            (0, reports_sales_1.C)('amount', '销售额', 'money'),
            (0, reports_sales_1.C)('cost', '成本', 'money'),
            (0, reports_sales_1.C)('profit', '毛利', 'money'),
            (0, reports_sales_1.C)('rate', '毛利率', 'rate'),
            (0, reports_sales_1.C)('avgPrice', '均价', 'money'),
            (0, reports_sales_1.C)('avgCost', '成本价', 'money'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT i.product_name productName, i.barcode,
                SUM(i.qty - IFNULL(rf.rq,0)) qty,
                SUM(i.subtotal - IFNULL(rf.ra,0)) amount,
                SUM((i.qty - IFNULL(rf.rq,0)) * i.cost_price) cost,
                SUM(i.subtotal - IFNULL(rf.ra,0) - (i.qty - IFNULL(rf.rq,0)) * i.cost_price) profit,
                AVG(i.unit_price) avgPrice, AVG(i.cost_price) avgCost
         FROM sales_order_item i JOIN sales_order o ON o.id=i.order_id
         LEFT JOIN (
           SELECT ri.order_item_id oid, SUM(ri.refund_qty) rq, SUM(ri.amount) ra
           FROM sales_refund_item ri JOIN sales_refund r ON r.id=ri.refund_id
           WHERE r.store_id=? AND r.status=5 AND r.refunded_at >= ? AND r.refunded_at < DATE_ADD(?, INTERVAL 1 DAY)
           GROUP BY ri.order_item_id
         ) rf ON rf.oid=i.id
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY i.product_name, i.barcode
         HAVING profit < 0 AND qty > 0 ORDER BY profit ASC LIMIT ${c.limit}`, [c.storeId, c.from, c.to, c.storeId, c.from, c.to]);
            const out = rows.map((r) => ({
                ...r,
                qty: (0, reports_sales_1.r2)(r.qty),
                amount: (0, reports_sales_1.r2)(r.amount),
                cost: (0, reports_sales_1.r2)(r.cost),
                profit: (0, reports_sales_1.r2)(r.profit),
                rate: (0, reports_sales_1.pct)(r.profit, r.amount),
                avgPrice: (0, reports_sales_1.r2)(r.avgPrice),
                avgCost: (0, reports_sales_1.r2)(r.avgCost),
            }));
            return {
                rows: out,
                totals: [
                    { label: '负毛利品项', value: out.length, type: 'int' },
                    { label: '亏损金额', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.profit, 0)), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'abnZeroSales',
        name: '异常06 零销售商品',
        group: '七大异常',
        desc: '有库存、但整个统计区间一单没出，跟滞销的区别是这张只认区间',
        cols: [
            (0, reports_sales_1.C)('productName', '商品'),
            (0, reports_sales_1.C)('barcode', '条码'),
            (0, reports_sales_1.C)('quantity', '库存', 'qty'),
            (0, reports_sales_1.C)('costPrice', '成本价', 'money'),
            (0, reports_sales_1.C)('amount', '占用金额', 'money'),
            (0, reports_sales_1.C)('createdAt', '建档日期'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT p.name productName, p.barcode, i.quantity, i.cost_price costPrice,
                (i.quantity*i.cost_price) amount, DATE_FORMAT(p.created_at,'%Y-%m-%d') createdAt
         FROM inventory i JOIN product p ON p.id=i.product_id
         WHERE i.store_id=? AND i.quantity>0
           AND NOT EXISTS (
             SELECT 1 FROM sales_order_item it JOIN sales_order o ON o.id=it.order_id
             WHERE it.product_id=i.product_id AND o.store_id=? AND o.status IN (2,3)
               AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY))
         ORDER BY amount DESC LIMIT ${c.limit}`, [c.storeId, c.storeId, c.from, c.to]);
            return {
                rows: rows.map((r) => ({ ...r, quantity: (0, reports_sales_1.r2)(r.quantity), costPrice: (0, reports_sales_1.r2)(r.costPrice), amount: (0, reports_sales_1.r2)(r.amount) })),
                totals: [
                    { label: '零销售品项', value: rows.length, type: 'int' },
                    { label: '占用资金', value: (0, reports_sales_1.r2)(rows.reduce((s, r) => s + (0, reports_sales_1.n)(r.amount), 0)), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'abnExpiring',
        name: '异常07 临期过期',
        group: '七大异常',
        desc: '按批次效期：已过期的先处理，N 天内到期的（默认 7 天）抓紧促销',
        cols: [
            (0, reports_sales_1.C)('productName', '商品'),
            (0, reports_sales_1.C)('barcode', '条码'),
            (0, reports_sales_1.C)('batchNo', '批次'),
            (0, reports_sales_1.C)('quantity', '数量', 'qty'),
            (0, reports_sales_1.C)('expireDate', '到期日'),
            (0, reports_sales_1.C)('leftDays', '剩余天数', 'int'),
            (0, reports_sales_1.C)('amount', '金额', 'money'),
            (0, reports_sales_1.C)('stateText', '状态'),
        ],
        async run(c) {
            const days = c.days || 7;
            const rows = await c.q(`SELECT p.name productName, p.barcode, COALESCE(b.batch_no,'-') batchNo, b.quantity,
                DATE_FORMAT(b.expire_date,'%Y-%m-%d') expireDate,
                DATEDIFF(b.expire_date, ?) leftDays,
                (b.quantity*b.cost_price) amount
         FROM inventory_batch b JOIN product p ON p.id=b.product_id
         WHERE b.store_id=? AND b.quantity>0 AND b.expire_date IS NOT NULL
           AND b.expire_date <= DATE_ADD(?, INTERVAL ? DAY)
         ORDER BY b.expire_date ASC LIMIT ${c.limit}`, [c.today, c.storeId, c.today, days]);
            const out = rows.map((r) => {
                const left = Number(r.leftDays);
                return {
                    ...r,
                    quantity: (0, reports_sales_1.r2)(r.quantity),
                    amount: (0, reports_sales_1.r2)(r.amount),
                    leftDays: left,
                    stateText: left < 0 ? '已过期' : left === 0 ? '今天到期' : left <= 3 ? '紧急' : '临期',
                };
            });
            return {
                rows: out,
                totals: [
                    { label: '临期/过期批次', value: out.length, type: 'int' },
                    { label: '已过期批次', value: out.filter((r) => r.leftDays < 0).length, type: 'int' },
                    { label: '涉及金额', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + r.amount, 0)), type: 'money' },
                ],
            };
        },
    },
    {
        key: 'batchStock',
        name: '批次结存表',
        group: '库存报表',
        desc: '按批次看入库量 / 已出量 / 结存 / 批次单价 / 来源单，可追溯先进先出',
        cols: [
            (0, reports_sales_1.C)('productName', '商品'),
            (0, reports_sales_1.C)('barcode', '条码'),
            (0, reports_sales_1.C)('warehouseName', '仓库'),
            (0, reports_sales_1.C)('batchNo', '批号'),
            (0, reports_sales_1.C)('inQty', '入库量', 'qty'),
            (0, reports_sales_1.C)('outQty', '已出量', 'qty'),
            (0, reports_sales_1.C)('quantity', '结存', 'qty'),
            (0, reports_sales_1.C)('costPrice', '批次单价', 'money'),
            (0, reports_sales_1.C)('amount', '结存金额', 'money'),
            (0, reports_sales_1.C)('inDate', '入库时间'),
            (0, reports_sales_1.C)('productionDate', '生产日期'),
            (0, reports_sales_1.C)('expireDate', '到期日'),
            (0, reports_sales_1.C)('sourceNo', '来源单号'),
        ],
        async run(c) {
            const rows = await c.q(`SELECT p.name productName, p.barcode, COALESCE(w.name,'-') warehouseName, b.batch_no batchNo,
                b.in_qty inQty, (b.in_qty - b.quantity) outQty, b.quantity,
                b.cost_price costPrice, (b.quantity*b.cost_price) amount,
                DATE_FORMAT(b.in_date,'%Y-%m-%d %H:%i') inDate,
                DATE_FORMAT(b.production_date,'%Y-%m-%d') productionDate,
                DATE_FORMAT(b.expire_date,'%Y-%m-%d') expireDate,
                COALESCE(b.source_no,'-') sourceNo
           FROM inventory_batch b
           JOIN product p ON p.id=b.product_id
           LEFT JOIN warehouse w ON w.id=b.warehouse_id
          WHERE b.store_id=? AND b.quantity>0
          ORDER BY b.in_date ASC, b.id ASC LIMIT ${c.limit}`, [c.storeId]);
            const out = rows.map((r) => ({
                ...r,
                inQty: (0, reports_sales_1.r2)(r.inQty), outQty: (0, reports_sales_1.r2)(r.outQty), quantity: (0, reports_sales_1.r2)(r.quantity),
                costPrice: (0, reports_sales_1.r2)(r.costPrice), amount: (0, reports_sales_1.r2)(r.amount),
                productionDate: r.productionDate || '-', expireDate: r.expireDate || '-',
            }));
            return {
                rows: out,
                totals: [
                    { label: '批次数', value: out.length, type: 'int' },
                    { label: '结存数量', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + (0, reports_sales_1.n)(r.quantity), 0)), type: 'qty' },
                    { label: '结存金额', value: (0, reports_sales_1.r2)(out.reduce((s, r) => s + (0, reports_sales_1.n)(r.amount), 0)), type: 'money' },
                ],
            };
        },
    },
];
//# sourceMappingURL=reports.stock.js.map