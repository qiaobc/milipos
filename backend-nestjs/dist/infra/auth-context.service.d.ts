import { DbService } from './db';
import { CacheService } from './cache';
export interface UserAuth {
    userId: number;
    username: string;
    realName: string;
    storeId: number | null;
    userType: number;
    status: number;
    tokenVersion: number;
    roles: Array<{
        id: number;
        code: string;
        name: string;
        isSuper: boolean;
        maxDiscountRate: number;
        maxPriceChangeRate: number;
        allowBelowCost: boolean;
    }>;
    permCodes: string[];
    isSuper: boolean;
    limits: {
        maxDiscountRate: number;
        maxPriceChangeRate: number;
        allowBelowCost: boolean;
    };
    userCode?: string;
    personTypes?: string[];
    hidePrices?: string[];
    dataScope?: number;
    scopeStoreIds?: number[];
    salesmanScope?: number;
    scopeSalesmanIds?: number[];
    scopeSupplierIds?: number[];
    scopeCategoryIds?: number[];
    purchasePriceUpLimit?: number;
    freshPriceUpLimit?: number;
    wholesalePriceDownLimit?: number;
    cashierPerms?: string[] | null;
}
export declare class AuthContextService {
    private db;
    private cache;
    constructor(db: DbService, cache: CacheService);
    private key;
    load(uid: number, useCache?: boolean): Promise<UserAuth | null>;
    invalidate(uid: number): void;
    invalidateRoleUsers(roleId: number): Promise<void>;
}
