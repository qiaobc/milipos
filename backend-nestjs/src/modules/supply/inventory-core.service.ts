import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbLike } from '../../infra/db';
import { SequenceService } from '../../infra/sequence';
import { BizException, Code } from '../../common/result';
import { requestContext } from '../../common/context';
import { BatchService, CostMethod } from './batch.service';

/** 当前操作人（支付通道回调等无登录态场景返回 null，避免把出库流水写挂） */
function currentOperatorId(): number | null {
  return requestContext.getStore()?.user?.userId ?? null;
}

/** 单条出库扣减结果 */
export interface StockDeduction {
  item: any;
  warehouseId: number;
  qty: Decimal;
  /**
   * 实际被扣仓库当时的成本价（1.33.4）。
   * 以前出库金额一律取明细上的 cost_price（成交/入库快照），跨仓扣减时
   * 各仓成本不同 → 出库金额 ≠ 库存减少金额，进销存成本对不上。
   */
  cost?: Decimal;
  /**
   * 这一笔命中的批次号（1.46.0）。
   * 按批管理的商品出库会按先进先出拆成多段，每段一个批号；非批次商品恒为 undefined。
   */
  batchNo?: string;
}

/**
 * 库存扣减核心（销售出库 / 离线订单共用）。
 *
 * 统一口径，避免各处实现不一致导致「有流水、没库存」：
 * 1. 扣减必须落到具体仓库行（inventory 唯一键是 warehouse_id + product_id），
 *    同一商品分布在多仓时按仓扣减，不允许只按 product_id 一把扣。
 * 2. 是否允许扣成负数由商品设置「允许负库存销售」决定：
 *    开启 → 库存不足照样卖，库存为负；关闭 → 库存不足直接拦截。
 * 3. 商品没有库存台账时，允许负库存则补建台账并扣成负数，否则拦截并提示先入库。
 */
@Injectable()
export class InventoryCoreService {
  constructor(private seq: SequenceService, private batch: BatchService) {}

  /**
   * 按仓库扣减库存（不写流水）。
   *
   * 多仓拆分：同一商品可能散在多个仓（inventory 唯一键 warehouse_id + product_id），
   * 以前只取「可用最多的一行」整笔扣，跨仓时要么单仓被扣成负数、要么明明总量够却报库存不足。
   * 现在按仓库逐行扣：先用可用库存最多的仓，扣完还有剩余就继续扣下一个仓。
   *
   * @param items 明细数组，元素需含 productId / qty / product_name / cost_price
   * @param allowNegative 是否允许负库存
   * @returns 每个商品的实际扣减结果（一个商品可能拆成多条，含所在仓库）
   */
  async deduct(
    tx: DbLike, storeId: number, items: any[], allowNegative: boolean,
  ): Promise<StockDeduction[]> {
    const result: StockDeduction[] = [];
    // 成本核算口径一单只读一次；「这个商品按不按批」的判定在同一单内缓存，
    // 免得同一商品散在三个仓时要查三次商品+品类
    const method: CostMethod = await this.batch.method(tx);
    const managedCache = new Map<number, boolean>();
    for (const it of items) {
      let remain = new Decimal(it.qty ?? 0);
      if (remain.lte(0)) continue;
      const productName = it.product_name ?? it.productId;
      const rows = await tx.query<any[]>(
        `SELECT * FROM inventory WHERE store_id=? AND product_id=?
         ORDER BY available_quantity DESC, id ASC FOR UPDATE`,
        [storeId, it.product_id],
      );

      let totalAvailable = new Decimal(0);
      for (const inv of rows) {
        const available = new Decimal(inv.available_quantity ?? 0);
        if (available.lte(0)) continue;
        totalAvailable = totalAvailable.add(available);
        if (remain.lte(0)) continue;
        const take = Decimal.min(available, remain);
        await tx.execute(
          'UPDATE inventory SET quantity=quantity-?, available_quantity=available_quantity-? WHERE id=?',
          [take.toString(), take.toString(), inv.id],
        );
        // 记下这一笔是从哪个仓、按该仓成本扣的，出库金额按它算才不会与库存减少额脱节。
        // 1.46.0：按批管理的商品，扣完库存行后在同一仓按先进先出扣批次，一段一批写进结果，
        // 这样出库流水能按批记账、出库成本按批价算；非批次商品行为与 1.45.1 完全一致。
        result.push(...await this.splitByBatch(tx, {
          storeId, warehouseId: Number(inv.warehouse_id), productId: Number(it.product_id),
          qty: take, fallbackCost: new Decimal(inv.cost_price ?? 0),
        }, it, method, managedCache));
        remain = remain.minus(take);
      }

      if (remain.lte(0)) continue;

      // 所有仓的可用量都不够：不允许负库存就整单拦下（此时还没提交，已扣的在事务里回滚）
      if (!allowNegative) {
        throw new BizException(
          Code.STOCK_NOT_ENOUGH,
          `商品「${productName}」库存不足，可用 ${totalAvailable.toString()}，需要 ${new Decimal(it.qty).toString()}`,
        );
      }

      if (rows.length) {
        // 允许负库存：把不够的部分继续扣在可用量最多的那一行，库存转负，和以前口径一致
        const target = rows[0];
        await tx.execute(
          'UPDATE inventory SET quantity=quantity-?, available_quantity=available_quantity-? WHERE id=?',
          [remain.toString(), remain.toString(), target.id],
        );
        // 1.46.1：负库存这一段也要过批次账。以前这里直接 continue，批次不扣，
        // 批次结存合计就比 inventory 多出这一段，接着卖的 FIFO 会去扣别的批，成本全歪。
        // 批次本来就不够时，splitByBatch 会把扣不到的返成「无批次一段」，成本按仓成本兜底。
        result.push(...await this.splitByBatch(tx, {
          storeId, warehouseId: Number(target.warehouse_id), productId: Number(it.product_id),
          qty: remain, fallbackCost: new Decimal(target.cost_price ?? 0),
        }, it, method, managedCache));
        continue;
      }

      // 连台账都没有：补建（唯一键冲突时按扣减累加），扣成负数
      const wh = await this.defaultWarehouseId(tx, storeId);
      await tx.execute(
        `INSERT INTO inventory
           (store_id, warehouse_id, product_id, quantity, locked_quantity, available_quantity, cost_price, safety_stock)
         VALUES (?, ?, ?, ?, '0.000', ?, ?, '0.000')
         ON DUPLICATE KEY UPDATE
           quantity = quantity + VALUES(quantity),
           available_quantity = available_quantity + VALUES(available_quantity),
           cost_price = VALUES(cost_price)`,
        [storeId, wh, it.product_id, remain.neg().toString(), remain.neg().toString(), it.cost_price ?? '0.00'],
      );
      // 1.46.1：没有台账、补建成负库存这条路径同样要过批次账。
      // 以前只写 inventory，批次账一行不动，于是「库存 -3、批次结存 0」永久漂移。
      // 这里没有现成批次可扣，splitByBatch 返回的就是「无批次一段」，数量口径先对齐。
      result.push(...await this.splitByBatch(tx, {
        storeId, warehouseId: wh, productId: Number(it.product_id),
        qty: remain, fallbackCost: new Decimal(it.cost_price ?? 0),
      }, it, method, managedCache));
    }
    return result;
  }

  /**
   * 把「这一仓扣掉多少」拆成按批的若干段（1.46.0）。
   * - 商品不按批管理：原样返回一段，成本取该仓库存成本，与老口径一字不差；
   * - 按批管理：先进先出逐批扣，每批一段、成本取该批单价；
   *   批次不够（历史库存没有批次账）的那部分记为无批次，成本退回仓库成本兜底，不阻断销售。
   */
  private async splitByBatch(
    tx: DbLike,
    p: { storeId: number; warehouseId: number; productId: number; qty: Decimal; fallbackCost: Decimal },
    item: any, method: CostMethod, cache: Map<number, boolean>,
  ): Promise<StockDeduction[]> {
    let managed = cache.get(p.productId);
    if (managed === undefined) {
      managed = await this.batch.managed(tx, p.productId, method);
      cache.set(p.productId, managed);
    }
    if (!managed) {
      return [{ item, warehouseId: p.warehouseId, qty: p.qty, cost: p.fallbackCost }];
    }
    const { hits, remain } = await this.batch.deductFifo(tx, {
      storeId: p.storeId, warehouseId: p.warehouseId, productId: p.productId, qty: p.qty,
    });
    const out: StockDeduction[] = hits.map((h) => ({
      item, warehouseId: p.warehouseId, qty: h.qty, cost: h.cost, batchNo: h.batchNo,
    }));
    if (remain.gt(0)) {
      out.push({ item, warehouseId: p.warehouseId, qty: remain, cost: p.fallbackCost });
    }
    return out;
  }

  /**
   * 写销售出库流水（type=3）。按仓库分组，一个订单跨仓时拆成多张出库单。
   * 金额口径统一用成本价（进销存统计的是成本，不是售价）。
   */
  async writeSalesOutbound(
    tx: DbLike, storeId: number, relatedNo: string, deducted: StockDeduction[],
  ): Promise<number[]> {
    const byWarehouse = new Map<number, StockDeduction[]>();
    for (const d of deducted) {
      if (!byWarehouse.has(d.warehouseId)) byWarehouse.set(d.warehouseId, []);
      byWarehouse.get(d.warehouseId)!.push(d);
    }
    const changeIds: number[] = [];
    for (const [warehouseId, group] of byWarehouse) {
      const totalQty = group.reduce((s, d) => s.plus(d.qty), new Decimal(0));
      // 1.33.4：金额按「实际被扣仓库的成本」算（d.cost），拿不到才退回明细快照。
      // 跨仓扣减、各仓成本不同时，用明细快照会让出库金额与库存减少额不等。
      const costOf = (d: StockDeduction) => d.cost ?? new Decimal(d.item.cost_price ?? 0);
      const totalAmount = group.reduce(
        (s, d) => s.plus(d.qty.mul(costOf(d)).toDecimalPlaces(2)), new Decimal(0),
      );
      const changeId = await tx.insert('stock_change_order', {
        store_id: storeId, change_no: this.seq.orderNo(storeId, 'XS'), type: 3,
        warehouse_id: warehouseId, related_no: relatedNo,
        total_qty: totalQty.toString(), total_amount: totalAmount.toFixed(2),
        status: 2, operator_id: currentOperatorId(), remark: '销售出库', created_at: new Date(),
      });
      for (const d of group) {
        const cost = costOf(d).toFixed(4);
        await tx.insert('stock_change_item', {
          change_id: changeId, store_id: storeId, product_id: d.item.product_id,
          qty: d.qty.toString(), cost_price: cost,
          // 1.46.0：按批扣的商品这里记命中批次，出库流水能顺着批号追到进货单
          amount: d.qty.mul(cost).toDecimalPlaces(2).toFixed(2), batch_no: d.batchNo ?? null,
        });
      }
      changeIds.push(changeId);
    }
    return changeIds;
  }

  /** 查找商品在本门店的库存台账行（优先可用库存最多的仓库；forUpdate 时加行锁，防并发超卖） */
  async findInventoryRow(db: DbLike, storeId: number, productId: number, forUpdate = false) {
    return db.one<any>(
      `SELECT * FROM inventory WHERE store_id=? AND product_id=?
       ORDER BY available_quantity DESC, id ASC LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
      [storeId, productId],
    );
  }

  /**
   * 门店默认仓库：优先取本门店的仓库；本门店没有建仓库时，
   * 回退到总部中心仓（store_id=0），但库存台账的 store_id 仍记当前门店，
   * 避免把门店库存记到总部头上。
   */
  async defaultWarehouseId(db: DbLike, storeId: number): Promise<number> {
    const w = await db.one<any>(
      'SELECT id FROM warehouse WHERE store_id=? ORDER BY id LIMIT 1', [storeId],
    );
    if (w?.id) return w.id;
    const hq = await db.one<any>(
      'SELECT id FROM warehouse WHERE store_id=0 ORDER BY id LIMIT 1', [],
    );
    return hq?.id ?? 1;
  }
}
