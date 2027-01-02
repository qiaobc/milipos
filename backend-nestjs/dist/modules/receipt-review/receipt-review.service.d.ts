import { DbService } from '../../infra/db';
export declare const REVIEW_TAGS: string[];
export declare class ReceiptReviewService {
    private db;
    constructor(db: DbService);
    private secret;
    sign(no: string): Promise<string>;
    private checkToken;
    private cfgValue;
    private absolute;
    buildUrl(orderNo: string, storeId: number, host?: string, proto?: string): Promise<string>;
    posUrl(orderNo: string, host?: string, proto?: string): Promise<{
        url: string;
        tags: string[];
    }>;
    info(no: string, t: string): Promise<{
        ok: boolean;
        storeName: any;
        orderNo: any;
        amount: string;
        paidAt: any;
        cashier: any;
        done: boolean;
        score: number | null;
        tags: string[];
    }>;
    submit(body: any): Promise<{
        ok: boolean;
        done: boolean;
        already: boolean;
        score: number;
    } | {
        ok: boolean;
        done: boolean;
        score: number;
        already?: undefined;
    }>;
    list(q?: any): Promise<{
        list: any[];
        total: number;
        page: number;
        size: number;
        stats: {
            total: number;
            avg: number;
            goodRate: number;
            bad: number;
            dist: {
                score: number;
                count: number;
            }[];
        };
    }>;
    stats(q?: any): Promise<{
        total: number;
        avg: number;
        goodRate: number;
        bad: number;
        dist: {
            score: number;
            count: number;
        }[];
    }>;
    reply(id: number, text: string): Promise<{
        id: number;
        reply: string;
    }>;
    setStatus(id: number, status: number): Promise<{
        id: number;
        status: number;
    }>;
    qrPng(text: string, size: number): Promise<Buffer<ArrayBufferLike>>;
}
