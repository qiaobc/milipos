import { DbService } from '../../infra/db';
export declare const TICKET_META_KEYS: readonly ["no", "time", "cashier", "device", "member"];
export declare const TICKET_META_LABELS: Record<string, string>;
export declare const BUILTIN_TICKETS: any[];
export declare class ReceiptTemplateService {
    private db;
    constructor(db: DbService);
    private defaultKey;
    private setDefaultKey;
    private rowVO;
    private builtinVO;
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
    private putConfig;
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
}
