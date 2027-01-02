import { Module } from '@nestjs/common';
import { CashierLogController } from './cashier-log.controller';
import { CashierLogService } from './cashier-log.service';

@Module({
  controllers: [CashierLogController],
  providers: [CashierLogService],
  exports: [CashierLogService],
})
export class CashierLogModule {}
