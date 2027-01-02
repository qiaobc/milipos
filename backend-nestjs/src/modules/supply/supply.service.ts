import { Injectable, OnModuleInit } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService, DbLike } from '../../infra/db';
import { CacheService } from '../../infra/cache';
import { SequenceService } from '../../infra/sequence';
import { currentStoreId, currentUser, requirePerm, assertStoreAccess } from '../../common/context';
import { BizException, Code } from '../../common/result';
import { assertStoreInout } from '../../common/store-policy';
import { splitQty, toBaseQty } from '../../infra/package.util';
import { BatchService } from './batch.service';
import { CodeService } from '../../infra/code';
import { addSettleLedger } from '../../common/settle-ledger';
import { addDaysYmd, todayYmd, ymd, ymdhms } from '../../common/datetime';

const PURCHASE_STATUS_TEXT = ['未知', '待入库', '部分入库', '已入库', '已取消'];
const STOCK_CHANGE_TEXT = [
  '未知', '采购入库', '采购退货', '销售出库', '销售退单', '其他入库',
  '其他出库', '报损', '转仓出', '转仓入', '成本调价', '盘盈盘亏',
];
// 日期口径统一走 common/datetime（1.37.0）：本文件原来的 localDate / todayLocal /
// addDaysLocal / localDateTime 四份实现已删除，避免又出现一套「截出英文日期」的写法。

/** 进销存基础闭环：供应商档案 → 采购订单 → 采购入库 → 库存台账/流水/预警 */
@Injectable()
export class SupplyService implements OnModuleInit {
  constructor(
    private db: DbService,
    private cache: CacheService,
    private seq: SequenceService,
    private codes: CodeService,
    // 批次核心（1.46.0）：入库落批、出库先进先出扣批
    private batch: BatchService,
  ) {}

  /** 进销存日结定时器（每 30 分钟看一眼「昨天」，跨天没结过就补结） */
  private summaryTimer?: ReturnType<typeof setInterval>;

  /**
   * 进销存日报的日结与懒生成。
   * 背景：日报只读 rpt_inventory_summary 快照，原来只有人工点「重算汇总」才写，
   *       日常开单不写，导致当天明明有销售、日报却一片空白（2026-12-28 反馈）。
   * 现在两条路兜住：
   *   1) 打开日报查今天时，若今天还没有快照、当天又有已审核的库存变动，就地补算一次；
   *   2) 后台每 30 分钟看一眼「昨天」，跨天没结过就补结，机器通宵开着也自然有日结。
   * 只补今天和昨天：更早的日子用「当前库存」倒推期初会失真，仍由人工点「重算汇总」处理。
   */
  onModuleInit() {
    // 启动 3 分钟后再看一次昨天（升级完当天就能补出昨天的数），之后每 30 分钟一轮
    const t0 = setTimeout(() => void this.closeYesterdayQuietly(), 3 * 60_000);
    (t0 as any).unref?.();
    this.summaryTimer = setInterval(() => void this.closeYesterdayQuietly(), 30 * 60_000);
    (this.summaryTimer as any).unref?.();
  }

  private async closeYesterdayQuietly() {
    try {
      await this.ensureSummaryForDates(0, [addDaysYmd(todayYmd(), -1)]);
    } catch {
      // 日结失败不阻塞其它任务，下一轮再试；日报页打开时还有懒生成兜底
    }
  }

  // ---------------- 供应商档案（1.54.16 已整段迁出） ----------------

  // 原来这里挤着供应商档案、证照资料、维护日志共 400 多行 / 18 个方法，和采购、库存、盘点全在一个类里。
  // 1.54.16 按单一职责拆到 SupplierService（同目录 supplier.service.ts），控制器直接注入它，这里不留委托方法，
  // 免得日后又顺手往上帝类里加东西。找供应商相关逻辑请去 supplier.service.ts。

  // ---------------- 采购订单 ----------------

  async listPurchaseOrders(status?: number, keyword?: string, page = 1, size = 20, audited?: number, pending?: boolean) {
    const storeId = currentStoreId();
    // 总部账号没选门店（storeId=0）＝看全部门店：否则列表恒为空，跟首页卡片数字对不上
    const allStores = !!currentUser().isHeadquarters && !storeId;
    const where = [allStores ? '1=1' : 'po.store_id=?'];
    const params: any[] = allStores ? [] : [storeId];
    if (status != null) { where.push('po.status=?'); params.push(status); }
    // 2026-12-22：首页「待审核·采购订单」按 audited=0 且 status IN (1,2) 统计，
    // 列表要能用同一口径筛（pending=1），否则点进来条数跟卡片数字不一样。
    if (pending) { where.push('po.audited=0 AND po.status IN (1,2)'); }
    if (audited != null) { where.push('po.audited=?'); params.push(Number(audited)); }
    if (keyword) {
      where.push('(po.order_no LIKE ? OR s.name LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`);
    }
    const w = where.join(' AND ');
    const total = (await this.db.one<any>(
      `SELECT COUNT(*) c FROM purchase_order po LEFT JOIN supplier s ON s.id=po.supplier_id WHERE ${w}`, params,
    )).c;
    const rows = await this.db.query<any[]>(
      `SELECT po.*, s.name supplier_name FROM purchase_order po
       LEFT JOIN supplier s ON s.id=po.supplier_id
       WHERE ${w} ORDER BY po.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return {
      records: rows.map((r) => this.purchaseOrderVO(r)),
      total, page, size,
    };
  }

  /**
   * 采购明细换算（一品多包装）：
   * 传了 packageId 时，qty 是「包装数量」、price 是「该包装的进价」，
   * 统一折成最小包装入库：1 箱(24) × 100 元 → 库存 +24、单位成本 4.1667、金额 100。
   */
  private async buildPurchaseLines(items: any[], db: DbLike) {
    const lines: Array<{
      productId: number; qty: Decimal; price: Decimal; amount: Decimal;
      packageId: number | null; packageName: string | null; packageFactor: number; qtyPkg: Decimal | null;
      salePrice: number; memberPrice: number; attrFresh: boolean;
      // 称重类商品（散称米、散称肉等没勾「生鲜」的）也要走皮重扣减，所以把这两个口径一起带出来
      isWeigh: boolean; priceType: number;
    }> = [];
    let totalQty = new Decimal(0);
    let totalAmount = new Decimal(0);
    for (const it of items) {
      const productId = Number(it.productId);
      const product = await db.one<any>(
        'SELECT id, sale_price, member_price, attr_fresh, cost_price, is_weigh, price_type FROM product WHERE id=? AND is_deleted=0', [productId],
      );
      if (!product) throw new BizException(Code.PRODUCT_NOT_FOUND, `商品 ${productId} 不存在`);
      const inputQty = new Decimal(it.qty ?? 0);
      if (inputQty.lte(0)) throw new BizException(Code.PARAM_ERROR, '采购数量必须大于 0');
      const priceInput = new Decimal(it.price ?? 0);
      if (priceInput.lt(0)) throw new BizException(Code.PARAM_ERROR, '进价不能为负数');
      // 用户详细信息里的「进价调高比例」：以商品当前成本价为基准，超管不限
      {
        const me = currentUser();
        const baseCost = Number(product.cost_price ?? 0);
        const isFresh = Number(product.attr_fresh ?? 0) === 1;
        if (!me.isSuper && baseCost > 0 && priceInput.gt(0)) {
          const limit = Math.max(0, Number(isFresh ? me.freshPriceUpLimit : me.purchasePriceUpLimit) || 0);
          const top = baseCost * (1 + limit / 100);
          if (priceInput.toNumber() > top + 0.0001) {
            throw new BizException(Code.PARAM_ERROR,
              `商品 ${productId} 进价 ${priceInput.toFixed(2)} 元超过允许上限 ${top.toFixed(2)} 元（当前成本 ${baseCost.toFixed(2)} 元，${isFresh ? '生鲜' : '标品'}进价调高上限 ${limit}%）`);
          }
        }
      }

      let packageId: number | null = null;
      let packageName: string | null = null;
      let packageFactor = 1;
      let qtyPkg: Decimal | null = null;
      if (it.packageId) {
        const pk = await db.one<any>(
          'SELECT id,name,factor FROM product_package WHERE id=? AND product_id=? AND status=1',
          [Number(it.packageId), productId],
        );
        if (!pk) throw new BizException(Code.PARAM_ERROR, '所选包装不存在或不属于该商品');
        packageId = Number(pk.id);
        packageName = pk.name;
        packageFactor = Number(pk.factor) || 1;
        qtyPkg = inputQty;
      }
      const qty = new Decimal(toBaseQty(inputQty.toNumber(), packageFactor));
      if (qty.lte(0)) throw new BizException(Code.PARAM_ERROR, '折算后的数量必须大于 0');
      // 进价按最小包装落库，金额仍按「录入数量 × 录入价格」，避免几分钱对不上
      const price = packageFactor > 1 ? priceInput.div(packageFactor).toDecimalPlaces(4) : priceInput;
      const amount = inputQty.mul(priceInput).toDecimalPlaces(2);
      lines.push({
        productId, qty, price, amount, packageId, packageName, packageFactor, qtyPkg,
        salePrice: Number(product.sale_price ?? 0), memberPrice: Number(product.member_price ?? 0),
        attrFresh: Number(product.attr_fresh ?? 0) === 1,
        isWeigh: Number(product.is_weigh ?? 0) === 1,
        priceType: Number(product.price_type ?? 1),
      });
      totalQty = totalQty.add(qty);
      totalAmount = totalAmount.add(amount);
    }
    return { lines, totalQty, totalAmount };
  }

  /**
   * 生鲜按净重计：皮重只对「生鲜 / 称重 / 计件」行生效，净重 = 该行库存单位数量 - 皮重。
   * 会直接把这类行的 qty/amount 改成净重口径，返回逐行毛重/皮重/净重供落库与展示。
   * 判定口径与商品档案「允许小数销售」一致（attr_fresh=1 或 is_weigh=1 或 price_type 2/3），
   * 否则散称米、散称肉这种没勾「生鲜」的称重商品录了皮重会被静默忽略，库存多算皮重的量。
   */
  private applyLineTare(lines: any[], items: any[]) {
    const info: Array<{ gross: Decimal; tare: Decimal; net: Decimal }> = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const src: any = items?.[i] ?? {};
      const tare = new Decimal(src?.tareWeight ?? 0);
      if (tare.lt(0)) throw new BizException(Code.PARAM_ERROR, '皮重不能为负数');
      const gross: Decimal = l.qty;
      // 2=称重、3=计件（见 install.sql product.price_type，注释以此为准）
      const isWeighted = l.attrFresh === true || l.isWeigh === true || [2, 3].includes(Number(l.priceType));
      if (!isWeighted || tare.lte(0)) {
        info.push({ gross, tare: new Decimal(0), net: gross });
        continue;
      }
      if (tare.gte(gross)) {
        throw new BizException(Code.PARAM_ERROR, `第 ${i + 1} 行皮重不能大于等于数量，请核对`);
      }
      const net = gross.minus(tare).toDecimalPlaces(3);
      l.qty = net;
      l.amount = net.mul(l.price).toDecimalPlaces(2);
      info.push({ gross, tare, net });
    }
    return info;
  }

  /** 按（净重）行重算合计 */
  private sumLines(lines: any[]) {
    let qty = new Decimal(0);
    let amount = new Decimal(0);
    for (const l of lines) { qty = qty.add(l.qty); amount = amount.add(l.amount); }
    return { qty, amount };
  }

  async createPurchaseOrder(body: any) {
    const storeId = currentStoreId();
    const supplierId = Number(body?.supplierId);
    const supplier = await this.db.one<any>(
      'SELECT id FROM supplier WHERE id=? AND status=1 AND (store_id=? OR store_id=0)', [supplierId, storeId],
    );
    if (!supplier) throw new BizException(Code.PARAM_ERROR, '供应商不存在');
    if (!body?.items?.length) throw new BizException(Code.PARAM_ERROR, '采购明细不能为空');

    const { lines, totalQty, totalAmount } = await this.buildPurchaseLines(body.items, this.db);

    const d = new Date();
    const orderDate = body.orderDate || `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const orderNo = this.seq.orderNo(storeId, 'CG');

    const id = await this.db.transaction(async (tx) => {
      const orderId = await tx.insert('purchase_order', {
        store_id: storeId, order_no: orderNo, supplier_id: supplierId, order_date: orderDate,
        total_qty: totalQty.toString(), total_amount: totalAmount.toString(), received_amount: '0.00',
        status: 1, operator_id: currentUser().userId, remark: body.remark ?? null, created_at: new Date(),
      });
      for (const l of lines) {
        await tx.insert('purchase_order_item', {
          order_id: orderId, store_id: storeId, product_id: l.productId,
          qty: l.qty.toString(), received_qty: '0.000',
          price: l.price.toString(), amount: l.amount.toString(),
          package_id: l.packageId, package_name: l.packageName,
          package_factor: l.packageFactor, qty_pkg: l.qtyPkg ? l.qtyPkg.toString() : null,
        });
      }
      return orderId;
    });
    return this.purchaseOrderDetail(id);
  }

  /** 修改采购订单：仅未审核且未入库的订单可改 */
  async updatePurchaseOrder(id: number, body: any) {
    const storeId = currentStoreId();
    const order = await this.db.one<any>('SELECT * FROM purchase_order WHERE id=? AND store_id=?', [id, storeId]);
    if (!order) throw new BizException(Code.PARAM_ERROR, '采购单不存在');
    if (Number(order.audited) === 1) throw new BizException(Code.FORBIDDEN, '已审核的采购单不能修改');
    if (Number(order.status) !== 1) throw new BizException(Code.FORBIDDEN, '已入库的采购单不能修改');
    const supplierId = Number(body?.supplierId);
    const supplier = await this.db.one<any>(
      'SELECT id FROM supplier WHERE id=? AND status=1 AND (store_id=? OR store_id=0)', [supplierId, storeId],
    );
    if (!supplier) throw new BizException(Code.PARAM_ERROR, '供应商不存在');
    if (!body?.items?.length) throw new BizException(Code.PARAM_ERROR, '采购明细不能为空');

    const { lines, totalQty, totalAmount } = await this.buildPurchaseLines(body.items, this.db);

    await this.db.transaction(async (tx) => {
      await tx.update('purchase_order', id, {
        supplier_id: supplierId, order_date: body.orderDate || order.order_date,
        total_qty: totalQty.toString(), total_amount: totalAmount.toString(), remark: body.remark ?? null,
      });
      await tx.execute('DELETE FROM purchase_order_item WHERE order_id=?', [id]);
      for (const l of lines) {
        await tx.insert('purchase_order_item', {
          order_id: id, store_id: storeId, product_id: l.productId,
          qty: l.qty.toString(), received_qty: '0.000',
          price: l.price.toString(), amount: l.amount.toString(),
          package_id: l.packageId, package_name: l.packageName,
          package_factor: l.packageFactor, qty_pkg: l.qtyPkg ? l.qtyPkg.toString() : null,
        });
      }
    });
    return this.purchaseOrderDetail(id);
  }

  /** 删除采购订单：仅未审核且未入库可删 */
  async deletePurchaseOrder(id: number) {
    const storeId = currentStoreId();
    const order = await this.db.one<any>('SELECT * FROM purchase_order WHERE id=? AND store_id=?', [id, storeId]);
    if (!order) throw new BizException(Code.PARAM_ERROR, '采购单不存在');
    if (Number(order.audited) === 1) throw new BizException(Code.FORBIDDEN, '已审核的采购单不能删除');
    if (Number(order.status) !== 1) throw new BizException(Code.FORBIDDEN, '已入库或已取消的采购单不能删除');
    await this.db.transaction(async (tx) => {
      await tx.execute('DELETE FROM purchase_order_item WHERE order_id=?', [id]);
      await tx.execute('DELETE FROM purchase_order WHERE id=?', [id]);
    });
    return { id };
  }

  /** 审核采购订单：审核后锁定删除/修改，方可入库 */
  async auditPurchaseOrder(id: number, audited: boolean) {
    const storeId = currentStoreId();
    const order = await this.db.one<any>('SELECT * FROM purchase_order WHERE id=? AND store_id=?', [id, storeId]);
    if (!order) throw new BizException(Code.PARAM_ERROR, '采购单不存在');
    if (Number(order.status) === 4) throw new BizException(Code.FORBIDDEN, '已取消的采购单不能审核');
    await this.db.update('purchase_order', id, { audited: audited ? 1 : 0 });
    return { id, audited: !!audited };
  }

  /** 采购入库：支持整单入库与部分入库，库存增加 + 移动加权成本 + 库存流水 */
  async receivePurchaseOrder(id: number, body: any) {
    const storeId = currentStoreId();
    const lockKey = `pos:purchase:lock:${id}`;
    if (!this.cache.tryLock(lockKey, 15000)) {
      throw new BizException(Code.IDEMPOTENT_CONFLICT, '采购单正在入库处理中');
    }
    try {
      return await this.db.transaction(async (tx) => {
        const order = await tx.one<any>(
          'SELECT * FROM purchase_order WHERE id=? AND store_id=?', [id, storeId],
        );
        if (!order) throw new BizException(Code.PARAM_ERROR, '采购单不存在');
        if (order.status === 4) throw new BizException(Code.PARAM_ERROR, '采购单已取消');
        if (order.status === 3) throw new BizException(Code.PARAM_ERROR, '采购单已全部入库，请勿重复操作');

        const orderItems = await tx.query<any[]>(
          'SELECT * FROM purchase_order_item WHERE order_id=? ORDER BY id', [id],
        );
        // 入库可以按包装录：传 packageId + packageQty（1 箱）时，按系数折成最小包装
        const requested: Array<{ orderItemId: number; qty: Decimal; packageName?: string | null; qtyPkg?: Decimal | null }> = [];
        if (body?.items?.length) {
          for (const it of body.items) {
            const orderItemId = Number(it.orderItemId);
            let qty = new Decimal(it.qty ?? 0);
            let qtyPkg: Decimal | null = null;
            let packageName: string | null = null;
            if (it.packageId) {
              const oi = orderItems.find((x) => x.id === orderItemId);
              if (!oi) throw new BizException(Code.PARAM_ERROR, '入库明细不属于该采购单');
              const pk = await tx.one<any>(
                'SELECT id,name,factor FROM product_package WHERE id=? AND product_id=? AND status=1',
                [Number(it.packageId), oi.product_id],
              );
              if (!pk) throw new BizException(Code.PARAM_ERROR, '所选包装不存在或不属于该商品');
              qtyPkg = new Decimal(it.packageQty ?? it.qty ?? 0);
              packageName = pk.name;
              qty = new Decimal(toBaseQty(qtyPkg.toNumber(), Number(pk.factor)));
            }
            requested.push({ orderItemId, qty, packageName, qtyPkg });
          }
        } else {
          for (const i of orderItems) {
            const remain = new Decimal(i.qty).sub(i.received_qty ?? 0);
            if (remain.gt(0)) requested.push({ orderItemId: i.id, qty: remain });
          }
        }
        if (!requested.length) throw new BizException(Code.PARAM_ERROR, '没有可入库的商品');

        const warehouseId = Number(body?.warehouseId) || (await this.defaultWarehouseId(tx, storeId));
        // 校验目标仓库属于本门店（或总部仓），避免把货入到别的门店仓
        const wh = await tx.one<any>('SELECT id, store_id FROM warehouse WHERE id=? AND is_deleted=0', [warehouseId]);
        if (!wh) throw new BizException(Code.PARAM_ERROR, '入库仓库不存在');
        if (Number(wh.store_id) !== 0 && Number(wh.store_id) !== storeId) {
          throw new BizException(Code.FORBIDDEN, '入库仓库不属于当前门店');
        }
        await this.assertWarehouseUnlocked(tx, storeId, warehouseId);
        let totalQty = new Decimal(0);
        let totalAmount = new Decimal(0);
        const flowItems: any[] = [];

        for (const req of requested) {
          const oi = orderItems.find((i) => i.id === req.orderItemId);
          if (!oi) throw new BizException(Code.PARAM_ERROR, '入库明细不属于该采购单');
          if (req.qty.lte(0)) throw new BizException(Code.PARAM_ERROR, '入库数量必须大于 0');
          const remain = new Decimal(oi.qty).sub(oi.received_qty ?? 0);
          if (req.qty.gt(remain)) throw new BizException(Code.PARAM_ERROR, `入库数量不能超过剩余 ${remain.toString()}件`);

          const price = new Decimal(oi.price);
          const amount = req.qty.mul(price).toDecimalPlaces(2);
          await tx.update('purchase_order_item', oi.id, {
            received_qty: remain.sub(req.qty).lte(0)
              ? oi.qty.toString()
              : new Decimal(oi.received_qty ?? 0).add(req.qty).toString(),
          });
          await this.applyStockChange(tx, storeId, warehouseId, oi.product_id, req.qty, price);

          totalQty = totalQty.add(req.qty);
          totalAmount = totalAmount.add(amount);
          flowItems.push({
            product_id: oi.product_id, qty: req.qty.toString(),
            cost_price: price.toString(), amount: amount.toString(), batch_no: null,
            package_name: req.packageName ?? null,
            qty_pkg: req.qtyPkg ? req.qtyPkg.toString() : null,
          });
        }

        const changeId = await tx.insert('stock_change_order', {
          store_id: storeId, change_no: this.seq.orderNo(storeId, 'RK'), type: 1,
          warehouse_id: warehouseId, related_no: order.order_no,
          total_qty: totalQty.toString(), total_amount: totalAmount.toString(),
          status: 2, operator_id: currentUser().userId, remark: body?.remark ?? '采购入库',
          created_at: new Date(),
        });
        for (const item of flowItems) {
          await tx.insert('stock_change_item', { ...item, change_id: changeId, store_id: storeId });
        }

        const allReceived = (await tx.query<any[]>(
          `SELECT COUNT(*) c FROM purchase_order_item
           WHERE order_id=? AND received_qty < qty`, [id],
        ))[0].c === 0;
        const receivedAmount = new Decimal(order.received_amount ?? 0).add(totalAmount);
        await tx.update('purchase_order', id, {
          received_amount: receivedAmount.toString(),
          status: allReceived ? 3 : 2,
        });

        // 采购入库必须登记应付账（change_type=1 应付增加），
        // 否则供应商往来账恒为负数，结算单无法核对。
        if (totalAmount.gt(0)) {
          await this.applySettleLedger(
            tx, storeId, 1, Number(order.supplier_id), 1, totalAmount, order.order_no, '采购入库',
          );
        }
        return this.purchaseOrderDetail(id, tx);
      });
    } finally {
      this.cache.unlock(lockKey);
    }
  }

  // ---------------- 库存查询 ----------------

  async listInventory(f: any = {}, page = 1, size = 100) {
    const user = currentUser();
    // 总部未选门店（storeId=0）＝看全部门店库存，否则台账恒为空（跟首页数字对不上）
    const storeId = user.isHeadquarters
      ? (Number(f.storeId) > 0 ? Number(f.storeId) : 0)
      : currentStoreId();
    const where = ['p.is_deleted=0'];
    const params: any[] = [];
    if (storeId > 0) { where.push('i.store_id=?'); params.push(storeId); }
    if (Number(f.warehouseId) > 0) { where.push('i.warehouse_id=?'); params.push(Number(f.warehouseId)); }
    if (Number(f.categoryId) > 0) {
      const ids = await this.categoryDescendants(Number(f.categoryId));
      where.push('p.category_id IN (?)'); params.push(ids);
    }
    if (Number(f.brandId) > 0) { where.push('p.brand_id=?'); params.push(Number(f.brandId)); }
    if (f.sku) { where.push('p.sku LIKE ?'); params.push(`%${f.sku}%`); }
    if (f.barcode) { where.push('p.barcode LIKE ?'); params.push(`%${f.barcode}%`); }
    if (f.name) { where.push('p.name LIKE ?'); params.push(`%${f.name}%`); }
    if (Number(f.productStatus) > 0) { where.push('p.status=?'); params.push(Number(f.productStatus)); }
    const keyword = f.keyword;
    if (keyword) {
      where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
    }
    const onlyAlert = f.onlyAlert === true || f.onlyAlert === 'true' || f.onlyAlert === '1' || Number(f.qtyStatus) === 2;
    if (onlyAlert) where.push('i.available_quantity<=i.safety_stock AND i.available_quantity>0');
    if (Number(f.qtyStatus) === 1) where.push('i.available_quantity>i.safety_stock');
    if (Number(f.qtyStatus) === 3) where.push('i.available_quantity<=0');
    if (f.qtyOp && f.qtyVal !== undefined && f.qtyVal !== null && String(f.qtyVal) !== '' && !Number.isNaN(Number(f.qtyVal))) {
      const op = ({ eq: '=', gt: '>', lt: '<', gte: '>=', lte: '<=' } as any)[String(f.qtyOp)] ?? '=';
      where.push(`i.quantity ${op} ?`); params.push(Number(f.qtyVal));
    }
    const w = where.join(' AND ');
    const from = 'FROM inventory i LEFT JOIN product p ON p.id=i.product_id LEFT JOIN warehouse w ON w.id=i.warehouse_id';
    const total = (await this.db.one<any>(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT i.*, p.name product_name, p.sku, p.barcode, w.name warehouse_name ${from}
       WHERE ${w} ORDER BY (i.available_quantity<=i.safety_stock) DESC, i.id LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    // 一品多包装：一次查出本页商品的所有包装，用于「1箱 2瓶」这种组拆显示
    const pids = [...new Set(rows.map((r) => Number(r.product_id)))];
    const pkgMap = new Map<number, any[]>();
    if (pids.length) {
      const pkgs = await this.db.query<any[]>(
        `SELECT product_id,name,factor,is_base FROM product_package
         WHERE status=1 AND product_id IN (?) ORDER BY product_id, sort, id`, [pids],
      );
      for (const p of pkgs) {
        const k = Number(p.product_id);
        if (!pkgMap.has(k)) pkgMap.set(k, []);
        pkgMap.get(k)!.push(p);
      }
    }
    return {
      records: rows.map((r) => {
        const pkgs = pkgMap.get(Number(r.product_id)) ?? [];
        return {
          id: r.id, storeId: r.store_id, warehouseId: r.warehouse_id,
          warehouseName: r.warehouse_name ?? '默认仓', productId: r.product_id,
          productName: r.product_name ?? `#${r.product_id}`, sku: r.sku ?? undefined,
          barcode: r.barcode ?? undefined,
          quantity: Number(r.quantity), lockedQuantity: Number(r.locked_quantity ?? 0),
          availableQuantity: Number(r.available_quantity),
          costPrice: Number(r.cost_price ?? 0), safetyStock: Number(r.safety_stock ?? 0),
          maxStock: r.max_stock != null ? Number(r.max_stock) : undefined,
          status: this.stockStatus(r),
          // 多包装：有无包装、最小包装名、组拆文本（26 瓶 → 1箱 2瓶）
          packages: pkgs.map((p) => ({ name: p.name, factor: Number(p.factor), isBase: Number(p.is_base) === 1 })),
          baseUnit: pkgs.find((p) => Number(p.is_base) === 1)?.name ?? '',
          packageText: pkgs.length ? splitQty(r.quantity, pkgs) : '',
          availableText: pkgs.length ? splitQty(r.available_quantity, pkgs) : '',
        };
      }),
      total, page, size,
    };
  }

  /**
   * 批次结存查询（1.46.0）：给库存页/商品档案的「批次」小窗用。
   * 只读，不改账；默认只列还有结存的批次，按入库时间（先进先出顺序）排。
   */
  async listBatches(f: any = {}) {
    const user = currentUser();
    // 与库存查询同口径：总部未选门店＝看全部，门店账号只能看自己门店
    const storeId = user.isHeadquarters
      ? (Number(f.storeId) > 0 ? Number(f.storeId) : 0)
      : currentStoreId();
    return this.batch.list(this.db, {
      storeId: storeId || undefined,
      warehouseId: Number(f.warehouseId) > 0 ? Number(f.warehouseId) : undefined,
      productId: Number(f.productId) > 0 ? Number(f.productId) : undefined,
      keyword: f.keyword ? String(f.keyword).trim() : undefined,
      onlyStock: f.onlyStock === undefined ? true : String(f.onlyStock) !== '0',
      limit: Number(f.limit) > 0 ? Number(f.limit) : 200,
    });
  }

  /**
   * 库存台账 · 按日期区间统计进销存（期初 / 入库 / 出库 / 期末）。
   *
   * 台账没有每日快照表，用「当前库存倒推」：
   *   期末 = 当前库存 - Σ(区间结束之后的净变动)
   *   期初 = 期末 - 本期入 + 本期出
   * 只要 inventory 是准的，任意区间都能算出来。
   *
   * 数量一律取绝对值，方向由单据类型决定：
   *   入 = 1 采购入库 / 4 销售退单 / 5 其他入库 / 9 转仓入
   *   出 = 2 采购退货 / 3 销售出库 / 6 其他出库 / 7 报损 / 8 转仓出
   *   11 盘盈盘亏的明细数量不存正负，靠单号判定：PDX 是反审核回滚（出），PD 是审核（入）
   */
  async inventoryLedger(f: any = {}, page = 1, size = 20) {
    const user = currentUser();
    // 总部未选门店（storeId=0）＝看全部门店台账
    const storeId = user.isHeadquarters
      ? (Number(f.storeId) > 0 ? Number(f.storeId) : 0)
      : currentStoreId();

    const isDate = (s: any) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
    const today = todayYmd();
    const monthStart = today.slice(0, 8) + '01';
    let from = isDate(f.from) ? String(f.from) : monthStart;
    let to = isDate(f.to) ? String(f.to) : today;
    if (from > to) [from, to] = [to, from];

    const warehouseId = Number(f.warehouseId) > 0 ? Number(f.warehouseId) : 0;

    const where = ['p.is_deleted=0', storeId > 0 ? 'p.store_id IN (0,?)' : '1=1'];
    const params: any[] = storeId > 0 ? [storeId] : [];
    if (Number(f.categoryId) > 0) {
      const ids = await this.categoryDescendants(Number(f.categoryId));
      where.push('p.category_id IN (?)');
      params.push(ids);
    }
    if (Number(f.brandId) > 0) { where.push('p.brand_id=?'); params.push(Number(f.brandId)); }
    if (f.sku) { where.push('p.sku LIKE ?'); params.push(`%${f.sku}%`); }
    if (f.barcode) { where.push('p.barcode LIKE ?'); params.push(`%${f.barcode}%`); }
    if (f.name) { where.push('p.name LIKE ?'); params.push(`%${f.name}%`); }
    if (f.keyword) {
      where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?)');
      const k = `%${f.keyword}%`;
      params.push(k, k, k);
    }

    const invWhere = storeId > 0 ? ['store_id=?'] : ['1=1'];
    const invParams: any[] = storeId > 0 ? [storeId] : [];
    if (warehouseId) { invWhere.push('warehouse_id=?'); invParams.push(warehouseId); }

    const flowWhere = ['o.status=2'];
    const flowParams: any[] = [];
    if (storeId > 0) { flowWhere.push('o.store_id=?'); flowParams.push(storeId); }
    if (warehouseId) { flowWhere.push('o.warehouse_id=?'); flowParams.push(warehouseId); }

    const sql = `
      SELECT p.id productId, p.name, p.sku, p.barcode, u.name unitName,
             pc.name categoryName, bd.name brandName, p.spec,
             COALESCE(inv.qty,0) curQty, COALESCE(inv.amt,0) curAmt,
             COALESCE(mv.inQty,0) inQty, COALESCE(mv.outQty,0) outQty,
             COALESCE(mv.inAmount,0) inAmount, COALESCE(mv.outAmount,0) outAmount,
             COALESCE(mv.netAfter,0) netAfter,
             COALESCE(mv.inPurchase,0) inPurchase, COALESCE(mv.inRefund,0) inRefund,
             COALESCE(mv.inOther,0) inOther, COALESCE(mv.inTransfer,0) inTransfer,
             COALESCE(mv.inCheck,0) inCheck,
             COALESCE(mv.outPurchase,0) outPurchase, COALESCE(mv.outSale,0) outSale,
             COALESCE(mv.outOther,0) outOther, COALESCE(mv.outDamage,0) outDamage,
             COALESCE(mv.outTransfer,0) outTransfer, COALESCE(mv.outCheck,0) outCheck
      FROM product p
      LEFT JOIN product_unit u ON u.id=p.unit_id
      LEFT JOIN product_category pc ON pc.id=p.category_id
      LEFT JOIN brand bd ON bd.id=p.brand_id
      LEFT JOIN (
        SELECT product_id, SUM(quantity) qty, SUM(quantity*cost_price) amt
        FROM inventory WHERE ${invWhere.join(' AND ')} GROUP BY product_id
      ) inv ON inv.product_id=p.id
      LEFT JOIN (
        SELECT product_id,
               SUM(CASE WHEN inP=1 AND dir=1  THEN qty ELSE 0 END) inQty,
               SUM(CASE WHEN inP=1 AND dir=-1 THEN qty ELSE 0 END) outQty,
               SUM(CASE WHEN inP=1 AND dir=1  THEN amt ELSE 0 END) inAmount,
               SUM(CASE WHEN inP=1 AND dir=-1 THEN amt ELSE 0 END) outAmount,
               SUM(CASE WHEN aftP=1 THEN dir*qty ELSE 0 END) netAfter,
               SUM(CASE WHEN inP=1 AND tcode=1 THEN qty ELSE 0 END) inPurchase,
               SUM(CASE WHEN inP=1 AND tcode=4 THEN qty ELSE 0 END) inRefund,
               SUM(CASE WHEN inP=1 AND tcode=5 THEN qty ELSE 0 END) inOther,
               SUM(CASE WHEN inP=1 AND tcode=9 THEN qty ELSE 0 END) inTransfer,
               SUM(CASE WHEN inP=1 AND tcode=11 AND dir=1 THEN qty ELSE 0 END) inCheck,
               SUM(CASE WHEN inP=1 AND tcode=2 THEN qty ELSE 0 END) outPurchase,
               SUM(CASE WHEN inP=1 AND tcode=3 THEN qty ELSE 0 END) outSale,
               SUM(CASE WHEN inP=1 AND tcode=6 THEN qty ELSE 0 END) outOther,
               SUM(CASE WHEN inP=1 AND tcode=7 THEN qty ELSE 0 END) outDamage,
               SUM(CASE WHEN inP=1 AND tcode=8 THEN qty ELSE 0 END) outTransfer,
               SUM(CASE WHEN inP=1 AND tcode=11 AND dir=-1 THEN qty ELSE 0 END) outCheck
        FROM (
          SELECT i.product_id, ABS(i.qty) qty, ABS(i.amount) amt, o.type tcode,
                 CASE WHEN o.type IN (1,4,5,9) THEN 1
                      WHEN o.type IN (2,3,6,7,8) THEN -1
                      WHEN o.type=11 AND o.change_no LIKE 'PDX%' THEN -1
                      WHEN o.type=11 THEN 1
                      ELSE 0 END dir,
                 CASE WHEN o.created_at>=? AND o.created_at<DATE_ADD(?, INTERVAL 1 DAY) THEN 1 ELSE 0 END inP,
                 CASE WHEN o.created_at>=DATE_ADD(?, INTERVAL 1 DAY) THEN 1 ELSE 0 END aftP
          FROM stock_change_item i JOIN stock_change_order o ON o.id=i.change_id
          WHERE ${flowWhere.join(' AND ')}
        ) x GROUP BY product_id
      ) mv ON mv.product_id=p.id
      WHERE ${where.join(' AND ')}`;

    // 参数顺序必须与 SQL 里的占位符顺序一致：库存子查询 → 流水子查询 → 商品条件
    const rows = await this.db.query<any[]>(sql, [
      ...invParams, from, to, to, ...flowParams, ...params,
    ]);

    const n = (v: any) => {
      const x = Number(v ?? 0);
      return Number.isFinite(x) ? x : 0;
    };
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    const r2 = (v: number) => Math.round(v * 100) / 100;

    const list = rows
      .map((r) => {
        const curQty = n(r.curQty);
        const curAmt = n(r.curAmt);
        const inQty = n(r.inQty);
        const outQty = n(r.outQty);
        const endQty = r3(curQty - n(r.netAfter));
        const beginQty = r3(endQty - inQty + outQty);
        const costPrice = curQty > 0 ? r2(curAmt / curQty) : 0;
        const endAmount = r2(endQty * costPrice);
        const inAmount = r2(n(r.inAmount));
        const outAmount = r2(n(r.outAmount));
        return {
          productId: Number(r.productId),
          name: r.name,
          sku: r.sku ?? '',
          barcode: r.barcode ?? '',
          unit: r.unitName ?? '',
          categoryName: r.categoryName ?? '',
          brandName: r.brandName ?? '',
          spec: r.spec ?? '',
          costPrice,
          beginQty, inQty: r3(inQty), outQty: r3(outQty), endQty,
          inAmount, outAmount, endAmount,
          beginAmount: r2(endAmount - inAmount + outAmount),
          inDetail: {
            purchase: r3(n(r.inPurchase)), refund: r3(n(r.inRefund)),
            other: r3(n(r.inOther)), transfer: r3(n(r.inTransfer)), check: r3(n(r.inCheck)),
          },
          outDetail: {
            purchase: r3(n(r.outPurchase)), sale: r3(n(r.outSale)), other: r3(n(r.outOther)),
            damage: r3(n(r.outDamage)), transfer: r3(n(r.outTransfer)), check: r3(n(r.outCheck)),
          },
        };
      })
      // 从没入过库、区间内也没动过的商品不上版面（几千个档案商品会淹没结果）
      .filter((r) => r.inQty !== 0 || r.outQty !== 0 || r.endQty !== 0 || r.beginQty !== 0);

    const totals = list.reduce(
      (a, r) => ({
        beginQty: r3(a.beginQty + r.beginQty),
        inQty: r3(a.inQty + r.inQty),
        outQty: r3(a.outQty + r.outQty),
        endQty: r3(a.endQty + r.endQty),
        beginAmount: r2(a.beginAmount + r.beginAmount),
        inAmount: r2(a.inAmount + r.inAmount),
        outAmount: r2(a.outAmount + r.outAmount),
        endAmount: r2(a.endAmount + r.endAmount),
        productCount: a.productCount + 1,
      }),
      { beginQty: 0, inQty: 0, outQty: 0, endQty: 0, beginAmount: 0, inAmount: 0, outAmount: 0, endAmount: 0, productCount: 0 },
    );

    const sumBy = (fn: (r: any) => number) => r3(list.reduce((s, r) => s + fn(r), 0));
    const inBreakdown = [
      { key: 'purchase', text: '采购入库', qty: sumBy((r) => r.inDetail.purchase) },
      { key: 'refund', text: '销售退单', qty: sumBy((r) => r.inDetail.refund) },
      { key: 'other', text: '其他入库', qty: sumBy((r) => r.inDetail.other) },
      { key: 'transfer', text: '转仓入', qty: sumBy((r) => r.inDetail.transfer) },
      { key: 'check', text: '盘盈', qty: sumBy((r) => r.inDetail.check) },
    ].filter((x) => x.qty !== 0);
    const outBreakdown = [
      { key: 'sale', text: '销售出库', qty: sumBy((r) => r.outDetail.sale) },
      { key: 'purchase', text: '采购退货', qty: sumBy((r) => r.outDetail.purchase) },
      { key: 'other', text: '其他出库', qty: sumBy((r) => r.outDetail.other) },
      { key: 'damage', text: '报损', qty: sumBy((r) => r.outDetail.damage) },
      { key: 'transfer', text: '转仓出', qty: sumBy((r) => r.outDetail.transfer) },
      { key: 'check', text: '盘亏', qty: sumBy((r) => r.outDetail.check) },
    ].filter((x) => x.qty !== 0);

    const safeSize = Math.min(Math.max(Number(size) || 20, 1), 200);
    const safePage = Math.max(Number(page) || 1, 1);
    return {
      from, to,
      totals,
      inBreakdown, outBreakdown,
      records: list.slice((safePage - 1) * safeSize, safePage * safeSize),
      total: list.length,
      page: safePage, size: safeSize,
    };
  }

  /** 类别自身 + 全部子孙类别 id（库存查询按一级/二级类别筛商品时用） */
  private async categoryDescendants(categoryId: number): Promise<number[]> {
    const rows = await this.db.query<any[]>(
      'SELECT id, parent_id FROM product_category WHERE is_deleted=0',
    );
    const ids = [categoryId];
    const walk = (pid: number) => {
      rows.filter((r) => Number(r.parent_id || 0) === pid).forEach((r) => {
        const id = Number(r.id);
        if (!ids.includes(id)) { ids.push(id); walk(id); }
      });
    };
    walk(categoryId);
    return ids;
  }

  /**
   * 库存查询：按「门店 + 仓库 + 商品」逐行列出。
   * 同一商品在不同门店/仓库的库存是分开记账的，这里不做汇总合并，
   * 另外附上「该商品在本次查询范围内的合计库存」，方便一眼看出各店差异。
   * 总部账号可查全部或指定门店，门店账号只能查本店。
   */
  async searchInventory(f: any = {}, page = 1, size = 20) {
    const user = currentUser();
    const where: string[] = ['p.is_deleted=0'];
    const params: any[] = [];

    if (!user.isHeadquarters) {
      where.push('i.store_id=?');
      params.push(Number(user.storeId ?? 0));
    } else if (Number(f.storeId) > 0) {
      where.push('i.store_id=?');
      params.push(Number(f.storeId));
    }
    if (Number(f.warehouseId) > 0) { where.push('i.warehouse_id=?'); params.push(Number(f.warehouseId)); }
    if (f.sku) { where.push('p.sku LIKE ?'); params.push(`%${f.sku}%`); }
    if (f.barcode) { where.push('p.barcode LIKE ?'); params.push(`%${f.barcode}%`); }
    if (f.name) { where.push('p.name LIKE ?'); params.push(`%${f.name}%`); }
    if (f.keyword) {
      where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?)');
      params.push(`%${f.keyword}%`, `%${f.keyword}%`, `%${f.keyword}%`);
    }
    if (Number(f.categoryId) > 0) {
      const ids = await this.categoryDescendants(Number(f.categoryId));
      where.push(`p.category_id IN (${ids.map(() => '?').join(',')})`);
      params.push(...ids);
    }
    if (Number(f.brandId) > 0) { where.push('p.brand_id=?'); params.push(Number(f.brandId)); }
    if (Number(f.supplierId) > 0) { where.push('p.supplier_id=?'); params.push(Number(f.supplierId)); }
    if (f.productStatus !== undefined && f.productStatus !== '' && f.productStatus != null) {
      where.push('p.status=?'); params.push(Number(f.productStatus));
    }
    const qtyVal = f.qtyVal == null || f.qtyVal === '' ? null : Number(f.qtyVal);
    if (qtyVal != null && Number.isFinite(qtyVal)) {
      const opMap: Record<string, string> = { eq: '=', gt: '>', lt: '<', gte: '>=', lte: '<=' };
      where.push(`i.quantity ${opMap[String(f.qtyOp || 'eq')] || '='} ?`);
      params.push(qtyVal);
    }

    const w = where.join(' AND ');
    const from = `FROM inventory i
       JOIN product p ON p.id=i.product_id
       LEFT JOIN store s ON s.id=i.store_id
       LEFT JOIN warehouse w ON w.id=i.warehouse_id`;
    const orderBy = String(f.orderBy || 'product') === 'store'
      ? 'i.store_id, i.warehouse_id, p.sku, i.id'
      : 'p.sku, i.store_id, i.warehouse_id, i.id';
    const total = (await this.db.one<any>(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT i.id, i.store_id, s.code store_code, s.name store_name,
              i.warehouse_id, w.name warehouse_name, w.code warehouse_code,
              i.product_id, p.sku, p.barcode, p.name product_name, p.spec, p.status product_status,
              p.sale_price, p.member_price, p.cost_price product_cost,
              i.quantity, i.available_quantity, i.locked_quantity, i.safety_stock, i.cost_price inventory_cost,
              u.name unit_name, c.code category_code, c.name category_name,
              b.name brand_name, sp.name supplier_name, sp.code supplier_code
       ${from}
       LEFT JOIN product_unit u ON u.id=p.unit_id
       LEFT JOIN product_category c ON c.id=p.category_id
       LEFT JOIN brand b ON b.id=p.brand_id
       LEFT JOIN supplier sp ON sp.id=p.supplier_id
       WHERE ${w}
       ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );

    // 同一商品在查询范围内的合计库存（各门店/仓库加总），用于一眼看出分布
    const pids = [...new Set(rows.map((r) => Number(r.product_id)))];
    const totals = new Map<number, number>();
    if (pids.length) {
      const agg = await this.db.query<any[]>(
        `SELECT i.product_id, SUM(i.quantity) q ${from} WHERE ${w} AND i.product_id IN (?)
         GROUP BY i.product_id`, [...params, pids],
      );
      agg.forEach((a) => totals.set(Number(a.product_id), Number(a.q || 0)));
    }

    // 一品多包装：库存数量按「1箱 2瓶」展示
    const pkgMap = new Map<number, any[]>();
    if (pids.length) {
      const pkgs = await this.db.query<any[]>(
        `SELECT product_id,name,factor,is_base FROM product_package
         WHERE status=1 AND product_id IN (?) ORDER BY product_id, sort, id`, [pids],
      );
      for (const p of pkgs) {
        const k = Number(p.product_id);
        if (!pkgMap.has(k)) pkgMap.set(k, []);
        pkgMap.get(k)!.push(p);
      }
    }

    const sum = await this.db.query<any[]>(
      `SELECT COUNT(DISTINCT i.store_id) store_cnt, COUNT(DISTINCT i.warehouse_id) wh_cnt,
              COUNT(DISTINCT i.product_id) product_cnt,
              COALESCE(SUM(i.quantity),0) qty_sum,
              COALESCE(SUM(i.quantity*COALESCE(i.cost_price,0)),0) amount_sum
       ${from} WHERE ${w}`, params,
    );

    return {
      records: rows.map((r) => {
        const pkgs = pkgMap.get(Number(r.product_id)) ?? [];
        return {
          id: r.id,
          storeId: Number(r.store_id), storeCode: r.store_code ?? '', storeName: r.store_name ?? '',
          warehouseId: Number(r.warehouse_id), warehouseName: r.warehouse_name ?? '默认仓',
          productId: Number(r.product_id), sku: r.sku ?? '', barcode: r.barcode ?? '',
          productName: r.product_name ?? `#${r.product_id}`, spec: r.spec ?? '',
          unitName: r.unit_name ?? '', categoryCode: r.category_code ?? '', categoryName: r.category_name ?? '',
          brandName: r.brand_name ?? '', supplierName: r.supplier_name ?? '', supplierCode: r.supplier_code ?? '',
          productStatus: Number(r.product_status ?? 1),
          quantity: Number(r.quantity), availableQuantity: Number(r.available_quantity ?? 0),
          lockedQuantity: Number(r.locked_quantity ?? 0), safetyStock: Number(r.safety_stock ?? 0),
          totalQuantity: totals.get(Number(r.product_id)) ?? Number(r.quantity),
          costPrice: Number(r.inventory_cost ?? r.product_cost ?? 0),
          salePrice: Number(r.sale_price ?? 0), memberPrice: r.member_price == null ? null : Number(r.member_price),
          amount: Number((Number(r.quantity) * Number(r.inventory_cost ?? r.product_cost ?? 0)).toFixed(2)),
          packageText: pkgs.length ? splitQty(r.quantity, pkgs) : '',
          baseUnit: pkgs.find((p) => Number(p.is_base) === 1)?.name ?? '',
          status: this.stockStatus(r),
        };
      }),
      summary: {
        storeCount: Number(sum[0]?.store_cnt ?? 0),
        warehouseCount: Number(sum[0]?.wh_cnt ?? 0),
        productCount: Number(sum[0]?.product_cnt ?? 0),
        qtySum: Number(sum[0]?.qty_sum ?? 0),
        amountSum: Number(sum[0]?.amount_sum ?? 0),
      },
      total, page, size,
    };
  }

  async listStockFlows(f: any = {}, page = 1, size = 100) {
    const user = currentUser();
    const storeId = user.isHeadquarters
      ? (Number(f.storeId) > 0 ? Number(f.storeId) : 0)
      : currentStoreId();
    const where = storeId > 0 ? ['co.store_id=?'] : ['1=1'];
    const params: any[] = storeId > 0 ? [storeId] : [];
    const type = f.type !== undefined && f.type !== null && String(f.type) !== '' ? Number(f.type) : undefined;
    if (type != null && !Number.isNaN(type)) { where.push('co.type=?'); params.push(type); }
    if (Number(f.warehouseId) > 0) { where.push('co.warehouse_id=?'); params.push(Number(f.warehouseId)); }
    // 出入库标志：按明细数量正负判断（转仓出入、盘盈盘亏这类同一单据双向的也准确）
    const dir = String(f.direction || '');
    if (dir === 'in') where.push('ci.qty>0');
    if (dir === 'out') where.push('ci.qty<0');
    if (f.no) { where.push('co.change_no LIKE ?'); params.push(`%${f.no}%`); }
    if (f.productName) { where.push('p.name LIKE ?'); params.push(`%${f.productName}%`); }
    if (f.barcode) { where.push('p.barcode LIKE ?'); params.push(`%${f.barcode}%`); }
    if (f.dateFrom) { where.push('co.created_at>=?'); params.push(`${f.dateFrom} 00:00:00`); }
    if (f.dateTo) { where.push('co.created_at<=?'); params.push(`${f.dateTo} 23:59:59`); }
    const keyword = f.keyword;
    if (keyword) {
      where.push('(co.change_no LIKE ? OR co.related_no LIKE ? OR p.name LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
    }
    const w = where.join(' AND ');
    const from = `FROM stock_change_item ci
      JOIN stock_change_order co ON co.id=ci.change_id
      LEFT JOIN product p ON p.id=ci.product_id
      LEFT JOIN warehouse w ON w.id=co.warehouse_id`;
    const total = (await this.db.one<any>(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT ci.id, co.change_no, co.type, co.related_no, co.remark, co.created_at,
              ci.qty, ci.cost_price, ci.amount, ci.package_name, ci.qty_pkg,
              p.name product_name, w.name warehouse_name
       ${from} WHERE ${w} ORDER BY co.created_at DESC, co.id DESC, ci.id LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return {
      records: rows.map((r) => ({
        id: r.id, changeNo: r.change_no, type: r.type, typeText: STOCK_CHANGE_TEXT[r.type] ?? '其他',
        relatedNo: r.related_no ?? undefined, productName: r.product_name ?? `#${r.id}`,
        warehouseName: r.warehouse_name ?? '默认仓', qty: Number(r.qty),
        costPrice: Number(r.cost_price ?? 0), amount: Number(r.amount ?? 0),
        packageName: r.package_name ?? undefined, qtyPkg: r.qty_pkg != null ? Number(r.qty_pkg) : undefined,
        remark: r.remark ?? undefined, createdAt: r.created_at,
      })),
      total, page, size,
    };
  }

  /**
   * 库存预警列表：与首页「消息提醒」同口径
   * - 只列可售商品（新品/正常/停购），停售、淘汰不提醒
   * - 低于安全库存：设置了安全库存且可用>0、可用<=安全库存
   * - 缺货：可用<=0，且该商品在本店进过货或卖过（从没经营过的 0 库存商品不算缺货）
   * - 总部未指定门店时汇总全部门店
   */
  async listStockAlerts(f: any = {}) {
    const user = currentUser();
    const filterStore = Number(f.storeId) > 0 ? Number(f.storeId) : 0;
    const storeId = filterStore > 0 ? filterStore : currentStoreId();
    // 只有总部视角（当前门店就是总部，且没指定门店）才汇总全部门店
    const hqRow = await this.db.one<any>('SELECT id FROM store WHERE type=1 AND is_deleted=0 ORDER BY id LIMIT 1');
    const hqStoreId = Number(hqRow?.id || 0);
    const hq = !!user.isHeadquarters && filterStore === 0 && (!storeId || storeId === hqStoreId);
    const type = Number(f.alertType) || 0;

    // 与首页消息提醒同口径：按「门店 × 商品」汇总（同店多仓相加，不同门店不互相抵消），
    // 一行 = 一个门店里的一个商品，首页卡片的数字点进来就是这个行数。
    const innerWhere: string[] = [];
    const params: any[] = [];
    if (!hq) { innerWhere.push('i.store_id=?'); params.push(storeId); }
    if (Number(f.warehouseId) > 0) { innerWhere.push('i.warehouse_id=?'); params.push(Number(f.warehouseId)); }
    const innerW = innerWhere.length ? `WHERE ${innerWhere.join(' AND ')}` : '';

    const where: string[] = [];
    const lowCond = '(g.av>0 AND g.ss>0 AND g.av<=g.ss)';
    const outCond = '(g.av<=0 AND (g.traded_in>0 OR g.traded_out>0))';
    const negCond = '(g.av<0)';
    if (type === 1) where.push(lowCond);
    else if (type === 2) where.push(outCond);
    else if (type === 3) where.push(negCond);
    else where.push(`(${lowCond} OR ${outCond})`);
    if (Number(f.categoryId) > 0) {
      const ids = await this.categoryDescendants(Number(f.categoryId));
      where.push('p.category_id IN (?)'); params.push(ids);
    }
    if (Number(f.brandId) > 0) { where.push('p.brand_id=?'); params.push(Number(f.brandId)); }
    if (f.keyword) {
      where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?)');
      params.push(`%${f.keyword}%`, `%${f.keyword}%`, `%${f.keyword}%`);
    }

    const rows = await this.db.query<any[]>(
      `SELECT g.*, p.name product_name, p.sku, p.barcode, s.name store_name, w.name warehouse_name
       FROM (
         SELECT i.store_id, i.product_id,
                SUM(i.available_quantity) av, MAX(COALESCE(i.safety_stock,0)) ss,
                COUNT(*) wh_count, MIN(i.id) min_id, MIN(i.warehouse_id) min_wh,
                (SELECT COUNT(*) FROM purchase_receipt_item ri JOIN purchase_receipt pr ON pr.id=ri.receipt_id
                  WHERE ri.product_id=i.product_id AND pr.store_id=i.store_id) traded_in,
                (SELECT COUNT(*) FROM sales_order_item si JOIN sales_order o ON o.id=si.order_id AND o.status IN (2,3)
                  WHERE si.product_id=i.product_id AND o.store_id=i.store_id) traded_out
         FROM inventory i ${innerW}
         GROUP BY i.store_id, i.product_id
       ) g
       JOIN product p ON p.id=g.product_id AND p.is_deleted=0 AND p.status IN (1,2,3)
       LEFT JOIN store s ON s.id=g.store_id
       LEFT JOIN warehouse w ON w.id=g.min_wh
       WHERE ${where.join(' AND ')}
       ORDER BY g.store_id, g.av ASC`, params,
    );
    return rows.map((r) => {
      const av = Number(r.av ?? 0);
      const whCount = Number(r.wh_count || 1);
      return {
        id: `${r.store_id}-${r.product_id}`,
        inventoryId: Number(r.min_id),
        productId: Number(r.product_id), productName: r.product_name ?? `#${r.product_id}`,
        sku: r.sku ?? undefined, barcode: r.barcode ?? undefined,
        storeId: Number(r.store_id), storeName: r.store_name ?? `门店#${r.store_id}`,
        warehouseName: whCount > 1 ? `多仓合计（${whCount} 仓）` : (r.warehouse_name ?? '默认仓'),
        alertType: av <= 0 ? 2 : 1,
        alertText: av < 0 ? '缺货·负库存' : (av === 0 ? '缺货' : '低于安全库存'),
        currentValue: String(av), thresholdValue: String(r.ss ?? 0),
        status: 1,
      };
    });
  }

  /** 设置「门店 × 商品」的安全库存（该店该商品所有仓位统一写同一个阈值） */
  async setSafetyStockByProduct(storeId: number, productId: number, value: any) {
    const v = Number(value);
    if (!(storeId > 0) || !(productId > 0)) throw new BizException(Code.PARAM_ERROR, '门店或商品不存在');
    // 安全库存直接影响别店补货提醒与缺货判定，门店账号改别店必须拦住
    assertStoreAccess(Number(storeId));
    if (!Number.isFinite(v) || v < 0) throw new BizException(Code.PARAM_ERROR, '安全库存必须是不小于 0 的数字');
    const row = await this.db.one<any>('SELECT id FROM inventory WHERE store_id=? AND product_id=? LIMIT 1', [storeId, productId]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '库存记录不存在');
    await this.db.execute('UPDATE inventory SET safety_stock=? WHERE store_id=? AND product_id=?', [v.toFixed(3), storeId, productId]);
    return { storeId, productId, safetyStock: v.toFixed(3) };
  }

  /** 设置库存记录的安全库存（0 表示不预警） */
  async setSafetyStock(id: number, value: any) {
    const v = Number(value);
    if (!(id > 0)) throw new BizException(Code.PARAM_ERROR, '库存记录不存在');
    if (!Number.isFinite(v) || v < 0) throw new BizException(Code.PARAM_ERROR, '安全库存必须是不小于 0 的数字');
    const row = await this.db.one<any>('SELECT id FROM inventory WHERE id=?', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '库存记录不存在');
    await this.db.execute('UPDATE inventory SET safety_stock=? WHERE id=?', [v.toFixed(3), id]);
    return { id, safetyStock: v.toFixed(3) };
  }

  // ---------------- 采购入库单 ----------------

  private receiptVO(r: any) {
    return {
      id: r.id, receiptNo: r.receipt_no, supplierId: r.supplier_id ?? null,
      supplierName: r.supplier_name ?? '', supplierCode: r.supplier_code ?? '',
      supplierPhone: r.supplier_phone ?? '', supplierAddress: r.supplier_address ?? '',
      orderNo: r.order_no ?? '',
      receiveDate: ymd(r.receive_date), payDate: ymd(r.pay_date),
      warehouseId: Number(r.warehouse_id),
      warehouseName: r.warehouse_name ?? '', warehouseCode: r.warehouse_code ?? '',
      totalQty: Number(r.total_qty ?? 0), totalAmount: Number(r.total_amount ?? 0),
      feeShareMode: Number(r.fee_share_mode ?? 0), purchaseFee: Number(r.purchase_fee ?? 0),
      roundOff: Number(r.round_off ?? 0),
      payable: Number((Number(r.total_amount ?? 0)
        + (Number(r.fee_share_mode ?? 0) > 0 ? Number(r.purchase_fee ?? 0) : 0)
        - Number(r.round_off ?? 0)).toFixed(2)),
      buyer: r.buyer ?? '', validityNo: r.validity_no ?? '',
      operatorName: r.operator_name ?? '', operatorCode: r.operator_code ?? '',
      storeName: r.store_name ?? '', storeCode: r.store_code ?? '',
      createdAt: r.created_at,
      auditBy: r.audit_name || r.audit_by || '', auditByCode: r.audit_code ?? '',
      auditAt: r.audit_at ?? null,
      status: Number(r.status ?? 1), printCount: Number(r.print_count ?? 0),
      settleStatus: Number(r.settle_status ?? 0), reconcileStatus: Number(r.reconcile_status ?? 0),
      voidStatus: Number(r.void_status ?? 0),
      grossWeight: Number(r.gross_weight ?? 0), tareWeight: Number(r.tare_weight ?? 0),
      netWeight: Number(r.net_weight ?? 0),
      itemCount: r.item_count != null ? Number(r.item_count) : undefined,
      remark: r.remark ?? '',
    };
  }

  /** 采购入库单列表：单号 / 商品 / 条码 / 供应商 / 金额区间 / 收货日期区间 均可检索 */
  async listPurchaseReceipts(f: any = {}, page = 1, size = 20) {
    const storeId = currentStoreId();
    // 总部账号没选门店（storeId=0）＝看全部门店，避免「首页有数字、列表全空」
    const allStores = !!currentUser().isHeadquarters && !storeId;
    const where = [allStores ? '1=1' : 'pr.store_id=?'];
    const params: any[] = allStores ? [] : [storeId];
    const like = (v: any) => `%${String(v).trim()}%`;
    const itemExists = (cond: string) =>
      `EXISTS(SELECT 1 FROM purchase_receipt_item ri JOIN product p ON p.id=ri.product_id
              WHERE ri.receipt_id=pr.id AND (${cond}))`;
    if (f.keyword) {
      where.push(`(pr.receipt_no LIKE ? OR pr.order_no LIKE ? OR s.name LIKE ? OR ${itemExists('p.name LIKE ? OR p.barcode LIKE ? OR p.sku LIKE ?')})`);
      const kw = like(f.keyword);
      params.push(kw, kw, kw, kw, kw, kw);
    }
    if (f.receiptNo) { where.push('pr.receipt_no LIKE ?'); params.push(like(f.receiptNo)); }
    if (f.orderNo) { where.push('pr.order_no LIKE ?'); params.push(like(f.orderNo)); }
    if (f.barcode) { where.push(itemExists('p.barcode LIKE ? OR p.sku LIKE ?')); params.push(like(f.barcode), like(f.barcode)); }
    if (f.productName) { where.push(itemExists('p.name LIKE ?')); params.push(like(f.productName)); }
    if (f.supplierId) { where.push('pr.supplier_id=?'); params.push(Number(f.supplierId)); }
    if (f.supplierName) { where.push('s.name LIKE ?'); params.push(like(f.supplierName)); }
    if (f.warehouseId) { where.push('pr.warehouse_id=?'); params.push(Number(f.warehouseId)); }
    // 日期模式：制单 / 审核 / 收货，决定查询日期区间作用在哪一列
    // 坑：以前给 audit_at / created_at 套一层 DATE()，列上做函数等于把索引作废，
    //     门店流水上到百万行就退化成全表扫；这里改成裸列 + 半开区间 [起始日, 截止日+1天)
    const dateCol = f.dateMode === 'audit' ? 'pr.audit_at' : (f.dateMode === 'create' ? 'pr.created_at' : 'pr.receive_date');
    if (f.dateFrom) { where.push(`${dateCol}>=?`); params.push(f.dateFrom); }
    if (f.dateTo) { where.push(`${dateCol}<DATE_ADD(?, INTERVAL 1 DAY)`); params.push(f.dateTo); }
    if (f.operator) { where.push('(op.real_name LIKE ? OR op.username LIKE ?)'); params.push(like(f.operator), like(f.operator)); }
    if (f.auditBy) { where.push('pr.audit_by LIKE ?'); params.push(like(f.auditBy)); }
    // 审核状态按「审核时间是否有值」判断，和首页「待审核」卡片同一句 SQL，条数才对得上
    if (f.auditStatus === '1' || Number(f.auditStatus) === 1) where.push('pr.audit_at IS NULL AND pr.status<>4');
    if (f.auditStatus === '2' || Number(f.auditStatus) === 2) where.push('pr.audit_at IS NOT NULL');
    if (f.voidStatus === '0' || Number(f.voidStatus) === 0) where.push('IFNULL(pr.void_status,0)=0');
    if (f.voidStatus === '1' || Number(f.voidStatus) === 1) where.push('IFNULL(pr.void_status,0)=1');
    if (f.remark) { where.push('pr.remark LIKE ?'); params.push(like(f.remark)); }
    if (f.minAmount !== undefined && f.minAmount !== null && f.minAmount !== '') {
      where.push('pr.total_amount>=?'); params.push(Number(f.minAmount));
    }
    if (f.maxAmount !== undefined && f.maxAmount !== null && f.maxAmount !== '') {
      where.push('pr.total_amount<=?'); params.push(Number(f.maxAmount));
    }
    const w = where.join(' AND ');
    const from = `FROM purchase_receipt pr
      LEFT JOIN supplier s ON s.id=pr.supplier_id
      LEFT JOIN warehouse w ON w.id=pr.warehouse_id
      LEFT JOIN sys_user op ON op.id=pr.operator_id
      LEFT JOIN sys_user au ON au.id=pr.audit_by_id`;
    const sum = await this.db.one<any>(
      `SELECT COUNT(*) c, IFNULL(SUM(pr.total_amount),0) amount, IFNULL(SUM(pr.total_qty),0) qty ${from} WHERE ${w}`,
      params,
    );
    const rows = await this.db.query<any[]>(
      `SELECT pr.*, s.name supplier_name, s.code supplier_code, s.phone supplier_phone, s.address supplier_address,
              w.name warehouse_name, w.code warehouse_code, op.real_name operator_name, op.username operator_code,
              au.real_name audit_name, au.username audit_code,
              (SELECT COUNT(*) FROM purchase_receipt_item ri WHERE ri.receipt_id=pr.id) item_count
       ${from} WHERE ${w} ORDER BY pr.receive_date DESC, pr.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return {
      records: rows.map((r) => this.receiptVO(r)),
      total: Number(sum?.c ?? 0), page, size,
      summary: { amountSum: Number(sum?.amount ?? 0), qtySum: Number(sum?.qty ?? 0) },
    };
  }

  async purchaseReceiptDetail(id: number) {
    const storeId = currentStoreId();
    const o = await this.db.one<any>(
      `SELECT pr.*, s.name supplier_name, s.code supplier_code, s.phone supplier_phone, s.address supplier_address,
              w.name warehouse_name, w.code warehouse_code, op.real_name operator_name, op.username operator_code,
              au.real_name audit_name, au.username audit_code,
              st.name store_name, st.code store_code
       FROM purchase_receipt pr
       LEFT JOIN supplier s ON s.id=pr.supplier_id
       LEFT JOIN warehouse w ON w.id=pr.warehouse_id
       LEFT JOIN sys_user op ON op.id=pr.operator_id
       LEFT JOIN sys_user au ON au.id=pr.audit_by_id
       LEFT JOIN store st ON st.id=pr.store_id
       WHERE pr.id=? AND (?=0 OR pr.store_id=?)`, [id, storeId, storeId],
    );
    if (!o) throw new BizException(Code.PARAM_ERROR, '入库单不存在');
    const items = await this.db.query<any[]>(
      `SELECT ri.*, p.name product_name, p.sku, p.barcode, p.spec, p.sale_price, p.member_price, p.attr_fresh,
              p.is_weigh, p.price_type,
              p.ext_json,
              u.name unit_name,
              IFNULL((SELECT SUM(si.quantity) FROM inventory si WHERE si.product_id=ri.product_id AND si.warehouse_id=?), 0) stock_qty
       FROM purchase_receipt_item ri
       LEFT JOIN product p ON p.id=ri.product_id
       LEFT JOIN product_unit u ON u.id=p.unit_id
       WHERE ri.receipt_id=? ORDER BY ri.id`, [o.warehouse_id, id],
    );
    return {
      ...this.receiptVO(o),
      warehouseName: o.warehouse_name ?? '',
      items: items.map((i) => ({
        id: i.id, productId: i.product_id, productName: i.product_name ?? `#${i.product_id}`,
        sku: i.sku ?? '', barcode: i.barcode ?? '', spec: i.spec ?? '', unitName: i.unit_name ?? '',
        qty: Number(i.qty), price: Number(i.price ?? 0), amount: Number(i.amount ?? 0),
        feeAmount: Number(i.fee_amount ?? 0), costPrice: Number(i.cost_price ?? 0),
        taxRate: Number(i.tax_rate ?? 0),
        retailPrice: Number(i.retail_price ?? i.sale_price ?? 0), memberPrice: Number(i.member_price ?? 0),
        specialPrice: Number(i.special_price ?? 0),
        stockQty: Number(i.stock_qty ?? 0),
        attrFresh: Number(i.attr_fresh ?? 0),
        isWeigh: Number(i.is_weigh ?? 0),
        priceType: Number(i.price_type ?? 1),
        tareWeight: Number(i.tare_weight ?? 0),
        netWeight: i.net_weight != null ? Number(i.net_weight) : null,
        grossQty: i.gross_qty != null ? Number(i.gross_qty) : Number(i.qty),
        packageId: i.package_id ?? null, packageName: i.package_name ?? '',
        packageFactor: Number(i.package_factor ?? 1),
        qtyPkg: i.qty_pkg != null ? Number(i.qty_pkg) : null,
        batchNo: i.batch_no ?? '', productionDate: ymd(i.production_date),
        expireDate: ymd(i.expire_date),
        // 商品自定义字段原样带出（JSON 串），打印模板里按 showInPrint 的字段取用
        productExt: i.ext_json ?? '',
      })),
    };
  }

  /** 新建采购入库单：可直接新建，也可由采购订单转入（带 orderNo 回写订单入库进度） */
  async createPurchaseReceipt(body: any) {
    // 门店：单据上的门店优先（总部账号可给任意门店入库），空则用当前门店
    const bodyStoreId = Number(body?.storeId || 0);
    const storeId = bodyStoreId > 0 ? bodyStoreId : currentStoreId();
    if (bodyStoreId > 0) assertStoreAccess(bodyStoreId);
    // 门店档案「允许出入库」：没开就不能给这个门店做入库单
    await assertStoreInout(this.db, storeId);
    const supplierId = body?.supplierId ? Number(body.supplierId) : null;
    if (supplierId) {
      // 供应商按「这张单据的门店」校验：总部供应商全部门店可用，门店供应商只有本门店可用
      const sup = await this.db.one<any>(
        'SELECT id FROM supplier WHERE id=? AND (store_id=? OR store_id=0)', [supplierId, storeId],
      );
      if (!sup) throw new BizException(Code.PARAM_ERROR, '该门店不能使用这个供应商');
    }
    if (!body?.items?.length) throw new BizException(Code.PARAM_ERROR, '入库明细不能为空');
    const built = await this.buildPurchaseLines(body.items, this.db);
    const lines = built.lines;
    // 生鲜按净重入库：净重 = 库存单位数量 - 皮重（非生鲜行皮重不参与）
    const lineW = this.applyLineTare(lines, body.items);
    const sum = this.sumLines(lines);
    const totalQty = sum.qty;
    const totalAmount = sum.amount;

    // 仓库：单据指定优先，其次门店默认仓；defaultWarehouseId 在门店没配默认仓时返回 null，
    // 这里补 0 让下面的「仓库不存在」校验统一拦下（0 不是合法仓库 id），避免未知仓库一路写进单据
    const warehouseId = Number(body?.warehouseId) || (await this.defaultWarehouseId(this.db, storeId)) || 0;
    const wh = await this.db.one<any>('SELECT id, store_id FROM warehouse WHERE id=? AND is_deleted=0', [warehouseId]);
    if (!wh) throw new BizException(Code.PARAM_ERROR, '入库仓库不存在');
    if (Number(wh.store_id) !== 0 && Number(wh.store_id) !== storeId) {
      throw new BizException(Code.FORBIDDEN, '入库仓库不属于当前门店');
    }
    await this.assertWarehouseUnlocked(this.db, storeId, warehouseId);

    const gross = new Decimal(body?.grossWeight ?? 0);
    const tare = new Decimal(body?.tareWeight ?? 0);
    if (gross.lt(0) || tare.lt(0)) throw new BizException(Code.PARAM_ERROR, '毛重、皮重不能为负数');
    if (tare.gt(gross)) throw new BizException(Code.PARAM_ERROR, '皮重不能大于毛重');
    const net = gross.sub(tare);

    const receiveDate = body?.receiveDate || todayYmd();
    const orderNo = body?.orderNo ? String(body.orderNo).trim() : '';
    const receiptNo = this.seq.orderNo(storeId, 'RK');

    // 采购费用分摊：0 不分摊、1 按金额、2 按数量；差额补到金额最大的一行，保证分摊合计等于费用
    const feeMode = [0, 1, 2].includes(Number(body?.feeShareMode)) ? Number(body.feeShareMode) : 0;
    const fee = new Decimal(body?.purchaseFee ?? 0);
    if (fee.lt(0)) throw new BizException(Code.PARAM_ERROR, '采购费用不能为负数');
    const fees: Decimal[] = lines.map(() => new Decimal(0));
    if (feeMode > 0 && fee.gt(0) && lines.length) {
      let acc = new Decimal(0);
      lines.forEach((l, i) => {
        let share = new Decimal(0);
        if (i < lines.length - 1) {
          if (feeMode === 1 && totalAmount.gt(0)) share = fee.mul(l.amount).div(totalAmount).toDecimalPlaces(2);
          if (feeMode === 2 && totalQty.gt(0)) share = fee.mul(l.qty).div(totalQty).toDecimalPlaces(2);
          acc = acc.add(share);
        } else {
          share = fee.sub(acc);
        }
        fees[i] = share;
      });
    }
    const payable = totalAmount.add(feeMode > 0 ? fee : new Decimal(0)).toDecimalPlaces(2);
    // 抹零：供应商结账时把零头抹掉（如应付 1001 抹 1 实付 1000），只影响结算金额，不改单据金额与成本
    const roundOff = new Decimal(body?.roundOff ?? 0).toDecimalPlaces(2);
    if (roundOff.lt(0)) throw new BizException(Code.PARAM_ERROR, '抹零金额不能为负数');
    if (roundOff.gt(payable)) throw new BizException(Code.PARAM_ERROR, '抹零金额不能大于应付合计');
    const payFinal = payable.sub(roundOff).toDecimalPlaces(2);
    const autoAudit = body?.autoAudit === true;
    const operatorName = currentUser().realName || currentUser().username || '';

    const id = await this.db.transaction(async (tx) => {
      const receiptId = await tx.insert('purchase_receipt', {
        store_id: storeId, receipt_no: receiptNo, supplier_id: supplierId, warehouse_id: warehouseId,
        order_no: orderNo || null, receive_date: receiveDate,
        pay_date: body?.payDate || null, validity_no: body?.validityNo || null,
        buyer: body?.buyer || null,
        total_qty: totalQty.toString(), total_amount: totalAmount.toString(),
        fee_share_mode: feeMode, purchase_fee: fee.toString(), round_off: roundOff.toString(),
        gross_weight: gross.toString(), tare_weight: tare.toString(), net_weight: net.toString(),
        status: autoAudit ? 2 : 1,
        // 记账标记：只有勾了「同时审核」的单当场记账，其余等审核时记账（见 postReceiptAccounting）
        stock_posted: autoAudit ? 1 : 0,
        audit_by: autoAudit ? operatorName : null,
        audit_by_id: autoAudit ? currentUser().userId : null,
        audit_at: autoAudit ? new Date() : null,
        operator_id: currentUser().userId, remark: body?.remark ?? null, created_at: new Date(),
      });
      // 库存流水/库存成本一律用「含费用分摊」的入库成本，和入库明细 cost_price 同一套数；
      // 以前库存用 l.price、明细用含费用成本，两个口径对不上，库存金额永远少一块费用。
      const stockLines: Array<{ productId: number; qty: Decimal; price: Decimal; amount: Decimal }> = [];
      // 效期兜底：客户端只传了生产日期没算到期日时，服务端按商品保质期补出来（Windows/安卓端也一致）
      const shelfMap = new Map<number, number>();
      if (lines.some((l, i) => (body.items[i] ?? {}).productionDate && !(body.items[i] ?? {}).expireDate)) {
        const pids = Array.from(new Set(lines.map((l) => Number(l.productId))));
        const prows = await this.db.query<any[]>(
          `SELECT id, shelf_life_days FROM product WHERE id IN (${pids.map(() => '?').join(',')})`, pids,
        );
        for (const r of prows) shelfMap.set(Number(r.id), Number(r.shelf_life_days) || 0);
      }
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        const src: any = body.items[i] ?? {};
        const prodDate = src.productionDate ? ymd(src.productionDate) : null;
        let expDate = src.expireDate ? ymd(src.expireDate) : null;
        if (prodDate && !expDate) {
          const days = shelfMap.get(Number(l.productId)) || 0;
          if (days > 0) expDate = addDaysYmd(prodDate, days) || null;
        }
        if (prodDate && expDate && expDate < prodDate) {
          const p = await this.db.one<any>('SELECT name FROM product WHERE id=?', [l.productId]);
          throw new BizException(
            Code.PARAM_ERROR,
            `商品「${p?.name ?? '#' + l.productId}」的有效期至（${expDate}）不能早于生产日期（${prodDate}）`,
          );
        }
        const costPrice = l.qty.gt(0)
          ? l.amount.add(fees[i]).div(l.qty).toDecimalPlaces(4)
          : new Decimal(0);
        const lineAmount = l.amount.add(fees[i]).toDecimalPlaces(2);
        // 行级皮重（筐/袋重，与库存单位同单位）：生鲜行已按净重入库，这里把三个重量一起落库
        const w = lineW[i];
        await tx.insert('purchase_receipt_item', {
          gross_qty: w.gross.toDecimalPlaces(3).toString(),
          tare_weight: w.tare.toDecimalPlaces(3).toString(),
          net_weight: w.net.toDecimalPlaces(3).toString(),
          receipt_id: receiptId, store_id: storeId, product_id: l.productId,
          qty: l.qty.toString(), price: l.price.toString(), amount: l.amount.toString(),
          fee_amount: fees[i].toString(), cost_price: costPrice.toString(),
          tax_rate: src.taxRate != null && src.taxRate !== '' ? Number(src.taxRate) : 0,
          retail_price: src.retailPrice != null && src.retailPrice !== '' ? Number(src.retailPrice) : l.salePrice,
          member_price: src.memberPrice != null && src.memberPrice !== '' ? Number(src.memberPrice) : l.memberPrice,
          special_price: src.specialPrice != null && src.specialPrice !== '' ? Number(src.specialPrice) : 0,
          package_id: l.packageId, package_name: l.packageName,
          package_factor: l.packageFactor, qty_pkg: l.qtyPkg ? l.qtyPkg.toString() : null,
          batch_no: src.batchNo ?? null,
          production_date: prodDate, expire_date: expDate,
        });
        stockLines.push({ productId: l.productId, qty: l.qty, price: costPrice, amount: lineAmount });
      }
      // 1.33.4：只有「同时审核」才当场记账；不勾审核的先落单据，库存与应付等审核那一刻再记，
      // 否则未审核单也算进了库存和应付，客户按「审核后才入库」理解时账实对不上。
      if (autoAudit) {
        await this.postReceiptAccounting(tx, {
          storeId, receiptId, receiptNo, supplierId, warehouseId,
          orderNo: orderNo || null, payFinal, totalAmount,
        }, stockLines);
      }
      if (orderNo) {
        // 关联采购单入库：未记账的单据也要先校验采购单状态与剩余量，
        // 免得保存时看不出问题、到审核记账那一步才报错（那时单据已落库）。
        // 真正的数量回填与状态推进在记账时做（见 postReceiptAccounting）。
        const po = await tx.one<any>(
          'SELECT * FROM purchase_order WHERE store_id=? AND order_no=? FOR UPDATE', [storeId, orderNo],
        );
        if (po) {
          if (Number(po.status) === 4) throw new BizException(Code.PARAM_ERROR, '采购单已取消，不能入库');
          if (Number(po.status) === 3) {
            throw new BizException(Code.PARAM_ERROR, '该采购单已全部入库，请勿重复入库');
          }
          const poItems = await tx.query<any[]>(
            'SELECT * FROM purchase_order_item WHERE order_id=? ORDER BY id', [Number(po.id)],
          );
          // 未记账的单子还排在待审核队列里，校验剩余量时要把它们占用的数量算进去，
          // 否则同一张采购单可以被开两张未审核入库单，审核时才发现超量。
          const pendingQty = await this.pendingReceiptQtyByProduct(tx, storeId, orderNo, receiptId);
          for (const l of lines) {
            const remainQty = poItems
              .filter((p: any) => Number(p.product_id) === Number(l.productId))
              .reduce((s: Decimal, p: any) => s.add(new Decimal(p.qty).sub(p.received_qty ?? 0)), new Decimal(0));
            const occupied = pendingQty.get(Number(l.productId)) ?? new Decimal(0);
            if (l.qty.gt(remainQty.sub(occupied).add('0.0005'))) {
              const p = await tx.one<any>('SELECT name FROM product WHERE id=?', [l.productId]);
              throw new BizException(
                Code.PARAM_ERROR,
                `商品「${p?.name ?? '#' + l.productId}」入库数量超出采购单剩余（剩余 ${remainQty.sub(occupied).toString()}），请核对`,
              );
            }
          }
        }
      }
      await this.refreshStoreSupplier(tx, storeId, lines.map((l) => l.productId));
      return receiptId;
    });
    return this.purchaseReceiptDetail(id);
  }

  /**
   * 同一张采购单上「还没记账」的入库单，按商品统计它们占用的数量（1.33.4）。
   *
   * 采购单的 received_qty 只在记账时才回填，所以两张未审核入库单各自校验时
   * 都会看到「采购单还剩很多」。这里把待审核单据的数量也算进占用，
   * 避免超量入库到最后审核才炸。excludeReceiptId 用于审核自己时排除自己。
   */
  private async pendingReceiptQtyByProduct(
    tx: DbLike, storeId: number, orderNo: string, excludeReceiptId = 0,
  ): Promise<Map<number, Decimal>> {
    const rows = await tx.query<any[]>(
      `SELECT i.product_id, IFNULL(SUM(i.qty),0) qty
         FROM purchase_receipt r JOIN purchase_receipt_item i ON i.receipt_id=r.id
        WHERE r.store_id=? AND r.order_no=? AND IFNULL(r.void_status,0)=0
          AND IFNULL(r.stock_posted,1)=0 AND r.id<>?
        GROUP BY i.product_id`,
      [storeId, orderNo, Number(excludeReceiptId) || 0],
    );
    const map = new Map<number, Decimal>();
    for (const r of rows) map.set(Number(r.product_id), new Decimal(r.qty ?? 0));
    return map;
  }

  /**
   * 采购入库记账：加库存 + 写库存流水 + 记供应商应付 + 回填采购单入库进度（1.33.4）。
   *
   * 由两处调用：
   * 1. 新建入库单勾了「同时审核」→ 保存当下就记账；
   * 2. 未审核单据后来被审核（auditPurchaseReceipts）→ 审核这一刻才记账。
   * 记账完成把 purchase_receipt.stock_posted 置 1，反审核据此决定要不要红冲。
   */
  private async postReceiptAccounting(
    tx: DbLike,
    p: {
      storeId: number; receiptId: number; receiptNo: string;
      // 供应商可空：允许无供应商的入库（内部调拨式入库、盘盈调整），记账时 payFinal>0 且 supplierId 才写应付
      supplierId: number | null;
      warehouseId: number; orderNo: string | null; payFinal: Decimal; totalAmount: Decimal;
    },
    items: Array<{ productId: number; qty: Decimal; price: Decimal; amount: Decimal }>,
  ) {
    const { storeId, receiptId, receiptNo } = p;
    // 1) 加库存（含费用分摊后的入库成本）+ 写一张 RK 库存变动单
    // 批次（1.46.0）：把收货明细上的批号/生产日期/到期日期带进批次账；
    // 批号没填就按 RK 单号自动生成（不收手工批号，防重号）；同一商品多行按出现顺序逐行对应
    const detailRows = await tx.query<any[]>(
      `SELECT id, product_id, batch_no, production_date, expire_date
         FROM purchase_receipt_item WHERE receipt_id=? ORDER BY id`,
      [receiptId],
    );
    const rowsByProduct = new Map<number, any[]>();
    for (const r of detailRows) {
      const k = Number(r.product_id);
      const list = rowsByProduct.get(k) ?? [];
      list.push(r);
      rowsByProduct.set(k, list);
    }
    const method = await this.batch.method(tx);
    const lines: Array<{ productId: number; qty: Decimal; price: Decimal; amount: Decimal; batchNo?: string }> = [];
    let lineNo = 0;
    for (const it of items) {
      lineNo += 1;
      const dr = (rowsByProduct.get(Number(it.productId)) ?? []).shift();
      const autoNo = this.batch.batchNoOf(receiptNo, lineNo);
      await this.applyStockChange(tx, storeId, p.warehouseId, it.productId, it.qty, it.price, {
        batchNo: dr?.batch_no ? String(dr.batch_no) : autoNo,
        productionDate: dr?.production_date ? ymd(dr.production_date) : null,
        expireDate: dr?.expire_date ? ymd(dr.expire_date) : null,
        sourceType: 1, sourceNo: receiptNo, lineNo,
      });
      // 非批次商品不写批号，免得流水里挂一堆用不上的号
      const managedNow = await this.batch.managed(tx, Number(it.productId), method);
      lines.push({ ...it, batchNo: managedNow ? (dr?.batch_no ? String(dr.batch_no) : autoNo) : undefined });
    }
    await this.insertStockChange(tx, storeId, p.warehouseId, 'RK', 1, receiptNo, lines);
    // 2) 供应商应付（抹零后的实付金额口径，与单据一致）
    if (p.payFinal.gt(0) && p.supplierId) {
      await this.applySettleLedger(tx, storeId, 1, p.supplierId, 1, p.payFinal, receiptNo, '采购入库');
    }
    // 3) 回填采购单入库进度：审核时再校验一次剩余量（待审核期间可能被别的单占掉）
    if (p.orderNo) {
      const po = await tx.one<any>(
        'SELECT * FROM purchase_order WHERE store_id=? AND order_no=? FOR UPDATE', [storeId, p.orderNo],
      );
      if (po) {
        if (Number(po.status) === 4) throw new BizException(Code.PARAM_ERROR, '采购单已取消，不能记账入库');
        const poItems = await tx.query<any[]>(
          'SELECT * FROM purchase_order_item WHERE order_id=? ORDER BY id', [Number(po.id)],
        );
        for (const it of items) {
          const remainQty = poItems
            .filter((x: any) => Number(x.product_id) === Number(it.productId))
            .reduce((s: Decimal, x: any) => s.add(new Decimal(x.qty).sub(x.received_qty ?? 0)), new Decimal(0));
          if (it.qty.gt(remainQty.add('0.0005'))) {
            const pr = await tx.one<any>('SELECT name FROM product WHERE id=?', [it.productId]);
            throw new BizException(
              Code.PARAM_ERROR,
              `商品「${pr?.name ?? '#' + it.productId}」入库数量超出采购单剩余（剩余 ${remainQty.toString()}），请核对`,
            );
          }
        }
        // 同一商品多行时按顺序填满
        for (const it of items) {
          let left = it.qty;
          for (const x of poItems) {
            if (left.lte(0)) break;
            if (Number(x.product_id) !== Number(it.productId)) continue;
            const remain = new Decimal(x.qty).sub(x.received_qty ?? 0);
            if (remain.lte(0)) continue;
            const take = Decimal.min(remain, left);
            x.received_qty = new Decimal(x.received_qty ?? 0).add(take).toString();
            left = left.minus(take);
            await tx.update('purchase_order_item', Number(x.id), { received_qty: x.received_qty });
          }
        }
        const allReceived = poItems.every((x: any) => new Decimal(x.received_qty ?? 0).gte(new Decimal(x.qty)));
        const received = new Decimal(po.received_amount ?? 0).add(p.totalAmount).toDecimalPlaces(2);
        await tx.update('purchase_order', Number(po.id), {
          received_amount: received.toString(),
          status: allReceived ? 3 : 2,
        });
      }
    }
    // 4) 打上记账标记，反审核与「待审核占用」都靠它判断
    await tx.execute('UPDATE purchase_receipt SET stock_posted=1 WHERE id=? AND store_id=?', [receiptId, storeId]);
  }

  /**
   * 刷新「门店供应商」：按入库历史重算某门店若干商品的供应商与入库统计。
   * 单据作废 / 删除后也走这里，保证标签页里的数字始终等于真实入库记录。
   * 手工指定过的门店（manual=1）只更新统计，不覆盖供应商。
   */
  private async refreshStoreSupplier(db: DbLike, storeId: number, productIds: number[]) {
    const ids = Array.from(new Set((productIds || []).map((n) => Number(n)).filter((n) => n > 0)));
    if (!ids.length || !(Number(storeId) > 0)) return;
    for (const pid of ids) {
      const agg = await db.one<any>(
        `SELECT COUNT(DISTINCT r.id) times, IFNULL(SUM(i.qty),0) qty
         FROM purchase_receipt r JOIN purchase_receipt_item i ON i.receipt_id=r.id
         WHERE r.store_id=? AND i.product_id=? AND IFNULL(r.void_status,0)=0
           AND IFNULL(r.stock_posted,1)=1`,
        [storeId, pid],
      );
      const times = Number(agg?.times || 0);
      const cur = await db.one<any>(
        'SELECT id, manual FROM product_store_supplier WHERE product_id=? AND store_id=?', [pid, storeId],
      );
      if (!times) {
        if (cur && Number(cur.manual) === 1) {
          await db.execute(
            'UPDATE product_store_supplier SET in_times=0, in_qty=0, last_receipt_no=NULL, last_receipt_at=NULL, updated_at=NOW() WHERE id=?',
            [cur.id],
          );
        } else if (cur) {
          await db.execute('DELETE FROM product_store_supplier WHERE id=?', [cur.id]);
        }
        continue;
      }
      const last = await db.one<any>(
        `SELECT r.receipt_no, r.receive_date, r.supplier_id
         FROM purchase_receipt r JOIN purchase_receipt_item i ON i.receipt_id=r.id
         WHERE r.store_id=? AND i.product_id=? AND IFNULL(r.void_status,0)=0
           AND IFNULL(r.stock_posted,1)=1
         ORDER BY r.receive_date DESC, r.id DESC LIMIT 1`,
        [storeId, pid],
      );
      const lastSupplierId = Number(last?.supplier_id || 0);
      const stats = {
        in_times: times,
        in_qty: String(agg?.qty ?? 0),
        last_receipt_no: last?.receipt_no ?? null,
        last_receipt_at: last?.receive_date ?? null,
        updated_at: new Date(),
      };
      if (cur) {
        await db.update('product_store_supplier', Number(cur.id),
          Number(cur.manual) === 1 ? stats : { ...stats, ...(lastSupplierId > 0 ? { supplier_id: lastSupplierId } : {}) });
      } else if (lastSupplierId > 0) {
        await db.insert('product_store_supplier', {
          product_id: pid, store_id: storeId, supplier_id: lastSupplierId, manual: 0, ...stats,
        });
      }
    }
  }

  /** 单个商品在某仓的现有库存（入库单明细「收货机构库存数」用） */
  async inventoryQty(warehouseId: number, productId: number) {
    const storeId = currentStoreId();
    if (!warehouseId || !productId) return { qty: 0 };
    const r = await this.db.one<any>(
      'SELECT IFNULL(SUM(quantity),0) q FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?',
      [storeId, warehouseId, productId],
    );
    return { qty: Number(r?.q ?? 0) };
  }

  /**
   * 批量审核入库单。
   *
   * 1.33.4 起审核要真正入账：新建时没勾「同时审核」的单据只落了单据（stock_posted=0），
   * 库存、库存流水、供应商应付、采购单入库进度都在审核这一刻才记；
   * 已记过账的单据（勾了同时审核，或 1.33.4 之前的老单默认 stock_posted=1）只改审核状态。
   */
  async auditPurchaseReceipts(ids: number[]) {
    const storeId = currentStoreId();
    const list = (ids || []).map((x) => Number(x)).filter((x) => x > 0);
    if (!list.length) throw new BizException(Code.PARAM_ERROR, '请先勾选要审核的单据');
    const name = currentUser().realName || currentUser().username || '';
    let audited = 0;
    // 跳过要带原因：以前只回一个 skipped 数字，页面统一写「已审核或不存在」，
    // 门店看到「已审核 0 张」却不知道是被门店范围挡住还是状态不对，只能反复点。
    const skips: Array<{ id: number; no?: string; reason: string }> = [];
    for (const id of list) {
      const r = await this.db.one<any>(
        'SELECT * FROM purchase_receipt WHERE id=? AND (?=0 OR store_id=?)', [id, storeId, storeId],
      );
      if (!r) { skips.push({ id, reason: '单据不存在或不属于本门店' }); continue; }
      if (Number(r.void_status ?? 0) === 1) { skips.push({ id, no: r.receipt_no, reason: '已作废' }); continue; }
      if (Number(r.status) === 2) { skips.push({ id, no: r.receipt_no, reason: '已审核' }); continue; }
      const rid = Number(r.store_id);
      if (Number(r.stock_posted ?? 1) === 0) {
        // 待记账单：审核即入账，事务里一次做完（库存/流水/应付/采购单进度/审核状态）
        const items = await this.db.query<any[]>(
          'SELECT * FROM purchase_receipt_item WHERE receipt_id=? ORDER BY id', [id],
        );
        const payFinal = new Decimal(r.total_amount ?? 0)
          .add(r.purchase_fee ?? 0).sub(r.round_off ?? 0).toDecimalPlaces(2);
        await this.db.transaction(async (tx) => {
          await this.postReceiptAccounting(tx, {
            storeId: rid, receiptId: id, receiptNo: String(r.receipt_no), supplierId: Number(r.supplier_id ?? 0),
            warehouseId: Number(r.warehouse_id), orderNo: r.order_no ?? null,
            payFinal, totalAmount: new Decimal(r.total_amount ?? 0),
          }, items.map((it: any) => ({
            productId: Number(it.product_id),
            qty: new Decimal(it.qty ?? 0),
            price: new Decimal(it.cost_price ?? it.price ?? 0),
            amount: new Decimal(it.amount ?? 0).add(it.fee_amount ?? 0),
          })));
          await tx.execute(
            'UPDATE purchase_receipt SET status=2, audit_by=?, audit_by_id=?, audit_at=NOW() WHERE id=? AND store_id=?',
            [name, currentUser().userId, id, rid],
          );
          await this.refreshStoreSupplier(tx, rid, items.map((it: any) => Number(it.product_id)));
        });
      } else {
        await this.db.execute(
          'UPDATE purchase_receipt SET status=2, audit_by=?, audit_by_id=?, audit_at=NOW() WHERE id=? AND store_id=?',
          [name, currentUser().userId, id, rid],
        );
      }
      audited += 1;
    }
    // skipped 保留旧字段（页面/接口兼容），skips 给明细原因
    return { audited, skipped: skips.length, skips };
  }

  /** 写操作日志：关键动作留痕，失败不影响主流程 */
  private async writeOpLog(operation: string, target: string, params?: any) {
    try {
      const u = currentUser();
      await this.db.insert('sys_operation_log', {
        store_id: currentStoreId(),
        user_id: u.userId ?? null,
        module: '采购管理',
        operation: `${operation} ${target || ''}`.trim().slice(0, 190),
        method: 'POST',
        params: params === undefined ? null : JSON.stringify(params).slice(0, 60000),
        success: 1,
        cost_ms: 0,
        created_at: new Date(),
      });
    } catch {
      // 日志失败不阻断业务
    }
  }

  /**
   * 反审核采购入库单：把已审核单据退回「未审核」，解除修改/删除锁定。
   *
   * 1.33.4 起口径改为「审核后才入库」，所以反审核要把这张单记过的账真的退回去：
   * 库存减回、库存流水红冲、供应商应付冲减、采购单入库进度回退，原单与流水一条不删。
   * 库存已被销售出库吃掉、不够退回时直接拦下（提示走采购退货单，别硬做出负库存）。
   * 已结算 / 已对账 / 已作废的单据不允许反审核。
   */
  async unauditPurchaseReceipt(id: number) {
    requirePerm('purchase:receive:unaudit', '入库单反审核');
    const storeId0 = currentStoreId();
    // 总部账号（storeId=0）可以反审核任意门店的单据，与列表/作废的口径保持一致；
    // 后面的库存、应付、采购单一律按单据自己的门店落库，不落到总部头上。
    const r = await this.db.one<any>(
      'SELECT * FROM purchase_receipt WHERE id=? AND (?=0 OR store_id=?)', [id, storeId0, storeId0],
    );
    if (!r) throw new BizException(Code.PARAM_ERROR, '入库单不存在');
    const storeId = Number(r.store_id) || storeId0;
    if (Number(r.void_status ?? 0) === 1) throw new BizException(Code.FORBIDDEN, '单据已作废，不能反审核');
    if (Number(r.status) !== 2) throw new BizException(Code.FORBIDDEN, '单据未审核，无需反审核');
    if (Number(r.settle_status ?? 0) > 0) {
      throw new BizException(Code.FORBIDDEN, '单据已进入结算，不能反审核；请先在结算管理取消结算');
    }
    if (Number(r.reconcile_status ?? 0) > 0) {
      throw new BizException(Code.FORBIDDEN, '单据已对账，不能反审核；请先取消对账');
    }
    // 老单据（1.33.4 之前）创建时已记账，默认 stock_posted=1，同样要真实回退
    const posted = Number(r.stock_posted ?? 1) === 1;
    const items = await this.db.query<any[]>('SELECT * FROM purchase_receipt_item WHERE receipt_id=? ORDER BY id', [id]);
    if (posted) {
      // 先校验库存够不够退：已被卖掉的部分不能靠反审核变出负数，请走采购退货
      for (const it of items) {
        const inv = await this.db.one<any>(
          'SELECT available_quantity FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?',
          [storeId, Number(r.warehouse_id), Number(it.product_id)],
        );
        if (!inv || new Decimal(inv.available_quantity ?? 0).lt(new Decimal(it.qty))) {
          const p = await this.db.one<any>('SELECT name FROM product WHERE id=?', [Number(it.product_id)]);
          throw new BizException(
            Code.STOCK_NOT_ENOUGH,
            `${p?.name ?? '商品'} 这批货已出库，库存不足，不能反审核；如需退货请走采购退货单`,
          );
        }
      }
    }
    const payFinal = new Decimal(r.total_amount ?? 0)
      .add(r.purchase_fee ?? 0).sub(r.round_off ?? 0).toDecimalPlaces(2);
    await this.db.transaction(async (tx) => {
      if (posted) {
        // 库存减回 + 红冲库存流水 + 应付冲减 + 采购单进度回退，方向与记账完全相反
        for (const it of items) {
          await this.applyStockChange(tx, storeId, Number(r.warehouse_id), Number(it.product_id),
            new Decimal(it.qty).neg(), new Decimal(it.cost_price ?? it.price ?? 0));
        }
        await this.reverseStockChange(tx, storeId, r.receipt_no, 1);
        if (payFinal.gt(0) && r.supplier_id) {
          await this.applySettleLedger(tx, storeId, 1, Number(r.supplier_id), 2, payFinal.neg(),
            r.receipt_no, '入库单反审核冲回');
        }
        if (r.order_no) await this.revertPurchaseOrderReceipt(tx, storeId, r.order_no, items, r.total_amount);
      }
      await tx.execute(
        `UPDATE purchase_receipt SET status=1, stock_posted=0,
           audit_by=NULL, audit_by_id=NULL, audit_at=NULL WHERE id=? AND store_id=?`,
        [id, storeId],
      );
      await this.refreshStoreSupplier(tx, storeId, items.map((it: any) => Number(it.product_id)));
    });
    await this.writeOpLog('反审核采购入库单', r.receipt_no, { id, reversed: posted });
    return { id, status: 1, reversed: posted };
  }

  /**
   * 作废采购入库单（保留单据痕迹，不物理删除）。
   *
   * 口径：只有「未审核」单据能作废（已审核请先反审核）；作废时把这张单当时加的库存、
   * 应付、采购单入库进度全部写反方向的红冲流水抵掉，原单据和原流水一条都不删，
   * 事后查账能看出「这张单进了多少、又是怎么冲回去的」。
   */
  async voidPurchaseReceipt(id: number, reason?: string) {
    requirePerm('purchase:receive:void', '入库单作废');
    const storeId0 = currentStoreId();
    const r = await this.db.one<any>('SELECT * FROM purchase_receipt WHERE id=? AND (?=0 OR store_id=?)', [id, storeId0, storeId0]);
    if (!r) throw new BizException(Code.PARAM_ERROR, '入库单不存在');
    const storeId = Number(r.store_id) || storeId0;
    if (Number(r.void_status ?? 0) === 1) throw new BizException(Code.FORBIDDEN, '单据已作废，请勿重复操作');
    if (Number(r.status) === 2) throw new BizException(Code.FORBIDDEN, '已审核单据不能直接作废，请先反审核');
    if (Number(r.settle_status ?? 0) > 0) throw new BizException(Code.FORBIDDEN, '单据已进入结算，不能作废');
    if (Number(r.reconcile_status ?? 0) > 0) throw new BizException(Code.FORBIDDEN, '单据已对账，不能作废');
    const items = await this.db.query<any[]>('SELECT * FROM purchase_receipt_item WHERE receipt_id=?', [id]);
    // 1.33.4：没记过账的单（未审核、也没勾同时审核）作废时什么都不用冲，只作废单据；
    // 记过账的才需要把库存、流水、应付、采购单进度按反方向冲回去。
    const posted = Number(r.stock_posted ?? 1) === 1;
    if (posted) {
      for (const it of items) {
        const inv = await this.db.one<any>(
          'SELECT available_quantity FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?',
          [storeId, Number(r.warehouse_id), Number(it.product_id)],
        );
        if (!inv || new Decimal(inv.available_quantity ?? 0).lt(new Decimal(it.qty))) {
          const p = await this.db.one<any>('SELECT name FROM product WHERE id=?', [Number(it.product_id)]);
          throw new BizException(Code.STOCK_NOT_ENOUGH, `${p?.name ?? '商品'} 已出库，库存不足，不能作废该入库单`);
        }
      }
    }
    const payFinal = new Decimal(r.total_amount ?? 0)
      .add(r.purchase_fee ?? 0).sub(r.round_off ?? 0).toDecimalPlaces(2);
    await this.db.transaction(async (tx) => {
      if (posted) {
        for (const it of items) {
          await this.applyStockChange(tx, storeId, Number(r.warehouse_id), Number(it.product_id),
            new Decimal(it.qty).neg(), new Decimal(it.cost_price ?? it.price ?? 0));
        }
        await this.reverseStockChange(tx, storeId, r.receipt_no, 1);
        if (payFinal.gt(0) && r.supplier_id) {
          await this.applySettleLedger(tx, storeId, 1, Number(r.supplier_id), 2, payFinal.neg(),
            r.receipt_no, '入库单作废冲回');
        }
        if (r.order_no) await this.revertPurchaseOrderReceipt(tx, storeId, r.order_no, items, r.total_amount);
      }
      await tx.execute(
        'UPDATE purchase_receipt SET void_status=1, status=5, stock_posted=0, remark=CONCAT(IFNULL(remark,\'\'), ?) WHERE id=? AND store_id=?',
        [` [作废${reason ? '：' + reason : ''}]`, id, storeId],
      );
      await this.refreshStoreSupplier(tx, storeId, items.map((it: any) => Number(it.product_id)));
    });
    await this.writeOpLog('作废采购入库单', r.receipt_no, { id, reason });
    return { id, voidStatus: 1 };
  }

  /**
   * 作废采购退货单：库存回补、应付回增，同样只写红冲，不动原单。
   * 1.33.5 起按 stock_posted 判断：没冲减过的待审核单作废时不能凭空加库存、加应付。
   */
  async voidPurchaseReturn(id: number, reason?: string) {
    requirePerm('purchase:return:void', '退货单作废');
    const storeId0 = currentStoreId();
    const r = await this.db.one<any>('SELECT * FROM purchase_return WHERE id=? AND (?=0 OR store_id=?)', [id, storeId0, storeId0]);
    if (!r) throw new BizException(Code.PARAM_ERROR, '退货单不存在');
    const storeId = Number(r.store_id) || storeId0;
    if (Number(r.void_status ?? 0) === 1) throw new BizException(Code.FORBIDDEN, '单据已作废，请勿重复操作');
    if (Number(r.status) === 2) throw new BizException(Code.FORBIDDEN, '已审核单据不能直接作废，请先反审核');
    const posted = Number(r.stock_posted ?? 1) === 1;
    const items = await this.db.query<any[]>('SELECT * FROM purchase_return_item WHERE return_id=?', [id]);
    const wh = Number(r.warehouse_id ?? 0) || await this.defaultWarehouseId(this.db, storeId);
    await this.db.transaction(async (tx) => {
      if (posted) {
        for (const it of items) {
          await this.applyStockChange(tx, storeId, wh, Number(it.product_id),
            new Decimal(it.qty), new Decimal(it.cost_price ?? it.price ?? 0));
        }
        await this.reverseStockChange(tx, storeId, r.return_no, 2);
        if (r.supplier_id) {
          await this.applySettleLedger(tx, storeId, 1, Number(r.supplier_id), 1,
            new Decimal(r.total_amount ?? 0), r.return_no, '退货单作废冲回');
        }
      }
      await tx.execute(
        'UPDATE purchase_return SET void_status=1, remark=CONCAT(IFNULL(remark,\'\'), ?) WHERE id=? AND store_id=?',
        [` [作废${reason ? '：' + reason : ''}]`, id, storeId],
      );
    });
    await this.writeOpLog('作废采购退货单', r.return_no, { id, reason, reversed: posted });
    return { id, voidStatus: 1 };
  }

  /** 按原单写一张数量金额全取反的库存变动单（红冲），原单原明细保留 */
  private async reverseStockChange(tx: DbLike, storeId: number, relatedNo: string, type: number) {
    const order = await tx.one<any>(
      `SELECT * FROM stock_change_order WHERE store_id=? AND related_no=? AND type=?
       ORDER BY id DESC LIMIT 1`,
      [storeId, relatedNo, type],
    );
    if (!order) return;
    const items = await tx.query<any[]>('SELECT * FROM stock_change_item WHERE change_id=?', [order.id]);
    const lines = items.map((i: any) => ({
      productId: Number(i.product_id),
      qty: new Decimal(i.qty ?? 0).neg(),
      price: new Decimal(i.cost_price ?? 0),
      amount: new Decimal(i.amount ?? 0).neg(),
    }));
    if (!lines.length) return;
    await this.insertStockChange(tx, storeId, Number(order.warehouse_id), 'HZ', type, relatedNo, lines);
  }

  /** 入库单被删/作废时，把来源采购单的入库进度按商品数量退回去 */
  private async revertPurchaseOrderReceipt(
    tx: DbLike, storeId: number, orderNo: string, items: any[], receiptAmount: any,
  ) {
    const po = await tx.one<any>(
      'SELECT * FROM purchase_order WHERE store_id=? AND order_no=? FOR UPDATE', [storeId, orderNo],
    );
    if (!po) return;
    const poItems = await tx.query<any[]>(
      'SELECT * FROM purchase_order_item WHERE order_id=? ORDER BY id', [Number(po.id)],
    );
    for (const it of items) {
      let left = new Decimal(it.qty);
      for (const p of poItems) {
        if (left.lte(0)) break;
        if (Number(p.product_id) !== Number(it.product_id)) continue;
        const cur = new Decimal(p.received_qty ?? 0);
        if (cur.lte(0)) continue;
        const back = Decimal.min(cur, left);
        p.received_qty = cur.sub(back).toString();
        left = left.minus(back);
        await tx.update('purchase_order_item', Number(p.id), { received_qty: p.received_qty });
      }
    }
    const rest = new Decimal(po.received_amount ?? 0).sub(new Decimal(receiptAmount ?? 0));
    const fixed = rest.lt(0) ? new Decimal(0) : rest;
    const anyReceived = poItems.some((p: any) => new Decimal(p.received_qty ?? 0).gt(0));
    await tx.update('purchase_order', Number(po.id), {
      received_amount: fixed.toDecimalPlaces(2).toString(),
      status: anyReceived ? 2 : 1,
    });
  }

  /** 导出采购入库单（CSV），筛选条件与列表一致 */
  async exportPurchaseReceipts(f: any = {}) {
    const data = await this.listPurchaseReceipts(f, 1, 5000);
    const head = ['单据编号', '审核状态', '供应商编码', '供应商', '收货仓', '制单人', '制单日期',
      '收货日期', '采购费用', '分摊模式', '单据金额', '实际金额', '审核人', '审核日期', '备注'];
    const modeText = (m: number) => (m === 1 ? '按金额分摊' : (m === 2 ? '按数量分摊' : '不分摊'));
    const rows = data.records.map((r: any) => [
      r.receiptNo, r.status === 2 ? '已审核' : '未审核', r.supplierCode, r.supplierName,
      r.warehouseName, r.operatorName, this.dateTimeText(r.createdAt), r.receiveDate,
      Number(r.purchaseFee || 0).toFixed(2), modeText(r.feeShareMode),
      Number(r.totalAmount || 0).toFixed(2),
      Number(r.payable ?? 0).toFixed(2),
      r.auditBy, r.auditAt ? this.dateTimeText(r.auditAt) : '', r.remark,
    ]);
    const csv = '\uFEFF' + [head, ...rows]
      .map((row) => row.map((v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\r\n');
    return csv;
  }

  private dateTimeText(v: any): string {
    if (!v) return '';
    const d = v instanceof Date ? v : new Date(v);
    if (Number.isNaN(d.getTime())) return String(v).replace('T', ' ').slice(0, 19);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  /** 删除采购入库单：只允许删除未审核单据；回滚库存 / 流水 / 应付，并把来源订单的入库进度退回去 */
  async deletePurchaseReceipt(id: number) {
    const storeId = currentStoreId();
    const r = await this.db.one<any>('SELECT * FROM purchase_receipt WHERE id=? AND store_id=?', [id, storeId]);
    if (!r) throw new BizException(Code.PARAM_ERROR, '入库单不存在');
    if (Number(r.status) === 2) {
      throw new BizException(Code.FORBIDDEN, '单据已审核，不能删除；如需删除请先反审核');
    }
    if (Number(r.void_status ?? 0) === 1) {
      throw new BizException(Code.FORBIDDEN, '单据已作废，不能重复操作');
    }
    await this.assertWarehouseUnlocked(this.db, storeId, Number(r.warehouse_id));
    const items = await this.db.query<any[]>('SELECT * FROM purchase_receipt_item WHERE receipt_id=?', [id]);
    for (const it of items) {
      const inv = await this.db.one<any>(
        'SELECT quantity, available_quantity FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?',
        [storeId, Number(r.warehouse_id), Number(it.product_id)],
      );
      if (!inv || new Decimal(inv.available_quantity ?? 0).lt(new Decimal(it.qty))) {
        const p = await this.db.one<any>('SELECT name FROM product WHERE id=?', [Number(it.product_id)]);
        throw new BizException(Code.STOCK_NOT_ENOUGH, `${p?.name ?? '商品'} 已出库，库存不足，不能删除该入库单`);
      }
    }
    await this.db.transaction(async (tx) => {
      for (const it of items) {
        // 回滚用入库明细的「含费用分摊成本」，和入库时更新库存成本的口径保持一致，
        // 否则带采购费用的单据删一次，库存成本就被改薄一次。
        await this.applyStockChange(tx, storeId, Number(r.warehouse_id), Number(it.product_id),
          new Decimal(it.qty).neg(), new Decimal(it.cost_price ?? it.price ?? 0));
      }
      await tx.execute('DELETE FROM purchase_receipt_item WHERE receipt_id=?', [id]);
      await tx.execute('DELETE FROM purchase_receipt WHERE id=?', [id]);
      await tx.execute(
        'DELETE FROM stock_change_item WHERE change_id IN (SELECT id FROM stock_change_order WHERE related_no=? AND type=1)',
        [r.receipt_no],
      );
      await tx.execute('DELETE FROM stock_change_order WHERE related_no=? AND type=1', [r.receipt_no]);
      await tx.execute('DELETE FROM settle_ledger WHERE related_no=? AND change_type=1', [r.receipt_no]);
      await this.refreshStoreSupplier(tx, storeId, items.map((it: any) => Number(it.product_id)));
      if (r.order_no) {
        const po = await tx.one<any>(
          'SELECT * FROM purchase_order WHERE store_id=? AND order_no=? FOR UPDATE', [storeId, r.order_no],
        );
        if (po) {
          const poItems = await tx.query<any[]>(
            'SELECT * FROM purchase_order_item WHERE order_id=? ORDER BY id', [Number(po.id)],
          );
          // 入库进度按商品数量退回，别只退金额：只退金额会让 status 蒙对、数量仍然超收
          for (const it of items) {
            let left = new Decimal(it.qty);
            for (const p of poItems) {
              if (left.lte(0)) break;
              if (Number(p.product_id) !== Number(it.product_id)) continue;
              const cur = new Decimal(p.received_qty ?? 0);
              if (cur.lte(0)) continue;
              const back = Decimal.min(cur, left);
              p.received_qty = cur.sub(back).toString();
              left = left.minus(back);
              await tx.update('purchase_order_item', Number(p.id), { received_qty: p.received_qty });
            }
          }
          const rest = new Decimal(po.received_amount ?? 0).sub(new Decimal(r.total_amount ?? 0));
          const fixed = rest.lt(0) ? new Decimal(0) : rest;
          const anyReceived = poItems.some((p: any) => new Decimal(p.received_qty ?? 0).gt(0));
          await tx.update('purchase_order', Number(po.id), {
            received_amount: fixed.toDecimalPlaces(2).toString(),
            status: anyReceived ? 2 : 1,
          });
        }
      }
    });
    return { id };
  }

  // ---------------- 采购退货单 ----------------

  /** 采购退货单 VO（字段与入库单对称，方向相反） */
  private returnVO(r: any) {
    return {
      id: r.id, returnNo: r.return_no, supplierId: r.supplier_id ?? null,
      supplierName: r.supplier_name ?? '', supplierCode: r.supplier_code ?? '',
      supplierPhone: r.supplier_phone ?? '', supplierAddress: r.supplier_address ?? '',
      relatedNo: r.related_no ?? '',
      warehouseId: Number(r.warehouse_id ?? 0),
      warehouseName: r.warehouse_name ?? '', warehouseCode: r.warehouse_code ?? '',
      returnDate: ymd(r.return_date) || ymd(r.created_at),
      totalQty: Number(r.total_qty ?? 0), totalAmount: Number(r.total_amount ?? 0),
      buyer: r.buyer ?? '', validityNo: r.validity_no ?? '',
      operatorName: r.operator_name ?? '', operatorCode: r.operator_code ?? '',
      storeName: r.store_name ?? '', storeCode: r.store_code ?? '',
      createdAt: r.created_at,
      auditBy: r.audit_name || r.audit_by || '', auditByCode: r.audit_code ?? '',
      auditAt: r.audit_at ?? null,
      status: Number(r.status ?? 1), statusText: Number(r.status) === 2 ? '已生效' : '待审核',
      // 1.33.5：库存/应付是否已冲减（历史单据缺列时按 1 = 已冲减处理，与库默认值一致）
      stockPosted: Number(r.stock_posted ?? 1),
      voidStatus: Number(r.void_status ?? 0),
      printCount: Number(r.print_count ?? 0),
      grossWeight: Number(r.gross_weight ?? 0), tareWeight: Number(r.tare_weight ?? 0),
      netWeight: Math.max(0, Number((Number(r.gross_weight ?? 0) - Number(r.tare_weight ?? 0)).toFixed(3))),
      itemCount: r.item_count != null ? Number(r.item_count) : undefined,
      remark: r.remark ?? '',
    };
  }

  /** 采购退货单列表：单号 / 关联单号 / 商品 / 条码 / 供应商 / 仓库 / 制单人 / 审核人 / 日期模式 / 备注 / 金额区间 */
  async listPurchaseReturns(f: any = {}, page = 1, size = 20) {
    const storeId = currentStoreId();
    // 总部账号没选门店（storeId=0）＝看全部门店，避免「首页有数字、列表全空」
    const allStores = !!currentUser().isHeadquarters && !storeId;
    const where = [allStores ? '1=1' : 'pr.store_id=?'];
    const params: any[] = allStores ? [] : [storeId];
    const like = (v: any) => `%${String(v).trim()}%`;
    const itemExists = (cond: string) =>
      `EXISTS(SELECT 1 FROM purchase_return_item pi JOIN product p ON p.id=pi.product_id
              WHERE pi.return_id=pr.id AND (${cond}))`;
    if (f.keyword) {
      where.push(`(pr.return_no LIKE ? OR pr.related_no LIKE ? OR s.name LIKE ? OR ${itemExists('p.name LIKE ? OR p.barcode LIKE ? OR p.sku LIKE ?')})`);
      const kw = like(f.keyword);
      params.push(kw, kw, kw, kw, kw, kw);
    }
    if (f.returnNo) { where.push('pr.return_no LIKE ?'); params.push(like(f.returnNo)); }
    if (f.relatedNo) { where.push('pr.related_no LIKE ?'); params.push(like(f.relatedNo)); }
    if (f.barcode) { where.push(itemExists('p.barcode LIKE ? OR p.sku LIKE ?')); params.push(like(f.barcode), like(f.barcode)); }
    if (f.productName) { where.push(itemExists('p.name LIKE ?')); params.push(like(f.productName)); }
    if (f.supplierId) { where.push('pr.supplier_id=?'); params.push(Number(f.supplierId)); }
    if (f.supplierName) { where.push('s.name LIKE ?'); params.push(like(f.supplierName)); }
    if (f.warehouseId) { where.push('pr.warehouse_id=?'); params.push(Number(f.warehouseId)); }
    // 日期模式：制单 / 审核 / 退货，决定日期区间作用在哪一列（裸列 + 半开区间，别套 DATE() 废索引）
    const dateCol = f.dateMode === 'audit' ? 'pr.audit_at'
      : (f.dateMode === 'create' ? 'pr.created_at' : 'pr.return_date');
    if (f.dateFrom) { where.push(`${dateCol}>=?`); params.push(f.dateFrom); }
    if (f.dateTo) { where.push(`${dateCol}<DATE_ADD(?, INTERVAL 1 DAY)`); params.push(f.dateTo); }
    if (f.operator) { where.push('(op.real_name LIKE ? OR op.username LIKE ?)'); params.push(like(f.operator), like(f.operator)); }
    if (f.auditBy) { where.push('(au.real_name LIKE ? OR pr.audit_by LIKE ?)'); params.push(like(f.auditBy), like(f.auditBy)); }
    // 审核状态按「审核时间是否有值」判断，和首页「待审核」卡片同一句 SQL，条数才对得上
    if (f.auditStatus === '1' || Number(f.auditStatus) === 1) where.push('pr.audit_at IS NULL');
    if (f.auditStatus === '2' || Number(f.auditStatus) === 2) where.push('pr.audit_at IS NOT NULL');
    if (f.remark) { where.push('pr.remark LIKE ?'); params.push(like(f.remark)); }
    if (f.voidStatus === '1' || Number(f.voidStatus) === 1) where.push('IFNULL(pr.void_status,0)=1');
    if (f.voidStatus === '0' || Number(f.voidStatus) === 0) where.push('IFNULL(pr.void_status,0)=0');
    if (f.minAmount !== undefined && f.minAmount !== null && f.minAmount !== '') {
      where.push('pr.total_amount>=?'); params.push(Number(f.minAmount));
    }
    if (f.maxAmount !== undefined && f.maxAmount !== null && f.maxAmount !== '') {
      where.push('pr.total_amount<=?'); params.push(Number(f.maxAmount));
    }
    const w = where.join(' AND ');
    const from = `FROM purchase_return pr
      LEFT JOIN supplier s ON s.id=pr.supplier_id
      LEFT JOIN warehouse w ON w.id=pr.warehouse_id
      LEFT JOIN sys_user op ON op.id=pr.operator_id
      LEFT JOIN sys_user au ON au.id=pr.audit_by_id`;
    const sum = await this.db.one<any>(
      `SELECT COUNT(*) c, IFNULL(SUM(pr.total_amount),0) amount, IFNULL(SUM(pr.total_qty),0) qty ${from} WHERE ${w}`,
      params,
    );
    const rows = await this.db.query<any[]>(
      `SELECT pr.*, s.name supplier_name, s.code supplier_code, s.phone supplier_phone, s.address supplier_address,
              w.name warehouse_name, w.code warehouse_code,
              op.real_name operator_name, op.username operator_code,
              au.real_name audit_name, au.username audit_code,
              (SELECT COUNT(*) FROM purchase_return_item pi WHERE pi.return_id=pr.id) item_count
       ${from} WHERE ${w} ORDER BY pr.return_date DESC, pr.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return {
      records: rows.map((r) => this.returnVO(r)),
      total: Number(sum?.c ?? 0), page, size,
      summary: { amountSum: Number(sum?.amount ?? 0), qtySum: Number(sum?.qty ?? 0) },
    };
  }

  async purchaseReturnDetail(id: number) {
    const storeId = currentStoreId();
    const o = await this.db.one<any>(
      `SELECT pr.*, s.name supplier_name, s.code supplier_code, s.phone supplier_phone, s.address supplier_address,
              w.name warehouse_name, w.code warehouse_code,
              op.real_name operator_name, op.username operator_code,
              au.real_name audit_name, au.username audit_code,
              st.name store_name, st.code store_code,
              (SELECT sc.change_no FROM stock_change_order sc WHERE sc.related_no=pr.return_no AND sc.type=2 ORDER BY sc.id DESC LIMIT 1) flow_no
       FROM purchase_return pr
       LEFT JOIN supplier s ON s.id=pr.supplier_id
       LEFT JOIN warehouse w ON w.id=pr.warehouse_id
       LEFT JOIN sys_user op ON op.id=pr.operator_id
       LEFT JOIN sys_user au ON au.id=pr.audit_by_id
       LEFT JOIN store st ON st.id=pr.store_id
       WHERE pr.id=? AND (?=0 OR pr.store_id=?)`, [id, storeId, storeId],
    );
    if (!o) throw new BizException(Code.PARAM_ERROR, '退货单不存在');
    const items = await this.db.query<any[]>(
      `SELECT pi.*, p.name product_name, p.sku, p.barcode, p.spec, p.attr_fresh, p.is_weigh, p.price_type, p.ext_json, u.name unit_name,
              IFNULL((SELECT SUM(si.quantity) FROM inventory si WHERE si.product_id=pi.product_id AND si.warehouse_id=?), 0) stock_qty
       FROM purchase_return_item pi
       LEFT JOIN product p ON p.id=pi.product_id
       LEFT JOIN product_unit u ON u.id=p.unit_id
       WHERE pi.return_id=? ORDER BY pi.id`, [o.warehouse_id, id],
    );
    return {
      ...this.returnVO(o),
      flowNo: o.flow_no ?? '',
      items: items.map((i) => ({
        id: i.id, productId: i.product_id, productName: i.product_name ?? `#${i.product_id}`,
        sku: i.sku ?? '', barcode: i.barcode ?? '', spec: i.spec ?? '', unitName: i.unit_name ?? '',
        qty: Number(i.qty), price: Number(i.price ?? 0), amount: Number(i.amount ?? 0),
        taxRate: Number(i.tax_rate ?? 0), costPrice: Number(i.cost_price ?? 0),
        retailPrice: Number(i.retail_price ?? 0), memberPrice: Number(i.member_price ?? 0),
        specialPrice: Number(i.special_price ?? 0),
        stockQty: Number(i.stock_qty ?? 0),
        attrFresh: Number(i.attr_fresh ?? 0),
        isWeigh: Number(i.is_weigh ?? 0),
        priceType: Number(i.price_type ?? 1),
        tareWeight: Number(i.tare_weight ?? 0),
        netWeight: i.net_weight != null ? Number(i.net_weight) : null,
        grossQty: i.gross_qty != null ? Number(i.gross_qty) : Number(i.qty),
        packageId: i.package_id ?? null, packageName: i.package_name ?? '',
        packageFactor: Number(i.package_factor ?? 1),
        qtyPkg: i.qty_pkg != null ? Number(i.qty_pkg) : null,
        // 商品自定义字段原样带出（JSON 串），打印模板里按 showInPrint 的字段取用
        productExt: i.ext_json ?? '',
      })),
    };
  }

  /**
   * 新建采购退货单：出库方向（减库存 + 冲应付）。
   *
   * 1.33.5 起与入库单同口径：默认只落单据（待审核，库存与应付不动），
   * 勾了 autoAudit 才当场冲减；未勾的单在审核那一刻才真正冲减。
   */
  async createPurchaseReturn(body: any) {
    const storeId = currentStoreId();
    const supplierId = Number(body?.supplierId);
    // 坑：body 里没传 supplierId 时 Number(undefined) 是 NaN，直接拼进 WHERE 会变成
    // 「Unknown column 'NaN'」抛到前端只剩一句「系统繁忙」，看不出是漏选供应商。
    if (!Number.isFinite(supplierId) || supplierId <= 0) {
      throw new BizException(Code.PARAM_ERROR, '请先选择供应商再保存退货单');
    }
    const supplier = await this.db.one<any>(
      'SELECT id FROM supplier WHERE id=? AND (store_id=? OR store_id=0)', [supplierId, storeId],
    );
    if (!supplier) throw new BizException(Code.PARAM_ERROR, '供应商不存在');
    if (!body?.items?.length) throw new BizException(Code.PARAM_ERROR, '退货明细不能为空');

    const warehouseId = Number(body?.warehouseId) || (await this.defaultWarehouseId(this.db, storeId));
    const whRow = await this.db.one<any>('SELECT id, store_id FROM warehouse WHERE id=? AND is_deleted=0', [warehouseId]);
    if (!whRow) throw new BizException(Code.PARAM_ERROR, '退货仓库不存在');
    if (Number(whRow.store_id) !== 0 && Number(whRow.store_id) !== storeId) {
      throw new BizException(Code.FORBIDDEN, '退货仓库不属于当前门店');
    }
    await this.assertWarehouseUnlocked(this.db, storeId, warehouseId);

    const builtRet = await this.buildPurchaseLines(body.items, this.db);
    const lines = builtRet.lines;
    // 生鲜按净重退货：净重 = 库存单位数量 - 皮重（非生鲜行皮重不参与）
    const lineW = this.applyLineTare(lines, body.items);
    const sumRet = this.sumLines(lines);
    const totalQty = sumRet.qty;
    const totalAmount = sumRet.amount;

    // 逐行校验可退库存（按最小单位），避免出现负库存
    for (const l of lines) {
      const inv = await this.db.one<any>(
        'SELECT available_quantity FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?',
        [storeId, warehouseId, l.productId],
      );
      if (!inv || new Decimal(inv.available_quantity ?? 0).lt(l.qty)) {
        const p = await this.db.one<any>('SELECT name FROM product WHERE id=?', [l.productId]);
        throw new BizException(Code.STOCK_NOT_ENOUGH, `${p?.name ?? '商品'} 库存不足，无法退货`);
      }
    }

    const gross = new Decimal(body?.grossWeight ?? 0);
    const tare = new Decimal(body?.tareWeight ?? 0);
    if (gross.lt(0) || tare.lt(0)) throw new BizException(Code.PARAM_ERROR, '毛重、皮重不能为负数');
    if (tare.gt(gross)) throw new BizException(Code.PARAM_ERROR, '皮重不能大于毛重');

    const returnDate = body?.returnDate || todayYmd();
    const autoAudit = !!body?.autoAudit;
    const returnNo = this.seq.orderNo(storeId, 'TH');
    const u = currentUser();
    const created = await this.db.transaction(async (tx) => {
      const id = await tx.insert('purchase_return', {
        store_id: storeId, return_no: returnNo, supplier_id: supplierId,
        related_no: body?.relatedNo ? String(body.relatedNo).trim() : null,
        warehouse_id: warehouseId, return_date: returnDate,
        total_qty: totalQty.toString(), total_amount: totalAmount.toString(),
        status: autoAudit ? 2 : 1,
        // 记账标记：只有勾了「同时审核」的退货单当场冲减，其余等审核时再冲（见 postReturnAccounting）
        stock_posted: autoAudit ? 1 : 0,
        gross_weight: gross.toString(), tare_weight: tare.toString(),
        operator_id: u.userId, print_count: 0, created_at: new Date(),
        audit_by: autoAudit ? (u.realName || u.username || '') : null,
        audit_at: autoAudit ? new Date() : null,
        audit_by_id: autoAudit ? u.userId : null,
      });
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        const w = lineW[i];
        const srcLine: any = (body?.items || [])[i] ?? {};
        await tx.insert('purchase_return_item', {
          return_id: id, store_id: storeId, product_id: l.productId,
          qty: l.qty.toString(), price: l.price.toString(), amount: l.amount.toString(),
          package_id: l.packageId, package_name: l.packageName, package_factor: l.packageFactor,
          qty_pkg: l.qtyPkg ? l.qtyPkg.toString() : null,
          gross_qty: w.gross.toDecimalPlaces(3).toString(),
          tare_weight: w.tare.toDecimalPlaces(3).toString(),
          net_weight: w.net.toDecimalPlaces(3).toString(),
          tax_rate: String(Number(srcLine?.taxRate) || 0),
          cost_price: l.price.toString(),
          retail_price: String(l.salePrice ?? 0), member_price: String(l.memberPrice ?? 0),
          special_price: '0.00',
        });
      }
      // 1.33.5：只有「同时审核」才当场冲减；不勾的先挂待审核，库存与应付等审核那一刻才动，
      // 与入库单保持一致（未审核的退货单不该让库存先少一块）。
      if (autoAudit) {
        await this.postReturnAccounting(tx, {
          storeId, returnId: id, returnNo, supplierId, warehouseId, totalAmount,
        }, lines.map((l) => ({ productId: l.productId, qty: l.qty, price: l.price, amount: l.amount })));
      }
      return { id, returnNo, status: autoAudit ? 2 : 1 };
    });
    await this.writeOpLog(autoAudit ? '新建并审核采购退货单' : '新建采购退货单', created.returnNo, { id: created.id });
    return created;
  }

  /**
   * 采购退货记账：减库存 + 写 TH 库存流水 + 冲减供应商应付（1.33.5）。
   *
   * 由两处调用：新建时勾了「同时审核」→ 保存当下冲减；未审核单据后来被审核 →
   * 审核那一刻才冲减。完成后把 purchase_return.stock_posted 置 1，
   * 反审核与作废据此决定要不要把冲减回退。
   */
  private async postReturnAccounting(
    tx: DbLike,
    p: {
      storeId: number; returnId: number; returnNo: string; supplierId: number;
      warehouseId: number; totalAmount: Decimal;
    },
    items: Array<{ productId: number; qty: Decimal; price: Decimal; amount: Decimal }>,
  ) {
    for (const it of items) {
      // 减库存（移动加权：退货按原进价冲回成本），数量为净重
      await this.applyStockChange(tx, p.storeId, p.warehouseId, it.productId, it.qty.neg(), it.price);
    }
    // 采购退货流水 type=2
    await this.insertStockChange(tx, p.storeId, p.warehouseId, 'TH', 2, p.returnNo, items);
    // 冲减应付账：party_type=1 供应商，change_type=2 退货冲减
    await this.applySettleLedger(tx, p.storeId, 1, p.supplierId, 2, p.totalAmount.neg(), p.returnNo, '采购退货冲减');
    await tx.execute(
      'UPDATE purchase_return SET stock_posted=1 WHERE id=? AND store_id=?', [p.returnId, p.storeId],
    );
  }

  /** 记录打印次数（入库单 / 退货单） */
  async markPrinted(kind: string, id: number) {
    const storeId = currentStoreId();
    const table = kind === 'return' ? 'purchase_return' : 'purchase_receipt';
    const row = await this.db.one<any>(`SELECT id, print_count FROM ${table} WHERE id=? AND store_id=?`, [id, storeId]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '单据不存在');
    await this.db.execute(`UPDATE ${table} SET print_count=IFNULL(print_count,0)+1 WHERE id=? AND store_id=?`, [id, storeId]);
    return { printCount: Number(row.print_count ?? 0) + 1 };
  }

  async deletePurchaseReturn(id: number) {
    const storeId0 = currentStoreId();
    // 总部没选门店时（storeId=0）可删任意门店的单据，库存回滚按单据自己的门店
    const row = await this.db.one<any>('SELECT * FROM purchase_return WHERE id=? AND (?=0 OR store_id=?)', [id, storeId0, storeId0]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '采购退货单不存在');
    const storeId = Number(row.store_id) || storeId0;
    if (Number(row.status) === 2) {
      throw new BizException(Code.FORBIDDEN, '退货单已生效，不能删除；如需删除请先反审核');
    }
    const items = await this.db.query<any[]>('SELECT * FROM purchase_return_item WHERE return_id=?', [id]);
    // 1.33.5：只有真冲减过的单据才需要把库存加回来；待审核未冲减的单据直接物理删除，
    // 否则会凭空多出一批库存。
    const posted = Number(row.stock_posted ?? 1) === 1;
    // 回滚必须回到「原退货发生的那个仓」，不能用默认仓：
    // 多仓场景下用默认仓回滚会把货加到错误仓库。
    const flow = await this.db.one<any>(
      'SELECT warehouse_id FROM stock_change_order WHERE related_no=? AND type=2 ORDER BY id DESC LIMIT 1',
      [row.return_no],
    );
    const warehouseId = Number(flow?.warehouse_id) || (await this.defaultWarehouseId(this.db, storeId));
    if (posted) await this.assertWarehouseUnlocked(this.db, storeId, warehouseId);
    await this.db.transaction(async (tx) => {
      if (posted) {
        // 回滚库存：退货时减掉的库存加回来
        for (const it of items) {
          await this.applyStockChange(tx, storeId, warehouseId, Number(it.product_id),
            new Decimal(it.qty), new Decimal(it.price ?? 0));
        }
      }
      await tx.execute('DELETE FROM purchase_return_item WHERE return_id=?', [id]);
      await tx.execute('DELETE FROM purchase_return WHERE id=?', [id]);
      await tx.execute('DELETE FROM stock_change_item WHERE change_id IN (SELECT id FROM stock_change_order WHERE related_no=? AND type=2)', [row.return_no]);
      await tx.execute('DELETE FROM stock_change_order WHERE related_no=? AND type=2', [row.return_no]);
      await tx.execute('DELETE FROM settle_ledger WHERE related_no=? AND change_type=2', [row.return_no]);
    });
    return { id };
  }

  /**
   * 反审核采购退货单：已生效 → 待审核，解除删除锁定。
   *
   * 1.33.5 起口径与入库单一致：已冲减过的退货单反审核要把冲减真的退回来——
   * 库存加回、TH 流水红冲、供应商应付加回，原单与流水一条不删。
   */
  async unauditPurchaseReturn(id: number) {
    requirePerm('purchase:return:unaudit', '退货单反审核');
    const storeId0 = currentStoreId();
    const row = await this.db.one<any>(
      'SELECT * FROM purchase_return WHERE id=? AND (?=0 OR store_id=?)', [id, storeId0, storeId0],
    );
    if (!row) throw new BizException(Code.PARAM_ERROR, '采购退货单不存在');
    const storeId = Number(row.store_id) || storeId0;
    if (Number(row.void_status ?? 0) === 1) throw new BizException(Code.FORBIDDEN, '单据已作废，不能反审核');
    if (Number(row.status) !== 2) throw new BizException(Code.FORBIDDEN, '退货单未审核，无需反审核');
    const posted = Number(row.stock_posted ?? 1) === 1;
    const items = await this.db.query<any[]>('SELECT * FROM purchase_return_item WHERE return_id=?', [id]);
    const wh = Number(row.warehouse_id) || (await this.defaultWarehouseId(this.db, storeId));
    await this.assertWarehouseUnlocked(this.db, storeId, wh);
    await this.db.transaction(async (tx) => {
      if (posted) {
        // 方向与冲减相反：库存加回、红冲 TH 流水、应付加回
        for (const it of items) {
          await this.applyStockChange(tx, storeId, wh, Number(it.product_id),
            new Decimal(it.qty), new Decimal(it.price ?? 0));
        }
        await this.reverseStockChange(tx, storeId, String(row.return_no), 2);
        if (Number(row.total_amount ?? 0) > 0 && row.supplier_id) {
          await this.applySettleLedger(tx, storeId, 1, Number(row.supplier_id), 1,
            new Decimal(row.total_amount ?? 0), String(row.return_no), '退货单反审核冲回');
        }
      }
      await tx.execute(
        'UPDATE purchase_return SET status=1, stock_posted=0, audit_by=NULL, audit_at=NULL, audit_by_id=NULL WHERE id=? AND store_id=?',
        [id, storeId],
      );
    });
    await this.writeOpLog('反审核采购退货单', row.return_no, { id, reversed: posted });
    return { id, status: 1, reversed: posted };
  }

  /**
   * 审核采购退货单：待审核 → 已生效。
   * 1.33.5 起未冲减过的单据在审核这一刻才减库存、冲应付（勾了同时审核的老路径仍是只改状态）。
   */
  async auditPurchaseReturn(id: number) {
    requirePerm('purchase:return', '采购退货单');
    const storeId = currentStoreId();
    // 总部没选门店时（storeId=0）可审核任意门店的单据，后面一律按单据自己的门店落库
    const row = await this.db.one<any>('SELECT * FROM purchase_return WHERE id=? AND (?=0 OR store_id=?)', [id, storeId, storeId]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '采购退货单不存在');
    if (Number(row.void_status ?? 0) === 1) throw new BizException(Code.FORBIDDEN, '单据已作废，不能审核');
    if (Number(row.status) === 2) throw new BizException(Code.FORBIDDEN, '退货单已生效，无需重复审核');
    const name = currentUser().realName || currentUser().username || '';
    const rid = Number(row.store_id);
    // 待冲减单据在这之前先把库存与应付冲掉（内部自己开事务），随后只改审核状态
    await this.postPendingReturn(row);
    await this.db.execute(
      'UPDATE purchase_return SET status=2, audit_by=?, audit_at=NOW(), audit_by_id=? WHERE id=? AND store_id=?',
      [name, currentUser().userId, id, rid],
    );
    await this.writeOpLog('审核采购退货单', row.return_no, { id });
    return { id, status: 2 };
  }

  /** 批量审核采购退货单：跳过已生效与不存在的，返回实际生效条数 */
  async auditPurchaseReturns(ids: number[]) {
    requirePerm('purchase:return', '采购退货单');
    const storeId = currentStoreId();
    if (!Array.isArray(ids) || !ids.length) throw new BizException(Code.PARAM_ERROR, '请先选择要审核的单据');
    const name = currentUser().realName || currentUser().username || '';
    let count = 0;
    // skipped 保留退货单号数组（老页面在用），skips 带原因，页面能直接说清为什么没生效
    const skipped: string[] = [];
    const skips: Array<{ id: number; no?: string; reason: string }> = [];
    for (const id of ids) {
      const row = await this.db.one<any>('SELECT * FROM purchase_return WHERE id=? AND (?=0 OR store_id=?)', [Number(id), storeId, storeId]);
      if (!row) { skips.push({ id: Number(id), reason: '单据不存在或不属于本门店' }); continue; }
      if (Number(row.void_status ?? 0) === 1) {
        skipped.push(row.return_no); skips.push({ id: Number(id), no: row.return_no, reason: '已作废' }); continue;
      }
      if (Number(row.status) === 2) {
        skipped.push(row.return_no); skips.push({ id: Number(id), no: row.return_no, reason: '已审核' }); continue;
      }
      await this.postPendingReturn(row);
      await this.db.execute(
        'UPDATE purchase_return SET status=2, audit_by=?, audit_at=NOW(), audit_by_id=? WHERE id=? AND store_id=?',
        [name, currentUser().userId, Number(id), Number(row.store_id)],
      );
      await this.writeOpLog('审核采购退货单', row.return_no, { id: Number(id) });
      count += 1;
    }
    return { count, skipped, skips };
  }

  /**
   * 审核时补做退货冲减（1.33.5）：只有 stock_posted=0 的待审核单才需要，
   * 已冲减的单据直接返回 false，由调用方只改状态。
   */
  private async postPendingReturn(row: any): Promise<boolean> {
    if (Number(row.stock_posted ?? 1) === 1) return false;
    const storeId = Number(row.store_id);
    const returnId = Number(row.id);
    const items = await this.db.query<any[]>(
      'SELECT * FROM purchase_return_item WHERE return_id=? ORDER BY id', [returnId],
    );
    const wh = Number(row.warehouse_id) || (await this.defaultWarehouseId(this.db, storeId));
    await this.assertWarehouseUnlocked(this.db, storeId, wh);
    // 冲减前再核一次库存：保存之后货可能已经被卖掉，审核时不够就直接拦下
    for (const it of items) {
      const inv = await this.db.one<any>(
        'SELECT available_quantity FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?',
        [storeId, wh, Number(it.product_id)],
      );
      if (!inv || new Decimal(inv.available_quantity ?? 0).lt(new Decimal(it.qty))) {
        const p = await this.db.one<any>('SELECT name FROM product WHERE id=?', [Number(it.product_id)]);
        throw new BizException(Code.STOCK_NOT_ENOUGH, `${p?.name ?? '商品'} 库存不足，无法审核这张退货单`);
      }
    }
    await this.db.transaction(async (tx) => {
      await this.postReturnAccounting(tx, {
        storeId, returnId, returnNo: String(row.return_no),
        supplierId: Number(row.supplier_id ?? 0), warehouseId: wh,
        totalAmount: new Decimal(row.total_amount ?? 0),
      }, items.map((it: any) => ({
        productId: Number(it.product_id),
        qty: new Decimal(it.qty ?? 0),
        price: new Decimal(it.price ?? 0),
        amount: new Decimal(it.amount ?? 0),
      })));
    });
    return true;
  }

  /** 导出采购退货单 CSV（筛选条件与列表一致） */
  async exportPurchaseReturns(f: any = {}) {
    const data = await this.listPurchaseReturns(f, 1, 5000);
    const head = ['退货单号', '审核状态', '供应商编码', '供应商', '退货仓', '关联单号', '制单人', '制单日期',
      '退货日期', '数量合计', '单据金额', '审核人', '审核日期', '备注'];
    const rows = data.records.map((r: any) => [
      r.returnNo, r.status === 2 ? '已生效' : '待审核', r.supplierCode, r.supplierName,
      r.warehouseName, r.relatedNo, r.operatorName, this.dateTimeText(r.createdAt), r.returnDate,
      Number(r.totalQty || 0).toFixed(3), Number(r.totalAmount || 0).toFixed(2),
      r.auditBy, r.auditAt ? this.dateTimeText(r.auditAt) : '', r.remark,
    ]);
    const csv = '\uFEFF' + [head, ...rows]
      .map((row) => row.map((v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\r\n');
    return csv;
  }

  // ---------------- 其他入库 / 其他出库 ----------------
  async listOtherStocks(type: number, f: any = {}, page = 1, size = 20) {
    // 缺 type 时会传出 NaN，SQL 变成 where type=NaN 直接报「未知列」，这里先挡住
    if (![5, 6, 7].includes(Number(type))) {
      throw new BizException(Code.PARAM_ERROR, '缺少单据类型 type（5 入库 / 6 出库 / 7 报损）');
    }
    const user = currentUser();
    const storeId = user.isHeadquarters
      ? (Number(f.storeId) > 0 ? Number(f.storeId) : 0)
      : currentStoreId();
    const where = storeId > 0 ? ['co.store_id=?', 'co.type=?'] : ['co.type=?'];
    const params: any[] = storeId > 0 ? [storeId, type] : [type];
    if (Number(f.warehouseId) > 0) { where.push('co.warehouse_id=?'); params.push(Number(f.warehouseId)); }
    if (f.no) { where.push('co.change_no LIKE ?'); params.push(`%${f.no}%`); }
    if (f.productName) { where.push('p.name LIKE ?'); params.push(`%${f.productName}%`); }
    if (f.dateFrom) { where.push('co.created_at>=?'); params.push(`${f.dateFrom} 00:00:00`); }
    if (f.dateTo) { where.push('co.created_at<=?'); params.push(`${f.dateTo} 23:59:59`); }
    const keyword = f.keyword;
    if (keyword) {
      where.push('(co.change_no LIKE ? OR p.name LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`);
    }
    const w = where.join(' AND ');
    const from = `FROM stock_change_order co LEFT JOIN stock_change_item ci ON ci.change_id=co.id
      LEFT JOIN product p ON p.id=ci.product_id`;
    const total = (await this.db.one<any>(`SELECT COUNT(DISTINCT co.id) c ${from} WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT co.*, GROUP_CONCAT(p.name) product_names, SUM(ci.qty) total_qty ${from}
       WHERE ${w} GROUP BY co.id ORDER BY co.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    const text = type === 5 ? '其他入库' : type === 6 ? '其他出库' : '报损';
    return {
      records: rows.map((r) => ({
        id: r.id, changeNo: r.change_no, type: Number(r.type), typeText: text,
        productNames: r.product_names ?? '', totalQty: Number(r.total_qty ?? 0),
        totalAmount: Number(r.total_amount ?? 0), remark: r.remark ?? undefined,
        createdAt: r.created_at,
      })),
      total, page, size,
    };
  }

  /** type: 5其他入库 6其他出库 7报损；qty 正数，内部按类型决定增减 */
  async createOtherStock(type: number, body: any) {
    const storeId = currentStoreId();
    // 门店档案「允许出入库」：没开就不能做其他出入库（入库/出库/报损）
    await assertStoreInout(this.db, storeId);
    const warehouseId = Number(body?.warehouseId) || await this.defaultWarehouseId(this.db, storeId);
    await this.assertWarehouseUnlocked(this.db, storeId, warehouseId);
    if (![5, 6, 7].includes(type)) throw new BizException(Code.PARAM_ERROR, '单据类型不支持');
    if (!body?.items?.length) throw new BizException(Code.PARAM_ERROR, '明细不能为空');
    const sign = type === 5 ? 1 : -1;
    const lines: Array<{
      productId: number; qty: Decimal; price: Decimal; amount: Decimal;
      packageName: string | null; qtyPkg: Decimal | null;
    }> = [];
    let totalQty = new Decimal(0);
    let totalAmount = new Decimal(0);
    for (const it of body.items) {
      const productId = Number(it.productId);
      // 传 packageId 时 qty 是包装数量，折成最小包装出/入库
      let qty = new Decimal(it.qty);
      let packageName: string | null = null;
      let qtyPkg: Decimal | null = null;
      if (it.packageId) {
        const pk = await this.db.one<any>(
          'SELECT id,name,factor FROM product_package WHERE id=? AND product_id=? AND status=1',
          [Number(it.packageId), productId],
        );
        if (!pk) throw new BizException(Code.PARAM_ERROR, '所选包装不存在或不属于该商品');
        packageName = pk.name;
        qtyPkg = new Decimal(it.qty);
        qty = new Decimal(toBaseQty(qtyPkg.toNumber(), Number(pk.factor)));
      }
      if (qty.lte(0)) throw new BizException(Code.PARAM_ERROR, '数量必须大于 0');
      const inv = await this.db.one<any>(
        'SELECT cost_price, available_quantity FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=?',
        [storeId, warehouseId, productId],
      );
      if (sign < 0 && (!inv || new Decimal(inv.available_quantity ?? 0).lt(qty))) {
        throw new BizException(Code.STOCK_NOT_ENOUGH, '商品库存不足');
      }
      const price = new Decimal(it.price ?? inv?.cost_price ?? 0);
      const amount = qty.mul(price).toDecimalPlaces(2);
      lines.push({ productId, qty, price, amount, packageName, qtyPkg });
      totalQty = totalQty.add(qty);
      totalAmount = totalAmount.add(amount);
    }
    const changeNo = this.seq.orderNo(storeId, type === 5 ? 'QR' : type === 6 ? 'QC' : 'BS');
    return await this.db.transaction(async (tx) => {
      for (const l of lines) {
        await this.applyStockChange(tx, storeId, warehouseId, l.productId, l.qty.mul(sign), l.price);
      }
      const changeId = await tx.insert('stock_change_order', {
        store_id: storeId, change_no: changeNo, type, warehouse_id: warehouseId,
        total_qty: totalQty.toString(), total_amount: totalAmount.toString(), status: 2,
        operator_id: currentUser().userId, remark: body.remark ?? null, created_at: new Date(),
      });
      for (const l of lines) {
        await tx.insert('stock_change_item', {
          change_id: changeId, store_id: storeId, product_id: l.productId,
          qty: l.qty.mul(sign).toString(), cost_price: l.price.toString(), amount: l.amount.toString(), batch_no: null,
          package_name: l.packageName, qty_pkg: l.qtyPkg ? l.qtyPkg.toString() : null,
        });
      }
      return { id: changeId, changeNo };
    });
  }

  async deleteOtherStock(id: number) {
    const storeId = currentStoreId();
    const row = await this.db.one<any>('SELECT * FROM stock_change_order WHERE id=? AND store_id=?', [id, storeId]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '单据不存在');
    if (![5, 6, 7].includes(Number(row.type))) throw new BizException(Code.FORBIDDEN, '该单据不允许删除');
    await this.assertWarehouseUnlocked(this.db, storeId, Number(row.warehouse_id));
    await this.db.transaction(async (tx) => {
      const items = await tx.query<any[]>('SELECT * FROM stock_change_item WHERE change_id=?', [id]);
      for (const it of items) {
        await this.applyStockChange(tx, storeId, Number(row.warehouse_id), Number(it.product_id),
          new Decimal(it.qty).neg(), new Decimal(it.cost_price ?? 0));
      }
      await tx.execute('DELETE FROM stock_change_item WHERE change_id=?', [id]);
      await tx.execute('DELETE FROM stock_change_order WHERE id=?', [id]);
    });
    return { id };
  }

  // ---------------- 库存盘点（全店 / 类别 / 品牌 / 供应商 / 指定商品 / 快速盘点） ----------------

  private checkScopeText(scope: number, scopeName?: string | null) {
    const map: Record<number, string> = { 1: '全店盘点', 2: '类别盘点', 3: '品牌盘点', 4: '供应商盘点', 5: '指定商品' };
    const base = map[Number(scope)] || '全店盘点';
    return scopeName ? `${base}（${scopeName}）` : base;
  }

  private checkStatusText(status: number) {
    const s = Number(status);
    if (s === 2) return '已审核';
    if (s === 4) return '已作废';
    return '盘点中';
  }

  private checkVO(r: any) {
    return {
      id: Number(r.id), checkNo: r.check_no,
      checkType: Number(r.check_type || 2),
      scope: Number(r.check_scope || 1),
      scopeId: Number(r.scope_id || 0),
      scopeName: r.scope_name || '',
      scopeText: this.checkScopeText(Number(r.check_scope || 1), r.scope_name),
      storeId: Number(r.store_id), storeName: r.store_name || '',
      warehouseId: Number(r.warehouse_id), warehouseName: r.warehouse_name || '默认仓',
      checkDate: ymd(r.check_date_only || r.check_date),
      itemCount: Number(r.item_count || 0),
      totalBookQty: Number(r.total_book_qty || 0),
      totalActualQty: Number(r.total_actual_qty || 0),
      diffQty: Number(r.diff_qty || 0),
      diffAmount: Number(r.diff_amount || 0),
      lockStock: Number(r.lock_stock || 0), lockText: Number(r.lock_stock) === 1 ? '锁库' : '不锁库',
      bizMode: Number(r.biz_mode || 1), bizText: Number(r.biz_mode) === 2 ? '营业中盘点' : '停业盘点',
      status: Number(r.status), statusText: this.checkStatusText(Number(r.status)),
      operatorName: r.operator_name || '',
      auditBy: r.audit_by || '',
      // 1.36.8：audit_at 是 Date，直接 String() 会截出英文 "Thu Dec 17 2026"，统一走本地格式化
      auditAt: r.audit_at ? (ymdhms(r.audit_at) || '') : '',
      remark: r.remark || '', createdAt: r.created_at,
    };
  }

  async listStockChecks(f: any = {}, page = 1, size = 20) {
    const user = currentUser();
    const storeId = user.isHeadquarters
      ? (Number(f.storeId) > 0 ? Number(f.storeId) : 0)
      : currentStoreId();
    const where = storeId > 0 ? ['sc.store_id=?'] : ['1=1'];
    const params: any[] = storeId > 0 ? [storeId] : [];
    if (Number(f.warehouseId) > 0) { where.push('sc.warehouse_id=?'); params.push(Number(f.warehouseId)); }
    if (Number(f.scope) > 0) { where.push('sc.check_scope=?'); params.push(Number(f.scope)); }
    if (Number(f.status) > 0) { where.push('sc.status=?'); params.push(Number(f.status)); }
    const kw = f.keyword || f.checkNo;
    if (kw) { where.push('(sc.check_no LIKE ? OR sc.scope_name LIKE ?)'); params.push(`%${kw}%`, `%${kw}%`); }
    // 盘点单日期：先取纯日期列，没有就取原始 check_date（不再套 DATE() 废索引），截止日按次日零点开区间
    if (f.dateFrom) { where.push('COALESCE(sc.check_date_only, sc.check_date)>=?'); params.push(f.dateFrom); }
    if (f.dateTo) { where.push('COALESCE(sc.check_date_only, sc.check_date)<DATE_ADD(?, INTERVAL 1 DAY)'); params.push(f.dateTo); }
    if (f.operator) { where.push('sc.operator_name LIKE ?'); params.push(`%${f.operator}%`); }
    if (f.auditBy) { where.push('sc.audit_by LIKE ?'); params.push(`%${f.auditBy}%`); }
    if (f.remark) { where.push('sc.remark LIKE ?'); params.push(`%${f.remark}%`); }
    if (Number(f.auditStatus) === 1) where.push('sc.status<>2');
    if (Number(f.auditStatus) === 2) where.push('sc.status=2');
    if (Number(f.minAmount) !== 0 && !Number.isNaN(Number(f.minAmount))) { where.push('sc.diff_amount>=?'); params.push(Number(f.minAmount)); }
    if (Number(f.maxAmount) > 0) { where.push('sc.diff_amount<=?'); params.push(Number(f.maxAmount)); }
    const w = where.join(' AND ');
    const sum = await this.db.one<any>(
      `SELECT COUNT(*) c, COALESCE(SUM(sc.diff_amount),0) amt, COALESCE(SUM(sc.diff_qty),0) qty
       FROM stock_check sc WHERE ${w}`, params,
    );
    const rows = await this.db.query<any[]>(
      `SELECT sc.*, w.name warehouse_name, s.name store_name FROM stock_check sc
       LEFT JOIN warehouse w ON w.id=sc.warehouse_id
       LEFT JOIN store s ON s.id=sc.store_id
       WHERE ${w} ORDER BY sc.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size],
    );
    return {
      records: rows.map((r) => this.checkVO(r)),
      total: sum.c, page, size,
      summary: { amount: Number(sum.amt) || 0, qty: Number(sum.qty) || 0 },
    };
  }

  async stockCheckDetail(id: number) {
    const storeId = currentStoreId();
    const r = await this.db.one<any>(
      `SELECT sc.*, w.name warehouse_name, s.name store_name FROM stock_check sc
       LEFT JOIN warehouse w ON w.id=sc.warehouse_id
       LEFT JOIN store s ON s.id=sc.store_id
       WHERE sc.id=? AND sc.store_id=?`, [id, storeId],
    );
    if (!r) throw new BizException(Code.PARAM_ERROR, '盘点单不存在');
    const items = await this.db.query<any[]>('SELECT * FROM stock_check_item WHERE check_id=? ORDER BY id', [id]);
    return {
      ...this.checkVO(r),
      items: items.map((it) => ({
        id: Number(it.id), productId: Number(it.product_id),
        productCode: it.product_code || '', barcode: it.barcode || '',
        productName: it.product_name || '', spec: it.spec || '', unitName: it.unit_name || '',
        bookQty: Number(it.book_qty || 0), actualQty: Number(it.actual_qty || 0),
        diffQty: Number(it.diff_qty || 0), costPrice: Number(it.cost_price || 0),
        diffAmount: Number(it.diff_amount || 0), remark: it.remark || '',
      })),
    };
  }

  /** 新建盘点单：blank=空白单（扫码/检索录入商品），否则按范围带出账面库存 */
  async createStockCheck(body: any) {
    const user = currentUser();
    const storeId = user.isHeadquarters && Number(body?.storeId) > 0 ? Number(body.storeId) : currentStoreId();
    // 门店档案「允许出入库」：没开就不能做库存盘点（盘点会生成出入库单据）
    await assertStoreInout(this.db, storeId);
    const warehouseId = Number(body?.warehouseId) || await this.defaultWarehouseId(this.db, storeId);
    const scope = Number(body?.checkScope) || 1;
    const scopeId = Number(body?.scopeId) || 0;
    const blank = String(body?.mode || '') === 'blank';
    let scopeName = blank ? '空白录入' : '全部商品';
    if (!blank && scope === 2 && scopeId) {
      const c = await this.db.one<any>('SELECT name FROM product_category WHERE id=?', [scopeId]);
      scopeName = c?.name || '类别';
    } else if (!blank && scope === 3 && scopeId) {
      const b = await this.db.one<any>('SELECT name FROM brand WHERE id=?', [scopeId]);
      scopeName = b?.name || '品牌';
    } else if (!blank && scope === 4 && scopeId) {
      const s = await this.db.one<any>('SELECT name FROM supplier WHERE id=?', [scopeId]);
      scopeName = s?.name || '供应商';
    } else if (!blank && scope === 5) {
      scopeName = body?.scopeName || '指定商品';
    }

    const where = ['p.is_deleted=0', 'COALESCE(p.status,1)<>0'];
    const params: any[] = [];
    if (scope === 2 && scopeId) { where.push('p.category_id=?'); params.push(scopeId); }
    if (scope === 3 && scopeId) { where.push('p.brand_id=?'); params.push(scopeId); }
    if (scope === 4 && scopeId) { where.push('p.supplier_id=?'); params.push(scopeId); }
    if (scope === 5) {
      const ids = (body?.productIds || []).map((x: any) => Number(x)).filter((x: number) => x > 0);
      if (!ids.length) throw new BizException(Code.PARAM_ERROR, '指定商品盘点至少要选 1 个商品');
      where.push(`p.id IN (${ids.join(',')})`);
    }
    const includeZero = Number(body?.includeZero) === 1;
    const rows = blank ? [] : await this.db.query<any[]>(
      `SELECT p.id product_id, p.sku, p.barcode, p.name, p.spec, pu.name unit_name,
              COALESCE(i.quantity,0) qty, COALESCE(i.cost_price, p.cost_price, 0) cost_price
       FROM product p
       LEFT JOIN product_unit pu ON pu.id=p.unit_id
       LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=? AND i.warehouse_id=?
       WHERE ${where.join(' AND ')} ${includeZero ? '' : 'AND COALESCE(i.quantity,0)<>0'}
       ORDER BY p.id`, [storeId, warehouseId, ...params],
    );
    if (!blank && !rows.length) throw new BizException(Code.PARAM_ERROR, '所选范围内没有库存商品，无法生成盘点单');

    const checkNo = this.seq.orderNo(storeId, 'PD');
    const asBook = Number(body?.actualAsBook ?? 0) === 1;
    return await this.db.transaction(async (tx) => {
      const id = await tx.insert('stock_check', {
        store_id: storeId, check_no: checkNo, check_type: scope === 5 ? 1 : 2,
        warehouse_id: warehouseId, check_date: new Date(),
        check_date_only: body?.checkDate || ymd(new Date()),
        status: 1,
        operator_id: user.userId, operator_name: user.realName || user.username || '',
        remark: body?.remark ?? null, created_at: new Date(),
        check_scope: scope, scope_id: scopeId || null, scope_name: scopeName,
        lock_stock: Number(body?.lockStock) === 1 ? 1 : 0,
        biz_mode: Number(body?.bizMode) === 2 ? 2 : 1,
        item_count: rows.length,
        total_book_qty: '0', total_actual_qty: '0', diff_qty: '0', diff_amount: '0',
      });
      // 批量插入明细：几千行也只需几条 SQL
      let totalBook = new Decimal(0);
      let totalActual = new Decimal(0);
      let totalAmt = new Decimal(0);
      const lines = rows.map((p) => {
        const book = new Decimal(p.qty || 0);
        const actual = asBook ? book : new Decimal(0);
        const diff = actual.sub(book);
        const cost = new Decimal(p.cost_price || 0);
        totalBook = totalBook.add(book);
        totalActual = totalActual.add(actual);
        totalAmt = totalAmt.add(diff.mul(cost));
        return {
          check_id: id, store_id: storeId, product_id: p.product_id,
          book_qty: book.toString(), actual_qty: actual.toString(), diff_qty: diff.toString(),
          product_code: p.sku, barcode: p.barcode, product_name: p.name,
          spec: p.spec, unit_name: p.unit_name, cost_price: cost.toFixed(2),
          diff_amount: diff.mul(cost).toDecimalPlaces(2).toString(),
        };
      });
      const COLS = ['check_id', 'store_id', 'product_id', 'book_qty', 'actual_qty', 'diff_qty',
        'product_code', 'barcode', 'product_name', 'spec', 'unit_name', 'cost_price', 'diff_amount'];
      const CHUNK = 300;
      for (let i = 0; i < lines.length; i += CHUNK) {
        const part = lines.slice(i, i + CHUNK);
        const params: any[] = [];
        const values = part.map((row: any) => '(' + COLS.map((c) => { params.push(row[c] ?? null); return '?'; }).join(',') + ')');
        await tx.execute(`INSERT INTO stock_check_item (${COLS.join(',')}) VALUES ${values.join(',')}`, params);
      }
      await tx.update('stock_check', id, {
        total_book_qty: totalBook.toString(), total_actual_qty: totalActual.toString(),
        diff_qty: totalActual.sub(totalBook).toString(),
        diff_amount: totalAmt.toDecimalPlaces(2).toString(),
      });
      return { id, checkNo, itemCount: rows.length, scope, scopeName };
    });
  }

  /** 保存盘点明细（可扫码补录不在范围内的商品） */
  async saveStockCheck(id: number, body: any) {
    const storeId = currentStoreId();
    const check = await this.db.one<any>('SELECT * FROM stock_check WHERE id=? AND store_id=?', [id, storeId]);
    if (!check) throw new BizException(Code.PARAM_ERROR, '盘点单不存在');
    if (Number(check.status) === 2) throw new BizException(Code.FORBIDDEN, '盘点单已审核，不能修改');
    const items = body?.items || [];
    if (!items.length) throw new BizException(Code.PARAM_ERROR, '盘点明细不能为空');
    return await this.db.transaction(async (tx) => {
      // 一次性取出现有明细，避免逐行 SELECT
      const existRows = await tx.query<any[]>(
        'SELECT id, product_id, book_qty, cost_price FROM stock_check_item WHERE check_id=?', [id],
      );
      const exist = new Map<number, any>();
      for (const r of existRows) exist.set(Number(r.product_id), r);

      const ids: number[] = [];
      const actArr: string[] = [];
      const difArr: string[] = [];
      const amtArr: string[] = [];

      for (const it of items) {
        const productId = Number(it.productId);
        if (!(productId > 0)) continue;
        const actual = new Decimal(it.actualQty ?? 0);
        // 历史账面可能是负数（负库存），此时实盘沿用负数不视为错误，只拦异常值
        if (actual.lt(-1000000)) throw new BizException(Code.PARAM_ERROR, '实盘数量异常');
        const row = exist.get(productId);
        if (row) {
          const bookQ = new Decimal(row.book_qty || 0);
          const cost = new Decimal(row.cost_price || 0);
          ids.push(Number(row.id));
          actArr.push(actual.toString());
          difArr.push(actual.sub(bookQ).toString());
          amtArr.push(actual.sub(bookQ).mul(cost).toDecimalPlaces(2).toString());
        } else {
          // 明细里没有的商品：按当前账面新增一行
          const p = await tx.one<any>(
            `SELECT p.id, p.sku, p.barcode, p.name, p.spec, pu.name unit_name,
                    COALESCE(i.quantity,0) qty, COALESCE(i.cost_price, p.cost_price, 0) cost_price
             FROM product p
             LEFT JOIN product_unit pu ON pu.id=p.unit_id
             LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=? AND i.warehouse_id=?
             WHERE p.id=?`, [storeId, check.warehouse_id, productId],
          );
          if (!p) continue;
          const bookQ = new Decimal(p.qty || 0);
          const cost = new Decimal(p.cost_price || 0);
          await tx.insert('stock_check_item', {
            check_id: id, store_id: storeId, product_id: productId,
            book_qty: bookQ.toString(), actual_qty: actual.toString(),
            diff_qty: actual.sub(bookQ).toString(),
            product_code: p.sku, barcode: p.barcode, product_name: p.name, spec: p.spec,
            unit_name: p.unit_name, cost_price: cost.toFixed(2),
            diff_amount: actual.sub(bookQ).mul(cost).toDecimalPlaces(2).toString(),
            remark: it.remark ?? null,
          });
        }
      }

      // 分批 CASE 批量更新，几百行一次，避免上千次往返
      const CHUNK = 300;
      for (let i = 0; i < ids.length; i += CHUNK) {
        const chunkIds = ids.slice(i, i + CHUNK);
        const caseOf = (arr: string[]) => 'CASE id ' + chunkIds
          .map((cid, k) => `WHEN ${cid} THEN '${arr[i + k]}'`).join(' ') + ' END';
        await tx.execute(
          `UPDATE stock_check_item SET actual_qty=${caseOf(actArr)}, diff_qty=${caseOf(difArr)}, diff_amount=${caseOf(amtArr)}
           WHERE check_id=? AND id IN (${chunkIds.join(',')})`, [id],
        );
      }

      // 本次提交里没有的商品 = 用户在盘点工作区移除了该行，同步删掉
      const keep = new Set<number>();
      for (const it of items) {
        const pid = Number(it.productId);
        if (pid > 0) keep.add(pid);
      }
      const dropIds = existRows
        .filter((r) => !keep.has(Number(r.product_id)))
        .map((r) => Number(r.id));
      for (let i = 0; i < dropIds.length; i += CHUNK) {
        const chunk = dropIds.slice(i, i + CHUNK);
        await tx.execute(
          `DELETE FROM stock_check_item WHERE check_id=? AND id IN (${chunk.join(',')})`, [id],
        );
      }

      // 汇总按明细表全量重算，不依赖本次提交的条数
      await tx.query(
        `UPDATE stock_check sc SET
           item_count=(SELECT COUNT(*) FROM stock_check_item WHERE check_id=?),
           total_book_qty=(SELECT COALESCE(SUM(book_qty),0) FROM stock_check_item WHERE check_id=?),
           total_actual_qty=(SELECT COALESCE(SUM(actual_qty),0) FROM stock_check_item WHERE check_id=?),
           diff_qty=(SELECT COALESCE(SUM(diff_qty),0) FROM stock_check_item WHERE check_id=?),
           diff_amount=(SELECT COALESCE(SUM(diff_amount),0) FROM stock_check_item WHERE check_id=?),
           updated_at=NOW()
         WHERE id=?`, [id, id, id, id, id, id],
      );
      const sum = await tx.one<any>(
        'SELECT item_count, diff_amount FROM stock_check WHERE id=?', [id],
      );
      return { id, itemCount: Number(sum?.item_count || 0), diffAmount: Number(sum?.diff_amount || 0) };
    });
  }

  /** 审核盘点单：按盘盈盘亏调整库存并写 type=11 流水 */
  async auditStockCheck(id: number) {
    const user = currentUser();
    const storeId = currentStoreId();
    const check = await this.db.one<any>('SELECT * FROM stock_check WHERE id=? AND store_id=?', [id, storeId]);
    if (!check) throw new BizException(Code.PARAM_ERROR, '盘点单不存在');
    if (Number(check.status) === 2) throw new BizException(Code.FORBIDDEN, '盘点单已审核');
    const items = await this.db.query<any[]>('SELECT * FROM stock_check_item WHERE check_id=?', [id]);
    await this.db.transaction(async (tx) => {
      const lines: Array<{ productId: number; qty: Decimal; price: Decimal; amount: Decimal }> = [];
      for (const it of items) {
        const diff = new Decimal(it.diff_qty ?? 0);
        if (diff.eq(0)) continue;
        const price = new Decimal(it.cost_price ?? 0);
        await this.applyStockChange(tx, storeId, Number(check.warehouse_id), Number(it.product_id), diff, price);
        lines.push({ productId: Number(it.product_id), qty: diff.abs(), price, amount: diff.abs().mul(price).toDecimalPlaces(2) });
      }
      if (lines.length) {
        await this.insertStockChange(tx, storeId, Number(check.warehouse_id), 'PD', 11, check.check_no, lines);
      }
      await tx.update('stock_check', id, {
        status: 2, audit_by: user.realName || user.username || '',
        audit_by_id: user.userId ?? null, audit_at: new Date(),
      });
    });
    await this.insertAuditLog('盘点单审核', check.check_no, { id, diffAmount: check.diff_amount });
    return { id, status: 2 };
  }

  /** 反审核盘点单：按差异反向回滚库存（限主管权限） */
  async unauditStockCheck(id: number) {
    requirePerm('stock:check:unaudit', '盘点反审核');
    const storeId = currentStoreId();
    const check = await this.db.one<any>('SELECT * FROM stock_check WHERE id=? AND store_id=?', [id, storeId]);
    if (!check) throw new BizException(Code.PARAM_ERROR, '盘点单不存在');
    if (Number(check.status) !== 2) throw new BizException(Code.PARAM_ERROR, '盘点单未审核，无需反审核');
    const items = await this.db.query<any[]>('SELECT * FROM stock_check_item WHERE check_id=?', [id]);
    await this.db.transaction(async (tx) => {
      const lines: Array<{ productId: number; qty: Decimal; price: Decimal; amount: Decimal }> = [];
      for (const it of items) {
        const diff = new Decimal(it.diff_qty ?? 0);
        if (diff.eq(0)) continue;
        const price = new Decimal(it.cost_price ?? 0);
        await this.applyStockChange(tx, storeId, Number(check.warehouse_id), Number(it.product_id), diff.neg(), price);
        lines.push({ productId: Number(it.product_id), qty: diff.abs(), price, amount: diff.abs().mul(price).toDecimalPlaces(2) });
      }
      if (lines.length) {
        await this.insertStockChange(tx, storeId, Number(check.warehouse_id), 'PDX', 11, check.check_no, lines);
      }
      await tx.update('stock_check', id, { status: 1, audit_by: null, audit_by_id: null, audit_at: null });
    });
    await this.insertAuditLog('盘点单反审核', check.check_no, { id });
    return { id, status: 1 };
  }

  async deleteStockCheck(id: number) {
    const storeId = currentStoreId();
    const row = await this.db.one<any>('SELECT * FROM stock_check WHERE id=? AND store_id=?', [id, storeId]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '盘点单不存在');
    if (Number(row.status) === 2) throw new BizException(Code.FORBIDDEN, '已审核的盘点单不能删除；如需删除请先反审核');
    await this.db.transaction(async (tx) => {
      await tx.execute('DELETE FROM stock_check_item WHERE check_id=?', [id]);
      await tx.execute('DELETE FROM stock_check WHERE id=?', [id]);
    });
    return { id };
  }

  /**
   * 盘点差异单：每张已审核盘点单的差异明细（账面 / 实盘 / 差异 / 盈亏），供查询与打印
   * 支持 from / to / keyword / warehouseId / onlyDiff / page / size
   */
  async stockCheckDiffReport(q: any = {}) {
    const storeId = currentStoreId();
    const where: string[] = storeId > 0 ? ['sc.status=2', 'sc.store_id=?'] : ['sc.status=2'];
    const params: any[] = storeId > 0 ? [storeId] : [];
    if (q.from) { where.push('sc.check_date_only>=?'); params.push(q.from); }
    if (q.to) { where.push('sc.check_date_only<=?'); params.push(q.to); }
    if (Number(q.warehouseId) > 0) { where.push('sc.warehouse_id=?'); params.push(Number(q.warehouseId)); }
    if (q.keyword) {
      where.push('(sc.check_no LIKE ? OR i.product_name LIKE ? OR i.barcode LIKE ? OR i.product_code LIKE ?)');
      const k = `%${q.keyword}%`;
      params.push(k, k, k, k);
    }
    const onlyDiff = q.onlyDiff === undefined ? true : Number(q.onlyDiff) === 1;
    const w = where.join(' AND ') + (onlyDiff ? ' AND i.diff_qty<>0' : '');
    const page = Math.max(1, Number(q.page) || 1);
    const size = Math.min(1000, Math.max(1, Number(q.size) || 50));

    const agg = await this.db.one<any>(
      `SELECT COUNT(*) rows_cnt,
              COALESCE(SUM(CASE WHEN i.diff_qty>0 THEN i.diff_qty ELSE 0 END),0) gain_qty,
              COALESCE(SUM(CASE WHEN i.diff_qty>0 THEN i.diff_amount ELSE 0 END),0) gain_amount,
              COALESCE(SUM(CASE WHEN i.diff_qty<0 THEN i.diff_qty ELSE 0 END),0) loss_qty,
              COALESCE(SUM(CASE WHEN i.diff_qty<0 THEN i.diff_amount ELSE 0 END),0) loss_amount,
              COALESCE(SUM(i.diff_qty),0) net_qty,
              COALESCE(SUM(i.diff_amount),0) net_amount,
              COUNT(DISTINCT sc.id) check_cnt
         FROM stock_check_item i JOIN stock_check sc ON sc.id=i.check_id
        WHERE ${w}`, params,
    );
    const rows = await this.db.query<any[]>(
      `SELECT i.id, i.check_id, sc.check_no, sc.check_date_only check_date, sc.biz_mode,
              sc.warehouse_id, w.name warehouse_name, sc.audit_at,
              i.product_code, i.barcode, i.product_name, i.spec, i.unit_name,
              i.book_qty, i.actual_qty, i.diff_qty, i.cost_price, i.diff_amount
         FROM stock_check_item i
         JOIN stock_check sc ON sc.id=i.check_id
         LEFT JOIN warehouse w ON w.id=sc.warehouse_id
        WHERE ${w}
        ORDER BY sc.check_date_only DESC, sc.id DESC, i.id
        LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size],
    );
    return {
      records: rows.map((r) => ({
        id: Number(r.id), checkId: Number(r.check_id), checkNo: r.check_no,
        checkDate: ymd(r.check_date), warehouseName: r.warehouse_name || '',
        auditTime: r.audit_at ? ymdhms(r.audit_at) : null,
        productCode: r.product_code || '', barcode: r.barcode || '', productName: r.product_name || '',
        spec: r.spec || '', unitName: r.unit_name || '',
        bookQty: Number(r.book_qty || 0), actualQty: Number(r.actual_qty || 0),
        diffQty: Number(r.diff_qty || 0), costPrice: Number(r.cost_price || 0),
        diffAmount: Number(r.diff_amount || 0),
      })),
      total: Number(agg?.rows_cnt || 0),
      page, size,
      totals: {
        checkCount: Number(agg?.check_cnt || 0),
        gainQty: Number(agg?.gain_qty || 0), gainAmount: Number(agg?.gain_amount || 0),
        lossQty: Number(agg?.loss_qty || 0), lossAmount: Number(agg?.loss_amount || 0),
        netQty: Number(agg?.net_qty || 0), netAmount: Number(agg?.net_amount || 0),
      },
    };
  }

  async exportStockChecks(f: any = {}) {
    const data = await this.listStockChecks(f, 1, 5000);
    const head = ['盘点单号', '盘点类型', '范围', '盘点机构', '盘点仓库', '盘点日期', '明细数',
      '账面数量', '实盘数量', '差异数量', '盈亏金额', '锁库', '盘点方式', '状态', '制单人', '审核人', '审核时间', '备注'];
    const lines = [head.join(',')];
    for (const r of data.records) {
      lines.push([
        r.checkNo, r.checkType === 1 ? '快速盘点' : '盘点单', r.scopeText, r.storeName, r.warehouseName,
        r.checkDate, r.itemCount, r.totalBookQty, r.totalActualQty, r.diffQty, r.diffAmount,
        r.lockText, r.bizText, r.statusText, r.operatorName, r.auditBy, r.auditAt,
        String(r.remark || '').replace(/[,\r\n]/g, ' '),
      ].join(','));
    }
    return '\uFEFF' + lines.join('\r\n');
  }

  /** 快速盘点：按条码/名称/编码检索商品并带出账面数量 */
  async quickCheckProducts(f: any = {}) {
    const storeId = currentStoreId();
    const warehouseId = Number(f.warehouseId) || await this.defaultWarehouseId(this.db, storeId);
    const where = ['p.is_deleted=0', 'COALESCE(p.status,1)<>0'];
    const params: any[] = [storeId, warehouseId];
    const kw = f.keyword || f.productName;
    if (kw) {
      where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ? OR p.mnemonic LIKE ?)');
      params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`);
    }
    if (f.barcode) { where.push('p.barcode LIKE ?'); params.push(`%${f.barcode}%`); }
    if (f.code) { where.push('p.sku LIKE ?'); params.push(`%${f.code}%`); }
    if (f.productName) { where.push('p.name LIKE ?'); params.push(`%${f.productName}%`); }
    if (Number(f.categoryId) > 0) { where.push('p.category_id=?'); params.push(Number(f.categoryId)); }
    if (Number(f.onlyStock) === 1) where.push('COALESCE(i.quantity,0)<>0');
    const page = Math.max(1, Number(f.page) || 1);
    const size = Math.min(500, Number(f.size) || 50);
    const w = where.join(' AND ');
    const total = (await this.db.one<any>(
      `SELECT COUNT(*) c FROM product p
       LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=? AND i.warehouse_id=?
       WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT p.id product_id, p.sku, p.barcode, p.name, p.spec, p.mnemonic,
              pu.name unit_name, pc.name category_name,
              COALESCE(i.quantity,0) qty, COALESCE(i.locked_quantity,0) locked_qty,
              COALESCE(i.cost_price, p.cost_price, 0) cost_price, p.sale_price
       FROM product p
       LEFT JOIN product_unit pu ON pu.id=p.unit_id
       LEFT JOIN product_category pc ON pc.id=p.category_id
       LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=? AND i.warehouse_id=?
       WHERE ${w} ORDER BY p.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size],
    );
    return {
      warehouseId, total, page, size,
      records: rows.map((r) => ({
        productId: Number(r.product_id), productCode: r.sku, barcode: r.barcode || '',
        productName: r.name, spec: r.spec || '', unitName: r.unit_name || '',
        categoryName: r.category_name || '', mnemonic: r.mnemonic || '',
        bookQty: Number(r.qty || 0), lockedQty: Number(r.locked_qty || 0),
        costPrice: Number(r.cost_price || 0), salePrice: Number(r.sale_price || 0),
      })),
    };
  }

  /** 快速盘点：保存（可选直接审核） */
  async submitQuickCheck(body: any) {
    const items = (body?.items || []).filter((i: any) => Number(i.productId) > 0);
    if (!items.length) throw new BizException(Code.PARAM_ERROR, '请至少选择一个盘点商品并录入实盘数量');
    const created = await this.createStockCheck({
      storeId: body?.storeId, warehouseId: body?.warehouseId, checkScope: 5,
      scopeName: '快速盘点', productIds: items.map((i: any) => Number(i.productId)),
      actualAsBook: 0, remark: body?.remark, checkDate: body?.checkDate,
      bizMode: body?.bizMode, lockStock: 0,
    });
    await this.saveStockCheck(created.id, { items });
    if (Number(body?.autoAudit) === 1) await this.auditStockCheck(created.id);
    return { ...created, audited: Number(body?.autoAudit) === 1 };
  }

  /** 盘点操作日志（模块记为库存管理，避免与采购日志混淆） */
  private async insertAuditLog(operation: string, target: string, params?: any) {
    try {
      const u = currentUser();
      await this.db.insert('sys_operation_log', {
        store_id: currentStoreId(),
        user_id: u.userId ?? null,
        module: '库存管理',
        operation: `${operation} ${target || ''}`.trim().slice(0, 190),
        method: 'POST',
        params: params === undefined ? null : JSON.stringify(params).slice(0, 2000),
        success: 1,
        cost_ms: 0,
        created_at: new Date(),
      });
    } catch { /* 日志失败不影响业务 */ }
  }

  // ---------------- 进销存汇总 ----------------

  async rebuildInventorySummary(date?: string) {
    const statDate = date || todayYmd();
    const sid = currentStoreId();
    if (sid > 0) return this.rebuildSummaryOne(sid, statDate);
    // 总部未选门店：把每家门店铺个遍，否则点「重建」等于什么都没生成
    const stores = await this.db.query<any[]>('SELECT id FROM store WHERE is_deleted=0 OR is_deleted IS NULL');
    let count = 0;
    let products = 0;
    for (const s of stores) {
      const r = await this.rebuildSummaryOne(Number(s.id), statDate);
      count += 1;
      products += r.count;
    }
    return { date: statDate, stores: count, count: products };
  }

  private async rebuildSummaryOne(storeId: number, statDate: string) {
    // 按流水口径重算当日进销存：期初 = 期末 - 入库 + 出库
    // 入库类型：1采购入库 5其他入库 9转仓入 11盘点溢余
    // 出库类型：2采购退货 3销售出库 4销售退单(冲减) 6其他出库 7报损 8转仓出 10调价
    // 库存按「商品」汇总，不能按仓库行遍历：汇总表是 (门店, 日期, 商品) 维度，
    // 同一商品分布在多个仓库时会重复插入触发唯一键冲突。
    const rows = await this.db.query<any[]>(
      `SELECT i.product_id,
              SUM(i.quantity) quantity,
              CASE WHEN SUM(i.quantity)<>0
                   THEN SUM(i.quantity*i.cost_price)/SUM(i.quantity)
                   ELSE AVG(i.cost_price) END cost_price,
              MAX(p.name) product_name
       FROM inventory i LEFT JOIN product p ON p.id=i.product_id
       WHERE i.store_id=? GROUP BY i.product_id`, [storeId],
    );
    // 流水按商品汇总。同门店的仓间调拨（type 8/9 且对方仓仍在同一门店）属于内部移库，
    // 不计入进销存的入库/出库，否则报表会被内部搬货虚增。
    const flow = await this.db.query<any[]>(
      `SELECT ci.product_id,
              SUM(CASE WHEN co.type IN (1,5,11) THEN ci.qty
                       WHEN co.type=9 AND IFNULL(tw.store_id,-1)<>co.store_id THEN ci.qty
                       ELSE 0 END) in_qty,
              SUM(CASE WHEN co.type IN (2,3,6,7,10) THEN ci.qty
                       WHEN co.type=8 AND IFNULL(tw.store_id,-1)<>co.store_id THEN ci.qty
                       ELSE 0 END) out_qty,
              SUM(CASE WHEN co.type=4 THEN ci.qty ELSE 0 END) refund_qty
       FROM stock_change_item ci
       JOIN stock_change_order co ON co.id=ci.change_id
       LEFT JOIN warehouse tw ON tw.id=co.to_warehouse_id
       WHERE co.store_id=? AND co.status=2 AND co.created_at >= ? AND co.created_at < DATE_ADD(?, INTERVAL 1 DAY)
       GROUP BY ci.product_id`, [storeId, statDate, statDate],
    );
    const flowMap = new Map<number, any>(flow.map((f) => [Number(f.product_id), f]));
    let inserted = 0;
    await this.db.transaction(async (tx) => {
      await tx.execute('DELETE FROM rpt_inventory_summary WHERE store_id=? AND stat_date=?', [storeId, statDate]);
      for (const r of rows) {
        const f = flowMap.get(Number(r.product_id));
        const inQty = new Decimal(f?.in_qty ?? 0);
        const outQty = new Decimal(f?.out_qty ?? 0);
        const refundQty = new Decimal(f?.refund_qty ?? 0);
        const endQty = new Decimal(r.quantity ?? 0);
        // 销售退单入库已在 end_qty 中体现，出库量按「销售出库 - 销售退单」净额计算
        const netOut = outQty.sub(refundQty);
        const beginQty = endQty.sub(inQty).add(netOut);
        // 期末、入库、出库全为 0 的商品当天等于没这个商品，不写汇总行，
        // 否则 3000 个商品 × 每天会给表里塞几千行 0，报表也全是噪音。
        if (endQty.isZero() && inQty.isZero() && netOut.isZero()) continue;
        await tx.insert('rpt_inventory_summary', {
          store_id: storeId, stat_date: statDate, product_id: r.product_id,
          begin_qty: beginQty.toString(), in_qty: inQty.toString(), out_qty: netOut.toString(),
          end_qty: endQty.toString(),
          cost_amount: endQty.mul(r.cost_price ?? 0).toFixed(2),
        });
        inserted += 1;
      }
    });
    return { date: statDate, count: inserted };
  }

  /**
   * 补齐缺失的日报快照（懒生成 / 日结共用）。
   * storeId=0 表示总部的「全部门店」，逐店处理。
   * 只补「该店该日确实有已审核库存变动」的日子：没流水的日子空跑一遍只会写满 0 行。
   * 已生成过的日子直接跳过，重复调用不会重算，也不会覆盖人工重算过的结果。
   */
  private async ensureSummaryForDates(storeId: number, dates: string[]) {
    const days = dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')));
    if (!days.length) return 0;
    const stores = storeId > 0
      ? [storeId]
      : (await this.db.query<any[]>('SELECT id FROM store WHERE is_deleted=0 OR is_deleted IS NULL')).map((s) => Number(s.id));
    let made = 0;
    for (const sid of stores) {
      const existRows = await this.db.query<any[]>(
        'SELECT DISTINCT stat_date d FROM rpt_inventory_summary WHERE store_id=? AND stat_date IN (?)',
        [sid, days],
      );
      const exist = new Set(existRows.map((r) => ymd(r.d)));
      const missing = days.filter((d) => !exist.has(d));
      if (!missing.length) continue;
      // 缺哪几天补哪几天：先按最小/最大缺日取一个半开区间把候选日捞出来，再在内存里比对缺日集合。
      // 坑：原来写 DATE(created_at) IN (?)，函数套在列上索引全废，补历史日会全表扫 stock_change_order。
      const dayLo = missing.slice().sort()[0];
      const dayHi = missing.slice().sort()[missing.length - 1];
      const flowRows = await this.db.query<any[]>(
        `SELECT DISTINCT DATE(created_at) d FROM stock_change_order
          WHERE store_id=? AND status=2 AND created_at>=? AND created_at<DATE_ADD(?, INTERVAL 1 DAY)`,
        [sid, dayLo, dayHi],
      );
      for (const f of flowRows) {
        const d = ymd(f.d);
        if (!missing.includes(d)) continue;
        await this.rebuildSummaryOne(sid, d);
        made += 1;
      }
    }
    return made;
  }

  async listInventorySummary(f: any = {}, page = 1, size = 20) {
    const user = currentUser();
    const storeId = user.isHeadquarters
      ? (Number(f.storeId) > 0 ? Number(f.storeId) : 0)
      : currentStoreId();
    // 查今天/昨天时先补齐快照：原来日报只认人工重算的结果，当天有销售也看不见
    const today = todayYmd();
    const fillDays: string[] = [];
    if (f.date) fillDays.push(String(f.date));
    else {
      const from = f.dateFrom ? String(f.dateFrom) : '';
      const to = f.dateTo ? String(f.dateTo) : '';
      const yesterday = addDaysYmd(today, -1);
      // 区间里只挑今天和昨天补，更早的日子倒推期初会失真
      for (const d of [from, to]) if (d === today || d === yesterday) fillDays.push(d);
    }
    if (fillDays.length) await this.ensureSummaryForDates(storeId, fillDays);
    const where = storeId > 0 ? ['s.store_id=?'] : ['1=1'];
    const params: any[] = storeId > 0 ? [storeId] : [];
    if (f.date) { where.push('s.stat_date=?'); params.push(f.date); }
    if (f.dateFrom) { where.push('s.stat_date>=?'); params.push(f.dateFrom); }
    if (f.dateTo) { where.push('s.stat_date<=?'); params.push(f.dateTo); }
    // 默认只看当天真发生进出的商品：商品档案几千条、绝大多数当天没动，
    // 把全量快照铺在页面上就是几千行 0，用户根本没法看。
    // 需要盘点全量库存快照时前端勾「含无变动」，传 all=1 关掉这段条件。
    if (String(f.all) !== '1') where.push('(s.in_qty<>0 OR s.out_qty<>0)');
    if (Number(f.categoryId) > 0) {
      const ids = await this.categoryDescendants(Number(f.categoryId));
      where.push('p.category_id IN (?)'); params.push(ids);
    }
    if (f.sku) { where.push('p.sku LIKE ?'); params.push(`%${f.sku}%`); }
    const keyword = f.keyword;
    if (keyword) { where.push('(p.name LIKE ? OR p.sku LIKE ?)'); params.push(`%${keyword}%`, `%${keyword}%`); }
    const w = where.join(' AND ');
    // 总部看的是多家门店的数据，必须带上门店名，否则同样的商品名分不清是哪家店
    const from = `FROM rpt_inventory_summary s LEFT JOIN product p ON p.id=s.product_id
       LEFT JOIN store st ON st.id=s.store_id`;
    const total = (await this.db.one<any>(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT s.*, p.name product_name, p.sku, st.name store_name, st.code store_code ${from} WHERE ${w}
       ORDER BY s.stat_date DESC, s.store_id, s.id LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size],
    );
    return {
      records: rows.map((r) => ({
        id: r.id, statDate: ymd(r.stat_date),
        storeId: r.store_id,
        storeName: r.store_name || (r.store_code ? `未命名门店 ${r.store_code}` : `#${r.store_id}`),
        productId: r.product_id, productName: r.product_name ?? `#${r.product_id}`, sku: r.sku ?? undefined,
        beginQty: Number(r.begin_qty), inQty: Number(r.in_qty), outQty: Number(r.out_qty),
        endQty: Number(r.end_qty), costAmount: Number(r.cost_amount),
      })),
      total, page, size,
    };
  }

  // ---------------- 内部方法 ----------------

  private async defaultWarehouseId(tx: DbLike, storeId: number): Promise<number> {
    // 口径与 InventoryCoreService 保持一致：优先本门店仓（主仓优先），
    // 本门店未建仓时才回退总部中心仓。绝不能直接回退到 id=1，
    // 否则门店库存会被记到总部仓上，造成账实不符。
    const w = await tx.one<any>(
      'SELECT id FROM warehouse WHERE store_id=? AND is_deleted=0 ORDER BY is_default DESC, id LIMIT 1',
      [storeId],
    );
    if (w?.id) return Number(w.id);
    const hq = await tx.one<any>(
      'SELECT id FROM warehouse WHERE store_id=0 AND is_deleted=0 ORDER BY is_default DESC, id LIMIT 1', [],
    );
    return hq?.id ?? 1;
  }

  /** 写入一张库存变动单及明细（明细上的 batchNo 只在按批管理的商品上会有值） */
  private async insertStockChange(
    tx: DbLike, storeId: number, warehouseId: number, prefix: string, type: number, relatedNo: string,
    lines: Array<{ productId: number; qty: Decimal; price: Decimal; amount: Decimal; batchNo?: string }>,
  ) {
    const totalQty = lines.reduce((s, l) => s.add(l.qty), new Decimal(0));
    const totalAmount = lines.reduce((s, l) => s.add(l.amount), new Decimal(0));
    const changeId = await tx.insert('stock_change_order', {
      store_id: storeId, change_no: this.seq.orderNo(storeId, prefix), type,
      warehouse_id: warehouseId, related_no: relatedNo,
      total_qty: totalQty.toString(), total_amount: totalAmount.toString(), status: 2,
      operator_id: currentUser().userId, remark: `${STOCK_CHANGE_TEXT[type] ?? '库存变动'} ${relatedNo}`,
      created_at: new Date(),
    });
    for (const l of lines) {
      await tx.insert('stock_change_item', {
        change_id: changeId, store_id: storeId, product_id: l.productId,
        qty: l.qty.toString(), cost_price: l.price.toString(), amount: l.amount.toString(),
        batch_no: l.batchNo ?? null,
      });
    }
    return changeId;
  }

  /**
   * 往来账：party_type 1供应商 2门店 3批发客户
   * change_type 1采购入库(应付+) 2采购退货(应付-) 3配送/调拨往来 4结算核销 5期初调整
   */
  private async applySettleLedger(
    tx: DbLike, storeId: number, partyType: number, partyId: number,
    changeType: number, amount: Decimal, relatedNo: string, remark?: string,
  ) {
    // 统一走余额表 + 行锁（settle_account），并发记账时余额不会串
    await addSettleLedger(tx, {
      storeId, partyType, partyId, changeType, amount, relatedNo, remark: remark ?? null,
    });
  }

  /** 锁库盘点期间禁止该仓出入库：返回锁定该仓的盘点单号，未锁定返回 null */
  private async lockedCheckNo(db: any, storeId: number, warehouseId: number): Promise<string | null> {
    const row = await db.one(
      'SELECT check_no FROM stock_check WHERE store_id=? AND warehouse_id=? AND lock_stock=1 AND status=1 ORDER BY id DESC LIMIT 1',
      [storeId, warehouseId],
    );
    return row ? String(row.check_no) : null;
  }

  /** 锁库校验：锁库盘点中的仓库不允许再做其他出入库，避免盘点差异错乱 */
  private async assertWarehouseUnlocked(db: any, storeId: number, warehouseId: number) {
    const no = await this.lockedCheckNo(db, storeId, warehouseId);
    if (no) {
      throw new BizException(Code.FORBIDDEN, `仓库正在进行锁库盘点（盘点单 ${no}），请先完成盘点或关闭锁库后再操作`);
    }
  }

  /**
   * 增加库存并刷新移动加权成本；负数为出库。
   * 1.46.0 增补批次账：按批管理的商品入库落一批、出库按先进先出扣批。
   * 口径约定：这里只动「批次数量账」，单据金额仍按调用方传的单价算（内部单据不改金额口径），
   * 销售出库的批次成本另由 InventoryCoreService 处理。
   */
  private async applyStockChange(
    tx: DbLike, storeId: number, warehouseId: number, productId: number, qty: Decimal, price: Decimal,
    opts?: {
      batchNo?: string | null;         // 单据上的批号；空则按来源单号自动生成
      productionDate?: string | null;  // 生产日期 YYYY-MM-DD
      expireDate?: string | null;      // 到期日期 YYYY-MM-DD
      sourceType?: number;             // 批次来源类型：1采购入库 2采购退货 11盘点 5其他
      sourceNo?: string | null;        // 来源单号
      lineNo?: number;                 // 单据行号（自动批号用）
    },
  ) {
    const cur = await tx.one<any>(
      'SELECT * FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=? FOR UPDATE',
      [storeId, warehouseId, productId],
    );
    // 批次补期初要用「这次入库之前的库存与成本」，先记下来，出了 if 作用域还能用
    let openingQty = new Decimal(0);
    let openingCost = new Decimal(0);
    if (cur) {
      const oldQty = new Decimal(cur.quantity ?? 0);
      const newQty = oldQty.add(qty);
      const oldCost = new Decimal(cur.cost_price ?? 0);
      openingQty = oldQty;
      openingCost = oldCost;
      // 移动加权平均只应在「入库」时重算。出库（采购退货、盘亏、其他出库）必须保持单位成本不变，
      // 否则 100 件@10 退 50 件@15 会把剩余 50 件的成本算成 5 元，毛利、库存金额、盘点差异全歪。
      const cost = qty.gt(0) && newQty.gt(0)
        ? oldQty.mul(oldCost).add(qty.mul(price)).div(newQty).toDecimalPlaces(2)
        : oldCost;
      await tx.update('inventory', cur.id, {
        quantity: newQty.toString(),
        available_quantity: new Decimal(cur.available_quantity ?? 0).add(qty).toString(),
        cost_price: cost.toString(),
      });
      // 商品主表的成本是「跨门店共享」的默认成本：只在还没有值时初始化，
      // 不再每次出入库都覆盖，避免 A 店进货把 B 店看到的成本基准改掉
      if (qty.gt(0)) {
        await tx.execute(
          'UPDATE product SET cost_price=? WHERE id=? AND (cost_price IS NULL OR cost_price<=0)',
          [cost.toString(), productId],
        );
      }
    } else {
      await tx.insert('inventory', {
        store_id: storeId, warehouse_id: warehouseId, product_id: productId,
        quantity: qty.toString(), locked_quantity: '0.000', available_quantity: qty.toString(),
        cost_price: price.toString(), safety_stock: '0.000',
      });
      if (qty.gt(0)) {
        await tx.execute(
          'UPDATE product SET cost_price=? WHERE id=? AND (cost_price IS NULL OR cost_price<=0)',
          [price.toString(), productId],
        );
      }
    }
    // 批次账（1.46.0）：只有这个商品这一刻按批管理才动，移动加权口径下这里什么都不做，
    // 保证老客户升级后库存与成本一分不变
    const method = await this.batch.method(tx);
    if (await this.batch.managed(tx, productId, method)) {
      if (qty.gt(0)) {
        // 之前按移动加权攒下的库存没有批次账，先补一条「期初」批再接这次入库
        await this.batch.ensureOpening(tx, { storeId, warehouseId, productId, qty: openingQty, price: openingCost });
        // 入库落批：批号优先用单据上的，没有就按来源单号自动生成（不允许手工录，避免重号）
        await this.batch.addIn(tx, {
          storeId, warehouseId, productId, qty, price,
          batchNo: opts?.batchNo || this.batch.batchNoOf(opts?.sourceNo, opts?.lineNo ?? 1),
          productionDate: opts?.productionDate ?? null,
          expireDate: opts?.expireDate ?? null,
          sourceType: opts?.sourceType ?? 5, sourceNo: opts?.sourceNo ?? null,
        });
      } else if (qty.lt(0)) {
        // 出库扣批：先进先出；批次不够（老库存没批次账）就扣到空为止，不阻断单据
        await this.batch.deductFifo(tx, { storeId, warehouseId, productId, qty: qty.abs() });
      }
    }
  }

  private stockStatus(r: any) {
    const available = new Decimal(r.available_quantity ?? 0);
    if (available.lte(0)) return 3;
    if (available.lte(new Decimal(r.safety_stock ?? 0))) return 2;
    return 1;
  }

  private purchaseOrderVO(r: any) {
    return {
      id: r.id, orderNo: r.order_no, supplierId: r.supplier_id,
      supplierName: r.supplier_name ?? `#${r.supplier_id}`,
      orderDate: ymd(r.order_date),
      totalQty: Number(r.total_qty), totalAmount: Number(r.total_amount),
      receivedAmount: Number(r.received_amount ?? 0), status: r.status,
      audited: Number(r.audited ?? 0) === 1,
      statusText: PURCHASE_STATUS_TEXT[r.status] ?? '未知',
      remark: r.remark ?? undefined, createdAt: r.created_at,
    };
  }

  async purchaseOrderDetail(id: number, db: DbLike = this.db) {
    const storeId = currentStoreId();
    const o = await db.one<any>(
      `SELECT po.*, s.name supplier_name FROM purchase_order po
       LEFT JOIN supplier s ON s.id=po.supplier_id
       WHERE po.id=? AND (?=0 OR po.store_id=?)`, [id, storeId, storeId],
    );
    if (!o) throw new BizException(Code.PARAM_ERROR, '采购单不存在');
    const items = await db.query<any[]>(
      `SELECT oi.*, p.name product_name, p.sku FROM purchase_order_item oi
       LEFT JOIN product p ON p.id=oi.product_id WHERE oi.order_id=? ORDER BY oi.id`, [id],
    );
    // 明细带出对应商品的多包装，入库弹窗可以直接切「箱/提/瓶」
    const pids = [...new Set(items.map((i) => Number(i.product_id)))];
    const pkgs = pids.length ? await db.query<any[]>(
      `SELECT id,product_id,name,factor,is_base FROM product_package
       WHERE status=1 AND product_id IN (?) ORDER BY product_id, sort, id`, [pids],
    ) : [];
    return {
      ...this.purchaseOrderVO(o),
      items: items.map((i) => {
        const mine = pkgs.filter((p) => Number(p.product_id) === Number(i.product_id));
        return {
          id: i.id, productId: i.product_id, productName: i.product_name ?? `#${i.product_id}`,
          sku: i.sku ?? undefined, qty: Number(i.qty), receivedQty: Number(i.received_qty ?? 0),
          remainQty: new Decimal(i.qty).sub(i.received_qty ?? 0).toNumber(),
          price: Number(i.price), amount: Number(i.amount),
          packageId: i.package_id ?? null, packageName: i.package_name ?? '',
          packageFactor: i.package_factor != null ? Number(i.package_factor) : 1,
          qtyPkg: i.qty_pkg != null ? Number(i.qty_pkg) : null,
          packages: mine.map((p) => ({ id: p.id, name: p.name, factor: Number(p.factor), isBase: Number(p.is_base) === 1 })),
        };
      }),
    };
  }
}
