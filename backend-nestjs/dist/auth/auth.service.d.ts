import { JwtService } from '@nestjs/jwt';
import { DbService } from '../infra/db';
import { CacheService } from '../infra/cache';
import { AuthContextService } from '../infra/auth-context.service';
export declare class AuthService {
    private db;
    private jwt;
    private cache;
    private authCtx;
    private readonly logger;
    constructor(db: DbService, jwt: JwtService, cache: CacheService, authCtx: AuthContextService);
    private isTrustedLoginIp;
    private markLoginFail;
    private isPosChannel;
    login(username: string, password: string, clientId?: string, confirm?: boolean, opts?: {
        webHeader?: boolean;
        srcHeader?: string;
        clientIdHeader?: string;
    }): Promise<any>;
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
    updateProfile(body: {
        realName?: string;
        phone?: string;
    }): Promise<{
        realName: any;
        phone: any;
    }>;
    changePassword(oldPassword: string, newPassword: string): Promise<{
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
    private versionFromDeploy;
    private sizeText;
    private fmtTime;
    private checkOwnPassword;
    lockScreen(reason?: string): Promise<{
        locked: boolean;
    }>;
    unlockScreen(password: string): Promise<{
        unlocked: boolean;
    }>;
    logout(): Promise<null>;
    private deviceText;
    private storeName;
    private writeAuthLog;
    private loadStoreConfig;
}
