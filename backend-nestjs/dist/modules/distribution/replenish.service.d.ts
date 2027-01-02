import { DbService } from '../../infra/db';
export interface DayStat {
    date: string;
    qty: number;
    inStock: boolean;
}
export interface ReplenishInput {
    days: DayStat[];
    coverDays: number;
    stock: number;
    onway: number;
    holidayFactor: number;
    compensate: boolean;
    step: number;
    minOrderQty: number;
    allowDecimal?: boolean;
    unitName?: string;
}
export interface ReplenishResult {
    saleQty: number;
    stockDays: number;
    shortDays: number;
    dailyAvg: number;
    needQty: number;
    compensateQty: number;
    suggestQty: number;
    boxes: number;
    note: string;
}
export declare function calcReplenish(inp: ReplenishInput): ReplenishResult;
export declare function holidayFactorFor(hol: any, categoryId: number | null): number;
export declare class ReplenishService {
    private readonly db;
    private readonly log;
    constructor(db: DbService);
    settings(storeIdRaw?: number): Promise<{
        storeId: number;
        storeName: any;
        storeCode: any;
        cycleDays: number;
        arriveDays: number;
        safeDays: number;
        coverDays: number;
    }>;
    saveSettings(storeIdRaw: number, body: any): Promise<{
        storeId: number;
        storeName: any;
        storeCode: any;
        cycleDays: number;
        arriveDays: number;
        safeDays: number;
        coverDays: number;
    }>;
    ensureTodaySnapshot(storeId: number): Promise<void>;
    private activeHolidays;
    private holidayPhase;
    suggest(storeIdRaw: number | undefined, opts?: any): Promise<{
        storeId: number;
        storeName: any;
        coverDays: number;
        cycleDays: number;
        arriveDays: number;
        safeDays: number;
        windowDays: number;
        snapshotDays: number;
        useSnapshot: boolean;
        holiday: {
            id: number;
            name: any;
            startDate: string;
            endDate: string;
            leadDays: number;
            factor: number;
            phase: "before" | "during" | "after";
            daysLeft: number;
        } | null;
        items: any[];
        totalSuggest: number;
        rows: number;
    }>;
    private recordHolidaySuggest;
    frequent(storeIdRaw?: number, limit?: number): Promise<{
        items: {
            productId: number;
            productName: any;
            sku: any;
            barcode: any;
            spec: any;
            unitName: any;
            purchaseFactor: number;
            lastAt: any;
            times: number;
            lastQty: number;
        }[];
    }>;
    listHolidays(year?: number): Promise<{
        id: number;
        name: any;
        startDate: string;
        endDate: string;
        leadDays: number;
        factor: number;
        categoryIds: any;
        catFactors: any;
        remindOn: boolean;
        enabled: boolean;
        note: any;
        durationDays: number;
        prepStartDate: string;
        phase: "before" | "during" | "after";
        daysLeft: number;
        inPrep: boolean;
        statusText: string;
    }[]>;
    saveHoliday(body: any): Promise<{
        id: number;
    }>;
    deleteHoliday(id: number): Promise<{
        ok: boolean;
    }>;
    reminders(storeIdRaw?: number): Promise<{
        reminders: any[];
    }>;
    private reviewFinishedHolidays;
}
