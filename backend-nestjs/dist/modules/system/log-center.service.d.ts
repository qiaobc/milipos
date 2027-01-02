import { DbService } from '../../infra/db';
export interface LogTypeMeta {
    key: string;
    name: string;
    hint: string;
}
export declare const LOG_TYPES: LogTypeMeta[];
export declare class LogCenterService {
    private db;
    constructor(db: DbService);
    private dateStr;
    private scopedStoreId;
    meta(): Promise<{
        types: LogTypeMeta[];
        stores: {
            id: number;
            name: any;
        }[];
        counts: Record<string, number>;
        today: string;
    }>;
    page(q: any): Promise<{
        records: {
            id: string;
            logType: any;
            typeName: any;
            moduleName: any;
            time: any;
            realName: any;
            username: any;
            storeName: any;
            action: any;
            detail: string;
            terminal: any;
            ip: any;
            success: number;
            userId: any;
        }[];
        total: number;
        page: number;
        size: number;
    }>;
    private typeOfModule;
    private shortDetail;
}
