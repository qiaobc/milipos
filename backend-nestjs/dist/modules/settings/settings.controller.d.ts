import { ProductRulesService } from '../../infra/product-rules';
import { DbService } from '../../infra/db';
export declare class SettingsController {
    private rules;
    private db;
    constructor(rules: ProductRulesService, db: DbService);
    get(): Promise<{
        values: Record<string, any>;
        items: {
            value: any;
            key: string;
            name: string;
            type: import("../../infra/product-rules").RuleType;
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
            type: import("../../infra/product-rules").RuleType;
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
    rounding(): Promise<{
        threshold: number;
        text: string;
        applyMethods: string[];
        enabled: boolean;
        mode: number;
        freeYuan: number;
        freeJiao: number;
        freeFen: number;
    }>;
}
