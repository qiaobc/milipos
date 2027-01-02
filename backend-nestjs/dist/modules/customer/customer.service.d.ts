import { JwtService } from '@nestjs/jwt';
import { DbService } from '../../infra/db';
import { ChannelFactory } from '../payment/channel.factory';
export declare class CustomerService {
    private db;
    private jwt;
    private channels;
    constructor(db: DbService, jwt: JwtService, channels: ChannelFactory);
    login(account: string, password: string): Promise<{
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
    changePassword(memberId: number, oldPwd: string, newPwd: string, confirm?: string): Promise<{
        changed: boolean;
    }>;
    profile(memberId: number): Promise<{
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
    signIn(memberId: number): Promise<{
        points: number;
        totalPoints: number;
        signStreak: number;
    }>;
    private streak;
    orders(memberId: number, page?: number, size?: number): Promise<{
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
    pointsLog(memberId: number, page?: number, size?: number): Promise<{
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
    coupons(memberId: number, status?: number): Promise<{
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
    assertMyCouponCode(memberId: number, code: string): Promise<{
        code: string;
        status: number;
    }>;
    couponMall(memberId: number): Promise<{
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
    exchange(memberId: number, couponId: number): Promise<{
        totalPoints: number;
        code: string;
        name: any;
        need: number;
        expireAt: string | null;
    }>;
    private genCouponCode;
    private issueCoupon;
    saleMall(memberId: number): Promise<{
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
    buySaleCoupon(memberId: number, couponId: number, payMode: string): Promise<{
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
    mallOrderStatus(memberId: number, orderNo: string): Promise<{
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
    private settleMallOrder;
    private assertBuyable;
    private member;
    private brief;
    private writePoints;
    private couponLabel;
    private validText;
    private payText;
    private maskPhone;
}
