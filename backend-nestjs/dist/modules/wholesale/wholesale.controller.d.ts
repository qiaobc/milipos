import { WholesaleService } from './wholesale.service';
export declare class WholesaleController {
    private service;
    constructor(service: WholesaleService);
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
    delLevel(id: string): Promise<{
        ok: boolean;
    }>;
    customers(q: any): Promise<{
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
    updateCustomer(id: string, body: any): Promise<{
        id: number;
    }>;
    delCustomer(id: string): Promise<{
        ok: boolean;
    }>;
    products(q: any): Promise<{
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
    orders(q: any): Promise<{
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
    orderDetail(id: string): Promise<{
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
    ship(id: string): Promise<{
        ok: boolean;
    }>;
    cancel(id: string): Promise<{
        ok: boolean;
    }>;
    custPrices(id: string, q: any): Promise<{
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
    saveCustPrice(body: any): Promise<{
        ok: boolean;
    }>;
    delCustPrice(id: string, pid: string): Promise<{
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
    returns(q: any): Promise<{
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
    returnDetail(id: string): Promise<{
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
    returnable(id: string): Promise<{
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
    confirmReturn(id: string): Promise<{
        ok: boolean;
    }>;
    cancelReturn(id: string): Promise<{
        ok: boolean;
    }>;
}
