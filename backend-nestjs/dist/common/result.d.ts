export declare class Result {
    static ok<T>(data?: T, message?: string): any;
    static fail(code: number, message: string): any;
}
export declare const Code: {
    readonly OK: 0;
    readonly SYSTEM_ERROR: 1000;
    readonly PARAM_ERROR: 1001;
    readonly UNAUTHORIZED: 2001;
    readonly FORBIDDEN: 2002;
    readonly LOGIN_ERROR: 2003;
    readonly RATE_LIMITED: 2004;
    readonly PRODUCT_NOT_FOUND: 3001;
    readonly BARCODE_NOT_FOUND: 3002;
    readonly PRODUCT_OFF_SHELF: 3003;
    readonly CART_EMPTY: 4001;
    readonly STOCK_NOT_ENOUGH: 4002;
    readonly ORDER_NOT_FOUND: 4003;
    readonly ORDER_STATUS_ERROR: 4004;
    readonly PAY_AMOUNT_ERROR: 4005;
    readonly IDEMPOTENT_CONFLICT: 4006;
    readonly REFUND_AMOUNT_EXCEED: 4007;
    readonly REFUND_NOT_FOUND: 4008;
    readonly REFUND_STATUS_ERROR: 4009;
    readonly REFUND_CHANNEL_FAILED: 4010;
    readonly MEMBER_NOT_FOUND: 5001;
    readonly BALANCE_NOT_ENOUGH: 5002;
    readonly POINTS_NOT_ENOUGH: 5003;
    readonly CHANNEL_ERROR: 9002;
    readonly SIGN_ERROR: 9003;
};
export declare class BizException extends Error {
    code: number;
    constructor(code: number, message: string);
}
