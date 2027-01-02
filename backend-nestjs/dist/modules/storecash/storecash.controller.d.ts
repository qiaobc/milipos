import { StoreCashService } from './storecash.service';
export declare class StoreCashController {
    private service;
    constructor(service: StoreCashService);
    deposits(q: any): Promise<{
        list: any[];
        total: number;
        page: number;
        size: number;
    }>;
    deposit(id: string): Promise<any>;
    saveDeposit(body: any): Promise<{
        id: number;
        depositNo?: undefined;
        audited?: undefined;
    } | {
        id: number;
        depositNo: string;
        audited: boolean;
    }>;
    auditDeposit(id: string): Promise<{
        id: number;
        posted: boolean;
        repeat: boolean;
    } | {
        id: number;
        posted: boolean;
        repeat?: undefined;
    }>;
    cancelDeposit(id: string): Promise<{
        id: number;
        posted: boolean;
    }>;
    voidDeposit(id: string): Promise<{
        id: number;
    }>;
    bills(q: any): Promise<{
        list: any[];
        total: number;
        page: number;
        size: number;
    }>;
    bill(id: string): Promise<any>;
    saveBill(body: any): Promise<{
        id: number;
        billNo?: undefined;
        audited?: undefined;
    } | {
        id: number;
        billNo: string;
        audited: boolean;
    }>;
    auditBill(id: string): Promise<{
        id: number;
        posted: boolean;
        repeat: boolean;
    } | {
        id: number;
        posted: boolean;
        repeat?: undefined;
    }>;
    cancelBill(id: string): Promise<{
        id: number;
        posted: boolean;
    }>;
    voidBill(id: string): Promise<{
        id: number;
    }>;
    reconcile(q: any): Promise<{
        startDate: string;
        endDate: string;
        list: {
            day: string;
            saleCash: string;
            refundCash: string;
            income: string;
            expense: string;
            shouldDeposit: string;
            deposited: string;
            diff: string;
            ok: boolean;
        }[];
        summary: {
            saleCash: string;
            refundCash: string;
            income: string;
            expense: string;
            shouldDeposit: string;
            deposited: string;
            diff: string;
            badDays: number;
        };
    }>;
}
