import Decimal from 'decimal.js';

/**
 * 库存成本口径（收银台看到的成本 / 毛利 / 「低于成本价」拦截统一取数）
 *
 * 管什么：
 *   - 设置中心「档案设置 → 基础设置 → 库存规则 → 库存成本口径」：
 *       follow 跟随（默认）：跟随后台既有参数 sys_config.cost_method，批次核算 → 批次成本，否则加权平均；
 *       avg   加权平均：本店各仓仍有结余的数量按成本加权，跨仓一起算；
 *       batch 批次成本：取本店该商品仍有结余、最早入库那一批的成本（先入先出）。
 *   - 「跟随后台成本核算口径」是默认值的原因：成本核算本来就有开关（初始化设置 cost_method，
 *     收货物料按批落、出库按批 FIFO 扣）。再让收银台另选一套，会出现
 *     「后台按批核算、收银台按加权显示」，或者在没开批次管理的站选了批次却没批次数据（静默失效）。
 *   - 三处必须同源，否则收银员在商品区、扫码、后台拦截会看到三个不同的成本：
 *       pos-compat 商品下发、pos-compat 扫码取单品、order.service「低于成本价」拦截。
 *   - 批次成本按「主仓」取：后端出库是「可用量最多的仓优先、跨仓继续扣」，第一件一般从主仓出，
 *     所以取主仓里最早那一批的进价；主仓没有批次行时回落全店最早批，再有没批次才回落档案成本。
 *     多件跨仓时真实成本会摊到主仓之外的批次，这里的数字只是「第一件那批」的参考值。
 *   - 后台报表毛利不按这里算：报表读销售行上的成本快照（sales_order_item.cost_price），
 *     单据生成后改口径、改成本都不动历史。这个快照下单时先按本口径落一份，收款成功那一刻
 *     会被「真实出库成本」覆盖（payment.confirmPay 按实际扣到的批次/仓库成本回写），
 *     所以已付款单的毛利以实际出库为准；只有未付款单、或按批商品批次不够走仓库成本兜底时
 *     才跟本口径完全一致。
 *
 * 关键表：sys_config（参数，store_id=0 为全局）、inventory（店/仓结余与成本）、
 *         inventory_batch（入库批次，一行一批）。
 *
 * 兜底：本店没有任何结余（或成本全为 0）时返回 null，调用方回落到商品档案成本；
 *      选批次成本但该商品没有批次结存（没开批次管理）时同样回落档案成本，不报错、不拦单。
 */

export type StockCostMode = 'avg' | 'batch';

/** 参数原始取值：多一个 follow（跟随后台成本核算口径），只用于读参数，算法里只有 avg / batch */
export type StockCostModeRaw = StockCostMode | 'follow';

/** 设置中心下拉选项（config-center 用同一份文案，避免两处说法不一致） */
export const STOCK_COST_MODE_OPTIONS = [
  { label: '跟随后台成本核算口径（默认）', value: 'follow' },
  { label: '加权平均成本', value: 'avg' },
  { label: '批次成本（先入先出）', value: 'batch' },
];

export const DEFAULT_STOCK_COST_MODE: StockCostModeRaw = 'follow';

const normRaw = (raw: any): StockCostModeRaw => {
  const s = String(raw ?? '').trim().toLowerCase();
  return s === 'avg' || s === 'batch' ? s : DEFAULT_STOCK_COST_MODE;
};

/**
 * 读库存成本口径（门店覆盖总店，与抹零规则的读法一致）。
 * follow（默认）/ 没配过：跟随后台 cost_method —— 批次核算按 batch，移动加权按 avg。
 */
export async function readStockCostMode(
  db: { query: <T = any>(sql: string, params?: any[]) => Promise<T> },
  storeId?: number,
): Promise<StockCostMode> {
  const sid = Number(storeId) || 0;
  try {
    const rows = await db.query<any[]>(
      `SELECT store_id, config_key, config_value FROM sys_config
        WHERE store_id IN (0${sid ? ',?' : ''})
          AND config_key IN ('productStockCostMode','cost_method')
        ORDER BY config_key ASC, store_id ASC`,
      sid ? [sid] : [],
    );
    // 两个参数一起取回来：省一次查询，也避免两次读之间被别人改掉
    const byStore = new Map<number, string>();
    let costMethod = '';
    for (const r of rows || []) {
      const key = String(r.config_key);
      const s = Number(r.store_id);
      if (key === 'cost_method') {
        if (s === 0) costMethod = String(r.config_value ?? '');
      } else {
        byStore.set(s, String(r.config_value ?? ''));
      }
    }
    const raw = normRaw(byStore.get(sid) ?? byStore.get(0));
    if (raw !== 'follow') return raw;
    return costMethod.trim().toLowerCase() === 'batch' ? 'batch' : 'avg';
  } catch {
    // 老库还没建 sys_config 或参数缺失时别让开单跟着挂，按默认口径
    return 'avg';
  }
}

/** 加权平均：只算有结余（quantity>0）的仓，负库存仓不能把加权成本拉低 */
export function avgCostFrom(rows: any[]): Decimal | null {
  let qty = new Decimal(0);
  let amount = new Decimal(0);
  for (const r of rows || []) {
    const q = new Decimal(r?.quantity ?? 0);
    if (!q.isFinite() || q.lte(0)) continue;
    const c = new Decimal(r?.cost_price ?? 0);
    if (!c.isFinite() || c.lt(0)) continue;
    qty = qty.add(q);
    amount = amount.add(q.mul(c));
  }
  if (qty.lte(0)) return null;
  const avg = amount.div(qty).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
  return avg.gt(0) ? avg : null;
}

/**
 * 批次成本：入参按 in_date、id 升序排好，取第一条仍有结余且成本 > 0 的批次。
 * 为什么不用「成本最高的批次」或「平均」：收银员按这批货的真实进价卖，
 * 亏没亏一眼就能看出来；平均成本会把这个判断糊掉。
 */
export function fifoBatchCostFrom(rows: any[]): Decimal | null {
  for (const r of rows || []) {
    const c = new Decimal(r?.cost_price ?? 0);
    if (!c.isFinite() || c.lte(0)) continue;
    return c.toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
  }
  return null;
}

const idsOf = (productIds: number[]): number[] =>
  [...new Set((productIds || []).map((n) => Number(n)).filter((n) => n > 0))];

/**
 * 批量取成本：商品下发一次几百个商品，必须一条 SQL 拿全，不能按商品循环查。
 * 返回 Map<商品id, 成本>，取不到的商品不在 Map 里（调用方回落档案成本）。
 */
export async function stockCostMap(
  db: { query: <T = any>(sql: string, params?: any[]) => Promise<T> },
  storeId: number,
  productIds: number[],
  mode?: StockCostMode,
): Promise<Map<number, Decimal>> {
  const out = new Map<number, Decimal>();
  const sid = Number(storeId) || 0;
  const ids = idsOf(productIds);
  if (!sid || !ids.length) return out;
  const useMode = mode ?? (await readStockCostMode(db, sid));
  const marks = ids.map(() => '?').join(',');
  if (useMode === 'batch') {
    // 先定「主仓」：后端出库（inventory-core.deduct）是「可用量最多的仓优先、跨仓继续扣」，
    // 所以第一件几乎总从这个仓出，收银台要显示的就是这个仓最早那一批的进价。
    // 以前按「全店最早入库的那一批」取，同商品两仓进价不同时显示的是另一仓的价，
    // 跟真实出库成本对不上（1.54.6 改成主仓口径）。
    const inv = await db.query<any[]>(
      `SELECT product_id, warehouse_id, available_quantity FROM inventory
        WHERE store_id=? AND product_id IN (${marks})
        ORDER BY product_id ASC, available_quantity DESC, id ASC`,
      [sid, ...ids],
    );
    // 每个商品排第一行的仓就是主仓；跨仓结余变了主仓会跟着变，与 deduct 的顺序一致
    const mainWh = new Map<number, number>();
    for (const r of inv || []) {
      const pid = Number(r.product_id);
      if (!mainWh.has(pid)) mainWh.set(pid, Number(r.warehouse_id));
    }
    // 批次表按「商品 → 入库时间 → id」排好，JS 里每个商品挑第一条（MySQL 5.7 没有窗口函数）
    const rows = await db.query<any[]>(
      `SELECT product_id, warehouse_id, cost_price FROM inventory_batch
        WHERE store_id=? AND quantity>0 AND product_id IN (${marks})
        ORDER BY product_id ASC, in_date ASC, id ASC`,
      [sid, ...ids],
    );
    const grouped = new Map<number, any[]>();
    for (const r of rows || []) {
      const pid = Number(r.product_id);
      if (!grouped.has(pid)) grouped.set(pid, []);
      grouped.get(pid)!.push(r);
    }
    for (const [pid, list] of grouped) {
      const wh = mainWh.get(pid);
      // 主仓有批次就按主仓取；主仓没有批次行（批次落在别的仓、或负库存兜底）时回落全店最早批
      const inMain = wh ? list.filter((x) => Number(x.warehouse_id) === wh) : [];
      const c = fifoBatchCostFrom(inMain.length ? inMain : list);
      if (c) out.set(pid, c);
    }
    return out;
  }
  const rows = await db.query<any[]>(
    `SELECT product_id,
            ROUND(SUM(CASE WHEN quantity>0 THEN quantity*cost_price ELSE 0 END)
                  / NULLIF(SUM(CASE WHEN quantity>0 THEN quantity ELSE 0 END),0), 4) AS avg_cost
       FROM inventory WHERE store_id=? AND product_id IN (${marks})
      GROUP BY product_id`,
    [sid, ...ids],
  );
  for (const r of rows || []) {
    const c = new Decimal(r.avg_cost ?? 0);
    if (c.isFinite() && c.gt(0)) out.set(Number(r.product_id), c.toDecimalPlaces(4, Decimal.ROUND_HALF_UP));
  }
  return out;
}

/** 单个商品取成本（扫码、开单拦截这类一次一行的场景） */
export async function stockCostOf(
  db: { query: <T = any>(sql: string, params?: any[]) => Promise<T> },
  storeId: number,
  productId: number,
  mode?: StockCostMode,
): Promise<Decimal | null> {
  const m = await stockCostMap(db, storeId, [productId], mode);
  return m.get(Number(productId)) ?? null;
}
