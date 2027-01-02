import { DbService } from '../../infra/db';
export declare const PRINT_DOC_TEXT: Record<string, string>;
export declare class PrintTemplateService {
    private db;
    constructor(db: DbService);
    private isHqAll;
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
    detail(id: number): Promise<{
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
    private toVO;
    create(body: any): Promise<{
        id: number;
    }>;
    update(id: number, body: any): Promise<{
        id: number;
    }>;
    remove(id: number): Promise<{
        id: number;
    }>;
    setDefault(id: number): Promise<{
        id: number;
    }>;
}
