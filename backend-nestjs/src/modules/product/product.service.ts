import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { currentStoreId, currentUser, scopeStoreId, assertStoreAccess } from '../../common/context';
import { BizException, Code } from '../../common/result';
import { ProductRulesService } from '../../infra/product-rules';
import { CodeService } from '../../infra/code';
import { parseScaleBarcode, scalePieceCount } from '../../common/barcode';
import { normalizePackages } from '../../infra/package.util';
import { BizScopeService } from '../bizscope/bizscope.service';
import { CustomFieldService } from '../custom-field/custom-field.service';

/** 生鲜商品 5 位条码的自增序号键（存 sys_config，store_id=0） */
const FRESH_BARCODE_SEQ_KEY = 'fresh_barcode_seq';

/** 无码商品店内码的序号键（20 开头 13 位，不占用厂商国际条码段） */
const INSTORE_BARCODE_SEQ_KEY = 'instore_barcode_seq';

/**
 * 等级只是「换个条码换个价」，不建库存、不进采购，所以不限制数量。
 * 下发电子秤时按实际条码全量列出来，秤上有几个 PLU 就灌几个。
 */

@Injectable()
export class ProductService {
  constructor(
    private db: DbService,
    private rules: ProductRulesService,
    private codes: CodeService,
    private bizScope: BizScopeService,
    // 自定义字段（1.31）：商品档案上客户自加的字段值统一存 ext_json，保存前在这里校验
    private readonly custom: CustomFieldService,
  ) {}

  /** 计价方式：1=普通 2=称重 3=计件（与其它界面的展示顺序保持一致） */
  private normalizePriceType(value: any): number {
    const n = Number(value);
    return n === 2 || n === 3 ? n : 1;
  }

  /** 普通商品不允许标记生鲜；称重/计件按页面传入值（允许手动取消） */
  private normalizeFresh(priceType: number, value: any): boolean {
    if (priceType === 1) return false;
    return value === true || value === 1 || String(value) === 'true';
  }

  /**
   * 商品状态统一为五级生命周期：1新品 2正常 3停购 4停售 5淘汰。
   * 兼容老调用（0=下架 → 4停售，1=上架 → 2正常），缺省取商品设置里的默认状态。
   */
  private normalizeStatus(value: any, fallback: any): number {
    if (value === undefined || value === null || value === '') {
      const fb = Number(fallback);
      return [1, 2, 3, 4, 5].includes(fb) ? fb : 2;
    }
    const n = Number(value);
    if ([1, 2, 3, 4, 5].includes(n)) return n;
    if (n === 0) return 4;
    return 2;
  }

  /** EAN-13 校验位：前 12 位交替 ×1/×3 求和，取补数 */
  private ean13Check(prefix12: string): string {
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += Number(prefix12[i] || 0) * (i % 2 === 0 ? 1 : 3);
    return String((10 - (sum % 10)) % 10);
  }

  /**
   * 无码商品发「店内码」：20 开头 + 序号 + 校验位（13 位）。
   * 20~29 是 GS1 留给门店自用的店内码段，绝不占用 69 这类需要厂商申请的国际条码段；
   * 与电子秤码（默认 22 开头）分开，扫码时先命中商品条码表，不会被当成秤码。
   */
  async genRetailBarcode(): Promise<string> {
    await this.db.execute(
      `INSERT IGNORE INTO sys_config (store_id,config_key,config_value,remark) VALUES (0,?,?,?)`,
      [INSTORE_BARCODE_SEQ_KEY, '0', '无码商品店内码自增序号（20 开头 13 位）'],
    );
    const row = await this.db.one<any>(
      `SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=?`,
      [INSTORE_BARCODE_SEQ_KEY],
    );
    let seq = Number(row?.config_value || 0);
    for (let i = 0; i < 200; i++) {
      seq += 1;
      const body = '20' + String(seq % 10000000000).padStart(10, '0');
      const code = body + this.ean13Check(body);
      const hit = await this.db.one<any>('SELECT id FROM product WHERE barcode=? LIMIT 1', [code]);
      if (!hit) {
        await this.db.execute(
          `UPDATE sys_config SET config_value=? WHERE store_id=0 AND config_key=?`,
          [String(seq), INSTORE_BARCODE_SEQ_KEY],
        );
        return code;
      }
    }
    // 理论上走不到：号段用尽时退化为随机，仍留在 20 段内
    const body = '20' + String(Math.floor(Math.random() * 1e10)).padStart(10, '0');
    return body + this.ean13Check(body);
  }

  /** 生鲜商品 5 位码（peek 不占号）+ 无码商品店内码，供表单「生成」按钮调用 */
  async genBarcode(fresh: boolean): Promise<string> {
    if (fresh) return this.peekFreshBarcode();
    return this.genRetailBarcode();
  }

  /** 预览下一个生鲜条码（不占用序号），用于表单默认填充 */
  async peekFreshBarcode(): Promise<string> {
    await this.db.execute(
      `INSERT IGNORE INTO sys_config (store_id,config_key,config_value,remark) VALUES (0,?,?,?)`,
      [FRESH_BARCODE_SEQ_KEY, '00000', '生鲜商品5位条码自增序号'],
    );
    const row = await this.db.one<any>(
      `SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=?`,
      [FRESH_BARCODE_SEQ_KEY],
    );
    return String(Number(row?.config_value || 0) + 1).padStart(5, '0');
  }

  /**
   * 生成下一个生鲜条码：00001 起，5 位补零，序号存 sys_config 避免与手工条码互相干扰。
   * 号被别的商品占用（手工建过同号、或历史数据）就往后跳，保证唯一。
   */
  async nextFreshBarcode(): Promise<string> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        `INSERT IGNORE INTO sys_config (store_id,config_key,config_value,remark)
         VALUES (0,?,?,?)`,
        [FRESH_BARCODE_SEQ_KEY, '00000', '生鲜商品5位条码自增序号'],
      );
      const row = await tx.one<any>(
        `SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=? FOR UPDATE`,
        [FRESH_BARCODE_SEQ_KEY],
      );
      let next = Number(row?.config_value || 0);
      let value = '';
      for (let i = 0; i < 200; i++) {
        next += 1;
        value = String(next).padStart(5, '0');
        const dup = await tx.one<any>(
          'SELECT (EXISTS(SELECT 1 FROM product WHERE barcode=?)) AS used',
          [value],
        );
        if (!Number(dup?.used)) break;
      }
      await tx.execute(
        `UPDATE sys_config SET config_value=? WHERE store_id=0 AND config_key=?`,
        [value, FRESH_BARCODE_SEQ_KEY],
      );
      return value;
    });
  }

  /** 类别自身 + 全部子孙类别 id */
  private async categoryWithDescendants(categoryId: number): Promise<number[]> {
    const rows = await this.db.query<any[]>(
      'SELECT id, parent_id FROM product_category WHERE is_deleted=0 AND (store_id=? OR store_id=0)',
      [currentStoreId()],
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

  /** 门店价覆盖（store_product_price）：调价单按门店审核后写这里，取价时优先于商品档案基础价 */
  private async storePrices(storeId: number, ids: number[]) {
    const map = new Map<number, any>();
    if (!ids.length || !(Number(storeId) > 0)) return map;
    const rows = await this.db.query<any[]>(
      `SELECT * FROM store_product_price WHERE store_id=? AND product_id IN (${ids.map(() => '?').join(',')})`,
      [Number(storeId), ...ids.map((x) => Number(x))],
    );
    for (const r of rows) map.set(Number(r.product_id), r);
    return map;
  }

  private mergeStorePrice(row: any, ov: any) {
    if (!row || !ov) return row;
    const cols: Array<[string, string]> = [
      ['sale_price', 'sale_price'], ['member_price', 'member_price'],
      ['member_price1', 'member_price1'], ['member_price2', 'member_price2'], ['member_price3', 'member_price3'],
      ['min_sale_price', 'min_sale_price'], ['cost_price', 'cost_price'],
    ];
    let hit = 0;
    for (const [col] of cols) {
      if (ov[col] != null) { row[col] = ov[col]; hit++; }
    }
    if (hit) row.store_price_flag = 1;
    return row;
  }

  /** 商品档案浏览：支持截图中的全部筛选条件 */
  async list(f: any = {}, page = 1, size = 20) {    const storeId = currentStoreId();
    // 库存门店筛选：0/空 = 全部门店（库存按门店分行展示）
    const viewStore = Number(f.storeId || 0) || 0;
    // 库存是按门店看的：点名看别店库存属于越权，门店参数统一过门店范围校验
    if (viewStore > 0) assertStoreAccess(viewStore);
    const where: string[] = ['p.is_deleted=0'];
    const params: any[] = [];
    // ★ v1.0.20：总部账号未切店时看全部门店的商品。
    //   原来一律按 currentStoreId() 过滤（总部=0），门店在收银台扫出来的商品档案
    //   全挂在 store_id=本店，总部后台一件也搜不到 —— 现场反馈的"收银台建了档、后台看不到"就是这。
    //   门店账号仍然只看「本店 + 总部共享档案」，不受影响。
    const scope = scopeStoreId();
    if (scope != null) { where.push('(p.store_id=? OR p.store_id=0)'); params.push(scope); }
    if (f.name) { where.push('p.name LIKE ?'); params.push(`%${f.name}%`); }
    // 关键词不再直接拼进 where（1.44.2）：四字段 LIKE '%kw%' 两头通配索引全废，
    // 改成下面 kw 段的「前缀分支探测 + 没命中才退回全模糊」。
    if (f.barcode) { where.push('p.barcode LIKE ?'); params.push(`%${f.barcode}%`); }
    // 商品编码单列筛选（商品选择器表头漏斗用，2026-12-30）：编码带字母前缀，一律按包含匹配
    if (f.sku) { where.push('p.sku LIKE ?'); params.push(`%${String(f.sku).trim()}%`); }
    if (f.mnemonic) { where.push('p.mnemonic LIKE ?'); params.push(`%${f.mnemonic}%`); }
    if (f.categoryId) {
      // 点一级/二级类别时连同下级一起查，和左侧树上的数量口径保持一致
      const ids = await this.categoryWithDescendants(Number(f.categoryId));
      where.push(`p.category_id IN (${ids.map(() => '?').join(',')})`);
      params.push(...ids);
    }
    if (f.brandId) { where.push('p.brand_id=?'); params.push(f.brandId); }
    if (f.supplierId) { where.push('p.supplier_id=?'); params.push(f.supplierId); }
    // statuses=4,5 —— 首页「停售淘汰」卡片走这个多状态筛选，单值仍走 status
    if (f.statuses !== undefined && f.statuses !== '' && f.statuses != null) {
      const list = String(f.statuses).split(',').map((x) => Number(x)).filter((x) => x > 0);
      if (list.length) {
        where.push(`p.status IN (${list.map(() => '?').join(',')})`);
        params.push(...list);
      }
    } else if (f.status !== undefined && f.status !== '' && f.status != null) { where.push('p.status=?'); params.push(Number(f.status)); }
    if (f.businessType) { where.push('p.business_type=?'); params.push(Number(f.businessType)); }
    if (f.priceType) { where.push('p.price_type=?'); params.push(Number(f.priceType)); }
    if (f.displayFlag !== undefined && f.displayFlag !== '' && f.displayFlag != null) { where.push('p.display_flag=?'); params.push(Number(f.displayFlag)); }
    if (f.pointsFlag !== undefined && f.pointsFlag !== '' && f.pointsFlag != null) { where.push('p.points_flag=?'); params.push(Number(f.pointsFlag)); }
    if (f.freshFlag !== undefined && f.freshFlag !== '' && f.freshFlag != null) {
      where.push('p.attr_fresh=?');
      params.push(Number(f.freshFlag) === 0 ? 0 : 1);
    }
    if (f.attr === 'fresh') where.push('p.attr_fresh=1');
    if (f.attr === 'daily') where.push('p.attr_daily=1');
    if (f.attr === 'hot') where.push('p.attr_hot=1');
    if (f.attr === 'weigh') where.push('p.is_weigh=1');
    if (f.dateFrom) { where.push('p.created_at>=?'); params.push(`${String(f.dateFrom).slice(0, 10)} 00:00:00`); }
    if (f.dateTo) { where.push('p.created_at<=?'); params.push(`${String(f.dateTo).slice(0, 10)} 23:59:59`); }
    // 自定义字段筛选（1.31）：前端把 { 字段编码: 值 } 放在 f.ext 里传来，按 JSON 提取做包含匹配。
    // 编码先过正则（路径拼进 SQL，绝不能直接信前端），没配自定义字段的客户这段不会进。
    // f.ext 可能是对象（内部调用）也可能是 URL 上的 JSON 串（HTTP 查询），两种都认，坏 JSON 当没传。
    if (f.ext) {
      let ext: any = f.ext;
      if (typeof ext === 'string') {
        try { ext = JSON.parse(ext); } catch { ext = null; }
      }
      if (ext && typeof ext === 'object' && !Array.isArray(ext)) {
        for (const [k, v] of Object.entries(ext as Record<string, any>)) {
          if (!/^[a-z][a-z0-9_]{0,39}$/.test(k)) continue;
          const val = String(v ?? '').trim();
          if (!val) continue;
          where.push('JSON_UNQUOTE(JSON_EXTRACT(p.ext_json, ?)) LIKE ?');
          params.push(`$.${k}`, `%${val}%`);
        }
      }
    }
    const w = where.join(' AND ');
    // 库存预警阈值的挑行子查询（本店优先，总部视角兜底到真实门店行），
    // 列表页就是靠它回填「库存预警」，不给的话总部看到的永远是 0
    const limitPack = this.stockLimitPackSql(storeId);
    // ---- 关键词搜索（1.44.2，2026-12-29 用 20 万商品实测后重写）----
    // 老写法四个字段 LIKE '%kw%'：前后都通配，索引全废，还得把整表拉出来 filesort。
    // 现在：先用「前缀」从各字段自己的索引里捞 id（UNION 去重，代价只跟命中条数有关），
    // 一条都没命中（例如只输了品名中间两个字）才退回原来的全模糊，保证以前能搜的现在还能搜。
    const kw = String(f.keyword || '').trim();
    let totalSql = `SELECT COUNT(*) c FROM product p WHERE ${w}`;
    let totalParams: any[] = [...params];
    let pageIdSql = `SELECT p.id FROM product p WHERE ${w} ORDER BY p.id LIMIT ? OFFSET ?`;
    let pageIdParams: any[] = [...params, size, (page - 1) * size];
    if (kw) {
      // 1.44.12：前缀分支与品名中间串分支合并，不再「探到前缀就短路」。
      // 短路的坑（2026-12-29 实测）：搜「土豆」只回「土豆泥 盒装」，
      // 品名中间含「土豆」的「黄心土豆 散装」整条被吞掉 —— 客户搜不到自己的商品。
      // 中间串只做品名（中文，走 ft_product_name 全文索引，毫秒级）；
      // sku / 条码 / 拼音码的中段仍按前缀走，中段要在 20 万行上全表扫 2.4 秒，商品列表不能这么干。
      const pre = this.keywordPrefixBranches(kw, w, params);
      const mid = this.keywordMidBranches(kw, w, params);
      const all = [...pre, ...mid];
      const unionSql = all.map((b) => b.sql).join(' UNION ');
      const unionParams = all.reduce<any[]>((acc, b) => acc.concat(b.params), []);
      // 先探一条：索引齐备且有命中就用整段结果集；查不通（全文索引还没建出来）退回老写法，列表不能整页挂
      let probe: any = null;
      let unionErr = false;
      try {
        probe = await this.db.one<any>(`SELECT 1 x FROM (${unionSql}) t LIMIT 1`, unionParams);
      } catch {
        unionErr = true;
      }
      if (!unionErr && probe) {
        totalSql = `SELECT COUNT(*) c FROM (${unionSql}) t`;
        totalParams = unionParams;
        pageIdSql = `SELECT id FROM (${unionSql}) t ORDER BY id LIMIT ? OFFSET ?`;
        pageIdParams = [...unionParams, size, (page - 1) * size];
      } else if (!unionErr && this.ngramTrusted(kw)) {
        // 中文品名已由全文索引覆盖（sku/条码/拼音码不会有中文），0 命中可以直接判没有，
        // 不必再全表扫 20 万行确认
        totalSql = 'SELECT 0 c';
        totalParams = [];
        pageIdSql = 'SELECT id FROM product WHERE 1=0';
        pageIdParams = [];
      } else {
        const fuzzy = '(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ? OR p.mnemonic LIKE ?)';
        const fp = [`%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`];
        totalSql = `SELECT COUNT(*) c FROM product p WHERE ${w} AND ${fuzzy}`;
        totalParams = [...params, ...fp];
        pageIdSql = `SELECT p.id FROM product p WHERE ${w} AND ${fuzzy} ORDER BY p.id LIMIT ? OFFSET ?`;
        pageIdParams = [...params, ...fp, size, (page - 1) * size];
      }
    }
    // 先只取这一页的 id（无关键词时顺着 idx_product_del_id 取 20 个），再按 id 回表取整行 + 联表字段。
    // 老写法一条 SQL 里 SELECT p.* + 5 张 LEFT JOIN + 3 个标量子查询 再 ORDER BY p.id：
    // 20 万商品实测每页 24~28 秒，根因就是整表扫 + 宽行 filesort。
    // 总数和取页互不依赖，并发发出，省掉一次串行往返。
    const [totalRow, idRows] = await Promise.all([
      this.db.one<any>(totalSql, totalParams),
      this.db.query<any[]>(pageIdSql, pageIdParams),
    ]);
    const ids = idRows.map((r) => Number(r.id)).filter((n) => n > 0);
    const rows = ids.length
      ? await this.db.query<any[]>(
        `SELECT p.*, c.name category_name, c.code category_code, b.name brand_name, b.code brand_code,
              s.name supplier_name, u.name unit_name,
              COALESCE((SELECT SUM(iv.available_quantity) FROM inventory iv WHERE iv.product_id=p.id),0) stock_total,
              ${viewStore > 0 ? 'COALESCE(i.available_quantity,0)' : 'NULL'} stock,
              ${limitPack} stock_limit_pack,
              (SELECT COUNT(*) FROM product_grade g WHERE g.product_id=p.id AND g.status=1) grade_count
       FROM product p
       LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=?
       LEFT JOIN product_category c ON c.id=p.category_id
       LEFT JOIN brand b ON b.id=p.brand_id
       LEFT JOIN supplier s ON s.id=p.supplier_id
       LEFT JOIN product_unit u ON u.id=p.unit_id
       WHERE p.id IN (${ids.map(() => '?').join(',')}) ORDER BY p.id`,
        [viewStore > 0 ? viewStore : storeId, ...ids],
      )
      : [];
    const total = Number(totalRow?.c ?? 0);
    // 每店库存明细：只在「全部门店」视角才查，单店视角直接用主查询里的库存，不多跑 SQL
    const stockMap = new Map<number, any[]>();
    const allStores = viewStore <= 0;
    // 库存明细、门店档案、门店价三条互不依赖，并发发出去（串行的话列表页要多等两个往返）
    const [invRows, storeList, ovMap] = await Promise.all([
      allStores && ids.length
        ? this.db.query<any[]>(
          `SELECT iv.product_id pid, iv.store_id sid, st.name sname, st.code scode,
                  COALESCE(iv.available_quantity,0) qty, COALESCE(iv.quantity,0) qty_total
           FROM inventory iv LEFT JOIN store st ON st.id=iv.store_id
           WHERE iv.product_id IN (${ids.map(() => '?').join(',')})
           ORDER BY st.id, iv.warehouse_id`,
          ids,
        )
        : Promise.resolve<any[]>([]),
      allStores
        ? this.db.query<any[]>('SELECT id, name, code FROM store ORDER BY id')
        : Promise.resolve<any[]>([]),
      this.storePrices(storeId, ids),
    ]);
    {
      for (const iv of invRows) {
        const k = Number(iv.pid);
        const arr = stockMap.get(k) || [];
        // 同门店多仓合并成一行
        const hit = arr.find((x) => x.storeId === Number(iv.sid));
        if (hit) hit.qty += Number(iv.qty || 0);
        else arr.push({
          storeId: Number(iv.sid),
          storeName: iv.sname || `门店${iv.sid}`,
          storeCode: iv.scode ?? '',
          qty: Number(iv.qty || 0),
        });
        stockMap.set(k, arr);
      }
    }
    // 按门店档案的顺序补齐：每个门店都占一行，没库存的显示 0，方便一眼看全
    if (allStores) {
      for (const [k, arr] of stockMap) {
        const full: any[] = [];
        for (const st of storeList) {
          const hit = arr.find((x) => x.storeId === Number(st.id));
          full.push({
            storeId: Number(st.id), storeName: st.name, storeCode: st.code ?? '',
            qty: hit ? hit.qty : 0,
          });
        }
        stockMap.set(k, full);
      }
      // 完全没有库存记录的商品，也按门店给出全 0
      if (storeList.length) {
        for (const r of rows) {
          const k = Number(r.id);
          if (!stockMap.has(k)) {
            stockMap.set(k, storeList.map((st) => ({ storeId: Number(st.id), storeName: st.name, storeCode: st.code ?? '', qty: 0 })));
          }
        }
      }
    }
    return {
      records: rows.map((r) => this.vo({
        ...this.mergeStorePrice(r, ovMap.get(Number(r.id))),
        // 全店视角 stock 与 stock_total 同值（SQL 里不再重复算一次），这里补回去，接口字段保持原样
        stock: r.stock != null ? r.stock : r.stock_total,
        // 单店视角只给这一条，前端不必再按门店挑
        stocks: stockMap.get(Number(r.id)) || (viewStore > 0
          ? [{ storeId: viewStore, storeName: '', storeCode: '', qty: Number(r.stock ?? r.stock_total ?? 0) }]
          : []),
      })),
      total, page, size,
    };
  }

  /**
   * 关键词「前缀命中」的各个分支（商品档案列表搜索用，1.44.2）。
   *
   * 为什么拆成 UNION 分支：一个 OR 跨四个字段时 MySQL 基本放弃索引，直接全表扫
   * （20 万商品实测 20 秒级）。拆开后每个分支各自走自己字段的索引范围扫，
   * 再把少量 id 合并；代价只跟「命中条数」有关，跟表多大无关。
   *   name     → idx_product_del_name
   *   sku      → idx_product_del_sku（uk_store_sku 首列是 store_id，单独按 sku 前缀用不了）
   *   barcode  → idx_product_del_barcode
   *   mnemonic → idx_product_del_mnemonic
   *
   * 两个细节：
   * ① sku / 条码 / 拼音码只有 ≥3 位才参与前缀：输一个「6」会让条码命中近全表，反而更慢；
   *    品名不限长度（中文一个字就是「按品名首字查」）。
   * ② 用户输入里的 % 和 _ 要转义成普通字符，否则等于让他手写通配符。
   */
  private keywordPrefixBranches(kw: string, cond: string, condParams: any[]): Array<{ sql: string; params: any[] }> {
    const esc = kw.replace(/[\\%_]/g, (s) => `\\${s}`);
    const like = `${esc}%`;
    const out: Array<{ sql: string; params: any[] }> = [
      { sql: `SELECT p.id FROM product p WHERE ${cond} AND p.name LIKE ?`, params: [...condParams, like] },
    ];
    if (kw.length >= 3) {
      for (const f of ['sku', 'barcode', 'mnemonic']) {
        out.push({ sql: `SELECT p.id FROM product p WHERE ${cond} AND p.${f} LIKE ?`, params: [...condParams, like] });
      }
    }
    return out;
  }

  /**
   * 品名「中间串」的快速检索分支（1.44.12，2026-12-29 20 万商品实测）。
   *
   * 只做中文品名，走 ft_product_name（ngram 全文索引）短语检索：
   *   MATCH(name) AGAINST('"土豆"' IN BOOLEAN MODE) 语义等于 name LIKE '%土豆%'，实测毫秒级。
   * 不做 sku / 条码 / 拼音码的中段：这些字段没有全文索引，中段只能全表扫
   * （20 万行实测 2.4 秒 × 每次搜索），商品列表受不了，这类中段搜索保持原来的前缀能力。
   *
   * 两个坑：
   * ① ngram_token_size=2，关键词少于 2 字切不出词，直接返回空分支，别让调用方以为「查过了」；
   * ② 短语要用双引号包住，关键词自带的引号/反斜杠/布尔符号先抹掉，否则整条 SQL 语法错。
   */
  private keywordMidBranches(kw: string, cond: string, condParams: any[]): Array<{ sql: string; params: any[] }> {
    if (kw.length < 2) return [];
    if (!/[\u4e00-\u9fff]/.test(kw)) return [];
    const phrase = kw.replace(/["\\@()~*+\-<>]/g, ' ');
    return [{
      sql: `SELECT p.id FROM product p WHERE ${cond} AND MATCH(p.name) AGAINST(? IN BOOLEAN MODE)`,
      params: [...condParams, `"${phrase}"`],
    }];
  }

  /**
   * 能否完全信任全文检索的结果（搜不到就当真的没有，不再全表兜底）。
   * 判据与会员列表一致：中文、≥2 字、不含空白；这种关键词下 ngram 短语检索与 LIKE '%kw%' 结果集一致。
   */
  private ngramTrusted(kw: string): boolean {
    return /[\u4e00-\u9fff]/.test(kw) && kw.length >= 2 && !/\s/.test(kw);
  }

  /**
   * 按条码取商品，三档匹配：
   *   1) 商品条码 / 自编码直接命中（含生鲜 5 位码）
   *   2) 电子秤店内码（13 位重量码/金额码、18 位金额+重量），规则见商品设置「生鲜码 / 电子秤」
   *   3) 包装条码（一品多包装）：1 箱的条码扫出来要按箱的系数进单
   */
  async getByBarcode(barcode: string) {
    const storeId = currentStoreId();
    const key = String(barcode ?? '').trim();
    // 国际条码允许重复（2.22 起）：一个条码命中多个商品时把候选带回去，收银台让用户点选
    // 1.44.7 扫码提速：原来写成 (p.barcode=? OR p.sku=?) 一个 OR 跨两个索引，
    // 优化器直接放弃索引走 idx_product_del_id 扫 9.8 万行（20 万商品实测 440~980ms）；
    // 拆成两条各自走 idx_barcode / idx_product_del_sku，实测各 1ms，见 _tmp/bench_product_scan.js
    const hitCols = `p.id,p.sku,p.name,p.spec,p.packing_unit,p.barcode,p.sale_price,p.status,
              COALESCE(i.available_quantity,0) stock`;
    const hitByField = (field: 'barcode' | 'sku') => this.db.query<any[]>(
      `SELECT ${hitCols}
       FROM product p LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=?
       WHERE p.${field}=? AND p.is_deleted=0 AND (p.store_id=? OR p.store_id=0)
       ORDER BY p.id LIMIT 30`,
      [storeId, key, storeId],
    );
    // 两条结果合并：
    // ① 同一商品既命中条码又命中自编码（罕见）时按 id 去重，否则收银台会列两个同名候选；
    // ② 按 id 升序、截前 30，与改前 ORDER BY p.id LIMIT 30 的候选顺序保持一致。
    const hitSeen = new Set<number>();
    const hit = [...(await hitByField('barcode')), ...(await hitByField('sku'))]
      .filter((r) => (hitSeen.has(Number(r.id)) ? false : (hitSeen.add(Number(r.id)), true)))
      .sort((a, b) => Number(a.id) - Number(b.id))
      .slice(0, 30);
    if (hit.length > 1) {
      return {
        multiple: true,
        barcode: key,
        candidates: hit.map((r) => ({
          id: r.id, sku: r.sku, name: r.name, spec: r.spec, unit: r.packing_unit,
          salePrice: r.sale_price, status: r.status, stock: Number(r.stock || 0),
        })),
      };
    }
    // 1.44.7 同上游原因：条码、自编码分两条查，先条码后自编码，命中即止；
    // 正常扫码（条码在商品上）只发一条走 idx_barcode 的 SQL，实测 1ms。
    // 电子秤码解出的 plu 走这里时也照这个顺序试，plu 可能是条码也可能是自编码。
    const byKey = async (k: string) => {
      const byField = (field: 'barcode' | 'sku') => this.db.one<any>(
        `SELECT p.*, COALESCE(i.available_quantity,0) stock FROM product p
         LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=?
         WHERE p.${field}=? AND p.is_deleted=0 AND (p.store_id=? OR p.store_id=0) LIMIT 1`,
        [storeId, k, storeId],
      );
      return (await byField('barcode')) || (await byField('sku'));
    };
    let p = await byKey(key);
    let pkg: any = null;
    if (!p) {
      // 包装条码：联表取商品，包装信息用别名避开 p.* 的同名列
      const row = await this.db.one<any>(
        `SELECT p.*, COALESCE(i.available_quantity,0) stock,
                pp.id AS pp_id, pp.name AS pp_name, pp.factor AS pp_factor, pp.sale_price AS pp_price
         FROM product_package pp
         JOIN product p ON p.id=pp.product_id
         LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=?
         WHERE pp.barcode=? AND pp.status=1 AND p.is_deleted=0
           AND (p.store_id=? OR p.store_id=0) LIMIT 1`,
        [storeId, key, storeId],
      );
      if (row) {
        pkg = { id: row.pp_id, name: row.pp_name, factor: Number(row.pp_factor), salePrice: row.pp_price };
        p = row;
      }
    }
    // 一品多码：副条码（旧包装码、供应商条码、外箱码）同样落到这个商品上，价格库存全按主商品
    if (!p) {
      p = await this.db.one<any>(
        `SELECT p.*, COALESCE(i.available_quantity,0) stock
         FROM product_barcode pb
         JOIN product p ON p.id=pb.product_id
         LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=?
         WHERE pb.barcode=? AND pb.status=1 AND p.is_deleted=0
           AND (p.store_id=? OR p.store_id=0) LIMIT 1`,
        [storeId, key, storeId],
      );
    }
    // 生鲜分级条码：扫 12301/12302/12303 都要落到主商品上（库存扣主商品），只把价格换成等级价
    let gradeRow: any = null;
    if (!p) {
      gradeRow = await this.byGradeBarcode(key, storeId);
      if (gradeRow) p = gradeRow;
    }
    const scaleCfg = await this.rules.scaleConfig();
    const scale = parseScaleBarcode(key, scaleCfg);
    if (!p && scale) {
      p = await byKey(scale.plu);
      if (!p) {
        gradeRow = await this.byGradeBarcode(scale.plu, storeId);
        if (gradeRow) p = gradeRow;
      }
    }
    if (!p) throw new BizException(Code.BARCODE_NOT_FOUND, '条码未找到对应商品');
    if (![1, 2, 3].includes(Number(p.status))) {
      throw new BizException(Code.PRODUCT_OFF_SHELF, '商品已停售或淘汰');
    }
    // 门店价覆盖：先套门店价，再让等级价/包装价覆盖（等级与包装是更具体的价格）
    this.mergeStorePrice(p, (await this.storePrices(storeId, [Number(p.id)])).get(Number(p.id)));
    const vo: any = this.vo(p);
    const hitBarcode = gradeRow ? String(gradeRow.g_barcode) : String(p.barcode ?? '').trim();
    if (gradeRow) {
      vo.gradeId = Number(gradeRow.g_id);
      vo.gradeName = String(gradeRow.g_name ?? '');
      vo.barcode = String(gradeRow.g_barcode ?? '');
      vo.salePrice = Number(gradeRow.g_price ?? 0);
      vo.memberPrice = null;
      vo.memberPrice1 = null;
      vo.memberPrice2 = null;
      vo.memberPrice3 = null;
      vo.name = `${p.name} ${gradeRow.g_name}`;
    }
    if (pkg) {
      vo.packageId = pkg.id;
      vo.packageName = pkg.name;
      vo.packageFactor = pkg.factor;
      if (pkg.salePrice != null) vo.salePrice = Number(pkg.salePrice);
    }
    // 电子秤码额外带上秤上量的重量/金额/件数，收银台据此直接入单
    if (scale && scale.plu === hitBarcode) {
      // 【计件 vs 称重】同一段 5 位数，称重商品是重量、计件商品是件数（竞品也是按商品计价方式分）。
      // 计件商品扫 00005 要变成 5 件，绝不能乘 0.001 当成 0.005kg。
      // 判定口径：计价方式=称重(2) 或 勾了「计重」→ 称重；其余（计件 1/3）→ 件数。
      const isPiece = !(Number(p.is_weigh) === 1 || Number(p.price_type) === 2);
      if (isPiece) {
        vo.scaleCount = scalePieceCount(scale, scaleCfg);
        vo.scaleQty = null;
        vo.scaleAmount = null;
      } else {
        vo.scaleCount = null;
        vo.scaleQty = scale.qty ?? null;
        vo.scaleAmount = scale.amount ?? null;
      }
      vo.scaleMode = scale.mode;
    }
    return vo;
  }

  /** 等级条码命中：返回主商品整行 + g_* 别名字段（没命中返回 null） */
  private async byGradeBarcode(barcode: string, storeId: number) {
    return this.db.one<any>(
      `SELECT p.*, COALESCE(i.available_quantity,0) stock,
              g.id AS g_id, g.name AS g_name, g.barcode AS g_barcode, g.sale_price AS g_price
       FROM product_grade g
       JOIN product p ON p.id=g.product_id
       LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=?
       WHERE g.barcode=? AND g.status=1 AND p.is_deleted=0
         AND (p.store_id=? OR p.store_id=0) LIMIT 1`,
      [storeId, String(barcode ?? '').trim(), storeId],
    );
  }

  /** 商品的等级列表（含主商品占的 PLU1，前端按 4 个条码展示） */
  async gradesOf(productId: number) {
    const rows = await this.db.query<any[]>(
      `SELECT * FROM product_grade WHERE product_id=? ORDER BY level_no, sort, id`, [productId],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      levelNo: Number(r.level_no),
      name: r.name,
      barcode: r.barcode,
      salePrice: Number(r.sale_price),
      pluNo: r.plu_no != null ? Number(r.plu_no) : null,
      status: Number(r.status),
    }));
  }

  /**
   * 保存等级（整体覆盖）。等级不建库存、不进采购；
   * 条码要全局唯一：不能撞商品条码、包装条码、别的商品的等级条码。
   */
  async saveGrades(productId: number, list: any[]) {
    const product = await this.db.one<any>(
      'SELECT id, name, barcode, sale_price FROM product WHERE id=? AND is_deleted=0', [productId],
    );
    if (!product) throw new BizException(Code.PRODUCT_NOT_FOUND, '商品不存在');
    const rows = Array.isArray(list) ? list : [];
    const clean: any[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] ?? {};
      const name = String(r.name ?? '').trim();
      const barcode = String(r.barcode ?? '').trim();
      const price = Number(r.salePrice ?? r.sale_price ?? 0);
      if (!name) throw new BizException(Code.PARAM_ERROR, `第 ${i + 1} 个等级没填名称`);
      if (!barcode) throw new BizException(Code.PARAM_ERROR, `等级「${name}」没填条码`);
      if (!Number.isFinite(price) || price < 0) throw new BizException(Code.PARAM_ERROR, `等级「${name}」售价不合法`);
      if (seen.has(barcode)) throw new BizException(Code.PARAM_ERROR, `条码 ${barcode} 在本次保存里重复`);
      seen.add(barcode);
      if (barcode === String(product.barcode ?? '').trim()) {
        throw new BizException(Code.PARAM_ERROR, `条码 ${barcode} 是主商品自己的条码，等级要换一个`);
      }
      const dupProduct = await this.db.one<any>(
        'SELECT id FROM product WHERE barcode=? AND is_deleted=0 AND id<>? LIMIT 1', [barcode, productId],
      );
      if (dupProduct) throw new BizException(Code.PARAM_ERROR, `条码 ${barcode} 已被其它商品占用`);
      const dupPkg = await this.db.one<any>(
        'SELECT id FROM product_package WHERE barcode=? LIMIT 1', [barcode],
      );
      if (dupPkg) throw new BizException(Code.PARAM_ERROR, `条码 ${barcode} 已被商品包装占用`);
      const dupGrade = await this.db.one<any>(
        'SELECT id FROM product_grade WHERE barcode=? AND product_id<>? LIMIT 1', [barcode, productId],
      );
      if (dupGrade) throw new BizException(Code.PARAM_ERROR, `条码 ${barcode} 已被其它商品的等级占用`);
      clean.push({ name, barcode, price, levelNo: i + 1, pluNo: i + 2 });
    }
    await this.db.transaction(async (tx) => {
      await tx.execute('DELETE FROM product_grade WHERE product_id=?', [productId]);
      for (const g of clean) {
        await tx.insert('product_grade', {
          store_id: currentStoreId(), product_id: productId,
          level_no: g.levelNo, name: g.name, barcode: g.barcode,
          sale_price: g.price, plu_no: g.pluNo, status: 1, sort: g.levelNo,
        });
      }
      await tx.execute('UPDATE product SET grade_flag=? WHERE id=?', [clean.length ? 1 : 0, productId]);
    });
    return this.gradesOf(productId);
  }

  /**
   * 门店价格：只读。数据全部来自调价单审核（store_product_price），没有记录的门店按档案价销售。
   * 有数据才更新，所以这里不提供手工改价入口。
   */
  async storePricesOf(productId: number) {
    const p = await this.db.one<any>(
      `SELECT id, name, sku, barcode, store_id, sale_price, member_price, min_sale_price, cost_price
       FROM product WHERE id=? AND is_deleted=0`, [productId],
    );
    if (!p) throw new BizException(Code.PRODUCT_NOT_FOUND, '商品不存在');
    // 总部账号看全部门店；门店账号只看自己这家（和历史数据范围口径一致）
    const user = currentUser();
    const isHq = !!user.isHeadquarters;
    const myStoreId = Number(user.storeId ?? 0);
    const scopeSql = isHq ? '' : ' AND sp.store_id=?';
    const scopeParams = isHq ? [] : [myStoreId];
    const rows = await this.db.query<any[]>(
      `SELECT sp.*, s.name store_name, s.code store_code, s.type store_type,
              pc.bill_no, pc.bill_date, pc.price_flags, pc.audit_time, pc.audit_user_name,
              u.real_name editor_name
       FROM store_product_price sp
       LEFT JOIN store s ON s.id=sp.store_id
       LEFT JOIN price_change pc ON pc.id=sp.source_bill_id
       LEFT JOIN sys_user u ON u.id=sp.updated_by
       WHERE sp.product_id=?${scopeSql}
       ORDER BY sp.store_id`, [productId, ...scopeParams],
    );
    // 总部是管理主体，不是销售门店，不算进「N 家门店」
    const total = await this.db.one<any>(
      'SELECT COUNT(*) c FROM store WHERE is_deleted=0 AND (type IS NULL OR type<>1)',
    );
    const num = (v: any) => (v == null || v === '' ? null : Number(v));
    const money = (v: any) => (v == null || v === '' ? null : Number(v).toFixed(2));
    const dt = (v: any) => {
      if (!v) return null;
      if (!(v instanceof Date)) return String(v);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())} ${pad(v.getHours())}:${pad(v.getMinutes())}:${pad(v.getSeconds())}`;
    };
    const KIND: Record<string, string> = { retail: '零售价', member: '会员价', min: '最低售价', cost: '进价' };
    const base = {
      salePrice: money(p.sale_price), memberPrice: money(p.member_price),
      minSalePrice: money(p.min_sale_price), costPrice: money(p.cost_price),
    };
    return {
      productId: Number(p.id),
      name: p.name,
      code: p.sku ?? '',
      barcode: p.barcode ?? '',
      base,
      ownStoreOnly: Number(p.store_id) > 0,
      storeCount: isHq ? Number(total?.c || 0) : 1,
      rows: rows.filter((r) => !(isHq && Number(r.store_type) === 1)).map((r) => {
        const flags = String(r.price_flags || '').split(',').filter(Boolean);
        const sale = num(r.sale_price);
        return {
          storeId: Number(r.store_id),
          storeName: r.store_name || `门店${r.store_id}`,
          storeCode: r.store_code || '',
          salePrice: money(r.sale_price),
          memberPrice: money(r.member_price),
          minSalePrice: money(r.min_sale_price),
          costPrice: money(r.cost_price),
          saleDiff: sale != null && p.sale_price != null ? (sale - Number(p.sale_price)).toFixed(2) : null,
          flagsText: flags.map((k) => KIND[k] || k).join('、'),
          sourceBillId: r.source_bill_id != null ? Number(r.source_bill_id) : null,
          billNo: r.bill_no || '',
          auditTime: dt(r.audit_time) || dt(r.updated_at),
          editor: r.audit_user_name || r.editor_name || '',
        };
      }),
    };
  }

  /**
   * 门店供应商：每个门店实际用的供应商。
   * 数据来源三条：总部默认（商品档案上的供应商）、入库自动记录（验收入库时落库）、手工指定。
   */
  async storeSuppliersOf(productId: number) {
    const p = await this.db.one<any>(
      `SELECT p.id, p.name, p.sku, p.barcode, p.store_id, p.supplier_id, s.name supplier_name
       FROM product p LEFT JOIN supplier s ON s.id=p.supplier_id
       WHERE p.id=? AND p.is_deleted=0`, [productId],
    );
    if (!p) throw new BizException(Code.PRODUCT_NOT_FOUND, '商品不存在');
    const user = currentUser();
    const isHq = !!user.isHeadquarters;
    const myStoreId = Number(user.storeId ?? 0);
    // 总部是管理主体不是销售门店，不计入门店列表（和门店价格口径一致）
    const stores = await this.db.query<any[]>(
      `SELECT id, name, code FROM store
       WHERE is_deleted=0 AND (type IS NULL OR type<>1) ${isHq ? '' : 'AND id=?'}
       ORDER BY id`, isHq ? [] : [myStoreId],
    );
    const recs = await this.db.query<any[]>(
      `SELECT ss.*, s.name supplier_name FROM product_store_supplier ss
       LEFT JOIN supplier s ON s.id=ss.supplier_id WHERE ss.product_id=?`, [productId],
    );
    const recMap = new Map<number, any>(recs.map((r) => [Number(r.store_id), r]));
    const pad = (n: number) => String(n).padStart(2, '0');
    const dt = (v: any) => {
      if (!v) return '';
      const d = v instanceof Date ? v : new Date(v);
      if (isNaN(d.getTime())) return String(v);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    const SOURCE_TEXT: Record<string, string> = { hq: '总部默认', receive: '入库自动', manual: '手工指定' };
    const rows = stores.map((st) => {
      const rec = recMap.get(Number(st.id));
      const manual = rec && Number(rec.manual) === 1;
      // 入库记录才算「入库自动」；取消手工指定后没进货记录的，直接回落到总部供应商
      const hasReceive = !!(rec && Number(rec.in_times) > 0 && Number(rec.supplier_id) > 0);
      const recSupplierId = manual ? Number(rec.supplier_id || 0) : (hasReceive ? Number(rec.supplier_id) : 0);
      const supplierId = recSupplierId || Number(p.supplier_id || 0);
      const source = manual ? 'manual' : (hasReceive ? 'receive' : 'hq');
      return {
        storeId: Number(st.id),
        storeName: st.name || `门店${st.id}`,
        storeCode: st.code || '',
        supplierId: supplierId || null,
        supplierName: (recSupplierId ? rec.supplier_name : p.supplier_name) || '',
        source,
        sourceText: SOURCE_TEXT[source],
        manual,
        lastReceiptNo: rec?.last_receipt_no || '',
        lastReceiptAt: dt(rec?.last_receipt_at),
        inTimes: Number(rec?.in_times || 0),
        inQty: rec?.in_qty != null ? Number(rec.in_qty) : 0,
      };
    });
    return {
      productId: Number(p.id), name: p.name, code: p.sku ?? '', barcode: p.barcode ?? '',
      baseSupplierId: Number(p.supplier_id || 0), baseSupplierName: p.supplier_name || '',
      ownStoreOnly: Number(p.store_id) > 0,
      storeCount: stores.length,
      rows,
    };
  }

  /** 手工指定某门店的供应商；supplierId 传 0 表示取消指定，回到「入库自动 / 总部默认」 */
  async setStoreSupplier(productId: number, storeId: number, supplierId: number) {
    const p = await this.db.one<any>('SELECT id FROM product WHERE id=? AND is_deleted=0', [productId]);
    if (!p) throw new BizException(Code.PRODUCT_NOT_FOUND, '商品不存在');
    const st = await this.db.one<any>('SELECT id, name FROM store WHERE id=? AND is_deleted=0', [storeId]);
    if (!st) throw new BizException(Code.PARAM_ERROR, '门店不存在');
    const sid = Number(supplierId || 0);
    if (!sid) {
      // 取消手工指定：清掉手工标记；本来就没有入库记录的，供应商一并清空，回到总部默认
      await this.db.execute(
        `UPDATE product_store_supplier
            SET manual=0, supplier_id=IF(in_times>0, supplier_id, 0),
                last_receipt_no=IF(in_times>0, last_receipt_no, NULL),
                last_receipt_at=IF(in_times>0, last_receipt_at, NULL), updated_at=NOW()
          WHERE product_id=? AND store_id=?`,
        [productId, storeId],
      );
      return this.storeSuppliersOf(productId);
    }
    const sup = await this.db.one<any>('SELECT id, name, store_id FROM supplier WHERE id=? AND status=1', [sid]);
    if (!sup) throw new BizException(Code.PARAM_ERROR, '供应商不存在');
    const supStore = Number(sup.store_id || 0);
    // 门店供应商只有本门店能用；总部供应商全部门店可用
    if (supStore > 0 && supStore !== Number(storeId)) {
      throw new BizException(Code.PARAM_ERROR, `「${sup.name}」是其他门店的专属供应商，本门店不能使用`);
    }
    const cur = await this.db.one<any>(
      'SELECT id FROM product_store_supplier WHERE product_id=? AND store_id=?', [productId, storeId],
    );
    if (cur) {
      await this.db.update('product_store_supplier', Number(cur.id), {
        supplier_id: sid, manual: 1, updated_at: new Date(),
      });
    } else {
      await this.db.insert('product_store_supplier', {
        product_id: productId, store_id: storeId, supplier_id: sid, manual: 1,
        in_times: 0, in_qty: 0, updated_at: new Date(),
      });
    }
    return this.storeSuppliersOf(productId);
  }

  async detail(id: number) {
    const storeId = currentStoreId();
    const p = await this.db.one<any>(
      // 维护记录要显示「谁建的、谁最后改的」：product 表只存 created_by/updated_by 数字，
      // 两个 LEFT JOIN sys_user 把真实姓名带出来；账号被删时回落 null，前端显示占位符
      `SELECT p.*, c.name category_name, c.code category_code, b.name brand_name, b.code brand_code,
              s.name supplier_name, u.name unit_name, COALESCE(i.available_quantity,0) stock,
              cu.real_name created_by_name, uu.real_name updated_by_name
       FROM product p
       LEFT JOIN product_category c ON c.id=p.category_id
       LEFT JOIN brand b ON b.id=p.brand_id
       LEFT JOIN supplier s ON s.id=p.supplier_id
       LEFT JOIN product_unit u ON u.id=p.unit_id
       LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=?
       LEFT JOIN sys_user cu ON cu.id=p.created_by
       LEFT JOIN sys_user uu ON uu.id=p.updated_by
       WHERE p.id=? AND p.is_deleted=0`, [storeId, id],
    );
    if (!p) throw new BizException(Code.PRODUCT_NOT_FOUND, '商品不存在');
    this.mergeStorePrice(p, (await this.storePrices(storeId, [Number(p.id)])).get(Number(p.id)));
    const vo: any = this.vo(p);
    // 1.38.6 补：库存预警阈值随详情一起回填。
    // 坑：列表接口早带了这两个字段，详情没带，档案里填完保存、再打开编辑又是 0，用户以为没存上。
    // 总部/超管（storeId=0）本店没有库存行，按 stockLimitRow 的兜底规则取一条真实门店行，
    // 同时把「这条阈值属于哪家店」告诉前端，界面上一句话点明，避免以为改的是全公司默认值。
    const lim = await this.stockLimitRow(id, storeId);
    vo.safetyStock = lim ? Number(lim.safety_stock || 0) : 0;
    vo.maxStock = lim ? Number(lim.max_stock || 0) : 0;
    vo.stockLimitStoreId = lim?.store_id ? Number(lim.store_id) : null;
    vo.stockLimitStoreName = lim?.store_name ?? null;
    vo.packages = await this.listPackages(id);
    vo.barcodes = await this.listBarcodes(id);
    return vo;
  }

  /** 商品的副条码（一品多码） */
  async listBarcodes(productId: number) {
    const rows = await this.db.query<any[]>(
      'SELECT id, barcode, remark FROM product_barcode WHERE product_id=? AND status=1 ORDER BY id',
      [productId],
    );
    return rows.map((r) => ({
      id: Number(r.id), barcode: r.barcode ?? '', remark: r.remark ?? '',
    }));
  }

  async barcodesOf(productId: number) {
    return this.listBarcodes(productId);
  }

  /**
   * 保存副条码：整体覆盖（先删后插）。
   * 未提交 barcodes 字段时不动，启停售等老调用方不会被清空。
   * 副条码全局唯一：不能撞主条码、包装码、等级码、别的商品的副条码。
   */
  async saveBarcodes(productId: number, input: any) {
    if (input === undefined || input === null) return;
    const product = await this.db.one<any>(
      'SELECT id, store_id, barcode FROM product WHERE id=? AND is_deleted=0', [productId],
    );
    if (!product) throw new BizException(Code.PRODUCT_NOT_FOUND, '商品不存在');
    const rows = Array.isArray(input) ? input : [];
    const main = String(product.barcode ?? '').trim();
    const clean: Array<{ barcode: string; remark: string }> = [];
    const seen = new Set<string>();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] ?? {};
      const barcode = String(typeof r === 'string' ? r : (r.barcode ?? '')).trim();
      const remark = String(r?.remark ?? '').trim().slice(0, 100);
      if (!barcode) continue;   // 空行直接跳过，不因为多一行没填就报错
      if (seen.has(barcode)) throw new BizException(Code.PARAM_ERROR, `副条码 ${barcode} 在本商品里重复了`);
      seen.add(barcode);
      if (barcode === main) throw new BizException(Code.PARAM_ERROR, `条码 ${barcode} 已经是主条码，不用再录一遍`);
      const dupProduct = await this.db.one<any>(
        'SELECT id FROM product WHERE barcode=? AND is_deleted=0 AND id<>? LIMIT 1', [barcode, productId],
      );
      if (dupProduct) throw new BizException(Code.PARAM_ERROR, `条码 ${barcode} 已被其它商品的主条码占用`);
      const dupPkg = await this.db.one<any>(
        'SELECT id FROM product_package WHERE barcode=? AND product_id<>? LIMIT 1', [barcode, productId],
      );
      if (dupPkg) throw new BizException(Code.PARAM_ERROR, `条码 ${barcode} 已被某个商品包装占用`);
      const dupGrade = await this.db.one<any>(
        'SELECT id FROM product_grade WHERE barcode=? AND product_id<>? LIMIT 1', [barcode, productId],
      );
      if (dupGrade) throw new BizException(Code.PARAM_ERROR, `条码 ${barcode} 已被某个商品等级占用`);
      const dupAlt = await this.db.one<any>(
        'SELECT id FROM product_barcode WHERE barcode=? AND product_id<>? LIMIT 1', [barcode, productId],
      );
      if (dupAlt) throw new BizException(Code.PARAM_ERROR, `条码 ${barcode} 已被其它商品占用`);
      clean.push({ barcode, remark });
    }
    await this.db.transaction(async (tx) => {
      await tx.execute('DELETE FROM product_barcode WHERE product_id=?', [productId]);
      for (const b of clean) {
        await tx.insert('product_barcode', {
          product_id: productId, store_id: Number(product.store_id) || 0,
          barcode: b.barcode, remark: b.remark, status: 1,
        });
      }
    });
  }

  /** 商品的多包装列表（按录入顺序，最小包装在前） */
  async listPackages(productId: number) {
    const rows = await this.db.query<any[]>(
      `SELECT * FROM product_package WHERE product_id=? AND status=1 ORDER BY sort, id`, [productId],
    );
    return rows.map((r) => ({
      id: r.id, name: r.name, factor: Number(r.factor),
      barcode: r.barcode ?? '', salePrice: r.sale_price != null ? Number(r.sale_price) : '',
      isBase: Number(r.is_base) === 1,
    }));
  }

  /** 单独提供包装列表接口（入库/开单弹窗按需拉取） */
  async packagesOf(productId: number) {
    return this.listPackages(productId);
  }

  /**
   * 保存多包装：整体覆盖（先删后插）。
   * 未提交 packages 字段时不动，老调用方（如启停售）不会被清空包装。
   */
  private async savePackages(productId: number, input: any) {
    const pkgs = normalizePackages(input);
    if (pkgs === undefined) return;
    for (const p of pkgs) {
      if (!p.barcode) continue;
      const dupPkg = await this.db.one<any>(
        'SELECT id FROM product_package WHERE barcode=? AND product_id<>? LIMIT 1', [p.barcode, productId],
      );
      if (dupPkg) throw new BizException(Code.PARAM_ERROR, `包装条码 ${p.barcode} 已被其它商品占用`);
      const dupProduct = await this.db.one<any>(
        'SELECT id FROM product WHERE barcode=? AND is_deleted=0 AND id<>? LIMIT 1', [p.barcode, productId],
      );
      if (dupProduct) throw new BizException(Code.PARAM_ERROR, `包装条码 ${p.barcode} 与其它商品条码重复`);
    }
    await this.db.transaction(async (tx) => {
      await tx.execute('DELETE FROM product_package WHERE product_id=?', [productId]);
      for (const p of pkgs) {
        await tx.insert('product_package', {
          store_id: currentStoreId(), product_id: productId, name: p.name, factor: p.factor,
          barcode: p.barcode, sale_price: p.salePrice, is_base: p.isBase ? 1 : 0,
          sort: p.sort, status: 1,
        });
      }
    });
  }

  /** 按「商品设置」规则校验商品档案 */
  private async validateForSave(body: any, rules: any, excludeId: number) {
    const sku = String(body?.sku ?? '').trim();
    const name = String(body?.name ?? '').trim();
    if (!sku) throw new BizException(Code.PARAM_ERROR, '商品编码不能为空（可在初始化设置里开启自动生成）');
    if (!name) throw new BizException(Code.PARAM_ERROR, '商品名称不能为空');
    // 商品编码是系统唯一码：固定不允许重复（2.22 起不再作为可配开关）
    const dup = await this.db.one<any>('SELECT id FROM product WHERE sku=? AND id<>?', [sku, excludeId]);
    if (dup) throw new BizException(Code.PARAM_ERROR, `商品编码 ${sku} 已存在，商品编码不允许重复`);
    if (!rules.productNameDuplicate) {
      const dup = await this.db.one<any>('SELECT id FROM product WHERE name=? AND is_deleted=0 AND id<>?', [name, excludeId]);
      if (dup) throw new BizException(Code.PARAM_ERROR, '商品名称已存在（可在商品设置中允许重复）');
    }
    const barcode = String(body?.barcode ?? '').trim();
    if (rules.productBarcodeRequired && !barcode) throw new BizException(Code.PARAM_ERROR, '条码不能为空（商品设置中已设为必填）');
    if (barcode && !rules.productBarcodeDuplicate) {
      const dup = await this.db.one<any>('SELECT id FROM product WHERE barcode=? AND is_deleted=0 AND id<>?', [barcode, excludeId]);
      if (dup) throw new BizException(Code.PARAM_ERROR, '条码已存在（可在商品设置中允许重复）');    }
    const categoryId = Number(body?.categoryId || 0);
    const brandId = Number(body?.brandId || 0);
    const unitId = Number(body?.unitId || 0);
    if (rules.productCategoryRequired && !categoryId) throw new BizException(Code.PARAM_ERROR, '请选择商品类别（商品设置中已设为必填）');
    if (rules.productBrandRequired && !brandId) throw new BizException(Code.PARAM_ERROR, '请选择品牌（商品设置中已设为必填）');
    if (rules.productUnitRequired && !unitId) throw new BizException(Code.PARAM_ERROR, '请选择单位（商品设置中已设为必填）');
    if (rules.productLeafCategoryRequired && categoryId) {
      const child = await this.db.one<any>('SELECT id FROM product_category WHERE parent_id=? AND is_deleted=0 LIMIT 1', [categoryId]);
      if (child) throw new BizException(Code.PARAM_ERROR, '必须选择末级类别（可在商品设置中关闭）');
    }
    const salePrice = Number(body?.salePrice ?? 0);
    const costPrice = Number(body?.costPrice ?? 0);
    if (!Number.isFinite(salePrice) || salePrice < 0) throw new BizException(Code.PARAM_ERROR, '销售价不合法');
    if (!Number.isFinite(costPrice) || costPrice < 0) throw new BizException(Code.PARAM_ERROR, '成本价不合法');
    if (rules.productPriceGeCost && salePrice < costPrice) {
      throw new BizException(Code.PARAM_ERROR, '零售价不得低于进价（商品设置中已启用）');
    }
    return { sku, name, barcode, categoryId, brandId, unitId, salePrice, costPrice };
  }

  /** 截图表单扩展字段：把前端驼峰字段映射为数据库下划线字段 */
  private extraFields(body: any): Record<string, any> {
    const num = (v: any, d: any) => (v == null || v === '' ? d : Number(v));
    const bool = (v: any, d = 0) => (v === undefined ? d : (v ? 1 : 0));
    const str = (v: any) => (v == null ? null : String(v));
    return {
      short_name: str(body?.shortName),
      english_name: str(body?.englishName),
      packing_unit: str(body?.packingUnit),
      stock_manage: bool(body?.stockManage),
      joint_deduct: num(body?.jointDeduct, 0),
      joint_promo_deduct: num(body?.jointPromoDeduct, 0),
      picking_group: str(body?.pickingGroup),
      origin: str(body?.origin),
      grade_flag: bool(body?.gradeFlag),
      front_pricing: bool(body?.frontPricing),
      package_box: bool(body?.packageBox),
      hidden_flag: bool(body?.hiddenFlag),
      bulk_flag: bool(body?.bulkFlag),
      fixed_supplier: bool(body?.fixedSupplier),
      processing_goods: bool(body?.processingGoods),
      min_sale_price: num(body?.minSalePrice, null),
      member_price1: num(body?.memberPrice1, null),
      member_price2: num(body?.memberPrice2, null),
      member_price3: num(body?.memberPrice3, null),
      purchase_tax_rate: num(body?.purchaseTaxRate, 0),
      sales_tax_rate: num(body?.salesTaxRate, 0),
      enable_expiry: bool(body?.enableExpiry),
      expiry_alert_days: num(body?.expiryAlertDays, null),
      daily_delivery: bool(body?.dailyDelivery),
      allow_points: bool(body?.allowPoints, 1),
      points_per_item: num(body?.pointsPerItem, null),
      tax_code: str(body?.taxCode),
      allow_gift: bool(body?.allowGift, 1),
      commission_mode: num(body?.commissionMode, 1),
      allow_manual_discount: bool(body?.allowManualDiscount),
      allow_member_discount: bool(body?.allowMemberDiscount, 1),
      commission_amount: num(body?.commissionAmount, null),
      allow_manual_bargain: bool(body?.allowManualBargain, 1),
      commission_ratio: num(body?.commissionRatio, null),
      allow_return: bool(body?.allowReturn, 1),
      print_label: bool(body?.printLabel),
      allow_sale: bool(body?.allowSale, 1),
      // 允许小数销售：生鲜/称重商品随属性强制放行，标品按勾选、默认只允许整数
      allow_decimal_qty: bool(body?.allowDecimalQty),
      allow_change_price: bool(body?.allowChangePrice, 1),
      ingredients: str(body?.ingredients),
      remark1: str(body?.remark1),
      remark2: str(body?.remark2),
      remark3: str(body?.remark3),
      shelf_life_days: num(body?.shelfLifeDays, null),
      // 兑奖商品（方案 v1.2）：规则 + 加价金额 + 是否留存瓶盖 + 返利供应商 + 说明 + 每日上限
      is_prize: bool(body?.isPrize),
      prize_rule: this.normalizePrizeRule(body?.isPrize ? body?.prizeRule : ''),
      prize_param: num(body?.prizeParam, 0),
      prize_keep_cap: bool(body?.prizeKeepCap),
      prize_supplier_id: Number(body?.prizeSupplierId || 0) || null,
      prize_note: String(body?.prizeNote ?? '').slice(0, 200),
      prize_daily_limit: Math.max(0, Number(body?.prizeDailyLimit || 0) || 0),
      // 商品图片：只在前端明确传了 image 时才写，避免导入等不传图的场景把已有图清空
      ...(body && Object.prototype.hasOwnProperty.call(body, 'image')
        ? { image: body.image ? String(body.image) : null }
        : {}),
    };
  }

  /** 兑奖规则白名单：界面只推三种（免费/加价/固定兑价），halfbuy、add 留作兼容 */
  private normalizePrizeRule(v: any): string {
    const k = String(v ?? '').trim().toLowerCase();
    return ['bogo', 'plusbuy', 'amount', 'halfbuy', 'add'].includes(k) ? k : '';
  }

  /** 商品档案：新增 */
  async createProduct(body: any) {
    const rules = await this.rules.all();
    const priceType = this.normalizePriceType(body?.priceType);
    const isFresh = this.normalizeFresh(priceType, body?.attrFresh);
    const rawBarcode = String(body?.barcode ?? '').trim();
    // 国际条码必填：生鲜自动发 5 位码（商品设置里可关），普通商品随机发一个合法 EAN-13
    let barcode = rawBarcode;
    if (!barcode) {
      const freshAuto = isFresh && (await this.rules.get<boolean>('productFreshBarcodeAuto')) !== false;
      barcode = freshAuto ? await this.nextFreshBarcode() : await this.genRetailBarcode();
    }
    // 商品编码是系统唯一码：留空且开了「编码自动生成」就按建码规则发号
    let sku = String(body?.sku ?? '').trim();
    if (!sku) {
      const cfg = await this.codes.settings();
      if (cfg.product.auto) {
        sku = await this.codes.next('product', {
          categoryId: Number(body?.categoryId || 0),
          supplierId: Number(body?.supplierId || 0),
        });
      }
    }
    // 允许小数销售与商品属性同步：生鲜 / 称重 / 计件强制放行，普通标品按勾选（默认不许小数）
    const autoDecimal = !!(body?.isWeigh || isFresh || Number(priceType) === 2 || Number(priceType) === 3);
    const allowDecimalQty = autoDecimal ? 1 : (body?.allowDecimalQty ? 1 : 0);
    const data = { ...body, sku, priceType, barcode, allowDecimalQty };
    const v = await this.validateForSave(data, rules, 0);
    const status = this.normalizeStatus(data?.status, rules.productDefaultStatus);
    // 建档人写进 created_by：商品档案「维护记录」里的创建人靠它显示，
    // 以前这条一直是 NULL，前端只好写死一个账号名（1.48.0 一起修掉）
    const id = await this.db.insert('product', {
      store_id: currentStoreId(), created_by: currentUser().userId,
      sku: v.sku, name: v.name,
      tags: data?.tags || null,
      mnemonic: data?.mnemonic || null,
      category_id: v.categoryId || null,
      brand_id: v.brandId || null,
      supplier_id: Number(data?.supplierId || 0) || null,
      unit_id: v.unitId || null,
      spec: data?.spec || null,
      barcode: v.barcode || null,
      sale_price: v.salePrice,
      member_price: data?.memberPrice == null ? null : Number(data.memberPrice),
      member_price3: data?.memberPrice3 == null || data?.memberPrice3 === '' ? null : Number(data.memberPrice3),
      cost_price: v.costPrice,
      purchase_factor: data?.purchaseFactor == null ? 1 : Number(data.purchaseFactor),
      delivery_factor: data?.deliveryFactor == null ? 1 : Number(data.deliveryFactor),
      wholesale_factor: data?.wholesaleFactor == null ? 1 : Number(data.wholesaleFactor),
      is_presale: data?.isPresale ? 1 : 0,
      is_weigh: data?.isWeigh ? 1 : 0,
      // 1.46.0：这个商品单独按批管理。全局口径是「移动加权」时才起作用，
      // 全局选了「批次」时全部商品都按批，这个开关只是留痕
      batch_manage: data?.batchManage ? 1 : 0,
      business_type: Number(data?.businessType || 1),
      price_type: priceType,
      display_flag: data?.displayFlag === 0 ? 0 : 1,
      points_flag: data?.pointsFlag === 0 ? 0 : 1,
      attr_fresh: isFresh ? 1 : 0,
      attr_daily: data?.attrDaily ? 1 : 0,
      attr_hot: data?.attrHot ? 1 : 0,
      ...this.extraFields(data),
      // 自定义字段值（客户自己配的字段）：校验必填/类型后存 ext_json，没提交就存 null
      ext_json: await this.custom.extForSave('product', body?.ext),
      status,
    });
    await this.savePackages(id, body?.packages);
    await this.saveBarcodes(id, body?.barcodes);
    // 库存预警阈值（安全库存 / 库存上限）写在库存记录上，跟着商品一起保存
    await this.saveStockLimits(id, body);
    await this.refreshScope(id);
    return { id, barcode: v.barcode || null };
  }

  /**
   * 库存预警阈值的「挑行」子查询（列表用，按商品逐行关联 p.id）。
   * 口径与 stockLimitRow 一致：本店优先；总部（storeId<=0）按
   * 「已有阈值 > 库存量大 > 店号小」挑一条真实门店行，而不是永远给 0。
   * 三项打包成一列「安全库存|上限|门店号|门店名」：标量子查询里带 LIMIT，
   * 拆成三个子查询会让每条商品多扫两遍库存表，打包只扫一次。
   * storeId 是服务端整数（来自 token），直接内联安全，省占位符不打乱参数顺序。
   */
  private stockLimitPackSql(storeId: number) {
    const storeCond = storeId > 0 ? ` AND iv.store_id=${Number(storeId)}` : '';
    return `(SELECT CONCAT_WS('|', COALESCE(iv.safety_stock,0), COALESCE(iv.max_stock,0),
                              COALESCE(iv.store_id,0), COALESCE(st.name,''))
             FROM inventory iv LEFT JOIN store st ON st.id=iv.store_id
             WHERE iv.product_id=p.id${storeCond}
             ORDER BY (COALESCE(iv.safety_stock,0)>0 OR COALESCE(iv.max_stock,0)>0) DESC,
                      ABS(COALESCE(iv.quantity,0)) DESC, iv.store_id, iv.warehouse_id, iv.id
             LIMIT 1)`;
  }

  /**
   * 取一条「库存预警」要读写的库存行（详情页用，单商品一次查询）。
   * storeId>0：只认本店默认仓（该店 id 最小的仓库）那一行，和保存口径一致。
   * storeId<=0（总部/超管跨店视角）：按「已有阈值 > 库存量大 > 店号小」挑一条，
   *   让总部至少能看到并改到门店填的值，而不是永远看到 0 又存不进去。
   */
  private async stockLimitRow(productId: number, storeId: number) {
    const cols = `SELECT iv.id, iv.store_id, iv.warehouse_id,
                         iv.safety_stock, iv.max_stock, st.name store_name
                  FROM inventory iv LEFT JOIN store st ON st.id=iv.store_id`;
    if (storeId > 0) {
      const wh = await this.db.one<any>('SELECT id FROM warehouse WHERE store_id=? ORDER BY id LIMIT 1', [storeId]);
      if (!wh) return null;
      return this.db.one<any>(
        `${cols} WHERE iv.product_id=? AND iv.store_id=? AND iv.warehouse_id=? ORDER BY iv.id LIMIT 1`,
        [productId, storeId, wh.id],
      );
    }
    return this.db.one<any>(
      `${cols} WHERE iv.product_id=?
       ORDER BY (COALESCE(iv.safety_stock,0)>0 OR COALESCE(iv.max_stock,0)>0) DESC,
                ABS(COALESCE(iv.quantity,0)) DESC, iv.store_id, iv.warehouse_id, iv.id
       LIMIT 1`,
      [productId],
    );
  }

  /** 总部保存阈值时落到哪家店：挑上面那条库存行的门店，一条库存都没有就落到第一家门店 */
  private async resolveLimitStore(productId: number) {
    const row = await this.stockLimitRow(productId, 0);
    if (row?.store_id) return Number(row.store_id) || 0;
    const st = await this.db.one<any>('SELECT id FROM store ORDER BY id LIMIT 1');
    return st ? Number(st.id) || 0 : 0;
  }

  /**
   * 商品档案里的「安全库存 / 库存上限」落到库存表。
   * 背景（1.38.6）：超储、断货两张异常报表读的是 inventory.safety_stock / max_stock，
   * 但商品档案一直没有这两个字段的维护入口，全库 32 个品项都是 0，报表永远 0 行。
   *
   * 口径：库存阈值挂在「某个门店默认仓库」（该门店 id 最小的仓库）的那条库存记录上，
   * 与商品档案里看到的库存数一致；门店还没建仓库就直接跳过（不影响建档）。
   * 只有请求体显式带了字段才写，避免导入、其它接口把已有阈值清成 0。
   *
   * 坑（1.38.6 补）：总部/超管登录时 token 里 storeId 是 null → currentStoreId()=0，
   * 按 0 号店写会建出一条谁都不看的孤儿库存行，门店报表照样 0 行。
   * 所以 0 号店要落到「该商品已有阈值的那家店」，没有就落到「该商品有库存的最小店号」，
   * 再没有就落到第一家门店 —— 与 detail() 里回显的排序规则完全一致，看到哪条就写回哪条。
   */
  private async saveStockLimits(productId: number, body: any) {
    if (!body || typeof body !== 'object') return;
    const hasSafe = Object.prototype.hasOwnProperty.call(body, 'safetyStock');
    const hasMax = Object.prototype.hasOwnProperty.call(body, 'maxStock');
    if (!hasSafe && !hasMax) return;
    let storeId = currentStoreId();
    if (!(storeId > 0)) {
      storeId = await this.resolveLimitStore(productId);
      if (!(storeId > 0)) return;   // 一家门店都没建，无处可存
    }
    const wh = await this.db.one<any>('SELECT id FROM warehouse WHERE store_id=? ORDER BY id LIMIT 1', [storeId]);
    if (!wh) return;
    const row = await this.db.one<any>(
      'SELECT id FROM inventory WHERE store_id=? AND warehouse_id=? AND product_id=? ORDER BY id LIMIT 1',
      [storeId, wh.id, productId],
    );
    const patch: any = {};
    // 负数一律按 0 处理：阈值是「预警线」，不是负数概念
    if (hasSafe) patch.safety_stock = Math.max(0, Number(body.safetyStock) || 0);
    if (hasMax) patch.max_stock = Math.max(0, Number(body.maxStock) || 0);
    if (row) {
      await this.db.update('inventory', row.id, patch);
      return;
    }
    // 还没有库存行（新商品没入过库）：先建一条数量为 0 的行，阈值才有地方存；
    // 数量记 0 不影响「负库存/滞销/断货」口径（它们都要求有销量或库存变动）
    await this.db.insert('inventory', {
      store_id: storeId,
      warehouse_id: wh.id,
      product_id: productId,
      quantity: 0,
      locked_quantity: 0,
      available_quantity: 0,
      ...patch,
    });
  }

  /** 商品新增/修改后同步各经营模板的范围（模板表没建或出错，绝不能影响建档） */
  private async refreshScope(productId: number) {    try {
      await this.bizScope.refreshProduct(productId);
    } catch {
      /* 经营范围是附加能力，失败只记不影响主流程 */
    }
  }

  /** 商品档案：修改（传了 packages 就整体覆盖包装） */
  async updateProduct(id: number, body: any) {
    const current = await this.db.one<any>('SELECT id,status,barcode,ext_json FROM product WHERE id=? AND is_deleted=0', [id]);
    if (!current) throw new BizException(Code.PRODUCT_NOT_FOUND, '商品不存在');
    const rules = await this.rules.all();
    const priceType = this.normalizePriceType(body?.priceType);
    const isFresh = this.normalizeFresh(priceType, body?.attrFresh);
    const rawBarcode = String(body?.barcode ?? '').trim();
    // 编辑时表单没带条码：保留商品原来的条码，不要每保存一次就重新发一个号
    let barcode = rawBarcode || String(current.barcode ?? '').trim();
    if (!barcode) {
      const freshAuto = isFresh && (await this.rules.get<boolean>('productFreshBarcodeAuto')) !== false;
      barcode = freshAuto ? await this.nextFreshBarcode() : await this.genRetailBarcode();
    }
    // 允许小数销售与商品属性同步：生鲜 / 称重 / 计件强制放行，普通标品按勾选（默认不许小数）
    const autoDecimal = !!(body?.isWeigh || isFresh || Number(priceType) === 2 || Number(priceType) === 3);
    const allowDecimalQty = autoDecimal ? 1 : (body?.allowDecimalQty ? 1 : 0);
    const data = { ...body, priceType, barcode, allowDecimalQty };
    const v = await this.validateForSave(data, rules, id);
    const status = this.normalizeStatus(data?.status, current.status);
    await this.db.update('product', id, {
      // 最后修改人：维护记录里显示「谁改的」，空值表示老数据没记
      updated_by: currentUser().userId,
      sku: v.sku,
      name: v.name,
      tags: data?.tags || null,
      mnemonic: data?.mnemonic || null,
      category_id: v.categoryId || null,
      brand_id: v.brandId || null,
      supplier_id: Number(data?.supplierId || 0) || null,
      unit_id: v.unitId || null,
      spec: data?.spec || null,
      barcode: v.barcode || null,
      sale_price: v.salePrice,
      member_price: data?.memberPrice == null ? null : Number(data.memberPrice),
      member_price3: data?.memberPrice3 == null || data?.memberPrice3 === '' ? null : Number(data.memberPrice3),
      cost_price: v.costPrice,
      purchase_factor: data?.purchaseFactor == null ? 1 : Number(data.purchaseFactor),
      delivery_factor: data?.deliveryFactor == null ? 1 : Number(data.deliveryFactor),
      wholesale_factor: data?.wholesaleFactor == null ? 1 : Number(data.wholesaleFactor),
      is_presale: data?.isPresale ? 1 : 0,
      is_weigh: data?.isWeigh ? 1 : 0,
      // 1.46.0：编辑时同样保存「按批次管理」开关（前端没提交该字段就沿用库里原值）
      batch_manage: data?.batchManage === undefined ? current.batch_manage : (data.batchManage ? 1 : 0),
      business_type: Number(data?.businessType || 1),
      price_type: priceType,
      display_flag: data?.displayFlag === 0 ? 0 : 1,
      points_flag: data?.pointsFlag === 0 ? 0 : 1,
      attr_fresh: isFresh ? 1 : 0,
      attr_daily: data?.attrDaily ? 1 : 0,
      attr_hot: data?.attrHot ? 1 : 0,
      ...this.extraFields(data),
      // 自定义字段值（客户自己配的字段）：传了 ext 就按定义校验；没传则保留库里原值
      ext_json: await this.custom.extForSave('product', body?.ext, current.ext_json),
      status,
    });
    await this.savePackages(id, body?.packages);
    await this.saveBarcodes(id, body?.barcodes);
    // 库存预警阈值同样跟着编辑保存（没提交这两个字段时不动库里的值）
    await this.saveStockLimits(id, body);
    await this.refreshScope(id);
    return { id, barcode: v.barcode || null };
  }

  /** 商品档案：删除（软删除） */
  async deleteProduct(id: number) {
    const current = await this.db.one<any>('SELECT id, name FROM product WHERE id=? AND is_deleted=0', [id]);
    if (!current) throw new BizException(Code.PRODUCT_NOT_FOUND, '商品不存在');
    // 有过销售 / 采购记录的商品只允许停用，删掉会让历史单据和报表丢商品名
    const sold = await this.db.one<any>('SELECT id FROM sales_order_item WHERE product_id=? LIMIT 1', [id]);
    if (sold) throw new BizException(Code.PARAM_ERROR, '该商品已有销售记录，不能删除，请改为「停用」');
    const bought = await this.db.one<any>('SELECT id FROM purchase_order_item WHERE product_id=? LIMIT 1', [id]);
    if (bought) throw new BizException(Code.PARAM_ERROR, '该商品已有采购记录，不能删除，请改为「停用」');
    const stock = await this.db.one<any>(
      'SELECT id FROM inventory WHERE product_id=? AND quantity<>0 LIMIT 1', [id],
    );
    if (stock) throw new BizException(Code.PARAM_ERROR, '该商品还有库存，不能删除，请先处理库存或改为「停用」');
    await this.db.execute('UPDATE product SET is_deleted=1 WHERE id=?', [id]);
    // 等级只是这个主商品的销售口径，主商品删了等级条码也必须一起失效
    await this.db.execute('DELETE FROM product_grade WHERE product_id=?', [id]);
    // 副条码同理：主商品删了，副条码再扫出来只会是个空商品
    await this.db.execute('DELETE FROM product_barcode WHERE product_id=?', [id]);
    await this.refreshScope(id);
    return { id };
  }

  /**
   * 传秤 / 价签工具取数：生鲜（称重 + 计件）商品全量。
   * 字段用中文 key，桌面工具直接反序列化成 LabelData，不需要再转一道。
   */
  async scaleList() {
    const storeId = currentStoreId();
    const rows = await this.db.query<any[]>(
      `SELECT p.id, p.sku, p.name, p.spec, p.barcode, p.origin, p.sale_price, p.member_price,
              p.is_weigh, p.price_type, p.packing_unit, p.attr_fresh, p.status
         FROM product p
        WHERE p.is_deleted=0 AND p.status IN (1,2,3)
          AND (p.store_id=0 OR p.store_id=?)
          AND (p.is_weigh=1 OR p.price_type IN (2,3) OR p.attr_fresh=1)
        ORDER BY p.id`,
      [storeId],
    );
    const num = (v: any) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    };
    return rows.map((p) => {
      const weigh = Number(p.is_weigh) === 1 || Number(p.price_type) === 3;
      const retail = num(p.sale_price);
      return {
        条码: String(p.barcode || p.sku || ''),
        商品名称: String(p.name || ''),
        货号: String(p.sku || ''),
        规格: String(p.spec || ''),
        单位: weigh ? 'kg' : (Number(p.price_type) === 2 ? '件' : (String(p.packing_unit || '').trim() || '个')),
        产地: String(p.origin || ''),
        零售价: retail.toFixed(2),
        会员价: num(p.member_price).toFixed(2),
        按斤价: (retail / 2).toFixed(2),
        称重: weigh,
      };
    });
  }

  /**
   * 商品下发（Win 端离线缓存）。
   *
   * 口径：**默认下发全部可售商品**（不传 page/size 时保持老客户端拿数组的行为），
   * 传 page/size 时改为分页返回，附带 total/pages/hasMore —— 商品上千条时
   * 一次性拉全量会拖垮触屏机（内存 + 首屏等待），分页由客户端按需翻。
   * 分页大小上限 1000，避免一次拉爆。
   */
  async syncAll(page?: number, size?: number) {
    const storeId = currentStoreId();
    const from = `FROM product p LEFT JOIN inventory i ON i.product_id=p.id AND i.store_id=?
       WHERE p.is_deleted=0 AND p.status IN (1,2,3) AND (p.store_id=? OR p.store_id=0)`;
    const cols = `SELECT p.id,p.sku,p.name,p.spec,p.barcode,p.sale_price,p.member_price,
              p.member_price1,p.member_price2,p.member_price3,p.cost_price,
              -- 商品图片（1.54.8）：Windows 收银台离线缓存也要带图，否则同步完整张商品表 image 都是空的
              IFNULL(p.image,'') image,
              p.is_presale,p.is_weigh,p.allow_decimal_qty,p.status,COALESCE(i.available_quantity,0) stock`;

    const paged = page != null || size != null;
    if (!paged) {
      // 兼容：老客户端不带分页参数，仍按「全量」返回数组
      return this.db.query<any[]>(
        `${cols} ${from} ORDER BY p.id`,
        [storeId, storeId],
      );
    }

    const p = Math.max(1, Number(page) || 1);
    const s = Math.min(1000, Math.max(1, Number(size) || 200));
    const total = Number((await this.db.one<any>(
      `SELECT COUNT(DISTINCT p.id) c ${from}`, [storeId, storeId],
    ))?.c || 0);
    const pages = Math.max(1, Math.ceil(total / s));
    const cur = Math.min(p, pages);
    const list = await this.db.query<any[]>(
      `${cols} ${from} ORDER BY p.id LIMIT ? OFFSET ?`,
      [storeId, storeId, s, (cur - 1) * s],
    );
    return { list, total, page: cur, pageSize: s, pages, hasMore: cur < pages };
  }

  /** 扩展字段 VO 映射：下划线 -> 驼峰 */
  private static readonly EXTRA_VO: Record<string, string> = {
    short_name: 'shortName', english_name: 'englishName', packing_unit: 'packingUnit', stock_manage: 'stockManage',
    joint_deduct: 'jointDeduct', joint_promo_deduct: 'jointPromoDeduct', picking_group: 'pickingGroup',
    origin: 'origin', grade_flag: 'gradeFlag', front_pricing: 'frontPricing', package_box: 'packageBox',
    hidden_flag: 'hiddenFlag', bulk_flag: 'bulkFlag', fixed_supplier: 'fixedSupplier',
    processing_goods: 'processingGoods', min_sale_price: 'minSalePrice', member_price1: 'memberPrice1',
    member_price2: 'memberPrice2', member_price3: 'memberPrice3', purchase_tax_rate: 'purchaseTaxRate', sales_tax_rate: 'salesTaxRate',
    enable_expiry: 'enableExpiry', expiry_alert_days: 'expiryAlertDays', daily_delivery: 'dailyDelivery',
    allow_points: 'allowPoints', points_per_item: 'pointsPerItem', tax_code: 'taxCode',
    allow_gift: 'allowGift', commission_mode: 'commissionMode', allow_manual_discount: 'allowManualDiscount',
    allow_member_discount: 'allowMemberDiscount', commission_amount: 'commissionAmount',
    allow_manual_bargain: 'allowManualBargain', commission_ratio: 'commissionRatio',
    allow_return: 'allowReturn', print_label: 'printLabel', allow_sale: 'allowSale',
    allow_change_price: 'allowChangePrice', ingredients: 'ingredients', remark1: 'remark1',
    remark2: 'remark2', remark3: 'remark3', shelf_life_days: 'shelfLifeDays',
    allow_decimal_qty: 'allowDecimalQty',
    // 兑奖商品（P0）：后台标签页读写 + 收银台下发
    is_prize: 'isPrize', prize_rule: 'prizeRule', prize_param: 'prizeParam',
    prize_keep_cap: 'prizeKeepCap', prize_supplier_id: 'prizeSupplierId',
    prize_note: 'prizeNote', prize_daily_limit: 'prizeDailyLimit',
  };

  private vo(r: any) {
    const hideCost = (currentUser()?.hidePrices || []).includes('cost');
    // 库存预警阈值两种来源都认：列表是打包列 stock_limit_pack（"安全|上限|门店号|门店名"），
    // 详情是 stockLimitRow 直接给的三个字段（detail() 里再覆盖一次所属门店名）
    const pack = String(r.stock_limit_pack ?? '');
    const pk = pack ? pack.split('|') : [];
    const safeStock = pk.length === 4 ? (Number(pk[0]) || 0)
      : (r.safety_stock != null ? Number(r.safety_stock) : undefined);
    const maxStk = pk.length === 4 ? (Number(pk[1]) || 0)
      : (r.max_stock != null ? Number(r.max_stock) : undefined);
    const limStoreName = pk.length === 4 ? (pk[3] || undefined) : (r.stockLimitStoreName ?? undefined);
    const o: any = {
      id: r.id,
      sku: r.sku,
      name: r.name,
      tags: r.tags ?? undefined,
      mnemonic: r.mnemonic ?? undefined,
      spec: r.spec ?? undefined,
      barcode: r.barcode ?? undefined,
      salePrice: r.sale_price,
      costPrice: !hideCost && r.cost_price != null ? Number(r.cost_price) : undefined,
      memberPrice: r.member_price ?? undefined,
      memberPrice1: r.member_price1 ?? undefined,
      memberPrice2: r.member_price2 ?? undefined,
      memberPrice3: r.member_price3 ?? undefined,
      purchaseFactor: r.purchase_factor != null ? Number(r.purchase_factor) : 1,
      deliveryFactor: r.delivery_factor != null ? Number(r.delivery_factor) : 1,
      wholesaleFactor: r.wholesale_factor != null ? Number(r.wholesale_factor) : 1,
      isPresale: r.is_presale,
      isWeigh: r.is_weigh,
      // 1.46.0：按批次管理开关（回显用）
      batchManage: r.batch_manage != null ? Number(r.batch_manage) : 0,
      businessType: r.business_type != null ? Number(r.business_type) : 1,
      priceType: this.normalizePriceType(r.price_type),
      displayFlag: r.display_flag != null ? Number(r.display_flag) : 1,
      pointsFlag: r.points_flag != null ? Number(r.points_flag) : 1,
      attrFresh: r.attr_fresh, attrDaily: r.attr_daily, attrHot: r.attr_hot,
      stock: r.stock != null ? Number(r.stock) : undefined,
      // 1.38.6：库存预警阈值（安全库存 / 库存上限），商品档案「库存预警」回显用
      safetyStock: safeStock,
      maxStock: maxStk,
      // 阈值所属门店名：总部跨店视角下非空，弹窗里告诉用户「改的是哪家店」
      stockLimitStoreName: limStoreName,
      // 各门店库存明细（商品档案列表按门店铺开）；stockTotal 为全公司合计
      stockTotal: r.stock_total != null ? Number(r.stock_total) : undefined,
      stocks: Array.isArray(r.stocks) ? r.stocks : undefined,
      status: r.status != null ? Number(r.status) : undefined,
      // 自定义字段值：解析成对象给前端（表单回显、列表展示都读它）
      ext: this.custom.parse(r.ext_json),
      createdAt: r.created_at,
      // 维护记录：建档人 / 最后修改人 / 最后修改时间（详情 SQL 会 JOIN sys_user 带出姓名）
      createdByName: r.created_by_name ?? null,
      updatedAt: r.updated_at ?? null,
      updatedByName: r.updated_by_name ?? null,
      categoryId: r.category_id != null ? Number(r.category_id) : undefined,
      categoryName: r.category_name ?? undefined,
      categoryCode: r.category_code ?? undefined,
      brandId: r.brand_id != null ? Number(r.brand_id) : undefined,
      brandName: r.brand_name ?? undefined,
      brandCode: r.brand_code ?? undefined,
      supplierId: r.supplier_id != null ? Number(r.supplier_id) : undefined,
      supplierName: r.supplier_name ?? undefined,
      unitId: r.unit_id != null ? Number(r.unit_id) : undefined,
      unitName: r.unit_name ?? undefined,
      // 商品图片：一个商品一张，800×800 方图，路径形如 /uploads/product/xxx.jpg
      image: r.image ?? undefined,
      // 生鲜分级：列表上的「分级」标识用，0 表示没配等级
      gradeCount: r.grade_count != null ? Number(r.grade_count) : 0,
      // 1 = 该门店有一套生效中的门店价（来自调价单），0 = 用商品档案基础价
      storePriceFlag: r.store_price_flag != null ? Number(r.store_price_flag) : 0,
    };
    for (const [col, key] of Object.entries(ProductService.EXTRA_VO)) {
      o[key] = r[col] != null ? r[col] : (typeof r[col] === 'number' ? 0 : null);
    }
    // 布尔类扩展字段转为 0/1 数字，前端按 truthy 处理
    return o;
  }
}
