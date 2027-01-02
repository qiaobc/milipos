/**
 * 外卖收单（第二步地基）：把平台推来的单变成我们系统里的一张销售单。
 *
 * 门店口径（用户 2026-12-28 拍板）：平台按我们给的门店编码推单，这里拿 body.storeCode
 * 直接匹配 store.code，不另建门店映射表 —— 编码是我们自己发的，平台照抄即可。
 * 金额口径：按「商品实收金额」入账（平台代收，不是按门店原价）。顾客实付里的配送费、
 * 包装费只留档对账，不进销售额：那两笔是履约费用，混进商品销售额会让毛利虚高。
 * 收款口径：平台代收 = 落到「其他（线下收款）」通道挂一笔实收，等平台结算时再对账，
 * 不冒充微信/支付宝（否则通道×钱包统计会把平台代收算成扫码收款）。
 *
 * 关键表：open_takeaway_order（每单留痕，含原始报文）、open_takeaway_item_map（菜品映射）、
 *        sales_order / sales_order_item / sales_payment（复用 order.create，不另起一套账）。
 */
import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { BizException, Code } from '../../common/result';
import { requestContext, currentStoreId } from '../../common/context';
import { DbService } from '../../infra/db';
import { CacheService } from '../../infra/cache';
import { OrderService } from '../order/order.service';
import { PaymentService } from '../payment/payment.service';

/** 平台代码 → 销售流水「来源」；未知平台一律按「外卖（其他）」记，报表里也能单筛 */
const PLATFORMS: Record<string, string> = {
  MEITUAN: 'MEITUAN',
  DOUYIN: 'DOUYIN',
  ELEME: 'ELEME',
  TAKEAWAY: 'TAKEAWAY',
};

/** 外卖单号的设备段：按渠道编，出问题时看一眼单号就知道是从哪个平台进来的 */
const PLATFORM_DEV: Record<string, string> = {
  MEITUAN: '901',
  DOUYIN: '902',
  ELEME: '903',
  TAKEAWAY: '909',
};

/** 一行外卖明细的标准形态（平台字段各家不同，进到这里先归一成这一套） */
export interface TakeawayItem {
  /** 平台菜品码（可选，条码匹配不上时按它查人工映射） */
  extItemCode?: string;
  /** 国际条码 / 店内条码（主匹配路径，用户指定的口径） */
  barcode?: string;
  /** 平台菜品名（只用于报错提示，不参与匹配） */
  name?: string;
  /** 数量，称重商品允许 3 位小数 */
  qty: string | number;
  /** 平台成交单价（必填：按实收入账要有真实单价，缺了只能乱猜） */
  price: string | number;
}

export interface TakeawayOrderInput {
  platform: string;
  extOrderNo: string;
  storeCode: string;
  goodsAmount: string | number;
  payAmount?: string | number;
  createdAt?: string;
  remark?: string;
  items: TakeawayItem[];
}

/** 匹配结果：本地商品 id + 匹配来源（写进接单记录，事后能看出是条码配的还是人工配的） */
interface MatchedItem {
  productId: number;
  /** 数量与单价都用 number：order.create 的 items 类型就是 number（称重商品最多 3 位小数够用） */
  qtyNum: number;
  priceNum: number;
  matchType: string;
  extItemCode: string;
  barcode: string;
  name: string;
}

@Injectable()
export class TakeawayService {
  constructor(
    private db: DbService,
    private order: OrderService,
    private payment: PaymentService,
    private cache: CacheService,
  ) {}

  /**
   * 收单主流程：找店 → 幂等 → 匹配商品 → 落单 → 记平台代收 → 留痕。
   * 任何一步失败都写一条 open_takeaway_order（status=2/3），平台重推时能查到上次为什么没成。
   */
  async receive(appId: string, body: TakeawayOrderInput) {
    const platform = String(body?.platform || '').trim().toUpperCase();
    const extOrderNo = String(body?.extOrderNo || '').trim();
    const storeCode = String(body?.storeCode || '').trim();
    if (!PLATFORMS[platform]) {
      throw new BizException(Code.PARAM_ERROR, `platform 只能是 ${Object.keys(PLATFORMS).join(' / ')}`);
    }
    if (!extOrderNo) throw new BizException(Code.PARAM_ERROR, '缺少平台单号 extOrderNo');
    if (!storeCode) throw new BizException(Code.PARAM_ERROR, '缺少门店编码 storeCode');
    if (!Array.isArray(body?.items) || !body.items.length) throw new BizException(Code.PARAM_ERROR, 'items 不能为空');

    // 1) 门店：按编码找，再核对这个应用有没有被授权这家店
    const store = await this.db.one<any>(
      'SELECT id, name, code, status, allow_retail FROM store WHERE code=? AND is_deleted=0 LIMIT 1',
      [storeCode],
    );
    if (!store) throw new BizException(Code.PARAM_ERROR, `门店编码「${storeCode}」在本系统里不存在`);
    if (Number(store.status) !== 1) throw new BizException(Code.PARAM_ERROR, `门店「${store.name}」已停用，不能接单`);
    if (Number(store.allow_retail) !== 1) throw new BizException(Code.PARAM_ERROR, `门店「${store.name}」未开启「允许零售」，不能接单`);
    this.assertStoreAllowed(Number(store.id));

    // 2) 幂等：同一平台同一单号已经落单的，直接回上次结果，绝不重复开单。
    //    上次没落成（缺映射 / 金额不一致）的不能在这儿挡住——平台修好后重推是唯一的补救路径，
    //    挡住就成了死锁；让这次的流程重新走一遍，writeRecord 会把同一条记录覆盖成最新结果。
    const exist = await this.db.one<any>(
      'SELECT * FROM open_takeaway_order WHERE platform=? AND ext_order_no=? LIMIT 1',
      [platform, extOrderNo],
    );
    if (exist && Number(exist.status) === 1) {
      return { duplicated: true, localOrderNo: exist.local_order_no, localOrderId: Number(exist.local_order_id) };
    }

    // 3) 商品匹配：条码 → 多条码 → 人工映射；有一条不中就整单不落，绝不猜个商品应付
    const matched: MatchedItem[] = [];
    const missing: string[] = [];
    for (const it of body.items) {
      const hit = await this.matchItem(platform, Number(store.id), it);
      if (hit) matched.push(hit);
      else missing.push(it.barcode ? `${it.name || ''}(${it.barcode})`.trim() : (it.name || it.extItemCode || '未命名菜品'));
    }
    const goodsAmount = new Decimal(body.goodsAmount ?? 0);
    if (!goodsAmount.isFinite() || goodsAmount.lte(0)) {
      throw new BizException(Code.PARAM_ERROR, 'goodsAmount（商品实收金额）必须大于 0');
    }
    if (missing.length) {
      const msg = `有 ${missing.length} 个菜品对不上本地商品：${missing.join('、')}。请在「开放接口 → 外卖对接」里配映射后让平台重推`;
      await this.writeRecord(appId, platform, extOrderNo, storeCode, Number(store.id), goodsAmount, body, 2, 0, '', msg);
      throw new BizException(Code.PARAM_ERROR, msg);
    }

    // 4) 明细金额与实收核对：差 1 分以内算对得上（平台常把某项优惠拆到小数位）
    const itemsTotal = matched.reduce((s, m) => s.add(new Decimal(m.priceNum).mul(new Decimal(m.qtyNum))), new Decimal(0));
    if (itemsTotal.minus(goodsAmount).abs().gt(new Decimal('0.01'))) {
      const msg = `明细合计 ${itemsTotal.toFixed(2)} 与商品实收 ${goodsAmount.toFixed(2)} 不一致，请平台按实收重算单价后再推`;
      await this.writeRecord(appId, platform, extOrderNo, storeCode, Number(store.id), goodsAmount, body, 3, 0, '', msg);
      throw new BizException(Code.PARAM_ERROR, msg);
    }

    // 5) 落单：门店换成这单的门店（外卖单的门店来自 storeCode，不是 query 里的 storeId）
    const ctx = requestContext.getStore();
    if (!ctx) throw new BizException(Code.SYSTEM_ERROR, '请求上下文缺失');
    ctx.storeId = Number(store.id);
    const payAmount = new Decimal(body.payAmount ?? goodsAmount);
    let localOrderId = 0;
    let localOrderNo = '';
    let orderPayable = new Decimal(0);
    try {
      // 单号必须自己生成：order.create 不传单号会走 seq.ticketNo，它的流水按「门店+天」自增、
      // 设备段默认 000，两个门店在同一秒各出第一单就会生成一模一样的单号，撞 uk_order_no
      // （本地实测踩过：code=4006 重复请求（幂等冲突））。这里按渠道编设备段、按天全局自增。
      const orderNo = await this.nextOrderNo(platform);
      const created: any = await this.order.create({
        orderNo,
        externalNo: `${platform}:${extOrderNo}`,
        source: PLATFORMS[platform],
        // 平台代收：先记一笔「其他（线下收款）」实收，等平台结算再对账；
        // 不写成 wechat/alipay，否则通道×钱包统计会把平台代收算成扫码收款
        payMethod: 'other',
        remark: `外卖单 ${platform} ${extOrderNo}｜顾客实付 ${payAmount.toFixed(2)}${body.remark ? '｜' + body.remark : ''}`,
        items: matched.map((m) => ({ productId: m.productId, qty: m.qtyNum, unitPrice: m.priceNum })),
      });
      localOrderId = Number(created?.id ?? 0);
      localOrderNo = String(created?.orderNo ?? '');
      orderPayable = new Decimal(created?.payableAmount ?? goodsAmount);
      if (!localOrderId) throw new BizException(Code.SYSTEM_ERROR, '开单成功但没有拿到订单号');
    } catch (e: any) {
      if (e instanceof BizException) {
        await this.writeRecord(appId, platform, extOrderNo, storeCode, Number(store.id), goodsAmount, body, 3, 0, '', String(e.message).slice(0, 200));
      }
      throw e;
    }

    // 6) 收款：平台代收的钱就在这里落一笔，订单才不会是「待支付」
    try {
      await this.payment.confirmPay(localOrderId, 'other', extOrderNo, orderPayable);
    } catch (e: any) {
      // 订单已开但收款失败：这条要留痕，否则流水里挂一张永远待支付的单，没人知道是收单环节漏的
      const msg = `订单 ${localOrderNo} 已开、平台代收记账失败：${String(e?.message ?? e).slice(0, 160)}`;
      await this.writeRecord(appId, platform, extOrderNo, storeCode, Number(store.id), goodsAmount, body, 3, localOrderId, localOrderNo, msg);
      throw new BizException(Code.SYSTEM_ERROR, msg);
    }

    await this.writeRecord(appId, platform, extOrderNo, storeCode, Number(store.id), goodsAmount, body, 1, localOrderId, localOrderNo, '');
    return { duplicated: false, localOrderId, localOrderNo, storeId: Number(store.id), goodsAmount: goodsAmount.toFixed(2) };
  }

  /**
   * 单个菜品匹配：三条路依次走
   *   ① product.barcode（主商品条码）
   *   ② product_barcode（一个商品可挂多个条码，我们本来就有这张表）
   *   ③ open_takeaway_item_map（人工配的「平台菜品码 → 本地商品」，套餐/平台自建菜品走这条）
   * 返回 null 表示对不上，由调用方整单拦下。
   */
  private async matchItem(platform: string, storeId: number, it: TakeawayItem): Promise<MatchedItem | null> {
    const qty = new Decimal(it.qty ?? 0);
    const price = new Decimal(it.price ?? 0);
    if (!qty.isFinite() || qty.lte(0)) {
      throw new BizException(Code.PARAM_ERROR, `菜品「${it.name || it.barcode || ''}」数量必须大于 0`);
    }
    if (!price.isFinite() || price.lte(0)) {
      throw new BizException(Code.PARAM_ERROR, `菜品「${it.name || it.barcode || ''}」缺少成交单价 price（按实收入账必须有真实单价）`);
    }
    const barcode = String(it.barcode || '').trim();
    const extItemCode = String(it.extItemCode || barcode || '').trim();

    if (barcode) {
      // 商品档案条码：门店自有商品（store_id=本店）与总部共享商品都能卖
      const p = await this.db.one<any>(
        'SELECT id, name, barcode FROM product WHERE barcode=? AND is_deleted=0 AND (store_id=0 OR store_id=?) LIMIT 1',
        [barcode, storeId],
      );
      if (p) return { productId: Number(p.id), qtyNum: qty.toNumber(), priceNum: price.toNumber(), matchType: 'barcode', extItemCode, barcode, name: String(it.name || p.name || '') };
      // 多条码：一个商品挂多个条码（不同包装/不同供应商条码）
      const pb = await this.db.one<any>(
        `SELECT pb.product_id, p.name FROM product_barcode pb
           JOIN product p ON p.id=pb.product_id AND p.is_deleted=0
          WHERE pb.barcode=? AND pb.status=1 AND (pb.store_id=0 OR pb.store_id=?)
          LIMIT 1`,
        [barcode, storeId],
      );
      if (pb) return { productId: Number(pb.product_id), qtyNum: qty.toNumber(), priceNum: price.toNumber(), matchType: 'barcode2', extItemCode, barcode, name: String(it.name || pb.name || '') };
    }

    if (extItemCode) {
      // 人工映射：platform 精确匹配优先，平台为空视为通用
      const mp = await this.db.one<any>(
        `SELECT m.local_product_id, p.name FROM open_takeaway_item_map m
           JOIN product p ON p.id=m.local_product_id AND p.is_deleted=0
          WHERE m.ext_item_code=? AND m.status=1 AND (m.platform=? OR m.platform='')
          ORDER BY m.platform DESC LIMIT 1`,
        [extItemCode, platform],
      );
      if (mp) return { productId: Number(mp.local_product_id), qtyNum: qty.toNumber(), priceNum: price.toNumber(), matchType: 'map', extItemCode, barcode, name: String(it.name || mp.name || '') };
    }
    return null;
  }

  /**
   * 外卖单号：时间14 + 渠道3（美团901 / 抖音902 / 饿了么903 / 其他909）+ 当日流水4，共 21 位。
   * 为什么不用 order.create 默认那套：它的流水按「门店+天」自增、设备段固定 000，
   * 两个门店在同一秒各出第一单会生成完全相同的单号，撞 sales_order 的 uk_order_no。
   * 这里按渠道维度全局自增，落库前再查一次库；被占用就往后挪（进程重启计数归零时靠这层兜底）。
   */
  private async nextOrderNo(platform: string): Promise<string> {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    const ts = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    const ymd = ts.slice(0, 8);
    const dev = PLATFORM_DEV[platform] || PLATFORM_DEV.TAKEAWAY;
    const key = `open:takeaway:no:${ymd}:${dev}`;
    for (let i = 0; i < 50; i++) {
      // 流水只取末 4 位：单号必须严格 21 位，多一位 order.create 就认不出来、又回去撞号
      const seq = this.cache.increment(key, 24 * 3600 * 1000) % 10000;
      const no = `${ts}${dev}${String(seq).padStart(4, '0')}`;
      const dup = await this.db.one<any>('SELECT id FROM sales_order WHERE order_no=? LIMIT 1', [no]);
      if (!dup) return no;
    }
    throw new BizException(Code.SYSTEM_ERROR, '生成外卖单号失败：同一秒内撞号次数过多，请稍后重试');
  }

  /** 这个应用能不能往这家店收单：授权门店为空=全部；授权了就必须在这几家里面 */  private assertStoreAllowed(storeId: number) {
    const user: any = requestContext.getStore()?.user;
    const scope = Array.isArray(user?.scopeStoreIds) ? user.scopeStoreIds : null;
    if (scope && scope.length && !scope.includes(Number(storeId))) {
      throw new BizException(Code.FORBIDDEN, `门店 ${storeId} 不在该应用的授权门店范围内`);
    }
  }

  /** 留痕：每单一条（含失败与待处理），原始报文原样存，对不上账时只能靠它复原 */
  private async writeRecord(
    appId: string, platform: string, extOrderNo: string, storeCode: string, storeId: number,
    goodsAmount: Decimal, body: TakeawayOrderInput, status: number, localOrderId: number, localOrderNo: string, msg: string,
  ) {
    const payAmount = new Decimal(body?.payAmount ?? goodsAmount ?? 0);
    await this.db.execute(
      `INSERT INTO open_takeaway_order
        (app_id, platform, ext_order_no, store_code, store_id, goods_amount, pay_amount, status, local_order_id, local_order_no, result_msg, raw_body)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE status=VALUES(status), local_order_id=VALUES(local_order_id),
         local_order_no=VALUES(local_order_no), result_msg=VALUES(result_msg), store_id=VALUES(store_id)`,
      [
        appId, platform, extOrderNo, storeCode, storeId,
        new Decimal(goodsAmount || 0).toFixed(2), payAmount.toFixed(2),
        status, localOrderId || null, localOrderNo || '', String(msg || '').slice(0, 250),
        JSON.stringify(body ?? {}),
      ],
    ).catch(() => null);
  }

  /** 后台查接单记录（按状态/平台/单号筛） */
  async listRecords(q: any, page = 1, size = 20) {
    const where: string[] = ['1=1'];
    const params: any[] = [];
    if (q?.platform) { where.push('platform=?'); params.push(String(q.platform).toUpperCase()); }
    if (q?.status !== undefined && q?.status !== '' && q?.status != null) { where.push('status=?'); params.push(Number(q.status)); }
    if (q?.keyword) {
      where.push('(ext_order_no LIKE ? OR local_order_no LIKE ? OR store_code LIKE ?)');
      params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
    }
    if (q?.dateFrom) { where.push('created_at>=?'); params.push(`${String(q.dateFrom).slice(0, 10)} 00:00:00`); }
    if (q?.dateTo) { where.push('created_at<=?'); params.push(`${String(q.dateTo).slice(0, 10)} 23:59:59`); }
    const w = where.join(' AND ');
    const total = (await this.db.one<any>(`SELECT COUNT(*) c FROM open_takeaway_order WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT id, app_id, platform, ext_order_no, store_code, store_id, goods_amount, pay_amount,
              status, local_order_id, local_order_no, result_msg, created_at
         FROM open_takeaway_order WHERE ${w} ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return { records: rows, total, page, size };
  }

  /** 后台查菜品映射 */
  async listItemMaps(q: any, page = 1, size = 20) {
    // 条件里直接写 m.xxx 前缀：以前这里为了复用条件串做过字符串替换，稍不留神就会把别的列名改掉
    const where: string[] = ['1=1'];
    const params: any[] = [];
    if (q?.platform) { where.push("(m.platform=? OR m.platform='')"); params.push(String(q.platform).toUpperCase()); }
    if (q?.keyword) { where.push('(m.ext_item_code LIKE ? OR m.ext_item_name LIKE ?)'); params.push(`%${q.keyword}%`, `%${q.keyword}%`); }
    const w = where.join(' AND ');
    const total = (await this.db.one<any>(`SELECT COUNT(*) c FROM open_takeaway_item_map m WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT m.*, p.name product_name, p.barcode product_barcode
         FROM open_takeaway_item_map m LEFT JOIN product p ON p.id=m.local_product_id
        WHERE ${w}
        ORDER BY m.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return { records: rows, total, page, size };
  }

  /** 新增/修改一条菜品映射（同一平台同一菜品码只能有一条，重复即更新） */
  async saveItemMap(dto: any) {
    const platform = String(dto?.platform || '').trim().toUpperCase();
    const extItemCode = String(dto?.extItemCode || '').trim();
    const productId = Number(dto?.localProductId || 0);
    if (!extItemCode) throw new BizException(Code.PARAM_ERROR, '请填写平台菜品码或条码');
    if (!(productId > 0)) throw new BizException(Code.PARAM_ERROR, '请选择要对应的本地商品');
    const p = await this.db.one<any>('SELECT id, name FROM product WHERE id=? AND is_deleted=0', [productId]);
    if (!p) throw new BizException(Code.PARAM_ERROR, '本地商品不存在或已删除');
    await this.db.execute(
      `INSERT INTO open_takeaway_item_map (platform, ext_item_code, ext_item_name, local_product_id, remark, status)
       VALUES (?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE ext_item_name=VALUES(ext_item_name), local_product_id=VALUES(local_product_id),
         remark=VALUES(remark), status=VALUES(status)`,
      [platform, extItemCode, String(dto?.extItemName || '').slice(0, 100), productId, String(dto?.remark || '').slice(0, 200), Number(dto?.status ?? 1) === 1 ? 1 : 0],
    );
    return { ok: true, productName: p.name };
  }

  /** 删除一条映射（只删映射，不动商品） */
  async removeItemMap(id: number) {
    await this.db.execute('DELETE FROM open_takeaway_item_map WHERE id=?', [id]);
    return { ok: true };
  }

  /** 待处理单重试：手工在后台重推一次（映射配好后用），走的是同一套收单逻辑 */
  async retryRecord(id: number, appId: string) {
    const row = await this.db.one<any>('SELECT * FROM open_takeaway_order WHERE id=?', [id]);
    if (!row) throw new BizException(Code.ORDER_NOT_FOUND, '接单记录不存在');
    if (Number(row.status) === 1) throw new BizException(Code.PARAM_ERROR, '这一单已经落过了，不用重试');
    let body: any = null;
    try { body = JSON.parse(String(row.raw_body || '{}')); } catch { body = null; }
    if (!body?.items?.length) throw new BizException(Code.PARAM_ERROR, '原始报文已丢失，无法重试，请让平台重推');
    // 重试前先清掉这条待处理记录，否则幂等查询会直接把它挡回去
    await this.db.execute('DELETE FROM open_takeaway_order WHERE id=?', [id]);
    return this.receive(appId || String(row.app_id || ''), body);
  }

  /** 当前门店（后台页面调时用来默认过滤；开放身份走的是这单自己的门店） */
  currentStore() { return currentStoreId(); }
}
