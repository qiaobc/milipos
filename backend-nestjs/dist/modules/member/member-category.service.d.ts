import { DbService } from '../../infra/db';
export declare const CARD_TYPES: {
    key: string;
    name: string;
}[];
export declare const MEMBER_TYPES: {
    value: number;
    name: string;
}[];
export declare class MemberCategoryService {
    private db;
    constructor(db: DbService);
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
    update(id: number, body: any): Promise<{
        id: number;
    }>;
    private benefitFields;
    private memberDayFields;
    setStatus(id: number, status: number): Promise<{
        id: number;
        status: number;
    }>;
    remove(id: number): Promise<{
        id: number;
    }>;
    private pickCode;
    private normalizeCardTypes;
    private vo;
}
