import { DbService } from '../../infra/db';
import { ProductRulesService } from '../../infra/product-rules';
import { OrderService } from '../order/order.service';
import { RefundService } from '../refund/refund.service';
import { PromotionPricingService } from '../promotion/promotion-pricing.service';
import { BizScopeService } from '../bizscope/bizscope.service';
import { CashierLogService } from '../cashier-log/cashier-log.service';
export declare class PosCompatService {
    private db;
    private orderService;
    private refundService;
    private rules;
    private pricing;
    private bizScope;
    private cashierLog;
    constructor(db: DbService, orderService: OrderService, refundService: RefundService, rules: ProductRulesService, pricing: PromotionPricingService, bizScope: BizScopeService, cashierLog: CashierLogService);
    private static readonly totalCache;
    private static readonly TOTAL_TTL_MS;
    private static readonly idCache;
    private static readonly ID_TTL_MS;
    products(q: any): Promise<{
        list: any[];
        total: number;
        page: number;
        page_size: number;
        pages: number;
        has_more: boolean;
    }>;
    categories(): Promise<{
        id: number;
        parent_id: number;
        code: any;
        name: any;
    }[]>;
    config(): Promise<{
        map: Record<string, any>;
        list: never[];
    }>;
    saveConfig(body: any): Promise<{
        saved: any;
    }>;
    perms(): Promise<{
        perms: string[];
        can_gift: number;
        can_return: number;
        can_view_flow: number;
        can_void: number;
        can_price_change: number;
        can_discount: number;
        can_remove_item: number;
        can_qty_change: number;
        can_points: number;
        can_rounding: number;
        can_cost_view: number;
        can_member_recharge: number;
        can_report: number;
        can_sync: number;
        can_settings: number;
        holdClearAuthMode: string;
        limits: {
            maxDiscountRate: number;
            maxPriceChangeRate: number;
            allowBelowCost: boolean;
        };
    }>;
    private channelReady;
    payMethods(): Promise<{
        code: string;
        name: any;
        behavior_type: string;
        currency_code: string;
        currency_symbol: string;
        recharge_allowed: boolean;
        channel_ready: boolean;
    }[]>;
    private applyClientStore;
    private refineAndroidSource;
    checkout(body: any, source?: string, req?: any, clientIdHint?: string): Promise<{
        order_id: any;
        order_no: any;
        payable: number;
        paid: number;
        short: number;
        paid_ok: boolean;
        message: string;
        local_order_no: string;
        store_id: number;
    }>;
    lookup(no: string): Promise<any[]>;
    orderDetail(no: string): Promise<{
        id: number;
        order_no: any;
        status: number;
        payable: number;
        paid: number;
        refunded: number;
        refundable: number;
        payment_method: any;
        created_at: any;
        items: {
            order_item_id: number;
            product_id: number;
            product_name: any;
            qty: number;
            refund_qty: number;
            can_qty: number;
            unit_price: number;
            paid_unit: number;
            paid_amount: number;
        }[];
    }>;
    returnOrder(id: number, body: any): Promise<{
        refund_id: any;
        refund_no: any;
        status: number;
        ok: boolean;
        message: string;
        refund_type?: undefined;
        amount?: undefined;
    } | {
        refund_id: any;
        refund_no: any;
        status: any;
        ok: boolean;
        refund_type: any;
        amount: number;
        message?: undefined;
    }>;
    today(): Promise<{
        orders: number;
        amount: number;
        order_count: number;
        sale_amount: number;
        return_amount: number;
    }>;
    byCode(code: string): Promise<any>;
    quickCreate(body: any): Promise<{
        sku_id: number;
        sku_code: any;
        name: string;
        duplicated: boolean;
    }>;
    promotions(): Promise<{
        list: {
            id: any;
            promo_no: any;
            name: any;
            promo_type: number;
            type_name: string;
            sub_type: number;
            scope_type: number;
            scope_name: string;
            scope_ids: string;
            full_amount: number;
            reduce_amount: number;
            discount_rate: number;
            gift_sku_id: number;
            gift_qty: number;
            buy_sku_id: number;
            buy_qty: number;
            buy_price: number;
            limit_qty: number;
            member_only: boolean;
            member_cat_id: number;
            begin_date: string;
            end_date: string;
            week_days: string;
            begin_time: any;
            end_time: any;
            priority: number;
            remark: any;
            items: {
                promotion_id: any;
                sku_id: number;
                sku_code: any;
                sku_name: any;
                promo_price: number;
                discount_rate: number;
                limit_qty: number;
            }[];
        }[];
    }>;
    promotionCalc(body: any): Promise<{
        lines: never[];
        promo_discount: number;
        promo_save: number;
        goods_amount: number;
        hits: never[];
        gifts: never[];
        balance?: undefined;
        benefit_warn?: undefined;
    } | {
        lines: {
            client_id: any;
            sku_id: number;
            qty: number;
            sale_price: number;
            base_price: number;
            final_price: number;
            amount: number;
            promo_discount: number;
            member_discount: number;
            promotion_code: string;
            scheme_name: string;
            stamp: string;
            stamp_kind: string;
        }[];
        promo_discount: number;
        promo_save: number;
        goods_amount: number;
        hits: {
            name: string;
            type_name: string;
            discount: number;
        }[];
        gifts: never[];
        balance: number;
        benefit_warn: string;
    }>;
    private todayStr;
    pointRule(): Promise<{
        enabled: boolean;
        rate: number;
        use_rate: number;
        max_rate: number;
        raw: any;
    }>;
    screen(): Promise<{
        lines: never[];
    }>;
    recommend(): Promise<never[]>;
    private shiftRow;
    shiftCurrent(): Promise<{
        shift_no: any;
        cashier_id: number;
        open_time: string;
        begin_cash: number;
        status: number;
    } | null>;
    shiftOpen(body: any): Promise<{
        shift_no: any;
        open_time: string;
        begin_cash: number;
    }>;
    shiftClose(body: any): Promise<{
        shift_no: any;
        close_time: string;
        actual_cash: number;
        order_count: number;
        total_amount: number;
        prize_qty: number;
        prize_amount: number;
        cap_expect: number;
        cap_actual: number;
        cap_diff: number;
        cap_diff_amount: number;
        cap_diff_mode: number;
        deduction_id: null;
    }>;
    shiftPrizeSummary(storeId: number, cashierId: number, start: Date): Promise<{
        prize_qty: number;
        prize_amount: number;
        cap_expect: number;
        cap_cost: number;
        lines: {
            product_id: number;
            product_name: any;
            barcode: any;
            qty: number;
            amount: number;
            cap_qty: number;
        }[];
    }>;
    shiftPrizePreview(): Promise<{
        start_time: string;
        stage: string;
        prize_qty: number;
        prize_amount: number;
        cap_expect: number;
        cap_cost: number;
        lines: {
            product_id: number;
            product_name: any;
            barcode: any;
            qty: number;
            amount: number;
            cap_qty: number;
        }[];
    }>;
    coupons(): Promise<never[]>;
    private clientDownloadDir;
    private clientLatest;
    private clientNotes;
    private static cmpVer;
    private clientPkg;
    clientVersion(v: string): Promise<{
        ok: boolean;
        latest: string;
        notes: string;
        size: number;
        sha256: string;
        filename: string;
        has_file: boolean;
        has_update: boolean;
        pkg_url: string;
        disk_url: string;
        disk_pwd: string;
    }>;
    clientDownload(v: string, res: any): Promise<any>;
    clientLog(body: any): Promise<{
        ok: boolean;
        msg: string;
        created: number;
        dup: number;
        failed: never[];
        log_no?: undefined;
        received?: undefined;
    } | {
        ok: boolean;
        created: number;
        dup: number;
        failed: any[];
        msg?: undefined;
        log_no?: undefined;
        received?: undefined;
    } | {
        log_no: string;
        received: boolean;
        ok?: undefined;
        msg?: undefined;
        created?: undefined;
        dup?: undefined;
        failed?: undefined;
    }>;
    cashierLogPing(): Promise<{
        ok: boolean;
        tables: boolean;
    }>;
    shopSupport(): Promise<{
        shop_name: string;
        store_id: number;
    }>;
    private mapChannel;
}
