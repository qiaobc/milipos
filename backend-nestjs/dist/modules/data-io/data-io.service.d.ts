import { DbService } from '../../infra/db';
import { CodeService } from '../../infra/code';
export interface RowError {
    row: number;
    column: string;
    message: string;
}
export declare class DataIoService {
    private db;
    private codes;
    constructor(db: DbService, codes: CodeService);
    listTypes(): {
        key: string;
        name: string;
        unique: string[];
        fields: {
            title: string;
            required: boolean;
            type: "text" | "int" | "date" | "num" | "bool" | "enum";
            sample: string;
            note: string;
            options: string[] | null;
        }[];
    }[];
    template(key: string): {
        filename: string;
        content: string;
    };
    exportData(key: string, query: Record<string, any>): Promise<{
        filename: string;
        content: string;
        count: number;
    }>;
    private stamp;
    private exportRows;
    check(key: string, content: string): Promise<{
        type: string;
        typeName: string;
        total: number;
        validCount: number;
        errorCount: number;
        errorRows: number;
        errors: RowError[];
        preview: {
            row: number;
            label: string;
        }[];
    }>;
    importData(key: string, content: string): Promise<{
        type: string;
        typeName: string;
        created: number;
        updated: number;
        failed: number;
        skipInvalid: number;
        errors: RowError[];
        totalErrors: number;
    }>;
    private parse;
    private label;
    private parseField;
    private defaultStatus;
    private refName;
    private loadDicts;
    private toDict;
    private saveRow;
    private saveProduct;
    private genSku;
    private saveCategory;
    private saveBrand;
    private saveUnit;
    private saveSupplier;
    private saveMember;
    private saveWholesale;
    private saveWarehouse;
    private saveStore;
    private saveUser;
    private numOut;
    private dateOut;
}
