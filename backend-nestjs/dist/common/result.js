"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BizException = exports.Code = exports.Result = void 0;
class Result {
    static ok(data, message = 'success') {
        return { code: 0, message, msg: message, data, timestamp: Date.now() };
    }
    static fail(code, message) {
        return { code, message, msg: message, data: null, timestamp: Date.now() };
    }
}
exports.Result = Result;
exports.Code = {
    OK: 0,
    SYSTEM_ERROR: 1000,
    PARAM_ERROR: 1001,
    UNAUTHORIZED: 2001,
    FORBIDDEN: 2002,
    LOGIN_ERROR: 2003,
    RATE_LIMITED: 2004,
    PRODUCT_NOT_FOUND: 3001,
    BARCODE_NOT_FOUND: 3002,
    PRODUCT_OFF_SHELF: 3003,
    CART_EMPTY: 4001,
    STOCK_NOT_ENOUGH: 4002,
    ORDER_NOT_FOUND: 4003,
    ORDER_STATUS_ERROR: 4004,
    PAY_AMOUNT_ERROR: 4005,
    IDEMPOTENT_CONFLICT: 4006,
    REFUND_AMOUNT_EXCEED: 4007,
    REFUND_NOT_FOUND: 4008,
    REFUND_STATUS_ERROR: 4009,
    REFUND_CHANNEL_FAILED: 4010,
    MEMBER_NOT_FOUND: 5001,
    BALANCE_NOT_ENOUGH: 5002,
    POINTS_NOT_ENOUGH: 5003,
    CHANNEL_ERROR: 9002,
    SIGN_ERROR: 9003,
};
class BizException extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}
exports.BizException = BizException;
//# sourceMappingURL=result.js.map