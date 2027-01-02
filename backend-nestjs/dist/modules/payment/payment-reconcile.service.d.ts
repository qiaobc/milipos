import { OnModuleInit } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { PaymentService } from './payment.service';
export declare class PaymentReconcileService implements OnModuleInit {
    private db;
    private pay;
    private readonly logger;
    private timer?;
    private running;
    constructor(db: DbService, pay: PaymentService);
    onModuleInit(): void;
    private tick;
    runOnce(opts?: {
        storeId?: number;
        limit?: number;
    }): Promise<{
        checked: number;
        paid: number;
        paying: number;
        closed: number;
        failed: number;
        errors: number;
    }>;
    private systemUser;
}
