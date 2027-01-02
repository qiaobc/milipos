import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { AnalysisService } from './analysis.service';
import { DbService } from '../../infra/db';
import { currentStoreId, currentUser, requestContext } from '../../common/context';

@ApiTags('决策分析')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('analysis')
export class AnalysisController {
  constructor(private service: AnalysisService, private db: DbService) {}

  @Get('meta')
  @RequirePerm('report:analysis')
  @ApiOperation({ summary: '报表清单与列定义（分组 + 全部报表）' })
  meta() {
    return this.service.meta();
  }

  /**
   * 报表一键体检：52 张按默认区间各跑一遍，回每张的行数/报错/耗时。
   * 必须声明在 @Get(':key') 之前，否则会被当成 key=health 的报表查不到。
   */
  @Get('health')
  @RequirePerm('report:analysis')
  @ApiOperation({ summary: '报表一键体检（全部报表行数/报错/耗时）' })
  health(@Query() q: any) {
    return this.service.health(q);
  }

  @Get(':key')
  @RequirePerm('report:analysis')
  @ApiOperation({ summary: '执行一张报表' })
  async run(@Param('key') key: string, @Query() q: any) {
    const data = await this.service.run(key, q);
    await this.writeReportLog(key, q);
    return data;
  }

  /** 报表查看留痕：谁在什么时候看了哪张报表、查的什么条件 */
  private async writeReportLog(key: string, q: any) {
    try {
      const user = currentUser();
      const ctx = requestContext.getStore();
      await this.db.insert('sys_operation_log', {
        store_id: currentStoreId() || user.storeId || null,
        user_id: user.userId ?? null,
        module: 'REPORT',
        operation: ('查看报表：' + this.service.titleOf(key)).slice(0, 190),
        method: 'GET',
        url: ('/api/analysis/' + key).slice(0, 300),
        ip: (ctx as any)?.ip ?? null,
        params: JSON.stringify({ key, ...(q || {}) }).slice(0, 60000),
        result: '查询成功',
        success: 1,
        cost_ms: 0,
        created_at: new Date(),
      });
    } catch { /* 日志失败不影响报表 */ }
  }
}
