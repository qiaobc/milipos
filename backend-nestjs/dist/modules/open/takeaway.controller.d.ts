import { TakeawayService } from './takeaway.service';
export declare class TakeawayOpenController {
    private readonly takeaway;
    constructor(takeaway: TakeawayService);
    receive(body: any, req: any): Promise<{
        duplicated: boolean;
        localOrderNo: any;
        localOrderId: number;
        storeId?: undefined;
        goodsAmount?: undefined;
    } | {
        duplicated: boolean;
        localOrderId: number;
        localOrderNo: string;
        storeId: number;
        goodsAmount: string;
    }>;
}
