export type ScaleRule = '13_weight' | '13_amount' | '18_amount_weight' | '18_weight_amount';
export type ScaleRule18 = '18_amount_weight' | '18_weight_amount';
export type ScaleWeightUnit = 'kg' | '500g' | '100g' | '50g' | '10g' | 'g';
export interface ScaleConfig {
    prefix: string;
    rule: ScaleRule;
    rule18: ScaleRule18;
    unit: ScaleWeightUnit;
    check: boolean;
    countAlign?: 'auto' | 'tail' | 'head';
}
export interface ScaleBarcodeInfo {
    plu: string;
    qty?: number;
    amount?: number;
    mode: 'weight' | 'amount' | 'both';
    rule: ScaleRule;
    rawCode: string;
    rawFirst: number;
    rawSecond?: number;
}
export declare const DEFAULT_SCALE_CONFIG: ScaleConfig;
export declare function parseScaleBarcode(code: string, cfg?: Partial<ScaleConfig>): ScaleBarcodeInfo | null;
export declare function isPluBarcode(code: string): boolean;
export declare function pieceCount(raw: number, align?: 'auto' | 'tail' | 'head'): number;
export declare function scalePieceCount(info: ScaleBarcodeInfo, cfg?: Partial<ScaleConfig>): number;
