import { DbService } from '../../infra/db';
import { AuthContextService } from '../../infra/auth-context.service';
import { OperationLogService } from './operation-log.service';
export declare class UserService {
    private db;
    private authCtx;
    private logs;
    constructor(db: DbService, authCtx: AuthContextService, logs: OperationLogService);
    list(keyword?: string, page?: number, size?: number): Promise<{
        records: {
            id: number;
            username: any;
            userCode: any;
            realName: any;
            phone: any;
            contactPhone: any;
            department: any;
            duty: any;
            address: any;
            personTypes: string[];
            hidePrices: string[];
            colPublic: boolean;
            dataScope: number;
            scopeStoreIds: number[];
            salesmanScope: number;
            scopeSalesmanIds: number[];
            scopeSupplierIds: number[];
            scopeCategoryIds: number[];
            purchasePriceUpLimit: number;
            freshPriceUpLimit: number;
            wholesalePriceDownLimit: number;
            cashierPerms: string[] | null;
            deliveryStoreIds: number[] | null;
            storeId: number | null;
            storeName: any;
            userType: number;
            status: number;
            lastLoginAt: any;
            createdAt: any;
            roles: any[];
        }[];
        total: any;
        page: number;
        size: number;
    }>;
    create(body: any): Promise<{
        id: number;
    }>;
    update(id: number, body: any): Promise<{
        id: number;
    }>;
    resetPassword(id: number, password: string): Promise<null>;
    securityScan(): Promise<{
        total: number;
        plainCount: number;
        list: {
            id: number;
            username: any;
            userCode: any;
            realName: any;
            phone: any;
            status: number;
            storeName: any;
            lastLoginAt: any;
            createdAt: any;
        }[];
    }>;
    securityUpgradePlain(): Promise<{
        scanned: number;
        upgraded: number;
        failed: {
            id: number;
            username: string;
            reason: string;
        }[];
    }>;
    remove(id: number): Promise<null>;
    copyPermissions(id: number, sourceId: number): Promise<{
        id: number;
    }>;
    private nextUserCode;
    private splitCodes;
    private splitIds;
    private joinCodes;
    private joinIds;
    private intIn;
    private buildProfilePatch;
    private targetIsSuper;
    private assertCanManageUser;
    private assertCanGrantRoles;
    private readRoleInput;
    private normalizeRoleIds;
    private deriveUserType;
    private replaceRoles;
}
