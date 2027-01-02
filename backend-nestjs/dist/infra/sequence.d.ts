import { OnModuleInit } from '@nestjs/common';
import { CacheService } from './cache';
import { DbService } from './db';
export declare class SequenceService implements OnModuleInit {
    private cache;
    private db;
    private storeTags;
    constructor(cache: CacheService, db: DbService);
    onModuleInit(): Promise<void>;
    reloadStoreTags(): Promise<void>;
    storeTag(storeId: number): string;
    orderNo(storeId: number, prefix?: string): string;
    ticketNo(storeId: number, deviceNo?: string): string;
    device3(raw?: string): string;
    payNo(): string;
    refundNo(): string;
    private dateStr;
}
