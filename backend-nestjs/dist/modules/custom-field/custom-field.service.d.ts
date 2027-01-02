import { DbService } from '../../infra/db';
import { OperationLogService } from '../system/operation-log.service';
import { CustomFieldDef } from './custom-field.util';
export declare class CustomFieldService {
    private readonly db;
    private readonly opLog;
    constructor(db: DbService, opLog: OperationLogService);
    defs(entityRaw: any, includeDisabled?: boolean): Promise<CustomFieldDef[]>;
    defsAll(includeDisabled?: boolean): Promise<CustomFieldDef[]>;
    save(body: any): Promise<{
        id: number;
    }>;
    remove(idRaw: any): Promise<{
        id: number;
    }>;
    extForSave(entityRaw: any, input: any, existingRaw?: any): Promise<string | null>;
    parse(raw: any): Record<string, any>;
    printEntries(entityRaw: any, rawExt: any): Promise<Array<{
        name: string;
        value: string;
    }>>;
    private display;
    private log;
}
