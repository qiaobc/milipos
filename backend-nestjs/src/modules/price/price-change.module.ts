import { Module } from '@nestjs/common';
import { PriceChangeController } from './price-change.controller';
import { PriceChangeService } from './price-change.service';

@Module({
  controllers: [PriceChangeController],
  providers: [PriceChangeService],
  exports: [PriceChangeService],
})
export class PriceChangeModule {}
