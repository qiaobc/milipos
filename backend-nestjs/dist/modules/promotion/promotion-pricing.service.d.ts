import Decimal from 'decimal.js';
import { DbService } from '../../infra/db';
export interface PromoHit {
    promotionId: number;
    code: string;
    mode: string;
    scheme: string;
    schemeName: string;
    scope: string;
    memberStack: boolean;
    price: Decimal;
    saving: Decimal;
    amount: Decimal;
    note?: string;
}
export interface OrderPromoResult {
    promotionId?: number;
    code?: string;
    scheme?: string;
    mode?: string;
    schemeName?: string;
    discount: Decimal;
    gifts: string[];
    notes: string[];
}
export interface QuoteLineIn {
    productId: number;
    qty: Decimal | number;
    salePrice?: Decimal | string | number;
    memberPrice?: Decimal | string | number | null;
    categoryId?: number | null;
    brandId?: number | null;
    supplierId?: number | null;
    cost?: Decimal | string | number;
}
export interface QuoteLineOut {
    productId: number;
    qty: number;
    salePrice: number;
    memberPrice?: number;
    basePrice: number;
    finalPrice: number;
    amount: number;
    saved: number;
    promotionId?: number;
    promotionCode?: string;
    mode?: string;
    schemeName?: string;
    note?: string;
}
export interface QuoteResult {
    isMember: boolean;
    lines: QuoteLineOut[];
    original: number;
    promotionDiscount: number;
    payable: number;
    gifts: string[];
    notes: string[];
    orderPromo?: {
        code: string;
        mode: string;
        schemeName: string;
    } | null;
}
export declare class PromotionPricingService {
    private db;
    constructor(db: DbService);
    load(storeId: number, now?: Date): Promise<PromoContext>;
    quote(storeId: number, isMember: boolean, lines: QuoteLineIn[], now?: Date): Promise<QuoteResult>;
    private dateStr;
}
export declare class PromoContext {
    promos: any[];
    itemsByPromo: Map<number, Map<number, any>>;
    constructor(promos: any[], itemsByPromo: Map<number, Map<number, any>>);
    priceOf(p: {
        productId: number;
        categoryId?: number | null;
        brandId?: number | null;
        supplierId?: number | null;
    }, qty: Decimal, isMember: boolean, memberBase: Decimal, saleBase: Decimal): PromoHit | null;
    orderLevel(subtotal: Decimal, qty: Decimal, isMember?: boolean): OrderPromoResult;
    private matchScope;
    private calc;
}
