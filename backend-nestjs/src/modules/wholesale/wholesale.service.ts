import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { BizException, Code } from '../../common/result';
import { currentStoreId, requestContext, currentUser, assertStoreAccess } from '../../common/context';
import { SequenceService } from '../../infra/sequence';
import { InventoryCoreService } from '../supply/inventory-core.service';
// 1.46.1：批发退货入库要落批次账，注入批次核心（SupplyModule 已 exports）
import { BatchService } from '../supply/batch.service';
import Decimal from 'decimal.js';
import { CodeService } from '../../infra/code';

/**
 * 批发单价来源的文案（前端价格列右侧的灰色小字用）。
 * customer=客户专属价，level=等级价，discount=等级折扣率算出来的，sale=零售价。
 */
const PRICE_FROM_TEXT: Record<string, string> = {
  customer: '专属价', level: '等级价', discount: '等级折扣', sale: '零售价',
};

/** 应收台账的业务类型文案（对账单里显示在金额前面） */
const CREDIT_BIZ_TEXT: Record<number, string> = {
  1: '批发挂账', 2: '客户还款', 3: '退货冲减', 4: '期初/调整',
};

/**
 * 批发管理：客户等级 → 等级价 → 批发销售单（发货出库）→ 批发退货（引原单）。
 *
 * 价格口径（和竞品一致）：
 *   ① 商品单独设了本等级的「等级价」（product_price.price_type=2 且 level_id=该等级）→ 用等级价；
 *   ② 没设 → 零售价 × 等级折扣率；
 *   ③ 开单时价格允许人工改，但会记在明细上，事后能查（改价不影响成本与毛利计算口径）。
 * 库存：开单不动库存，**出库那一步才扣**（所以「待出库」的单子作废无需回滚库存）；
 *       退货确认后按「其他入库」回补。
 */
@Injectable()
export class WholesaleService {
  constructor(
    private db: DbService,
    private seq: SequenceService,
    private inv: InventoryCoreService,
    private codes: CodeService,
    private batch: BatchService,
  ) {}

  /* ===================== 客户等级 ===================== */

  async levels() {
    const storeId = currentStoreId();
    const rows = await this.db.query<any[]>(
      `SELECT id, store_id storeId, name, discount_rate rate, is_default isDefault, remark, status
       FROM wholesale_level WHERE store_id IN (0,?) ORDER BY is_default DESC, discount_rate ASC, id ASC`,
      [storeId],
    );
    return rows.map((r) => ({
      id: Number(r.id), storeId: Number(r.storeId), name: r.name,
      rate: Number(r.rate), isDefault: Number(r.isDefault) === 1, remark: r.remark || '',
      status: Number(r.status),
    }));
  }

  async saveLevel(body: any) {
    const storeId = currentStoreId();
    const name = String(body?.name || '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '等级名称不能为空');
    const rate = Number(body?.rate);
    if (!(rate > 0 && rate <= 100)) throw new BizException(Code.PARAM_ERROR, '折扣率必须是 0~100 之间的数字（100=不打折）');

    const id = Number(body?.id) || 0;
    if (id) {
      await this.db.execute(
        'UPDATE wholesale_level SET name=?, discount_rate=?, remark=?, status=? WHERE id=? AND store_id IN (0,?)',
        [name, rate.toFixed(2), body?.remark || '', Number(body?.status ?? 1), id, storeId],
      );
    } else {
      const row = await this.db.insert('wholesale_level', {
        store_id: storeId, name, discount_rate: rate.toFixed(2),
        is_default: 0, remark: body?.remark || '', status: 1,
      });
      return { id: row };
    }
    if (body?.isDefault) await this.setDefaultLevel(id, storeId);
    return { id };
  }

  private async setDefaultLevel(id: number, storeId: number) {
    await this.db.execute('UPDATE wholesale_level SET is_default=0 WHERE store_id IN (0,?)', [storeId]);
    await this.db.execute('UPDATE wholesale_level SET is_default=1 WHERE id=?', [id]);
  }

  async deleteLevel(id: number) {
    const storeId = currentStoreId();
    const used = await this.db.one<any>(
      'SELECT COUNT(*) c FROM wholesale_customer WHERE level_id=? AND is_deleted=0', [id],
    );
    if (Number(used?.c || 0) > 0) {
      throw new BizException(Code.PARAM_ERROR, `还有 ${used.c} 个客户在用这个等级，先给客户换等级再删`);
    }
    await this.db.execute('DELETE FROM wholesale_level WHERE id=? AND store_id IN (0,?)', [id, storeId]);
    return { ok: true };
  }

  /* ===================== 批发客户 ===================== */

  async customersPaged(q: any) {
    const storeId = currentStoreId();
    const page = Math.max(1, Number(q?.page) || 1);
    const size = Math.min(Math.max(Number(q?.size) || 20, 5), 200);
    const kw = String(q?.keyword || '').trim();
    const where = ['c.is_deleted=0', 'c.store_id=?'];
    const args: any[] = [storeId];
    if (kw) {
      where.push('(c.name LIKE ? OR c.code LIKE ? OR c.phone LIKE ? OR c.contact LIKE ?)');
      args.push(`%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`);
    }
    if (q?.levelId) {
      where.push('c.level_id=?');
      args.push(Number(q.levelId));
    }
    const w = where.join(' AND ');
    const total = await this.db.one<any>(`SELECT COUNT(*) c FROM wholesale_customer c WHERE ${w}`, args);
    const rows = await this.db.query<any[]>(
      `SELECT c.id, c.name, c.code, c.area, c.level_id levelId, c.contact, c.phone, c.address,
              c.remark, c.balance, c.credit_limit, c.credit_balance, c.status, c.created_at createdAt,
              COALESCE(l.name, c.level, '') levelName, COALESCE(l.discount_rate, 100) rate
       FROM wholesale_customer c
       LEFT JOIN wholesale_level l ON l.id=c.level_id
       WHERE ${w}
       ORDER BY c.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`,
      args,
    );
    return {
      total: Number(total?.c || 0), page, size,
      list: rows.map((r) => ({
        id: Number(r.id), name: r.name, code: r.code || '', area: r.area || '',
        levelId: r.levelId ? Number(r.levelId) : null, levelName: r.levelName || '',
        rate: Number(r.rate || 100),
        contact: r.contact || '', phone: r.phone || '', address: r.address || '',
        remark: r.remark || '', balance: Number(r.balance || 0), status: Number(r.status),
        // 赊账（1.34.0）：额度 / 当前应收 / 可用额度，客户列表里直接能看到欠多少
        creditLimit: Number(r.credit_limit || 0),
        creditBalance: Number(r.credit_balance || 0),
        creditAvailable: Math.round((Number(r.credit_limit || 0) - Number(r.credit_balance || 0)) * 100) / 100,
        createdAt: r.createdAt,
      })),
    };
  }

  async saveCustomer(body: any) {
    const storeId = currentStoreId();
    const name = String(body?.name || '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '客户名称不能为空');

    let levelId = body?.levelId ? Number(body.levelId) : 0;
    let levelName = '';
    if (!levelId) {
      const def = await this.db.one<any>(
        'SELECT id, name FROM wholesale_level WHERE store_id IN (0,?) ORDER BY is_default DESC, id LIMIT 1',
        [storeId],
      );
      levelId = def ? Number(def.id) : 0;
      levelName = def?.name || '';
    } else {
      const l = await this.db.one<any>('SELECT name FROM wholesale_level WHERE id=?', [levelId]);
      levelName = l?.name || '';
    }

    const data: any = {
      store_id: storeId,
      name,
      code: body?.code || '',
      area: body?.area || '',
      level_id: levelId || null,
      level: levelName,
      contact: body?.contact || '',
      phone: body?.phone || '',
      address: body?.address || '',
      remark: body?.remark || '',
      status: Number(body?.status ?? 1),
      balance: Number(body?.balance || 0).toFixed(2),
      // 赊账额度（1.34.0）：0 = 不允许挂账；改了额度不影响已发生的应收
      credit_limit: Number(body?.creditLimit || 0).toFixed(2),
      is_deleted: 0,
    };

    const id = Number(body?.id) || 0;
    if (id) {
      await this.db.update('wholesale_customer', id, data);
      return { id };
    }
    // 客户编码：留空且开了自动生成就按建码规则发号（可按区域前 N 位做前缀）
    if (!data.code) {
      const cfg = await this.codes.settings();
      if (cfg.customer.auto) {
        data.code = await this.codes.next('customer', { area: String(body?.area || ''), storeId });
      }
    }
    data.created_at = new Date();
    const newId = await this.db.insert('wholesale_customer', data);
    return { id: newId };
  }

  async deleteCustomer(id: number) {
    const storeId = currentStoreId();
    const used = await this.db.one<any>(
      'SELECT COUNT(*) c FROM wholesale_order WHERE customer_id=? AND store_id=?', [id, storeId],
    );
    if (Number(used?.c || 0) > 0) throw new BizException(Code.PARAM_ERROR, '该客户已有批发单，不能删除（可停用）');
    await this.db.execute('UPDATE wholesale_customer SET is_deleted=1 WHERE id=? AND store_id=?', [id, storeId]);
    return { ok: true };
  }

  /* ===================== 等级价：选商品带价 ===================== */

  /**
   * 按客户等级算价：等级价优先，其次零售价 × 折扣率。
   * keyword 为空时返回热门/前 N 个商品，供开单弹窗挑货。
   */
  /**
   * 开单选货带价。
   * 1.34.0 起按「一客一价」取价：客户专属价 > 等级价 > 零售价×等级折扣率 > 零售价。
   * 前端选完客户要把 customerId 一起带上来，否则只能算到等级价。
   */
  async productsFor(q: any) {
    const storeId = currentStoreId();
    const kw = String(q?.keyword || '').trim();
    const limit = Math.min(Math.max(Number(q?.limit) || 20, 1), 100);
    const levelId = Number(q?.levelId) || 0;
    const customerId = Number(q?.customerId) || 0;

    const rate = levelId
      ? Number((await this.db.one<any>('SELECT discount_rate r FROM wholesale_level WHERE id=?', [levelId]))?.r ?? 100)
      : 100;

    const where = ['p.is_deleted=0', 'p.status IN (1,2,3)', 'p.store_id IN (0,?)'];
    const args: any[] = [storeId];
    if (kw) {
      where.push('(p.name LIKE ? OR p.barcode=? OR p.sku=?)');
      args.push(`%${kw}%`, kw, kw);
    }
    const rows = await this.db.query<any[]>(
      `SELECT p.id, p.name, p.sku, p.barcode, p.sale_price salePrice, p.cost_price costPrice,
              COALESCE(u.name,'') unit,
              (SELECT pp.price FROM product_price pp
                WHERE pp.product_id=p.id AND pp.price_type=2 AND pp.status=1 AND pp.level_id=?
                ORDER BY pp.id DESC LIMIT 1) levelPrice,
              (SELECT cp.price FROM wholesale_customer_price cp
                WHERE cp.customer_id=? AND cp.product_id=p.id) custPrice
       FROM product p LEFT JOIN product_unit u ON u.id=p.unit_id
       WHERE ${where.join(' AND ')}
       ORDER BY p.id ASC LIMIT ${limit}`,
      [levelId || -1, customerId || 0, ...args],
    );

    return rows.map((r) => {
      const sale = Number(r.salePrice || 0);
      const lp = r.levelPrice;
      const cp = r.custPrice;
      // 一客一价：专属价最高优先；没有才回落等级价 / 折扣 / 零售价
      const price = cp != null ? Number(cp)
        : (lp != null ? Number(lp) : Math.round(sale * rate) / 100);
      const priceFrom = cp != null ? 'customer' : (lp != null ? 'level' : (rate < 100 ? 'discount' : 'sale'));
      return {
        productId: Number(r.id), name: r.name, sku: r.sku, barcode: r.barcode || '',
        unit: r.unit, salePrice: sale, costPrice: Number(r.costPrice || 0),
        price: Math.round(price * 100) / 100,
        priceFrom,
        priceFromText: PRICE_FROM_TEXT[priceFrom] || '',
      };
    });
  }

  /* ===================== 批发销售单 ===================== */

  async ordersPaged(q: any) {
    const storeId = currentStoreId();
    const page = Math.max(1, Number(q?.page) || 1);
    const size = Math.min(Math.max(Number(q?.size) || 20, 5), 200);
    const kw = String(q?.keyword || '').trim();
    // 总部账号没选门店（storeId=0）＝看全部门店，避免「首页有数字、列表全空」
    const allStores = !!currentUser().isHeadquarters && !storeId;
    const where = [allStores ? '1=1' : 'o.store_id=?'];
    const args: any[] = allStores ? [] : [storeId];
    if (kw) {
      where.push('(o.order_no LIKE ? OR c.name LIKE ?)');
      args.push(`%${kw}%`, `%${kw}%`);
    }
    if (q?.status) {
      where.push('o.status=?');
      args.push(Number(q.status));
    }
    if (q?.customerId) {
      where.push('o.customer_id=?');
      args.push(Number(q.customerId));
    }
    const w = where.join(' AND ');
    const total = await this.db.one<any>(
      `SELECT COUNT(*) c FROM wholesale_order o LEFT JOIN wholesale_customer c ON c.id=o.customer_id WHERE ${w}`, args,
    );
    const rows = await this.db.query<any[]>(
      `SELECT o.id, o.order_no orderNo, o.customer_id customerId, c.name customerName,
              COALESCE(o.level_name, c.level, '') levelName,
              o.total_qty totalQty, o.total_amount totalAmount, o.cost_amount costAmount,
              o.profit_amount profitAmount, o.return_amount returnAmount, o.status, o.remark,
              DATE_FORMAT(o.created_at,'%Y-%m-%d %H:%i:%s') createdAt, DATE_FORMAT(o.shipped_at,'%Y-%m-%d %H:%i:%s') shippedAt
       FROM wholesale_order o LEFT JOIN wholesale_customer c ON c.id=o.customer_id
       WHERE ${w} ORDER BY o.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`,
      args,
    );
    return {
      total: Number(total?.c || 0), page, size,
      list: rows.map((r) => ({
        id: Number(r.id), orderNo: r.orderNo, customerId: Number(r.customerId),
        customerName: r.customerName || '', levelName: r.levelName || '',
        totalQty: Number(r.totalQty || 0), totalAmount: Number(r.totalAmount || 0),
        costAmount: Number(r.costAmount || 0), profitAmount: Number(r.profitAmount || 0),
        returnAmount: Number(r.returnAmount || 0), status: Number(r.status),
        remark: r.remark || '', createdAt: r.createdAt, shippedAt: r.shippedAt,
      })),
    };
  }

  async orderDetail(id: number) {
    const storeId = currentStoreId();
    const o = await this.db.one<any>(
      `SELECT o.*, DATE_FORMAT(o.created_at,'%Y-%m-%d %H:%i:%s') created_s, DATE_FORMAT(o.shipped_at,'%Y-%m-%d %H:%i:%s') shipped_s, c.name customerName, c.phone, c.contact
       FROM wholesale_order o LEFT JOIN wholesale_customer c ON c.id=o.customer_id
       WHERE o.id=? AND (?=0 OR o.store_id=?)`, [id, storeId, storeId],
    );
    if (!o) throw new BizException(Code.ORDER_NOT_FOUND, '批发单不存在');
    const items = await this.db.query<any[]>(
      'SELECT * FROM wholesale_order_item WHERE order_id=? ORDER BY id', [id],
    );
    return {
      id: Number(o.id), orderNo: o.order_no, customerId: Number(o.customer_id),
      customerName: o.customerName || '', contact: o.contact || '', phone: o.phone || '',
      levelName: o.level_name || '', totalQty: Number(o.total_qty || 0),
      totalAmount: Number(o.total_amount || 0), costAmount: Number(o.cost_amount || 0),
      profitAmount: Number(o.profit_amount || 0), returnAmount: Number(o.return_amount || 0),
      status: Number(o.status), remark: o.remark || '', createdAt: o.created_s, shippedAt: o.shipped_s,
      items: items.map((i) => ({
        productId: Number(i.product_id), productName: i.product_name || '',
        qty: Number(i.qty), price: Number(i.price), amount: Number(i.amount),
        costPrice: Number(i.cost_price || 0),
      })),
    };
  }

  /**
   * 开批发单（1.34.0）。
   * 新增两件事：
   *   ① 一客一价记忆：明细里人工改过的单价，顺手记成这个客户的专属价，
   *      下次给同一客户开单自动带出来（source=1，客户档案里能看到、能删）。
   *   ② 赊账（payType=2）：先校验客户额度，够才让挂账；金额记进应收台账并把
   *      客户当前应收累加上去。额度按「当前应收 + 本单金额 ≤ credit_limit」判断。
   */
  async createOrder(body: any) {
    const storeId = currentStoreId();
    const customerId = Number(body?.customerId) || 0;
    if (!customerId) throw new BizException(Code.PARAM_ERROR, '请先选批发客户');
    // 客户归属先校验：门店账号拿别家店的客户 id 不能开单（1.51.2）
    const cust = await this.assertCustomer(customerId);
    if (Number(cust.status) !== 1) throw new BizException(Code.PARAM_ERROR, '该客户已停用，不能开单');

    const payType = Number(body?.payType) === 2 ? 2 : 1;   // 1=现结 2=赊账

    const rawItems = Array.isArray(body?.items) ? body.items : [];
    const items = rawItems
      .map((i: any) => ({
        productId: Number(i.productId) || 0,
        qty: Number(i.qty) || 0,
        price: Number(i.price) || 0,
      }))
      .filter((i: any) => i.productId > 0 && i.qty > 0);
    if (!items.length) throw new BizException(Code.PARAM_ERROR, '批发单至少要有一样商品');

    const priced = await this.priceItems(cust.level_id, items, customerId);
    const totalQty = priced.reduce((s, i) => s + i.qty, 0);
    const totalAmount = priced.reduce((s, i) => s + i.amount, 0);
    const costAmount = priced.reduce((s, i) => s + i.costPrice * i.qty, 0);

    const orderNo = this.seq.orderNo(storeId, 'PF');
    const newId = await this.db.transaction(async (tx) => {
      // 赊账先锁客户行再校验额度（并发开单不能把额度超出去）
      if (payType === 2) {
        const c = await tx.one<any>(
          'SELECT credit_limit, credit_balance FROM wholesale_customer WHERE id=? FOR UPDATE', [customerId],
        );
        const limit = Number(c?.credit_limit || 0);
        const used = Number(c?.credit_balance || 0);
        if (limit <= 0) throw new BizException(Code.PARAM_ERROR, '该客户没有开赊账额度，不能挂账，请先到客户档案设额度');
        if (used + totalAmount > limit + 0.001) {
          throw new BizException(Code.PARAM_ERROR,
            `超出赊账额度：额度 ${limit.toFixed(2)}，已挂 ${used.toFixed(2)}，本单 ${totalAmount.toFixed(2)}`);
        }
      }

      const oid = await tx.insert('wholesale_order', {
        store_id: storeId,
        order_no: orderNo,
        customer_id: customerId,
        level_id: cust.level_id || null,
        level_name: cust.level || '',
        total_qty: totalQty.toFixed(3),
        total_amount: totalAmount.toFixed(2),
        pay_type: payType,
        cost_amount: costAmount.toFixed(2),
        profit_amount: (totalAmount - costAmount).toFixed(2),
        return_amount: '0.00',
        status: 1,                                   // 1=待出库
        operator_id: currentUser().userId,
        remark: body?.remark || '',
        created_at: new Date(),
      });
      for (const it of priced) {
        await tx.insert('wholesale_order_item', {
          order_id: oid, product_id: it.productId, product_name: it.productName,
          qty: it.qty.toFixed(3), price: it.price.toFixed(2),
          cost_price: it.costPrice.toFixed(2), amount: it.amount.toFixed(2),
        });
      }

      // ② 赊账：记台账 + 累加客户应收
      if (payType === 2 && totalAmount > 0) {
        await this.writeCreditLedger(tx, {
          storeId, customerId, bizType: 1, billNo: orderNo,
          amount: totalAmount, remark: '批发单挂账', operator: this.operatorName(),
        });
      }

      // ① 一客一价：人工改过价的商品记住成客户专属价（照抄自动价的不记，免得越记越乱）
      for (const it of priced) {
        if (!it.manual) continue;
        await tx.execute(
          `INSERT INTO wholesale_customer_price
             (store_id, customer_id, product_id, price, source, last_order_no, updated_by, created_at)
           VALUES (?, ?, ?, ?, 1, ?, ?, NOW())
           ON DUPLICATE KEY UPDATE price=VALUES(price), last_order_no=VALUES(last_order_no),
                                   source=1, updated_by=VALUES(updated_by)`,
          [storeId, customerId, it.productId, it.price.toFixed(2), orderNo, this.operatorName()],
        );
      }

      return oid;
    });
    return { id: newId, orderNo, payType };
  }

  /** 当前操作人名字（台账留痕用，取不到就空） */
  private operatorName() {
    const me = currentUser();
    return me?.realName || me?.username || '';
  }

  /**
   * 批发客户归属校验（1.51.2）。
   * 坑：customerId 是前端传的，门店账号拿别家店的客户 id 就能给那家客户开单、还款、
   *     设专属价、看对账单——应收余额与台账都记到别家账上。凡是入参带 customerId 的
   *     入口，取客户一律走这里，别各自写 SELECT。
   * store_id=0 是全连锁共享客户（creditOverview 里 store_id IN (0,?) 就是这个口径），不卡门店。
   */
  private async assertCustomer(customerId: number): Promise<any> {
    const cid = Number(customerId) || 0;
    if (!cid) throw new BizException(Code.PARAM_ERROR, '请先选批发客户');
    const c = await this.db.one<any>(
      `SELECT id, name, level_id, level, status, store_id, credit_limit, credit_balance
         FROM wholesale_customer WHERE id=? AND is_deleted=0`, [cid],
    );
    if (!c) throw new BizException(Code.PARAM_ERROR, '批发客户不存在');
    const sid = Number(c.store_id ?? 0);
    if (sid > 0) assertStoreAccess(sid);
    return c;
  }

  /**
   * 写一条应收台账（1.34.0 赊账四件套的对账基础）。
   * amount 正数=增加应收（挂账），负数=减少（还款/退货冲减）。
   * 必须传事务对象，保证「改客户应收余额」和「记台账」在同一个事务里。
   */
  private async writeCreditLedger(tx: any, p: {
    storeId: number; customerId: number; bizType: number; billNo: string;
    amount: number; remark?: string; operator?: string;
  }) {
    const c: any = await tx.one(
      'SELECT credit_balance FROM wholesale_customer WHERE id=? FOR UPDATE', [p.customerId],
    );
    if (!c) throw new BizException(Code.PARAM_ERROR, '批发客户不存在');
    const before = Number(c.credit_balance || 0);
    const after = Math.round((before + p.amount) * 100) / 100;
    await tx.execute('UPDATE wholesale_customer SET credit_balance=? WHERE id=?', [after.toFixed(2), p.customerId]);
    await tx.insert('wholesale_credit_ledger', {
      store_id: p.storeId, customer_id: p.customerId, biz_type: p.bizType,
      bill_no: p.billNo, amount: p.amount.toFixed(2), balance: after.toFixed(2),
      remark: p.remark || '', operator: p.operator || '', created_at: new Date(),
    });
    return { before, after };
  }

  /**
   * 明细补全商品名、成本、单价与金额。
   * 单价没传就用「自动价」，自动价按优先级取（1.34.0 一客一价）：
   *   客户专属价 > 等级价 > 零售价×等级折扣率 > 零售价。
   * 返回的 auto / manual 给 createOrder 用：人工改过价就记住成客户专属价。
   */
  private async priceItems(levelId: any, items: any[], customerId = 0) {
    const ids = items.map((i) => i.productId);
    const rows = await this.db.query<any[]>(
      `SELECT p.id, p.name, p.sale_price salePrice, p.cost_price costPrice,
              (SELECT pp.price FROM product_price pp
                 WHERE pp.product_id=p.id AND pp.price_type=2 AND pp.status=1 AND pp.level_id=?
                 ORDER BY pp.id DESC LIMIT 1) levelPrice,
              (SELECT cp.price FROM wholesale_customer_price cp
                 WHERE cp.customer_id=? AND cp.product_id=p.id) custPrice
       FROM product p WHERE p.id IN (${ids.map(() => '?').join(',')}) AND p.is_deleted=0`,
      [Number(levelId) || -1, Number(customerId) || 0, ...ids],
    );
    const map = new Map(rows.map((r) => [Number(r.id), r]));
    const rate = levelId
      ? Number((await this.db.one<any>('SELECT discount_rate r FROM wholesale_level WHERE id=?', [levelId]))?.r ?? 100)
      : 100;

    return items.map((i) => {
      const p = map.get(i.productId);
      if (!p) throw new BizException(Code.PRODUCT_NOT_FOUND, `商品 ${i.productId} 不存在或已删除`);
      const sale = Number(p.salePrice || 0);
      // 自动价：专属价最优先，其次等级价，再按等级折扣率算，最后零售价
      const auto = p.custPrice != null ? Number(p.custPrice)
        : (p.levelPrice != null ? Number(p.levelPrice) : Math.round(sale * rate) / 100);
      const price = Math.round((i.price > 0 ? i.price : auto) * 100) / 100;
      const manual = i.price > 0 && Math.abs(price - auto) >= 0.01;   // 人工改了价（不是照抄自动价）
      // 用户详细信息里的「批发单据单价调低比例」：超管不限，其余按参数卡最低价
      if (manual && auto > 0) {
        const me = currentUser();
        if (!me.isSuper) {
          const limit = Math.max(0, Number(me.wholesalePriceDownLimit || 0));
          const lowest = Math.round(auto * (100 - limit)) / 100;
          if (price < lowest - 0.001) {
            throw new BizException(Code.PARAM_ERROR,
              `「${p.name}」批发价 ${price.toFixed(2)} 元低于允许下限 ${lowest.toFixed(2)} 元（批发价 ${auto.toFixed(2)} 元下浮上限 ${limit}%）`);
          }
        }
      }
      return {
        productId: i.productId,
        productName: p.name,
        qty: Math.round(i.qty * 1000) / 1000,
        price,
        auto: Math.round(auto * 100) / 100,
        manual,
        priceFrom: p.custPrice != null ? 'customer' : (p.levelPrice != null ? 'level' : (rate < 100 ? 'discount' : 'sale')),
        costPrice: Number(p.costPrice || 0),
        amount: Math.round(price * i.qty * 100) / 100,
      };
    });
  }

  /** 发货出库：扣库存 + 写销售出库流水；一步到位，重复点不会重复扣 */
  async shipOrder(id: number) {
    const storeId0 = currentStoreId();
    // 总部没选门店时（storeId=0）可对任意门店的单据发货，库存按单据自己的门店扣
    const o = await this.db.one<any>('SELECT * FROM wholesale_order WHERE id=? AND (?=0 OR store_id=?)', [id, storeId0, storeId0]);
    if (!o) throw new BizException(Code.ORDER_NOT_FOUND, '批发单不存在');
    const storeId = Number(o.store_id) || storeId0;
    if (Number(o.status) !== 1) throw new BizException(Code.ORDER_STATUS_ERROR, '这张单不是待出库状态');

    const items = await this.db.query<any[]>(
      'SELECT product_id, product_name, qty, cost_price FROM wholesale_order_item WHERE order_id=?', [id],
    );
    const payload = items.map((i) => ({
      product_id: Number(i.product_id), product_name: i.product_name,
      qty: String(i.qty), cost_price: Number(i.cost_price || 0).toFixed(2),
    }));

    await this.db.transaction(async (tx) => {
      const deducted = await this.inv.deduct(tx, storeId, payload, true);
      await this.inv.writeSalesOutbound(tx, storeId, o.order_no, deducted);
      // 加 status=1 条件：并发点两次也只有一个事务能把单子推走，另一个影响行数为 0
      const r = await tx.execute(
        'UPDATE wholesale_order SET status=2, shipped_at=NOW() WHERE id=? AND status=1', [id],
      );
      if (!r.affectedRows) throw new BizException(Code.ORDER_STATUS_ERROR, '这张单已经被出库过了');
    });
    return { ok: true };
  }

  async cancelOrder(id: number) {
    const storeId = currentStoreId();
    // 先取单判原因，再动手改：以前直接 UPDATE 看 affectedRows，门店范围没命中、状态不对、
    // 单子不存在三种情况都回同一句「只有待出库的单子能作废」，门店会以为是状态问题去查单据，
    // 实际是别家的单子被范围挡住了。
    const row = await this.db.one<any>(
      'SELECT id, order_no, store_id, status FROM wholesale_order WHERE id=? AND (?=0 OR store_id=?)',
      [id, storeId, storeId],
    );
    if (!row) throw new BizException(Code.ORDER_NOT_FOUND, '批发单不存在，或不属于当前门店');
    const st = Number(row.status);
    if (st === 9) throw new BizException(Code.ORDER_STATUS_ERROR, `批发单 ${row.order_no} 已作废，不用再作废一次`);
    if (st !== 1) {
      const label = this.orderStatusText(st);
      throw new BizException(Code.ORDER_STATUS_ERROR, `只有待出库的单子能作废，${row.order_no} 当前是「${label}」`);
    }
    const r = await this.db.execute(
      'UPDATE wholesale_order SET status=9 WHERE id=? AND store_id=? AND status=1',
      [id, Number(row.store_id)],
    );
    // 并发下被别的窗口先改走：这时再查一次给准确原因，不再笼统报状态错
    if (!r.affectedRows) {
      const now = await this.db.one<any>('SELECT status FROM wholesale_order WHERE id=?', [id]);
      throw new BizException(Code.ORDER_STATUS_ERROR,
        `批发单状态已变化（当前「${this.orderStatusText(Number(now?.status ?? 9))}」），请刷新后再试`);
    }
    return { ok: true };
  }

  /** 批发出库单状态文案：报错与页面列保持同一套说法 */
  private orderStatusText(st: number): string {
    if (st === 1) return '待出库';
    if (st === 2) return '已出库';
    if (st === 3) return '已结算';
    if (st === 9) return '已作废';
    return '未知状态';
  }

  /* ===================== 批发退货 ===================== */

  async returnsPaged(q: any) {
    const storeId = currentStoreId();
    const page = Math.max(1, Number(q?.page) || 1);
    const size = Math.min(Math.max(Number(q?.size) || 20, 5), 200);
    // 总部未选门店（storeId=0）时看全部门店，否则批发退货列表一屏空白
    const hqAll = currentUser().isHeadquarters && !storeId;
    const where = [hqAll ? '1=1' : 'r.store_id=?'];
    const args: any[] = hqAll ? [] : [storeId];
    const kw = String(q?.keyword || '').trim();
    if (kw) {
      where.push('(r.return_no LIKE ? OR r.related_no LIKE ? OR c.name LIKE ?)');
      args.push(`%${kw}%`, `%${kw}%`, `%${kw}%`);
    }
    if (q?.status) {
      where.push('r.status=?');
      args.push(Number(q.status));
    }
    const w = where.join(' AND ');
    const total = await this.db.one<any>(
      `SELECT COUNT(*) c FROM wholesale_return r LEFT JOIN wholesale_customer c ON c.id=r.customer_id WHERE ${w}`, args,
    );
    const rows = await this.db.query<any[]>(
      `SELECT r.id, r.return_no returnNo, r.related_no relatedNo, r.customer_id customerId,
              c.name customerName, r.total_amount totalAmount, r.status, r.remark, DATE_FORMAT(r.created_at,'%Y-%m-%d %H:%i:%s') createdAt
       FROM wholesale_return r LEFT JOIN wholesale_customer c ON c.id=r.customer_id
       WHERE ${w} ORDER BY r.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`,
      args,
    );
    return {
      total: Number(total?.c || 0), page, size,
      list: rows.map((r) => ({
        id: Number(r.id), returnNo: r.returnNo, relatedNo: r.relatedNo || '',
        customerId: Number(r.customerId), customerName: r.customerName || '',
        totalAmount: Number(r.totalAmount || 0), status: Number(r.status),
        remark: r.remark || '', createdAt: r.createdAt,
      })),
    };
  }

  async returnDetail(id: number) {
    // storeId=0 表示总部未选门店：不限门店，能打开任意门店的退货单
    const storeId = currentStoreId();
    const r = await this.db.one<any>(
      `SELECT r.*, DATE_FORMAT(r.created_at,'%Y-%m-%d %H:%i:%s') created_s, c.name customerName FROM wholesale_return r
       LEFT JOIN wholesale_customer c ON c.id=r.customer_id
       WHERE r.id=? AND IF(?=0, 1=1, r.store_id=?)`, [id, storeId, storeId],
    );
    if (!r) throw new BizException(Code.ORDER_NOT_FOUND, '退货单不存在');
    const items = await this.db.query<any[]>('SELECT * FROM wholesale_return_item WHERE return_id=?', [id]);
    return {
      id: Number(r.id), returnNo: r.return_no, relatedNo: r.related_no || '',
      customerId: Number(r.customer_id), customerName: r.customerName || '',
      totalAmount: Number(r.total_amount || 0), status: Number(r.status),
      remark: r.remark || '', createdAt: r.created_s,
      items: items.map((i) => ({
        productId: Number(i.product_id), productName: i.product_name || '',
        qty: Number(i.qty), price: Number(i.price), amount: Number(i.amount),
      })),
    };
  }

  /** 引用原单可退明细：已出库的单子才可退，数量扣掉已退过的 */
  async returnable(orderId: number) {
    // 同上：总部未选门店时按单子自身门店看
    const storeId = currentStoreId();
    const o = await this.db.one<any>(
      'SELECT id, order_no, customer_id, status, store_id FROM wholesale_order WHERE id=? AND IF(?=0, 1=1, store_id=?)',
      [orderId, storeId, storeId],
    );
    if (!o) throw new BizException(Code.ORDER_NOT_FOUND, '批发单不存在');
    if (Number(o.status) !== 2) throw new BizException(Code.ORDER_STATUS_ERROR, '只有已出库的批发单才能退货');

    const items = await this.db.query<any[]>(
      `SELECT i.product_id productId, i.product_name productName, i.qty qty, i.price price,
              COALESCE((SELECT SUM(ri.qty) FROM wholesale_return_item ri
                          JOIN wholesale_return r ON r.id=ri.return_id
                         WHERE r.order_id=? AND r.status=2 AND ri.product_id=i.product_id),0) returned
       FROM wholesale_order_item i WHERE i.order_id=? ORDER BY i.id`,
      [orderId, orderId],
    );
    return {
      orderId: Number(o.id), orderNo: o.order_no, customerId: Number(o.customer_id),
      items: items.map((i) => ({
        productId: Number(i.productId), productName: i.productName,
        qty: Number(i.qty), returned: Number(i.returned || 0),
        canReturn: Math.max(0, Number(i.qty) - Number(i.returned || 0)),
        price: Number(i.price),
      })).filter((i) => i.canReturn > 0),
    };
  }

  async createReturn(body: any) {
    const storeId = currentStoreId();
    const orderId = Number(body?.orderId) || 0;
    if (!orderId) throw new BizException(Code.PARAM_ERROR, '请选择要退的原批发单');
    const avail = await this.returnable(orderId);
    const availMap = new Map(avail.items.map((i) => [i.productId, i]));

    const items = (Array.isArray(body?.items) ? body.items : [])
      .map((i: any) => ({ productId: Number(i.productId) || 0, qty: Number(i.qty) || 0 }))
      .filter((i: any) => i.productId > 0 && i.qty > 0);
    if (!items.length) throw new BizException(Code.PARAM_ERROR, '至少退一样商品');

    // 退货行：i 来自上面已归一化的 items（productId/qty 都是 number），这里给显式类型让严格检查能过
    const lines = items.map((i: { productId: number; qty: number }) => {
      const src = availMap.get(i.productId);
      if (!src) throw new BizException(Code.PARAM_ERROR, '这件商品不在这张批发单里');
      if (i.qty > src.canReturn) {
        throw new BizException(Code.PARAM_ERROR, `「${src.productName}」最多还能退 ${src.canReturn}`);
      }
      return {
        productId: i.productId, productName: src.productName,
        qty: Math.round(i.qty * 1000) / 1000, price: src.price,
        // 行金额用 Decimal 乘：0.1×3 这类二进制浮点会出 0.30000000000000004
        amount: new Decimal(src.price).mul(i.qty).toDecimalPlaces(2),
      };
    });
    // 退货单合计同样 Decimal 累加，保证「合计 == 明细之和」严格相等，财务对账不会差一分
    const totalAmount = lines.reduce((s: Decimal, l: { amount: Decimal }) => s.add(l.amount), new Decimal(0)).toDecimalPlaces(2);

    const returnNo = this.seq.orderNo(storeId, 'PT');
    const newId = await this.db.transaction(async (tx) => {
      const rid = await tx.insert('wholesale_return', {
        store_id: storeId, return_no: returnNo, order_id: orderId,
        customer_id: avail.customerId, related_no: avail.orderNo,
        total_amount: totalAmount.toFixed(2), status: 1,
        operator_id: currentUser().userId, remark: body?.remark || '', created_at: new Date(),
      });
      for (const l of lines) {
        await tx.insert('wholesale_return_item', {
          return_id: rid, product_id: l.productId, product_name: l.productName,
          qty: l.qty.toFixed(3), price: l.price.toFixed(2), amount: l.amount.toFixed(2),
        });
      }
      return rid;
    });
    return { id: newId, returnNo };
  }

  /** 确认退货：回补库存（其他入库）+ 把退回金额记到原单上 */
  async confirmReturn(id: number) {
    // 总部未选门店时按退货单自身门店处理（否则会提示「退货单不存在」）
    let storeId = currentStoreId();
    if (!storeId) {
      const any0 = await this.db.one<any>('SELECT store_id FROM wholesale_return WHERE id=?', [id]);
      if (!any0) throw new BizException(Code.ORDER_NOT_FOUND, '退货单不存在');
      storeId = Number(any0.store_id);
    }
    const r = await this.db.one<any>(
      'SELECT * FROM wholesale_return WHERE id=? AND store_id=?', [id, storeId],
    );
    if (!r) throw new BizException(Code.ORDER_NOT_FOUND, '退货单不存在');
    if (Number(r.status) !== 1) throw new BizException(Code.ORDER_STATUS_ERROR, '这张退货单不是待确认状态');

    const items = await this.db.query<any[]>('SELECT * FROM wholesale_return_item WHERE return_id=?', [id]);

    await this.db.transaction(async (tx) => {
      // 回补库存落哪个仓：优先回到当初这批货出库的那个仓（按原批发单号反查出库流水 type=3）。
      // 1.50.2：以前一张退货单只挑「最后一条出库明细」的仓与批号，把整笔数量压回那一批，还按商品成本
      // 加权改了原批单价（多批出货就变成 A 批欠账、B 批多货，历史批成本被改掉）。现在按原出库段逐段
      // 原样退回：哪个仓、哪个批、多少数量、多少成本就退到哪里，批单价不动；多仓出货按仓各写一张入库单。
      const defaultWh = await this.inv.defaultWarehouseId(tx, storeId);
      // 每个商品的原出库段（按出库顺序），是「退货回原批」的依据
      const segMap = new Map<number, Array<{ warehouseId: number; batchNo: string | null; qty: Decimal; price: Decimal }>>();
      if (r.related_no) {
        const orig = await tx.query<any[]>(
          `SELECT ci.product_id, ci.batch_no, ci.qty, ci.cost_price, h.warehouse_id
             FROM stock_change_item ci
             JOIN stock_change_order h ON h.id = ci.change_id
            WHERE h.related_no=? AND h.type=3 AND h.store_id=?
            ORDER BY h.id ASC, ci.id ASC`,
          [r.related_no, storeId],
        );
        for (const x of orig) {
          const pid = Number(x.product_id);
          if (!segMap.has(pid)) segMap.set(pid, []);
          segMap.get(pid)!.push({
            warehouseId: Number(x.warehouse_id) || defaultWh,
            batchNo: x.batch_no ? String(x.batch_no) : null,
            qty: new Decimal(x.qty ?? 0),
            price: new Decimal(x.cost_price ?? 0),
          });
        }
      }
      // 批次口径一单只读一次（与销售退款一致）
      const method = await this.batch.method(tx);
      // 分配结果：仓库 -> 若干笔（商品 / 批号 / 数量 / 该批成本）
      const allocByWh = new Map<number, Array<{ productId: number; batchNo: string | null; qty: Decimal; price: Decimal }>>();
      let lineNo = 0;
      for (const i of items) {
        const qty = new Decimal(i.qty ?? 0);
        if (qty.lte(0)) continue;
        const pid = Number(i.product_id);
        const productRow = await tx.one<any>('SELECT cost_price c FROM product WHERE id=?', [pid]);
        // 商品成本只在「没有出库流水」时兜底；有原出库段的按该段成本退，绝不拿商品成本改批单价
        const productCost = new Decimal(productRow?.c ?? 0);
        const fallbackPrice = productCost.gt(0) ? productCost : new Decimal(i.price || 0);
        const alloc = this.batch.allocBack(segMap.get(pid) ?? [], qty, new Decimal(0), {
          warehouseId: defaultWh, price: fallbackPrice,
        });
        const managed = await this.batch.managed(tx, pid, method);
        for (const a of alloc) {
          lineNo += 1;
          let batchNo: string | null = null;
          if (managed) {
            batchNo = await this.batch.addBackAtCost(tx, {
              storeId, warehouseId: a.warehouseId, productId: pid, batchNo: a.batchNo,
              qty: a.qty, price: a.price, sourceType: 5, sourceNo: r.return_no, lineNo,
            });
          }
          if (!allocByWh.has(a.warehouseId)) allocByWh.set(a.warehouseId, []);
          allocByWh.get(a.warehouseId)!.push({ productId: pid, batchNo, qty: a.qty, price: a.price });
        }
      }
      // 库存：每个仓库按商品汇总一次 upsert（同一商品可能从两个仓出过货，不能只落一个仓）
      for (const [wh, list] of allocByWh) {
        const byProduct = new Map<number, Decimal>();
        for (const x of list) byProduct.set(x.productId, (byProduct.get(x.productId) ?? new Decimal(0)).add(x.qty));
        for (const [pid, q] of byProduct) {
          const productRow = await tx.one<any>('SELECT cost_price c FROM product WHERE id=?', [pid]);
          const cp = new Decimal(productRow?.c ?? 0);
          await tx.execute(
            `INSERT INTO inventory (store_id, warehouse_id, product_id, quantity, locked_quantity, available_quantity, cost_price, safety_stock)
             VALUES (?, ?, ?, ?, '0.000', ?, ?, '0.000')
             ON DUPLICATE KEY UPDATE quantity=quantity+VALUES(quantity),
                                     available_quantity=available_quantity+VALUES(available_quantity)`,
            [storeId, wh, pid, q.toFixed(3), q.toFixed(3), cp.toDecimalPlaces(2).toFixed(2)],
          );
        }
      }
      // 入库单：一个仓库一张（type=5 其他入库，报表里算"入库"），行 = 一笔分摊段
      for (const [wh, list] of allocByWh) {
        const totalQty = list.reduce((s, x) => s.add(x.qty), new Decimal(0));
        const totalAmount = list.reduce((s, x) => s.add(x.qty.mul(x.price)), new Decimal(0));
        const changeId = await tx.insert('stock_change_order', {
          store_id: storeId, change_no: this.seq.orderNo(storeId, 'QR'), type: 5,
          warehouse_id: wh, related_no: r.return_no,
          total_qty: totalQty.toFixed(3), total_amount: totalAmount.toDecimalPlaces(2).toFixed(2),
          status: 2, operator_id: currentUser().userId, remark: '批发退货入库', created_at: new Date(),
        });
        for (const x of list) {
          await tx.insert('stock_change_item', {
            change_id: changeId, store_id: storeId, product_id: x.productId,
            qty: x.qty.toFixed(3), cost_price: x.price.toDecimalPlaces(2).toFixed(2),
            amount: x.qty.mul(x.price).toDecimalPlaces(2).toFixed(2),
            batch_no: x.batchNo ?? null,
          });
        }
      }

      const upd = await tx.execute(
        'UPDATE wholesale_return SET status=2 WHERE id=? AND status=1', [id],
      );
      if (!upd.affectedRows) throw new BizException(Code.ORDER_STATUS_ERROR, '这张退货单已经确认过了');
      if (r.order_id) {
        await tx.execute(
          'UPDATE wholesale_order SET return_amount = return_amount + ? WHERE id=?',
          [Number(r.total_amount).toFixed(2), r.order_id],
        );
        // 1.34.0 赊账：原单是挂账的，退货要冲减客户应收，
        // 否则货退回来了、客户还按原金额欠着，月结对不上。
        const ord = await tx.one<any>(
          'SELECT order_no, pay_type, customer_id FROM wholesale_order WHERE id=?', [r.order_id],
        );
        if (ord && Number(ord.pay_type) === 2 && Number(r.total_amount) > 0) {
          await this.writeCreditLedger(tx, {
            storeId, customerId: Number(ord.customer_id), bizType: 3,
            billNo: r.return_no, amount: -Number(r.total_amount),
            remark: `退货冲减（原单 ${ord.order_no}）`, operator: this.operatorName(),
          });
        }
      }
    });
    return { ok: true };
  }

  async cancelReturn(id: number) {
    const storeId = currentStoreId();
    // 同出库单作废：先判原因再改，别把「别家退货单」说成「状态不对」
    const row = await this.db.one<any>(
      'SELECT id, return_no, store_id, status FROM wholesale_return WHERE id=? AND (?=0 OR store_id=?)',
      [id, storeId, storeId],
    );
    if (!row) throw new BizException(Code.ORDER_NOT_FOUND, '批发退货单不存在，或不属于当前门店');
    const st = Number(row.status);
    if (st === 9) throw new BizException(Code.ORDER_STATUS_ERROR, `退货单 ${row.return_no} 已作废，不用再作废一次`);
    if (st !== 1) {
      throw new BizException(Code.ORDER_STATUS_ERROR,
        `只有待确认的退货单能作废，${row.return_no} 当前是「${st === 2 ? '已确认入库' : '未知状态'}」`);
    }
    const r = await this.db.execute(
      'UPDATE wholesale_return SET status=9 WHERE id=? AND store_id=? AND status=1',
      [id, Number(row.store_id)],
    );
    if (!r.affectedRows) throw new BizException(Code.ORDER_STATUS_ERROR, '退货单状态已变化，请刷新后再试');
    return { ok: true };
  }

  /* ===================== 一客一价：客户专属价维护 ===================== */

  /**
   * 某客户的专属价列表（1.34.0）。
   * 只列「有专属价」的商品 —— 这里维护的是例外，不是全量价目表。
   * 同时把等级价算出来，方便前台看清楚这个客户比等级价多花/少花了多少。
   */
  async customerPrices(customerId: number, q: any) {
    const cid = Number(customerId) || 0;
    if (!cid) throw new BizException(Code.PARAM_ERROR, '请先选批发客户');
    const cust = await this.assertCustomer(cid);

    const kw = String(q?.keyword || '').trim();
    const where = ['cp.customer_id=?'];
    const args: any[] = [cid];
    if (kw) { where.push('(p.name LIKE ? OR p.barcode=? OR p.sku=?)'); args.push(`%${kw}%`, kw, kw); }

    const rows = await this.db.query<any[]>(
      `SELECT cp.id, cp.product_id, cp.price, cp.source, cp.last_order_no, cp.updated_at, cp.updated_by,
              p.name product_name, p.barcode, p.sku, p.sale_price,
              (SELECT pp.price FROM product_price pp
                WHERE pp.product_id=p.id AND pp.price_type=2 AND pp.status=1 AND pp.level_id=?
                ORDER BY pp.id DESC LIMIT 1) level_price
       FROM wholesale_customer_price cp JOIN product p ON p.id=cp.product_id
       WHERE ${where.join(' AND ')}
       ORDER BY cp.updated_at DESC, cp.id DESC LIMIT 500`,
      [Number(cust.level_id) || -1, ...args],
    );

    return {
      customerId: cid,
      customerName: cust.name,
      creditLimit: Number(cust.credit_limit || 0),
      creditBalance: Number(cust.credit_balance || 0),
      records: rows.map((r) => ({
        id: Number(r.id), productId: Number(r.product_id), productName: r.product_name,
        barcode: r.barcode || '', sku: r.sku || '',
        salePrice: Number(r.sale_price || 0),
        levelPrice: r.level_price != null ? Number(r.level_price) : null,
        price: Number(r.price),
        source: Number(r.source), sourceText: Number(r.source) === 2 ? '档案维护' : '开单改价记住',
        lastOrderNo: r.last_order_no || '', updatedAt: r.updated_at, updatedBy: r.updated_by || '',
      })),
    };
  }

  /** 手工维护客户专属价（档案里直接定价，source=2） */
  async saveCustomerPrice(body: any) {
    const storeId = currentStoreId();
    const customerId = Number(body?.customerId) || 0;
    const productId = Number(body?.productId) || 0;
    const price = Number(body?.price);
    if (!customerId || !productId) throw new BizException(Code.PARAM_ERROR, '客户和商品都要选');
    if (!(price > 0)) throw new BizException(Code.PARAM_ERROR, '专属单价必须大于 0');
    await this.assertCustomer(customerId);
    const p = await this.db.one<any>('SELECT id FROM product WHERE id=? AND is_deleted=0', [productId]);
    if (!p) throw new BizException(Code.PRODUCT_NOT_FOUND, '商品不存在');
    await this.db.execute(
      `INSERT INTO wholesale_customer_price
         (store_id, customer_id, product_id, price, source, updated_by, created_at)
       VALUES (?, ?, ?, ?, 2, ?, NOW())
       ON DUPLICATE KEY UPDATE price=VALUES(price), source=2, updated_by=VALUES(updated_by)`,
      [storeId, customerId, productId, price.toFixed(2), this.operatorName()],
    );
    return { ok: true };
  }

  /** 删掉一条客户专属价 → 该商品回落到等级价 */
  async deleteCustomerPrice(customerId: number, productId: number) {
    // 删别人的客户价等于改别人的价目：先校验客户归属（1.51.2）
    await this.assertCustomer(customerId);
    const r = await this.db.execute(
      'DELETE FROM wholesale_customer_price WHERE customer_id=? AND product_id=?',
      [Number(customerId) || 0, Number(productId) || 0],
    );
    if (!r.affectedRows) throw new BizException(Code.PARAM_ERROR, '这条专属价已经不在了');
    return { ok: true };
  }

  /* ===================== 客户赊账：额度 / 挂账 / 还款 / 对账 ===================== */

  /**
   * 赊账总览：按客户列额度、当前应收、可用额度。
   * 这是四件套里的「额度」入口，一眼看谁欠钱、还剩多少能挂。
   */
  async creditOverview(q: any) {
    const storeId = currentStoreId();
    const kw = String(q?.keyword || '').trim();
    const page = Math.max(1, Number(q?.page) || 1);
    const size = Math.min(Math.max(Number(q?.size) || 20, 1), 200);
    const where = ['c.is_deleted=0', 'c.store_id IN (0,?)'];
    const args: any[] = [storeId];
    if (kw) { where.push('(c.name LIKE ? OR c.code=? OR c.phone=?)'); args.push(`%${kw}%`, kw, kw); }
    const onlyDebt = String(q?.onlyDebt || '') === '1';
    if (onlyDebt) where.push('c.credit_balance > 0');

    const total = Number((await this.db.one<any>(
      `SELECT COUNT(*) n FROM wholesale_customer c WHERE ${where.join(' AND ')}`, args,
    ))?.n || 0);
    const rows = await this.db.query<any[]>(
      `SELECT c.id, c.name, c.code, c.phone, c.level, c.credit_limit, c.credit_balance,
              COALESCE(l.name, c.level, '') level_name
       FROM wholesale_customer c LEFT JOIN wholesale_level l ON l.id=c.level_id
       WHERE ${where.join(' AND ')}
       ORDER BY c.credit_balance DESC, c.id ASC LIMIT ${size} OFFSET ${(page - 1) * size}`,
      args,
    );
    const stat = await this.db.one<any>(
      `SELECT COALESCE(SUM(credit_balance),0) debt, COALESCE(SUM(credit_limit),0) quota,
              COALESCE(SUM(CASE WHEN credit_balance>0 THEN 1 ELSE 0 END),0) debtCustomers
       FROM wholesale_customer WHERE is_deleted=0 AND store_id IN (0,?)`, [storeId],
    );
    return {
      list: rows.map((r) => ({
        id: Number(r.id), name: r.name, code: r.code || '', phone: r.phone || '',
        levelName: r.level_name || '',
        creditLimit: Number(r.credit_limit || 0),
        creditBalance: Number(r.credit_balance || 0),
        creditAvailable: Math.round((Number(r.credit_limit || 0) - Number(r.credit_balance || 0)) * 100) / 100,
      })),
      total,
      summary: {
        debt: Number(stat?.debt || 0), quota: Number(stat?.quota || 0),
        debtCustomers: Number(stat?.debtCustomers || 0),
      },
    };
  }

  /** 应收台账（对账单）：某客户每一笔挂账/还款/退货冲减，带结余 */
  async creditLedger(q: any) {
    const customerId = Number(q?.customerId) || 0;
    if (!customerId) throw new BizException(Code.PARAM_ERROR, '请先选批发客户');
    const page = Math.max(1, Number(q?.page) || 1);
    const size = Math.min(Math.max(Number(q?.size) || 20, 1), 200);
    const cust = await this.assertCustomer(customerId);

    const total = Number((await this.db.one<any>(
      'SELECT COUNT(*) n FROM wholesale_credit_ledger WHERE customer_id=?', [customerId],
    ))?.n || 0);
    const rows = await this.db.query<any[]>(
      `SELECT * FROM wholesale_credit_ledger WHERE customer_id=?
       ORDER BY id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, [customerId],
    );
    return {
      customerId, customerName: cust.name,
      creditLimit: Number(cust.credit_limit || 0),
      creditBalance: Number(cust.credit_balance || 0),
      list: rows.map((r) => ({
        id: Number(r.id), bizType: Number(r.biz_type),
        bizTypeText: CREDIT_BIZ_TEXT[Number(r.biz_type)] || '',
        billNo: r.bill_no || '', amount: Number(r.amount), balance: Number(r.balance),
        remark: r.remark || '', operator: r.operator || '', createdAt: r.created_at,
      })),
      total,
    };
  }

  /**
   * 还款登记（四件套里的「还款」）。
   * 直接冲减客户应收，写台账与还款单；金额不能超过当前应收（多收的应该是预收款，走客户余额，
   * 这里先卡住，避免把应收做成负数看不出问题）。
   */
  async createRepay(body: any) {
    const storeId = currentStoreId();
    const customerId = Number(body?.customerId) || 0;
    const amount = Math.round((Number(body?.amount) || 0) * 100) / 100;
    const payMethod = String(body?.payMethod || '现金').slice(0, 30);
    if (!customerId) throw new BizException(Code.PARAM_ERROR, '请先选批发客户');
    if (!(amount > 0)) throw new BizException(Code.PARAM_ERROR, '还款金额必须大于 0');
    const cust = await this.assertCustomer(customerId);
    const debt = Number(cust.credit_balance || 0);
    if (debt <= 0) throw new BizException(Code.PARAM_ERROR, '这个客户当前没有欠款，不用还款');
    if (amount > debt + 0.001) throw new BizException(Code.PARAM_ERROR, `还款金额不能超过当前应收 ${debt.toFixed(2)}`);

    const repayNo = this.seq.orderNo(storeId, 'HK');
    const out = await this.db.transaction(async (tx) => {
      const r = await this.writeCreditLedger(tx, {
        storeId, customerId, bizType: 2, billNo: repayNo,
        amount: -amount, remark: body?.remark || '客户还款', operator: this.operatorName(),
      });
      await tx.insert('wholesale_credit_repay', {
        store_id: storeId, repay_no: repayNo, customer_id: customerId,
        amount: amount.toFixed(2), pay_method: payMethod,
        before_balance: r.before.toFixed(2), after_balance: r.after.toFixed(2),
        remark: body?.remark || '', operator: this.operatorName(),
        status: 1, created_at: new Date(),
      });
      return r;
    });
    return { repayNo, before: out.before, after: out.after };
  }

  /** 还款记录列表 */
  async repays(q: any) {
    const storeId = currentStoreId();
    const page = Math.max(1, Number(q?.page) || 1);
    const size = Math.min(Math.max(Number(q?.size) || 20, 1), 200);
    const where = ['r.store_id IN (0,?)'];
    const args: any[] = [storeId];
    const customerId = Number(q?.customerId) || 0;
    if (customerId) { where.push('r.customer_id=?'); args.push(customerId); }
    const kw = String(q?.keyword || '').trim();
    if (kw) { where.push('(r.repay_no LIKE ? OR c.name LIKE ?)'); args.push(`%${kw}%`, `%${kw}%`); }
    const total = Number((await this.db.one<any>(
      `SELECT COUNT(*) n FROM wholesale_credit_repay r LEFT JOIN wholesale_customer c ON c.id=r.customer_id
       WHERE ${where.join(' AND ')}`, args,
    ))?.n || 0);
    const rows = await this.db.query<any[]>(
      `SELECT r.*, c.name customer_name FROM wholesale_credit_repay r
       LEFT JOIN wholesale_customer c ON c.id=r.customer_id
       WHERE ${where.join(' AND ')} ORDER BY r.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`,
      args,
    );
    return {
      list: rows.map((r) => ({
        id: Number(r.id), repayNo: r.repay_no, customerId: Number(r.customer_id),
        customerName: r.customer_name || '', amount: Number(r.amount), payMethod: r.pay_method || '',
        beforeBalance: Number(r.before_balance), afterBalance: Number(r.after_balance),
        remark: r.remark || '', operator: r.operator || '', status: Number(r.status),
        createdAt: r.created_at,
      })),
      total,
    };
  }
}


