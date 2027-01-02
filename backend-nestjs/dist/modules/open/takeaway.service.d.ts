import { DbService } from '../../infra/db';
import { CacheService } from '../../infra/cache';
import { OrderService } from '../order/order.service';
import { PaymentService } from '../payment/payment.service';
export interface TakeawayItem {
    extItemCode?: string;
    barcode?: string;
    name?: string;
    qty: string | number;
    price: string | number;
}
export interface TakeawayOrderInput {
    platform: string;
    extOrderNo: string;
    storeCode: string;
    goodsAmount: string | number;
    payAmount?: string | number;
    createdAt?: string;
    remark?: string;
    items: TakeawayItem[];
}
export declare class TakeawayService {
    private db;
    private order;
    private payment;
    private cache;
    constructor(db: DbService, order: OrderService, payment: PaymentService, cache: CacheService);
    receive(appId: string, body: TakeawayOrderInput): Promise<{
        duplicated: boolean;
        localOrderNo: any;
        localOrderId: number;
        storeId?: undefined;
        goodsAmount?: undefined;
    } | {
        duplicated: boolean;
        localOrderId: number;
        localOrderNo: string;
        storeId: number;
        goodsAmount: string;
    }>;
    private matchItem;
    private nextOrderNo;
    private assertStoreAllowed;
    private writeRecord;
    listRecords(q: any, page?: number, size?: number): Promise<{
        records: any[];
        total: any;
        page: number;
        size: number;
    }>;
    listItemMaps(q: any, page?: number, size?: number): Promise<{
        records: any[];
        total: any;
        page: number;
        size: number;
    }>;
    saveItemMap(dto: any): Promise<{
        ok: boolean;
        productName: any;
    }>;
    removeItemMap(id: number): Promise<{
        ok: boolean;
    }>;
    retryRecord(id: number, appId: string): Promise<{
        duplicated: boolean;
        localOrderNo: any;
        localOrderId: number;
        storeId?: undefined;
        goodsAmount?: undefined;
    } | {
        duplicated: boolean;
        localOrderId: number;
        localOrderNo: string;
        storeId: number;
        goodsAmount: string;
    }>;
    currentStore(): number;
}
