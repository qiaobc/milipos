export interface ColumnDef {
    name: string;
    ddl: string;
}
export interface IndexDef {
    name: string;
    ddl: string;
    mysqlOnly?: boolean;
}
export interface TableDef {
    table: string;
    createSql: string;
    columns?: ColumnDef[];
    indexes?: IndexDef[];
    note?: string;
}
export declare const SCHEMA_TABLES: TableDef[];
export interface DbShape {
    tables: Set<string>;
    columns: Map<string, Set<string>>;
    indexes: Map<string, Set<string>>;
}
export interface SchemaPlan {
    createTables: TableDef[];
    addColumns: Array<{
        table: string;
        column: ColumnDef;
    }>;
    addIndexes: Array<{
        table: string;
        index: IndexDef;
    }>;
    skipped: string[];
}
export declare function planSchema(shape: DbShape, defs?: TableDef[], opts?: {
    dialect?: 'mysql' | 'mariadb';
}): SchemaPlan;
export declare function planIsEmpty(plan: SchemaPlan): boolean;
export declare function describePlan(plan: SchemaPlan): string;
