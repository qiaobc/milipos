import Decimal from 'decimal.js';
import { DbLike } from '../../infra/db';
export type CostMethod = 'batch' | 'moving';
export interface BatchHit {
    batchNo: string;
    qty: Decimal;
    cost: Decimal;
}
export interface OutSegment {
    warehouseId: number;
    batchNo: string | null;
    qty: Decimal;
    price: Decimal;
}
export interface SegmentRestore {
    warehouseId: number;
    batchNo: string | null;
    qty: Decimal;
    price: Decimal;
}
export declare class BatchService {
    method(db: DbLike): Promise<CostMethod>;
    managed(db: DbLike, productId: number, method: CostMethod): Promise<boolean>;
    batchNoOf(sourceNo: string | undefined | null, lineNo: number, prefix?: string): string;
    addIn(tx: DbLike, p: {
        storeId: number;
        warehouseId: number;
        productId: number;
        batchNo: string;
        qty: Decimal;
        price: Decimal;
        productionDate?: string | null;
        expireDate?: string | null;
        sourceType?: number;
        sourceNo?: string | null;
    }): Promise<string>;
    deductFifo(tx: DbLike, p: {
        storeId: number;
        warehouseId: number;
        productId: number;
        qty: Decimal;
    }): Promise<{
        hits: BatchHit[];
        remain: Decimal;
    }>;
    addBack(tx: DbLike, p: {
        storeId: number;
        warehouseId: number;
        productId: number;
        batchNo?: string | null;
        qty: Decimal;
        price: Decimal;
        sourceType?: number;
        sourceNo?: string | null;
        lineNo?: number;
    }): Promise<string>;
    allocBack(segments: OutSegment[], qty: Decimal, skip: Decimal, fallback: {
        warehouseId: number;
        price: Decimal;
    }): SegmentRestore[];
    addBackAtCost(tx: DbLike, p: {
        storeId: number;
        warehouseId: number;
        productId: number;
        batchNo?: string | null;
        qty: Decimal;
        price: Decimal;
        sourceType?: number;
        sourceNo?: string | null;
        lineNo?: number;
    }): Promise<string>;
    ensureOpening(tx: DbLike, p: {
        storeId: number;
        warehouseId: number;
        productId: number;
        qty: Decimal;
        price: Decimal;
    }): Promise<void>;
    list(db: DbLike, f?: {
        storeId?: number;
        warehouseId?: number;
        productId?: number;
        keyword?: string;
        onlyStock?: boolean;
        limit?: number;
    }): Promise<any[]>;
}
