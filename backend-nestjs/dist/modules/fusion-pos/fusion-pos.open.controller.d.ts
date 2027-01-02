import { Response } from 'express';
import { FusionPosService } from './fusion-pos.service';
export declare class FusionPosOpenController {
    private svc;
    constructor(svc: FusionPosService);
    order(body: any, res: Response): Promise<void>;
    query(body: any, res: Response): Promise<void>;
    refund(body: any, res: Response): Promise<void>;
    refundQuery(body: any, res: Response): Promise<void>;
    authCallback(body: any, res: Response): Promise<void>;
}
