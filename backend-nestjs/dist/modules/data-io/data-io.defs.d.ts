export type RefKind = 'category' | 'brand' | 'supplier' | 'unit' | 'memberLevel' | 'wholesaleLevel' | 'store';
export interface FieldDef {
    key: string;
    title: string;
    required?: boolean;
    type?: 'text' | 'int' | 'num' | 'date' | 'bool' | 'enum';
    enumMap?: Record<string, any>;
    max?: number;
    ref?: RefKind;
    sample?: string;
    note?: string;
}
export interface TypeDef {
    key: string;
    name: string;
    perm: string;
    unique: string[];
    fields: FieldDef[];
}
export declare const DATA_IO_TYPES: TypeDef[];
export declare function findType(key: string): TypeDef;
export declare function enumLabel(f: FieldDef, v: any): string;
