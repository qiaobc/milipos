/**
 * 开放接口模块。
 *
 * 一个模块、两套鉴权，别混：
 *   OpenController          /api/open/v1/*       → OpenGuard（app 签名，给第三方）
 *   TakeawayOpenController  /api/open/v1/takeaway/* → 同上（外卖收单，会真的开单收款）
 *   OpenAdminController     /api/open-admin/*    → JwtGuard + system:config（给自己人）
 *
 * 为什么直接 import 五个业务模块而不是各自重写查询：
 * 商品/库存/订单/会员/门店的查询与门店权限校验已经在那边跑熟了，
 * 这里只借用它们的 service，口径永远只有一份。
 * 外卖收单还要用 PaymentModule（平台代收要落一笔实收，订单才不会挂在待支付）。
 *
 * 关键表：open_app、open_call_log、open_takeaway_order、open_takeaway_item_map
 *        （建表在 infra/schema-registry.ts，启动自动补）。
 */
import { Module } from '@nestjs/common';
import { ProductModule } from '../product/product.module';
import { SupplyModule } from '../supply/supply.module';
import { OrderModule } from '../order/order.module';
import { MemberModule } from '../member/member.module';
import { OrganizationModule } from '../organization/organization.module';
import { PaymentModule } from '../payment/payment.module';
import { OpenController } from './open.controller';
import { TakeawayOpenController } from './takeaway.controller';
import { OpenAdminController } from './open-admin.controller';
import { OpenService } from './open.service';
import { OpenGuard } from './open.guard';
import { TakeawayService } from './takeaway.service';

@Module({
  imports: [ProductModule, SupplyModule, OrderModule, MemberModule, OrganizationModule, PaymentModule],
  controllers: [OpenController, TakeawayOpenController, OpenAdminController],
  // OpenGuard 放进 providers：@UseGuards(OpenGuard) 时由容器实例化，才能注入 OpenService
  providers: [OpenService, OpenGuard, TakeawayService],
})
export class OpenModule {}
