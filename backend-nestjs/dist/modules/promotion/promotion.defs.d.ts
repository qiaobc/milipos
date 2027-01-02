export interface SchemeFieldDef {
    key: string;
    label: string;
    type: 'money' | 'qty' | 'percent' | 'int' | 'text';
    unit?: string;
    hint?: string;
}
export interface SchemeDef {
    code: string;
    name: string;
    desc: string;
    scopes: Array<'all' | 'category' | 'brand' | 'item'>;
    fields: SchemeFieldDef[];
    needItems: boolean;
}
export interface ModeDef {
    code: string;
    name: string;
    schemes: SchemeDef[];
}
export declare const PROMOTION_MODES: ModeDef[];
export declare const MODE_NAME: Record<string, string>;
export declare function findScheme(schemeCode: string): {
    mode: ModeDef;
    scheme: SchemeDef;
} | null;
