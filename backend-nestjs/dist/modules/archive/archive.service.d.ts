import { DbService } from '../../infra/db';
import { ProductRulesService } from '../../infra/product-rules';
import { CodeService } from '../../infra/code';
export declare class ArchiveService {
    private db;
    private rules;
    private codes;
    constructor(db: DbService, rules: ProductRulesService, codes: CodeService);
    private categoryRows;
    private levelOf;
    private subtreeDepth;
    categoryTree(keyword?: string): Promise<any[]>;
    categoryOptions(): Promise<{
        id: number;
        code: any;
        name: any;
        path: string;
        parentId: number;
        level: number;
    }[]>;
    private nextCategoryCode;
    createCategory(body: any): Promise<{
        id: number;
    }>;
    updateCategory(id: number, body: any): Promise<{
        id: number;
    }>;
    deleteCategory(id: number): Promise<{
        id: number;
    }>;
    listBrands(keyword?: string): Promise<{
        id: number;
        name: any;
        code: any;
        status: number;
        productCount: number;
    }[]>;
    private nextBrandCode;
    createBrand(body: any): Promise<{
        id: number;
        brandCode: string;
    }>;
    updateBrand(id: number, body: any): Promise<{
        id: number;
    }>;
    deleteBrand(id: number): Promise<{
        id: number;
    }>;
    listUnits(keyword?: string): Promise<{
        id: number;
        name: any;
    }[]>;
    createUnit(body: any): Promise<{
        id: number;
    }>;
    updateUnit(id: number, body: any): Promise<{
        id: number;
    }>;
    deleteUnit(id: number): Promise<{
        id: number;
    }>;
}
