import { AuthService } from './auth.service';
import { DbService } from '../infra/db';
export declare class AuthController {
    private auth;
    private db;
    constructor(auth: AuthService, db: DbService);
    loginNotice(): Promise<{
        enabled: boolean;
        title: string;
        text: string;
        sign: string;
    }>;
    login(body: {
        username: string;
        password: string;
        clientId?: string;
        confirm?: boolean;
    }, req: any): Promise<any>;
    me(): Promise<{
        userId: number;
        username: any;
        realName: any;
        phone: any;
        lastLoginAt: string | null;
        session: any;
        storeId: number | null;
        userType: number;
        isHeadquarters: boolean;
        roles: import("../common/context").RoleBrief[];
        permissions: string[];
        isSuper: boolean;
        limits: {
            maxDiscountRate: number;
            maxPriceChangeRate: number;
            allowBelowCost: boolean;
        };
        config: any;
    }>;
    logout(): Promise<null>;
    lock(body: {
        reason?: string;
    }): Promise<{
        locked: boolean;
    }>;
    unlock(body: {
        password?: string;
    }): Promise<{
        unlocked: boolean;
    }>;
    updateProfile(body: {
        realName?: string;
        phone?: string;
    }): Promise<{
        realName: any;
        phone: any;
    }>;
    changePassword(body: {
        oldPassword?: string;
        newPassword?: string;
    }): Promise<{
        changed: boolean;
    }>;
    changePasswordPost(body: {
        oldPassword?: string;
        newPassword?: string;
        old_password?: string;
        new_password?: string;
    }): Promise<{
        changed: boolean;
    }>;
    profileTools(): Promise<{
        clientPackage: any;
        androidPackage: any;
        androidBigPackage: any;
        androidPortraitPackage: any;
        remotePackage: any;
        zipToolPackage: any;
        labelToolPackage: any;
        system: {
            name: string;
            version: string;
            build: string;
            node: string;
            serverTime: string | null;
            uptimeSeconds: number;
            uptimeHours: number;
            serverUptimeSeconds: number;
            serverBootTime: string | null;
        };
    }>;
}
