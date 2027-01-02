import { ArchiveService } from './archive.service';
export declare class ArchiveController {
    private service;
    constructor(service: ArchiveService);
    categoryTree(keyword?: string): Promise<any[]>;
    categoryOptions(): Promise<{
        id: number;
        code: any;
        name: any;
        path: string;
        parentId: number;
        level: number;
    }[]>;
    addCategory(body: any): Promise<{
        id: number;
    }>;
    editCategory(id: string, body: any): Promise<{
        id: number;
    }>;
    removeCategory(id: string): Promise<{
        id: number;
    }>;
    brands(keyword?: string): Promise<{
        id: number;
        name: any;
        code: any;
        status: number;
        productCount: number;
    }[]>;
    addBrand(body: any): Promise<{
        id: number;
        brandCode: string;
    }>;
    editBrand(id: string, body: any): Promise<{
        id: number;
    }>;
    removeBrand(id: string): Promise<{
        id: number;
    }>;
    units(keyword?: string): Promise<{
        id: number;
        name: any;
    }[]>;
    addUnit(body: any): Promise<{
        id: number;
    }>;
    editUnit(id: string, body: any): Promise<{
        id: number;
    }>;
    removeUnit(id: string): Promise<{
        id: number;
    }>;
}
