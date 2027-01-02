import { Body, Controller, Get, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { JwtGuard } from './jwt.guard';
import { DbService } from '../infra/db';

@ApiTags('认证')
@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService, private db: DbService) {}

  /**
   * 登录页公告（1.53.4）。
   *
   * 为什么是公开接口：公告要显示在登录页上，那时候还没有令牌，所以不挂 JwtGuard。
   * 内容只读设置中心的三项配置（sys_config 里 login_notice_title/text/sign），
   * 别的一概不返回，未配置时 enabled=false，前端整块不渲染。
   *
   * 以前这段致辞是写死在前端常量里的，节日换版、节后撤稿都得改代码发版；
   * 现在运营在「设置中心 → 系统设置 → 基础设置」改完保存，刷新登录页即可。
   */
  @Get('login-notice')
  @ApiOperation({ summary: '登录页公告（公开，未登录可读；未配置时 enabled=false）' })
  async loginNotice() {
    const rows = await this.db.query<any[]>(
      `SELECT config_key, config_value FROM sys_config
        WHERE store_id=0 AND config_key IN ('login_notice_title','login_notice_text','login_notice_sign')`,
    );
    const map: Record<string, string> = {};
    for (const r of rows) map[String(r.config_key)] = String(r.config_value == null ? '' : r.config_value);
    const title = String(map.login_notice_title || '').trim();
    const text = String(map.login_notice_text || '').trim();
    const sign = String(map.login_notice_sign || '').trim();
    // 标题为空就当作「没有公告」：撤公告只要清空标题，正文留着不动，明年改个日期还能用
    return { enabled: !!title, title, text, sign };
  }

  @Post('login')
  @ApiOperation({ summary: '登录（返回 token + 角色权限 + 门店配置）' })
  login(@Body() body: { username: string; password: string; clientId?: string; confirm?: boolean }, @Req() req: any) {
    // confirm=true：操作员已在登录界面确认「知道账号在别处登录，仍然要继续」
    // 请求头决定会话口径（1.24.0）：后台网页 24 小时 + sid；收银台 30 天、无 sid
    const h = req?.headers || {};
    return this.auth.login(body.username, body.password, body?.clientId, body?.confirm === true, {
      webHeader: String(h['x-client'] || '').toLowerCase() === 'web-admin',
      srcHeader: String(h['x-client-source'] || '').toLowerCase(),
      clientIdHeader: String(h['x-client-id'] || ''),
    });
  }

  @Get('me')
  @ApiBearerAuth()
  @UseGuards(JwtGuard)
  @ApiOperation({ summary: '当前登录人信息（含角色、权限码、收银限制）' })
  me() {
    return this.auth.me();
  }

  @Post('logout')
  @ApiOperation({ summary: '退出登录' })
  logout() {
    return this.auth.logout();
  }

  /**
   * 锁屏留痕（1.35.0）。reason: manual=本人点「临时离开」，idle=无操作自动锁。
   * 只写日志，不改会话：锁屏是「人还在、走开一会儿」，会话照旧有效。
   */
  @Post('lock')
  @ApiBearerAuth()
  @UseGuards(JwtGuard)
  @ApiOperation({ summary: '锁屏留痕（临时离开 / 无操作自动锁）' })
  lock(@Body() body: { reason?: string }) {
    return this.auth.lockScreen(body?.reason);
  }

  /**
   * 锁屏解锁（1.35.0）：校验本人密码，通过就放行，不重发令牌。
   * 令牌已过期时这个接口会 401，前端转到「重新登录」那条路，不走这里。
   */
  @Post('unlock')
  @ApiBearerAuth()
  @UseGuards(JwtGuard)
  @ApiOperation({ summary: '锁屏解锁（校验本人密码，不换令牌）' })
  unlock(@Body() body: { password?: string }) {
    return this.auth.unlockScreen(body?.password || '');
  }

  @Put('profile')
  @ApiBearerAuth()
  @UseGuards(JwtGuard)
  @ApiOperation({ summary: '修改自己的显示名称' })
  updateProfile(@Body() body: { realName?: string; phone?: string }) {
    return this.auth.updateProfile(body || {});
  }

  @Put('password')
  @ApiBearerAuth()
  @UseGuards(JwtGuard)
  @ApiOperation({ summary: '修改自己的登录密码（需校验原密码）' })
  changePassword(@Body() body: { oldPassword?: string; newPassword?: string }) {
    return this.auth.changePassword(body?.oldPassword || '', body?.newPassword || '');
  }

  /** Windows 收银台（老 ERP 口径）用 POST 提交改密码，补一个同义路由，别让收银台 404 */
  @Post('password')
  @ApiBearerAuth()
  @UseGuards(JwtGuard)
  @ApiOperation({ summary: '修改登录密码（POST 兼容老收银台）' })
  changePasswordPost(@Body() body: { oldPassword?: string; newPassword?: string; old_password?: string; new_password?: string }) {
    return this.auth.changePassword(
      body?.oldPassword || body?.old_password || '',
      body?.newPassword || body?.new_password || '',
    );
  }

  @Get('profile-tools')
  @ApiBearerAuth()
  @UseGuards(JwtGuard)
  @ApiOperation({ summary: '个人中心工具：收银台安装包信息 + 系统版本' })
  profileTools() {
    return this.auth.profileTools();
  }
}
