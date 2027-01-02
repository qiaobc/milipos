import { DbLike } from '../infra/db';
export declare const DEFAULT_MEMBER_PWD = "123456";
export declare const DEFAULT_PWD_HASH = "$2a$10$vFkXce3ZKAU6mQtHtJrsnOsq5Ju.qEdSM/UsQwvOcLmeVC.06jwTm";
export declare function hashPwd(pwd: string): string;
export declare function checkPwd(pwd: string, hash: string): boolean;
export declare function ensureMemberAccount(db: DbLike, memberId: number, opts?: {
    reset?: boolean;
}): Promise<void>;
export declare function assertPwdStrength(pwd: string): void;
