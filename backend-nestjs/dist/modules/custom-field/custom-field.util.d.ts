export declare const CF_ENTITIES: readonly ["product", "member"];
export type CfEntity = (typeof CF_ENTITIES)[number];
export declare const CF_TYPES: readonly ["text", "number", "date", "select", "switch"];
export type CfFieldType = (typeof CF_TYPES)[number];
export interface CustomFieldDef {
    id?: number;
    entity: CfEntity;
    code: string;
    name: string;
    fieldType: CfFieldType;
    options: string[];
    required: boolean;
    enabled: boolean;
    showInList: boolean;
    showInPrint: boolean;
    sortNo: number;
    defaultValue: string;
    remark: string;
}
export interface DefResult {
    def?: CustomFieldDef;
    error?: string;
}
export declare function normalizeEntity(v: any): CfEntity | null;
export declare function parseOptions(v: any): string[];
export declare function toBool(v: any, def?: boolean): boolean;
export declare function normalizeDef(body: any): DefResult;
export declare function rowToDef(r: any): CustomFieldDef;
export declare function parseExt(raw: any): Record<string, any>;
export declare function stringifyExt(obj: Record<string, any>): string | null;
export declare function printableDefs(defs: CustomFieldDef[]): CustomFieldDef[];
export declare function buildExt(defs: CustomFieldDef[], input: any, existing?: Record<string, any>): {
    value: Record<string, any>;
    error?: string;
};
