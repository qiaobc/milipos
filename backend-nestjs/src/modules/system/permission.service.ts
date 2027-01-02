import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { AuthContextService } from '../../infra/auth-context.service';
import { BizException, Code } from '../../common/result';
import { currentUser } from '../../common/context';
import { OperationLogService } from './operation-log.service';

export interface PermissionNode {
  id: number;
  parentId: number;
  name: string;
  code: string | null;
  type: number;   // 1目录 2菜单 3按钮
  sort: number;
  children?: PermissionNode[];
}

/** 角色与权限：目录树、角色授权矩阵、角色可配置的收银限制 */
@Injectable()
export class PermissionService {
  constructor(private db: DbService, private authCtx: AuthContextService, private logs: OperationLogService) {}

  /** 权限树（目录 → 菜单 → 按钮） */
  async tree(): Promise<PermissionNode[]> {
    const rows = await this.db.query<any[]>(
      `SELECT id, parent_id, name, code, type, sort FROM sys_permission
       WHERE status=1 ORDER BY sort, id`,
    );
    const nodes: PermissionNode[] = rows.map((r) => ({
      id: Number(r.id), parentId: Number(r.parent_id), name: r.name, code: r.code ?? null,
      type: Number(r.type), sort: Number(r.sort),
    }));
    const map = new Map<number, PermissionNode>();
    nodes.forEach((n) => map.set(n.id, { ...n, children: [] }));
    const roots: PermissionNode[] = [];
    map.forEach((n) => {
      if (n.parentId && map.has(n.parentId)) map.get(n.parentId)!.children!.push(n);
      else roots.push(n);
    });
    return roots;
  }

  async listRoles() {
    const roles = await this.db.query<any[]>(
      `SELECT id, code, name, scope, remark, is_super, builtin, status,
              max_discount_rate, max_price_change_rate, allow_below_cost
       FROM sys_role WHERE is_deleted=0 ORDER BY id`,
    );
    const perms = await this.db.query<any[]>('SELECT role_id, permission_id FROM sys_role_permission');
    const users = await this.db.query<any[]>(
      'SELECT role_id, COUNT(*) c FROM sys_user_role GROUP BY role_id',
    );
    const permMap = new Map<number, number[]>();
    perms.forEach((p) => {
      const k = Number(p.role_id);
      if (!permMap.has(k)) permMap.set(k, []);
      permMap.get(k)!.push(Number(p.permission_id));
    });
    const userMap = new Map<number, number>();
    users.forEach((u) => userMap.set(Number(u.role_id), Number(u.c)));

    return roles.map((r) => ({
      id: Number(r.id),
      code: r.code,
      name: r.name,
      scope: Number(r.scope),
      remark: r.remark ?? '',
      isSuper: Number(r.is_super) === 1,
      builtin: Number(r.builtin) === 1,
      status: Number(r.status),
      maxDiscountRate: Number(r.max_discount_rate),
      maxPriceChangeRate: Number(r.max_price_change_rate),
      allowBelowCost: Number(r.allow_below_cost) === 1,
      permissionIds: permMap.get(Number(r.id)) || [],
      userCount: userMap.get(Number(r.id)) || 0,
    }));
  }

  /** 保存角色：名称/备注 + 收银限制 + 权限勾选（内置角色的限制可改，编码不可改） */
  async saveRole(roleId: number, body: any) {
    const role = await this.db.one<any>('SELECT * FROM sys_role WHERE id=? AND is_deleted=0', [roleId]);
    if (!role) throw new BizException(Code.PARAM_ERROR, '角色不存在');
    // P0：超级管理员角色（is_super）只有超管能维护，否则店长可把「超管」的收银限制改成不限
    if (Number(role.is_super) === 1 && !currentUser().isSuper) {
      throw new BizException(Code.FORBIDDEN, '只有超级管理员可以修改超级管理员角色');
    }

    const patch: any = {};
    if (body.name != null && !role.builtin) patch.name = String(body.name).slice(0, 50);
    if (body.remark != null) patch.remark = String(body.remark).slice(0, 200);
    if (body.maxDiscountRate != null) {
      const v = Number(body.maxDiscountRate);
      if (!Number.isFinite(v) || v < 0 || v > 100) throw new BizException(Code.PARAM_ERROR, '折扣率需在 0~100 之间');
      patch.max_discount_rate = v;
    }
    if (body.maxPriceChangeRate != null) {
      const v = Number(body.maxPriceChangeRate);
      if (!Number.isFinite(v) || v < 0 || v > 100) throw new BizException(Code.PARAM_ERROR, '改价幅度需在 0~100 之间');
      patch.max_price_change_rate = v;
    }
    if (body.allowBelowCost != null) patch.allow_below_cost = body.allowBelowCost ? 1 : 0;

    await this.db.transaction(async (tx) => {
      if (Object.keys(patch).length) await tx.update('sys_role', roleId, patch);
      if (Array.isArray(body.permissionIds) && !role.is_super) {
        await tx.execute('DELETE FROM sys_role_permission WHERE role_id=?', [roleId]);
        const ids: number[] = Array.from(new Set((body.permissionIds as any[]).map((v: any) => Number(v)).filter((v) => v > 0)));
        if (ids.length) {
          const values = ids.map(() => '(?,?)').join(',');
          const params: any[] = [];
          ids.forEach((id) => params.push(roleId, id));
          await tx.execute(`INSERT INTO sys_role_permission (role_id, permission_id) VALUES ${values}`, params);
        }
      }
    });

    await this.authCtx.invalidateRoleUsers(roleId);
    const roles = await this.listRoles();
    const saved = roles.find((r) => r.id === roleId) ?? null;
    await this.logs.write({
      module: 'SYSTEM', operation: '修改角色权限',
      params: {
        roleId, roleName: role.name,
        fields: Object.keys(patch),
        permissionCount: saved ? saved.permissionIds.length : undefined,
        maxDiscountRate: saved?.maxDiscountRate,
        maxPriceChangeRate: saved?.maxPriceChangeRate,
        allowBelowCost: saved?.allowBelowCost,
      },
    });
    return saved;
  }
}
