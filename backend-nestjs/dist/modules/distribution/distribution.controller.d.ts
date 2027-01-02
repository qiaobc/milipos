import { DistributionService } from './distribution.service';
import { ReplenishService } from './replenish.service';
export declare class DistributionController {
    private service;
    private rp;
    constructor(service: DistributionService, rp: ReplenishService);
    warehouses(storeId?: string): Promise<{
        id: number;
        storeId: number;
        storeName: any;
        name: any;
        code: any;
        type: number;
        isDefault: boolean;
        category: any;
    }[]>;
    inTransit(): Promise<{
        storeId: number;
        storeName: any;
        orderCount: number;
        qty: number;
    }[]>;
    list(q: any): Promise<{
        records: {
            id: number;
            distributionNo: any;
            type: number;
            typeText: string;
            fromStoreId: number;
            fromStoreName: any;
            toStoreId: number;
            toStoreName: any;
            fromWarehouseId: number | null;
            fromWarehouseName: any;
            toWarehouseId: number | null;
            toWarehouseName: any;
            relatedRequestNo: any;
            totalQty: number;
            totalAmount: number;
            status: number;
            statusText: string;
            remark: any;
            createdAt: any;
            receivedAt: any;
        }[];
        total: number;
        page: number;
        size: number;
    }>;
    detail(id: string): Promise<{
        items: {
            id: number;
            productId: number;
            productName: any;
            sku: any;
            barcode: any;
            sendQty: number;
            receiveQty: number;
            diffQty: number;
            costPrice: number;
            price: number;
            amount: number;
        }[];
        id: number;
        distributionNo: any;
        type: number;
        typeText: string;
        fromStoreId: number;
        fromStoreName: any;
        toStoreId: number;
        toStoreName: any;
        fromWarehouseId: number | null;
        fromWarehouseName: any;
        toWarehouseId: number | null;
        toWarehouseName: any;
        relatedRequestNo: any;
        totalQty: number;
        totalAmount: number;
        status: number;
        statusText: string;
        remark: any;
        createdAt: any;
        receivedAt: any;
    }>;
    create(body: any): Promise<{
        id: number;
        distributionNo: string;
        status: number;
    }>;
    updateItemPrice(id: string, body: any): Promise<{
        totalAmount: any;
        changed: number;
        remark: string;
    }>;
    ship(id: string): Promise<{
        id: number;
        status: number;
        outChangeNo: string;
    }>;
    receive(id: string, body: any): Promise<{
        id: number;
        status: number;
        statusText: string;
        inChangeNo: string | null;
        hasDiff: boolean;
    }>;
    resolveDiff(id: string, body: any): Promise<{
        id: number;
        status: number;
        action: string;
    }>;
    remove(id: string): Promise<{
        id: number;
    }>;
    diffs(q: any): Promise<{
        records: {
            id: number;
            distributionNo: any;
            distributionId: number;
            docStatus: number;
            docStatusText: string;
            resolveType: number;
            resolveRemark: any;
            typeText: string;
            fromStoreName: any;
            toStoreName: any;
            productName: any;
            sendQty: number;
            receiveQty: number;
            diffQty: number;
            costPrice: number;
            amount: number;
            receivedAt: any;
        }[];
        total: number;
        page: number;
        size: number;
    }>;
    requests(q: any): Promise<{
        records: {
            id: number;
            requestNo: any;
            storeId: number;
            storeName: any;
            fromStoreId: number | null;
            distributionNo: any;
            totalQty: number;
            shortQty: number;
            auditNote: any;
            status: number;
            statusText: string;
            source: number;
            sourceText: string;
            expectDate: string | undefined;
            remark: any;
            createdAt: any;
            auditedAt: any;
        }[];
        total: number;
        page: number;
        size: number;
    }>;
    requestDetail(id: string): Promise<{
        id: number;
        requestNo: any;
        storeId: number;
        storeName: any;
        fromStoreId: number | null;
        distributionNo: any;
        totalQty: number;
        status: number;
        statusText: string;
        source: number;
        sourceText: string;
        expectDate: string | undefined;
        remark: any;
        createdAt: any;
        items: {
            id: number;
            productId: number;
            productName: any;
            sku: any;
            qty: number;
            approvedQty: number;
            shortQty: number;
            auditNote: any;
            salePrice: number;
            suggestQty: number | null;
            saleQty: number | null;
            stockQty: number | null;
            calcNote: any;
            manualAdjusted: boolean;
        }[];
    }>;
    createRequest(body: any): Promise<{
        id: number;
        requestNo: string;
        status: number;
    }>;
    submitRequest(id: string): Promise<{
        id: number;
        status: number;
        requestNo: any;
    }>;
    auditRequest(id: string, body: any): Promise<{
        id: number;
        distributionNo: string;
        requestNo: any;
        shortage: string[];
    }>;
    cancelRequest(id: string): Promise<{
        id: number;
        status: number;
    }>;
    rpSettings(storeId?: string): Promise<{
        storeId: number;
        storeName: any;
        storeCode: any;
        cycleDays: number;
        arriveDays: number;
        safeDays: number;
        coverDays: number;
    }>;
    rpSaveSettings(body: any): Promise<{
        storeId: number;
        storeName: any;
        storeCode: any;
        cycleDays: number;
        arriveDays: number;
        safeDays: number;
        coverDays: number;
    }>;
    rpSuggest(q: any): Promise<{
        storeId: number;
        storeName: any;
        coverDays: number;
        cycleDays: number;
        arriveDays: number;
        safeDays: number;
        windowDays: number;
        snapshotDays: number;
        useSnapshot: boolean;
        holiday: {
            id: number;
            name: any;
            startDate: string;
            endDate: string;
            leadDays: number;
            factor: number;
            phase: "before" | "during" | "after";
            daysLeft: number;
        } | null;
        items: any[];
        totalSuggest: number;
        rows: number;
    }>;
    rpFrequent(q: any): Promise<{
        items: {
            productId: number;
            productName: any;
            sku: any;
            barcode: any;
            spec: any;
            unitName: any;
            purchaseFactor: number;
            lastAt: any;
            times: number;
            lastQty: number;
        }[];
    }>;
    rpReminders(q: any): Promise<{
        reminders: any[];
    }>;
    holidays(year?: string): Promise<{
        id: number;
        name: any;
        startDate: string;
        endDate: string;
        leadDays: number;
        factor: number;
        categoryIds: any;
        catFactors: any;
        remindOn: boolean;
        enabled: boolean;
        note: any;
        durationDays: number;
        prepStartDate: string;
        phase: "before" | "during" | "after";
        daysLeft: number;
        inPrep: boolean;
        statusText: string;
    }[]>;
    saveHoliday(body: any): Promise<{
        id: number;
    }>;
    removeHoliday(id: string): Promise<{
        ok: boolean;
    }>;
}
