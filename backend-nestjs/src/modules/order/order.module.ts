import { Module, forwardRef } from '@nestjs/common';
import { OrderService } from './order.service';
import { OrderController } from './order.controller';
import { PaymentModule } from '../payment/payment.module';
import { SystemModule } from '../system/system.module';
import { PromotionModule } from '../promotion/promotion.module';
import { CouponModule } from '../coupon/coupon.module';
import { PointsModule } from '../points/points.module';

@Module({
  imports: [forwardRef(() => PaymentModule), SystemModule, PromotionModule, CouponModule, PointsModule],
  controllers: [OrderController],
  providers: [OrderService],
  exports: [OrderService],
})
export class OrderModule {}
