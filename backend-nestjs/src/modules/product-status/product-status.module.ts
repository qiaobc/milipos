import { Module } from '@nestjs/common';
import { ProductStatusController } from './product-status.controller';
import { ProductStatusService } from './product-status.service';

@Module({
  controllers: [ProductStatusController],
  providers: [ProductStatusService],
  exports: [ProductStatusService],
})
export class ProductStatusModule {}
