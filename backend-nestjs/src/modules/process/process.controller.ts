import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { ProcessService } from './process.service';

@ApiTags('商品管理 · 生产加工')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@RequirePerm('process:list')
@Controller()
export class ProcessController {
  constructor(private service: ProcessService) {}

  @Get('process/orders')
  @ApiOperation({ summary: '加工单分页' })
  orders(@Query() q: any) { return this.service.listOrders(q); }

  @Get('process/summary')
  @ApiOperation({ summary: '加工单统计（按筛选条件汇总）' })
  summary(@Query() q: any) { return this.service.summary(q); }

  @Get('process/orders/:id')
  @ApiOperation({ summary: '加工单详情' })
  orderDetail(@Param('id') id: string) { return this.service.orderDetail(Number(id)); }

  @RequirePerm('process:edit')
  @Post('process/orders')
  @ApiOperation({ summary: '新建加工单' })
  createOrder(@Body() body: any) { return this.service.createOrder(body); }

  @RequirePerm('process:edit')
  @Put('process/orders/:id')
  @ApiOperation({ summary: '修改加工单（仅待审核）' })
  updateOrder(@Param('id') id: string, @Body() body: any) { return this.service.updateOrder(Number(id), body); }

  @RequirePerm('process:audit')
  @Post('process/orders/:id/audit')
  @ApiOperation({ summary: '审核加工单（写库存并结转成本）' })
  auditOrder(@Param('id') id: string, @Body() body: any) { return this.service.auditOrder(Number(id), body); }

  @RequirePerm('process:audit')
  @Post('process/orders/:id/void')
  @ApiOperation({ summary: '作废加工单（回滚库存）' })
  voidOrder(@Param('id') id: string) { return this.service.voidOrder(Number(id)); }

  // 预览是只读试算（编辑页边填边看成本/用量），只读角色 process:list 也放行
  @RequirePerm('process:list', 'process:edit')
  @Post('process/orders/preview')
  @ApiOperation({ summary: '按配方试算明细' })
  previewOrder(@Body() body: any) { return this.service.previewOrder(body); }

  @RequirePerm('process:edit')
  @Post('process/orders/batch')
  @ApiOperation({ summary: '按配方批量排产（生成多张待审核单）' })
  batchOrders(@Body() body: any) { return this.service.batchOrders(body); }

  @Get('process/boms')
  @ApiOperation({ summary: 'BOM 配方列表' })
  boms(@Query() q: any) { return this.service.listBoms(q); }

  @Get('process/boms/:id')
  @ApiOperation({ summary: 'BOM 配方详情' })
  bomDetail(@Param('id') id: string) { return this.service.bomDetail(Number(id)); }

  @Get('process/boms/by-product/:productId')
  @ApiOperation({ summary: '按成品取启用配方' })
  bomByProduct(@Param('productId') productId: string, @Query('bomType') bomType?: string) {
    return this.service.findBom(0, Number(productId), bomType ? Number(bomType) : undefined);
  }

  @RequirePerm('process:bom')
  @Post('process/boms')
  @ApiOperation({ summary: '新建 BOM 配方' })
  createBom(@Body() body: any) { return this.service.saveBom(body); }

  @RequirePerm('process:bom')
  @Put('process/boms/:id')
  @ApiOperation({ summary: '修改 BOM 配方（版本号 +1）' })
  updateBom(@Param('id') id: string, @Body() body: any) { return this.service.saveBom(body, Number(id)); }

  @RequirePerm('process:bom')
  @Delete('process/boms/:id')
  @ApiOperation({ summary: '删除/停用 BOM 配方' })
  deleteBom(@Param('id') id: string) { return this.service.deleteBom(Number(id)); }
}
