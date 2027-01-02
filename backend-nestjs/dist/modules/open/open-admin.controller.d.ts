import { OpenService } from './open.service';
import { TakeawayService } from './takeaway.service';
export declare const OPEN_SCOPES: Array<{
    code: string;
    name: string;
    bucket: 'read' | 'write';
}>;
export declare class OpenAdminController {
    private readonly service;
    private readonly takeaway;
    constructor(service: OpenService, takeaway: TakeawayService);
    scopes(): {
        records: {
            code: string;
            name: string;
            bucket: "read" | "write";
        }[];
        defaults: {
            ratePerMin: number;
            ratePerSec: number;
            rowsPerHour: number;
        };
    };
    apps(q: any): Promise<{
        total: number;
        size: number;
        page: number;
        records: {
            id: number;
            appId: string;
            appName: string;
            stores: number[];
            scopes: string[];
            notifyUrl: string;
            ipWhitelist: string;
            ratePerMin: number;
            ratePerSec: number;
            rowsPerHour: number;
            status: number;
            remark: string;
            lastUsedAt: string | null;
            createdAt: string;
        }[];
    }>;
    app(id: string): Promise<{
        id: number;
        appId: string;
        appName: string;
        stores: number[];
        scopes: string[];
        notifyUrl: string;
        ipWhitelist: string;
        ratePerMin: number;
        ratePerSec: number;
        rowsPerHour: number;
        status: number;
        remark: string;
        lastUsedAt: string | null;
        createdAt: string;
    }>;
    create(body: any): Promise<{
        appId: string;
        appSecret: string;
    }>;
    update(id: string, body: any): Promise<{
        ok: boolean;
    }>;
    status(id: string, body: any): Promise<{
        ok: boolean;
    }>;
    resetSecret(id: string): Promise<{
        appId: any;
        appSecret: string;
    }>;
    remove(id: string): Promise<{
        ok: boolean;
    }>;
    logs(q: any): Promise<{
        total: number;
        size: number;
        page: number;
        records: {
            id: any;
            appId: any;
            method: any;
            path: any;
            query: any;
            bizCode: number;
            httpStatus: number;
            costMs: number;
            ip: any;
            createdAt: any;
        }[];
    }>;
    takeawayOrders(q: any): Promise<{
        records: any[];
        total: any;
        page: number;
        size: number;
    }>;
    takeawayMaps(q: any): Promise<{
        records: any[];
        total: any;
        page: number;
        size: number;
    }>;
    saveTakeawayMap(body: any): Promise<{
        ok: boolean;
        productName: any;
    }>;
    removeTakeawayMap(id: string): Promise<{
        ok: boolean;
    }>;
    retryTakeawayOrder(id: string, body: any): Promise<{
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
}
