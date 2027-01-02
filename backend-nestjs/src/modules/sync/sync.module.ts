import { Module } from '@nestjs/common';
import { SyncService } from './sync.service';
import { SyncController } from './sync.controller';
import { SupplyModule } from '../supply/supply.module';
import { FinModule } from '../fin/fin.module';

/**
 * 离线单同步模块。
 * 1.33.0 起注入 FinModule：离线单落库后要按同一套分录记进账务流水，
 * 否则账务中心天然比销售报表少一笔，只能靠人手工 /fin/rebuild 回填。
 */
@Module({
  imports: [SupplyModule, FinModule],
  controllers: [SyncController],
  providers: [SyncService],
  exports: [SyncService],
})
export class SyncModule {}
