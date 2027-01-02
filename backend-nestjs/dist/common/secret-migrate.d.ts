import { Logger } from '@nestjs/common';
export declare function migrateChannelSecrets(db: any, logger?: Logger): Promise<{
    checked: number;
    migrated: number;
    skipped: boolean;
}>;
