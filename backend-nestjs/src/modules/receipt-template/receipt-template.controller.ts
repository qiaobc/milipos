import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { ReceiptTemplateService } from './receipt-template.service';

@ApiTags('小票模板')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@RequirePerm('receipt:template', 'receipt:template:edit')
@Controller()
export class ReceiptTemplateController {
  constructor(private service: ReceiptTemplateService) {}

  @Get('receipt-templates')
  @ApiOperation({ summary: '小票模板列表（内置 + 本店）' })
  list() { return this.service.list(); }

  /** 收银台同步入口：Windows / Web / 安卓 都读这一个 */
  @Get('pos/ticket-templates')
  @RequirePerm('pos:cashier') // 收银端取小票模板，收银员必须能读
  @ApiOperation({ summary: '收银台小票模板下发' })
  posList() { return this.service.posList(); }

  /** 小票二维码用途：电子小票 / 评价系统 / 关闭（店长自选） */
  @Get('receipt-templates/qr-config/setting')
  @RequirePerm('pos:cashier', 'receipt:template') // 收银端要按配置决定小票印什么码
  @ApiOperation({ summary: '小票二维码用途配置' })
  qrConfig() { return this.service.qrConfig(); }

  @RequirePerm('receipt:template:edit')
  @Put('receipt-templates/qr-config/setting')
  @ApiOperation({ summary: '保存小票二维码用途配置' })
  setQrConfig(@Body() body: any) { return this.service.setQrConfig(body); }

  /** 门店信息（票面底部的地址/电话/营业时间/服务热线）：地址电话取门店档案，营业时间与热线门店自填 */
  @Get('receipt-templates/store-config/setting')
  @RequirePerm('pos:cashier', 'receipt:template')
  @ApiOperation({ summary: '小票门店信息配置' })
  storeConfig() { return this.service.storeConfig(); }

  @RequirePerm('receipt:template:edit')
  @Put('receipt-templates/store-config/setting')
  @ApiOperation({ summary: '保存小票门店信息（营业时间 / 服务热线）' })
  setStoreConfig(@Body() body: any) { return this.service.setStoreConfig(body); }


  @Get('receipt-templates/:key')
  @ApiOperation({ summary: '小票模板详情（key：b:9001 / d:12）' })
  detail(@Param('key') key: string) { return this.service.detail(key); }

  @RequirePerm('receipt:template:edit')
  @Post('receipt-templates')
  @ApiOperation({ summary: '新建小票模板（复制内置模板）' })
  create(@Body() body: any) { return this.service.create(body); }

  @RequirePerm('receipt:template:edit')
  @Put('receipt-templates/:key')
  @ApiOperation({ summary: '保存小票模板' })
  update(@Param('key') key: string, @Body() body: any) { return this.service.update(key, body); }

  @RequirePerm('receipt:template:edit')
  @Delete('receipt-templates/:key')
  @ApiOperation({ summary: '删除小票模板' })
  remove(@Param('key') key: string) { return this.service.remove(key); }

  @RequirePerm('receipt:template:edit')
  @Post('receipt-templates/:key/default')
  @ApiOperation({ summary: '设为默认小票模板' })
  setDefault(@Param('key') key: string) { return this.service.setDefault(key); }
}
