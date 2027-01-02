import Decimal from 'decimal.js';
import { DbService } from '../../infra/db';
import { CacheService } from '../../infra/cache';
import { SequenceService } from '../../infra/sequence';
import { ProductRulesService } from '../../infra/product-rules';
import { ChannelFactory } from './channel.factory';
import { RefundResult } from './channel.interface';
import { OrganizationService } from '../organization/organization.service';
import { InventoryCoreService } from '../supply/inventory-core.service';
import { PointsService } from '../points/points.service';
import { TaimiService } from '../taimi/taimi.service';
import { FinService } from '../fin/fin.service';
export declare class PaymentService {
    private db;
    private cache;
    private seq;
    private channels;
    private org;
    private rules;
    private invCore;
    private points;
    private taimi;
    private fin;
    constructor(db: DbService, cache: CacheService, seq: SequenceService, channels: ChannelFactory, org: OrganizationService, rules: ProductRulesService, invCore: InventoryCoreService, points: PointsService, taimi: TaimiService, fin: FinService);
    private remainOf;
    createPayment(channel: string, orderNo: string, amount: string, storeId: number, opts?: any): Promise<Record<string, any>>;
    createQr(channel: string, orderNo: string, amount: string, opts?: any): Promise<any>;
    queryPayment(channel: string, tradeNo: string): Promise<{
        status: string;
        amount?: string;
        wayCode?: string;
        message?: string;
        channelStatus?: string;
    }>;
    private loadOrderScoped;
    private assertOrderAmount;
    private resolveFxAmount;
    confirmPay(orderId: number, channel: string, channelTradeNo: string | undefined, amount: Decimal, extra?: any): Promise<void>;
    private settlePayment;
    handleNotify(channel: string, params: Record<string, string>): Promise<{
        ok: boolean;
        idempotent: boolean;
    } | undefined>;
    private confirmPayByNotify;
    private recordPayPending;
    reportWaiting(dto: {
        orderNo?: string;
        orderId?: number;
        channel: string;
        tradeNo: string;
        amount?: string | number;
        hint?: string;
        result?: string;
    }): Promise<{
        id: number;
        created: boolean;
    }>;
    reconfirmPending(id: number): Promise<{
        status: string;
        message: any;
    }>;
    listPayPending(status?: number, page?: number, size?: number): Promise<{
        records: {
            id: number;
            orderId: number;
            orderNo: any;
            channel: any;
            channelTradeNo: any;
            amount: number;
            status: number;
            statusText: string;
            failReason: any;
            createdAt: any;
        }[];
        total: any;
        page: number;
        size: number;
    }>;
    channelRefund(channel: string, tradeNo: string, refundNo: string, amount: string, storeId?: number): Promise<RefundResult>;
    channelQueryRefund(channel: string, refundNo: string, storeId?: number): Promise<RefundResult>;
    private configNumber;
}
