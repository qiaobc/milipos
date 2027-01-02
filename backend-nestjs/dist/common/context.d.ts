import { AsyncLocalStorage } from 'async_hooks';
export interface RoleBrief {
    id: number;
    code: string;
    name: string;
    isSuper: boolean;
    maxDiscountRate: number;
    maxPriceChangeRate: number;
    allowBelowCost: boolean;
}
export interface LoginUser {
    userId: number;
    username: string;
    realName: string;
    storeId: number | null;
    userType: number;
    isHeadquarters: boolean;
    roles: RoleBrief[];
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
export declare const requestContext: AsyncLocalStorage<{
    user?: LoginUser;
    storeId?: number;
    clientId?: string;
    ip?: string;
    ua?: string;
    sessionId?: string;
}>;
export declare function currentUser(): LoginUser;
export declare function currentStoreId(): number;
export declare function setRequestStoreId(id: number): void;
export declare function scopeStoreId(): number | null;
export declare function hasPerm(code: string): boolean;
export declare function requirePerm(code: string, label?: string): void;
export declare function storeScopeIds(): number[] | null;
export declare function assertStoreAccess(storeId: number | null | undefined): void;
export declare function assertStoresAccess(storeIds: Array<number | null | undefined>): void;
