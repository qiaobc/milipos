export declare const CHANNEL_ALIAS: Record<string, string>;
export declare function normalizeChannel(raw: any): string;
export declare function isBalanceChannel(raw: any): boolean;
export declare const PAY_WALLET: {
    readonly WECHAT: "WECHAT";
    readonly ALIPAY: "ALIPAY";
    readonly UNIONPAY: "UNIONPAY";
};
export declare function normalizeWallet(raw: any): string | null;
export declare function walletLabel(raw: any): string;
export declare const CHANNEL_LABEL: Record<string, string>;
export declare function channelLabel(raw: any): string;
export declare function classifyChannelState(raw: {
    transStat?: any;
    status?: any;
    returnCode?: any;
    returnMsg?: any;
    message?: any;
}): 'SUCCESS' | 'PAYING' | 'CANCELLED' | 'NOTFOUND' | 'FAILED' | '';
