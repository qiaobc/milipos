import { PrintTemplateService } from './print-template.service';
export declare class PrintTemplateController {
    private service;
    constructor(service: PrintTemplateService);
    list(code?: string): Promise<{
        id: any;
        storeId: number;
        code: any;
        codeText: any;
        name: any;
        title: any;
        storeName: string;
        isDefault: boolean;
        status: number;
        contentLen: number;
        updatedAt: any;
        shared: boolean;
    }[]>;
    active(code: string): Promise<{
        id: number;
        storeId: number;
        code: any;
        codeText: any;
        name: any;
        title: any;
        content: any;
        config: any;
        isDefault: boolean;
        status: number;
        updatedAt: any;
    } | null>;
    detail(id: string): Promise<{
        id: number;
        storeId: number;
        code: any;
        codeText: any;
        name: any;
        title: any;
        content: any;
        config: any;
        isDefault: boolean;
        status: number;
        updatedAt: any;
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
    setDefault(id: string): Promise<{
        id: number;
    }>;
}
