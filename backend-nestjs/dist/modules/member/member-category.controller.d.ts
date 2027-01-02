import { MemberCategoryService } from './member-category.service';
export declare class MemberCategoryController {
    private service;
    constructor(service: MemberCategoryService);
    list(keyword?: string): Promise<{
        records: {
            id: number;
            code: any;
            name: any;
            memberType: number;
            allowDiscount: boolean;
            allowPoints: boolean;
            allowStoredValue: boolean;
            discountType: number;
            priceLevel: number;
            discountRate: number;
            scopeType: number;
            scopeStoreIds: number[];
            pointsThreshold: number;
            memberDayEnabled: boolean;
            memberDayWeekdays: number[];
            memberDayMonthdays: number[];
            memberDayDiscount: number;
            memberDayPriceLevel: number;
            memberDayPointsMultiple: number;
            memberDayToday: import("../../common/member-pricing").MemberDayState;
            cardTypes: string[];
            remark: any;
            status: number;
            sort: number;
            memberCount: number;
        }[];
        cardTypes: {
            key: string;
            name: string;
        }[];
        memberTypes: {
            value: number;
            name: string;
        }[];
    }>;
    create(body: any): Promise<{
        id: number;
        categoryCode: string;
    }>;
    update(id: string, body: any): Promise<{
        id: number;
    }>;
    setStatus(id: string, body: any): Promise<{
        id: number;
        status: number;
    }>;
    remove(id: string): Promise<{
        id: number;
    }>;
}
