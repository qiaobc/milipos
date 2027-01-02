export interface TaimiConfig {
    baseUrl: string;
    shopNo: string;
    username: string;
    password: string;
    channelName?: string;
    insecureTls?: boolean;
}
export type TaimiErrorKind = 'biz' | 'auth' | 'tls' | 'timeout' | 'network' | 'server' | 'parse';
export declare function taimiError(message: string, kind: TaimiErrorKind, extra?: Record<string, any>): any;
export interface TaimiSession {
    cookies: string;
    token: string;
    publicKey: string;
}
export declare class TaimiGateway {
    private readonly cfg;
    private readonly timeoutMs;
    constructor(cfg: TaimiConfig, timeoutMs?: number);
    private get cn();
    private url;
    private request;
    private parseJson;
    private htmlOf;
    openLoginPage(jar: Record<string, string>): Promise<{
        publicKey: string;
        token: string;
    }>;
    captcha(jar: Record<string, string>): Promise<{
        image: string;
        mime: string;
    }>;
    login(jar: Record<string, string>, token: string, publicKey: string, verifyCode: string): Promise<{
        shopName: string;
    }>;
    resolveShopName(jar: Record<string, string>): Promise<string>;
    private isLoginExpired;
    ping(jar: Record<string, string>): Promise<{
        ok: boolean;
    }>;
    findMember(session: TaimiSession, phone: string): Promise<{
        memberId: string;
        name: string;
        phone: string;
        points: number;
        balance: number;
        usedPoints: number;
    }>;
    private pageToken;
    changePoints(session: TaimiSession, memberId: string, points: number, type: 'reduce' | 'add', remark: string): Promise<{
        message: any;
    }>;
}
