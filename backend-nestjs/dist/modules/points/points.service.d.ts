import { DbService, DbLike } from '../../infra/db';
export declare const POINT_SCOPES: {
    value: number;
    name: string;
}[];
export declare class PointsService {
    private db;
    constructor(db: DbService);
    listRules(keyword?: string): Promise<{
        records: {
            id: number;
            name: any;
            scopeType: number;
            scopeIds: number[];
            scopeNames: any;
            memberCategoryIds: number[];
            memberCategoryNames: any;
            earnMode: number;
            earnRate: number;
            earnMultiple: number;
            dayType: number;
            weekdays: number[];
            startDate: string | null;
            endDate: string | null;
            minAmount: number;
            noPoints: boolean;
            priority: number;
            status: number;
            storeScope: number;
            storeIds: number[];
            remark: any;
            createdAt: any;
        }[];
        scopes: {
            value: number;
            name: string;
        }[];
    }>;
    saveRule(id: number, body: any): Promise<{
        id: number;
    }>;
    setRuleStatus(id: number, status: number): Promise<{
        id: number;
        status: number;
    }>;
    removeRule(id: number): Promise<{
        id: number;
    }>;
    listDeduct(): Promise<{
        records: {
            id: number;
            name: any;
            pointsPerYuan: number;
            minPoints: number;
            maxRatio: number;
            maxAmount: number;
            priority: number;
            status: number;
            storeScope: number;
            storeIds: number[];
            memberCategoryIds: number[];
            memberCategoryNames: string[];
            remark: any;
        }[];
        globalPointsPerYuan: number;
    }>;
    saveDeduct(id: number, body: any): Promise<{
        id: number;
    }>;
    setDeductStatus(id: number, status: number): Promise<{
        id: number;
        status: number;
    }>;
    removeDeduct(id: number): Promise<{
        id: number;
    }>;
    scopeNames(scopeType: number, ids: string): Promise<{
        records: {
            id: number;
            name: any;
        }[];
    }>;
    posContext(memberId: number, dbLike?: DbLike): Promise<{
        memberId: number;
        memberName: any;
        points: number;
        deduct: {
            ruleId: number;
            name: any;
            pointsPerYuan: number;
            minPoints: number;
            maxRatio: number;
            maxAmount: number;
            isDefault: boolean;
        };
        memberDay: {
            isMemberDay: boolean;
            multiple: number;
            ruleName: any;
            category: import("../../common/member-pricing").MemberDayState;
        };
    }>;
    private categoryMemberDay;
    resolveDeduct(storeId: number, memberCategoryId: number, dbLike?: DbLike): Promise<{
        ruleId: number;
        name: any;
        pointsPerYuan: number;
        minPoints: number;
        maxRatio: number;
        maxAmount: number;
        isDefault: boolean;
    }>;
    private todayMemberDay;
    earnForOrder(dbLike: DbLike, order: any): Promise<{
        points: number;
        details: never[];
        memberDay?: undefined;
    } | {
        points: number;
        details: any[];
        memberDay: import("../../common/member-pricing").MemberDayState;
    }>;
    private activeRules;
    private storeOk;
    private categoryOk;
    private dayOk;
    private scopeHit;
    private globalPointsPerYuan;
    private configNumber;
    private ids;
    private dateStr;
    private categoryMap;
    private attachNames;
    private ruleVo;
    private deductVo;
}
