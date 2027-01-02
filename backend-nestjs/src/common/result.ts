/** 统一响应结构与错误码（对齐原 Java 版契约，Win exe 按 code 判断） */

export class Result {
  static ok<T>(data?: T, message = 'success'): any {
    // msg 是 Windows 收银台（WPF/.exe）认的字段名，message 是后台前端用的，两个都下发
    return { code: 0, message, msg: message, data, timestamp: Date.now() };
  }
  static fail(code: number, message: string): any {
    return { code, message, msg: message, data: null, timestamp: Date.now() };
  }
}

export const Code = {
  OK: 0,
  SYSTEM_ERROR: 1000,
  PARAM_ERROR: 1001,
  UNAUTHORIZED: 2001,
  FORBIDDEN: 2002,
  LOGIN_ERROR: 2003,
  // 调用太频繁被限流挡下（目前只有开放接口用）。
  // 单独开一个码而不是复用 2002：开放接口的 2002 已经表示「应用停用 / 没授权 / 门店越权」，
  // 混在一起时后台日志分不清是配置问题还是被限流，对接方也不知道该不该退避重试。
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
} as const;

export class BizException extends Error {
  constructor(public code: number, message: string) {
    super(message);
  }
}
