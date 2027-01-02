import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { SettlementService } from './settlement.service';

@ApiTags('结算管理 · 往来账与结算单')
@ApiBearerAuth()
@UseGuards(JwtGuard)
// 往来账/结算单属财务作业，收银员账号不持有这些权限
@RequirePerm('settlement:ledger', 'settlement:supplier', 'settlement:store')
@Controller()
export class SettlementController {
  constructor(private service: SettlementService) {}

  @Get('settle/ledger')
  @ApiOperation({ summary: '往来账明细' })
  ledger(@Query('partyType') partyType?: string, @Query('partyId') partyId?: string,
         @Query('keyword') keyword?: string, @Query('startDate') startDate?: string,
         @Query('endDate') endDate?: string, @Query('page') page?: string, @Query('size') size?: string,
         @Query('allStores') allStores?: string) {
    return this.service.listLedger({
      partyType: partyType ? Number(partyType) : undefined,
      partyId: partyId ? Number(partyId) : undefined,
      keyword, startDate, endDate,
      page: page ? Number(page) : 1, size: size ? Number(size) : 20,
      allStores: allStores === 'true' || allStores === '1',
    });
  }

  @Get('settle/balances')
  @ApiOperation({ summary: '往来单位余额汇总' })
  balances(@Query('partyType') partyType?: string, @Query('allStores') allStores?: string) {
    return this.service.listBalances(
      partyType ? Number(partyType) : undefined,
      allStores === 'true' || allStores === '1',
    );
  }

  @Get('settle/statements')
  @ApiOperation({ summary: '结算单列表（partyType 1供应商 2门店）' })
  statements(@Query('partyType') partyType?: string, @Query('status') status?: string,
             @Query('keyword') keyword?: string, @Query('page') page?: string, @Query('size') size?: string,
             @Query('allStores') allStores?: string) {
    return this.service.listStatements({
      partyType: partyType ? Number(partyType) : undefined,
      status: status ? Number(status) : undefined,
      keyword, page: page ? Number(page) : 1, size: size ? Number(size) : 20,
      allStores: allStores === 'true' || allStores === '1',
    });
  }

  @Get('settle/statements/:id')
  @ApiOperation({ summary: '结算单详情' })
  statementDetail(@Param('id') id: string) { return this.service.statementDetail(Number(id)); }

  @RequirePerm('settlement:supplier', 'settlement:store')
  @Post('settle/statements')
  @ApiOperation({ summary: '生成结算单（confirm=false 仅预览）' })
  createStatement(@Body() body: any) { return this.service.createStatement(body ?? {}); }

  @RequirePerm('settlement:supplier', 'settlement:store')
  @Post('settle/statements/:id/settle')
  @ApiOperation({ summary: '确认结算（写付款流水，余额归零）' })
  settleStatement(@Param('id') id: string, @Body() body: any) {
    return this.service.settleStatement(Number(id), body ?? {});
  }
}
