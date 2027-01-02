export interface OpenHeaders {
    appId: string;
    ts: string;
    nonce: string;
    sign: string;
}
export declare const OPEN_TS_WINDOW_MS: number;
export declare const OPEN_NONCE_TTL_MS: number;
export declare const EMPTY_BODY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
export declare function readOpenHeaders(headers: Record<string, any>): OpenHeaders;
export declare function sha256Hex(text: string): string;
export declare function hmacHex(secret: string, text: string): string;
export declare function canonicalString(method: string, pathWithQuery: string, ts: string, nonce: string, bodySha256: string): string;
export declare function signRequest(secret: string, method: string, pathWithQuery: string, ts: string | number, nonce: string, rawBody?: string): string;
export declare function verifySign(secret: string, method: string, pathWithQuery: string, ts: string, nonce: string, rawBody: string | null | undefined, sign: string): boolean;
export interface TsCheck {
    ok: boolean;
    reason: string;
}
export declare function checkTs(tsRaw: string, nowMs?: number, windowMs?: number): TsCheck;
export declare function ipAllowed(ip: string, whitelistCsv: string | null | undefined): boolean;
export declare function parseStoreList(raw: string | null | undefined): number[];
export declare function parseScopeList(raw: string | null | undefined): string[];
export declare function scopeAllows(scopes: string[], need: string): boolean;
export interface StoreResolve {
    ok: boolean;
    storeId: number;
    code: number;
    message: string;
}
export declare function resolveStore(appStores: number[], reqStoreId: number): StoreResolve;
export declare function clientIpOf(req: any): string;
export declare function signedPathOf(req: any): string;
