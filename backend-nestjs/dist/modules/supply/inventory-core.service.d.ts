import Decimal from 'decimal.js';
import { DbLike } from '../../infra/db';
import { SequenceService } from '../../infra/sequence';
import { BatchService } from './batch.service';
export interface StockDeduction {
    item: any;
    warehouseId: number;
    qty: Decimal;
    cost?: Decimal;
    batchNo?: string;
}
export declare class InventoryCoreService {
    private seq;
    private batch;
    constructor(seq: SequenceService, batch: BatchService);
    deduct(tx: DbLike, storeId: number, items: any[], allowNegative: boolean): Promise<StockDeduction[]>;
    private splitByBatch;
    writeSalesOutbound(tx: DbLike, storeId: number, relatedNo: string, deducted: StockDeduction[]): Promise<number[]>;
    findInventoryRow(db: DbLike, storeId: number, productId: number, forUpdate?: boolean): Promise<any>;
    defaultWarehouseId(db: DbLike, storeId: number): Promise<number>;
}
