import { DbService } from '../../infra/db';
import { SequenceService } from '../../infra/sequence';
export declare class ProductTransferService {
    private db;
    private seq;
    constructor(db: DbService, seq: SequenceService);
    private stocksOf;
    list(q?: any, page?: number, size?: number): Promise<{
        total: number;
        page: number;
        size: number;
        records: {
            id: number;
            transferNo: any;
            fromSupplierId: number;
            fromSupplierName: any;
            toSupplierId: number;
            toSupplierName: any;
            itemCount: number;
            totalStock: number;
            status: number;
            statusText: string;
            remark: any;
            createdByName: any;
            createdAt: string;
            auditedByName: any;
            auditedAt: string;
        }[];
    }>;
    detail(id: number): Promise<{
        id: number;
        transferNo: any;
        fromSupplierId: number;
        fromSupplierName: any;
        toSupplierId: number;
        toSupplierName: any;
        status: number;
        statusText: string;
        remark: any;
        createdByName: any;
        createdAt: string;
        auditedByName: any;
        auditedAt: string;
        items: {
            id: number;
            productId: number;
            productName: any;
            sku: any;
            barcode: any;
            stock: number;
            supplierChanged: boolean;
        }[];
    }>;
    productOptions(q?: any, page?: number, size?: number): Promise<{
        total: number;
        page: number;
        size: number;
        records: {
            id: number;
            name: any;
            sku: any;
            barcode: any;
            supplierId: number;
            supplierName: any;
            stock: number;
        }[];
    }>;
    save(body: any): Promise<{
        id: number;
    }>;
    remove(id: number): Promise<{
        id: number;
    }>;
    audit(id: number): Promise<{
        id: number;
        transferNo: any;
        fromSupplierId: number;
        fromSupplierName: any;
        toSupplierId: number;
        toSupplierName: any;
        status: number;
        statusText: string;
        remark: any;
        createdByName: any;
        createdAt: string;
        auditedByName: any;
        auditedAt: string;
        items: {
            id: number;
            productId: number;
            productName: any;
            sku: any;
            barcode: any;
            stock: number;
            supplierChanged: boolean;
        }[];
    }>;
    private refreshSummaries;
    private writeOpLog;
}
