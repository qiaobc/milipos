import { Module, forwardRef } from '@nestjs/common';
import { RefundService } from './refund.service';
import { RefundController } from './refund.controller';
import { PaymentModule } from '../payment/payment.module';
import { SystemModule } from '../system/system.module';
import { FinModule } from '../fin/fin.module';
// 1.46.1：退货入库要回补批次账（BatchService 在 SupplyModule 里 exports）
import { SupplyModule } from '../supply/supply.module';

@Module({
  imports: [forwardRef(() => PaymentModule), SystemModule, FinModule, SupplyModule],
  controllers: [RefundController],
  providers: [RefundService],
  exports: [RefundService],
})
export class RefundModule {}
