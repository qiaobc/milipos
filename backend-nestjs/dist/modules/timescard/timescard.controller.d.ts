import { TimesCardService } from './timescard.service';
export declare class TimesCardController {
    private service;
    constructor(service: TimesCardService);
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
    templates(q: any): Promise<{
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
    saleable(memberId: string): Promise<{
        records: any[];
        total: number;
    }>;
    template(id: string): Promise<{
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
    products(keyword?: string): Promise<{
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
    addTemplate(body: any): Promise<{
        id: number;
    }>;
    editTemplate(id: string, body: any): Promise<{
        id: number;
    }>;
    copyTemplate(id: string): Promise<{
        id: number;
    }>;
    templateStatus(id: string, body: any): Promise<{
        id: number;
        status: number;
    }>;
    removeTemplate(id: string): Promise<{
        id: number;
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
    cards(q: any): Promise<{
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
    expiring(days?: string): Promise<{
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
    card(id: string): Promise<{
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
    memberCards(memberId: string): Promise<{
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
    available(memberId: string, productId?: string): Promise<{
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
    reverse(id: string, body: any): Promise<{
        verifyId: number;
        cardId: number;
        remain: number;
        times: number;
    }>;
    adjust(id: string, body: any): Promise<{
        cardId: number;
        remain: number;
        productId: number | null;
    }>;
    delay(id: string, body: any): Promise<{
        cardId: number;
        validTo: string;
    }>;
    freeze(id: string, body: any): Promise<{
        cardId: number;
        status: 2;
    }>;
    unfreeze(id: string): Promise<{
        cardId: number;
        status: 1 | 4;
    }>;
}
