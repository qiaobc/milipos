import { Body, Controller, Get, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { originOfRequest } from '../../common/cors-allow';
import { ConfigCenterService } from './config-center.service';

/** 设置中心：一个入口装全部全局开关，改完立即生效 */
@ApiTags('系统设置 · 设置中心')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller()
export class ConfigCenterController {
  constructor(private cfg: ConfigCenterService) {}

  @Get('config-center')
  @RequirePerm('system:config', 'product:setting', 'member:setting')
  @ApiOperation({ summary: '查询设置中心全部分类、页签、设置项与当前值' })
  get() { return this.cfg.describe(); }

  @Put('config-center')
  @RequirePerm('system:config', 'product:setting', 'member:setting')
  @ApiOperation({ summary: '保存设置中心改动（只提交改过的项）' })
  save(@Body() body: any, @Req() req: any) { return this.cfg.save(body, originOfRequest(req)); }
}
