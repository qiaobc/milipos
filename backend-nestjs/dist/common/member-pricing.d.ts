import Decimal from 'decimal.js';
import { DbLike } from '../infra/db';
export interface MemberDayState {
    enabled: boolean;
    active: boolean;
    label: string;
    discountRate: number;
    priceLevel: number;
    pointsMultiple: number;
}
export interface MemberPricePolicy {
    categoryId: number;
    categoryName: string;
    mode: 0 | 1 | 2;
    priceLevel: 1 | 2 | 3;
    discountRate: number;
    scopeType: number;
    scopeStoreIds: number[];
    memberDay: MemberDayState;
}
export declare function memberDayOf(row: any, now?: Date): MemberDayState;
export declare function loadMemberPricePolicy(db: DbLike, memberId?: number | null, now?: Date): Promise<MemberPricePolicy | null>;
export declare function policyAppliesToStore(policy: MemberPricePolicy | null, storeId: number): boolean;
export declare function memberPriceCap(memberPrice: any, salePrice: any): Decimal | null;
export declare function memberPriceOf(p: any, level: number): Decimal | null;
