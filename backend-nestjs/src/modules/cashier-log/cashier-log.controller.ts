import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CashierLogService } from './cashier-log.service';

/**
 * 收银操作日志（后台菜单「系统管理 → 收银操作日志」）。
 *
 * 只读：写入走收银台上报（/api/log.php），后台不允许改日志、不允许删日志 ——
 * 审计记录能改就等于没有。要清理只能按数据库保留策略整批归档。
 */
@ApiTags('收银操作日志')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller()
export class CashierLogController {
  constructor(private service: CashierLogService) {}

  @Get('cashier-logs')
  @RequirePerm('system:log')
  @ApiOperation({ summary: '收银操作日志列表（挂单/取单/删行/改价/折扣等）' })
  list(@Query() q: any) {
    return this.service.list(q);
  }

  @Get('cashier-logs/summary')
  @RequirePerm('system:log')
  @ApiOperation({ summary: '收银操作日志顶部统计' })
  summary(@Query() q: any) {
    return this.service.summary(q);
  }
}
