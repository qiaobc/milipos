import { Module } from '@nestjs/common';
import { PaymentModule } from '../payment/payment.module';
import { FusionConfigService } from './fusion-config.service';
import { FusionPosService } from './fusion-pos.service';
import { FusionPosOpenController } from './fusion-pos.open.controller';
import { FusionPosAdminController } from './fusion-pos.admin.controller';

/** 融合POS（新萤火虫）：独立模块，与旧聪明付通道隔离 */
@Module({
  imports: [PaymentModule],
  controllers: [FusionPosOpenController, FusionPosAdminController],
  providers: [FusionConfigService, FusionPosService],
  exports: [FusionPosService],
})
export class FusionPosModule {}
