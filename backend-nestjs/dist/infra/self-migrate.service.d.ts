import { OnApplicationBootstrap } from '@nestjs/common';
import { DbService } from './db';
export declare class SelfMigrateService implements OnApplicationBootstrap {
    private readonly db;
    private readonly log;
    constructor(db: DbService);
    onApplicationBootstrap(): Promise<void>;
    private migrate1510;
    private migrate1345;
    private migrate1341;
    private migrate1290;
    private migrate1220;
    private migrate1230;
    private migrate1211;
    private migrate1210;
    private applySchemaRegistry;
    private ensureLedger;
    private hasColumn;
    private done;
    private record;
    private migrate1170;
    private migrate1180;
    private migrate1190;
    private migrate1200;
    private backfillUpgradeLog;
}
