import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { UpgradeService } from './upgrade.service';

/**
 * 系统升级：清单比对 → 投递任务 → 轮询进度 → 人工回滚。
 * 权限收到 system:config（只有总部管理员有），门店账号看不到也调不动。
 */
@ApiTags('系统管理 · 在线升级')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('upgrade')
export class UpgradeController {
  constructor(private svc: UpgradeService) {}

  @Get('info')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '当前版本 / 部署根 / 重启命令是否配置 / 最近 5 次升级' })
  info() { return this.svc.info(); }

  @Get('check')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '拉取清单并与当前版本比对（不下载包）' })
  check(@Query('manifestUrl') manifestUrl?: string) { return this.svc.check(manifestUrl); }

  @Post('apply')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '投递升级任务（dryRun=1 只演练不覆盖）' })
  apply(@Body() body: any) { return this.svc.apply(body); }

  @Get('status/:id')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '查询某次升级的进度与步骤日志' })
  status(@Param('id') id: string) { return this.svc.status(Number(id)); }

  @Get('history')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '升级历史' })
  history(@Query('page') page?: string, @Query('size') size?: string) {
    return this.svc.history(Number(page) || 1, Number(size) || 20);
  }

  @Post('rollback/:id')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '用某次升级的备份回滚到升级前' })
  rollback(@Param('id') id: string, @Body() body: any) { return this.svc.rollback(Number(id), body || {}); }

  @Get('backups')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '升级备份：份数、占用、保留天数、每份是否受保护' })
  backups() { return this.svc.backupInfo(); }

  @Post('backups/clean')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '清理升级备份（mode=days 按保留天数；mode=unrollbackable 清掉不能回滚的）' })
  cleanBackups(@Body() body: any) {
    const keepDays = body && body.keepDays != null ? Number(body.keepDays) : undefined;
    const mode = body && body.mode ? String(body.mode) : 'days';
    return this.svc.cleanBackups({ keepDays, manual: true, mode });
  }
}
