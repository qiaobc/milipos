import { DataIoService } from './data-io.service';
export declare class DataIoController {
    private svc;
    constructor(svc: DataIoService);
    types(): {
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
    template(type: string, res: any): Promise<void>;
    exportData(type: string, q: any, res: any): Promise<void>;
    check(type: string, body: {
        content?: string;
    }): Promise<{
        type: string;
        typeName: string;
        total: number;
        validCount: number;
        errorCount: number;
        errorRows: number;
        errors: import("./data-io.service").RowError[];
        preview: {
            row: number;
            label: string;
        }[];
    }>;
    importData(type: string, body: {
        content?: string;
    }): Promise<{
        type: string;
        typeName: string;
        created: number;
        updated: number;
        failed: number;
        skipInvalid: number;
        errors: import("./data-io.service").RowError[];
        totalErrors: number;
    }>;
    private sendCsv;
}
