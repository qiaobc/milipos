import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { WholesaleService } from './wholesale.service';

@ApiTags('批发管理')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('wholesale')
export class WholesaleController {
  constructor(private service: WholesaleService) {}

  /* ---------- 客户等级 ---------- */
  @Get('levels')
  @ApiOperation({ summary: '批发客户等级（含折扣率）' })
  levels() { return this.service.levels(); }

  @Post('levels')
  @RequirePerm('wholesale:customer')
  @ApiOperation({ summary: '新增 / 修改客户等级' })
  saveLevel(@Body() body: any) { return this.service.saveLevel(body); }

  @Delete('levels/:id')
  @RequirePerm('wholesale:customer')
  @ApiOperation({ summary: '删除客户等级（有客户在用时拒绝）' })
  delLevel(@Param('id') id: string) { return this.service.deleteLevel(Number(id)); }

  /* ---------- 客户资料 ---------- */
  @Get('customers')
  @RequirePerm('wholesale:customer')
  @ApiOperation({ summary: '批发客户分页查询' })
  customers(@Query() q: any) { return this.service.customersPaged(q); }

  @Post('customers')
  @RequirePerm('wholesale:customer')
  @ApiOperation({ summary: '新增批发客户' })
  saveCustomer(@Body() body: any) { return this.service.saveCustomer(body); }

  @Put('customers/:id')
  @RequirePerm('wholesale:customer')
  @ApiOperation({ summary: '修改批发客户' })
  updateCustomer(@Param('id') id: string, @Body() body: any) {
    return this.service.saveCustomer({ ...body, id: Number(id) });
  }

  @Delete('customers/:id')
  @RequirePerm('wholesale:customer')
  @ApiOperation({ summary: '删除批发客户（有单据时拒绝）' })
  delCustomer(@Param('id') id: string) { return this.service.deleteCustomer(Number(id)); }

  /* ---------- 选货带价 ---------- */
  @Get('products')
  @RequirePerm('wholesale:order')
  @ApiOperation({ summary: '开单选货：按客户等级给出批发价' })
  products(@Query() q: any) { return this.service.productsFor(q); }

  /* ---------- 批发订单 ---------- */
  @Get('orders')
  @RequirePerm('wholesale:order')
  @ApiOperation({ summary: '批发单分页查询' })
  orders(@Query() q: any) { return this.service.ordersPaged(q); }

  @Get('orders/:id')
  @RequirePerm('wholesale:order')
  @ApiOperation({ summary: '批发单详情' })
  orderDetail(@Param('id') id: string) { return this.service.orderDetail(Number(id)); }

  @Post('orders')
  @RequirePerm('wholesale:order')
  @ApiOperation({ summary: '开批发单（待出库，不动库存）' })
  createOrder(@Body() body: any) { return this.service.createOrder(body); }

  @Post('orders/:id/ship')
  @RequirePerm('wholesale:ship')
  @ApiOperation({ summary: '发货出库：扣库存 + 写销售出库流水' })
  ship(@Param('id') id: string) { return this.service.shipOrder(Number(id)); }

  @Post('orders/:id/cancel')
  @RequirePerm('wholesale:order')
  @ApiOperation({ summary: '作废待出库的批发单' })
  cancel(@Param('id') id: string) { return this.service.cancelOrder(Number(id)); }

  /* ---------- 一客一价：客户专属价（1.34.0） ---------- */
  @Get('customers/:id/prices')
  @RequirePerm('wholesale:customer')
  @ApiOperation({ summary: '某客户的专属价列表（含等级价对照）' })
  custPrices(@Param('id') id: string, @Query() q: any) { return this.service.customerPrices(Number(id), q); }

  @Post('customers/prices')
  @RequirePerm('wholesale:customer')
  @ApiOperation({ summary: '手工维护一条客户专属价' })
  saveCustPrice(@Body() body: any) { return this.service.saveCustomerPrice(body); }

  @Delete('customers/:id/prices/:productId')
  @RequirePerm('wholesale:customer')
  @ApiOperation({ summary: '删除客户专属价（回落到等级价）' })
  delCustPrice(@Param('id') id: string, @Param('productId') pid: string) {
    return this.service.deleteCustomerPrice(Number(id), Number(pid));
  }

  /* ---------- 客户赊账四件套：额度 / 挂账 / 还款 / 对账（1.34.0） ---------- */
  @Get('credit/overview')
  @RequirePerm('wholesale:order')
  @ApiOperation({ summary: '赊账总览：按客户列额度/应收/可用' })
  creditOverview(@Query() q: any) { return this.service.creditOverview(q); }

  @Get('credit/ledger')
  @RequirePerm('wholesale:order')
  @ApiOperation({ summary: '客户应收台账（对账单）' })
  creditLedger(@Query() q: any) { return this.service.creditLedger(q); }

  @Post('credit/repay')
  @RequirePerm('wholesale:order')
  @ApiOperation({ summary: '登记客户还款（冲减应收）' })
  createRepay(@Body() body: any) { return this.service.createRepay(body); }

  @Get('credit/repays')
  @RequirePerm('wholesale:order')
  @ApiOperation({ summary: '还款记录列表' })
  repays(@Query() q: any) { return this.service.repays(q); }

  /* ---------- 批发退货 ---------- */
  @Get('returns')
  @RequirePerm('wholesale:return')
  @ApiOperation({ summary: '批发退货单分页查询' })
  returns(@Query() q: any) { return this.service.returnsPaged(q); }

  @Get('returns/:id')
  @RequirePerm('wholesale:return')
  @ApiOperation({ summary: '批发退货单详情' })
  returnDetail(@Param('id') id: string) { return this.service.returnDetail(Number(id)); }

  @Get('orders/:id/returnable')
  @RequirePerm('wholesale:return')
  @ApiOperation({ summary: '引用原单可退明细' })
  returnable(@Param('id') id: string) { return this.service.returnable(Number(id)); }

  @Post('returns')
  @RequirePerm('wholesale:return')
  @ApiOperation({ summary: '新建退货单（引用原批发单号）' })
  createReturn(@Body() body: any) { return this.service.createReturn(body); }

  @Post('returns/:id/confirm')
  @RequirePerm('wholesale:return')
  @ApiOperation({ summary: '确认退货：回补库存' })
  confirmReturn(@Param('id') id: string) { return this.service.confirmReturn(Number(id)); }

  @Post('returns/:id/cancel')
  @RequirePerm('wholesale:return')
  @ApiOperation({ summary: '作废待确认的退货单' })
  cancelReturn(@Param('id') id: string) { return this.service.cancelReturn(Number(id)); }
}
