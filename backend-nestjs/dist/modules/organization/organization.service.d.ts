import { OnModuleInit } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { SequenceService } from '../../infra/sequence';
export declare function parseChannelConfig(code: string, raw: any): any;
export declare class OrganizationService implements OnModuleInit {
    private db;
    private seq;
    constructor(db: DbService, seq: SequenceService);
    onModuleInit(): Promise<void>;
    storeTypes(): {
        value: number;
        name: string;
    }[];
    storeProperties(): {
        name: string;
    }[];
    storeCategories(): {
        name: string;
    }[];
    storeOptions(): Promise<{
        id: any;
        code: any;
        name: any;
        displayName: any;
        type: number;
    }[]>;
    listStores(q: any): Promise<{
        total: number;
        records: {
            id: any;
            code: any;
            name: any;
            displayName: any;
            mnemonic: any;
            type: any;
            typeText: string;
            property: any;
            parentId: any;
            parentName: any;
            region: any;
            category: any;
            supervisor: any;
            distributionCenter: any;
            deliveryCycle: any;
            deliveryDays: any;
            documentPrefix: any;
            negativeStockMode: any;
            roundingMode: any;
            requestTimeStart: any;
            requestTimeEnd: any;
            requestCycleDays: number;
            arriveDelayDays: number;
            safeDays: number;
            phone: any;
            address: any;
            allowInout: boolean;
            allowRetail: boolean;
            allowDelivery: boolean;
            status: number;
            createdAt: any;
            hasSales: boolean;
            hasStock: boolean;
            canDelete: boolean;
        }[];
    }>;
    private nextStoreCode;
    private storeFields;
    createStore(body: any): Promise<{
        id: number;
    }>;
    updateStore(id: number, body: any): Promise<{
        id: number;
    }>;
    setStoreStatus(id: number, status: number): Promise<{
        id: number;
        status: number;
    }>;
    deleteStore(id: number): Promise<{
        id: number;
    }>;
    warehouseCategories(): {
        name: string;
    }[];
    listWarehouses(q: any): Promise<{
        total: number;
        records: {
            id: any;
            storeId: any;
            storeName: any;
            code: any;
            name: any;
            category: any;
            area: string | number;
            manager: any;
            phone: any;
            address: any;
            status: number;
            remark: any;
            createdAt: any;
        }[];
    }>;
    private warehouseFields;
    createWarehouse(body: any): Promise<{
        id: number;
    }>;
    updateWarehouse(id: number, body: any): Promise<{
        id: number;
    }>;
    deleteWarehouse(id: number): Promise<{
        id: number;
    }>;
    ensurePaymentDefaults(): Promise<void>;
    ensurePaymentStoreRows(): Promise<void>;
    paymentStores(id: number): Promise<{
        storeId: number;
        storeCode: any;
        storeName: any;
        status: boolean;
        name: any;
        configText: any;
    }[]>;
    savePaymentStores(id: number, body: any): Promise<{
        id: number;
    }>;
    paymentMethodsForStore(storeId: number): Promise<{
        code: any;
        name: any;
        allow_recharge: boolean;
        storeConfig: boolean;
        channelType: any;
        fxEnabled: boolean;
        fxCurrency: any;
        fxRate: number | null;
        fxDecimals: number;
        fxChangeMode: number;
    }[]>;
    listPaymentMethods(q: any): Promise<{
        total: number;
        records: {
            id: any;
            code: any;
            name: any;
            systemDefault: boolean;
            allowRecharge: boolean;
            showPos: boolean;
            status: number;
            sort: number;
            remark: any;
            channelType: any;
            fxEnabled: boolean;
            fxCurrency: any;
            fxRate: number | null;
            fxDecimals: number;
            fxChangeMode: number;
            config: any;
            hasConfig: boolean;
            stores: any[];
            storeTotal: number;
            storeEnabled: number;
        }[];
    }>;
    private paymentChannelFields;
    createPaymentMethod(body: any): Promise<{
        id: number;
    }>;
    updatePaymentMethod(id: number, body: any): Promise<{
        id: number;
    }>;
    channelEnvPresets(): Record<string, any>;
    channelConfig(code: string, storeId?: number): Promise<{
        enabled: boolean;
        config: any;
    }>;
    deletePaymentMethod(id: number): Promise<{
        id: number;
    }>;
    posLoginSummary(): Promise<{
        storeCount: number;
        loginStoreCount: number;
        loginTotal: number;
        loginToday: number;
        onlineCount: number;
        cashierToday: number;
    }>;
    posLoginStats(q: any): Promise<{
        total: number;
        records: {
            storeId: any;
            storeCode: any;
            storeName: any;
            storeType: string;
            loginTotal: number;
            loginToday: number;
            cashierCount: number;
            onlineCount: number;
            lastLoginAt: any;
            onlineMinutes: number;
        }[];
        headquarters: {
            storeId: number;
            storeCode: string;
            storeName: string;
            storeType: string;
            loginTotal: number;
            loginToday: number;
            cashierCount: number;
            onlineCount: number;
            lastLoginAt: any;
            onlineMinutes: number;
        } | null;
    }>;
    posLoginLogs(q: any): Promise<{
        total: number;
        records: {
            id: any;
            storeId: any;
            storeName: any;
            userId: any;
            username: any;
            realName: any;
            clientId: any;
            loginAt: any;
            logoutAt: any;
            onlineMinutes: number;
            online: boolean;
            userType: any;
        }[];
    }>;
}
