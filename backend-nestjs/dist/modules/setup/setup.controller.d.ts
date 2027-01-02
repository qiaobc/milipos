import { SetupService } from './setup.service';
export declare class SetupController {
    private setup;
    constructor(setup: SetupService);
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
}
