/**
 * 配送/调拨模块装配。
 * 1.46.1 起调拨出库/入库都要同步批次账，所以引入 SupplyModule 拿 BatchService（它在那边 exports）。
 */
import { Module } from '@nestjs/common';
import { DistributionController } from './distribution.controller';
import { DistributionService } from './distribution.service';
import { ReplenishService } from './replenish.service';
import { SupplyModule } from '../supply/supply.module';

@Module({
  imports: [SupplyModule],
  controllers: [DistributionController],
  providers: [DistributionService, ReplenishService],
  exports: [DistributionService, ReplenishService],
})
export class DistributionModule {}
