import { ReceiptReviewService } from './receipt-review.service';
export declare class ReceiptReviewController {
    private service;
    constructor(service: ReceiptReviewService);
    list(q: any): Promise<{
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
    stats(q: any): Promise<{
        total: number;
        avg: number;
        goodRate: number;
        bad: number;
        dist: {
            score: number;
            count: number;
        }[];
    }>;
    reply(id: string, body: any): Promise<{
        id: number;
        reply: string;
    }>;
    setStatus(id: string, body: any): Promise<{
        id: number;
        status: number;
    }>;
    posUrl(no: string, req: any): Promise<{
        url: string;
        tags: string[];
    }>;
}
