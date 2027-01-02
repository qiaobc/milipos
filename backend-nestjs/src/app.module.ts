import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { ResponseInterceptor } from './common/response.interceptor';
import { AuthMiddleware } from './common/auth.middleware';
import { PermGuard } from './auth/perm.guard';
import { HealthModule } from './common/health.module';
import { CoreModule } from './infra/core.module';
import { AuthModule } from './auth/auth.module';
import { ProductModule } from './modules/product/product.module';
import { ProductStatusModule } from './modules/product-status/product-status.module';
import { BizScopeModule } from './modules/bizscope/bizscope.module';
import { DataIoModule } from './modules/data-io/data-io.module';
import { MemberModule } from './modules/member/member.module';
import { GiftCardModule } from './modules/gift-card/gift-card.module';
import { ProductTransferModule } from './modules/product-transfer/product-transfer.module';
import { PaymentModule } from './modules/payment/payment.module';
import { OrderModule } from './modules/order/order.module';
import { RefundModule } from './modules/refund/refund.module';
import { SyncModule } from './modules/sync/sync.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { SupplyModule } from './modules/supply/supply.module';
import { ArchiveModule } from './modules/archive/archive.module';
import { TimesCardModule } from './modules/timescard/timescard.module';
import { SettingsModule } from './modules/settings/settings.module';
import { OrganizationModule } from './modules/organization/organization.module';
import { DistributionModule } from './modules/distribution/distribution.module';
import { SettlementModule } from './modules/settlement/settlement.module';
import { SystemModule } from './modules/system/system.module';
import { PosCompatModule } from './modules/pos-compat/pos-compat.module';
import { MemberCompatModule } from './modules/member-compat/member-compat.module';
import { PromotionModule } from './modules/promotion/promotion.module';
import { ReportModule } from './modules/report/report.module';
import { WholesaleModule } from './modules/wholesale/wholesale.module';
import { ShiftModule } from './modules/shift/shift.module';
import { AnalysisModule } from './modules/analysis/analysis.module';
import { PrintTemplateModule } from './modules/print-template/print-template.module';
import { CouponModule } from './modules/coupon/coupon.module';
import { PointsModule } from './modules/points/points.module';
import { PriceChangeModule } from './modules/price/price-change.module';
import { TaimiModule } from './modules/taimi/taimi.module';
import { UploadModule } from './modules/upload/upload.module';
import { ProcessModule } from './modules/process/process.module';
import { ReceiptTemplateModule } from './modules/receipt-template/receipt-template.module';
import { ReceiptReviewModule } from './modules/receipt-review/receipt-review.module';
import { PrizeModule } from './modules/prize/prize.module';
import { FusionPosModule } from './modules/fusion-pos/fusion-pos.module';
import { CustomerModule } from './modules/customer/customer.module';
import { CashierLogModule } from './modules/cashier-log/cashier-log.module';
import { UpgradeModule } from './modules/upgrade/upgrade.module';
import { SetupModule } from './modules/setup/setup.module';
import { FinModule } from './modules/fin/fin.module';
import { StoreCashModule } from './modules/storecash/storecash.module';
import { DocFlowModule } from './modules/doc-flow/doc-flow.module';
import { CustomFieldModule } from './modules/custom-field/custom-field.module';
import { OpenModule } from './modules/open/open.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    CoreModule,
    AuthModule,
    ProductModule,
    ProductStatusModule,
    BizScopeModule,
    DataIoModule,
    MemberModule,
    GiftCardModule,
    PaymentModule,
    OrderModule,
    RefundModule,
    SyncModule,
    DashboardModule,
    SupplyModule,
    ArchiveModule,
    TimesCardModule,
    SettingsModule,
    OrganizationModule,
    DistributionModule,
    SettlementModule,
    SystemModule,
    PosCompatModule,
    MemberCompatModule,
    PromotionModule,
    ReportModule,
    WholesaleModule,
    ShiftModule,
    AnalysisModule,
    PrintTemplateModule,
    CouponModule,
    PointsModule,
    PriceChangeModule,
    TaimiModule,
    UploadModule,
    ProcessModule,
    ProductTransferModule,
    ReceiptTemplateModule,
    ReceiptReviewModule,
    PrizeModule,
    FusionPosModule,
    CustomerModule,
    CashierLogModule,
    UpgradeModule,
    // 首次使用初始化（装完第一次打开：自己填软件名称、账号、密码）
    SetupModule,
    // 账务中心（统一账务流水 / 期间月结 / 对账）与单据流转（DocFlow 状态机）
    FinModule,
    DocFlowModule,
    // 现金侧单据（1.48.0）：门店存款单 / 门店收支单 / 总收对账
    StoreCashModule,
  CustomFieldModule,
    // 开放接口（1.42.0）：/api/open/v1 给第三方，/api/open-admin 给自己人
    OpenModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    // 权限守卫：只对声明了 @RequirePerm 的接口生效
    { provide: APP_GUARD, useClass: PermGuard },
    // 鉴权中间件在 configure() 里 apply 时需要由容器解析构造参数（Jwt/AuthContext/Cache/Db）
    AuthMiddleware,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(AuthMiddleware).forRoutes('*');
  }
}




