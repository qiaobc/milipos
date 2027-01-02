import { CouponService } from './coupon.service';
export declare class CouponController {
    private service;
    constructor(service: CouponService);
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
    memberCoupons(memberId: string): Promise<{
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
    scopeNames(scopeType?: string, ids?: string): Promise<{
        records: {
            id: number;
            name: any;
        }[];
    }>;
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
    create(body: any): Promise<{
        id: number;
        code: any;
    }>;
    update(id: string, body: any): Promise<{
        id: number;
    }>;
    setStatus(id: string, body: {
        status: number;
    }): Promise<{
        id: number;
        status: number;
    }>;
    issue(id: string, body: any): Promise<{
        issued: number;
        skipped: number;
        members: number;
    }>;
    lookupCode(code?: string, password?: string, items?: string): Promise<{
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
    codeBarcodes(body: any): Promise<{
        items: {
            code: string;
            png: string;
        }[];
    }>;
    codes(id: string, query: any): Promise<{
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
    genCodes(id: string, body: any): Promise<{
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
    voidBatch(id: string, body: any): Promise<{
        batchNo: string;
        voided: number;
    }>;
    voidCode(codeId: string): Promise<{
        id: number;
    }>;
    remove(id: string): Promise<{
        id: number;
    }>;
}
