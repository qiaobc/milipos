export interface TaimiFamilyChannel {
    code: string;
    key: string;
    name: string;
    defaultBase: string;
    bizPrefix: string;
    logo?: string;
}
export declare const TAIMI_FAMILY: TaimiFamilyChannel[];
export declare function channelByCode(code?: string): TaimiFamilyChannel | null;
export declare function isTaimiFamily(key?: string): boolean;
