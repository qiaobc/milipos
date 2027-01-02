import { PermissionService } from './permission.service';
import { UserService } from './user.service';
import { OperationLogService } from './operation-log.service';
import { LogCenterService } from './log-center.service';
import { ColSettingService } from './col-setting.service';
export declare class SystemController {
    private perms;
    private users;
    private logs;
    private logCenter;
    private cols;
    constructor(perms: PermissionService, users: UserService, logs: OperationLogService, logCenter: LogCenterService, cols: ColSettingService);
    permTree(): Promise<import("./permission.service").PermissionNode[]>;
    roles(): Promise<{
        id: number;
        code: any;
        name: any;
        scope: number;
        remark: any;
        isSuper: boolean;
        builtin: boolean;
        status: number;
        maxDiscountRate: number;
        maxPriceChangeRate: number;
        allowBelowCost: boolean;
        permissionIds: number[];
        userCount: number;
    }[]>;
    saveRole(id: string, body: any): Promise<{
        id: number;
        code: any;
        name: any;
        scope: number;
        remark: any;
        isSuper: boolean;
        builtin: boolean;
        status: number;
        maxDiscountRate: number;
        maxPriceChangeRate: number;
        allowBelowCost: boolean;
        permissionIds: number[];
        userCount: number;
    } | null>;
    cashierPermCatalog(): {
        groups: import("./cashier-perms").CashierPermGroup[];
    };
    userList(keyword?: string, page?: string, size?: string): Promise<{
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
    addUser(body: any): Promise<{
        id: number;
    }>;
    editUser(id: string, body: any): Promise<{
        id: number;
    }>;
    copyUserPermissions(id: string, body: any): Promise<{
        id: number;
    }>;
    resetPwd(id: string, body: {
        password: string;
    }): Promise<null>;
    removeUser(id: string): Promise<null>;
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
    securityUpgrade(): Promise<{
        scanned: number;
        upgraded: number;
        failed: {
            id: number;
            username: string;
            reason: string;
        }[];
    }>;
    colSettingGet(page?: string): Promise<{
        page: string;
        config: any[] | null;
        updatedBy: any;
        updatedByName: any;
        updatedAt: any;
    }>;
    colSettingSave(body: any): Promise<{
        before: any;
        page: string;
        config: any[] | null;
        updatedBy: any;
        updatedByName: any;
        updatedAt: any;
    }>;
    logList(q: any): Promise<{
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
    logCenterMeta(): Promise<{
        types: import("./log-center.service").LogTypeMeta[];
        stores: {
            id: number;
            name: any;
        }[];
        counts: Record<string, number>;
        today: string;
    }>;
    logCenterList(q: any): Promise<{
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
    posLog(body: any): Promise<null>;
}
