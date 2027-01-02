import { DbService } from '../../infra/db';
export declare class SetupService {
    private db;
    private readonly logger;
    constructor(db: DbService);
    status(): Promise<{
        dbReady: boolean;
        initialized: boolean;
        merchantName: string;
        systemName: string;
        dbError: string;
    } | {
        merchantName: string;
        systemName: string;
        dbReady: boolean;
        initialized: boolean;
        dbError?: undefined;
    } | {
        merchantName: string;
        systemName: string;
        dbReady: boolean;
        initialized: boolean;
        autoMigrated: boolean;
        dbError?: undefined;
    }>;
    init(body: {
        merchantName?: string;
        systemName?: string;
        username?: string;
        password?: string;
        confirmPassword?: string;
        storeName?: string;
    }): Promise<{
        initialized: boolean;
        merchantName: string;
        systemName: string;
        username: string;
        storeName: string;
    }>;
    private checkPassword;
    private detectUsed;
    private markDone;
    private readMerchantName;
    private getConfig;
    private putConfig;
    private now;
}
