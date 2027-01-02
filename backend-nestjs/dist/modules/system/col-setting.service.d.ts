import { DbService } from '../../infra/db';
export declare class ColSettingService {
    private db;
    constructor(db: DbService);
    get(page: string): Promise<{
        page: string;
        config: any[] | null;
        updatedBy: any;
        updatedByName: any;
        updatedAt: any;
    }>;
    save(page: string, config: any): Promise<{
        before: any;
        page: string;
        config: any[] | null;
        updatedBy: any;
        updatedByName: any;
        updatedAt: any;
    }>;
    private normalizePage;
    private sanitize;
    private safeParse;
}
