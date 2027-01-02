import { PointsService } from './points.service';
export declare class PointsController {
    private service;
    constructor(service: PointsService);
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
    createRule(body: any): Promise<{
        id: number;
    }>;
    updateRule(id: string, body: any): Promise<{
        id: number;
    }>;
    setRuleStatus(id: string, body: any): Promise<{
        id: number;
        status: number;
    }>;
    removeRule(id: string): Promise<{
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
    createDeduct(body: any): Promise<{
        id: number;
    }>;
    updateDeduct(id: string, body: any): Promise<{
        id: number;
    }>;
    setDeductStatus(id: string, body: any): Promise<{
        id: number;
        status: number;
    }>;
    removeDeduct(id: string): Promise<{
        id: number;
    }>;
    scopeNames(scopeType: string, ids: string): Promise<{
        records: {
            id: number;
            name: any;
        }[];
    }>;
    posContext(memberId: string): Promise<{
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
}
