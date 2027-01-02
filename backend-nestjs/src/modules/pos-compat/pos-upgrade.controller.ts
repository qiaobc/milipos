import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PosCompatService } from './pos-compat.service';

/**
 * 收银台升级的两个端点（v1.7.4 从 PosCompatController 挪出来）。
 *
 * 为什么必须公开、不能挂 JwtGuard：
 *   收银台的升级检测发生在**登录之前**（开机就看有没有新版本），此时令牌可能已经过期
 *   （ERP 的令牌 12 小时到期，收银机是全天开机的设备）；挂鉴权的结果是
 *   "过期 → 401 → 检测失败 → 那天根本不提示升级"，自动升级等于形同虚设。
 *
 * 安全性：这里只暴露「最新版本号 / 更新说明 / 安装包大小与 sha256 / 安装包下载」，
 *   和 public/download 下的静态安装包同级（后端静态托管、nginx 只反代），
 *   没有账号、门店、流水任何业务数据。
 */
@ApiTags('收银台升级（免登录）')
@Controller()
export class PosUpgradeController {
  constructor(private service: PosCompatService) {}

  @Get('version.php')
  @ApiOperation({ summary: '收银台自动升级检测（免登录，老 PHP 口径）' })
  clientVersion(@Query('v') v: string) {
    return this.service.clientVersion(v);
  }

  @Get('download.php')
  @ApiOperation({ summary: '收银台安装包下载（免登录，老 PHP 口径，返回文件流）' })
  clientDownload(@Query('v') v: string, @Res() res: any) {
    return this.service.clientDownload(v, res);
  }
}
