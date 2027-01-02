import { DbService } from './db';
import { ScaleConfig } from '../common/barcode';
export type RuleType = 'switch' | 'number' | 'select';
export interface RuleDef {
    key: string;
    name: string;
    type: RuleType;
    defaultValue: any;
    remark: string;
    group: string;
    min?: number;
    max?: number;
    options?: Array<{
        label: string;
        value: any;
    }>;
}
export declare const PRODUCT_RULE_DEFS: RuleDef[];
export declare class ProductRulesService {
    private db;
    constructor(db: DbService);
    all(): Promise<Record<string, any>>;
    get<T = any>(key: string): Promise<T>;
    scaleConfig(): Promise<ScaleConfig>;
    describe(): Promise<{
        values: Record<string, any>;
        items: {
            value: any;
            key: string;
            name: string;
            type: RuleType;
            defaultValue: any;
            remark: string;
            group: string;
            min?: number;
            max?: number;
            options?: Array<{
                label: string;
                value: any;
            }>;
        }[];
    }>;
    save(body: any): Promise<{
        values: Record<string, any>;
        items: {
            value: any;
            key: string;
            name: string;
            type: RuleType;
            defaultValue: any;
            remark: string;
            group: string;
            min?: number;
            max?: number;
            options?: Array<{
                label: string;
                value: any;
            }>;
        }[];
    }>;
    private parse;
}
