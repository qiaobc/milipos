import type { Response } from 'express';
import { CustomerService } from './customer.service';
export declare class CustomerController {
    private service;
    constructor(service: CustomerService);
    login(body: {
        account?: string;
        password?: string;
    }): Promise<{
        token: string;
        mustChange: boolean;
        member: {
            id: number;
            name: any;
            memberNo: any;
            cardNo: any;
            phone: string | null;
            balance: string;
            points: number;
            storeId: number;
            storeName: any;
            categoryName: any;
            createdAt: string | null;
        };
    }>;
    changePassword(req: any, body: any): Promise<{
        changed: boolean;
    }>;
    me(req: any): Promise<{
        couponCount: number;
        signedToday: boolean;
        signStreak: number;
        signPoints: number;
        mustChange: boolean;
        totalConsumption: string;
        consumptionCount: number;
        totalRecharge: string;
        birthday: string | null;
        id: number;
        name: any;
        memberNo: any;
        cardNo: any;
        phone: string | null;
        balance: string;
        points: number;
        storeId: number;
        storeName: any;
        categoryName: any;
        createdAt: string | null;
    }>;
    signIn(req: any): Promise<{
        points: number;
        totalPoints: number;
        signStreak: number;
    }>;
    orders(req: any, q: any): Promise<{
        total: number;
        page: number;
        size: number;
        records: {
            id: number;
            orderNo: any;
            storeName: any;
            qty: number;
            amount: string;
            refunded: string;
            payment: string;
            status: number;
            statusText: string;
            time: string | null;
        }[];
    }>;
    pointsLog(req: any, q: any): Promise<{
        total: number;
        page: number;
        size: number;
        records: {
            id: number;
            changeType: number;
            changeTypeText: string;
            points: number;
            pointsAfter: number | null;
            relatedNo: any;
            remark: any;
            time: string | null;
        }[];
    }>;
    coupons(req: any, status?: string): Promise<{
        counts: {
            unused: number;
            used: number;
            expired: number;
        };
        records: {
            id: number;
            code: any;
            status: number;
            name: any;
            label: string;
            sub: string;
            expireAt: string | null;
            usedAt: string | null;
            orderNo: any;
        }[];
    }>;
    couponMall(req: any): Promise<{
        points: number;
        records: {
            id: number;
            name: any;
            label: string;
            sub: string;
            points: number;
            validText: string;
            stock: number | null;
            mine: number;
            limit: number;
            soldOut: boolean;
            limitReached: boolean;
            canExchange: boolean;
        }[];
    }>;
    exchange(req: any, body: any): Promise<{
        totalPoints: number;
        code: string;
        name: any;
        need: number;
        expireAt: string | null;
    }>;
    saleMall(req: any): Promise<{
        balance: string;
        records: {
            id: number;
            name: any;
            label: string;
            sub: string;
            price: string;
            priceNum: number;
            validText: string;
            stock: number | null;
            mine: number;
            limit: number;
            soldOut: boolean;
            limitReached: boolean;
            canBuy: boolean;
        }[];
    }>;
    saleBuy(req: any, body: any): Promise<{
        paid: boolean;
        orderNo: string;
        name: any;
        price: string;
        code: string;
        expireAt: string | null;
        balance: string;
        mode: string;
        qrCode?: undefined;
    } | {
        mode: string;
        demo: boolean;
        orderNo: string;
        paid: boolean;
        code: any;
        name: any;
        balance: null;
        expireAt?: undefined;
        price?: undefined;
        qrCode?: undefined;
    } | {
        mode: string;
        demo: boolean;
        orderNo: string;
        paid: boolean;
        code: string;
        expireAt: string | null;
        name: any;
        balance: null;
        price?: undefined;
        qrCode?: undefined;
    } | {
        paid: boolean;
        orderNo: string;
        name: any;
        price: string;
        qrCode: string;
        mode: string;
        code?: undefined;
        expireAt?: undefined;
        balance?: undefined;
    }>;
    saleOrder(req: any, orderNo: string): Promise<{
        status: number;
        paid: boolean;
        code: any;
        name: any;
        message: string;
    } | {
        status: number;
        paid: boolean;
        name: any;
        message: any;
        code?: undefined;
    } | {
        status: number;
        paid: boolean;
        orderNo: string;
        code: any;
        name: any;
        balance: null;
        expireAt?: undefined;
        message?: undefined;
    } | {
        status: number;
        paid: boolean;
        orderNo: string;
        code: string;
        expireAt: string | null;
        name: any;
        balance: null;
        message?: undefined;
    }>;
    entryQr(req: any, res: Response, size?: string): Promise<void>;
    qr(text: string, size: string, res: Response): Promise<void>;
    couponBarcode(req: any, code: string, scale: string, res: Response): Promise<void>;
    couponQr(req: any, code: string, size: string, res: Response): Promise<void>;
}
