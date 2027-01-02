import { Module } from '@nestjs/common';
import { PosCompatController } from './pos-compat.controller';
import { PosUpgradeController } from './pos-upgrade.controller';
import { PosCompatService } from './pos-compat.service';
import { OrderModule } from '../order/order.module';
import { RefundModule } from '../refund/refund.module';
import { PromotionModule } from '../promotion/promotion.module';
import { BizScopeModule } from '../bizscope/bizscope.module';
import { CashierLogModule } from '../cashier-log/cashier-log.module';

@Module({
  imports: [OrderModule, RefundModule, PromotionModule, BizScopeModule, CashierLogModule],
  controllers: [PosCompatController, PosUpgradeController],
  providers: [PosCompatService],
})
export class PosCompatModule {}
