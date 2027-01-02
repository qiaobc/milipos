import { DbService } from '../../infra/db';
import { AuthContextService } from '../../infra/auth-context.service';
import { OperationLogService } from './operation-log.service';
export interface PermissionNode {
    id: number;
    parentId: number;
    name: string;
    code: string | null;
    type: number;
    sort: number;
    children?: PermissionNode[];
}
export declare class PermissionService {
    private db;
    private authCtx;
    private logs;
    constructor(db: DbService, authCtx: AuthContextService, logs: OperationLogService);
    tree(): Promise<PermissionNode[]>;
    listRoles(): Promise<{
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
    saveRole(roleId: number, body: any): Promise<{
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
}
