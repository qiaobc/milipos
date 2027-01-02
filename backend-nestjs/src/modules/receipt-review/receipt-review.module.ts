import { Module } from '@nestjs/common';
import { ReceiptReviewController } from './receipt-review.controller';
import { ReceiptReviewPublicController } from './receipt-review.public.controller';
import { ReceiptReviewService } from './receipt-review.service';

@Module({
  controllers: [ReceiptReviewController, ReceiptReviewPublicController],
  providers: [ReceiptReviewService],
  exports: [ReceiptReviewService],
})
export class ReceiptReviewModule {}
