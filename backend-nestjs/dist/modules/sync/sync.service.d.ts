import { DbService } from '../../infra/db';
import { CacheService } from '../../infra/cache';
import { SequenceService } from '../../infra/sequence';
import { ProductRulesService } from '../../infra/product-rules';
import { InventoryCoreService } from '../supply/inventory-core.service';
import { FinService } from '../fin/fin.service';
export declare class SyncService {
    private db;
    private cache;
    private seq;
    private rules;
    private invCore;
    private fin;
    constructor(db: DbService, cache: CacheService, seq: SequenceService, rules: ProductRulesService, invCore: InventoryCoreService, fin: FinService);
    pushOfflineOrders(orders: any[]): Promise<{
        accepted: number;
        duplicated: number;
        failed: number;
        details: any[];
    }>;
    processQueue(limit?: number, opts?: {
        force?: boolean;
    }): Promise<{
        total: number;
        succeeded: number;
        failed: number;
        details: any[];
    }>;
    listQueue(q?: any): Promise<{
        total: number;
        page: number;
        size: number;
        list: any[];
        stat: any;
    }>;
    forceSync(externalNos: string[]): Promise<{
        total: number;
        succeeded: number;
        failed: number;
        details: any[];
    }>;
    retryFailed(externalNos?: string[]): Promise<{
        total: number;
        succeeded: number;
        failed: number;
        details: any[];
        reset: number;
    }>;
    private materializeOrder;
    private pickBizTime;
    private configNumber;
    status(externalNo?: string): Promise<any[]>;
}
