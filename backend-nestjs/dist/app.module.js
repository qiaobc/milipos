"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AppModule = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const core_1 = require("@nestjs/core");
const all_exceptions_filter_1 = require("./common/all-exceptions.filter");
const response_interceptor_1 = require("./common/response.interceptor");
const auth_middleware_1 = require("./common/auth.middleware");
const perm_guard_1 = require("./auth/perm.guard");
const health_module_1 = require("./common/health.module");
const core_module_1 = require("./infra/core.module");
const auth_module_1 = require("./auth/auth.module");
const product_module_1 = require("./modules/product/product.module");
const product_status_module_1 = require("./modules/product-status/product-status.module");
const bizscope_module_1 = require("./modules/bizscope/bizscope.module");
const data_io_module_1 = require("./modules/data-io/data-io.module");
const member_module_1 = require("./modules/member/member.module");
const gift_card_module_1 = require("./modules/gift-card/gift-card.module");
const product_transfer_module_1 = require("./modules/product-transfer/product-transfer.module");
const payment_module_1 = require("./modules/payment/payment.module");
const order_module_1 = require("./modules/order/order.module");
const refund_module_1 = require("./modules/refund/refund.module");
const sync_module_1 = require("./modules/sync/sync.module");
const dashboard_module_1 = require("./modules/dashboard/dashboard.module");
const supply_module_1 = require("./modules/supply/supply.module");
const archive_module_1 = require("./modules/archive/archive.module");
const timescard_module_1 = require("./modules/timescard/timescard.module");
const settings_module_1 = require("./modules/settings/settings.module");
const organization_module_1 = require("./modules/organization/organization.module");
const distribution_module_1 = require("./modules/distribution/distribution.module");
const settlement_module_1 = require("./modules/settlement/settlement.module");
const system_module_1 = require("./modules/system/system.module");
const pos_compat_module_1 = require("./modules/pos-compat/pos-compat.module");
const member_compat_module_1 = require("./modules/member-compat/member-compat.module");
const promotion_module_1 = require("./modules/promotion/promotion.module");
const report_module_1 = require("./modules/report/report.module");
const wholesale_module_1 = require("./modules/wholesale/wholesale.module");
const shift_module_1 = require("./modules/shift/shift.module");
const analysis_module_1 = require("./modules/analysis/analysis.module");
const print_template_module_1 = require("./modules/print-template/print-template.module");
const coupon_module_1 = require("./modules/coupon/coupon.module");
const points_module_1 = require("./modules/points/points.module");
const price_change_module_1 = require("./modules/price/price-change.module");
const taimi_module_1 = require("./modules/taimi/taimi.module");
const upload_module_1 = require("./modules/upload/upload.module");
const process_module_1 = require("./modules/process/process.module");
const receipt_template_module_1 = require("./modules/receipt-template/receipt-template.module");
const receipt_review_module_1 = require("./modules/receipt-review/receipt-review.module");
const prize_module_1 = require("./modules/prize/prize.module");
const fusion_pos_module_1 = require("./modules/fusion-pos/fusion-pos.module");
const customer_module_1 = require("./modules/customer/customer.module");
const cashier_log_module_1 = require("./modules/cashier-log/cashier-log.module");
const upgrade_module_1 = require("./modules/upgrade/upgrade.module");
const setup_module_1 = require("./modules/setup/setup.module");
const fin_module_1 = require("./modules/fin/fin.module");
const storecash_module_1 = require("./modules/storecash/storecash.module");
const doc_flow_module_1 = require("./modules/doc-flow/doc-flow.module");
const custom_field_module_1 = require("./modules/custom-field/custom-field.module");
const open_module_1 = require("./modules/open/open.module");
let AppModule = class AppModule {
    configure(consumer) {
        consumer.apply(auth_middleware_1.AuthMiddleware).forRoutes('*');
    }
};
exports.AppModule = AppModule;
exports.AppModule = AppModule = __decorate([
    (0, common_1.Module)({
        imports: [
            config_1.ConfigModule.forRoot({ isGlobal: true }),
            core_module_1.CoreModule,
            auth_module_1.AuthModule,
            product_module_1.ProductModule,
            product_status_module_1.ProductStatusModule,
            bizscope_module_1.BizScopeModule,
            data_io_module_1.DataIoModule,
            member_module_1.MemberModule,
            gift_card_module_1.GiftCardModule,
            payment_module_1.PaymentModule,
            order_module_1.OrderModule,
            refund_module_1.RefundModule,
            sync_module_1.SyncModule,
            dashboard_module_1.DashboardModule,
            supply_module_1.SupplyModule,
            archive_module_1.ArchiveModule,
            timescard_module_1.TimesCardModule,
            settings_module_1.SettingsModule,
            organization_module_1.OrganizationModule,
            distribution_module_1.DistributionModule,
            settlement_module_1.SettlementModule,
            system_module_1.SystemModule,
            pos_compat_module_1.PosCompatModule,
            member_compat_module_1.MemberCompatModule,
            promotion_module_1.PromotionModule,
            report_module_1.ReportModule,
            wholesale_module_1.WholesaleModule,
            shift_module_1.ShiftModule,
            analysis_module_1.AnalysisModule,
            print_template_module_1.PrintTemplateModule,
            coupon_module_1.CouponModule,
            points_module_1.PointsModule,
            price_change_module_1.PriceChangeModule,
            taimi_module_1.TaimiModule,
            upload_module_1.UploadModule,
            process_module_1.ProcessModule,
            product_transfer_module_1.ProductTransferModule,
            receipt_template_module_1.ReceiptTemplateModule,
            receipt_review_module_1.ReceiptReviewModule,
            prize_module_1.PrizeModule,
            fusion_pos_module_1.FusionPosModule,
            customer_module_1.CustomerModule,
            cashier_log_module_1.CashierLogModule,
            upgrade_module_1.UpgradeModule,
            setup_module_1.SetupModule,
            fin_module_1.FinModule,
            doc_flow_module_1.DocFlowModule,
            storecash_module_1.StoreCashModule,
            custom_field_module_1.CustomFieldModule,
            open_module_1.OpenModule,
            health_module_1.HealthModule,
        ],
        providers: [
            { provide: core_1.APP_FILTER, useClass: all_exceptions_filter_1.AllExceptionsFilter },
            { provide: core_1.APP_INTERCEPTOR, useClass: response_interceptor_1.ResponseInterceptor },
            { provide: core_1.APP_GUARD, useClass: perm_guard_1.PermGuard },
            auth_middleware_1.AuthMiddleware,
        ],
    })
], AppModule);
//# sourceMappingURL=app.module.js.map