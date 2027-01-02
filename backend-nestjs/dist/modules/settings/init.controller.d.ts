import { CodeService } from '../../infra/code';
export declare class InitController {
    private codes;
    constructor(codes: CodeService);
    get(): Promise<{
        config: import("../../infra/code").CodeConfig;
        samples: Record<string, string[]>;
    }>;
    save(body: any): Promise<{
        config: import("../../infra/code").CodeConfig;
        samples: Record<string, string[]>;
    }>;
    preview(kind: any, categoryId: any, supplierId: any, area: any, count: any): Promise<{
        codes: string[];
    }>;
    lock(body: any): Promise<{
        config: import("../../infra/code").CodeConfig;
        samples: Record<string, string[]>;
    }>;
}
