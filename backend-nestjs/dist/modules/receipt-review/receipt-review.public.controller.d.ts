import { ReceiptReviewService } from './receipt-review.service';
export declare class ReceiptReviewPublicController {
    private service;
    constructor(service: ReceiptReviewService);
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
    qr(d: string, s: string, res: any): Promise<void>;
}
