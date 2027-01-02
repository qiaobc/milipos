import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { StoreCashService } from './storecash.service';

/**
 * 现金侧单据接口：门店存款单、门店收支单、总收对账。
 *
 * 权限（1.51.0 拆分）：整类保留 finance:ledger 做「录入 / 查看」；
 * 审核类动作（审核、反审核）挂 finance:cash:audit，作废挂 finance:cash:void。
 * 方法级注解会覆盖类级（PermGuard 用 getAllAndOverride），所以这里挂新码就是收紧。
 * 注意「新建时勾同时审核」走的是 service 内部 auditXxx，不经控制器注解，
 * 所以 service 里也各加了一道 requirePerm，两条路都堵上。
 */
@ApiTags('财务中心 · 门店现金（存款单 / 收支单 / 总收对账）')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@RequirePerm('finance:ledger')
@Controller()
export class StoreCashController {
  constructor(private service: StoreCashService) {}

  // ---------------- 门店存款单 ----------------

  @Get('storecash/deposits')
  @ApiOperation({ summary: '存款单列表' })
  deposits(@Query() q: any) { return this.service.listDeposits(q ?? {}); }

  @Get('storecash/deposits/:id')
  @ApiOperation({ summary: '存款单详情' })
  deposit(@Param('id') id: string) { return this.service.depositDetail(Number(id)); }

  @Post('storecash/deposits')
  @ApiOperation({ summary: '新建/修改存款单（confirm=1 直接审核过账）' })
  saveDeposit(@Body() body: any) { return this.service.saveDeposit(body ?? {}); }

  @Post('storecash/deposits/:id/audit')
  @RequirePerm('finance:cash:audit')
  @ApiOperation({ summary: '审核存款单（现金出、银行进）' })
  auditDeposit(@Param('id') id: string) { return this.service.auditDeposit(Number(id)); }

  @Post('storecash/deposits/:id/cancel')
  @RequirePerm('finance:cash:audit')
  @ApiOperation({ summary: '反审核存款单（红冲账务流水）' })
  cancelDeposit(@Param('id') id: string) { return this.service.cancelDeposit(Number(id)); }

  @Post('storecash/deposits/:id/void')
  @RequirePerm('finance:cash:void')
  @ApiOperation({ summary: '作废存款单（仅待审核）' })
  voidDeposit(@Param('id') id: string) { return this.service.voidDeposit(Number(id)); }

  // ---------------- 门店收支单 ----------------

  @Get('storecash/bills')
  @ApiOperation({ summary: '收支单列表（billType 1 收入 2 支出）' })
  bills(@Query() q: any) { return this.service.listBills(q ?? {}); }

  @Get('storecash/bills/:id')
  @ApiOperation({ summary: '收支单详情' })
  bill(@Param('id') id: string) { return this.service.billDetail(Number(id)); }

  @Post('storecash/bills')
  @ApiOperation({ summary: '新建/修改收支单（confirm=1 直接审核过账）' })
  saveBill(@Body() body: any) { return this.service.saveBill(body ?? {}); }

  @Post('storecash/bills/:id/audit')
  @RequirePerm('finance:cash:audit')
  @ApiOperation({ summary: '审核收支单' })
  auditBill(@Param('id') id: string) { return this.service.auditBill(Number(id)); }

  @Post('storecash/bills/:id/cancel')
  @RequirePerm('finance:cash:audit')
  @ApiOperation({ summary: '反审核收支单（红冲账务流水）' })
  cancelBill(@Param('id') id: string) { return this.service.cancelBill(Number(id)); }

  @Post('storecash/bills/:id/void')
  @RequirePerm('finance:cash:void')
  @ApiOperation({ summary: '作废收支单（仅待审核）' })
  voidBill(@Param('id') id: string) { return this.service.voidBill(Number(id)); }

  // ---------------- 总收对账 ----------------

  @Get('storecash/reconcile')
  @ApiOperation({ summary: '总收对账（按日：应存现金 vs 已存现金）' })
  reconcile(@Query() q: any) { return this.service.reconcile(q ?? {}); }
}
