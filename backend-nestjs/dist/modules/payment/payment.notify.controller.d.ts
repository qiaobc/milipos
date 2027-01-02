import { PaymentService } from './payment.service';
export declare class PaymentNotifyController {
    private service;
    constructor(service: PaymentService);
    notify(channel: string, body: Record<string, string>): Promise<string>;
}
