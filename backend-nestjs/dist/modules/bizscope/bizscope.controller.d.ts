import { BizScopeService } from './bizscope.service';
export declare class BizScopeController {
    private service;
    constructor(service: BizScopeService);
    list(q: any): Promise<{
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
    detail(id: string): Promise<{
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
    remove(id: string): Promise<{
        ok: boolean;
    }>;
    rebuild(id: string): Promise<{
        count: number;
    }>;
    rebuildAll(): Promise<{
        scopes: number;
        total: number;
    }>;
    ofProduct(id: string): Promise<{
        id: number;
        name: any;
        status: number;
        inScope: boolean;
        manual: number;
    }[]>;
    setProduct(body: any): Promise<{
        ok: boolean;
        scopeName: any;
    }>;
}
