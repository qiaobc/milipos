import { DbService } from '../../infra/db';
export interface LogEntry {
    module: string;
    operation: string;
    params?: any;
    result?: any;
    success?: boolean;
    costMs?: number;
    url?: string;
    method?: string;
}
export declare class OperationLogService {
    private db;
    constructor(db: DbService);
    write(entry: LogEntry): Promise<void>;
    page(q: any): Promise<{
        records: {
            id: number;
            storeName: any;
            username: any;
            realName: any;
            module: any;
            operation: any;
            ip: any;
            params: any;
            success: number;
            createdAt: any;
        }[];
        total: any;
        page: number;
        size: number;
    }>;
}
