import { Module } from '@nestjs/common';
import { PromotionController } from './promotion.controller';
import { PromotionService } from './promotion.service';
import { PromotionPricingService } from './promotion-pricing.service';

@Module({
  controllers: [PromotionController],
  providers: [PromotionService, PromotionPricingService],
  exports: [PromotionService, PromotionPricingService],
})
export class PromotionModule {}
