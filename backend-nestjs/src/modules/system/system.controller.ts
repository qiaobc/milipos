import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { BizException, Code } from '../../common/result';
import { currentUser, requirePerm } from '../../common/context';
import { PermissionService } from './permission.service';
import { UserService } from './user.service';
import { OperationLogService } from './operation-log.service';
import { LogCenterService } from './log-center.service';
import { ColSettingService } from './col-setting.service';
import { CASHIER_PERM_GROUPS } from './cashier-perms';

/** 收银台按钮动作 → 需要的权限码 */
const POS_ACTION_PERM: Record<string, string> = {
  change_price: 'pos:price',
  change_qty: 'pos:qty',
  delete_item: 'pos:item:delete',
  clear_cart: 'pos:cart:clear',
  discount: 'pos:discount',
  rounding: 'pos:rounding',
  hold: 'pos:hold',
  void: 'pos:void',
  refund: 'pos:refund',
  points: 'pos:points',
};

/**
 * 系统管理接口：权限树与角色、收银员操作权限、用户（含权限复制 / 重置密码 / 明文密码体检）、
 * 操作日志与日志中心统一查询、收银台敏感操作留痕。
 * 常量 POS_ACTION_PERM 把收银台动作名映射到权限码，服务端校验收银动作时用；
 * 改动作名要与收银端（Windows / 安卓）同步，否则那边按钮会一律判无权限。
 */
@ApiTags('系统管理 · 用户与权限')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('system')
export class SystemController {
  constructor(
    private perms: PermissionService,
    private users: UserService,
    private logs: OperationLogService,
    private logCenter: LogCenterService,
    private cols: ColSettingService,
  ) {}

  // ---------- 角色与权限 ----------
  @Get('perm-tree')
  @RequirePerm('system:role', 'system:user')
  @ApiOperation({ summary: '权限树（目录/菜单/按钮）' })
  permTree() { return this.perms.tree(); }

  @Get('roles')
  @RequirePerm('system:user', 'system:role')
  @ApiOperation({ summary: '角色列表（含权限勾选与收银限制）' })
  roles() { return this.perms.listRoles(); }

  @Put('roles/:id')
  @RequirePerm('system:role')
  @ApiOperation({ summary: '保存角色权限与收银限制' })
  saveRole(@Param('id') id: string, @Body() body: any) {
    return this.perms.saveRole(Number(id), body);
  }

  // ---------- 用户 ----------
  @Get('cashier-perms')
  @RequirePerm('system:user')
  @ApiOperation({ summary: '收银员权限勾选清单（5 组 72 项，与收银端一一对应）' })
  cashierPermCatalog() {
    return { groups: CASHIER_PERM_GROUPS };
  }

  @Get('users')
  @RequirePerm('system:user')
  @ApiOperation({ summary: '用户分页列表（含多角色）' })
  userList(@Query('keyword') keyword?: string, @Query('page') page?: string, @Query('size') size?: string) {
    return this.users.list(keyword, page ? Number(page) : 1, size ? Number(size) : 20);
  }

  @Post('users')
  @RequirePerm('system:user')
  @ApiOperation({ summary: '新增用户（可同时绑定多个角色）' })
  addUser(@Body() body: any) { return this.users.create(body); }

  @Put('users/:id')
  @RequirePerm('system:user')
  @ApiOperation({ summary: '修改用户资料 / 角色 / 状态' })
  editUser(@Param('id') id: string, @Body() body: any) { return this.users.update(Number(id), body); }

  @Post('users/:id/copy-permissions')
  @RequirePerm('system:user')
  @ApiOperation({ summary: '权限复制：把来源用户的角色、数据权限、价格控制参数复制给该用户' })
  copyUserPermissions(@Param('id') id: string, @Body() body: any) {
    return this.users.copyPermissions(Number(id), Number(body?.sourceUserId));
  }

  @Put('users/:id/password')  @RequirePerm('system:user')
  @ApiOperation({ summary: '重置密码（旧令牌立即失效）' })
  resetPwd(@Param('id') id: string, @Body() body: { password: string }) {
    return this.users.resetPassword(Number(id), body.password);
  }

  @Delete('users/:id')
  @RequirePerm('system:user')
  @ApiOperation({ summary: '删除用户（软删除）' })
  removeUser(@Param('id') id: string) { return this.users.remove(Number(id)); }

  // ---------- 账号安全体检：明文密码扫描与一键加密 ----------
  @Get('users/security-scan')
  @RequirePerm('system:user')
  @ApiOperation({ summary: '账号安全体检：列出密码仍为明文的账号' })
  securityScan() { return this.users.securityScan(); }

  @Post('users/security-upgrade')
  @RequirePerm('system:user')
  @ApiOperation({ summary: '账号安全体检：一键把明文密码升级为加密存储（密码本身不变）' })
  securityUpgrade() { return this.users.securityUpgradePlain(); }

  // ---------- 列表公共列设置（1.48.0） ----------
  /** 读公共列设置：所有登录用户都能读（列表要按它渲染），没设置过时 config 为 null */
  @Get('col-setting')
  @ApiOperation({ summary: '读列表公共列设置（登录即可读）' })
  colSettingGet(@Query('page') page?: string) {
    return this.cols.get(page || 'products');
  }

  /** 存公共列设置：这是全店通用的界面口径，按「用户与权限」这一档收口，普通操作员改不了 */
  @Post('col-setting')
  @RequirePerm('system:user')
  @ApiOperation({ summary: '保存列表公共列设置（管理员统一定，全店共用）' })
  colSettingSave(@Body() body: any) {
    return this.cols.save(String(body?.page || 'products'), body?.config);
  }

  // ---------- 操作日志 ----------
  @Get('logs')
  @RequirePerm('system:log')
  @ApiOperation({ summary: '操作日志查询' })
  logList(@Query() q: any) { return this.logs.page(q); }

  // ---------- 日志中心（登录退出 / 收银员 / 进销存 / 报表 / 系统设置 统一看） ----------
  @Get('log-center/meta')
  @RequirePerm('system:log')
  @ApiOperation({ summary: '日志中心：类型清单、门店、今日各类型条数' })
  logCenterMeta() { return this.logCenter.meta(); }

  @Get('log-center')
  @RequirePerm('system:log')
  @ApiOperation({ summary: '日志中心：统一分页查询' })
  logCenterList(@Query() q: any) { return this.logCenter.page(q); }

  /** 收银台敏感动作留痕：动作本身需要对应权限，日志记录改前/改后 */
  @Post('pos-log')
  @ApiOperation({ summary: '收银台敏感操作留痕（改价/改量/删行/清空/打折/抹零）' })
  async posLog(@Body() body: any) {
    const action = String(body.action || '');
    const perm = POS_ACTION_PERM[action];
    if (!perm) throw new BizException(Code.PARAM_ERROR, '未知操作类型');
    const user = currentUser();
    const params = {
      action,
      productId: body.productId ?? null,
      productName: body.productName ?? null,
      before: body.before ?? null,
      after: body.after ?? null,
      amount: body.amount ?? null,
      cartTotal: body.cartTotal ?? null,
      roles: user.roles.map((r) => r.name),
    };
    try {
      requirePerm(perm, body.label || action);
    } catch (e: any) {
      // 越权尝试同样留痕：便于店长追溯「谁想改价/打折被拦下」
      await this.logs.write({
        module: 'POS', operation: body.label || action,
        params, result: e?.message || '无操作权限', success: false,
      });
      throw e;
    }
    await this.logs.write({ module: 'POS', operation: body.label || action, params, result: '记录成功' });
    return null;
  }
}
