import { DbService, DbLike } from '../../infra/db';
import { SequenceService } from '../../infra/sequence';
import { BatchService } from '../supply/batch.service';
export declare class DistributionService {
    private db;
    private seq;
    private batch;
    constructor(db: DbService, seq: SequenceService, batch: BatchService);
    mainWarehouseId(db: DbLike, storeId: number): Promise<number | null>;
    headquartersStoreId(db: DbLike): Promise<number | null>;
    warehouseOptions(storeId?: number): Promise<{
        id: number;
        storeId: number;
        storeName: any;
        name: any;
        code: any;
        type: number;
        isDefault: boolean;
        category: any;
    }[]>;
    inTransitSummary(): Promise<{
        storeId: number;
        storeName: any;
        orderCount: number;
        qty: number;
    }[]>;
    listDistributions(opts: {
        type?: number;
        status?: number;
        keyword?: string;
        distributionNo?: string;
        fromStoreId?: number;
        toStoreId?: number;
        dateFrom?: string;
        dateTo?: string;
        page?: number;
        size?: number;
    }): Promise<{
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
    private distributionVO;
    distributionDetail(id: number): Promise<{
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
    updateItemPrices(id: number, body: any): Promise<{
        totalAmount: any;
        changed: number;
        remark: string;
    }>;
    createDistribution(body: any): Promise<{
        id: number;
        distributionNo: string;
        status: number;
    }>;
    ship(id: number): Promise<{
        id: number;
        status: number;
        outChangeNo: string;
    }>;
    receive(id: number, body: any): Promise<{
        id: number;
        status: number;
        statusText: string;
        inChangeNo: string | null;
        hasDiff: boolean;
    }>;
    resolveDifference(id: number, body: any): Promise<{
        id: number;
        status: number;
        action: string;
    }>;
    deleteDistribution(id: number): Promise<{
        id: number;
    }>;
    listDifferences(f?: any, page?: number, size?: number): Promise<{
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
    listRequests(opts: {
        status?: number;
        keyword?: string;
        requestNo?: string;
        storeId?: number;
        dateFrom?: string;
        dateTo?: string;
        page?: number;
        size?: number;
    }): Promise<{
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
    requestDetail(id: number): Promise<{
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
    submitRequest(id: number): Promise<{
        id: number;
        status: number;
        requestNo: any;
    }>;
    auditRequest(id: number, body: any): Promise<{
        id: number;
        distributionNo: string;
        requestNo: any;
        shortage: string[];
    }>;
    cancelRequest(id: number): Promise<{
        id: number;
        status: number;
    }>;
    private doOut;
    private doIn;
    private applySettleLedger;
}
