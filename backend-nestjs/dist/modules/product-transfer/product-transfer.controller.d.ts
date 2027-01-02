import { ProductTransferService } from './product-transfer.service';
export declare class ProductTransferController {
    private service;
    constructor(service: ProductTransferService);
    list(q: any): Promise<{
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
    productOptions(q: any): Promise<{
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
    detail(id: string): Promise<{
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
    create(body: any): Promise<{
        id: number;
    }>;
    update(id: string, body: any): Promise<{
        id: number;
    }>;
    remove(id: string): Promise<{
        id: number;
    }>;
    audit(id: string): Promise<{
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
}
