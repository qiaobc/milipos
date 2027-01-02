import { DbService } from '../../infra/db';
import { ChannelFactory } from '../payment/channel.factory';
import { FusionConfigService } from './fusion-config.service';
export declare class FusionPosService {
    private db;
    private cfgSvc;
    private channels;
    private readonly logger;
    private http;
    constructor(db: DbService, cfgSvc: FusionConfigService, channels: ChannelFactory);
    order(body: any): Promise<Record<string, any>>;
    query(body: any): Promise<Record<string, any>>;
    refund(body: any): Promise<Record<string, any>>;
    refundQuery(body: any): Promise<Record<string, any>>;
    authCallback(body: any): Promise<{
        result_code: string;
        error_msg: string;
    }>;
    provision(body: any): Promise<any>;
    authorize(body: any): Promise<any>;
    bindState(shopId: string): Promise<any>;
    deviceCreate(body: any): Promise<any>;
    deviceQuery(shopId: string, shortKey: string): Promise<any>;
    deviceUnbind(body: any): Promise<any>;
    deviceDelete(body: any): Promise<any>;
    deviceUpdate(body: any): Promise<any>;
    listOrders(q: any): Promise<{
        list: any[];
        total: number;
        page: number;
        size: number;
        paid: any;
        paying: any;
    }>;
    listRefunds(q: any): Promise<{
        list: any[];
        total: number;
        page: number;
        size: number;
    }>;
    selfCheck(): Promise<{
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
    private assertReady;
    private callPlatform;
    private precheck;
    private verify;
    private money;
    private findOrder;
    private findRefund;
    private orderSnapshot;
    private refundSnapshot;
    private reply;
}
