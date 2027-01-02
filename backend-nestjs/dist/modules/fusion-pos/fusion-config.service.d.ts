import { DbService } from '../../infra/db';
export interface FusionConfig {
    program_id: string;
    app_secret: string;
    agent_id: string;
    brand_id: string;
    api_base: string;
    pay_channel: string;
    mode: string;
    enabled: number;
}
export declare class FusionConfigService {
    private db;
    private cache;
    constructor(db: DbService);
    get(force?: boolean): Promise<FusionConfig>;
    save(patch: Partial<FusionConfig>): Promise<FusionConfig>;
    mask(cfg: FusionConfig): {
        app_secret: string;
        app_secret_set: boolean;
        program_id: string;
        agent_id: string;
        brand_id: string;
        api_base: string;
        pay_channel: string;
        mode: string;
        enabled: number;
    };
}
