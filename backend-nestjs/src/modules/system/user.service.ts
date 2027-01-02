import { Injectable } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { DbService } from '../../infra/db';
import { AuthContextService } from '../../infra/auth-context.service';
import { BizException, Code } from '../../common/result';
import { currentUser } from '../../common/context';
import { OperationLogService } from './operation-log.service';
import { CASHIER_PERM_KEYS } from './cashier-perms';

/** 系统管理 → 用户管理：账号维护 + 多角色绑定（一个用户可同时是店长和收银员） */
const PERSON_TYPES = ['operator', 'salesman', 'cashier', 'supervisor', 'picker', 'delivery', 'buyer'];
const HIDE_PRICES = ['cost', 'wholesale', 'delivery'];

@Injectable()
export class UserService {
  constructor(private db: DbService, private authCtx: AuthContextService, private logs: OperationLogService) {}

  async list(keyword?: string, page = 1, size = 20) {
    const where = ['u.is_deleted=0'];
    const params: any[] = [];
    if (keyword) {
      where.push('(u.username LIKE ? OR u.real_name LIKE ? OR u.phone LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
    }
    const w = where.join(' AND ');
    const total = (await this.db.one<any>(`SELECT COUNT(*) c FROM sys_user u WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT u.id, u.username, u.user_code, u.real_name, u.phone, u.contact_phone, u.department,
              u.duty, u.address, u.person_types, u.hide_prices, u.col_public,
              u.data_scope, u.scope_store_ids, u.salesman_scope, u.scope_salesman_ids,
              u.scope_supplier_ids, u.scope_category_ids, u.cashier_perms, u.delivery_store_ids,
              u.purchase_price_up_limit, u.fresh_price_up_limit, u.wholesale_price_down_limit,
              u.store_id, u.user_type, u.status,
              u.last_login_at, u.created_at, s.name AS store_name
       FROM sys_user u LEFT JOIN store s ON s.id = u.store_id
       WHERE ${w} ORDER BY u.id LIMIT ? OFFSET ?`,
      [...params, Number(size), (Number(page) - 1) * Number(size)],
    );
    const uidList = rows.map((r) => Number(r.id));
    let roleRows: any[] = [];
    if (uidList.length) {
      roleRows = await this.db.query<any[]>(
        `SELECT ur.user_id, r.id, r.code, r.name
         FROM sys_user_role ur JOIN sys_role r ON r.id = ur.role_id
         WHERE ur.user_id IN (${uidList.map(() => '?').join(',')})
         ORDER BY r.id`, uidList,
      );
    }
    const roleMap = new Map<number, any[]>();
    roleRows.forEach((r) => {
      const k = Number(r.user_id);
      if (!roleMap.has(k)) roleMap.set(k, []);
      roleMap.get(k)!.push({ id: Number(r.id), code: r.code, name: r.name });
    });
    return {
      records: rows.map((r) => ({
        id: Number(r.id),
        username: r.username,
        userCode: r.user_code ?? '',
        realName: r.real_name,
        phone: r.phone ?? '',
        contactPhone: r.contact_phone ?? '',
        department: r.department ?? '',
        duty: r.duty ?? '',
        address: r.address ?? '',
        personTypes: this.splitCodes(r.person_types),
        hidePrices: this.splitCodes(r.hide_prices),
        colPublic: Number(r.col_public) === 1,
        dataScope: Number(r.data_scope ?? 2),
        scopeStoreIds: this.splitIds(r.scope_store_ids),
        salesmanScope: Number(r.salesman_scope ?? 1),
        scopeSalesmanIds: this.splitIds(r.scope_salesman_ids),
        scopeSupplierIds: this.splitIds(r.scope_supplier_ids),
        scopeCategoryIds: this.splitIds(r.scope_category_ids),
        purchasePriceUpLimit: Number(r.purchase_price_up_limit ?? 0),
        freshPriceUpLimit: Number(r.fresh_price_up_limit ?? 0),
        wholesalePriceDownLimit: Number(r.wholesale_price_down_limit ?? 0),
        cashierPerms: r.cashier_perms == null ? null : this.splitCodes(r.cashier_perms),
        deliveryStoreIds: r.delivery_store_ids == null ? null : this.splitIds(r.delivery_store_ids),
        storeId: r.store_id == null ? null : Number(r.store_id),
        storeName: r.store_name ?? (r.store_id == null ? '总部' : `门店${r.store_id}`),
        userType: Number(r.user_type),
        status: Number(r.status),
        lastLoginAt: r.last_login_at,
        createdAt: r.created_at,
        roles: roleMap.get(Number(r.id)) || [],
      })),
      total, page, size,
    };
  }

  async create(body: any) {
    const username = String(body.username || '').trim();
    const password = String(body.password || '').trim();
    const realName = String(body.realName || '').trim();
    if (!/^[a-zA-Z0-9_]{3,30}$/.test(username)) throw new BizException(Code.PARAM_ERROR, '账号需为 3~30 位字母、数字或下划线');
    if (password.length < 6) throw new BizException(Code.PARAM_ERROR, '密码至少 6 位');
    if (!realName) throw new BizException(Code.PARAM_ERROR, '请填写姓名');

    const dup = await this.db.one<any>('SELECT id FROM sys_user WHERE username=? LIMIT 1', [username]);
    if (dup) throw new BizException(Code.PARAM_ERROR, '账号已存在');

    const roleInput = await this.readRoleInput(body);
    const { ids: roleIds, codes } = roleInput || (await this.normalizeRoleIds([]));
    // P0：非超管不得创建超级管理员账号（否则店长给自己开个超管号即完成越权）
    this.assertCanGrantRoles(codes, '创建超级管理员');
    const me = currentUser();
    // 非总部账号只能在自建门店下开号，不能把账号塞到别的门店
    let storeId = body.storeId ? Number(body.storeId) : null;
    if (!me.isHeadquarters) storeId = me.storeId ?? null;
    const userType = this.deriveUserType(codes);
    const profile = this.buildProfilePatch(body, true);
    // 没勾人员类型时按角色兜底：管理岗 → 操作员，其余 → 收银员
    if (!profile.person_types) profile.person_types = userType === 2 ? 'cashier' : 'operator';
    if (profile.user_code && await this.db.one<any>('SELECT id FROM sys_user WHERE user_code=? LIMIT 1', [profile.user_code])) {
      throw new BizException(Code.PARAM_ERROR, '用户编码已存在');
    }
    const userCode = profile.user_code || await this.nextUserCode();
    const id = await this.db.transaction(async (tx) => {
      const uid = await tx.insert('sys_user', {
        username,
        password: bcrypt.hashSync(password, 10),
        real_name: realName,
        phone: body.phone ? String(body.phone).slice(0, 20) : null,
        store_id: storeId,
        user_type: userType,
        status: body.status === 0 ? 0 : 1,
        token_version: 0,
        ...profile,
        user_code: userCode,
      });
      await this.replaceRoles(tx as any, uid, roleIds);
      return uid;
    });
    await this.logs.write({
      module: 'SYSTEM', operation: '新增用户',
      params: { userId: id, username, realName, roleIds },
    });
    return { id };
  }

  async update(id: number, body: any) {
    const user = await this.db.one<any>('SELECT * FROM sys_user WHERE id=? AND is_deleted=0', [id]);
    if (!user) throw new BizException(Code.PARAM_ERROR, '用户不存在');
    // P0：超管账号只能由超管维护；非总部账号只能维护本店账号
    await this.assertCanManageUser(user, '修改该账号');

    const me = currentUser();
    const patch: any = {};
    if (body.realName != null) patch.real_name = String(body.realName).trim().slice(0, 50) || user.real_name;
    if (body.phone !== undefined) patch.phone = body.phone ? String(body.phone).slice(0, 20) : null;
    if (body.storeId !== undefined) patch.store_id = me.isHeadquarters && body.storeId ? Number(body.storeId) : user.store_id;
    if (body.status !== undefined) patch.status = body.status ? 1 : 0;

    const profile = this.buildProfilePatch(body, false);
    if (profile.user_code && profile.user_code !== user.user_code) {
      const dup = await this.db.one<any>('SELECT id FROM sys_user WHERE user_code=? AND id<>? LIMIT 1', [profile.user_code, id]);
      if (dup) throw new BizException(Code.PARAM_ERROR, '用户编码已存在');
    }
    Object.assign(patch, profile);

    const roleChange = await this.readRoleInput(body);
    const roleIds = roleChange ? roleChange.ids : null;
    if (roleChange) {
      if (user.username === 'admin' && !roleIds!.length) {
        throw new BizException(Code.PARAM_ERROR, 'admin 至少保留一个角色');
      }
      // P0：非超管不得把超管角色授予任何人（含自己）
      this.assertCanGrantRoles(roleChange.codes, '授予超级管理员');
      patch.user_type = this.deriveUserType(roleChange.codes);
    }
    if (body.password) {
      const pwd = String(body.password).trim();
      if (pwd.length < 6) throw new BizException(Code.PARAM_ERROR, '密码至少 6 位');
      patch.password = bcrypt.hashSync(pwd, 10);
    }
    // 只在「真改了密码」或「角色确实有增减」时才让旧令牌失效。
    // 前端保存用户档案时总会把当前角色一起带回，若按「传了 roleIds」判断，
    // 编辑自己（超管改自己资料）会把自己的令牌作废，下一次请求就报「未登录或令牌已过期」。
    let rolesChanged = false;
    if (roleIds) {
      const cur = await this.db.query<any[]>('SELECT role_id FROM sys_user_role WHERE user_id=?', [id]);
      const before = cur.map((r) => Number(r.role_id)).sort((a, b) => a - b);
      const after = [...roleIds].map((v) => Number(v)).sort((a, b) => a - b);
      rolesChanged = before.length !== after.length || before.some((v, i) => v !== after[i]);
    }
    if (patch.password || rolesChanged) patch.token_version = Number(user.token_version || 0) + 1;

    await this.db.transaction(async (tx) => {
      if (Object.keys(patch).length) await tx.update('sys_user', id, patch);
      if (roleIds) await this.replaceRoles(tx as any, id, roleIds);
    });
    this.authCtx.invalidate(id);
    await this.logs.write({
      module: 'SYSTEM', operation: roleIds ? '修改用户及角色' : '修改用户资料',
      params: {
        userId: id, username: user.username,
        fields: Object.keys(patch).filter((k) => k !== 'password'),
        roleIds: roleIds || undefined,
        passwordReset: !!patch.password || undefined,
      },
    });
    return { id };
  }

  async resetPassword(id: number, password: string) {
    if (!password || String(password).trim().length < 6) throw new BizException(Code.PARAM_ERROR, '密码至少 6 位');
    const user = await this.db.one<any>('SELECT * FROM sys_user WHERE id=? AND is_deleted=0', [id]);
    if (!user) throw new BizException(Code.PARAM_ERROR, '用户不存在');
    // P0：不能由店长重置超管密码（否则等于接管系统）
    await this.assertCanManageUser(user, '重置该账号密码');
    await this.db.update('sys_user', id, {
      password: bcrypt.hashSync(String(password).trim(), 10),
      token_version: Number(user.token_version || 0) + 1,
    });
    this.authCtx.invalidate(id);
    await this.logs.write({
      module: 'SYSTEM', operation: '重置用户密码',
      params: { userId: id, username: user.username },
    });
    return null;
  }

  /**
   * 账号安全体检：找出「密码还是明文」的账号。
   *
   * 判据是 sys_user.password 不以 $2 开头（bcrypt 哈希前缀）。登录逻辑本来会在明文登录成功后
   * 自动换成哈希，但没人登录的账号就一直明文躺在库里 —— 库一旦被拖走，这些账号等于直接暴露。
   */
  async securityScan() {
    const rows = await this.db.query<any[]>(
      `SELECT u.id, u.username, u.user_code, u.real_name, u.phone, u.status,
              u.last_login_at, u.created_at, s.name AS store_name
         FROM sys_user u
         LEFT JOIN store s ON s.id = u.store_id
        WHERE u.is_deleted = 0
          AND u.password IS NOT NULL AND u.password <> ''
          AND u.password NOT LIKE '$2%'
        ORDER BY u.status DESC, u.id ASC`,
    );
    const totalRow = await this.db.one<any>('SELECT COUNT(*) c FROM sys_user WHERE is_deleted=0');
    return {
      total: Number(totalRow?.c || 0),
      plainCount: rows.length,
      list: rows.map((r) => ({
        id: Number(r.id),
        username: r.username,
        userCode: r.user_code || '',
        realName: r.real_name || '',
        phone: r.phone || '',
        status: Number(r.status || 0),
        storeName: r.store_name || '',
        lastLoginAt: r.last_login_at || null,
        createdAt: r.created_at || null,
      })),
    };
  }

  /**
   * 一键把明文密码升级成 bcrypt 存储。
   *
   * 哈希的输入就是库里现有的明文本身，所以**密码不变、用户无感**，下次登录照旧。
   * 不踢线：密码值没变，正在使用的令牌继续有效（token_version 不动）。
   * 长度不足 6 位的明文不当作可用密码，跳过并回报，交人工重置。
   */
  async securityUpgradePlain() {
    const rows = await this.db.query<any[]>(
      `SELECT id, username, password FROM sys_user
        WHERE is_deleted = 0 AND password IS NOT NULL AND password <> '' AND password NOT LIKE '$2%'`,
    );
    const failed: Array<{ id: number; username: string; reason: string }> = [];
    let upgraded = 0;
    for (const r of rows) {
      const plain = String(r.password);
      if (plain.length < 6) {
        failed.push({ id: Number(r.id), username: r.username, reason: '明文不足 6 位，不能当作有效密码，请人工重置' });
        continue;
      }
      try {
        const hash = bcrypt.hashSync(plain, 10);
        // 条件里再带上原明文：升级期间这个账号的密码若被改过，就不覆盖
        const res: any = await this.db.execute(
          'UPDATE sys_user SET password=? WHERE id=? AND password=?',
          [hash, r.id, plain],
        );
        if (Number(res?.affectedRows || 0) > 0) upgraded += 1;
        else failed.push({ id: Number(r.id), username: r.username, reason: '升级过程中密码被修改，已跳过' });
      } catch (e: any) {
        failed.push({ id: Number(r.id), username: r.username, reason: String(e?.message || e).slice(0, 120) });
      }
    }
    await this.logs.write({
      module: 'SYSTEM',
      operation: '账号安全体检：明文密码升级为加密存储',
      params: {
        scanned: rows.length,
        upgraded,
        failed: failed.length,
        failedUsers: failed.map((f) => f.username).slice(0, 50),
      },
    });
    return { scanned: rows.length, upgraded, failed };
  }

  async remove(id: number) {
    const me = currentUser();
    if (Number(id) === me.userId) throw new BizException(Code.PARAM_ERROR, '不能删除当前登录账号');
    const user = await this.db.one<any>('SELECT * FROM sys_user WHERE id=? AND is_deleted=0', [id]);
    if (!user) throw new BizException(Code.PARAM_ERROR, '用户不存在');
    if (user.username === 'admin') throw new BizException(Code.PARAM_ERROR, '系统管理员账号不可删除');
    await this.assertCanManageUser(user, '删除该账号');
    await this.db.update('sys_user', id, { is_deleted: 1, status: 0, token_version: Number(user.token_version || 0) + 1 });
    this.authCtx.invalidate(id);
    await this.logs.write({
      module: 'SYSTEM', operation: '删除用户',
      params: { userId: id, username: user.username, realName: user.real_name },
    });
    return null;
  }

  // ---------- 内部 ----------
  /** 授权信息：把来源用户的角色、数据权限、价格控制参数复制给目标用户（不动账号与密码） */
  async copyPermissions(id: number, sourceId: number) {
    if (!sourceId || Number(sourceId) === Number(id)) throw new BizException(Code.PARAM_ERROR, '请选择要复制的来源用户');
    const target = await this.db.one<any>('SELECT * FROM sys_user WHERE id=? AND is_deleted=0', [id]);
    if (!target) throw new BizException(Code.PARAM_ERROR, '目标用户不存在');
    await this.assertCanManageUser(target, '修改该账号权限');
    const source = await this.db.one<any>('SELECT * FROM sys_user WHERE id=? AND is_deleted=0', [sourceId]);
    if (!source) throw new BizException(Code.PARAM_ERROR, '来源用户不存在');
    const srcRoles = await this.db.query<any[]>('SELECT role_id FROM sys_user_role WHERE user_id=?', [sourceId]);
    const roleIds = srcRoles.map((r) => Number(r.role_id));
    const roleCodes = roleIds.length
      ? (await this.db.query<any[]>(`SELECT code FROM sys_role WHERE id IN (${roleIds.map(() => '?').join(',')})`, roleIds)).map((r) => r.code)
      : [];
    this.assertCanGrantRoles(roleCodes, '复制超级管理员权限');
    const patch = {
      person_types: source.person_types,
      hide_prices: source.hide_prices,
      col_public: source.col_public,
      data_scope: source.data_scope,
      scope_store_ids: source.scope_store_ids,
      salesman_scope: source.salesman_scope,
      scope_salesman_ids: source.scope_salesman_ids,
      scope_supplier_ids: source.scope_supplier_ids,
      scope_category_ids: source.scope_category_ids,
      purchase_price_up_limit: source.purchase_price_up_limit,
      fresh_price_up_limit: source.fresh_price_up_limit,
      wholesale_price_down_limit: source.wholesale_price_down_limit,
      cashier_perms: source.cashier_perms,
      delivery_store_ids: source.delivery_store_ids,
      user_type: roleCodes.includes('ADMIN') ? 3 : (roleCodes.includes('STORE_MANAGER') ? 1 : 2),
      token_version: Number(target.token_version || 0) + 1,
    };
    await this.db.transaction(async (tx) => {
      await tx.update('sys_user', id, patch);
      await this.replaceRoles(tx as any, id, roleIds);
    });
    this.authCtx.invalidate(id);
    await this.logs.write({
      module: 'SYSTEM', operation: '复制用户权限',
      params: { userId: id, username: target.username, sourceUserId: Number(sourceId), sourceUser: source.username },
    });
    return { id };
  }

  /** 用户编码：五位数字顺序生成，起始 01001 */
  private async nextUserCode(): Promise<string> {
    const row = await this.db.one<any>('SELECT MAX(CAST(user_code AS UNSIGNED)) m FROM sys_user');
    const next = Math.max(Number(row?.m || 0) + 1, 1001);
    return String(next).padStart(5, '0');
  }

  private splitCodes(v: any): string[] {
    return String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
  }

  private splitIds(v: any): number[] {
    return this.splitCodes(v).map((s) => Number(s)).filter((n) => Number.isFinite(n) && n > 0);
  }

  private joinCodes(input: any, allowed: string[]): string | null {
    const arr = Array.isArray(input) ? input.map((v) => String(v)) : this.splitCodes(input);
    const out = [...new Set(arr.filter((v) => allowed.includes(v)))];
    return out.length ? out.join(',') : null;
  }

  private joinIds(input: any): string | null {
    const arr = Array.isArray(input) ? input.map((v) => Number(v)) : this.splitIds(input);
    const out = [...new Set(arr.filter((n) => Number.isFinite(n) && n > 0))];
    return out.length ? out.join(',') : null;
  }

  private intIn(v: any, min: number, max: number, label: string): number {
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) {
      throw new BizException(Code.PARAM_ERROR, `${label}需在 ${min}-${max} 之间`);
    }
    return Math.round(n);
  }

  /**
   * 基础信息 + 授权信息落库字段。
   * forCreate=true 时即使没传也写入默认值；编辑时只写传了的字段。
   */
  private buildProfilePatch(body: any, forCreate: boolean): any {
    const patch: any = {};
    const has = (k: string) => forCreate || body[k] !== undefined;
    const txt = (v: any, max: number) => (v == null ? null : (String(v).trim().slice(0, max) || null));

    if (has('userCode')) {
      const code = String(body.userCode ?? '').trim();
      // 编码是系统编号，编辑时留空表示不变
      if (code) {
        if (!/^\d{4,10}$/.test(code)) throw new BizException(Code.PARAM_ERROR, '用户编码需为 4~10 位数字');
        patch.user_code = code;
      }
    }
    if (has('department')) patch.department = txt(body.department, 50);
    if (has('duty')) patch.duty = txt(body.duty, 50);
    if (has('contactPhone')) patch.contact_phone = txt(body.contactPhone, 20);
    if (has('address')) patch.address = txt(body.address, 120);
    if (has('personTypes')) patch.person_types = this.joinCodes(body.personTypes, PERSON_TYPES);
    if (has('hidePrices')) patch.hide_prices = this.joinCodes(body.hidePrices, HIDE_PRICES);
    if (has('colPublic')) patch.col_public = body.colPublic ? 1 : 0;

    if (has('dataScope')) {
      const scope = Number(body.dataScope ?? 2);
      if (![1, 2, 3].includes(scope)) throw new BizException(Code.PARAM_ERROR, '机构数据范围取值为 1/2/3');
      patch.data_scope = scope;
    }
    if (has('scopeStoreIds')) {
      patch.scope_store_ids = this.joinIds(body.scopeStoreIds);
      if (Number(body.dataScope ?? patch.data_scope) === 3 && !patch.scope_store_ids) {
        throw new BizException(Code.PARAM_ERROR, '选择「查看指定机构数据」时，请至少选择一个机构');
      }
    }
    if (has('salesmanScope')) {
      const s = Number(body.salesmanScope ?? 1);
      if (![1, 2].includes(s)) throw new BizException(Code.PARAM_ERROR, '业务员数据范围取值为 1/2');
      patch.salesman_scope = s;
    }
    if (has('scopeSalesmanIds')) patch.scope_salesman_ids = this.joinIds(body.scopeSalesmanIds);
    if (has('scopeSupplierIds')) patch.scope_supplier_ids = this.joinIds(body.scopeSupplierIds);
    if (has('scopeCategoryIds')) patch.scope_category_ids = this.joinIds(body.scopeCategoryIds);

    if (body.purchasePriceUpLimit !== undefined || forCreate) {
      patch.purchase_price_up_limit = this.intIn(body.purchasePriceUpLimit ?? 0, 0, 999, '标品采购进价调高比例');
    }
    if (body.freshPriceUpLimit !== undefined || forCreate) {
      patch.fresh_price_up_limit = this.intIn(body.freshPriceUpLimit ?? 0, 0, 999, '生鲜采购进价调高比例');
    }
    if (body.wholesalePriceDownLimit !== undefined || forCreate) {
      patch.wholesale_price_down_limit = this.intIn(body.wholesalePriceDownLimit ?? 0, 0, 99, '批发单价调低比例');
    }
    if (has('cashierPerms')) {
      // 传 null = 沿用角色权限；空数组 = 明确不授权（存空串，不能退化成 NULL）
      patch.cashier_perms = body.cashierPerms == null ? null : (this.joinCodes(body.cashierPerms, CASHIER_PERM_KEYS) ?? '');
    }
    if (has('deliveryAllStores') || has('deliveryStoreIds')) {
      // 不勾「不限门店」时落具体门店；勾了存 NULL 表示全部门店都可受理
      patch.delivery_store_ids = body.deliveryAllStores ? null : this.joinIds(body.deliveryStoreIds);
    }
    return patch;
  }

  /** 目标账号是否拥有超管角色 */
  private async targetIsSuper(userId: number): Promise<boolean> {
    const row = await this.db.one<any>(
      `SELECT 1 x FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id
       WHERE ur.user_id=? AND r.is_super=1 AND r.is_deleted=0 LIMIT 1`, [userId],
    );
    return !!row;
  }

  /** P0：非超管不能动超管账号；非总部不能动别店账号 */
  private async assertCanManageUser(user: any, label: string): Promise<void> {
    const me = currentUser();
    if (!me.isSuper && await this.targetIsSuper(Number(user.id))) {
      throw new BizException(Code.FORBIDDEN, `只有超级管理员可以${label}`);
    }
    if (!me.isHeadquarters && Number(user.store_id ?? 0) !== Number(me.storeId ?? 0)) {
      throw new BizException(Code.FORBIDDEN, '只能维护本门店的账号');
    }
  }

  /** P0：非超管不得授予超管角色（含给自己加角色） */
  private assertCanGrantRoles(roleCodes: string[], label: string): void {
    if (roleCodes.includes('ADMIN') && !currentUser().isSuper) {
      throw new BizException(Code.FORBIDDEN, `只有超级管理员可以${label}`);
    }
  }

  /**
   * 角色入参统一入口：既接受 roleIds（数字 id），也接受 roles（角色代码，如 ADMIN / STORE_MANAGER）。
   * 之前只认 roleIds，前端或第三方传 roles 时会被静默忽略并返回 success，造成「改了等于没改」。
   */
  private async readRoleInput(body: any): Promise<{ ids: number[]; codes: string[] } | null> {
    if (body?.roleIds !== undefined) return this.normalizeRoleIds(body.roleIds);
    if (body?.roles !== undefined) {
      const codes = Array.isArray(body.roles) ? body.roles.map((v: any) => String(v)) : [];
      if (!codes.length) throw new BizException(Code.PARAM_ERROR, '请至少选择一个角色');
      const rows = await this.db.query<any[]>(
        `SELECT id, code FROM sys_role WHERE is_deleted=0 AND code IN (${codes.map(() => '?').join(',')})`, codes,
      );
      if (rows.length !== new Set(codes).size) throw new BizException(Code.PARAM_ERROR, '角色不存在或已停用');
      return { ids: rows.map((r) => Number(r.id)), codes: rows.map((r) => r.code) };
    }
    return null;
  }

  private async normalizeRoleIds(input: any): Promise<{ ids: number[]; codes: string[] }> {
    const ids: number[] = Array.isArray(input)
      ? [...new Set(input.map((v: any) => Number(v)).filter((v) => v > 0))] : [];
    if (!ids.length) throw new BizException(Code.PARAM_ERROR, '请至少选择一个角色');
    const rows = await this.db.query<any[]>(
      `SELECT id, code FROM sys_role WHERE is_deleted=0 AND id IN (${ids.map(() => '?').join(',')})`, ids,
    );
    if (rows.length !== ids.length) throw new BizException(Code.PARAM_ERROR, '角色不存在或已停用');
    return { ids, codes: rows.map((r) => r.code) };
  }

  /** 兼容旧字段 user_type：超管(3) / 店长(1) / 收银员(2) */
  private deriveUserType(roleCodes: string[]): number {
    if (roleCodes.includes('ADMIN')) return 3;
    if (roleCodes.includes('STORE_MANAGER')) return 1;
    return 2;
  }

  private async replaceRoles(tx: any, userId: number, roleIds: number[]) {
    await tx.execute('DELETE FROM sys_user_role WHERE user_id=?', [userId]);
    if (roleIds.length) {
      const values = roleIds.map(() => '(?,?)').join(',');
      const params: any[] = [];
      roleIds.forEach((rid) => params.push(userId, rid));
      await tx.execute(`INSERT INTO sys_user_role (user_id, role_id) VALUES ${values}`, params);
    }
  }
}
