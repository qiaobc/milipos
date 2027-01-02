import { OrganizationService } from './organization.service';
export declare class OrganizationController {
    private service;
    constructor(service: OrganizationService);
    storeOptionsMeta(): {
        types: {
            value: number;
            name: string;
        }[];
        properties: {
            name: string;
        }[];
        categories: {
            name: string;
        }[];
    };
    storeOptions(): Promise<{
        id: any;
        code: any;
        name: any;
        displayName: any;
        type: number;
    }[]>;
    stores(q: any): Promise<{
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
    addStore(body: any): Promise<{
        id: number;
    }>;
    editStore(id: string, body: any): Promise<{
        id: number;
    }>;
    patchStoreStatus(id: string, body: any): Promise<{
        id: number;
        status: number;
    }>;
    removeStore(id: string): Promise<{
        id: number;
    }>;
    warehouseCategories(): {
        name: string;
    }[];
    warehouses(q: any): Promise<{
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
    addWarehouse(body: any): Promise<{
        id: number;
    }>;
    editWarehouse(id: string, body: any): Promise<{
        id: number;
    }>;
    removeWarehouse(id: string): Promise<{
        id: number;
    }>;
    paymentMethods(q: any): Promise<{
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
    addPaymentMethod(body: any): Promise<{
        id: number;
    }>;
    editPaymentMethod(id: string, body: any): Promise<{
        id: number;
    }>;
    removePaymentMethod(id: string): Promise<{
        id: number;
    }>;
    paymentMethodStores(id: string): Promise<{
        storeId: number;
        storeCode: any;
        storeName: any;
        status: boolean;
        name: any;
        configText: any;
    }[]>;
    savePaymentMethodStores(id: string, body: any): Promise<{
        id: number;
    }>;
    paymentMethodsForStore(storeId: string): Promise<{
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
    channelEnvPresets(): Record<string, any>;
    channelConfig(code: string, storeId: string): Promise<{
        enabled: boolean;
        config: any;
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
