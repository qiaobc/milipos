import Decimal from 'decimal.js';
export interface RoundingRule {
    enabled: boolean;
    mode: number;
    freeYuan: number;
    freeJiao: number;
    freeFen: number;
    applyMethods: string[];
}
export declare const ROUNDING_METHOD_OPTIONS: {
    label: string;
    value: string;
}[];
export declare const DEFAULT_ROUNDING_APPLY_METHODS: string[];
export declare const ROUNDING_MODE_OPTIONS: {
    label: string;
    value: number;
}[];
export declare const DEFAULT_ROUNDING_RULE: RoundingRule;
export declare function roundingAppliesTo(rule: RoundingRule | null | undefined, channel?: string | null): boolean;
export declare function roundingThreshold(rule: RoundingRule): Decimal;
export declare function roundingModeText(rule: RoundingRule): string;
export declare function computeRounding(amount: Decimal | number | string, rule: RoundingRule | null | undefined): Decimal;
export declare function readRoundingRule(db: {
    query: <T = any>(sql: string, params?: any[]) => Promise<T>;
}, storeId?: number): Promise<RoundingRule>;
