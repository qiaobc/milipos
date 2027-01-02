import { DbService } from './db';
export type CodeKind = 'product' | 'category' | 'supplier' | 'customer' | 'member_no' | 'member_card';
export interface CodeConfig {
    initLocked: boolean;
    initLockedAt: string;
    initLockedBy: string;
    category: {
        auto: boolean;
        concat: boolean;
        segLen: number[];
    };
    product: {
        auto: boolean;
        prefixType: 'none' | 'fixed' | 'category' | 'supplier';
        prefix: string;
        prefixLen: number;
        seqLen: number;
        start: number;
    };
    supplier: {
        auto: boolean;
        prefix: string;
        seqLen: number;
    };
    customer: {
        auto: boolean;
        prefixType: 'fixed' | 'area';
        prefix: string;
        prefixLen: number;
        seqLen: number;
    };
    member: {
        auto: boolean;
        mode: 'seq' | 'random';
        prefix: string;
        storeCode: boolean;
        seqLen: number;
    };
    memberCard: {
        mode: 'seq' | 'random';
        seqLen: number;
    };
    costMethod: 'batch' | 'moving';
    categoryMaxLevel: number;
}
export declare class CodeService {
    private db;
    constructor(db: DbService);
    settings(): Promise<CodeConfig>;
    saveSettings(body: any, operator: string): Promise<CodeConfig>;
    private seedOpeningBatches;
    setLocked(locked: boolean, operator: string): Promise<CodeConfig>;
    next(kind: CodeKind, ctx?: {
        categoryId?: number;
        supplierId?: number;
        area?: string;
        storeId?: number;
    }): Promise<string>;
    samples(storeId?: number): Promise<Record<string, string[]>>;
    preview(kind: CodeKind, ctx?: {
        categoryId?: number;
        supplierId?: number;
        area?: string;
        storeId?: number;
    }, count?: number): Promise<string[]>;
    private plan;
    private take;
    private nextCategory;
    private assignCategoryCode;
    private segAt;
    private categoryPath;
    private put;
    private validate;
    private assertRelaxOnly;
    private clamp;
}
