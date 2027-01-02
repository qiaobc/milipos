export declare class CacheService {
    private store;
    private locks;
    get<T = any>(key: string): T | undefined;
    set(key: string, value: any, ttlMs?: number): void;
    delete(key: string): void;
    increment(key: string, ttlMs?: number): number;
    tryLock(key: string, ttlMs?: number): boolean;
    unlock(key: string): void;
    cleanup(): void;
}
