import { DbService } from '../../infra/db';
export type CfgType = 'switch' | 'number' | 'text' | 'select' | 'checks';
export interface CfgItem {
    key: string;
    label: string;
    type: CfgType;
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
}
export interface CfgSection {
    name: string;
    note?: string;
    items: CfgItem[];
}
export interface CfgTab {
    key: string;
    name: string;
    sections: CfgSection[];
}
export interface CfgLink {
    name: string;
    page: string;
    perm: string;
    desc?: string;
}
export interface CfgCategory {
    key: string;
    name: string;
    tabs: CfgTab[];
    links?: CfgLink[];
}
export declare const CONFIG_CATEGORIES: CfgCategory[];
export declare class ConfigCenterService {
    private db;
    constructor(db: DbService);
    describe(): Promise<{
        categories: {
            key: string;
            name: string;
            links: CfgLink[];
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
                        type: CfgType;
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
    save(body: any, reqOrigin?: string): Promise<{
        categories: {
            key: string;
            name: string;
            links: CfgLink[];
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
                        type: CfgType;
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
    private parse;
}
