import { OnModuleDestroy } from '@nestjs/common';
import { PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
export declare class DbService implements OnModuleDestroy {
    private pool;
    constructor();
    query<T = RowDataPacket[]>(sql: string, params?: any[]): Promise<T>;
    one<T = any>(sql: string, params?: any[]): Promise<T | null>;
    execute(sql: string, params?: any[]): Promise<ResultSetHeader>;
    insert(table: string, data: Record<string, any>): Promise<number>;
    update(table: string, id: number, data: Record<string, any>): Promise<void>;
    transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
    onModuleDestroy(): Promise<void>;
}
export declare class Tx {
    private conn;
    constructor(conn: PoolConnection);
    query<T = any>(sql: string, params?: any[]): Promise<T>;
    one<T = any>(sql: string, params?: any[]): Promise<T | null>;
    execute(sql: string, params?: any[]): Promise<ResultSetHeader>;
    insert(table: string, data: Record<string, any>): Promise<number>;
    update(table: string, id: number, data: Record<string, any>): Promise<void>;
}
export interface DbLike {
    query<T = any>(sql: string, params?: any[]): Promise<T>;
    one<T = any>(sql: string, params?: any[]): Promise<T | null>;
    execute(sql: string, params?: any[]): Promise<ResultSetHeader>;
    insert(table: string, data: Record<string, any>): Promise<number>;
    update(table: string, id: number, data: Record<string, any>): Promise<void>;
}
