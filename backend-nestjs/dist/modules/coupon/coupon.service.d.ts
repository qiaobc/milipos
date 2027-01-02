import Decimal from 'decimal.js';
import { DbService, DbLike } from '../../infra/db';
export declare const COUPON_TYPES: {
    value: number;
    name: string;
}[];
export declare const COUPON_SCOPES: {
    value: number;
    name: string;
}[];
export declare const INSTANCE_STATUS: {
    value: number;
    name: string;
}[];
export interface CouponLine {
    productId: number;
    categoryId?: number | null;
    brandId?: number | null;
    supplierId?: number | null;
    qty: number;
    amount: Decimal;
}
export interface CouponQuote {
    couponId: number;
    couponName: string;
    type: number;
    scopeType: number;
    discount: Decimal;
    eligible: Decimal;
    detail: string;
}
export declare class CouponService {
    private db;
    constructor(db: DbService);
    list(keyword?: string, status?: string): Promise<{
        records: {
            id: number;
            code: any;
            name: any;
            couponType: number;
            scopeType: number;
            scopeIds: number[];
            thresholdAmount: number;
            faceValue: number;
            discountRate: number;
            maxDiscount: number;
            exchangeProductId: number | null;
            exchangeQty: number;
            validType: number;
            startDate: string | null;
            endDate: string | null;
            delayDays: number;
            validDays: number;
            totalQty: number;
            perMemberLimit: number;
            exchangePoints: number;
            salePrice: number;
            storeScope: number;
            storeIds: number[];
            memberOnly: boolean;
            stackMember: boolean;
            codeMode: number;
            needPassword: boolean;
            codePrefix: any;
            codeLen: number;
            passwordLen: number;
            codeTotal: number;
            codeUsed: number;
            remark: any;
            status: number;
            issued: number;
            usedCount: number;
            unusedCount: number;
        }[];
        types: {
            value: number;
            name: string;
        }[];
        scopes: {
            value: number;
            name: string;
        }[];
        instanceStatus: {
            value: number;
            name: string;
        }[];
    }>;
    create(body: any): Promise<{
        id: number;
        code: any;
    }>;
    update(id: number, body: any): Promise<{
        id: number;
    }>;
    setStatus(id: number, status: number): Promise<{
        id: number;
        status: number;
    }>;
    remove(id: number): Promise<{
        id: number;
    }>;
    issue(id: number, body: any): Promise<{
        issued: number;
        skipped: number;
        members: number;
    }>;
    instances(query: any): Promise<{
        records: {
            id: number;
            couponId: number;
            couponName: any;
            couponType: number;
            code: any;
            memberId: number | null;
            memberName: any;
            memberPhone: any;
            status: number;
            receivedAt: any;
            startAt: any;
            expireAt: any;
            usedAt: any;
            orderNo: any;
        }[];
        total: number;
        page: number;
        size: number;
    }>;
    memberCoupons(memberId: number): Promise<{
        records: {
            instanceId: number;
            code: any;
            couponId: number;
            name: any;
            type: number;
            scopeType: number;
            faceValue: number;
            threshold: number;
            discountRate: number;
            maxDiscount: number;
            exchangeProductId: number | null;
            exchangeQty: number;
            stackMember: boolean;
            expireAt: any;
            label: string;
        }[];
    }>;
    quoteForInstance(instance: any, coupon: any, lines: CouponLine[], isMember: boolean, storeId: number, cap?: Decimal): CouponQuote | null;
    preview(body: any): Promise<{
        record: null;
        quote?: undefined;
    } | {
        quote: {
            discount: number;
            eligible: number;
            couponId: number;
            couponName: string;
            type: number;
            scopeType: number;
            detail: string;
        } | null;
        record?: undefined;
    }>;
    resolveForOrder(tx: DbLike, instanceId: number, memberId: number | null, lines: CouponLine[], storeId: number, memberBenefit?: boolean, cap?: Decimal): Promise<{
        quote: CouponQuote;
        instanceId: number;
        couponName: any;
    }>;
    markUsed(tx: DbLike, instanceId: number, orderId: number, orderNo: string, storeId: number): Promise<void>;
    revertByOrder(tx: DbLike, orderId: number): Promise<void>;
    scopeNames(scopeType: number, ids: string): Promise<{
        records: {
            id: number;
            name: any;
        }[];
    }>;
    expireStale(): Promise<void>;
    genCodes(id: number, body: any): Promise<{
        batchNo: string;
        count: number;
        needPassword: boolean;
        codes: {
            code: string;
            password: string | null;
        }[];
        couponName: any;
        expireAt: string | null;
        codeLen: number;
        digitsOnly: boolean;
    }>;
    codeBarcodes(codes: any[]): Promise<{
        items: {
            code: string;
            png: string;
        }[];
    }>;
    listCodes(id: number, query: any): Promise<{
        records: {
            id: number;
            code: any;
            password: any;
            status: number;
            batchNo: any;
            memberName: any;
            memberPhone: any;
            startAt: any;
            expireAt: any;
            usedAt: any;
            orderNo: any;
            createdAt: any;
        }[];
        total: number;
        page: number;
        size: number;
        batches: any[];
        stat: {
            total: number;
            unused: number;
            used: number;
            voided: number;
            expired: number;
        };
        instanceStatus: {
            value: number;
            name: string;
        }[];
    }>;
    voidCode(codeId: number): Promise<{
        id: number;
    }>;
    voidBatch(id: number, batchNo: string): Promise<{
        batchNo: string;
        voided: number;
    }>;
    lookupByCode(code: string, password: string | null, items: any[]): Promise<{
        needPassword: boolean;
        code: string;
        couponId: number;
        couponName: any;
        type: number;
        scopeType: number;
        label: string;
        expireAt: any;
        exchangeProduct: null;
        quote: null;
        threshold?: undefined;
        faceValue?: undefined;
        discountRate?: undefined;
        maxDiscount?: undefined;
        stackMember?: undefined;
        memberOnly?: undefined;
    } | {
        needPassword: boolean;
        code: string;
        couponId: number;
        couponName: any;
        type: number;
        scopeType: number;
        label: string;
        threshold: number;
        faceValue: number;
        discountRate: number;
        maxDiscount: number;
        stackMember: boolean;
        memberOnly: boolean;
        expireAt: any;
        exchangeProduct: any;
        quote: {
            discount: number;
            eligible: number;
            couponId: number;
            couponName: string;
            type: number;
            scopeType: number;
            detail: string;
        } | null;
    }>;
    resolveForOrderByCode(tx: DbLike, code: string, password: string | null, memberId: number | null, lines: CouponLine[], storeId: number, memberBenefit?: boolean): Promise<{
        quote: CouponQuote;
        codeId: number;
        couponName: any;
        code: string;
    }>;
    markUsedByCode(tx: DbLike, codeId: number, orderId: number, orderNo: string, storeId: number, memberId: number | null): Promise<void>;
    private randomDigits;
    private buildLines;
    private instanceUsable;
    private couponUsable;
    private insertInstances;
    private dateStr;
    private genCode;
    private pickMembers;
    private pickCode;
    private normalize;
    private labelOf;
    private vo;
}
