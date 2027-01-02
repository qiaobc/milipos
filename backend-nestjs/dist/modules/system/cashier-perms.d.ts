export interface CashierPermItem {
    key: string;
    label: string;
    clientKey?: string;
}
export interface CashierPermGroup {
    key: string;
    label: string;
    items: CashierPermItem[];
}
export declare const CASHIER_PERM_GROUPS: CashierPermGroup[];
export declare const CASHIER_PERM_KEYS: string[];
export declare const CASHIER_PERM_KEY_SET: Set<string>;
