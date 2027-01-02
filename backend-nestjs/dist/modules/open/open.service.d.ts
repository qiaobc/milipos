import { DbService } from '../../infra/db';
import { CacheService } from '../../infra/cache';
export interface OpenAppRow {
    id: number;
    appId: string;
    appName: string;
    secretEnc: string;
    stores: string;
    scopes: string;
    notifyUrl: string;
    ipWhitelist: string;
    ratePerMin: number;
    ratePerSec: number;
    rowsPerHour: number;
    status: number;
    remark: string;
    lastUsedAt: string | null;
    createdAt: string;
}
export declare const OPEN_RATE_PER_SEC_DEFAULT = 1.2;
export declare const OPEN_ROWS_PER_HOUR_DEFAULT = 30000;
export declare class OpenService {
    private readonly db;
    private readonly cache;
    private readonly logger;
    constructor(db: DbService, cache: CacheService);
    newAppId(): string;
    newSecret(): string;
    listApps(q?: any): Promise<{
        total: number;
        size: number;
        page: number;
        records: {
            id: number;
            appId: string;
            appName: string;
            stores: number[];
            scopes: string[];
            notifyUrl: string;
            ipWhitelist: string;
            ratePerMin: number;
            ratePerSec: number;
            rowsPerHour: number;
            status: number;
            remark: string;
            lastUsedAt: string | null;
            createdAt: string;
        }[];
    }>;
    getApp(id: number): Promise<{
        id: number;
        appId: string;
        appName: string;
        stores: number[];
        scopes: string[];
        notifyUrl: string;
        ipWhitelist: string;
        ratePerMin: number;
        ratePerSec: number;
        rowsPerHour: number;
        status: number;
        remark: string;
        lastUsedAt: string | null;
        createdAt: string;
    }>;
    createApp(body: any): Promise<{
        appId: string;
        appSecret: string;
    }>;
    updateApp(id: number, body: any): Promise<{
        ok: boolean;
    }>;
    setStatus(id: number, status: number): Promise<{
        ok: boolean;
    }>;
    resetSecret(id: number): Promise<{
        appId: any;
        appSecret: string;
    }>;
    removeApp(id: number): Promise<{
        ok: boolean;
    }>;
    listLogs(q?: any): Promise<{
        total: number;
        size: number;
        page: number;
        records: {
            id: any;
            appId: any;
            method: any;
            path: any;
            query: any;
            bizCode: number;
            httpStatus: number;
            costMs: number;
            ip: any;
            createdAt: any;
        }[];
    }>;
    writeLog(entry: {
        appId: string;
        method: string;
        path: string;
        query: string;
        bodyHash: string;
        bizCode: number;
        httpStatus: number;
        costMs: number;
        ip: string;
    }): Promise<void>;
    findApp(appId: string): Promise<OpenAppRow | null>;
    secretOf(app: OpenAppRow): string;
    touchLastUsed(appId: string): void;
    checkRate(app: OpenAppRow, bucket: 'read' | 'write'): string | null;
    private readonly buckets;
    private takeToken;
    private readonly rowHits;
    recordRows(appId: string, rows: number): void;
    rowsUsed(appId: string, now: number): number;
    private pickRatePerSec;
    private pickRowsPerHour;
    useNonce(appId: string, nonce: string, ttlMs: number): boolean;
    private assertStoresExist;
    private toRow;
    private toView;
}
