import { TaimiService } from './taimi.service';
export declare class TaimiController {
    private service;
    constructor(service: TaimiService);
    channels(): Promise<any[]>;
    status(ch?: string): Promise<{
        code: string;
        key: string;
        channelName: string;
        logo: string;
        enabled: boolean;
        mode: string;
        ratio: number;
        baseUrl: string;
        shopNo: string;
        username: string;
        hasPassword: boolean;
        configured: boolean;
        storeId: number;
        loggedIn: boolean;
        shopName: any;
        loginAt: any;
        secretKeyConfigured: boolean;
        tlsVerify: boolean;
    }>;
    captcha(body: {
        ch?: string;
        shopNo?: string;
        username?: string;
        password?: string;
    }): Promise<{
        image: string;
        mime: string;
        mode: string;
    }>;
    login(body: {
        verifyCode: string;
        ch?: string;
        shopNo?: string;
        username?: string;
        password?: string;
    }): Promise<{
        shopName: string;
        channelName: string;
        code: string;
        message: string;
    }>;
    member(phone: string, ch?: string): Promise<{
        memberId: any;
        name: any;
        phone: string;
        points: number;
        balance: number;
        usedPoints: number;
        ratio: number;
        yuanAvailable: number;
        mode: string;
        channel: string;
        channelName: string;
    }>;
    logs(q: any): Promise<{
        total: number;
        channel: string;
        channelName: string;
        records: {
            id: any;
            storeId: number;
            orderNo: any;
            phone: any;
            memberName: any;
            memberCardId: number;
            memberCardNo: any;
            direction: any;
            points: number;
            amount: number;
            ratio: number;
            usedBefore: number | null;
            bizNo: any;
            status: any;
            respMsg: any;
            checkedAt: any;
            checkedByName: any;
            operatorName: any;
            createdAt: any;
            channelCode: string;
        }[];
    }>;
    alerts(ch?: string): Promise<{
        channel: string;
        channelCode: string;
        level: string;
        critical: number;
        warn: number;
        total: number;
        stats: {
            unknown: number;
            unknownStale: number;
            failed: number;
            stalePending: number;
            unpaidOrders: number;
            amountMismatch: number;
            noMember: number;
            noAnchor: number;
        };
        items: any[];
    }>;
    refreshShopName(body: {
        ch?: string;
    }): Promise<{
        shopName: string;
        ok: boolean;
    }>;
    verify(id: string): Promise<{
        id: number;
        status: any;
        message: string;
        needManual?: undefined;
        delta?: undefined;
        usedBefore?: undefined;
        usedNow?: undefined;
        points?: undefined;
    } | {
        id: number;
        status: string;
        needManual: boolean;
        message: string;
        delta?: undefined;
        usedBefore?: undefined;
        usedNow?: undefined;
        points?: undefined;
    } | {
        id: number;
        status: string;
        delta: number;
        usedBefore: number;
        usedNow: number;
        points: number;
        message: string;
        needManual?: undefined;
    }>;
    dispose(id: string, body: any): Promise<{
        id: number;
        status: string;
        message: string;
    }>;
    linkMember(id: string): Promise<{
        id: number;
        memberCardId: number;
        memberNo: string;
        linked: number;
        message: string;
    }>;
    reconcile(date: string, ch?: string): Promise<{
        channel: string;
        channelCode: string;
        key: string;
        date: string;
        stats: {
            reduceCount: number;
            reducePoints: number;
            reduceAmount: number;
            addCount: number;
            addPoints: number;
            failed: number;
            unknown: number;
            notCharged: number;
            pending: number;
            stalePending: number;
            unpaidOrders: number;
            amountMismatch: number;
            noMember: number;
        };
        issues: {
            unpaid: any[];
            mismatch: any[];
            unknownRows: any[];
            noMemberRows: any[];
        };
        ok: boolean;
    }>;
    posStatus(ch?: string): Promise<{
        code: string;
        name: string;
        logo: string;
        enabled: boolean;
        mode: string;
        ratio: number;
        shopNo: string;
        username: string;
        hasPassword: boolean;
        configured: boolean;
        loggedIn: boolean;
        shopName: any;
        loginAt: any;
    }>;
    posPrecheck(ch?: string): Promise<any>;
    posCaptcha(body: any): Promise<{
        saved: boolean | undefined;
        status: {
            code: string;
            name: string;
            logo: string;
            enabled: boolean;
            mode: string;
            ratio: number;
            shopNo: string;
            username: string;
            hasPassword: boolean;
            configured: boolean;
            loggedIn: boolean;
            shopName: any;
            loginAt: any;
        };
        saveTip: string;
        image: string;
        mime: string;
        mode: string;
    }>;
    posLogin(body: any): Promise<{
        saved: boolean | undefined;
        status: {
            code: string;
            name: string;
            logo: string;
            enabled: boolean;
            mode: string;
            ratio: number;
            shopNo: string;
            username: string;
            hasPassword: boolean;
            configured: boolean;
            loggedIn: boolean;
            shopName: any;
            loginAt: any;
        };
        saveTip: string;
        shopName: string;
        channelName: string;
        code: string;
        message: string;
    }>;
    posKeepalive(body: any): Promise<{
        code: string;
        name: string;
        logo: string;
        enabled: boolean;
        mode: string;
        ratio: number;
        shopNo: string;
        username: string;
        hasPassword: boolean;
        configured: boolean;
        loggedIn: boolean;
        shopName: any;
        loginAt: any;
    }>;
}
