import { ProductService } from './product.service';
export declare class ProductController {
    private service;
    constructor(service: ProductService);
    list(q: any): Promise<{
        records: any[];
        total: number;
        page: number;
        size: number;
    }>;
    scaleList(): Promise<{
        条码: string;
        商品名称: string;
        货号: string;
        规格: string;
        单位: string;
        产地: string;
        零售价: string;
        会员价: string;
        按斤价: string;
        称重: boolean;
    }[]>;
    syncAll(page?: string, size?: string): Promise<any[] | {
        list: any[];
        total: number;
        page: number;
        pageSize: number;
        pages: number;
        hasMore: boolean;
    }>;
    byBarcode(barcode: string): Promise<any>;
    nextFreshBarcode(): Promise<string>;
    genBarcode(fresh?: string): Promise<string>;
    detail(id: string): Promise<any>;
    packages(id: string): Promise<{
        id: any;
        name: any;
        factor: number;
        barcode: any;
        salePrice: string | number;
        isBase: boolean;
    }[]>;
    grades(id: string): Promise<{
        id: number;
        levelNo: number;
        name: any;
        barcode: any;
        salePrice: number;
        pluNo: number | null;
        status: number;
    }[]>;
    storePrices(id: string): Promise<{
        productId: number;
        name: any;
        code: any;
        barcode: any;
        base: {
            salePrice: string | null;
            memberPrice: string | null;
            minSalePrice: string | null;
            costPrice: string | null;
        };
        ownStoreOnly: boolean;
        storeCount: number;
        rows: {
            storeId: number;
            storeName: any;
            storeCode: any;
            salePrice: string | null;
            memberPrice: string | null;
            minSalePrice: string | null;
            costPrice: string | null;
            saleDiff: string | null;
            flagsText: string;
            sourceBillId: number | null;
            billNo: any;
            auditTime: string | null;
            editor: any;
        }[];
    }>;
    storeSuppliers(id: string): Promise<{
        productId: number;
        name: any;
        code: any;
        barcode: any;
        baseSupplierId: number;
        baseSupplierName: any;
        ownStoreOnly: boolean;
        storeCount: number;
        rows: {
            storeId: number;
            storeName: any;
            storeCode: any;
            supplierId: number | null;
            supplierName: any;
            source: string;
            sourceText: string;
            manual: any;
            lastReceiptNo: any;
            lastReceiptAt: string;
            inTimes: number;
            inQty: number;
        }[];
    }>;
    setStoreSupplier(id: string, storeId: string, body: any): Promise<{
        productId: number;
        name: any;
        code: any;
        barcode: any;
        baseSupplierId: number;
        baseSupplierName: any;
        ownStoreOnly: boolean;
        storeCount: number;
        rows: {
            storeId: number;
            storeName: any;
            storeCode: any;
            supplierId: number | null;
            supplierName: any;
            source: string;
            sourceText: string;
            manual: any;
            lastReceiptNo: any;
            lastReceiptAt: string;
            inTimes: number;
            inQty: number;
        }[];
    }>;
    saveGrades(id: string, body: any): Promise<{
        id: number;
        levelNo: number;
        name: any;
        barcode: any;
        salePrice: number;
        pluNo: number | null;
        status: number;
    }[]>;
    add(body: any): Promise<{
        id: number;
        barcode: string | null;
    }>;
    edit(id: string, body: any): Promise<{
        id: number;
        barcode: string | null;
    }>;
    remove(id: string): Promise<{
        id: number;
    }>;
}
