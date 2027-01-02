import { DbService } from '../../infra/db';
import { SequenceService } from '../../infra/sequence';
export declare const CARD_STATUS: {
    readonly NORMAL: 1;
    readonly FROZEN: 2;
    readonly USED_UP: 3;
    readonly EXPIRED: 4;
    readonly REFUNDED: 5;
    readonly VOID: 6;
};
export declare const CARD_LOG: {
    readonly ISSUE: 1;
    readonly VERIFY: 2;
    readonly REVERSE: 3;
    readonly REFUND: 4;
    readonly DELAY: 5;
    readonly FREEZE: 6;
    readonly UNFREEZE: 7;
    readonly TRANSFER_OUT: 8;
    readonly TRANSFER_IN: 9;
    readonly RENEW: 10;
    readonly ADJUST: 11;
    readonly VOID: 12;
};
export declare class TimesCardService {
    private db;
    private seq;
    constructor(db: DbService, seq: SequenceService);
    configs(): Promise<{
        revenueMode: string;
        refundFeeRate: number;
        expireVoidDays: number;
        alertDays: number;
        pointsEnabled: boolean;
        upgradeEnabled: boolean;
        needStaff: boolean;
    }>;
    saveConfigs(body: any): Promise<{
        revenueMode: string;
        refundFeeRate: number;
        expireVoidDays: number;
        alertDays: number;
        pointsEnabled: boolean;
        upgradeEnabled: boolean;
        needStaff: boolean;
    }>;
    templateList(q: any): Promise<{
        records: {
            id: number;
            storeId: number;
            cardName: any;
            cardType: number;
            cardTypeText: any;
            totalTimes: number;
            salePrice: string;
            unitPrice: string;
            expiryType: number;
            expiryDays: number | null;
            validFrom: string;
            validTo: string;
            dailyLimit: number;
            useInterval: number;
            storeScope: number;
            storeIds: any;
            levelScope: number;
            levelIds: any;
            isRenewable: boolean;
            isRefundable: boolean;
            isTransferable: boolean;
            cardImage: any;
            description: any;
            status: number;
            sold: number | undefined;
            createdAt: string;
            expiryText: string;
        }[];
        total: number;
        page: number;
        size: number;
    }>;
    templateDetail(id: number): Promise<{
        items: {
            id: number;
            productId: number;
            productName: any;
            times: number;
        }[];
        id: number;
        storeId: number;
        cardName: any;
        cardType: number;
        cardTypeText: any;
        totalTimes: number;
        salePrice: string;
        unitPrice: string;
        expiryType: number;
        expiryDays: number | null;
        validFrom: string;
        validTo: string;
        dailyLimit: number;
        useInterval: number;
        storeScope: number;
        storeIds: any;
        levelScope: number;
        levelIds: any;
        isRenewable: boolean;
        isRefundable: boolean;
        isTransferable: boolean;
        cardImage: any;
        description: any;
        status: number;
        sold: number | undefined;
        createdAt: string;
        expiryText: string;
    }>;
    templateSave(body: any, id?: number): Promise<{
        id: number;
    }>;
    templateCopy(id: number): Promise<{
        id: number;
    }>;
    templateStatus(id: number, status: number): Promise<{
        id: number;
        status: number;
    }>;
    templateDelete(id: number): Promise<{
        id: number;
    }>;
    private syncSaleProduct;
    cardProducts(): Promise<{
        records: {
            templateId: number;
            productId: number;
            cardName: any;
            totalTimes: number;
            salePrice: string;
        }[];
        total: number;
    }>;
    serviceProducts(keyword?: string): Promise<{
        records: {
            id: number;
            name: any;
            barcode: any;
            sku: any;
            spec: any;
            salePrice: string;
        }[];
        total: number;
    }>;
    saleable(memberId: number): Promise<{
        records: any[];
        total: number;
    }>;
    issue(body: any): Promise<{
        memberId: number;
        templateId: number;
        cards: {
            id: number;
            cardNo: string;
        }[];
        count: number;
    }>;
    list(q: any): Promise<{
        records: {
            id: number;
            cardNo: any;
            storeId: number;
            memberId: number;
            memberName: any;
            memberPhone: any;
            templateId: number;
            templateName: any;
            cardType: number;
            totalTimes: number;
            usedTimes: number;
            remainTimes: number;
            salePrice: string;
            unitPrice: string;
            validFrom: string;
            validTo: string;
            dailyLimit: number;
            useInterval: number;
            storeScope: number;
            storeIds: any;
            buyOrderNo: any;
            status: number;
            statusText: string;
            freezeReason: any;
            lastVerifyDate: string;
            createdAt: string;
            expired: boolean;
        }[];
        total: number;
        page: number;
        size: number;
    }>;
    detail(id: number): Promise<{
        items: {
            productId: number;
            productName: any;
            totalTimes: number;
            usedTimes: number;
            remainTimes: number;
        }[];
        verifies: {
            id: number;
            verifyNo: any;
            productName: any;
            times: number;
            amount: string;
            staffName: any;
            status: number;
            statusText: string;
            operatorName: any;
            createdAt: string;
        }[];
        logs: {
            id: number;
            changeType: number;
            changeText: string;
            timesDelta: number;
            timesAfter: number;
            orderNo: any;
            operatorName: any;
            remark: any;
            reverseOf: number | null;
            createdAt: string;
        }[];
        id: number;
        cardNo: any;
        storeId: number;
        memberId: number;
        memberName: any;
        memberPhone: any;
        templateId: number;
        templateName: any;
        cardType: number;
        totalTimes: number;
        usedTimes: number;
        remainTimes: number;
        salePrice: string;
        unitPrice: string;
        validFrom: string;
        validTo: string;
        dailyLimit: number;
        useInterval: number;
        storeScope: number;
        storeIds: any;
        buyOrderNo: any;
        status: number;
        statusText: string;
        freezeReason: any;
        lastVerifyDate: string;
        createdAt: string;
        expired: boolean;
    }>;
    memberCards(memberId: number): Promise<{
        records: {
            id: number;
            cardNo: any;
            storeId: number;
            memberId: number;
            memberName: any;
            memberPhone: any;
            templateId: number;
            templateName: any;
            cardType: number;
            totalTimes: number;
            usedTimes: number;
            remainTimes: number;
            salePrice: string;
            unitPrice: string;
            validFrom: string;
            validTo: string;
            dailyLimit: number;
            useInterval: number;
            storeScope: number;
            storeIds: any;
            buyOrderNo: any;
            status: number;
            statusText: string;
            freezeReason: any;
            lastVerifyDate: string;
            createdAt: string;
            expired: boolean;
        }[];
        total: number;
    }>;
    available(memberId: number, productId?: number): Promise<{
        records: any[];
        total: number;
    }>;
    verify(body: any): Promise<{
        verifyId: number;
        verifyNo: string;
        remain: number;
        used: number;
        productName: any;
        times: number;
        amount: string;
    }>;
    reverseVerify(verifyId: number, reason?: string): Promise<{
        verifyId: number;
        cardId: number;
        remain: number;
        times: number;
    }>;
    adjust(cardId: number, delta: number, reason: string, productId?: number): Promise<{
        cardId: number;
        remain: number;
        productId: number | null;
    }>;
    delay(cardId: number, days: number, reason?: string): Promise<{
        cardId: number;
        validTo: string;
    }>;
    freeze(cardId: number, reason: string): Promise<{
        cardId: number;
        status: 2;
    }>;
    unfreeze(cardId: number): Promise<{
        cardId: number;
        status: 1 | 4;
    }>;
    expiring(days?: number): Promise<{
        records: {
            id: number;
            cardNo: any;
            memberName: any;
            memberPhone: any;
            templateName: any;
            remainTimes: number;
            validTo: string;
        }[];
        total: number;
    }>;
    private checkCard;
    private cardLog;
    private templateVO;
    private templateItemVO;
    private cardVO;
}
