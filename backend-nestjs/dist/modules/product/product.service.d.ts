import { DbService } from '../../infra/db';
import { ProductRulesService } from '../../infra/product-rules';
import { CodeService } from '../../infra/code';
import { BizScopeService } from '../bizscope/bizscope.service';
import { CustomFieldService } from '../custom-field/custom-field.service';
export declare class ProductService {
    private db;
    private rules;
    private codes;
    private bizScope;
    private readonly custom;
    constructor(db: DbService, rules: ProductRulesService, codes: CodeService, bizScope: BizScopeService, custom: CustomFieldService);
    private normalizePriceType;
    private normalizeFresh;
    private normalizeStatus;
    private ean13Check;
    genRetailBarcode(): Promise<string>;
    genBarcode(fresh: boolean): Promise<string>;
    peekFreshBarcode(): Promise<string>;
    nextFreshBarcode(): Promise<string>;
    private categoryWithDescendants;
    private storePrices;
    private mergeStorePrice;
    list(f?: any, page?: number, size?: number): Promise<{
        records: any[];
        total: number;
        page: number;
        size: number;
    }>;
    private keywordPrefixBranches;
    private keywordMidBranches;
    private ngramTrusted;
    getByBarcode(barcode: string): Promise<any>;
    private byGradeBarcode;
    gradesOf(productId: number): Promise<{
        id: number;
        levelNo: number;
        name: any;
        barcode: any;
        salePrice: number;
        pluNo: number | null;
        status: number;
    }[]>;
    saveGrades(productId: number, list: any[]): Promise<{
        id: number;
        levelNo: number;
        name: any;
        barcode: any;
        salePrice: number;
        pluNo: number | null;
        status: number;
    }[]>;
    storePricesOf(productId: number): Promise<{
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
    storeSuppliersOf(productId: number): Promise<{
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
    setStoreSupplier(productId: number, storeId: number, supplierId: number): Promise<{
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
    detail(id: number): Promise<any>;
    listBarcodes(productId: number): Promise<{
        id: number;
        barcode: any;
        remark: any;
    }[]>;
    barcodesOf(productId: number): Promise<{
        id: number;
        barcode: any;
        remark: any;
    }[]>;
    saveBarcodes(productId: number, input: any): Promise<void>;
    listPackages(productId: number): Promise<{
        id: any;
        name: any;
        factor: number;
        barcode: any;
        salePrice: string | number;
        isBase: boolean;
    }[]>;
    packagesOf(productId: number): Promise<{
        id: any;
        name: any;
        factor: number;
        barcode: any;
        salePrice: string | number;
        isBase: boolean;
    }[]>;
    private savePackages;
    private validateForSave;
    private extraFields;
    private normalizePrizeRule;
    createProduct(body: any): Promise<{
        id: number;
        barcode: string | null;
    }>;
    private stockLimitPackSql;
    private stockLimitRow;
    private resolveLimitStore;
    private saveStockLimits;
    private refreshScope;
    updateProduct(id: number, body: any): Promise<{
        id: number;
        barcode: string | null;
    }>;
    deleteProduct(id: number): Promise<{
        id: number;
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
    syncAll(page?: number, size?: number): Promise<any[] | {
        list: any[];
        total: number;
        page: number;
        pageSize: number;
        pages: number;
        hasMore: boolean;
    }>;
    private static readonly EXTRA_VO;
    private vo;
}
