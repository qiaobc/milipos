import { DbLike } from '../infra/db';
import { BizException, Code } from './result';

/**
 * 门店策略（门店档案里的「业务开关」）。
 *
 * 这些字段以前只在门店档案里存着、没有任何地方读，属于填了也没用。
 * 现在统一从这里取，落到真实业务动作上：
 *  - allowRetail   允许零售 → 收银台开单
 *  - allowInout    允许出入库 → 采购入库 / 其他出入库 / 库存盘点
 *  - allowDelivery 允许配送 → 该机构能不能「给别人配货」（总部/配送中心的属性，
 *                   门店不勾也勾不上；关掉后不能对其他门店发配送/调拨单）
 *  - negativeStockMode 负库存出库（同系统设置 / 允许 / 不允许）→ 销售扣库存
 *  - requestTimeStart/End 要货时段 → 门店发起要货时的时间校验
 *  - documentPrefix 单据标识 → 后台单据号前缀
 *  - roundingMode 零头处理方式 → 收银抹零（auth/rounding 已接）
 */
export interface StorePolicy {
  id: number;
  name: string;
  type: number;
  status: number;
  allowRetail: boolean;
  allowInout: boolean;
  allowDelivery: boolean;
  negativeStockMode: string;
  documentPrefix: string;
  requestTimeStart: string;
  requestTimeEnd: string;
}

/** 只有总部(1)和配送中心(4)能对外配送；直营店(2)/加盟店(3)只能被配送 */
export function storeTypeCanDeliver(type: number): boolean {
  return Number(type) === 1 || Number(type) === 4;
}

/** 读门店策略；门店不存在返回 null */
export async function loadStorePolicy(db: DbLike, storeId: number): Promise<StorePolicy | null> {
  const id = Number(storeId) || 0;
  if (!id) return null;
  const r = await db.one<any>(
    `SELECT id, name, type, status, allow_retail, allow_inout, allow_delivery, negative_stock_mode,
            document_prefix, request_time_start, request_time_end
       FROM store WHERE id=? AND is_deleted=0 LIMIT 1`,
    [id],
  );
  if (!r) return null;
  return {
    id: Number(r.id),
    name: String(r.name ?? ''),
    type: Number(r.type ?? 2),
    status: Number(r.status ?? 1),
    allowRetail: Number(r.allow_retail) === 1,
    allowInout: Number(r.allow_inout) === 1,
    allowDelivery: Number(r.allow_delivery) === 1,
    negativeStockMode: String(r.negative_stock_mode ?? '同系统设置').trim() || '同系统设置',
    documentPrefix: String(r.document_prefix ?? '').trim(),
    requestTimeStart: String(r.request_time_start ?? '').trim(),
    requestTimeEnd: String(r.request_time_end ?? '').trim(),
  };
}

/** 门店展示名：名称为空时用「未命名门店+编码」兜底，不写回库 */
function storeLabel(p: StorePolicy) {
  return p.name || `门店#${p.id}`;
}

/**
 * 负库存是否放行：门店档案里选了「允许 / 不允许」就以门店为准，
 * 选「同系统设置」才回落到系统设置项 productAllowNegativeStock。
 */
export async function allowNegativeForStore(
  db: DbLike, storeId: number, rules: { get<T = any>(key: string): Promise<T> },
): Promise<boolean> {
  const p = await loadStorePolicy(db, storeId);
  if (p) {
    const mode = p.negativeStockMode;
    if (mode.includes('不允许') || mode.includes('禁止') || mode.includes('拦截')) return false;
    if (mode.includes('允许')) return true;
  }
  return !!(await rules.get<boolean>('productAllowNegativeStock'));
}

/** 出入库单据（采购入库 / 其他出入库 / 盘点）：门店必须允许出入库 */
export async function assertStoreInout(db: DbLike, storeId: number) {
  const p = await loadStorePolicy(db, storeId);
  if (!p) throw new BizException(Code.PARAM_ERROR, '门店不存在');
  if (!p.allowInout) {
    throw new BizException(Code.PARAM_ERROR, `门店「${storeLabel(p)}」未开启「允许出入库」，不能做入库/出库/盘点`);
  }
}

/**
 * 要货申请：只校验门店配置的「要货时段」（别名允许配送是配货方属性，和要货无关）。
 * 时段留空表示不限；起止都填时按 HH:mm 比较，跨零点（如 22:00~06:00）也能正确判断。
 */
export async function assertStoreRequest(db: DbLike, storeId: number, now = new Date()) {
  const p = await loadStorePolicy(db, storeId);
  if (!p) throw new BizException(Code.PARAM_ERROR, '要货门店不存在');
  const { requestTimeStart: s, requestTimeEnd: e } = p;
  if (!s || !e) return;
  const toMin = (t: string) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(t);
    if (!m) return null;
    const h = Number(m[1]);
    const mi = Number(m[2]);
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  };
  const a = toMin(s);
  const b = toMin(e);
  if (a === null || b === null) return;
  const cur = now.getHours() * 60 + now.getMinutes();
  const inWindow = a <= b ? cur >= a && cur <= b : cur >= a || cur <= b;
  if (!inWindow) {
    throw new BizException(
      Code.PARAM_ERROR,
      `门店「${storeLabel(p)}」要货时段为 ${s}~${e}，当前不在时段内`,
    );
  }
}

/**
 * 对外配送：只有总部 / 配送中心能给别人配货。
 * 门店档案里的「允许配送」勾的就是这件事，关掉后不能对其他门店发配送单/调拨单。
 */
export async function assertStoreCanDeliver(db: DbLike, storeId: number) {
  const p = await loadStorePolicy(db, storeId);
  if (!p) throw new BizException(Code.PARAM_ERROR, '配出机构不存在');
  if (!storeTypeCanDeliver(p.type)) {
    throw new BizException(Code.PARAM_ERROR, `「${storeLabel(p)}」不是总部/配送中心，不能对其他门店配货`);
  }
  if (!p.allowDelivery) {
    throw new BizException(Code.PARAM_ERROR, `「${storeLabel(p)}」未开启「允许配送」，不能对其他门店配货`);
  }
}
