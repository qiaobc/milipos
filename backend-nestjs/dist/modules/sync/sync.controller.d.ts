import { SyncService } from './sync.service';
export declare class SyncController {
    private service;
    constructor(service: SyncService);
    push(body: any[]): Promise<{
        accepted: number;
        duplicated: number;
        failed: number;
        details: any[];
    }>;
    status(externalNo?: string): Promise<any[]>;
    list(q: any): Promise<{
        total: number;
        page: number;
        size: number;
        list: any[];
        stat: any;
    }>;
    force(body: any): Promise<{
        total: number;
        succeeded: number;
        failed: number;
        details: any[];
    }>;
    process(body: any): Promise<{
        total: number;
        succeeded: number;
        failed: number;
        details: any[];
    }>;
    retry(body: any): Promise<{
        total: number;
        succeeded: number;
        failed: number;
        details: any[];
        reset: number;
    }>;
}
