import { DbService } from '../../infra/db';
export declare class AnalysisService {
    private db;
    private readonly map;
    constructor(db: DbService);
    meta(): {
        groups: {
            group: string;
            items: {
                key: string;
                name: string;
                desc: string;
            }[];
        }[];
        total: number;
    };
    titleOf(key: string): string;
    private today;
    private addDays;
    private scopeStore;
    private execOne;
    run(key: string, q: any): Promise<{
        key: string;
        name: string;
        group: string;
        desc: string;
        from: string;
        to: string;
        storeId: number;
        allStores: boolean;
        cols: import("./reports.sales").RepCol[];
        rows: any[];
        totals: import("./reports.sales").RepTotal[];
        count: number;
        limit: number;
    }>;
    private stamp;
    private hintOf;
    health(q: any): Promise<{
        checkedAt: string;
        from: string;
        to: string;
        limit: number;
        storeId: number;
        allStores: boolean;
        total: number;
        okCnt: number;
        emptyCnt: number;
        errCnt: number;
        costMs: number;
        items: any[];
    }>;
}
