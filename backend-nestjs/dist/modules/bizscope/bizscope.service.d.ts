import { DbService } from '../../infra/db';
export declare class BizScopeService {
    private db;
    constructor(db: DbService);
    private ids;
    private normalizeRules;
    private parseRules;
    scopeIdOfStore(storeId: number): Promise<number>;
    filterForStore(alias: string, storeId: number): Promise<{
        sql: string;
        args: any[];
    }>;
    assertSellable(storeId: number, productId: number, name?: string): Promise<void>;
    assertSellableBatch(storeId: number, items: {
        id: number;
        name?: string;
    }[]): Promise<void>;
    outOfScopeNames(storeId: number, items: {
        id: number;
        name?: string;
    }[]): Promise<string[]>;
    private categoryIndex;
    private expandCategories;
    private categoryPath;
    rebuild(scopeId: number): Promise<{
        count: number;
    }>;
    refreshProduct(productId: number): Promise<void>;
    private matchRules;
    list(keyword?: string): Promise<{
        id: number;
        name: any;
        memo: any;
        status: number;
        productCount: number;
        storeCount: number;
        storeNames: any;
        rules: {
            categories: number[];
            brands: number[];
            suppliers: number[];
            excludeCategories: number[];
            excludeBrands: number[];
            excludeSuppliers: number[];
            excludeProducts: number[];
        };
        updatedAt: any;
    }[]>;
    detail(id: number): Promise<{
        id: number;
        name: any;
        memo: any;
        status: number;
        productCount: number;
        storeIds: number[];
        rules: {
            categories: number[];
            brands: number[];
            suppliers: number[];
            excludeCategories: number[];
            excludeBrands: number[];
            excludeSuppliers: number[];
            excludeProducts: number[];
        };
    }>;
    save(body: any): Promise<{
        id: number;
        productCount: number;
    }>;
    remove(id: number): Promise<{
        ok: boolean;
    }>;
    rebuildAll(): Promise<{
        scopes: number;
        total: number;
    }>;
    ofProduct(productId: number): Promise<{
        id: number;
        name: any;
        status: number;
        inScope: boolean;
        manual: number;
    }[]>;
    setProductScope(productId: number, scopeId: number, action: string): Promise<{
        ok: boolean;
        scopeName: any;
    }>;
    options(): Promise<{
        categories: {
            id: number;
            pid: number;
            name: any;
            path: string;
        }[];
        brands: {
            id: number;
            name: any;
        }[];
        suppliers: {
            id: number;
            name: any;
        }[];
        stores: {
            id: number;
            name: any;
            scopeId: number;
        }[];
    }>;
}
