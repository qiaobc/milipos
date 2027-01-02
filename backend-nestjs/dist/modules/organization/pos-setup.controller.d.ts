import { DbService } from '../../infra/db';
export declare class PosSetupController {
    private db;
    constructor(db: DbService);
    probe(storeCode: string): Promise<{
        store_id: number;
        store_code: string;
        store_name: string;
        store_type: number;
        warehouse_id: number;
        warehouse_code: string;
        warehouse_name: string;
        server_time: string;
    }>;
}
