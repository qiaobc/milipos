import { OnModuleInit } from '@nestjs/common';
import { DbService } from '../../infra/db';
export interface ConfigCheckItem {
    id?: number;
    code: string;
    name: string;
    field: string;
    label: string;
    level: 'error' | 'warn' | 'info';
    message: string;
}
export declare class PaymentConfigCheckService implements OnModuleInit {
    private db;
    private readonly logger;
    constructor(db: DbService);
    onModuleInit(): void;
    private checkAndLog;
    checkAll(): Promise<{
        checked: number;
        errors: number;
        warns: number;
        items: ConfigCheckItem[];
    }>;
    private parseCfg;
    private pick;
}
