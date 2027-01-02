import { Module } from '@nestjs/common';
import { PaymentService } from './payment.service';
import { PaymentController } from './payment.controller';
import { PaymentNotifyController } from './payment.notify.controller';
/** 1.36.1：支付挂起的后台自动核对定时器（查通道 → 补记账 / 写清没收到钱的原因） */
import { PaymentReconcileService } from './payment-reconcile.service';
/** 1.36.3：支付通道配置自检（网关类通道的商户号/密钥/回调地址缺项在启动时告警） */
import { PaymentConfigCheckService } from './payment-config-check.service';
import { ChannelFactory } from './channel.factory';
import { CashChannel } from './channels/cash.channel';
import { JucaiChannel } from './channels/jucai.channel';
import { CongmingChannel } from './channels/congming.channel';
import { TaimiChannel } from './channels/taimi.channel';
import { JingyoumiChannel } from './channels/jingyoumi.channel';
import { OrganizationModule } from '../organization/organization.module';
import { SupplyModule } from '../supply/supply.module';
import { PointsModule } from '../points/points.module';
import { TaimiModule } from '../taimi/taimi.module';
/** 账务中心：收款成功后记资金流水（FinModule 只依赖 DbService，不会和支付模块互相依赖） */
import { FinModule } from '../fin/fin.module';

@Module({
  imports: [OrganizationModule, SupplyModule, PointsModule, TaimiModule, FinModule],
  controllers: [PaymentController, PaymentNotifyController],
  providers: [PaymentService, PaymentReconcileService, PaymentConfigCheckService, ChannelFactory, CashChannel, JucaiChannel, CongmingChannel, TaimiChannel, JingyoumiChannel],
  exports: [PaymentService, ChannelFactory],
})
export class PaymentModule {}

