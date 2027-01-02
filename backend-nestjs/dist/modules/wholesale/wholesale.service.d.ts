import { DbService } from '../../infra/db';
import { SequenceService } from '../../infra/sequence';
import { InventoryCoreService } from '../supply/inventory-core.service';
import { BatchService } from '../supply/batch.service';
import { CodeService } from '../../infra/code';
export declare class WholesaleService {
    private db;
    private seq;
    private inv;
    private codes;
    private batch;
    constructor(db: DbService, seq: SequenceService, inv: InventoryCoreService, codes: CodeService, batch: BatchService);
    levels(): Promise<{
        id: number;
        storeId: number;
        name: any;
        rate: number;
        isDefault: boolean;
        remark: any;
        status: number;
    }[]>;
    saveLevel(body: any): Promise<{
        id: number;
    }>;
    private setDefaultLevel;
    deleteLevel(id: number): Promise<{
        ok: boolean;
    }>;
    customersPaged(q: any): Promise<{
        total: number;
        page: number;
        size: number;
        list: {
            id: number;
            name: any;
            code: any;
            area: any;
            levelId: number | null;
            levelName: any;
            rate: number;
            contact: any;
            phone: any;
            address: any;
            remark: any;
            balance: number;
            status: number;
            creditLimit: number;
            creditBalance: number;
            creditAvailable: number;
            createdAt: any;
        }[];
    }>;
    saveCustomer(body: any): Promise<{
        id: number;
    }>;
    deleteCustomer(id: number): Promise<{
        ok: boolean;
    }>;
    productsFor(q: any): Promise<{
        productId: number;
        name: any;
        sku: any;
        barcode: any;
        unit: any;
        salePrice: number;
        costPrice: number;
        price: number;
        priceFrom: string;
        priceFromText: string;
    }[]>;
    ordersPaged(q: any): Promise<{
        total: number;
        page: number;
        size: number;
        list: {
            id: number;
            orderNo: any;
            customerId: number;
            customerName: any;
            levelName: any;
            totalQty: number;
            totalAmount: number;
            costAmount: number;
            profitAmount: number;
            returnAmount: number;
            status: number;
            remark: any;
            createdAt: any;
            shippedAt: any;
        }[];
    }>;
    orderDetail(id: number): Promise<{
        id: number;
        orderNo: any;
        customerId: number;
        customerName: any;
        contact: any;
        phone: any;
        levelName: any;
        totalQty: number;
        totalAmount: number;
        costAmount: number;
        profitAmount: number;
        returnAmount: number;
        status: number;
        remark: any;
        createdAt: any;
        shippedAt: any;
        items: {
            productId: number;
            productName: any;
            qty: number;
            price: number;
            amount: number;
            costPrice: number;
        }[];
    }>;
    createOrder(body: any): Promise<{
        id: number;
        orderNo: string;
        payType: number;
    }>;
    private operatorName;
    private assertCustomer;
    private writeCreditLedger;
    private priceItems;
    shipOrder(id: number): Promise<{
        ok: boolean;
    }>;
    cancelOrder(id: number): Promise<{
        ok: boolean;
    }>;
    private orderStatusText;
    returnsPaged(q: any): Promise<{
        total: number;
        page: number;
        size: number;
        list: {
            id: number;
            returnNo: any;
            relatedNo: any;
            customerId: number;
            customerName: any;
            totalAmount: number;
            status: number;
            remark: any;
            createdAt: any;
        }[];
    }>;
    returnDetail(id: number): Promise<{
        id: number;
        returnNo: any;
        relatedNo: any;
        customerId: number;
        customerName: any;
        totalAmount: number;
        status: number;
        remark: any;
        createdAt: any;
        items: {
            productId: number;
            productName: any;
            qty: number;
            price: number;
            amount: number;
        }[];
    }>;
    returnable(orderId: number): Promise<{
        orderId: number;
        orderNo: any;
        customerId: number;
        items: {
            productId: number;
            productName: any;
            qty: number;
            returned: number;
            canReturn: number;
            price: number;
        }[];
    }>;
    createReturn(body: any): Promise<{
        id: number;
        returnNo: string;
    }>;
    confirmReturn(id: number): Promise<{
        ok: boolean;
    }>;
    cancelReturn(id: number): Promise<{
        ok: boolean;
    }>;
    customerPrices(customerId: number, q: any): Promise<{
        customerId: number;
        customerName: any;
        creditLimit: number;
        creditBalance: number;
        records: {
            id: number;
            productId: number;
            productName: any;
            barcode: any;
            sku: any;
            salePrice: number;
            levelPrice: number | null;
            price: number;
            source: number;
            sourceText: string;
            lastOrderNo: any;
            updatedAt: any;
            updatedBy: any;
        }[];
    }>;
    saveCustomerPrice(body: any): Promise<{
        ok: boolean;
    }>;
    deleteCustomerPrice(customerId: number, productId: number): Promise<{
        ok: boolean;
    }>;
    creditOverview(q: any): Promise<{
        list: {
            id: number;
            name: any;
            code: any;
            phone: any;
            levelName: any;
            creditLimit: number;
            creditBalance: number;
            creditAvailable: number;
        }[];
        total: number;
        summary: {
            debt: number;
            quota: number;
            debtCustomers: number;
        };
    }>;
    creditLedger(q: any): Promise<{
        customerId: number;
        customerName: any;
        creditLimit: number;
        creditBalance: number;
        list: {
            id: number;
            bizType: number;
            bizTypeText: string;
            billNo: any;
            amount: number;
            balance: number;
            remark: any;
            operator: any;
            createdAt: any;
        }[];
        total: number;
    }>;
    createRepay(body: any): Promise<{
        repayNo: string;
        before: number;
        after: number;
    }>;
    repays(q: any): Promise<{
        list: {
            id: number;
            repayNo: any;
            customerId: number;
            customerName: any;
            amount: number;
            payMethod: any;
            beforeBalance: number;
            afterBalance: number;
            remark: any;
            operator: any;
            status: number;
            createdAt: any;
        }[];
        total: number;
    }>;
}
