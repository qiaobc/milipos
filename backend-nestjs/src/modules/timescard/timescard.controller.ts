import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { TimesCardService } from './timescard.service';

@ApiTags('会员 · 次卡')
@ApiBearerAuth()
@UseGuards(JwtGuard)
// 收银员也要卖卡/核销，所以类级只要求次卡基础权限；模板与参数维护在方法上收紧
@RequirePerm('member:timescard:view', 'member:timescard:sale', 'member:timescard:verify')
@Controller()
export class TimesCardController {
  constructor(private service: TimesCardService) {}

  // ---------- 参数 ----------
  @Get('timescard/configs')
  @ApiOperation({ summary: '次卡参数' })
  configs() { return this.service.configs(); }

  @Put('timescard/configs')
  @RequirePerm('member:timescard:manage')
  @ApiOperation({ summary: '保存次卡参数' })
  saveConfigs(@Body() body: any) { return this.service.saveConfigs(body); }

  // ---------- 模板 ----------
  @Get('timescard/templates')
  @ApiOperation({ summary: '次卡模板分页' })
  templates(@Query() q: any) { return this.service.templateList(q); }

  @Get('timescard/templates/saleable')  @ApiOperation({ summary: '当前门店/会员可售卡种' })
  saleable(@Query('memberId') memberId: string) { return this.service.saleable(Number(memberId)); }

  @Get('timescard/templates/:id')
  @ApiOperation({ summary: '次卡模板详情' })
  template(@Param('id') id: string) { return this.service.templateDetail(Number(id)); }

  @Get('timescard/products')
  @ApiOperation({ summary: '可选服务项目（不管理库存的商品）' })
  products(@Query('keyword') keyword?: string) { return this.service.serviceProducts(keyword); }

  @Get('timescard/card-products')
  @ApiOperation({ summary: '卡商品与模板对照表（收银台卖卡用）' })
  cardProducts() { return this.service.cardProducts(); }

  @Post('timescard/templates')
  @RequirePerm('member:timescard:manage')
  @ApiOperation({ summary: '新增次卡模板' })
  addTemplate(@Body() body: any) { return this.service.templateSave(body); }

  @Put('timescard/templates/:id')
  @RequirePerm('member:timescard:manage')
  @ApiOperation({ summary: '修改次卡模板' })
  editTemplate(@Param('id') id: string, @Body() body: any) { return this.service.templateSave(body, Number(id)); }

  @Post('timescard/templates/:id/copy')
  @RequirePerm('member:timescard:manage')
  @ApiOperation({ summary: '复制次卡模板' })
  copyTemplate(@Param('id') id: string) { return this.service.templateCopy(Number(id)); }

  @Put('timescard/templates/:id/status')
  @RequirePerm('member:timescard:manage')
  @ApiOperation({ summary: '启用/停用次卡模板' })
  templateStatus(@Param('id') id: string, @Body() body: any) { return this.service.templateStatus(Number(id), Number(body?.status)); }

  @Delete('timescard/templates/:id')
  @RequirePerm('member:timescard:manage')
  @ApiOperation({ summary: '删除次卡模板（已售出则禁止）' })
  removeTemplate(@Param('id') id: string) { return this.service.templateDelete(Number(id)); }

  // ---------- 发卡 ----------
  @Post('timescard/issue')
  @RequirePerm('member:timescard:sale')
  @ApiOperation({ summary: '发卡（收银台售卡/后台赠送）' })
  issue(@Body() body: any) { return this.service.issue(body); }

  // ---------- 会员次卡 ----------
  @Get('timescard/cards')
  @ApiOperation({ summary: '会员次卡分页' })
  cards(@Query() q: any) { return this.service.list(q); }

  @Get('timescard/cards/expiring')
  @ApiOperation({ summary: '即将到期的次卡' })
  expiring(@Query('days') days?: string) { return this.service.expiring(days ? Number(days) : 7); }

  @Get('timescard/cards/:id')
  @ApiOperation({ summary: '次卡详情（项目/核销/流水）' })
  card(@Param('id') id: string) { return this.service.detail(Number(id)); }

  @Get('timescard/member/:memberId/cards')
  @ApiOperation({ summary: '会员持有的次卡' })
  memberCards(@Param('memberId') memberId: string) { return this.service.memberCards(Number(memberId)); }

  @Get('timescard/member/:memberId/available')
  @ApiOperation({ summary: '收银台可用卡（含不可用原因）' })
  available(@Param('memberId') memberId: string, @Query('productId') productId?: string) {
    return this.service.available(Number(memberId), productId ? Number(productId) : 0);
  }

  // ---------- 核销 ----------
  @Post('timescard/verify')
  @RequirePerm('member:timescard:verify')
  @ApiOperation({ summary: '核销次卡' })
  verify(@Body() body: any) { return this.service.verify(body); }

  @Post('timescard/verify/:id/reverse')
  @RequirePerm('member:timescard:reverse')
  @ApiOperation({ summary: '撤销核销（冲正，不删原单）' })
  reverse(@Param('id') id: string, @Body() body: any) { return this.service.reverseVerify(Number(id), body?.reason); }

  // ---------- 其它操作 ----------
  @Post('timescard/cards/:id/adjust')
  @RequirePerm('member:timescard:adjust')
  @ApiOperation({ summary: '调整次数' })
  adjust(@Param('id') id: string, @Body() body: any) {
    return this.service.adjust(Number(id), Number(body?.delta), body?.reason, body?.productId ? Number(body.productId) : undefined);
  }

  @Post('timescard/cards/:id/delay')
  @RequirePerm('member:timescard:delay')
  @ApiOperation({ summary: '延期' })
  delay(@Param('id') id: string, @Body() body: any) { return this.service.delay(Number(id), Number(body?.days), body?.reason); }

  @Post('timescard/cards/:id/freeze')
  @RequirePerm('member:timescard:freeze')
  @ApiOperation({ summary: '冻结次卡' })
  freeze(@Param('id') id: string, @Body() body: any) { return this.service.freeze(Number(id), body?.reason); }

  @Post('timescard/cards/:id/unfreeze')
  @RequirePerm('member:timescard:freeze')
  @ApiOperation({ summary: '解冻次卡' })
  unfreeze(@Param('id') id: string) { return this.service.unfreeze(Number(id)); }
}
