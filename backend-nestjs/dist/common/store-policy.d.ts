import { DbLike } from '../infra/db';
export interface StorePolicy {
    id: number;
    name: string;
    type: number;
    status: number;
    allowRetail: boolean;
    allowInout: boolean;
    allowDelivery: boolean;
    negativeStockMode: string;
    documentPrefix: string;
    requestTimeStart: string;
    requestTimeEnd: string;
}
export declare function storeTypeCanDeliver(type: number): boolean;
export declare function loadStorePolicy(db: DbLike, storeId: number): Promise<StorePolicy | null>;
export declare function allowNegativeForStore(db: DbLike, storeId: number, rules: {
    get<T = any>(key: string): Promise<T>;
}): Promise<boolean>;
export declare function assertStoreInout(db: DbLike, storeId: number): Promise<void>;
export declare function assertStoreRequest(db: DbLike, storeId: number, now?: Date): Promise<void>;
export declare function assertStoreCanDeliver(db: DbLike, storeId: number): Promise<void>;
