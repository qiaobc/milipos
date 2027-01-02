import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { DistributionService } from './distribution.service';
import { ReplenishService } from './replenish.service';

/**
 * 连锁配送接口：总部对门店的配送单、门店间调拨、配送差异核对、门店要货。
 * 要货相关的参数/建议/节假日提醒也挂在这里（转交 ReplenishService）。
 */
@ApiTags('连锁配送 · 调拨与要货')
@ApiBearerAuth()
@UseGuards(JwtGuard)
// 配送/调拨/要货属后台作业，收银员账号不持有这些权限
@RequirePerm('distribution:transfer', 'distribution:deliver', 'distribution:diff', 'distribution:request')
@Controller()
export class DistributionController {
  constructor(private service: DistributionService, private rp: ReplenishService) {}

  // ---------- 基础数据 ----------

  @Get('distribution/warehouses')
  @ApiOperation({ summary: '可选仓库列表（按门店分组，含主仓标记）' })
  warehouses(@Query('storeId') storeId?: string) {
    return this.service.warehouseOptions(storeId ? Number(storeId) : undefined);
  }

  @Get('distribution/in-transit')
  @ApiOperation({ summary: '门店在途库存汇总（已发货未收货）' })
  inTransit() { return this.service.inTransitSummary(); }

  // ---------- 配送单 / 调拨单 ----------

  @Get('distributions')
  @ApiOperation({ summary: '配送/调拨单列表（type 1配送 2调拨；支持单号/状态/调出调入/日期检索）' })
  list(@Query() q: any) {
    return this.service.listDistributions({
      type: q.type ? Number(q.type) : undefined,
      status: q.status ? Number(q.status) : undefined,
      keyword: q.keyword,
      distributionNo: q.distributionNo,
      fromStoreId: q.fromStoreId ? Number(q.fromStoreId) : undefined,
      toStoreId: q.toStoreId ? Number(q.toStoreId) : undefined,
      dateFrom: q.dateFrom, dateTo: q.dateTo,
      page: q.page ? Number(q.page) : 1,
      size: q.size ? Number(q.size) : 20,
    });
  }

  @Get('distributions/:id')
  @ApiOperation({ summary: '配送/调拨单详情' })
  detail(@Param('id') id: string) { return this.service.distributionDetail(Number(id)); }

  @RequirePerm('distribution:deliver', 'distribution:transfer')
  @Post('distributions')
  @ApiOperation({ summary: '新建配送单/调拨单（同门店=仓间调拨，跨门店=待发货）' })
  create(@Body() body: any) { return this.service.createDistribution(body); }

  // 2026-12-27（1.34.5）：配送价调整。直营内部配送默认按成本价结算，要按内部结算价走时
  // 在「待发货」状态改明细配送价，发货后不允许改（发货已按成本扣库、门店按实收挂账）。
  @RequirePerm('distribution:deliver', 'distribution:transfer')
  @Post('distributions/:id/items/price')
  @ApiOperation({ summary: '改配送价（仅待发货，body: { items: [{ itemId, price }] }）' })
  updateItemPrice(@Param('id') id: string, @Body() body: any) {
    return this.service.updateItemPrices(Number(id), body ?? {});
  }

  @RequirePerm('distribution:deliver', 'distribution:transfer')
  @Post('distributions/:id/ship')
  @ApiOperation({ summary: '发货（扣调出仓，转在途）' })
  ship(@Param('id') id: string) { return this.service.ship(Number(id)); }

  @RequirePerm('distribution:deliver', 'distribution:transfer')
  @Post('distributions/:id/receive')
  @ApiOperation({ summary: '收货（入调入仓，支持差异）' })
  receive(@Param('id') id: string, @Body() body: any) {
    return this.service.receive(Number(id), body ?? {});
  }

  // 2026-12-27（1.33.0）：差异结案。以前收完货出现差异只把单子置成「有差异」，
  // 没有任何处理入口，调出仓少货、调入仓没收，差额永远悬着。
  @RequirePerm('distribution:diff')
  @Post('distributions/:id/resolve-diff')
  @ApiOperation({ summary: '配送差异结案（action=loss 确认损耗 / receive 差异补收）' })
  resolveDiff(@Param('id') id: string, @Body() body: any) {
    return this.service.resolveDifference(Number(id), body ?? {});
  }

  @RequirePerm('distribution:deliver', 'distribution:transfer')
  @Delete('distributions/:id')
  @ApiOperation({ summary: '删除单据（仅待发货）' })
  remove(@Param('id') id: string) { return this.service.deleteDistribution(Number(id)); }

  @Get('distribution-diffs')
  @ApiOperation({ summary: '配送差异明细（单号/类型/收货门店/日期/商品检索）' })
  diffs(@Query() q: any) {
    return this.service.listDifferences(q, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
  }

  // ---------- 门店要货申请 ----------

  @Get('distribution-requests')
  @ApiOperation({ summary: '门店要货申请单列表（状态/单号/门店/日期检索）' })
  requests(@Query() q: any) {
    return this.service.listRequests({
      status: q.status ? Number(q.status) : undefined, keyword: q.keyword,
      requestNo: q.requestNo, storeId: q.storeId ? Number(q.storeId) : undefined,
      dateFrom: q.dateFrom, dateTo: q.dateTo,
      page: q.page ? Number(q.page) : 1, size: q.size ? Number(q.size) : 20,
    });
  }

  @Get('distribution-requests/:id')
  @ApiOperation({ summary: '要货申请单详情' })
  requestDetail(@Param('id') id: string) { return this.service.requestDetail(Number(id)); }

  @RequirePerm('distribution:request')
  @Post('distribution-requests')
  @ApiOperation({ summary: '门店提交要货申请' })
  createRequest(@Body() body: any) { return this.service.createRequest(body); }

  @RequirePerm('distribution:request')
  @Post('distribution-requests/:id/submit')
  @ApiOperation({ summary: '提交要货草稿（校验要货资格与时段）' })
  submitRequest(@Param('id') id: string) { return this.service.submitRequest(Number(id)); }

  @RequirePerm('distribution:request')
  @Post('distribution-requests/:id/audit')
  @ApiOperation({ summary: '总部审核要货申请（生成配送单）' })
  auditRequest(@Param('id') id: string, @Body() body: any) {
    return this.service.auditRequest(Number(id), body ?? {});
  }

  @RequirePerm('distribution:request')
  @Post('distribution-requests/:id/cancel')
  @ApiOperation({ summary: '取消要货申请' })
  cancelRequest(@Param('id') id: string) { return this.service.cancelRequest(Number(id)); }

  // ---------- 门店要货 · 销量驱动建议（1.23.0） ----------

  @Get('replenish/settings')
  @ApiOperation({ summary: '门店要货参数（要货周期/到货延迟/安全天数/覆盖天数）' })
  rpSettings(@Query('storeId') storeId?: string) {
    return this.rp.settings(storeId ? Number(storeId) : undefined);
  }

  @RequirePerm('distribution:request')
  @Post('replenish/settings')
  @ApiOperation({ summary: '保存门店要货参数（门店自己可改，默认 7+1+2）' })
  rpSaveSettings(@Body() body: any) {
    const storeId = body?.storeId ? Number(body.storeId) : undefined;
    return this.rp.saveSettings(storeId as number, body ?? {});
  }

  @Get('replenish/suggest')
  @ApiOperation({ summary: '按销量算建议补货量（近 N 天净销量 × 覆盖天数 × 节日系数 − 库存 − 在途）' })
  rpSuggest(@Query() q: any) {
    return this.rp.suggest(q.storeId ? Number(q.storeId) : undefined, {
      days: q.days ? Number(q.days) : 28,
      keyword: q.keyword,
      categoryId: q.categoryId ? Number(q.categoryId) : 0,
      onlySuggest: q.onlySuggest,
    });
  }

  @Get('replenish/frequent')
  @ApiOperation({ summary: '常购清单（近 90 天要过的商品，按最近要货排序）' })
  rpFrequent(@Query() q: any) {
    return this.rp.frequent(q.storeId ? Number(q.storeId) : undefined, q.limit ? Number(q.limit) : 100);
  }

  @Get('replenish/reminders')
  @ApiOperation({ summary: '节假日备货提醒（备货期横幅 + 节后复盘）' })
  rpReminders(@Query() q: any) {
    return this.rp.reminders(q.storeId ? Number(q.storeId) : undefined);
  }

  // ---------- 节日档案（1.23.0） ----------

  @Get('holidays')
  @ApiOperation({ summary: '节日档案列表（含备货期/档期中/已结束判定）' })
  holidays(@Query('year') year?: string) {
    return this.rp.listHolidays(year ? Number(year) : undefined);
  }

  @RequirePerm('distribution:request')
  @Post('holidays')
  @ApiOperation({ summary: '新增/编辑节日（档期、提前天数、系数、适用分类）' })
  saveHoliday(@Body() body: any) { return this.rp.saveHoliday(body ?? {}); }

  @RequirePerm('distribution:request')
  @Delete('holidays/:id')
  @ApiOperation({ summary: '删除节日档案' })
  removeHoliday(@Param('id') id: string) { return this.rp.deleteHoliday(Number(id)); }
}
