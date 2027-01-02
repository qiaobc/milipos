import { FusionConfigService } from './fusion-config.service';
import { FusionPosService } from './fusion-pos.service';
export declare class FusionPosAdminController {
    private cfg;
    private svc;
    constructor(cfg: FusionConfigService, svc: FusionPosService);
    config(): Promise<{
        app_secret: string;
        app_secret_set: boolean;
        program_id: string;
        agent_id: string;
        brand_id: string;
        api_base: string;
        pay_channel: string;
        mode: string;
        enabled: number;
    }>;
    save(body: any): Promise<{
        app_secret: string;
        app_secret_set: boolean;
        program_id: string;
        agent_id: string;
        brand_id: string;
        api_base: string;
        pay_channel: string;
        mode: string;
        enabled: number;
    }>;
    selfcheck(): Promise<{
        ok: boolean;
        message: string;
        enabled?: undefined;
        mode?: undefined;
        pay_channel?: undefined;
        program_id?: undefined;
        api_base?: undefined;
        endpoints?: undefined;
    } | {
        ok: boolean;
        message: string;
        enabled: boolean;
        mode: string;
        pay_channel: string;
        program_id: string;
        api_base: string;
        endpoints: {
            order: string;
            query: string;
            refund: string;
            refundquery: string;
            authCallback: string;
        };
    }>;
    provision(body: any): Promise<any>;
    authorize(body: any): Promise<any>;
    bindState(shopId: string): Promise<any>;
    deviceCreate(body: any): Promise<any>;
    deviceQuery(shopId: string, shortKey: string): Promise<any>;
    deviceUnbind(body: any): Promise<any>;
    deviceDelete(body: any): Promise<any>;
    deviceUpdate(body: any): Promise<any>;
    orders(q: any): Promise<{
        list: any[];
        total: number;
        page: number;
        size: number;
        paid: any;
        paying: any;
    }>;
    refunds(q: any): Promise<{
        list: any[];
        total: number;
        page: number;
        size: number;
    }>;
}
