import { ConfigCenterService } from './config-center.service';
export declare class ConfigCenterController {
    private cfg;
    constructor(cfg: ConfigCenterService);
    get(): Promise<{
        categories: {
            key: string;
            name: string;
            links: import("./config-center.service").CfgLink[];
            tabs: {
                key: string;
                name: string;
                sections: {
                    name: string;
                    note: string;
                    items: {
                        value: any;
                        key: string;
                        label: string;
                        type: import("./config-center.service").CfgType;
                        def: any;
                        remark?: string;
                        min?: number;
                        max?: number;
                        step?: number;
                        unit?: string;
                        options?: Array<{
                            label: string;
                            value: any;
                        }>;
                    }[];
                }[];
            }[];
        }[];
    }>;
    save(body: any, req: any): Promise<{
        categories: {
            key: string;
            name: string;
            links: import("./config-center.service").CfgLink[];
            tabs: {
                key: string;
                name: string;
                sections: {
                    name: string;
                    note: string;
                    items: {
                        value: any;
                        key: string;
                        label: string;
                        type: import("./config-center.service").CfgType;
                        def: any;
                        remark?: string;
                        min?: number;
                        max?: number;
                        step?: number;
                        unit?: string;
                        options?: Array<{
                            label: string;
                            value: any;
                        }>;
                    }[];
                }[];
            }[];
        }[];
    }>;
}
