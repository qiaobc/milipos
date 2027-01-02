/**
 * 决策分析 · 采购供应商 + 批发 + 财务
 *
 * 关键表：
 *   purchase_receipt / purchase_receipt_item   进货单与明细（采购汇总、进价对比）
 *   purchase_return                            进货退货（冲减采购额）
 *   supplier                                   供应商档案
 *   wholesale_order / wholesale_return         批发销售与批发退货（status：1待出库 2已出库 9作废，
 *                                              退货 1待确认 2已入库 9作废）
 *   wholesale_customer                         批发客户（含赊账客户）
 *   settle_ledger                              店内/往来结算台账（与「往来账」页面同一张表）
 *   cashier_shift                              班次（交班差异类报表按班次归集）
 *
 * 口径提醒：批发金额按单据金额（含改价），成本另算；财务类只读 settle_ledger，
 * 不要另算一遍——账务中心的明细在 fin_ledger，两张表用途不同（前者往来、后者记账）。
 */
import { C, RepDef, addDays, like, n, pct, r2, ymd } from './reports.sales';

const WS_STATUS: Record<number, string> = { 1: '待出库', 2: '已出库', 9: '已作废' };
const WS_RETURN_STATUS: Record<number, string> = { 1: '待确认', 2: '已入库', 9: '已作废' };

export const PURCHASE_REPORTS: RepDef[] = [
  {
    key: 'purchaseSummary',
    name: '采购汇总',
    group: '采购报表',
    desc: '按供应商汇已入库的采购额、退货额、净入库；只算入库单（status=2），作废单不计',
    cols: [
      C('supplier', '供应商'),
      C('orderCount', '入库单数', 'int'),
      C('qty', '入库量', 'qty'),
      C('amount', '入库金额', 'money'),
      C('returnAmount', '退货额', 'money'),
      C('net', '净入库', 'money'),
      C('pct', '占比', 'rate'),
    ],
    async run(c) {
      // 1.38.6 修正：原来查 purchase_order（订货单），但本系统实际走「入库单」流程——
      // 订货单表在本店是空的，入库单 purchase_receipt 才有真实数据（12 张 526.70）。
      // 结果页面永远 0 行、采购金额 ¥0.00，老板以为采购模块没数据。
      // 现在改成以入库单为准：status=2 是已入库，status=5 且 void_status=1 是作废（不计）。
      const rows = await c.q(
        `SELECT COALESCE(s.name,'未设供应商') supplier, COUNT(DISTINCT r.id) cnt,
                COALESCE(SUM(ri.qty),0) qty, COALESCE(SUM(ri.amount),0) amount
         FROM purchase_receipt r
         JOIN purchase_receipt_item ri ON ri.receipt_id=r.id
         LEFT JOIN supplier s ON s.id=r.supplier_id
         WHERE r.store_id=? AND r.status=2 AND COALESCE(r.void_status,0)<>1
           AND r.receive_date >= ? AND r.receive_date < DATE_ADD(?, INTERVAL 1 DAY)
           AND (?='' OR s.name LIKE ? OR r.receipt_no LIKE ?)
         GROUP BY COALESCE(s.name,'未设供应商') ORDER BY amount DESC`,
        [c.storeId, c.from, c.to, c.keyword, like(c.keyword), like(c.keyword)],
      );
      // 退货额按供应商单独取一次，避免和入库行 JOIN 之后金额互相放大
      const rets = await c.q(
        `SELECT COALESCE(s.name,'未设供应商') supplier, COALESCE(SUM(r.total_amount),0) amount
         FROM purchase_return r LEFT JOIN supplier s ON s.id=r.supplier_id
         WHERE r.store_id=? AND r.status=2 AND COALESCE(r.void_status,0)<>1
           AND COALESCE(r.return_date, r.created_at) >= ? AND COALESCE(r.return_date, r.created_at) < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY COALESCE(s.name,'未设供应商')`,
        [c.storeId, c.from, c.to],
      );
      const retMap = new Map(rets.map((r) => [r.supplier, n(r.amount)]));
      const all = rows.reduce((s, r) => s + n(r.amount), 0);
      const out = rows.map((r) => {
        const ret = retMap.get(r.supplier) || 0;
        return {
          supplier: r.supplier,
          orderCount: n(r.cnt),
          qty: r2(r.qty),
          amount: r2(r.amount),
          returnAmount: r2(ret),
          net: r2(n(r.amount) - ret),
          pct: pct(r.amount, all),
        };
      });
      return {
        rows: out,
        totals: [
          { label: '入库金额', value: r2(all), type: 'money' },
          { label: '退货金额', value: r2(rets.reduce((s, r) => s + n(r.amount), 0)), type: 'money' },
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
      C('orderNo', '入库单号'),
      C('orderDate', '入库日期'),
      C('supplier', '供应商'),
      C('productName', '商品'),
      C('batchNo', '批次'),
      C('qty', '数量', 'qty'),
      C('price', '进价', 'money'),
      C('amount', '金额', 'money'),
      C('productionDate', '生产日期'),
      C('expireDate', '到期日'),
      C('statusText', '状态'),
    ],
    async run(c) {
      // 1.38.6：同样改按入库单明细取值（原 purchase_order_item 为空，页面 0 行）
      const rows = await c.q(
        `SELECT r.receipt_no orderNo, DATE_FORMAT(r.receive_date,'%Y-%m-%d') orderDate,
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
         ORDER BY r.receive_date DESC, r.id DESC, ri.id ASC LIMIT ${c.limit}`,
        [c.storeId, c.from, c.to, c.keyword, like(c.keyword), like(c.keyword)],
      );
      // 入库单状态：1 待审核 / 2 已入库 / 5 已作废（作废的在 SQL 里已经排掉）
      const stMap: Record<number, string> = { 1: '待审核', 2: '已入库', 5: '已作废', 9: '已作废' };
      const out = rows.map((r) => ({
        ...r,
        qty: r2(r.qty),
        price: r2(r.price),
        amount: r2(r.amount),
        productionDate: r.productionDate || '-',
        expireDate: r.expireDate || '-',
        statusText: stMap[Number(r.status)] || '-',
      }));
      return {
        rows: out,
        totals: [
          { label: '明细行', value: out.length, type: 'int' },
          { label: '金额', value: r2(out.reduce((s, r) => s + r.amount, 0)), type: 'money' },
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
      C('returnNo', '退货单号'),
      C('time', '日期'),
      C('supplier', '供应商'),
      C('relatedNo', '原采购单'),
      C('amount', '退货金额', 'money'),
      C('statusText', '状态'),
    ],
    async run(c) {
      const rows = await c.q(
        `SELECT r.return_no returnNo, DATE_FORMAT(COALESCE(r.return_date, r.created_at),'%Y-%m-%d') time,
                COALESCE(s.name,'-') supplier, COALESCE(r.related_no,'-') relatedNo,
                r.total_amount amount, r.status
         FROM purchase_return r LEFT JOIN supplier s ON s.id=r.supplier_id
         WHERE r.store_id=? AND r.created_at >= ? AND r.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         ORDER BY r.created_at DESC LIMIT ${c.limit}`,
        [c.storeId, c.from, c.to],
      );
      const out = rows.map((r) => ({
        ...r,
        amount: r2(r.amount),
        statusText: Number(r.status) === 2 ? '已完成' : Number(r.status) === 9 ? '已作废' : '进行中',
      }));
      return {
        rows: out,
        totals: [
          { label: '退货单数', value: out.length, type: 'int' },
          { label: '退货金额', value: r2(out.reduce((s, r) => s + r.amount, 0)), type: 'money' },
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
      C('supplier', '供应商'),
      C('skuCount', '供货品项', 'int'),
      C('orderCount', '采购单数', 'int'),
      C('amount', '供货金额', 'money'),
      C('returnAmount', '退货金额', 'money'),
      C('net', '净供货', 'money'),
      C('pct', '占比', 'rate'),
    ],
    async run(c) {
      // 1.38.6：改按入库单取数（原采购订货表为空），退货只认已完成（status=2）
      const rows = await c.q(
        `SELECT COALESCE(s.name,'未设供应商') supplier, COUNT(DISTINCT ri.product_id) skuCount,
                COUNT(DISTINCT r.id) cnt, COALESCE(SUM(ri.amount),0) amount
         FROM purchase_receipt_item ri
         JOIN purchase_receipt r ON r.id=ri.receipt_id
         LEFT JOIN supplier s ON s.id=r.supplier_id
         WHERE r.store_id=? AND r.status=2 AND COALESCE(r.void_status,0)<>1
           AND r.receive_date >= ? AND r.receive_date < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY COALESCE(s.name,'未设供应商') ORDER BY amount DESC`,
        [c.storeId, c.from, c.to],
      );
      const rets = await c.q(
        `SELECT COALESCE(s.name,'未设供应商') supplier, COALESCE(SUM(r.total_amount),0) amount
         FROM purchase_return r LEFT JOIN supplier s ON s.id=r.supplier_id
         WHERE r.store_id=? AND r.status=2 AND COALESCE(r.void_status,0)<>1
           AND COALESCE(r.return_date, r.created_at) >= ? AND COALESCE(r.return_date, r.created_at) < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY COALESCE(s.name,'未设供应商')`,
        [c.storeId, c.from, c.to],
      );
      const rMap = new Map(rets.map((r) => [r.supplier, n(r.amount)]));
      const all = rows.reduce((s, r) => s + n(r.amount), 0);
      const out = rows.map((r) => {
        const ret = rMap.get(r.supplier) || 0;
        return {
          supplier: r.supplier,
          skuCount: n(r.skuCount),
          orderCount: n(r.cnt),
          amount: r2(r.amount),
          returnAmount: r2(ret),
          net: r2(n(r.amount) - ret),
          pct: pct(r.amount, all),
        };
      });
      return {
        rows: out,
        totals: [
          { label: '供货金额', value: r2(all), type: 'money' },
          { label: '退货金额', value: r2(rets.reduce((s, r) => s + n(r.amount), 0)), type: 'money' },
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
      C('productName', '商品'),
      C('barcode', '条码'),
      C('times', '进货次数', 'int'),
      C('lastPrice', '最近进价', 'money'),
      C('minPrice', '最低', 'money'),
      C('maxPrice', '最高', 'money'),
      C('avgPrice', '均价', 'money'),
      C('diff', '价差', 'money'),
      C('lastDate', '最近进货'),
    ],
    async run(c) {
      // 1.38.6：同样改按入库单明细算进价波动，同一商品不同批次进价不同才会出 2 行
      const rows = await c.q(
        `SELECT p.name productName, p.barcode, COUNT(*) times,
                SUBSTRING_INDEX(GROUP_CONCAT(ri.price ORDER BY r.receive_date DESC, ri.id DESC), ',', 1) lastPrice,
                MIN(ri.price) minPrice, MAX(ri.price) maxPrice, AVG(ri.price) avgPrice,
                DATE_FORMAT(MAX(r.receive_date),'%Y-%m-%d') lastDate
         FROM purchase_receipt_item ri
         JOIN purchase_receipt r ON r.id=ri.receipt_id
         JOIN product p ON p.id=ri.product_id
         WHERE r.store_id=? AND r.status=2 AND COALESCE(r.void_status,0)<>1
           AND r.receive_date >= ? AND r.receive_date < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY p.name, p.barcode HAVING times>1
         ORDER BY (MAX(ri.price) - MIN(ri.price)) DESC, p.name LIMIT ${c.limit}`,
        [c.storeId, c.from, c.to],
      );
      const out = rows.map((r) => ({
        ...r,
        times: n(r.times),
        lastPrice: r2(r.lastPrice),
        minPrice: r2(r.minPrice),
        maxPrice: r2(r.maxPrice),
        avgPrice: r2(r.avgPrice),
        diff: r2(n(r.maxPrice) - n(r.minPrice)),
      }));
      return {
        rows: out,
        totals: [{ label: '存在价差的商品', value: out.length, type: 'int' }],
      };
    },
  },
];

export const WHOLESALE_REPORTS: RepDef[] = [
  {
    key: 'wsSummary',
    name: '批发销售汇总',
    group: '批发报表',
    desc: '批发单按日汇总，含成本、毛利、退货；作废单不计',
    cols: [
      C('date', '日期', 'date'),
      C('orderCount', '单数', 'int'),
      C('qty', '数量', 'qty'),
      C('amount', '批发金额', 'money'),
      C('cost', '成本', 'money'),
      C('profit', '毛利', 'money'),
      C('rate', '毛利率', 'rate'),
      C('returnAmount', '已退金额', 'money'),
    ],
    async run(c) {
      const rows = await c.q(
        `SELECT DATE(created_at) d, COUNT(*) cnt, COALESCE(SUM(total_qty),0) qty,
                COALESCE(SUM(total_amount),0) amount, COALESCE(SUM(cost_amount),0) cost,
                COALESCE(SUM(profit_amount),0) profit, COALESCE(SUM(return_amount),0) returnAmount
         FROM wholesale_order
         WHERE store_id=? AND status IN (1,2) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE(created_at) ORDER BY d`,
        [c.storeId, c.from, c.to],
      );
      const map = new Map(rows.map((r) => [ymd(r.d), r]));
      const out: any[] = [];
      let cur = c.from;
      let guard = 0;
      while (cur <= c.to && guard++ < 400) {
        const r = map.get(cur);
        out.push({
          date: cur,
          orderCount: r ? n(r.cnt) : 0,
          qty: r ? r2(r.qty) : 0,
          amount: r ? r2(r.amount) : 0,
          cost: r ? r2(r.cost) : 0,
          profit: r ? r2(r.profit) : 0,
          rate: r ? pct(r.profit, r.amount) : 0,
          returnAmount: r ? r2(r.returnAmount) : 0,
        });
        cur = addDays(cur, 1);
      }
      return {
        rows: out,
        totals: [
          { label: '批发单数', value: out.reduce((s, r) => s + r.orderCount, 0), type: 'int' },
          { label: '批发金额', value: r2(out.reduce((s, r) => s + r.amount, 0)), type: 'money' },
          { label: '毛利', value: r2(out.reduce((s, r) => s + r.profit, 0)), type: 'money' },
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
      C('rank', '名次', 'int'),
      C('name', '客户'),
      C('code', '编号'),
      C('levelName', '等级'),
      C('orderCount', '单数', 'int'),
      C('qty', '数量', 'qty'),
      C('amount', '批发金额', 'money'),
      C('profit', '毛利', 'money'),
      C('rate', '毛利率', 'rate'),
      C('returnAmount', '已退', 'money'),
    ],
    async run(c) {
      const rows = await c.q(
        `SELECT cu.name, COALESCE(cu.code,'-') code, COALESCE(o.level_name,'-') levelName,
                COUNT(o.id) cnt, COALESCE(SUM(o.total_qty),0) qty,
                COALESCE(SUM(o.total_amount),0) amount, COALESCE(SUM(o.profit_amount),0) profit,
                COALESCE(SUM(o.return_amount),0) returnAmount
         FROM wholesale_customer cu
         LEFT JOIN wholesale_order o ON o.customer_id=cu.id AND o.status IN (1,2)
              AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         WHERE cu.store_id=? AND cu.is_deleted=0 AND (?='' OR cu.name LIKE ? OR cu.code LIKE ?)
         GROUP BY cu.id, cu.name, cu.code, o.level_name
         ORDER BY amount DESC LIMIT ${c.limit}`,
        [c.from, c.to, c.storeId, c.keyword, like(c.keyword), like(c.keyword)],
      );
      const out = rows.map((r, i) => ({
        rank: i + 1,
        name: r.name,
        code: r.code,
        levelName: r.levelName,
        orderCount: n(r.cnt),
        qty: r2(r.qty),
        amount: r2(r.amount),
        profit: r2(r.profit),
        rate: pct(r.profit, r.amount),
        returnAmount: r2(r.returnAmount),
      }));
      return {
        rows: out,
        totals: [
          { label: '客户数', value: out.filter((r) => r.orderCount > 0).length, type: 'int' },
          { label: '批发金额', value: r2(out.reduce((s, r) => s + r.amount, 0)), type: 'money' },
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
      C('orderNo', '批发单号'),
      C('time', '开单时间'),
      C('customer', '客户'),
      C('levelName', '等级'),
      C('qty', '数量', 'qty'),
      C('amount', '批发金额', 'money'),
      C('cost', '成本', 'money'),
      C('profit', '毛利', 'money'),
      C('rate', '毛利率', 'rate'),
      C('statusText', '状态'),
    ],
    async run(c) {
      const rows = await c.q(
        `SELECT o.order_no orderNo, DATE_FORMAT(o.created_at,'%Y-%m-%d %H:%i') time,
                COALESCE(cu.name,'-') customer, COALESCE(o.level_name,'-') levelName,
                o.total_qty qty, o.total_amount amount, o.cost_amount cost, o.profit_amount profit, o.status
         FROM wholesale_order o LEFT JOIN wholesale_customer cu ON cu.id=o.customer_id
         WHERE o.store_id=? AND o.status IN (1,2) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         ORDER BY o.created_at DESC LIMIT ${c.limit}`,
        [c.storeId, c.from, c.to],
      );
      const out = rows.map((r) => ({
        ...r,
        qty: r2(r.qty),
        amount: r2(r.amount),
        cost: r2(r.cost),
        profit: r2(r.profit),
        rate: pct(r.profit, r.amount),
        statusText: WS_STATUS[Number(r.status)] || '-',
      }));
      return {
        rows: out,
        totals: [
          { label: '批发金额', value: r2(out.reduce((s, r) => s + r.amount, 0)), type: 'money' },
          { label: '毛利', value: r2(out.reduce((s, r) => s + r.profit, 0)), type: 'money' },
          { label: '毛利率', value: pct(out.reduce((s, r) => s + r.profit, 0), out.reduce((s, r) => s + r.amount, 0)), type: 'rate' },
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
      C('returnNo', '退货单号'),
      C('time', '建单时间'),
      C('customer', '客户'),
      C('relatedNo', '引用原单'),
      C('amount', '退货金额', 'money'),
      C('statusText', '状态'),
      C('remark', '备注'),
    ],
    async run(c) {
      const rows = await c.q(
        `SELECT r.return_no returnNo, DATE_FORMAT(r.created_at,'%Y-%m-%d %H:%i') time,
                COALESCE(cu.name,'-') customer, COALESCE(r.related_no,'-') relatedNo,
                r.total_amount amount, r.status, COALESCE(r.remark,'-') remark
         FROM wholesale_return r LEFT JOIN wholesale_customer cu ON cu.id=r.customer_id
         WHERE r.store_id=? AND r.created_at >= ? AND r.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         ORDER BY r.created_at DESC LIMIT ${c.limit}`,
        [c.storeId, c.from, c.to],
      );
      const out = rows.map((r) => ({
        ...r,
        amount: r2(r.amount),
        statusText: WS_RETURN_STATUS[Number(r.status)] || '-',
      }));
      return {
        rows: out,
        totals: [
          { label: '退货单数', value: out.length, type: 'int' },
          { label: '退货金额', value: r2(out.reduce((s, r) => s + (r.statusText === '已入库' ? r.amount : 0), 0)), type: 'money' },
        ],
      };
    },
  },
];

export const FINANCE_REPORTS: RepDef[] = [
  {
    key: 'profitDaily',
    name: '每日毛利表',
    group: '财务报表',
    desc: '销售额 − 成本 = 毛利，成本取销售行上的快照价，商品后来改成本不影响历史；生鲜分级的等级行同样按主商品成本快照计',
    cols: [
      C('date', '日期', 'date'),
      C('orderCount', '单数', 'int'),
      C('amount', '销售额', 'money'),
      C('cost', '成本', 'money'),
      C('profit', '毛利', 'money'),
      C('rate', '毛利率', 'rate'),
      C('saving', '让利', 'money'),
      C('refund', '退款', 'money'),
    ],
    async run(c) {
      const rows = await c.q(
        `SELECT DATE(o.created_at) d, COUNT(DISTINCT o.id) cnt,
                COALESCE(SUM(i.subtotal),0) amount, COALESCE(SUM(i.cost_price*i.qty),0) cost,
                COALESCE(SUM(i.subtotal - i.cost_price*i.qty),0) profit, COALESCE(SUM(i.promo_saving),0) saving
         FROM sales_order_item i JOIN sales_order o ON o.id=i.order_id
         WHERE o.store_id=? AND o.status IN (2,3) AND o.created_at >= ? AND o.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE(o.created_at) ORDER BY d`,
        [c.storeId, c.from, c.to],
      );
      const refunds = await c.q(
        `SELECT DATE(created_at) d, COALESCE(SUM(refunded_amount),0) refund FROM sales_order
         WHERE store_id=? AND status IN (2,3) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY DATE(created_at)`,
        [c.storeId, c.from, c.to],
      );
      const rMap = new Map(refunds.map((r) => [ymd(r.d), n(r.refund)]));
      const out = rows.map((r) => {
        const d = ymd(r.d);
        return {
          date: d,
          orderCount: n(r.cnt),
          amount: r2(r.amount),
          cost: r2(r.cost),
          profit: r2(r.profit),
          rate: pct(r.profit, r.amount),
          saving: r2(r.saving),
          refund: r2(rMap.get(d) || 0),
        };
      });
      const amt = out.reduce((s, r) => s + r.amount, 0);
      const pft = out.reduce((s, r) => s + r.profit, 0);
      return {
        rows: out,
        totals: [
          { label: '销售额', value: r2(amt), type: 'money' },
          { label: '成本', value: r2(out.reduce((s, r) => s + r.cost, 0)), type: 'money' },
          { label: '毛利', value: r2(pft), type: 'money' },
          { label: '毛利率', value: pct(pft, amt), type: 'rate' },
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
      C('partyText', '往来对象'),
      C('partyName', '名称'),
      C('count', '笔数', 'int'),
      C('debit', '发生额', 'money'),
      C('balance', '当前余额', 'money'),
    ],
    async run(c) {
      const rows = await c.q(
        `SELECT l.party_type partyType, l.party_id partyId, COUNT(*) cnt,
                COALESCE(SUM(ABS(l.amount)),0) debit,
                SUBSTRING_INDEX(GROUP_CONCAT(l.balance_after ORDER BY l.created_at DESC, l.id DESC), ',', 1) balance
         FROM settle_ledger l
         WHERE l.store_id=? AND l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         GROUP BY l.party_type, l.party_id ORDER BY debit DESC`,
        [c.storeId, c.from, c.to],
      );
      const names = await c.q(
        `SELECT 1 t, id, name FROM supplier WHERE store_id=? UNION ALL SELECT 2 t, id, name FROM member WHERE store_id=?`,
        [c.storeId, c.storeId],
      );
      const nMap = new Map(names.map((r) => [`${r.t}:${r.id}`, r.name]));
      const out = rows.map((r) => ({
        partyText: Number(r.partyType) === 1 ? '供应商' : '客户/会员',
        partyName: nMap.get(`${r.partyType}:${r.partyId}`) || `#${r.partyId}`,
        count: n(r.cnt),
        debit: r2(r.debit),
        balance: r2(r.balance),
      }));
      return {
        rows: out,
        totals: [
          { label: '往来对象', value: out.length, type: 'int' },
          { label: '余额合计', value: r2(out.reduce((s, r) => s + r.balance, 0)), type: 'money' },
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
      C('shiftNo', '班次号'),
      C('cashier', '收银员'),
      C('openTime', '开班'),
      C('closeTime', '交班'),
      C('openAmount', '备用金', 'money'),
      C('cashAmount', '当班现金', 'money'),
      C('closeAmount', '交班点数', 'money'),
      C('diff', '差异', 'money'),
      C('orderCount', '单数', 'int'),
      C('totalPaid', '当班实收', 'money'),
      C('totalAmount', '班次收款', 'money'),
    ],
    async run(c) {
      // 1.38.6 修正：原来把 SUM(o.paid_amount) 直接当「当班现金」，
      // 微信、支付宝、储值、次卡的钱全被算成抽屉里的现金，
      // 20 个班次凑出 5,206.43 的假差异，交班对账完全没法用。
      // 现在 cashAmount 只累加现金方式（cash），另加一列 totalPaid 给「当班收款合计」。
      const rows = await c.q(
        `SELECT t.*, (t.closeAmount - t.openAmount - t.cashAmount) diff FROM (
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
         ) t ORDER BY t.openTime DESC`,
        [c.storeId, c.from, c.to],
      );
      return {
        rows: rows.map((r) => ({
          ...r,
          openAmount: r2(r.openAmount),
          cashAmount: r2(r.cashAmount),
          closeAmount: r2(r.closeAmount),
          diff: r2(r.diff),
          totalPaid: r2(r.totalPaid),
          totalAmount: r2(r.totalAmount),
        })),
        totals: [
          { label: '交班笔数', value: rows.length, type: 'int' },
          { label: '当班实收合计', value: r2(rows.reduce((s, r) => s + n(r.totalPaid), 0)), type: 'money' },
          { label: '差异合计', value: r2(rows.reduce((s, r) => s + n(r.diff), 0)), type: 'money' },
        ],
      };
    },
  },
];
