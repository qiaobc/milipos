import { DbService } from '../../infra/db';
import { SequenceService } from '../../infra/sequence';
import { FinService } from '../fin/fin.service';
export declare class StoreCashService {
    private db;
    private seq;
    private fin;
    constructor(db: DbService, seq: SequenceService, fin: FinService);
    private storeScope;
    private assertDocStore;
    private docAt;
    private pageArgs;
    private amountCents;
    private reviveLedger;
    listDeposits(q?: any): Promise<{
        list: any[];
        total: number;
        page: number;
        size: number;
    }>;
    depositDetail(id: number): Promise<any>;
    saveDeposit(body: any): Promise<{
        id: number;
        depositNo?: undefined;
        audited?: undefined;
    } | {
        id: number;
        depositNo: string;
        audited: boolean;
    }>;
    auditDeposit(id: number): Promise<{
        id: number;
        posted: boolean;
        repeat: boolean;
    } | {
        id: number;
        posted: boolean;
        repeat?: undefined;
    }>;
    cancelDeposit(id: number): Promise<{
        id: number;
        posted: boolean;
    }>;
    voidDeposit(id: number): Promise<{
        id: number;
    }>;
    listBills(q?: any): Promise<{
        list: any[];
        total: number;
        page: number;
        size: number;
    }>;
    billDetail(id: number): Promise<any>;
    saveBill(body: any): Promise<{
        id: number;
        billNo?: undefined;
        audited?: undefined;
    } | {
        id: number;
        billNo: string;
        audited: boolean;
    }>;
    auditBill(id: number): Promise<{
        id: number;
        posted: boolean;
        repeat: boolean;
    } | {
        id: number;
        posted: boolean;
        repeat?: undefined;
    }>;
    cancelBill(id: number): Promise<{
        id: number;
        posted: boolean;
    }>;
    voidBill(id: number): Promise<{
        id: number;
    }>;
    reconcile(q?: any): Promise<{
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
