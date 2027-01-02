import { Injectable } from '@nestjs/common';
import { DbService } from './db';
import { CacheService } from './cache';

/** 逗号串 → 数组（空值返回空数组） */
function splitCsv(v: any): string[] {
  return String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
}

export interface UserAuth {
  userId: number;
  username: string;
  realName: string;
  storeId: number | null;
  userType: number;
  status: number;
  tokenVersion: number;
  roles: Array<{
    id: number; code: string; name: string; isSuper: boolean;
    maxDiscountRate: number; maxPriceChangeRate: number; allowBelowCost: boolean;
  }>;
  permCodes: string[];
  isSuper: boolean;
  limits: { maxDiscountRate: number; maxPriceChangeRate: number; allowBelowCost: boolean };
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
  /** 收银员权限勾选（2.23b）：undefined/null = 沿用角色权限 */
  cashierPerms?: string[] | null;
}

/**
 * 登录态加载：每次请求从库里取用户 + 角色 + 权限（60 秒缓存）。
 * 这样禁用账号、改密码、调角色都能在 1 分钟内生效，而不是等 JWT 自然过期。
 */
@Injectable()
export class AuthContextService {
  constructor(private db: DbService, private cache: CacheService) {}

  private key(uid: number) { return `auth:ctx:${uid}`; }

  async load(uid: number, useCache = true): Promise<UserAuth | null> {
    if (!uid) return null;
    if (useCache) {
      const hit = this.cache.get<UserAuth>(this.key(uid));
      if (hit) return hit;
    }
    const user = await this.db.one<any>(
      `SELECT id, username, real_name, store_id, user_type, status, is_deleted, token_version,
              user_code, person_types, hide_prices, data_scope, scope_store_ids, salesman_scope,
              scope_salesman_ids, scope_supplier_ids, scope_category_ids, cashier_perms,
              purchase_price_up_limit, fresh_price_up_limit, wholesale_price_down_limit
       FROM sys_user WHERE id=? LIMIT 1`, [uid],
    );
    if (!user || user.is_deleted === 1) return null;

    const roles = await this.db.query<any[]>(
      `SELECT r.id, r.code, r.name, r.is_super, r.max_discount_rate, r.max_price_change_rate, r.allow_below_cost
       FROM sys_role r
       JOIN sys_user_role ur ON ur.role_id = r.id
       WHERE ur.user_id=? AND r.status=1 AND r.is_deleted=0
       ORDER BY r.id`, [uid],
    );
    const permRows = await this.db.query<any[]>(
      `SELECT DISTINCT p.code
       FROM sys_permission p
       JOIN sys_role_permission rp ON rp.permission_id = p.id
       JOIN sys_user_role ur ON ur.role_id = rp.role_id
       JOIN sys_role r ON r.id = ur.role_id
       WHERE ur.user_id=? AND r.status=1 AND r.is_deleted=0 AND p.code IS NOT NULL AND p.status=1`,
      [uid],
    );

    const roleList = roles.map((r) => ({
      id: Number(r.id), code: r.code, name: r.name, isSuper: Number(r.is_super) === 1,
      maxDiscountRate: Number(r.max_discount_rate), maxPriceChangeRate: Number(r.max_price_change_rate),
      allowBelowCost: Number(r.allow_below_cost) === 1,
    }));
    const isSuper = roleList.some((r) => r.isSuper);
    // 机构数据范围（用户详细信息）：1=全部机构 2=本机构及下级 3=指定机构。
    // 这里一次性解析成明确的机构 ID 清单，业务侧统一用 storeScopeIds() 过滤，避免每个页面各自解释。
    const dataScope = Number(user.data_scope ?? 2);
    const storeId = user.store_id == null ? null : Number(user.store_id);
    let scopeStoreIds = splitCsv(user.scope_store_ids).map(Number).filter((n) => n > 0);
    if (!isSuper && dataScope === 2 && storeId) {
      const allStores = await this.db.query<any[]>(
        'SELECT id, parent_id FROM store WHERE is_deleted=0', [],
      ).catch(() => [] as any[]);
      const childrenOf = new Map<number, number[]>();
      for (const s of allStores) {
        const pid = Number(s.parent_id ?? 0);
        if (!childrenOf.has(pid)) childrenOf.set(pid, []);
        childrenOf.get(pid)!.push(Number(s.id));
      }
      const picked: number[] = [];
      const walk = (id: number) => {
        if (picked.includes(id)) return;
        picked.push(id);
        (childrenOf.get(id) ?? []).forEach(walk);
      };
      walk(storeId);
      scopeStoreIds = picked;
    }
    // 多角色按「最宽松」合并：折扣率取最小非零值（0=不限），改价幅度取最大，低于成本价任一允许即可
    const discountRates = roleList.map((r) => r.maxDiscountRate);
    const maxDiscountRate = isSuper || !roleList.length ? 0
      : (discountRates.some((v) => v === 0) ? 0 : Math.min(...discountRates));

    const auth: UserAuth = {
      userId: Number(user.id),
      username: user.username,
      realName: user.real_name,
      storeId: user.store_id == null ? null : Number(user.store_id),
      userType: Number(user.user_type),
      status: Number(user.status),
      tokenVersion: Number(user.token_version || 0),
      roles: roleList,
      permCodes: isSuper ? [] : permRows.map((p) => p.code),
      isSuper,
      limits: {
        maxDiscountRate,
        maxPriceChangeRate: isSuper ? 100 : Math.max(0, ...roleList.map((r) => r.maxPriceChangeRate)),
        allowBelowCost: isSuper || roleList.some((r) => r.allowBelowCost),
      },
      userCode: user.user_code ?? '',
      personTypes: splitCsv(user.person_types),
      hidePrices: splitCsv(user.hide_prices),
      dataScope,
      scopeStoreIds,
      salesmanScope: Number(user.salesman_scope ?? 1),
      scopeSalesmanIds: splitCsv(user.scope_salesman_ids).map(Number).filter((n) => n > 0),
      scopeSupplierIds: splitCsv(user.scope_supplier_ids).map(Number).filter((n) => n > 0),
      scopeCategoryIds: splitCsv(user.scope_category_ids).map(Number).filter((n) => n > 0),
      purchasePriceUpLimit: Number(user.purchase_price_up_limit ?? 0),
      freshPriceUpLimit: Number(user.fresh_price_up_limit ?? 0),
      wholesalePriceDownLimit: Number(user.wholesale_price_down_limit ?? 0),
      cashierPerms: user.cashier_perms == null ? null : splitCsv(user.cashier_perms),
    };
    this.cache.set(this.key(uid), auth, 60 * 1000);
    return auth;
  }

  invalidate(uid: number) { this.cache.delete(this.key(uid)); }

  async invalidateRoleUsers(roleId: number) {
    const rows = await this.db.query<any[]>('SELECT user_id FROM sys_user_role WHERE role_id=?', [roleId]);
    rows.forEach((r) => this.invalidate(Number(r.user_id)));
  }
}
