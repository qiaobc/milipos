import { ReceiptTemplateService } from './receipt-template.service';
export declare class ReceiptTemplateController {
    private service;
    constructor(service: ReceiptTemplateService);
    list(): Promise<({
        id: any;
        key: string;
        name: any;
        paper: any;
        cols: any;
        remark: any;
        layout: any;
        builtin: boolean;
        isDefault: boolean;
        status: number;
        storeId: number;
        updatedAt: null;
    } | {
        id: number;
        key: string;
        name: any;
        paper: any;
        cols: number;
        remark: any;
        layout: any;
        builtin: boolean;
        isDefault: boolean;
        status: number;
        storeId: number;
        updatedAt: any;
    })[]>;
    posList(): Promise<{
        ok: boolean;
        ticketTpls: {
            key: any;
            id: any;
            name: any;
            paper: any;
            cols: any;
            isDefault: any;
            isBuiltin: any;
            layout: any;
        }[];
        defaultKey: string;
        qr: {
            mode: string;
            reviewUrl: string;
        } | {
            mode: string;
            reviewUrl: string;
        };
        store: {
            name: string;
            address: string;
            phone: string;
            hours: string;
            hotline: string;
            earnRate: number;
        } | null;
    }>;
    qrConfig(): Promise<{
        mode: string;
        reviewUrl: string;
    }>;
    setQrConfig(body: any): Promise<{
        mode: string;
        reviewUrl: string;
    }>;
    storeConfig(): Promise<{
        name: string;
        address: string;
        phone: string;
        hours: string;
        hotline: string;
        earnRate: number;
    }>;
    setStoreConfig(body: any): Promise<{
        name: string;
        address: string;
        phone: string;
        hours: string;
        hotline: string;
        earnRate: number;
    }>;
    detail(key: string): Promise<{
        id: any;
        key: string;
        name: any;
        paper: any;
        cols: any;
        remark: any;
        layout: any;
        builtin: boolean;
        isDefault: boolean;
        status: number;
        storeId: number;
        updatedAt: null;
    } | {
        id: number;
        key: string;
        name: any;
        paper: any;
        cols: number;
        remark: any;
        layout: any;
        builtin: boolean;
        isDefault: boolean;
        status: number;
        storeId: number;
        updatedAt: any;
    }>;
    create(body: any): Promise<{
        id: number;
        key: string;
    }>;
    update(key: string, body: any): Promise<{
        id: number;
        key: string;
    }>;
    remove(key: string): Promise<{
        key: string;
    }>;
    setDefault(key: string): Promise<{
        key: string;
    }>;
}
