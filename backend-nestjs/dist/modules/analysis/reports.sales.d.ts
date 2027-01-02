export type ColType = 'text' | 'money' | 'int' | 'qty' | 'rate' | 'date';
export interface RepCol {
    k: string;
    label: string;
    type?: ColType;
}
export interface RepTotal {
    label: string;
    value: any;
    type?: ColType;
}
export interface Ctx {
    storeId: number;
    from: string;
    to: string;
    keyword: string;
    limit: number;
    days: number;
    today: string;
    q: <T = any>(sql: string, params?: any[]) => Promise<T[]>;
    one: <T = any>(sql: string, params?: any[]) => Promise<T | null>;
}
export interface RepDef {
    key: string;
    name: string;
    group: string;
    desc?: string;
    cols: RepCol[];
    run: (c: Ctx) => Promise<{
        rows: any[];
        totals?: RepTotal[];
    }>;
}
import { addDaysYmd, ymd } from '../../common/datetime';
import { r2 } from '../../common/number';
declare const C: (k: string, label: string, type?: ColType) => RepCol;
declare const n: (v: any) => number;
declare const pct: (a: any, b: any) => number;
declare const like: (kw: string) => string;
export declare const SALES_REPORTS: RepDef[];
declare const addDays: typeof addDaysYmd;
export { n, r2, pct, like, addDays, C, ymd };
