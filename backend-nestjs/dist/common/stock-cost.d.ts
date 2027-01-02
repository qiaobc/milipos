import Decimal from 'decimal.js';
export type StockCostMode = 'avg' | 'batch';
export type StockCostModeRaw = StockCostMode | 'follow';
export declare const STOCK_COST_MODE_OPTIONS: {
    label: string;
    value: string;
}[];
export declare const DEFAULT_STOCK_COST_MODE: StockCostModeRaw;
export declare function readStockCostMode(db: {
    query: <T = any>(sql: string, params?: any[]) => Promise<T>;
}, storeId?: number): Promise<StockCostMode>;
export declare function avgCostFrom(rows: any[]): Decimal | null;
export declare function fifoBatchCostFrom(rows: any[]): Decimal | null;
export declare function stockCostMap(db: {
    query: <T = any>(sql: string, params?: any[]) => Promise<T>;
}, storeId: number, productIds: number[], mode?: StockCostMode): Promise<Map<number, Decimal>>;
export declare function stockCostOf(db: {
    query: <T = any>(sql: string, params?: any[]) => Promise<T>;
}, storeId: number, productId: number, mode?: StockCostMode): Promise<Decimal | null>;
