import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { SyncService } from './sync.service';

@ApiTags('离线同步')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('sync')
export class SyncController {
  constructor(private service: SyncService) {}

  @Post('offline-orders')
  @RequirePerm('pos:sync', 'pos:sell')
  @ApiOperation({ summary: '批量上报离线订单' })
  push(@Body() body: any[]) { return this.service.pushOfflineOrders(Array.isArray(body) ? body : [body]); }

  @Post('offline-orders/status')
  @RequirePerm('pos:sync', 'pos:sell')
  @ApiOperation({ summary: '同步状态查询' })
  status(@Query('externalNo') externalNo?: string) { return this.service.status(externalNo); }

  // 2026-12-27（1.33.0）：队列可见 + 强制同步。
  // 以前只有推送/处理/重投三个写接口和一个按单号查一条，门店看不到「我有几单没同步成功、为什么失败」。
  @Get('offline-orders/list')
  @RequirePerm('pos:sync', 'pos:sell')
  @ApiOperation({ summary: '离线单队列列表（按状态/关键词/日期分页，带失败原因）' })
  list(@Query() q: any) { return this.service.listQueue(q || {}); }

  @Post('offline-orders/force')
  @RequirePerm('pos:sync')
  @ApiOperation({ summary: '强制同步：对停售/库存不足/积分不足等硬失败做降级入账（人工确认后使用）' })
  force(@Body() body: any) {
    const nos = Array.isArray(body?.externalNos) ? body.externalNos.map((x: any) => String(x)) : [];
    return this.service.forceSync(nos);
  }

  @Post('offline-orders/process')
  @RequirePerm('pos:sync')
  @ApiOperation({ summary: '处理离线订单队列（落正式单并扣减库存）' })
  process(@Body() body: any) { return this.service.processQueue(Number(body?.limit ?? 50)); }

  // 2026-12-22：失败单重投。以前失败的离线单只会停在 sync_status=3，没有任何入口能再处理，
  // 前台那笔钱等于永久不入账。现在可以指定单号重投，不传就重投本店全部失败单。
  @Post('offline-orders/retry')
  @RequirePerm('pos:sync')
  @ApiOperation({ summary: '重投失败的离线订单（不传单号=重投全部失败单）' })
  retry(@Body() body: any) {
    const nos = Array.isArray(body?.externalNos) ? body.externalNos.map((x: any) => String(x)) : undefined;
    return this.service.retryFailed(nos);
  }
}
