export declare const STORE_PRICE_COLS: string[];
interface PriceDb {
    query<T = any>(sql: string, params?: any[]): Promise<T[]>;
}
export declare function loadStorePrices(db: PriceDb, storeId: number, productIds: number[]): Promise<Map<number, any>>;
export declare function applyStorePrices(db: PriceDb, storeId: number, rows: any[], opts?: {
    idField?: string;
    colMap?: Record<string, string>;
}): Promise<void>;
export declare function applyStorePriceOne(db: PriceDb, storeId: number, row: any, opts?: {
    idField?: string;
    colMap?: Record<string, string>;
}): Promise<any>;
export {};
