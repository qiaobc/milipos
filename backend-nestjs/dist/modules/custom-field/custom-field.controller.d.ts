import { CustomFieldService } from './custom-field.service';
export declare class CustomFieldController {
    private service;
    constructor(service: CustomFieldService);
    defs(q: any): Promise<import("./custom-field.util").CustomFieldDef[]>;
    all(): Promise<import("./custom-field.util").CustomFieldDef[]>;
    save(body: any): Promise<{
        id: number;
    }>;
    remove(id: string): Promise<{
        id: number;
    }>;
}
