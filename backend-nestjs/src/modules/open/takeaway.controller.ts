/**
 * 外卖收单接口（开放接口第二步）：平台把订单推到我们系统里。
 *
 * 路径：POST /api/open/v1/takeaway/orders
 * 鉴权：OpenGuard 应用签名（和方法/路径/时间戳/随机串/报文摘要一起签，报文摘要就是这条 JSON 的 SHA256）
 * 能力：order.write（后台勾了「外卖收单」才有，默认不勾）
 *
 * 为什么门店不用 query 的 storeId：外卖单的门店是平台按我们发的门店编码推来的，
 * 写在报文里，所以这里用 @OpenStoreFromBody 跳过 query 门店口径，由 service 按 storeCode 定店并校验授权范围。
 *
 * 关键表：见 takeaway.service.ts（open_takeaway_order / open_takeaway_item_map / sales_order）。
 */
import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { OpenGuard } from './open.guard';
import { OpenApi, OpenStoreFromBody } from './open.decorator';
import { TakeawayService } from './takeaway.service';

@ApiTags('开放接口')
@Controller('open/v1')
@UseGuards(OpenGuard)
export class TakeawayOpenController {
  constructor(private readonly takeaway: TakeawayService) {}

  /** 收单：平台推一单过来，成功回本地单号；失败在 msg 里说清原因（菜品对不上会列出是哪几个） */
  @Post('takeaway/orders')
  @OpenApi('order.write')
  @OpenStoreFromBody()
  @ApiOperation({ summary: '开放接口：外卖收单（平台代收，按商品实收金额入账）' })
  async receive(@Body() body: any, @Req() req: any) {
    // app_id 从签名头取：这是平台身份，落接单记录时要用它区分是谁推的
    const appId = String(req?.headers?.['x-open-app'] || '').trim();
    return this.takeaway.receive(appId, body);
  }
}
