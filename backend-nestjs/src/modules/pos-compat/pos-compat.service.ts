import { Injectable } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import Decimal from 'decimal.js';
import { DbService } from '../../infra/db';
import { assertStoreAccess, currentStoreId, currentUser, hasPerm, requirePerm, setRequestStoreId } from '../../common/context';
import { BizException, Code } from '../../common/result';
import { parseScaleBarcode, scalePieceCount } from '../../common/barcode';
import { ymd, ymdhmsText } from '../../common/datetime';
import { applyStorePrices } from '../../common/store-price';
import { memberPriceCap } from '../../common/member-pricing';
import { stockCostMap, stockCostOf } from '../../common/stock-cost';
import { ProductRulesService } from '../../infra/product-rules';
import { OrderService } from '../order/order.service';
import { RefundService } from '../refund/refund.service';
import { PromotionPricingService } from '../promotion/promotion-pricing.service';
import { findScheme } from '../promotion/promotion.defs';
import { CASHIER_PERM_GROUPS } from '../system/cashier-perms';
import { BizScopeService } from '../bizscope/bizscope.service';
import { CashierLogService } from '../cashier-log/cashier-log.service';
import { isSelfClientId } from '../../common/client-source';
import { isTaimiFamily } from '../taimi/taimi-channels';

/** 金额两位小数（客户端只认 number，别把浮点尾巴发过去） */
function safetyRound(n: any) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/** 安装包 sha256 缓存（几十 MB 的 exe 不能每次检测都重算一遍） */
const SHA_CACHE = new Map<string, string>();

/**
 * Windows 收银台（米粒掌柜收银台 .exe / WPF）兼容层。
 *
 * 老客户端是按 /api/pos/* 这套契约写的，字段口径来自原 ERP（接口名与字段名沿用老系统，
 * 客户端才能不改一行；与品牌无关，别跟着改名）：
 *   - 商品下发按 sku_id / sku_code / sale_price / manage_type(1普通 2称重 3服务) 等
 *   - 分页返回 { list, total, pages, has_more }
 *   - 统一信封 { code, msg, data }
 *
 * 这里把每个端点翻译到本系统（jsh_pos）的表和业务服务上，客户端不用改一行。
 * 金额类字段一律用 (+0e0) 转成双精度 —— mysql2 会把 DECIMAL 返成字符串，
 * 客户端只认 JSON number，漏了 CAST 价格全变 0（老 ERP 踩过这个坑）。
 */
@Injectable()
export class PosCompatService {
  constructor(
    private db: DbService,
    private orderService: OrderService,
    private refundService: RefundService,
    private rules: ProductRulesService,
    private pricing: PromotionPricingService,
    private bizScope: BizScopeService,
    private cashierLog: CashierLogService,
  ) {}

  /** GET /api/pos/products?warehouse_id&page&page_size */
  /**
   * 商品总数/总页数进程内缓存（1.44.9）。
   * 为什么：收银台拉全量商品是「每页 500 条」循环翻页，20 万商品要 400 页，
   * 原来每页都先跑一遍 COUNT(*)（实测 265ms），光统计就吃掉 100 秒；一轮翻页里
   * 总数不会变，按「门店 + 每页条数 + 经营范围参数」缓存 5 分钟即可。
   * 坑（必须知道）：新建或淘汰商品后，最多 5 分钟内同一门店再同步会拿到偏小的 pages，
   *   客户端看到 page >= pages 就停，尾部新商品会漏（再点一次同步或等 5 分钟自愈）。
   *   换门店、换每页条数各存一份，不会互相串。
   */
  private static readonly totalCache = new Map<string, { total: number; pages: number; at: number }>();
  private static readonly TOTAL_TTL_MS = 5 * 60 * 1000;

  /**
   * 有效商品 id 升序列表缓存（1.44.9）。
   * 为什么：深页要靠「第 N 页首个 id」定位，用 LIMIT 1 OFFSET 19.95 万去取这一个 id 实测 366~420ms，
   *   而真正取 500 行只要 3ms——慢在定位不在取数。改成一次性把有效 id 全取出来（20 万个只取 id，
   *   实测 420ms）缓存 60 秒，之后每页定位就是数组下标，整轮 401 页从约 152 秒降到约 5 秒。
   * 坑：① 60 秒内新建的商品不在这份数组里，深页尾部会少几条（第 1 页始终实时查，收银台再同步即自愈）；
   *   ② 数组只存 id 用作起点，命中后仍旧走带 is_deleted/status/store_id 条件的正式 SQL，不会把已删商品查出来。
   *   键按「门店 + 经营范围参数」分开（与每页条数无关），门店之间不串。
   */
  private static readonly idCache = new Map<string, { ids: number[]; at: number }>();
  private static readonly ID_TTL_MS = 60 * 1000;

  async products(q: any) {
    const page = Math.max(1, Number(q.page || 1));
    const size = Math.min(1000, Math.max(1, Number(q.page_size || q.size || 500)));
    const storeId = currentStoreId();
    // 门店挂了经营范围模板就只下发范围内的商品（没挂=不限制）
    const range = await this.bizScope.filterForStore('p', storeId);
    const scope = `(p.store_id=0 OR p.store_id=?) ${range.sql}`;

    const cacheKey = `${storeId}|${size}|${JSON.stringify(range.args)}`;
    const nowMs = Date.now();
    const cached = PosCompatService.totalCache.get(cacheKey);
    let total: number;
    let pages: number;
    if (cached && nowMs - cached.at < PosCompatService.TOTAL_TTL_MS) {
      total = cached.total;
      pages = cached.pages;
    } else {
      const totalRow = await this.db.one<any>(
        `SELECT COUNT(*) total FROM product p FORCE INDEX (idx_product_del_id) WHERE p.is_deleted=0 AND p.status IN (1,2,3) AND ${scope}`,
        [storeId, ...range.args],
      );
      total = Number(totalRow?.total || 0);
      pages = Math.max(1, Math.ceil(total / size));
      PosCompatService.totalCache.set(cacheKey, { total, pages, at: nowMs });
      // 键的数量天然很少（门店 × 每页条数），这里只是防长期运行堆积过期项
      if (PosCompatService.totalCache.size > 50) {
        for (const [k, v] of PosCompatService.totalCache) {
          if (nowMs - v.at > PosCompatService.TOTAL_TTL_MS) PosCompatService.totalCache.delete(k);
        }
      }
    }
    const pageNo = Math.min(page, pages);
    const offset = (pageNo - 1) * size;

    // 深分页改 id 游标（1.44.9）：原来 LIMIT ? OFFSET ? 到了第 400 页（OFFSET 199500），
    // MySQL 要把前 19.95 万行都回表取字段再丢掉，实测 875~960ms。
    // 现在改为从「有效 id 升序缓存」里按下标取这一页的首个商品 id（见 idCache 注释），
    // 再用 p.id >= 边界 取 500 行，每页实测 3~8ms（配合下面的强制索引），页内内容与 OFFSET 写法逐行一致。
    // 边界行必须在第 1 页跳过：offset=0 时 minId 留 null，SQL 里不加 id 条件。
    // 坑：下面四处 SQL 一律 FORCE INDEX (idx_product_del_id)，别删。
    // 不加时优化器在「总部视角 store_id=0」和「门店视角 (store_id=0 OR store_id=?)」上会选
    // uk_store_sku 或 idx_product_del_name，再 Using temporary; Using filesort，第 1 页实测
    // 1374~1928ms（小门店视角更狠 1830~3601ms）；强制走 (is_deleted,id) 顺序后按 id 升序天然有序、
    // 不再排序，三个视角第 1 页与第 400 页均 3~6ms。加不了新索引的部署也必须靠这条兜住。
    // 只作用于「商品全量列表」这条链路；按条码取单条（byCode）绝不能加，那里必须走 idx_barcode。
    let minId: number | null = null;
    if (offset > 0) {
      // 边界一律从 id 缓存里按下标取，别再用 LIMIT 1 OFFSET（那一条实测 366~420ms，是深页慢的唯一原因）
      const idsKey = `${storeId}|${JSON.stringify(range.args)}`;
      let idBox = PosCompatService.idCache.get(idsKey);
      if (!idBox || Date.now() - idBox.at >= PosCompatService.ID_TTL_MS) {
        const rows = await this.db.query<any[]>(
          `SELECT p.id FROM product p FORCE INDEX (idx_product_del_id) WHERE p.is_deleted=0 AND p.status IN (1,2,3) AND ${scope} ORDER BY p.id`,
          [storeId, ...range.args],
        );
        idBox = { ids: rows.map((r) => Number(r.id)), at: Date.now() };
        PosCompatService.idCache.set(idsKey, idBox);
        // 键只按门店 × 经营范围参数分，量很小；这里只是防长期运行堆积过期项
        if (PosCompatService.idCache.size > 20) {
          for (const [k, v] of PosCompatService.idCache) {
            if (Date.now() - v.at >= PosCompatService.ID_TTL_MS) PosCompatService.idCache.delete(k);
          }
        }
      }
      const boundary = idBox.ids[offset];
      if (boundary == null) {
        // 翻页期间商品被删到不足这一页：直接回空页，别再跑一次大 SQL
        return { list: [], total, page: pageNo, page_size: size, pages, has_more: false };
      }
      minId = boundary;
    }
    const idGuard = minId == null ? '' : 'AND p.id >= ?';
    const idParams = minId == null ? [] : [minId];

    const list = await this.db.query<any[]>(
      `SELECT p.id AS sku_id,
              p.sku AS sku_code,
              IFNULL(p.barcode,'') AS bar_code,
              p.name AS name,
              -- 商品图片（1.54.8）：/uploads/product/xxx.jpg，安卓收款机与 Windows 收银台的
              -- 商品格都读这个字段；以前这条 SQL 不带 image，客户端永远拿不到图，界面上只有占位图
              IFNULL(p.image,'') AS image,
              IFNULL(p.short_name,'') AS short_name,
              (p.sale_price+0e0) AS sale_price,
              (IFNULL(p.member_price,0)+0e0) AS member_price,
              -- 成本先给档案值兜底，真正的值在下面用 stockCostMap 统一覆盖（1.54.3：
              -- 商品下发 / 扫码 / 开单拦截三处必须同一个数）
              (IFNULL(p.cost_price,0)+0e0) AS purchase_price,
              IFNULL(p.category_id,0) AS cat_id,
              IFNULL(c.name,'未分类') AS category_name,
              IFNULL(u.name, CASE WHEN p.is_weigh=1 THEN 'kg' ELSE '件' END) AS unit,
              IFNULL(p.spec,'') AS spec,
              CASE WHEN p.is_weigh=1 THEN 2 WHEN p.business_type=3 THEN 3 ELSE 1 END AS manage_type,
              IFNULL(p.allow_manual_discount,1) AS allow_discount,
              IFNULL(p.allow_change_price,1) AS allow_price_edit,
              IFNULL(p.front_pricing,0) AS front_price_edit,
              IFNULL(p.allow_manual_bargain,1) AS allow_rounding,
              IFNULL(p.mnemonic,'') AS py_code,
              (IFNULL(inv.qty,0)+0e0) AS stock_qty,
              0 AS barcode_count,
              IFNULL(p.is_prize,0) AS is_prize,
              IFNULL(p.prize_rule,'') AS prize_rule,
              (IFNULL(p.prize_param,0)+0e0) AS prize_param
         FROM product p FORCE INDEX (idx_product_del_id)
         LEFT JOIN product_category c ON c.id=p.category_id
         LEFT JOIN product_unit u ON u.id=p.unit_id
         LEFT JOIN (SELECT product_id, SUM(quantity) qty
                      FROM inventory WHERE store_id=? GROUP BY product_id) inv
                ON inv.product_id=p.id
        WHERE p.is_deleted=0 AND p.status IN (1,2,3) AND ${scope} ${idGuard}
        ORDER BY p.id
        LIMIT ?`,
      [storeId, storeId, ...range.args, ...idParams, size],
    ).catch(async () => {
      // product_unit 表可能没建（不同部署版本），退化成不带单位名的查询
      return this.db.query<any[]>(
        `SELECT p.id AS sku_id, p.sku AS sku_code, IFNULL(p.barcode,'') AS bar_code, p.name AS name,
                IFNULL(p.image,'') AS image,
                IFNULL(p.short_name,'') AS short_name,
                (p.sale_price+0e0) AS sale_price,
                (IFNULL(p.member_price,0)+0e0) AS member_price,
                (IFNULL(p.cost_price,0)+0e0) AS purchase_price,
                IFNULL(p.category_id,0) AS cat_id, IFNULL(c.name,'未分类') AS category_name,
                CASE WHEN p.is_weigh=1 THEN 'kg' ELSE '件' END AS unit, IFNULL(p.spec,'') AS spec,
                CASE WHEN p.is_weigh=1 THEN 2 WHEN p.business_type=3 THEN 3 ELSE 1 END AS manage_type,
                IFNULL(p.allow_manual_discount,1) AS allow_discount,
                IFNULL(p.allow_change_price,1) AS allow_price_edit,
                IFNULL(p.front_pricing,0) AS front_price_edit,
                IFNULL(p.allow_manual_bargain,1) AS allow_rounding,
                IFNULL(p.mnemonic,'') AS py_code, 0 AS stock_qty,
                0 AS barcode_count,
                IFNULL(p.is_prize,0) AS is_prize,
                IFNULL(p.prize_rule,'') AS prize_rule,
                (IFNULL(p.prize_param,0)+0e0) AS prize_param
           FROM product p FORCE INDEX (idx_product_del_id) LEFT JOIN product_category c ON c.id=p.category_id
          WHERE p.is_deleted=0 AND p.status IN (1,2,3) AND ${scope} ${idGuard}
          ORDER BY p.id LIMIT ?`,
        [storeId, ...range.args, ...idParams, size],
      );
    });

    // 门店价覆盖（1.52.2 修）：调价单按门店审核后写在 store_product_price，商品下发必须带上新价，
    // 否则安卓收款机整张商品表都是档案旧价，调价单等于没生效。
    // 1.53.2：成本不再由门店「进价」覆盖，一律用上面的库存加权成本，跟毛利/拦截同源。
    await applyStorePrices(this.db, storeId, list, { idField: 'sku_id' });
    // 1.54.3：成本口径按设置中心「库存成本口径」（加权平均 / 批次先入先出）统一取，
    // 和扫码、开单「低于成本价」拦截走同一份算法——以前列表按加权、扫码按单行，
    // 同一件商品两个成本，收银员按列表毛利判断会误判。
    // 取不到（本店没有结余、或成本全为 0）保留 SQL 里的档案成本兜底。
    const costMap = await stockCostMap(this.db, storeId, list.map((r: any) => Number(r.sku_id)));
    for (const r of list) {
      const c = costMap.get(Number(r.sku_id));
      if (c) r.purchase_price = c.toNumber();
    }
    // 会员价不得高于零售价（1.53.2）：调价单只降零售价时，下发按零售价兜底，
    // 否则客户端按会员价收、后端按零售价记账，结算金额会对不上。
    for (const r of list) {
      const saleP = Number(r.sale_price) || 0;
      const memP = Number(r.member_price) || 0;
      if (saleP > 0 && memP > saleP) r.member_price = saleP;
    }

    return {
      list: list.map((r) => ({ ...r, sku_id: Number(r.sku_id), cat_id: Number(r.cat_id) })),
      total,
      page: pageNo,
      page_size: size,
      pages,
      has_more: pageNo < pages,
    };
  }

  /** GET /api/pos/categories */
  async categories() {
    const storeId = currentStoreId();
    const rows = await this.db.query<any[]>(
      `SELECT id, IFNULL(parent_id,0) parent_id, IFNULL(code,'') code, name
         FROM product_category
        WHERE is_deleted=0 AND status=1 AND (store_id=0 OR store_id=?)
        ORDER BY sort, id`,
      [storeId],
    );
    return rows.map((r) => ({ id: Number(r.id), parent_id: Number(r.parent_id), code: r.code, name: r.name }));
  }

  /** GET /api/pos/config —— 收银台只认 map 这几项显示开关 */
  async config() {
    const storeId = currentStoreId();
    const rows = await this.db.query<any[]>(
      `SELECT config_key, config_value FROM sys_config
        WHERE (store_id=0 OR store_id=?) AND config_key LIKE 'pos_%'`,
      [storeId],
    ).catch(() => [] as any[]);
    const map: Record<string, any> = {
      goods_show_price: true,
      goods_show_spec: true,
      goods_show_sku: false,
      goods_show_member_price: true,
      goods_show_stock: true,
      cart_show_barcode: true,
    };
    for (const r of rows) {
      const key = String(r.config_key || '').replace(/^pos_/, '');
      const v = r.config_value;
      map[key] = v === '1' || v === 'true' ? true : v === '0' || v === 'false' ? false : v;
    }
    // 电子秤秤码规则一并下发：收银台按同一套规则拆 13/18 位店内码
    const sc = await this.rules.scaleConfig();
    map.scale_rule = sc.rule;
    map.scale_rule18 = sc.rule18;
    map.scale_prefix = sc.prefix;
    map.scale_unit = sc.unit;
    map.scale_check = sc.check;
    return { map, list: [] };
  }

  /** PUT /api/pos/config body { items:[{key,value}] } */
  async saveConfig(body: any) {
    // 2026-12-22：这是往 sys_config 写收银参数（小票模板、抹零、外设等），
    // 以前没有任何权限校验，任何登录账号（含收银员）都能改；补上收银设置权限。
    requirePerm('pos:settings', '收银设置');
    const storeId = currentStoreId();
    const items = Array.isArray(body?.items) ? body.items : [];
    for (const it of items) {
      const key = 'pos_' + String(it?.key || '').trim();
      if (!key || key === 'pos_') continue;
      const val = typeof it.value === 'boolean' ? (it.value ? '1' : '0') : String(it.value ?? '');
      const exist = await this.db.one<any>(
        'SELECT id FROM sys_config WHERE store_id=? AND config_key=? LIMIT 1',
        [storeId, key],
      ).catch(() => null);
      if (exist) {
        await this.db.execute('UPDATE sys_config SET config_value=? WHERE id=?', [val, exist.id]);
      } else {
        await this.db.insert('sys_config', { store_id: storeId, config_key: key, config_value: val });
      }
    }
    return { saved: items.length };
  }

  /**
   * GET /api/pos/perms —— 把本系统的 pos:* 按钮权限翻译成客户端认的键。
   * 客户端 FromErp 目前只读 can_gift / can_return / can_view_flow / perms 数组，
   * 把细项一起下发，客户端按 perms 数组控制按钮（逐项授权才叫“细分”）。
   */
  async perms() {
    const user = currentUser();
    const has = (c: string) => hasPerm(c);
    const perms: string[] = [];
    // —— 老 14 项（客户端已有按钮挂钩）——
    if (has('pos:price')) perms.push('price_change');
    if (has('pos:discount')) perms.push('discount');
    if (has('pos:item:delete')) perms.push('remove_item');
    if (has('pos:qty')) perms.push('qty_change');
    if (has('pos:refund')) perms.push('refund');
    if (has('pos:refund:audit')) perms.push('refund_audit');
    if (has('pos:rounding')) perms.push('rounding');
    if (has('pos:points')) perms.push('points');
    if (has('pos:hold')) perms.push('hold');
    if (has('pos:void')) perms.push('void');
    if (has('pos:cart:clear')) perms.push('cart_clear');
    if (has('pos:cost:view')) perms.push('cost_view');
    if (has('pos:price:below-cost')) perms.push('below_cost');
    // —— 2026-12-15 细分扩充（按钮级逐项下发）——
    if (has('pos:discount:item')) perms.push('discount_item');            // 单品折扣
    if (has('pos:discount:order')) perms.push('discount_order');          // 整单折扣
    if (has('pos:gift')) perms.push('gift');                              // 赠品/手工赠送
    if (has('pos:member:query')) perms.push('member_query');              // 会员识别
    if (has('pos:member:recharge')) perms.push('member_recharge');        // 会员充值发卡
    if (has('pos:points:redeem')) perms.push('points_redeem');            // 积分抵现
    if (has('pos:coupon')) perms.push('coupon');                          // 券核销
    if (has('pos:order:lookup')) perms.push('records');                   // 单据查询
    if (has('pos:order:revoke')) perms.push('order_revoke');              // 已收款撤销
    if (has('pos:shift')) perms.push('shift_report');                     // 交班对账
    if (has('pos:report')) perms.push('report');                          // 营业报表
    if (has('pos:goods:create')) perms.push('goods_create');              // 快速建档
    if (has('pos:sync')) perms.push('sync');                              // 档案同步
    if (has('pos:settings')) perms.push('settings');                      // 收银设置
    if (has('pos:stock:view')) perms.push('stock_view');                  // 库存查询

    // —— 2.23b：按用户「收银员权限」清单补齐（清单里的项只要勾了就下发，避免漏项）——
    for (const g of CASHIER_PERM_GROUPS) {
      for (const item of g.items) {
        if (!item.clientKey || perms.includes(item.clientKey)) continue;
        if (has(item.key)) perms.push(item.clientKey);
      }
    }

    return {
      perms,
      // 老 can_* 口径（兼容保留）：新库按下发值给，没有的项回落到角色推导
      can_gift: has('pos:gift') ? 1 : 0,
      can_return: has('pos:refund') ? 1 : 0,
      can_view_flow: has('order:list') || user.isSuper ? 1 : 0,
      can_void: has('pos:void') ? 1 : 0,
      can_price_change: has('pos:price') ? 1 : 0,
      can_discount: has('pos:discount') ? 1 : 0,
      can_remove_item: has('pos:item:delete') ? 1 : 0,
      can_qty_change: has('pos:qty') ? 1 : 0,
      can_points: has('pos:points') ? 1 : 0,
      can_rounding: has('pos:rounding') ? 1 : 0,
      can_cost_view: has('pos:cost:view') ? 1 : 0,
      can_member_recharge: has('pos:member:recharge') ? 1 : 0,
      can_report: has('pos:report') ? 1 : 0,
      can_sync: has('pos:sync') ? 1 : 0,
      can_settings: has('pos:settings') ? 1 : 0,
      holdClearAuthMode: has('pos:hold') ? 'code' : 'account',
      // 收银限制（改价/折扣上下限），后面接「收银设置」参数，先透传
      limits: user.limits,
    };
  }

  /**
   * 聚合渠道是否允许在收银台使用。
   * ★ 通道密钥在**收银台本地**（appsettings 的 JuCaiFu/微信/太米段），服务端只做「后台显式停用」：
   *   config_json 里写 "enabled": false 才算停。不能按「后台有没有填密钥」判 ——
   *   公网后台的巨彩付 config_json 是空的，但收银台本地配好了、测试已收款成功，
   *   服务端擅自下发 false 会把一个本来能用的按钮从结算页藏掉。
   */
  private channelReady(code: string, cfg: string): boolean {
    return !/"enabled"\s*:\s*false/i.test(cfg || '');
  }

  /** GET /api/pay-method/list?scope=pos —— 按当前门店过滤，门店别名优先 */
  async payMethods() {
    const storeId = currentStoreId();
    const rows = storeId > 0
      ? await this.db.query<any[]>(
          `SELECT p.code, p.name, p.allow_recharge, IFNULL(p.config_json,'') config_json, ps.name AS store_name
             FROM payment_method p
             LEFT JOIN payment_method_store ps
                    ON ps.payment_method_id=p.id AND ps.store_id=? AND ps.is_deleted=0
            WHERE p.is_deleted=0 AND p.status=1 AND p.show_pos=1
              AND (ps.id IS NULL OR ps.status=1)
            ORDER BY p.sort, p.id`,
          [storeId],
        )
      : await this.db.query<any[]>(
          `SELECT code, name, allow_recharge, IFNULL(config_json,'') config_json, NULL AS store_name FROM payment_method
            WHERE is_deleted=0 AND status=1 AND show_pos=1 ORDER BY sort, id`,
        );
    // 客户端按 pay_type 大写键结算：BANK / BALANCE 是它认的口径，这里做一次映射
    const alias: Record<string, string> = {
      CASH: 'CASH', WECHAT: 'WECHAT', ALIPAY: 'ALIPAY', MEMBER_CARD: 'BALANCE',
      JUCAI: 'JUCAI', CONGMINGPAY: 'CONGMINGPAY', COUPON: 'COUPON', POINTS: 'POINTS',
      TAIMI: 'TAIMI', JINGYOUMI: 'JINGYOUMI',
    };
    // ★ 2.31l：Windows 收银台（WPF）靠 behavior_type 决定「这一格点了干什么」——
    //   CASH 才算现金（找零 / 取整），MEMBER_BALANCE 才扣储值，AGGREGATE 才弹扫码通道，
    //   TAIMI 才走太米积分。以前只回 code/name，客户端全部落成 other，
    //   现金被当普通记账（找零丢）、太米点了也不扣分。
    const behavior: Record<string, string> = {
      CASH: 'CASH',
      BALANCE: 'MEMBER_BALANCE',
      MEMBER_CARD: 'MEMBER_BALANCE',
      JUCAI: 'AGGREGATE',
      CONGMINGPAY: 'AGGREGATE',
      TAIMI: 'TAIMI',
      // 鲸有米就是 OEM 的太米，客户端按 TAIMI 行为弹手机号、走积分扣减
      JINGYOUMI: 'TAIMI',
      WECHAT: 'WECHAT',
      ALIPAY: 'ALIPAY',
      BANK: 'OTHER',
      COUPON: 'OTHER',
      POINTS: 'OTHER',
    };
    return rows.map((r) => {
      const key = String(r.code).toUpperCase();
      const code = alias[key] || key;
      return {
        code,
        // 门店配了别名就用别名（例如 1 店叫「巨彩付」、2 店叫「随行付」），底层通道仍是同一个 code
        name: r.store_name || r.name,
        behavior_type: behavior[code] || 'OTHER',
        currency_code: 'CNY',
        currency_symbol: '¥',
        // 现金永远能用于会员充值（后台「允许充值」列对它没意义，配 0 会把现金从充值窗里踢掉）
        recharge_allowed: code === 'CASH' ? true : Number(r.allow_recharge) === 1,
        // 聚合通道没填密钥 → false。客户端据此不下发该按钮，从根上避免「点了没配对、记成空白账」
        channel_ready: this.channelReady(code, String(r.config_json || '')),
      };
    });
  }

  /**
   * 收银端自带门店时写进请求上下文（只对总部账号生效，店员恒为本店）。
   * 取门店顺序：报文 store_id / storeId → 出货仓库 warehouse_id 所属门店。
   */
  private async applyClientStore(body: any) {
    if (currentStoreId() > 0) return;
    const direct = Number(body?.store_id ?? body?.storeId ?? 0) || 0;
    if (direct > 0) { setRequestStoreId(direct); return; }
    const wh = Number(body?.warehouse_id ?? 0) || 0;
    if (wh > 0) {
      const row = await this.db.one<any>(
        'SELECT store_id FROM warehouse WHERE id=? AND is_deleted=0 LIMIT 1', [wh],
      );
      const sid = Number(row?.store_id) || 0;
      if (sid > 0) setRequestStoreId(sid);
    }
  }

  /**
   * POST /api/pos/checkout —— 收银台收款后上报。
   * 客户端报文：warehouse_id / member_id / items[sku_id, qty, price, discount_rate] /
   *            payments[pay_type, amount, trade_no] / round_off / use_points / local_order_no
   * 这里翻译成 OrderService.create + pay，权限/限价/库存一律走服务端原有校验。
   */
  /**
   * 把「安卓收款机」再细分出「自助收款机」（1.41.0）。
   * 两条安卓线都是 Flutter、都声明 X-Client-Source: android，UA 也都是 Dart，
   * 唯一差别是设备标识：安卓收款机 ANDROID_<微秒>、自助机 SELF_<毫秒>（自助机每次初始化重建）。
   * ① 令牌里有 cid → 直接按前缀判定（1.41.0 之后登录的机器都带）
   * ② 没有 cid（升级前登录、令牌还没换）→ 按当前工号查登录日志最近一台设备补判
   * 判定不出就保持原样，宁可少标也不瞎标。
   */
  private async refineAndroidSource(source: string, clientIdHint?: string): Promise<string> {
    if (String(source || '').toUpperCase() !== 'ANDROID') return source;
    if (isSelfClientId(clientIdHint)) return 'SELF';
    if (String(clientIdHint || '').trim()) return source; // 有明确标识且不是 SELF_ 前缀，就是安卓收款机
    try {
      const uid = currentUser()?.userId;
      if (!uid) return source;
      const row = await this.db.one<any>(
        `SELECT client_id FROM pos_login_log
         WHERE user_id=? AND client_id IS NOT NULL AND client_id<>''
         ORDER BY login_at DESC LIMIT 1`,
        [uid],
      );
      return isSelfClientId(row?.client_id) ? 'SELF' : source;
    } catch {
      return source;
    }
  }

  async checkout(body: any, source: string = 'WINDOWS', req?: any, clientIdHint?: string) {
    requirePerm('pos:sell', '开单收款');
    // ★ 1.41.0 来源补判：安卓收款机与自助收款机都声明 android、UA 都是 Dart，
    //   只有设备标识能分开（ANDROID_ = 收款机，SELF_ = 自助机）。令牌里带 cid 的用 cid；
    //   升级前就登录着的老机器令牌里没有 cid，退回登录日志按工号查最近一次设备再判。
    source = await this.refineAndroidSource(source, clientIdHint);
    // 主力收银通道（Windows 收银台 / 安卓收款机）用的是门店账号，门店天生就有；
    // 万一用总部账号登录，就按报文里的 store_id，再按出货仓库所属门店兜底。
    await this.applyClientStore(body);
    const externalNo = String(body?.local_order_no || body?.ticket_no || '').trim()
      || `POS${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const storeId = currentStoreId();
    // 两边都拿不到门店就拒绝：单落成 store_id=0 之后任何门店视角都查不到，等于账落空。
    if (!(storeId > 0)) throw new BizException(Code.PARAM_ERROR, '未指定收银门店：请用门店账号登录，或在收银机设置里选好本店');
    const memberId = Number(body?.member_id || 0) || undefined;

    const rawItems = Array.isArray(body?.items) ? body.items : [];
    if (!rawItems.length) throw new BizException(Code.CART_EMPTY, '购物车为空');

    const items: any[] = [];
    const itemNames = new Map<number, string>();
    for (const it of rawItems) {
      const pid = Number(it.sku_id || 0);
      if (!pid) continue;
      const p = await this.db.one<any>(
        'SELECT id, name, sale_price, member_price, cost_price, min_sale_price FROM product WHERE id=? AND is_deleted=0',
        [pid],
      );
      if (!p) throw new BizException(Code.PRODUCT_NOT_FOUND, '商品不存在或已下架');
      // 结算基准价必须与商品下发/扫码同口径（含门店价），否则调价后的商品会被当成「人工改价」
      await applyStorePrices(this.db, storeId, [p]);
      itemNames.set(pid, p.name);
      const sale = Number(p.sale_price);
      const mem = p.member_price != null ? Number(p.member_price) : null;
      // 会员价只在低于零售价时生效（1.53.2）：调价单把零售价调到会员价以下后，
      // 再按会员价卖就成了「会员比散客还贵」，这里统一取两者较低的。
      const memSell = memberId ? memberPriceCap(mem, sale) : null;
      const base = memSell != null ? Number(memSell) : sale;
      // ★ 生鲜双单位：客户端带 package_id 表示这一行按包装卖（例：菠萝蜜按「盒」卖，1 盒 = 0.5kg）。
      //   库存、成本、批次一律还是按 kg 走，这里只做两件事：把卖出包装数折成 kg，把包装价折成每 kg 等值价。
      const pkgId = Number(it.package_id || it.packageId || 0);
      let pkg: { id: number; name: string; factor: number; price: number } | null = null;
      if (pkgId) {
        const row = await this.db.one<any>(
          'SELECT id, name, factor, sale_price FROM product_package WHERE id=? AND product_id=? AND status=1',
          [pkgId, pid],
        );
        if (!row) throw new BizException(Code.PARAM_ERROR, `「${p.name}」的包装已停用，请重新扫码`);
        const factor = Number(row.factor) > 0 ? Number(row.factor) : 1;
        // 包装没单独定价时按「主单位价 × 换算系数」兜底，别把一盒算成 0 元
        const pkgPrice = row.sale_price != null ? Number(row.sale_price) : sale * factor;
        pkg = { id: Number(row.id), name: String(row.name), factor, price: pkgPrice };
      }
      const given = it.price != null ? Number(it.price) : (pkg ? pkg.price : base);
      const rate = it.discount_rate != null ? new Decimal(it.discount_rate).mul(100) : undefined;
      // 收银台恒按「档案零售价」上报商品价：它等于零售价、或等于会员价，都说明没人工改价，
      // 不能当改价把 unitPrice 传下去 —— 传了就等于锁定单价，会员价与促销全部失效。
      // 按包装卖的行，比对基准换成该包装的包装价，否则每卖一盒都会被当成改价、要改价权限。
      const manual = pkg
        ? Math.abs(given - pkg.price) >= 0.005
        : (Math.abs(given - sale) >= 0.005 && (mem == null || Math.abs(given - mem) >= 0.005));
      // ★ 赠品/兑奖行：Windows 端逐行带 source=gift|prize（手工赠送 gift_kind=manual）。
      //   必须原样告诉 orderService，否则 0 元行会被当「改价 100%」拒单，或按零售价重算多出应收。
      const src = String(it.source || '').toLowerCase();
      const isGift = src === 'gift' || src === 'prize';
      const giftKind = String(it.gift_kind || (isGift ? 'promo' : '')).toLowerCase();
      items.push({
        productId: pid,
        // 包装行的数量与单价都按「包装」原样传下去，折 kg 与折每 kg 价统一在 orderService.create 里做一次，
        // 两个入口（/orders 与 /pos/checkout）才不会一套折一套不折
        qty: Number(it.qty || 0),
        // ★ 兑奖行必须把「兑奖价」原样传下去（加价兑换收 1 元、免费兑换 0 元），
        //   否则后端会把整行压成 0 元，加价兑奖的门店就白送饮料。
        //   收银台没带价（老客户端）时传 undefined，由 orderService 按商品档案的规则算。
        unitPrice: isGift
          ? (giftKind === 'prize' && it.price != null ? Number(it.price) : undefined)
          : (manual ? given : undefined),
        discountRate: !isGift && rate && rate.lt(100) ? rate.toNumber() : undefined,
        isGift,
        giftKind: isGift ? giftKind : undefined,
        pkg: pkg ?? undefined,
      });
    }
    if (!items.length) throw new BizException(Code.CART_EMPTY, '购物车为空');

    // ★ 经营范围兜底：扫码已经拦了一次，这里再拦一次，防止老客户端拿旧商品缓存直接开单。
    await this.bizScope.assertSellableBatch(
      storeId,
      items.map((i: any) => ({ id: Number(i.productId), name: itemNames.get(Number(i.productId)) })),
    );

    const order: any = await this.orderService.create({
      externalNo,
      // 小票号（21 位纯数字）原样当后台销售单号；格式不符（老单 MT… / WEB-…）由服务端按规则补
      orderNo: String(body?.ticket_no || body?.local_order_no || '').trim() || undefined,
      deviceNo: String(req?.headers?.['x-device-no'] || body?.device_no || '').trim() || undefined,
      memberId,
      source,
      discountAmount: body?.discount_amount ? Number(body.discount_amount) : undefined,
      roundingAmount: body?.round_off ? Number(body.round_off) : undefined,
      pointsUsed: body?.use_points ? Number(body.use_points) : undefined,
      // ★ 券：客户端发 coupon_ids（long[]，可多张）。以前这里一条都没读 ——
      //   收银台本地减了券钱、后台没核销，每笔券单都会「还差 N 元」，券也还能再用一次。
      couponInstanceIds: Array.isArray(body?.coupon_ids)
        ? body.coupon_ids.map((n: any) => Number(n)).filter((n: number) => n > 0)
        : undefined,
      couponCode: String(body?.coupon_code || '').trim() || undefined,
      couponPassword: String(body?.coupon_password || '').trim() || undefined,
      // 收银员名没上报时别留一个光秃秃的「收银台:」
      remark: String(body?.remark || '').trim()
        || (String(body?.cashier_name || '').trim() ? `收银台:${String(body.cashier_name).trim()}` : undefined),
      items,
    });

    const pays = Array.isArray(body?.payments) ? body.payments : [];
    let payErr = '';
    for (const pay of pays) {
      let amount = Number(pay?.amount || 0);
      const channel = this.mapChannel(pay?.pay_type);
      if (isTaimiFamily(channel) && !String(pay?.phone ?? pay?.taimi_phone ?? '').trim()) {
        throw new BizException(Code.PARAM_ERROR, '积分收款缺少会员手机号');
      }
      if (amount <= 0 && Number(order.payableAmount || 0) > 0) continue;
      // 老收银台按「本地连乘小数」算实收，后台逐行取整后可能多出一两分钱，
      // 严判会把打折/称重单永久卡在队列里。差 ≤0.02 视为分位误差，按后台应收入账。
      // 太米积分例外：1 元 = N 分按整分抵，8.01 元只抵 8 分，差额必须真收，不能当误差抹掉。
      if (!isTaimiFamily(channel)) {
        const due = new Decimal(order.payableAmount ?? 0);
        const given = new Decimal(amount);
        if (due.gt(0) && given.lt(due) && due.sub(given).lte(0.02)) amount = due.toNumber();
      }
      try {
        // ★ 2.31l：太米积分必须带手机号，settlePayment 的太米分支靠 extra.taimiPhone 找人扣分；
        //   以前这里没传，Windows 端收太米就只是记一笔「现金」，一分没扣。
        await this.orderService.pay(order.id, channel, pay?.trade_no || undefined, amount,
          isTaimiFamily(channel)
            ? { taimiPhone: String(pay?.phone ?? pay?.taimi_phone ?? '').trim() }
            : undefined);
      } catch (e: any) {
        // 积分已经抵掉一部分时，后面的付款方式失败不能把整单算成功，把原因带回给收银机
        payErr = e?.message || '收款失败';
        if (isTaimiFamily(channel)) throw e;
      }
    }

    // ★ 0 元兑奖单：老收银台「没收钱就不发 payments」，单子会一直挂在待支付、货也不出库。
    //   这里补一次 0 元收款，让它走完扣库存 + 写出库流水的正常链路。
    //   失败不能再静默吞掉：以前 catch 之后照样返回成功，账上没出库、货却已经给顾客了。
    let giftPayErr = '';
    if (!pays.length && Number(order.payableAmount ?? 0) <= 0 && Number(order.status ?? 1) === 1) {
      try {
        await this.orderService.pay(order.id, 'cash', undefined, 0);
      } catch (e: any) {
        giftPayErr = e?.message || '兑奖出库失败';
      }
    }

    // 收款后重新读一次：create 返回的是开单时的快照（实收还是 0），客户端拿它会对不上账
    const fresh = await this.orderService.detail(order.id).catch(() => order);
    const payable = Number(fresh.payableAmount ?? order.payableAmount ?? 0);
    const paid = Number(fresh.paidAmount ?? order.paidAmount ?? 0);
    const short = Math.max(0, Math.round((payable - paid) * 100) / 100);
    const tailErr = [payErr, giftPayErr].filter(Boolean).join('；');

    return {
      order_id: order.id,
      order_no: fresh.orderNo ?? order.orderNo,
      payable,
      paid,
      // 太米积分抵不完时（如 8.01 元抵 8 分 = 8.00 元），这里会带出还差的金额，收银机据此补收
      short,
      // 0 元兑奖出库失败时不能算成功：收银机据此提示重试，避免货给了账没记
      paid_ok: !giftPayErr && short <= 0.004,
      message: giftPayErr
        ? `兑奖出库失败：${giftPayErr}，请重试`
        : (short > 0.004
          ? `还差 ¥${short.toFixed(2)}，请用现金/微信/支付宝补收` + (tailErr ? `（${tailErr}）` : '')
          : tailErr),
      local_order_no: externalNo,
      store_id: storeId,
    };
  }

  /** GET /api/pos/orders/lookup?no=小票号 */
  async lookup(no: string) {
    const key = String(no || '').trim();
    if (!key) return [];
    const storeId = currentStoreId();
    // 门店账号只查本店；总部账号（收银台用 admin 装了机的情况）不按门店过滤，
    // 否则刚在门店收的单，总部账号一查就是空。
    if (!(storeId > 0)) {
      return this.db.query<any[]>(
        `SELECT id, order_no, (payable_amount+0e0) payable,
                (paid_amount+0e0) paid, status, created_at
           FROM sales_order
          WHERE (order_no=? OR external_no=?)
          ORDER BY id DESC LIMIT 5`,
        [key, key],
      );
    }
    return this.db.query<any[]>(
      `SELECT id, order_no, (payable_amount+0e0) payable,
              (paid_amount+0e0) paid, status, created_at
         FROM sales_order
        WHERE store_id=? AND (order_no=? OR external_no=?)
        ORDER BY id DESC LIMIT 5`,
      [storeId, key, key],
    );
  }

  /**
   * GET /api/pos/orders/detail?no=小票号/单号 —— 收银台「单品退」用（v1.5.4）
   *
   * 收银台本机只存了卖出去的行（品名/数量/成交额），退哪件、能退几件必须以后台为准：
   * 后台要按「实付占比」把订单级优惠摊到明细上，已退数量也从退款单累计 —— 两边口径不一致，
   * 收银台自己算就会退多。所以这里回订单 + 明细 + 每行可退数量，收银台照单勾选即可。
   */
  async orderDetail(no: string) {
    const key = String(no || '').trim();
    if (!key) throw new BizException(Code.PARAM_ERROR, '小票号不能为空');
    const storeId = currentStoreId();
    const order = storeId > 0
      ? await this.db.one<any>(
        `SELECT id, order_no, store_id, status, (payable_amount+0e0) payable,
                (paid_amount+0e0) paid, (IFNULL(refunded_amount,0)+0e0) refunded,
                IFNULL(payment_method,'cash') payment_method, created_at
           FROM sales_order WHERE store_id=? AND (order_no=? OR external_no=?)
          ORDER BY id DESC LIMIT 1`, [storeId, key, key])
      : await this.db.one<any>(
        `SELECT id, order_no, store_id, status, (payable_amount+0e0) payable,
                (paid_amount+0e0) paid, (IFNULL(refunded_amount,0)+0e0) refunded,
                IFNULL(payment_method,'cash') payment_method, created_at
           FROM sales_order WHERE (order_no=? OR external_no=?)
          ORDER BY id DESC LIMIT 1`, [key, key]);
    if (!order) throw new BizException(Code.ORDER_NOT_FOUND, '订单不存在');

    const rows = await this.db.query<any[]>(
      `SELECT id, product_id, product_name, (qty+0e0) qty, (IFNULL(refund_qty,0)+0e0) refund_qty,
              (unit_price+0e0) unit_price, (subtotal+0e0) subtotal
         FROM sales_order_item WHERE order_id=? ORDER BY id`, [order.id]);

    // 订单级优惠（整单折扣/抹零/积分抵）按实付占比摊到明细，和退款服务同一套口径
    const paid = Number(order.paid ?? 0);
    const payable = Number(order.payable ?? 0);
    const ratio = payable > 0 ? paid / payable : 1;
    const items = rows.map((r) => {
      const qty = Number(r.qty ?? 0);
      const refunded = Number(r.refund_qty ?? 0);
      const canQty = Math.max(0, qty - refunded);
      const paidUnit = qty > 0 ? Number(((Number(r.subtotal ?? 0) * ratio) / qty).toFixed(4)) : 0;
      return {
        order_item_id: Number(r.id),
        product_id: Number(r.product_id ?? 0),
        product_name: r.product_name ?? '',
        qty, refund_qty: refunded, can_qty: canQty,
        unit_price: Number(r.unit_price ?? 0),
        paid_unit: paidUnit,
        paid_amount: Number((paidUnit * canQty).toFixed(2)),
      };
    });
    return {
      id: Number(order.id), order_no: order.order_no, status: Number(order.status ?? 0),
      payable, paid, refunded: Number(order.refunded ?? 0),
      refundable: Number(Math.max(0, paid - Number(order.refunded ?? 0)).toFixed(2)),
      payment_method: order.payment_method, created_at: order.created_at, items,
    };
  }

  /** POST /api/pos/orders/:id/return —— 整单退货 / 单品退货（v1.5.4 起支持 body.items） */
  async returnOrder(id: number, body: any) {
    requirePerm('pos:refund', '退款');
    const extNo = `RET-POS-${id}-${Date.now()}`;
    const inItems = Array.isArray(body?.items) ? body.items : [];
    // 传了 items 但一件都没选：直接拒绝，别让请求落到下面的整单退分支把整单退掉
    if (Array.isArray(body?.items) && !inItems.length) {
      throw new BizException(Code.PARAM_ERROR, '请先勾选要退的商品');
    }
    let refundType = 1;
    let items: any[] | undefined = undefined;
    if (inItems.length) {
      // 单品退：明细必须落到 sales_order_item.id —— 收银台按名称/行号回传，这里对齐一次
      const rows = await this.db.query<any[]>(
        'SELECT id, product_id, product_name FROM sales_order_item WHERE order_id=?', [id]);
      if (!rows.length) throw new BizException(Code.PARAM_ERROR, '订单没有明细，不能单品退');
      items = [];
      for (const it of inItems) {
        let hit = it?.orderItemId
          ? rows.find((r) => Number(r.id) === Number(it.orderItemId))
          : undefined;
        if (!hit && it?.productName) {
          const same = rows.filter((r) => String(r.product_name ?? '') === String(it.productName));
          if (same.length === 1) hit = same[0];
        }
        if (!hit) throw new BizException(Code.PARAM_ERROR, `订单里找不到要退的商品：${it?.productName ?? it?.orderItemId ?? ''}`);
        const qty = Number(it?.refundQty ?? 0);
        if (!(qty > 0)) throw new BizException(Code.PARAM_ERROR, '退款数量必须大于 0');
        items.push({ orderItemId: Number(hit.id), refundQty: qty });
      }
      refundType = 2;
    }
    const refund: any = await this.refundService.apply({
      orderId: id,
      refundType,
      items,
      externalRefundNo: extNo,
      reason: body?.reason || (refundType === 2 ? '收银台单品退货' : '收银台退货'),
    });
    // 申请单若是「待审核」且当前账号有审核权限，直接放行；否则等店长在后台批
    let executed: any = null;
    if (Number(refund.status) === 1 && hasPerm('pos:refund:audit')) {
      // 这里绝不能吞错：通道退款失败/库存回写失败被 .catch 吃掉后，
      // 收银台以为退货成功、货已还给顾客，后台却是「已通过未退款」，钱和货全对不上。
      try {
        executed = await this.refundService.execute(refund.id);
      } catch (e: any) {
        return {
          refund_id: refund.id, refund_no: refund.refundNo ?? refund.refund_no ?? extNo,
          status: 6, ok: false,
          message: `退货已申请成功（单号 ${refund.refundNo ?? refund.refund_no ?? extNo}），但退款执行失败：${e?.message ?? '未知错误'}，请在后台退款单里重试`,
        };
      }
    }
    return {
      refund_id: refund.id, refund_no: refund.refundNo ?? refund.refund_no ?? extNo,
      status: executed?.status ?? refund.status, ok: true,
      // v1.5.4：单品退时把本次退了多少回给收银台，收银台据此提示与累加已退金额
      refund_type: refund.refundType ?? refund.refund_type ?? refundType,
      amount: Number(refund.amount ?? 0),
    };
  }

  /** GET /api/pos/today —— 本班/本日汇总（状态栏用，尽量便宜） */
  async today() {
    const storeId = currentStoreId();
    // 未选门店（总部/0 号店）时不要绑 0，否则收银台顶上「今日 X 单」永远是 0
    const scope = storeId > 0 ? 'store_id=? AND ' : '';
    const args: any[] = storeId > 0 ? [storeId] : [];
    const row = await this.db.one<any>(
      `SELECT COUNT(*) orders, (IFNULL(SUM(paid_amount),0)+0e0) amount
         FROM sales_order WHERE ${scope}status IN (2,3) AND created_at >= CURDATE() AND created_at < DATE_ADD(CURDATE(), INTERVAL 1 DAY)`,
      args,
    );
    // v1.0.111 客户端 TodayStore 读的是 order_count / sale_amount / return_amount（老 ERP 口径），
    // 以前只回 orders / amount，顶上「今日 X 单」永远是 0 —— 两套字段都回。
    const ret = await this.db.one<any>(
      `SELECT (IFNULL(SUM(amount),0)+0e0) amt FROM sales_refund
        WHERE ${scope}status IN (2,4,5) AND created_at >= CURDATE() AND created_at < DATE_ADD(CURDATE(), INTERVAL 1 DAY)`,
      args,
    ).catch(() => null);
    const orders = Number(row?.orders || 0);
    const amount = Number(row?.amount || 0);
    const refund = Number(ret?.amt || 0);
    return {
      // 兼容老 PHP 接口字段名：orders / amount 仍被 Windows 1.7.x 与安卓 1.9.x 收银台的交班、
      // 营业报表读取。删掉这两个键，老客户端只认新字段（order_count / sale_amount）之前，
      // 报表会全显示 0 —— 等所有客户机都升到新客户端后才可移除。
      orders, amount,
      order_count: orders, sale_amount: amount, return_amount: refund,
    };
  }

  /** GET /api/pos/product/by-code?code=条码或自编码（支持电子秤 13/18 位店内码） */
  async byCode(code: string) {
    const storeId = currentStoreId();
    const key = String(code || '').trim();
    // 按条码找单个商品（1.44.10）：原来写成「条码=? 或者 自编码=?」一个 OR 跨两个索引，
    // 优化器干脆一个索引都不用、按主键顺序扫 9.8 万行（20 万商品实测 478~980ms，100 万会到 2~3 秒）。
    // 现在条码、自编码各走自己的索引（idx_product_del_barcode / idx_product_del_sku），先条码后自编码，命中即止。
    // 坑：这条链路绝不能加 FORCE INDEX (idx_product_del_id)，那是商品全量列表的顺序扫描索引，这里用了等于全表扫。
    const pickOne = (by: string, field: 'barcode' | 'sku') => {
      const cond = field === 'barcode' ? 'p.barcode=?' : 'p.sku=?';
      return this.db.one<any>(
        `SELECT p.id sku_id, p.sku sku_code, IFNULL(p.barcode,'') bar_code, p.name,
                IFNULL(p.image,'') image,
                (p.sale_price+0e0) sale_price, (IFNULL(p.member_price,0)+0e0) member_price,
                (IFNULL(p.cost_price,0)+0e0) purchase_price,
                IFNULL(p.spec,'') spec, IFNULL(p.category_id,0) cat_id,
                IFNULL(c.name,'未分类') category_name, IFNULL(u.name, CASE WHEN p.is_weigh=1 THEN 'kg' ELSE '件' END) unit,
                IFNULL(p.mnemonic,'') py_code,
                CASE WHEN p.is_weigh=1 THEN 2 WHEN p.business_type=3 THEN 3 ELSE 1 END manage_type
           FROM product p
           LEFT JOIN product_category c ON c.id=p.category_id
           LEFT JOIN product_unit u ON u.id=p.unit_id
          WHERE p.is_deleted=0 AND p.status IN (1,2,3) AND (p.store_id=0 OR p.store_id=?)
            AND ${cond}
          LIMIT 1`,
        [storeId, by],
      ).catch(() => this.db.one<any>(
        // product_unit 表没建的部署：退化成不查单位名
        `SELECT p.id sku_id, p.sku sku_code, IFNULL(p.barcode,'') bar_code, p.name,
                IFNULL(p.image,'') image,
                (p.sale_price+0e0) sale_price, (IFNULL(p.member_price,0)+0e0) member_price,
                (IFNULL(p.cost_price,0)+0e0) purchase_price,
                IFNULL(p.spec,'') spec, IFNULL(p.category_id,0) cat_id,
                IFNULL(c.name,'未分类') category_name, CASE WHEN p.is_weigh=1 THEN 'kg' ELSE '件' END unit, IFNULL(p.mnemonic,'') py_code,
                CASE WHEN p.is_weigh=1 THEN 2 WHEN p.business_type=3 THEN 3 ELSE 1 END manage_type
           FROM product p
           LEFT JOIN product_category c ON c.id=p.category_id
          WHERE p.is_deleted=0 AND p.status IN (1,2,3) AND (p.store_id=0 OR p.store_id=?)
            AND ${cond}
          LIMIT 1`,
        [storeId, by],
      ));
    };
    // 条码没命中再按自编码找；两个都空才算商品不存在
    const find = async (by: string) => (await pickOne(by, 'barcode')) || (await pickOne(by, 'sku'));

    let row = await find(key);
    // 电子秤店内码：按商品设置里的规则拆（13 位重量/金额码、18 位金额+重量）
    if (!row) {
      const scaleCfg = await this.rules.scaleConfig();
      const scale = parseScaleBarcode(key, scaleCfg);
      if (scale) {
        const byPlu = await find(scale.plu);
        if (byPlu) {
          // 【计件 vs 称重】与后台 /products/barcode 同一口径：manage_type=2 是称重（重量/金额），
          // 其余是计件，秤码那 5 位就是件数（00005 → 5 件，左对齐 50000 → 也是 5 件），
          // 安卓 / Windows 收银台按 scale_count 入单，不会再把它当 0.005kg。
          const isPiece = Number(byPlu.manage_type) !== 2;
          row = {
            ...byPlu, scale_mode: isPiece ? 'count' : scale.mode,
            scale_qty: isPiece ? null : (scale.qty ?? null),
            scale_amount: isPiece ? null : (scale.amount ?? null),
            scale_count: isPiece ? scalePieceCount(scale, scaleCfg) : null,
            scale_plu: scale.plu,
          };
        }
      }
    }
    if (!row) throw new BizException(Code.BARCODE_NOT_FOUND, '商品不存在');
    // 扫码取价同样要套门店价（同上），否则收银台扫出来还是档案旧价。
    // 1.53.2：成本不再取门店「进价」，改用本门店库存成本 —— 与后端「低于成本价」拦截、
    // 毛利口径同一个数，收银员看到的毛利才不会跟后台对不上。
    await applyStorePrices(this.db, storeId, [row], { idField: 'sku_id' });
    // 1.54.3：成本与商品下发、开单拦截同一个算法（设置中心「库存成本口径」）。
    // 以前这里是「可用量最大的那一仓」单行成本，跟列表的加权成本对不上。
    const invCost = await stockCostOf(this.db, storeId, Number(row.sku_id));
    if (invCost) row.purchase_price = invCost.toNumber();
    // 会员价不得高于零售价（1.53.2 会员价倒挂）：调价单只降零售价时按零售价兜底
    if (Number(row.sale_price) > 0 && Number(row.member_price) > Number(row.sale_price)) {
      row.member_price = Number(row.sale_price);
    }
    // 商品存在、但不在本店经营范围里 → 报清楚原因，别让收银员以为条码坏了
    await this.bizScope.assertSellable(storeId, row.sku_id, row.name);
    // ★ 客户端（ProductUploader.Lookup）读的是 { found, product:{…} } 这层包装 ——
    //   以前这里直接平铺返回，客户端的 found 永远取不到 = 扫码建档带不出名称/价格。
    //   两种形状一起给：老调用方读平铺，新调用方读 found+product。
    return { ...row, found: true, product: row };
  }

  /**
   * POST /api/pos/goods/quick-create —— 收银台扫码建档（条码扫不出档案时现场建一件）
   *
   * ★ v1.0.20 重做。老实现只写 name/sku/barcode/sale_price 四个字段，而且：
   *   · 不查重 —— 同一个条码重复提交会撞 uk_store_sku 唯一键，报 4006「幂等冲突」，
   *     客户端拿不到 sku_id，本机那件货的 sku_id 永远是 0，结算上报时整行被跳过（货卖了、后台没这件货）；
   *   · 丢掉客户端的单位、会员价、成本价、类别（客户端发的是 category_id，老代码只读 cat_id）、
   *     称重标记（manage_type=2）—— 后台商品档案里是一条"没单位、没分类、按件卖的千克货"，
   *     现场看起来就是"档案不全 / 找不到"；
   *   · store_id 只认登录账号门店，总部账号建档会写成 0，门店后台反而看不到。
   *
   * 现在的口径：
   *   · 幂等：同门店下条码或自编码已存在 → 直接返回那一件（duplicated=true），客户端据此回写 sku_id；
   *   · 门店归属：报文 store_id（总部切店）> 登录账号门店 > 0（总部共享档案）；
   *   · 字段补齐：单位按名称认 product_unit、类别、会员价、成本价、规格、称重/服务类型、产地、生鲜标记。
   */
  async quickCreate(body: any) {
    requirePerm('pos:sell', '开单收款');
    const name = String(body?.name || '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '商品名称不能为空');

    const barcode = String(body?.bar_code || body?.barcode || '').trim();
    const skuIn = String(body?.sku_code || body?.sku || '').trim();

    // 门店归属：报文指定（总部账号可用 X-Store-Id/body.store_id 切店）> 登录账号门店 > 总部共享 0
    let storeId = Number(body?.store_id ?? body?.storeId ?? 0) || 0;
    if (!(storeId > 0)) storeId = currentStoreId() || 0;
    // 门店归属能由报文指定：门店账号传别店 store_id 就能把商品建到别店仓库账上，
    // 别店的库存与商品档案会被凭空插一条，这里必须过门店范围。
    if (storeId > 0) assertStoreAccess(storeId);

    // ① 幂等：条码已建过（本店或总部共享）就直接返回，别硬插
    if (barcode) {
      const byBar = await this.db.one<any>(
        `SELECT id, sku FROM product
          WHERE is_deleted=0 AND barcode=? AND (store_id=? OR store_id=0)
          ORDER BY store_id DESC LIMIT 1`,
        [barcode, storeId],
      );
      if (byBar) return { sku_id: Number(byBar.id), sku_code: byBar.sku, name, duplicated: true };
    }
    // ② 幂等：同门店自编码重名
    const sku = skuIn || barcode || `P${Date.now()}`;
    {
      const bySku = await this.db.one<any>(
        'SELECT id FROM product WHERE is_deleted=0 AND store_id=? AND sku=? LIMIT 1',
        [storeId, sku],
      );
      if (bySku) return { sku_id: Number(bySku.id), sku_code: sku, name, duplicated: true };
    }

    const price = Number(body?.sale_price ?? body?.salePrice ?? 0) || 0;
    const memberPrice = Number(body?.member_price ?? body?.memberPrice ?? 0) || 0;
    const costPrice = Number(body?.purchase_price ?? body?.cost_price ?? body?.costPrice ?? 0) || 0;
    const catId = Number(body?.category_id ?? body?.cat_id ?? body?.categoryId ?? 0) || 0;
    const manageType = Number(body?.manage_type ?? body?.manageType ?? 1) || 1;   // 1普通 2称重 3服务
    const isWeigh = manageType === 2 ? 1 : 0;

    // 单位：客户端传的是名称（个/千克/盒/瓶/件…）。product_unit 只有 name 一列，
    // 认不出来就**顺手建一条**——收银台建档默认单位是「件」，单位表里原本没有它，
    // 老实现直接写 unit_id=null，后台商品档案里这条货的"单位"永远是空的。
    const unitText = String(body?.unit || '').trim().slice(0, 50);
    let unitId: number | null = null;
    if (unitText) {
      const u = await this.db
        .one<any>('SELECT id FROM product_unit WHERE name=? LIMIT 1', [unitText])
        .catch(() => null);
      if (u) unitId = Number(u.id);
      else {
        try {
          unitId = Number(await this.db.insert('product_unit', { name: unitText }));
        } catch {
          const again = await this.db
            .one<any>('SELECT id FROM product_unit WHERE name=? LIMIT 1', [unitText])
            .catch(() => null);
          if (again) unitId = Number(again.id);
        }
      }
    }

    const id = await this.db.insert('product', {
      store_id: storeId,
      sku,
      name,
      short_name: String(body?.short_name || body?.shortName || '').trim() || null,
      barcode: barcode || null,
      sale_price: price,
      member_price: memberPrice > 0 ? memberPrice : null,
      cost_price: costPrice > 0 ? costPrice : null,
      category_id: catId > 0 ? catId : null,
      unit_id: unitId,
      spec: String(body?.spec || '').trim(),
      origin: String(body?.origin || '').trim() || null,
      is_weigh: isWeigh,
      // 称重货必须允许小数数量，否则后台改单、采购入库都只能填整数
      allow_decimal_qty: isWeigh,
      business_type: manageType === 3 ? 3 : 1,
      attr_fresh: Number(body?.is_fresh ?? body?.isFresh ?? 0) ? 1 : 0,
      stock_manage: 1,
      status: 1,
      allow_sale: 1,
      allow_change_price: 1,
    });
    return { sku_id: Number(id), sku_code: sku, name, duplicated: false };
  }

  /**
   * GET /api/pos/promotions —— 当前生效的促销定义（收银台横幅 + 离线缓存用）。
   * 客户端 ErpPromo 结构：promo_no / name / promo_type / type_name / scope_type / items[...]
   */
  async promotions() {
    const storeId = currentStoreId();
    const today = this.todayStr();
    const rows = await this.db.query<any[]>(
      `SELECT id, code, mode, scheme, scope,
              DATE_FORMAT(start_date,'%Y-%m-%d') AS start_date,
              DATE_FORMAT(end_date,'%Y-%m-%d') AS end_date,
              day_type, weekdays, monthdays,
              time_start, time_end, threshold_amount, reduce_amount, discount_rate,
              gift_qty, gift_desc, remark, multiple
         FROM promotion
        WHERE status=1 AND is_deleted=0 AND store_id IN (?,0)
          AND (start_date IS NULL OR start_date<=?) AND (end_date IS NULL OR end_date>=?)
        ORDER BY id DESC`,
      [storeId, today, today],
    );
    if (!rows.length) return { list: [] };

    const ids = rows.map((r) => r.id);
    const marks = ids.map(() => '?').join(',');
    const items = await this.db.query<any[]>(
      `SELECT i.promotion_id, i.product_id, i.product_code, i.name, i.promo_price, i.limit_qty, p.member_price
         FROM promotion_item i LEFT JOIN product p ON p.id=i.product_id
        WHERE i.promotion_id IN (${marks})`,
      ids,
    );
    const typeCode: Record<string, number> = { special: 1, discount: 2, cutoff: 3, gift: 4, exchange: 5, coupon: 6, merge: 7 };
    const typeName: Record<string, string> = { special: '特价', discount: '折扣', cutoff: '满减', gift: '赠品', exchange: '换购', coupon: '赠券', merge: '融合' };
    const scopeType: Record<string, number> = { all: 1, category: 2, brand: 3, item: 4 };
    const scopeName: Record<string, string> = { all: '全场', category: '按类别', brand: '按品牌', item: '按单品' };

    return {
      list: rows.map((r) => ({
        id: r.id,
        promo_no: r.code,
        name: findScheme(r.scheme)?.scheme.name || r.scheme,
        promo_type: typeCode[r.mode] || 1,
        type_name: typeName[r.mode] || '',
        sub_type: 0,
        scope_type: scopeType[r.scope] || (items.some((i) => i.promotion_id === r.id) ? 4 : 1),
        scope_name: scopeName[r.scope] || (items.some((i) => i.promotion_id === r.id) ? '按单品' : '全场'),
        scope_ids: '',
        full_amount: Number(r.threshold_amount || 0),
        reduce_amount: Number(r.reduce_amount || 0),
        discount_rate: Number(r.discount_rate || 0),
        gift_sku_id: 0,
        gift_qty: Number(r.gift_qty || 0),
        buy_sku_id: 0, buy_qty: 0, buy_price: 0,
        limit_qty: 0,
        member_only: false,
        member_cat_id: 0,
        // 1.36.8：start_date / end_date 是 DATE 列（Date 对象），直接 String() 会是英文日期
        begin_date: r.start_date ? ymd(r.start_date) : '',
        end_date: r.end_date ? ymd(r.end_date) : '',
        week_days: r.day_type === 'weekly' ? String(r.weekdays || '') : '',
        begin_time: r.time_start || '00:00',
        end_time: r.time_end || '23:59',
        priority: 0,
        remark: r.remark || r.gift_desc || '',
        items: items.filter((i) => i.promotion_id === r.id).map((i) => ({
          promotion_id: i.promotion_id,
          sku_id: Number(i.product_id),
          sku_code: i.product_code || '',
          sku_name: i.name || '',
          promo_price: Number(i.promo_price || 0),
          discount_rate: Number(r.discount_rate || 0),
          limit_qty: Number(i.limit_qty || 0),
        })),
      })),
    };
  }

  /**
   * POST /api/pos/promotion/calc —— 收银台购物车试算（权威口径）。
   * 会员价优先，促销单勾了「会员折上折」才叠加；返回按 client_id 回贴的行级让利与整单减免。
   */
  async promotionCalc(body: any) {
    const storeId = currentStoreId();
    if (!(storeId > 0)) throw new BizException(Code.PARAM_ERROR, '总部账号请先选择门店');
    const memberId = Number(body?.member_id || 0) || undefined;
    const raw = Array.isArray(body?.items) ? body.items : [];
    if (!raw.length) {
      return { lines: [], promo_discount: 0, promo_save: 0, goods_amount: 0, hits: [], gifts: [] };
    }
    const ids = [...new Set(raw.map((i: any) => Number(i.sku_id || 0)).filter((n: number) => n > 0))];
    if (!ids.length) throw new BizException(Code.CART_EMPTY, '购物车为空');
    const marks = ids.map(() => '?').join(',');
    const products = await this.db.query<any[]>(
      `SELECT id, name, sale_price, member_price, category_id, brand_id, supplier_id, cost_price
         FROM product WHERE id IN (${marks}) AND is_deleted=0`,
      ids,
    );
    // 促销试算取价也套门店价（1.52.2 修）：安卓收款机试算返回的 sale_price 会回贴到行上，
    // 不套门店价就会把调价后的商品按档案旧价贴回去，购物车金额与商品区对不上。
    await applyStorePrices(this.db, storeId, products);
    const byId = new Map<number, any>(products.map((p) => [Number(p.id), p]));
    const items = raw
      .map((i: any) => {
        const p = byId.get(Number(i.sku_id || 0));
        if (!p) return null;
        // 会员价封顶到零售价（1.53.2）：调价单把零售价降到会员价以下后，
        // 试算基准也要跟着降，否则试算显示会员付 55、结算按 50 收。
        const memBase = memberPriceCap(p.member_price, p.sale_price);
        return {
          productId: Number(p.id), qty: Number(i.qty || 0),
          salePrice: p.sale_price, memberPrice: memBase != null ? Number(memBase) : undefined,
          categoryId: p.category_id, brandId: p.brand_id, supplierId: p.supplier_id, cost: p.cost_price,
          clientId: Number(i.client_id || 0),
          // 收银台手改过的单价（不等于档案价）按人工价算，促销不覆盖
          given: i.price != null ? Number(i.price) : null,
        };
      })
      .filter(Boolean) as any[];

    const quote = await this.pricing.quote(storeId, !!memberId, items);
    const lines = quote.lines.map((l, idx) => {
      const src = items[idx] || {};
      const isMember = !!memberId;
      const salePrice = new Decimal(l.salePrice);
      const base = new Decimal(l.basePrice);
      // 会员价折让：零售价与会员价之间的差额，客户端要单独回贴
      const memberCut = isMember ? salePrice.sub(base).mul(l.qty).toDecimalPlaces(2) : new Decimal(0);
      const lineCut = base.mul(l.qty).sub(l.amount).toDecimalPlaces(2);
      // 收银台「印章」：促销按模式盖 特/折/减/赠/换/券/堆，只享会员价盖「会」
      const stampMap: Record<string, string> = {
        special: '特', discount: '折', cutoff: '减', gift: '赠',
        exchange: '换', coupon: '券', merge: '堆',
      };
      const stamp = l.promotionCode
        ? (stampMap[String(l.mode || '')] || '促')
        : (isMember && base.lt(salePrice) ? '会' : '');
      return {
        client_id: src.clientId || 0,
        sku_id: l.productId,
        qty: l.qty,
        sale_price: l.salePrice,
        base_price: l.basePrice,
        final_price: l.finalPrice,
        amount: l.amount,
        promo_discount: lineCut.toNumber(),
        member_discount: memberCut.toNumber(),
        promotion_code: l.promotionCode || '',
        scheme_name: l.schemeName || '',
        stamp,
        stamp_kind: l.promotionCode ? String(l.mode || 'promo') : (stamp ? 'member' : ''),
      };
    });

    const hits = quote.lines
      .filter((l) => l.promotionCode)
      .map((l) => ({
        name: `${l.schemeName}（${l.promotionCode}）`,
        type_name: l.schemeName || '',
        discount: l.saved,
      }));

    // 总让利 = 档案例售价总额 − 应收（含会员价折让 + 行促销 + 整单促销）
    const saleTotal = lines.reduce((s: number, l: any) => s + Number(l.sale_price) * Number(l.qty), 0);

    return {
      lines,
      promo_discount: safetyRound(quote.promotionDiscount),
      promo_save: safetyRound(saleTotal - quote.payable),
      goods_amount: safetyRound(quote.original),
      hits,
      gifts: [],
      balance: safetyRound(quote.payable),
      benefit_warn: [...(quote.gifts || []), ...(quote.notes || [])].join('；'),
    };
  }

  private todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  async pointRule() {
    const row = await this.db.one<any>('SELECT config_value FROM sys_config WHERE config_key=?').catch(() => null);
    return { enabled: true, rate: 1, use_rate: 100, max_rate: 0, raw: row?.config_value ?? null };
  }
  async screen() { return { lines: [] }; }
  async recommend() { return []; }

  // ==================================================================
  //  交班（cashier_shift）：收银台「工作台 → 交班对账」三连
  //  GET current → 没有就 POST open 开班 → POST close 交班
  //  班次号由客户端生成并回传，按 shift_no 幂等，断网补传不会记成两班。
  // ==================================================================

  // 1.37.0：原来的 private dtStr() 已删；交班时间统一用 ymdhmsText（空值给 ''，Date 按东八区格式化），
  // 促销起止日期用 ymd（DATE 列现在由 mysql2 直接给 'YYYY-MM-DD'）。

  private async shiftRow() {
    const storeId = currentStoreId();
    const u = currentUser();
    if (!(storeId > 0)) return null;
    return await this.db.one<any>(
      `SELECT id, shift_no, cashier_id, open_time, close_time, open_amount, close_amount,
              order_count, total_amount, status, remark
         FROM cashier_shift
        WHERE store_id=? AND cashier_id=? AND status=1
        ORDER BY id DESC LIMIT 1`,
      [storeId, u?.userId ?? 0],
    ).catch(() => null);
  }

  /** GET /api/pos/shift/current —— 当前进行中的班次；没有返回 null（客户端据此开班） */
  async shiftCurrent() {
    const row = await this.shiftRow();
    if (!row) return null;
    return {
      shift_no: row.shift_no,
      cashier_id: Number(row.cashier_id),
      open_time: ymdhmsText(row.open_time),
      begin_cash: Number(row.open_amount || 0),
      status: 1,
    };
  }

  /** POST /api/pos/shift/open —— 开班（已有进行中的班次直接返回那一个，幂等） */
  async shiftOpen(body: any) {
    const storeId = currentStoreId();
    const u = currentUser();
    if (!(storeId > 0)) throw new BizException(Code.PARAM_ERROR, '未指定收银门店：请用门店账号登录，或先选门店');
    const exist = await this.shiftRow();
    if (exist) return { shift_no: exist.shift_no, open_time: ymdhmsText(exist.open_time), begin_cash: Number(exist.open_amount || 0) };

    const pad = (n: number) => String(n).padStart(2, '0');
    const d = new Date();
    const no = 'S' + String(d.getFullYear()).slice(2) + pad(d.getMonth() + 1) + pad(d.getDate())
      + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds())
      + String(Math.floor(Math.random() * 900) + 100);

    const beginCash = Number(body?.begin_cash ?? body?.beginCash ?? 0) || 0;
    await this.db.insert('cashier_shift', {
      store_id: storeId,
      shift_no: no,
      cashier_id: u?.userId ?? 0,
      open_time: new Date(),
      open_amount: beginCash,
      order_count: 0,
      total_amount: 0,
      status: 1,
    });
    return { shift_no: no, open_time: ymdhmsText(new Date()), begin_cash: beginCash };
  }

  /** POST /api/pos/shift/close —— 交班：服务端按班次区间重算单数/营业额，记实缴现金 */
  async shiftClose(body: any) {
    const storeId = currentStoreId();
    const row = await this.shiftRow();
    if (!row) throw new BizException(Code.PARAM_ERROR, '没有进行中的班次（可能已在别处交班）');

    // 统计起点：上一次交班时间（没有就今天 0 点）。
    // 收银台只在交班那一刻才补开班，若直接按 open_time 算，永远是 0 单 0 元 ——
    // 所以口径取「上一班结束 → 现在」，跟客户端本地交班弹窗的算法一致，不会重复计。
    const u = currentUser();
    const last = await this.db.one<any>(
      `SELECT close_time FROM cashier_shift
        WHERE store_id=? AND cashier_id=? AND status=2 AND close_time IS NOT NULL
        ORDER BY close_time DESC LIMIT 1`,
      [storeId, u?.userId ?? 0],
    ).catch(() => null);
    const start = last?.close_time ?? new Date(new Date().setHours(0, 0, 0, 0));

    // ★ P1 口径统一（2026-12-22）：跟后台 shift.service.close 完全一致
    //   1) 只算 status IN (2,3)，已退款单也要算；
    //   2) 营业额用净额 = 实收 − 已退（以前只加 paid_amount，退了钱交班还显示全额）；
    //   3) 按 paid_at 归班并写 shift_id，交完班的单不会被下一班再算一遍。
    //   窗口 = [上一班交班时间, 现在]，两端都封口，避免把下一班次已经产生的单算进来。

    const actual = Number(body?.actual_cash ?? body?.actualCash ?? row.close_amount ?? 0) || 0;
    const remark = String(body?.remark ?? '').slice(0, 190);

    // ★ 兑奖 P1：本班兑奖汇总 + 瓶盖上交
    //   应交瓶盖按台账算（只算有效单），实交由收银台报；少交部分按进价折款挂收银员。
    //   瓶盖少了允许交班（需求方口径），差额进 staff_deduction 待扣，不挡交班。
    const prize = await this.shiftPrizeSummary(storeId, u?.userId ?? 0, start);
    const capActualRaw = body?.cap_actual ?? body?.capActual;
    const capActual = capActualRaw == null ? Number(prize.cap_expect) : (Number(capActualRaw) || 0);
    const capExpect = Number(prize.cap_expect);
    const capDiff = Math.max(0, Number((capExpect - capActual).toFixed(3)));
    const avgCost = capExpect > 0 ? Number((Number(prize.cap_cost) / capExpect).toFixed(2)) : 0;
    const capDiffAmount = capDiff > 0 ? Number((capDiff * avgCost).toFixed(2)) : 0;
    const capReason = String(body?.cap_diff_reason ?? body?.capDiffReason ?? '').slice(0, 20);
    const capNote = String(body?.cap_diff_note ?? body?.capDiffNote ?? '').slice(0, 190);
    const capMode = Number(body?.cap_diff_mode ?? body?.capDiffMode ?? 1) === 2 ? 2 : 1;
    // 当场补现金：这笔钱进了钱箱，算进实缴现金，不再挂扣款
    const cashFinal = capMode === 2 && capDiffAmount > 0
      ? Number((actual + capDiffAmount).toFixed(2)) : actual;

    // 交班落库：班次状态流转 + 兑奖台账回填 + 扣款单必须同一个事务。
    // UPDATE 带 status=1 条件，用 affectedRows 判断是否已被别的端交过班，
    // 避免重复提交时再插一张 staff_deduction（以前会重复扣收银员钱）。
    let deductionId: number | null = null;
    let stat: any = null;
    await this.db.transaction(async (tx) => {
      // 先归班：本店本收银员、落在 [start, 现在] 窗口内、还没挂班次的销售单，先写 shift_id
      await tx.execute(
        `UPDATE sales_order SET shift_id=?
          WHERE store_id=? AND cashier_id=? AND status IN (2,3)
            AND paid_at>=? AND paid_at<=NOW() AND (shift_id IS NULL OR shift_id=0)`,
        [row.id, storeId, u?.userId ?? 0, start],
      ).catch(() => null);
      // 会员充值单同样归班（交班点现金要把这笔算进去）
      await tx.execute(
        `UPDATE member_recharge SET shift_id=?
          WHERE store_id=? AND operator_id=? AND shift_id IS NULL AND status=1
            AND created_at>=? AND created_at<=NOW()`,
        [row.id, storeId, u?.userId ?? 0, start],
      ).catch(() => null);
      // 归班后再按 shift_id 统计，交班数字和后台交班单页永远对得上。
      // 只算已收款的单（status 2 已支付 / 3 部分退）：待支付单虽然也挂着班次，
      // 但没收钱，算进单数会让「本班 10 单」和流水对不上。
      stat = await tx.one<any>(
        `SELECT COUNT(*) cnt,
                (IFNULL(SUM(paid_amount),0) - IFNULL(SUM(refunded_amount),0) + 0e0) amt
           FROM sales_order WHERE shift_id=? AND status IN (2,3)`,
        [row.id],
      ).catch(() => null);

      // 1.33.2：收银台交班也把当班现金落成快照。
      // 以前只有后台 close 写 cash_amount，收银台交的班这一列一直是空，列表就退回实时值，
      // 次日再退款又会把已交班次的短款/长款改写；而且当班退给顾客的现金也没算进去。
      const cCash = await tx.one<any>(
        `SELECT COALESCE(SUM(p.amount - COALESCE(p.refunded_amount,0)),0) v
           FROM sales_payment p JOIN sales_order o ON o.id=p.order_id
          WHERE o.shift_id=? AND p.channel='cash'`, [row.id]).catch(() => null);
      const cRec = await tx.one<any>(
        `SELECT COALESCE(SUM(amount),0) v FROM member_recharge
          WHERE shift_id=? AND channel='cash' AND status=1`, [row.id]).catch(() => null);
      const cRef = await tx.one<any>(
        `SELECT COALESCE(SUM(f.amount),0) v FROM sales_refund f JOIN sales_order fo ON fo.id=f.order_id
          WHERE f.shift_id=? AND f.status=5 AND LOWER(f.channel)='cash'
            AND (fo.shift_id IS NULL OR fo.shift_id=0 OR fo.shift_id<>f.shift_id)`, [row.id]).catch(() => null);
      const salesCash = Number(cCash?.v || 0);
      const rechargeCash = Number(cRec?.v || 0);
      const refundCash = Number(cRef?.v || 0);
      const shiftCash = (salesCash + rechargeCash - refundCash).toFixed(2);

      const closed = await tx.execute(
        `UPDATE cashier_shift
            SET open_time=?, close_time=NOW(), close_amount=?, order_count=?, total_amount=?, status=2, remark=?,
                cash_amount=?, recharge_cash=?,
                prize_qty=?, prize_amount=?, cap_expect=?, cap_actual=?, cap_diff=?, cap_diff_amount=?,
                cap_diff_reason=?, cap_diff_note=?, cap_diff_mode=?
          WHERE id=? AND status=1`,
        [start, cashFinal, Number(stat?.cnt || 0), Number(stat?.amt || 0), remark,
          shiftCash, rechargeCash.toFixed(2),
          Number(prize.prize_qty), Number(prize.prize_amount), capExpect, capActual, capDiff, capDiffAmount,
          capReason, capNote, capMode, row.id],
      );
      if (!closed?.affectedRows) {
        throw new BizException(Code.PARAM_ERROR, '该班次已交班，请刷新后查看交班单');
      }

      // 台账回填班次号（按时间窗算的这批），供供应商对账与后台按班查询
      await tx.execute(
        `UPDATE prize_record SET shift_id=?
          WHERE store_id=? AND cashier_id=? AND created_at>=? AND (shift_id IS NULL OR shift_id=0)`,
        [row.id, storeId, u?.userId ?? 0, start],
      ).catch(() => null);

      if (capMode === 1 && capDiffAmount > 0) {
        deductionId = await tx.insert('staff_deduction', {
          store_id: storeId,
          staff_id: u?.userId ?? 0,
          shift_id: row.id,
          source: 1,
          ref_qty: capDiff.toString(),
          unit_price: avgCost.toString(),
          amount: capDiffAmount.toString(),
          reason: capReason || '其他',
          note: capNote,
          status: 1,
          created_at: new Date(),
        });
      }
    });

    return {
      shift_no: row.shift_no,
      close_time: ymdhmsText(new Date()),
      actual_cash: cashFinal,
      order_count: Number(stat?.cnt || 0),
      total_amount: Number(stat?.amt || 0),
      prize_qty: Number(prize.prize_qty),
      prize_amount: Number(prize.prize_amount),
      cap_expect: capExpect,
      cap_actual: capActual,
      cap_diff: capDiff,
      cap_diff_amount: capDiffAmount,
      cap_diff_mode: capMode,
      deduction_id: deductionId,
    };
  }

  /**
   * 本班兑奖汇总（时间窗口径，跟交班的单量/营业额同一段）。
   * 只算未作废订单；瓶盖成本用台账里的进价快照，避免商品改价后差额算错。
   */
  async shiftPrizeSummary(storeId: number, cashierId: number, start: Date) {
    const agg = await this.db.one<any>(
      `SELECT IFNULL(SUM(p.qty),0)+0e0 qty,
              IFNULL(SUM(p.amount),0)+0e0 amt,
              IFNULL(SUM(p.cap_qty),0)+0e0 cap_expect,
              IFNULL(SUM(p.cap_qty * p.unit_cost),0)+0e0 cap_cost
         FROM prize_record p
         JOIN sales_order o ON o.id=p.order_id
        WHERE p.store_id=? AND p.cashier_id=? AND p.created_at>=? AND o.status<>4`,
      [storeId, cashierId, start],
    ).catch(() => null);
    const lines = await this.db.query<any[]>(
      `SELECT p.product_id, p.product_name, p.barcode,
              IFNULL(SUM(p.qty),0)+0e0 qty,
              IFNULL(SUM(p.amount),0)+0e0 amount,
              IFNULL(SUM(p.cap_qty),0)+0e0 cap_qty
         FROM prize_record p
         JOIN sales_order o ON o.id=p.order_id
        WHERE p.store_id=? AND p.cashier_id=? AND p.created_at>=? AND o.status<>4
        GROUP BY p.product_id, p.product_name, p.barcode
        ORDER BY qty DESC`,
      [storeId, cashierId, start],
    ).catch(() => []);
    return {
      prize_qty: Number(agg?.qty || 0),
      prize_amount: Number(agg?.amt || 0),
      cap_expect: Number(agg?.cap_expect || 0),
      cap_cost: Number(agg?.cap_cost || 0),
      lines: (lines || []).map((r: any) => ({
        product_id: Number(r.product_id),
        product_name: r.product_name,
        barcode: r.barcode,
        qty: Number(r.qty),
        amount: Number(r.amount),
        cap_qty: Number(r.cap_qty),
      })),
    };
  }

  /** GET /api/pos/shift/prize-summary —— 交班窗前预览：本班兑奖瓶数、加价金额、应交瓶盖 */
  async shiftPrizePreview() {
    const storeId = currentStoreId();
    const u = currentUser();
    const last = await this.db.one<any>(
      `SELECT close_time FROM cashier_shift
        WHERE store_id=? AND cashier_id=? AND status=2 AND close_time IS NOT NULL
        ORDER BY close_time DESC LIMIT 1`,
      [storeId, u?.userId ?? 0],
    ).catch(() => null);
    const start = last?.close_time ?? new Date(new Date().setHours(0, 0, 0, 0));
    const s = await this.shiftPrizeSummary(storeId, u?.userId ?? 0, start);
    return { ...s, start_time: ymdhmsText(start), stage: 'preview' };
  }

  async coupons() { return []; }

  /* ============ 老 PHP 端点兼容：自动升级 / 日志上报 / 店名 ============
   * Windows 收银台（.exe）沿用老 ERP 的 version.php / download.php / log.php / syslog.php
   * 这套口径。这几个端点本系统原先没有 → 升级检测永远拿不到版本、日志上报全 404。
   * 客户端不是我们想改就能改的（已装机的都在跑老路径），所以在服务端补齐。
   */

  private clientDownloadDir() {
    return path.join(__dirname, '..', '..', '..', 'public', 'download');
  }

  /** 客户端最新版本号（public/download/client-version.txt，随包发布一起更新） */
  private clientLatest(): string {
    try {
      const v = fs.readFileSync(path.join(this.clientDownloadDir(), 'client-version.txt'), 'utf8').trim();
      return v.replace(/^v/i, '');
    } catch {
      return '';
    }
  }

  /** 升级说明（public/download/client-notes.txt，发版时跟着版本号一起改，别写死在代码里） */
  private clientNotes(): string {
    try {
      return fs
        .readFileSync(path.join(this.clientDownloadDir(), 'client-notes.txt'), 'utf8')
        .replace(/\r/g, '')
        .trim()
        .split('\n')
        .slice(0, 6)
        .join('\n');
    } catch {
      return '';
    }
  }

  /** 版本比较：a>b 返回 1，a<b 返回 -1 */
  private static cmpVer(a: string, b: string): number {
    const pa = String(a || '').split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
    const pb = String(b || '').split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
    const n = Math.max(pa.length, pb.length);
    for (let i = 0; i < n; i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }

  /** 服务器上这个版本的安装包。exe 优先 —— 客户端 download.php 通道存的是 .exe，给 zip 会存成坏包 */
  private clientPkg(ver: string): { file: string; name: string; size: number } | null {
    const dir = this.clientDownloadDir();
    try {
      const cands = fs.readdirSync(dir).filter((f) => /\.(exe|zip)$/i.test(f));
      let hit = ver ? cands.filter((f) => f.includes(ver)) : [];
      if (!hit.length) hit = cands.filter((f) => /MiLiCashier_Setup/i.test(f));
      if (!hit.length) return null;
      const exe = hit.filter((f) => /\.exe$/i.test(f));
      const pick = (exe.length ? exe : hit).sort().pop() as string;
      const full = path.join(dir, pick);
      return { file: full, name: pick, size: fs.statSync(full).size };
    } catch {
      return null;
    }
  }

  /** GET /api/version.php?v=本机版本 → 客户端自动升级检测（ok/latest/sha256/has_file...） */
  async clientVersion(v: string) {
    const latest = this.clientLatest();
    const pkg = latest ? this.clientPkg(latest) : null;
    let sha = '';
    if (pkg && /\.exe$/i.test(pkg.name)) {
      const key = pkg.name + ':' + pkg.size;
      sha = SHA_CACHE.get(key) || '';
      if (!sha) {
        try {
          sha = crypto.createHash('sha256').update(fs.readFileSync(pkg.file)).digest('hex');
          SHA_CACHE.set(key, sha);
        } catch {
          sha = '';
        }
      }
    }
    return {
      ok: true,
      latest: latest || '',
      notes: latest
        ? this.clientNotes() || `收银台 ${latest}：收银主链路与后台字段打通（赠品/兑奖行、会员券、升级与日志通道）`
        : '',
      size: pkg ? pkg.size : 0,
      sha256: sha,
      filename: pkg ? pkg.name : '',
      // 服务器上有 exe 才让客户端静默下载；只有 zip 时只提示，绝不发坏包
      has_file: !!(pkg && /\.exe$/i.test(pkg.name)),
      has_update: !!latest && PosCompatService.cmpVer(latest, v) > 0,
      pkg_url: '',
      disk_url: '',
      disk_pwd: '',
    };
  }

  /** GET /api/download.php?v=版本 → 安装包文件流（客户端按 sha256 校验后落盘） */
  async clientDownload(v: string, res: any) {
    const pkg = this.clientPkg(String(v || '').trim());
    if (!pkg) throw new BizException(Code.PARAM_ERROR, '服务器上没有这个版本的安装包');
    return res.download(pkg.file, pkg.name);
  }

  /** POST /api/log.php、/api/syslog.php?action=upload|ping → 收设备日志，落 logs/pos-client.log
   *  2026-12-24：body.action='batch' 是收银台的操作日志批（挂单/取单/删行/改价/折扣…），
   *  以前也一并写进日志文件，后台根本没有表接 —— 收银员动了什么手脚后台看不见。
   *  现在单独走 pos_cashier_log，按 log_no 幂等，回吐 {ok,created,dup,failed} 给客户端清队列。 */
  async clientLog(body: any) {
    const action = String(body?.action || '').toLowerCase();
    if (action === 'batch' && Array.isArray(body?.logs)) {
      const r = await this.cashierLog.saveBatch(body.logs, '');
      if (!r.ok) return { ok: false, msg: r.msg, created: 0, dup: 0, failed: [] };
      return { ok: true, created: r.created, dup: r.dup, failed: r.failed };
    }

    const no = 'L' + Date.now() + String(Math.floor(Math.random() * 900) + 100);
    try {
      const dir = path.join(__dirname, '..', '..', '..', 'logs');
      fs.mkdirSync(dir, { recursive: true });
      const line = JSON.stringify({ at: new Date().toISOString(), log_no: no, ...(body || {}) }).slice(0, 8000);
      fs.appendFileSync(path.join(dir, 'pos-client.log'), line + '\n');
    } catch {
      /* 日志写不进去也绝不能让收银台报错 */
    }
    return { log_no: no, received: true };
  }

  /** GET /api/log.php?action=ping → 收银台「同步诊断」自检：后台收银日志表建了没有 */
  async cashierLogPing() {
    return this.cashierLog.ping();
  }

  /** GET /api/shop/support → 客户端登录后取门店名（老口径 data.shop_name） */
  async shopSupport() {
    const sid = currentStoreId();
    let name = '';
    if (sid > 0) {
      const row = await this.db
        .one<any>('SELECT name FROM store WHERE id=? LIMIT 1', [sid])
        .catch(() => null);
      name = String(row?.name || '');
    }
    return { shop_name: name, store_id: sid };
  }

  /** 支付方式 / 通道映射：客户端的 pay_type → 本系统 channel
   *  2026-12-22 修复：以前未知付款方式一律 default 成 cash，
   *  收银台报个新通道（比如以后加的团购券）全被记成现金，交班点钞永远对不上。
   *  现在：空值才按现金，常见别名做兼容映射，真正不认识的就报错，让问题在当场暴露。 */
  private mapChannel(payType: any): string {
    const raw = String(payType ?? '').trim();
    if (!raw) return 'cash';
    const t = raw.toUpperCase();
    switch (t) {
      case 'CASH': case '现金': case '现金支付': return 'cash';
      case 'WECHAT': case 'WX': case 'WECHATPAY': case '微信': case '微信支付': return 'wechat';
      case 'ALIPAY': case 'ZFB': case '支付宝': case '支付宝支付': return 'alipay';
      case 'BANK': case 'CARD': case '银行卡': case '银联': case '刷卡': case 'UNIONPAY': return 'card';
      case 'BALANCE': case 'MEMBER': case 'MEMBER_CARD': case 'STOREDVALUE':
      case '储值': case '余额': case '会员卡': case '会员余额': return 'balance';
      case 'JUCAI': case 'JUCAIPAY': case '巨彩': case '巨彩付': return 'jucai';
      case 'CONGMINGPAY': case 'CONGMING': case '聪明付': case '萤火虫': case '聪明付款': return 'congmingpay';
      case 'COUPON': case '优惠券': return 'coupon';
      case 'POINTS': case '积分': return 'points';
      case 'TAIMI': case '太米': case '太米积分': return 'taimi';
      case 'JINGYOUMI': case 'JYM': case '鲸有米': return 'jingyoumi';
      case 'OTHER': case '其他': return 'other';
      default:
        // 认不出来的通道不能当成现金（那是错账），但也绝不能因此把整单卡住：
        // 落成 other 并在日志里留痕，收银员当场收款不受影响。
        try {
          console.warn('[pos-compat] 未识别的付款方式，按 other 记账：' + raw);
        } catch { /* 忽略 */ }
        return 'other';
    }
  }
}


