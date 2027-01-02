/** 当前请求上下文（替代 Java 的 ThreadLocal；Node 单线程 + AsyncLocalStorage 更安全） */
import { AsyncLocalStorage } from 'async_hooks';
import { BizException, Code } from './result';
import { CASHIER_PERM_KEY_SET } from '../modules/system/cashier-perms';

export interface RoleBrief {
  id: number;
  code: string;
  name: string;
  isSuper: boolean;
  maxDiscountRate: number;      // 允许的最低折扣率(%)，0=不限
  maxPriceChangeRate: number;   // 允许的改价幅度(%)，0=不允许
  allowBelowCost: boolean;      // 允许低于成本价销售
}

export interface LoginUser {
  userId: number;
  username: string;
  realName: string;
  storeId: number | null;   // null = 总部用户
  userType: number;         // 1老板 2店员 3管理员
  isHeadquarters: boolean;
  roles: RoleBrief[];
  permCodes: string[];
  isSuper: boolean;
  limits: {
    maxDiscountRate: number;
    maxPriceChangeRate: number;
    allowBelowCost: boolean;
  };
  /** 用户详细信息（2.23）：人员类型、屏蔽价格、数据权限范围与价格控制参数 */
  userCode?: string;
  personTypes?: string[];
  hidePrices?: string[];
  dataScope?: number;
  scopeStoreIds?: number[];
  salesmanScope?: number;
  scopeSalesmanIds?: number[];
  scopeSupplierIds?: number[];
  scopeCategoryIds?: number[];
  purchasePriceUpLimit?: number;
  freshPriceUpLimit?: number;
  wholesalePriceDownLimit?: number;
  /** 收银员权限勾选（2.23b）：null/undefined = 沿用角色权限；数组（可空）= 以勾选为准 */
  cashierPerms?: string[] | null;
}

export const requestContext = new AsyncLocalStorage<{
  user?: LoginUser; storeId?: number; clientId?: string; ip?: string;
  /** 浏览器 User-Agent（登录时用于区分设备） */
  ua?: string;
  /** 后台网页会话号：只有 Web 后台登录的令牌带，收银台令牌没有 */
  sessionId?: string;
}>();

export function currentUser(): LoginUser {
  const user = requestContext.getStore()?.user;
  if (!user) throw new Error('未登录');
  return user;
}

/** 当前操作门店：总部用户可用 X-Store-Id 覆盖；收银员在收银台也可指定收银门店（中间件已校验） */
export function currentStoreId(): number {
  const store = requestContext.getStore();
  if (!store?.user) throw new Error('未登录');
  if (store.storeId != null && Number(store.storeId) > 0) return Number(store.storeId);
  return store.user.isHeadquarters ? 0 : (store.user.storeId ?? 0);
}

/**
 * 由收银端（Windows 收银台 / 安卓收款机）在报文里指定门店时写入上下文。
 * 只对总部账号生效：门店店员的门店恒定为自己那家，不允许被报文改走。
 */
export function setRequestStoreId(id: number) {
  const store = requestContext.getStore();
  if (!store?.user?.isHeadquarters) return;
  const n = Number(id) || 0;
  if (n > 0) store.storeId = n;
}

/**
 * 数据范围门店：总部未切店时返回 null（= 看全部门店），切了店就是那家；
 * 非总部恒为本店。用于「跨店查询 + 指定归属门店」这类按门店区分的单据。
 */
export function scopeStoreId(): number | null {
  const store = requestContext.getStore();
  if (!store?.user) throw new Error('未登录');
  const scoped = store.user.isHeadquarters ? store.storeId : store.user.storeId;
  return scoped != null && Number(scoped) > 0 ? Number(scoped) : null;
}

/**
 * 是否拥有某个权限（超级管理员恒为 true）。
 * 收银端权限再看用户级「收银员权限」勾选：只要后台单独配过（cashierPerms 是数组，含空数组），
 * 清单内的 pos:* 项一律以勾选为准；清单外的基础能力（如会员识别、券核销）仍按角色权限走。
 */
export function hasPerm(code: string): boolean {
  const user = requestContext.getStore()?.user;
  if (!user) return false;
  if (user.isSuper) return true;
  if (Array.isArray(user.cashierPerms) && CASHIER_PERM_KEY_SET.has(code)) {
    return user.cashierPerms.includes(code);
  }
  return (user.permCodes || []).includes(code);
}

/** 权限断言：不满足直接抛 2002，由全局异常过滤器转成统一响应 */
export function requirePerm(code: string, label?: string): void {
  if (!hasPerm(code)) {
    throw new BizException(Code.FORBIDDEN, `无操作权限：${label || code}，请联系店长授权`);
  }
}

/**
 * 机构数据权限：返回当前账号允许查看的门店 ID 清单；null = 不限制（全部机构 / 超管）。
 * dataScope：1=全部机构 2=本机构及下级（登录时已解析成清单） 3=指定机构。
 */
export function storeScopeIds(): number[] | null {
  const user = requestContext.getStore()?.user;
  if (!user) return null;
  if (user.isSuper) return null;
  const scope = Number(user.dataScope ?? 1);
  if (scope === 1) return null;
  // 「本机构及下级」但账号没绑机构（总部账号）时无法界定下级，按不限制处理
  if (scope === 2 && !user.storeId) return null;
  const ids = (user.scopeStoreIds ?? []).filter((n) => Number(n) > 0);
  if (ids.length) return ids;
  // 配了限制却一个机构都没有：宁可视作无权限，也不能退化成「全部」
  return [-1];
}

/**
 * 门店数据归属校验：普通账号只能操作本门店的数据；
 * 总部账号可用 X-Store-Id 切店（切了店就只认那家），未切店时按机构数据权限校验。
 */
export function assertStoreAccess(storeId: number | null | undefined): void {
  const store = requestContext.getStore();
  const user = store?.user;
  if (!user) throw new BizException(Code.UNAUTHORIZED, '未登录或令牌已过期');
  const scope = storeScopeIds();
  if (scope && Number(storeId ?? 0) > 0 && !scope.includes(Number(storeId))) {
    throw new BizException(Code.FORBIDDEN, '该数据不在你的机构数据权限范围内');
  }
  if (user.isHeadquarters) {
    const scoped = store?.storeId;
    if (scoped != null && Number(scoped) > 0 && Number(storeId ?? 0) !== Number(scoped)) {
      throw new BizException(Code.FORBIDDEN, '该数据不属于当前所选门店');
    }
    return;
  }
  // 门店账号只认个人档案里的所属机构
  if (Number(storeId ?? 0) !== Number(store?.storeId ?? user.storeId ?? 0)) {
    throw new BizException(Code.FORBIDDEN, '该数据不属于本门店，拒绝访问');
  }
}

/**
 * 多门店单据（调价单这类「一张单生效到多家门店」）的归属校验。
 *
 * 与 assertStoreAccess 的区别：那张单涉及的是**一组**门店，判口径是
 *   - 机构数据权限（dataScope）里有一家不合法就拒绝；
 *   - 总部账号切了店（X-Store-Id），单据必须包含所选门店，否则等于在 A 店的界面里改 B 店的单；
 *   - 门店账号要求整组都属于本店——多店单只可能是总部开的，门店不该能改动它。
 * store_id=0 表示全连锁共享（如批发客户 0 号），一律放行。
 */
export function assertStoresAccess(storeIds: Array<number | null | undefined>): void {
  const list = (storeIds || []).map((n) => Number(n ?? 0)).filter((n) => n > 0);
  if (!list.length) return;
  const store = requestContext.getStore();
  const user = store?.user;
  if (!user) throw new BizException(Code.UNAUTHORIZED, '未登录或令牌已过期');
  const scope = storeScopeIds();
  if (scope) {
    const bad = list.find((id) => !scope.includes(id));
    if (bad != null) throw new BizException(Code.FORBIDDEN, '该数据不在你的机构数据权限范围内');
  }
  if (user.isHeadquarters) {
    const scoped = store?.storeId;
    if (scoped != null && Number(scoped) > 0 && !list.includes(Number(scoped))) {
      throw new BizException(Code.FORBIDDEN, '该数据不属于当前所选门店');
    }
    return;
  }
  const own = Number(store?.storeId ?? user.storeId ?? 0);
  const foreign = list.find((id) => id !== own);
  if (foreign != null) throw new BizException(Code.FORBIDDEN, '该单据涉及其他门店，门店账号不能改动');
}
