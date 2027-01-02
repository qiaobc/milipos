import { Module } from '@nestjs/common';
import { WholesaleController } from './wholesale.controller';
import { WholesaleService } from './wholesale.service';
import { SupplyModule } from '../supply/supply.module';
import { SequenceService } from '../../infra/sequence';

@Module({
  imports: [SupplyModule],
  controllers: [WholesaleController],
  providers: [WholesaleService, SequenceService],
  exports: [WholesaleService],
})
export class WholesaleModule {}
