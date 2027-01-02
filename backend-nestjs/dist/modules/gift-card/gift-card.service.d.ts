import { DbService } from '../../infra/db';
import { MemberService } from '../member/member.service';
import { OperationLogService } from '../system/operation-log.service';
export declare class GiftCardService {
    private db;
    private member;
    private opLog;
    constructor(db: DbService, member: MemberService, opLog: OperationLogService);
    private giftCategoryId;
    private genCardNo;
    list(q?: {
        keyword?: string;
        status?: number;
        page?: number;
        size?: number;
    }): Promise<{
        total: number;
        sumBalance: string | null;
        page: number;
        size: number;
        records: {
            id: number;
            memberNo: any;
            cardNo: any;
            name: any;
            status: number;
            statusText: string;
            balance: string | null;
            totalRecharge: string | null;
            storeName: any;
            issueDate: string | null;
            createdAt: string | null;
            remark: any;
        }[];
    }>;
    issue(body: any): Promise<{
        count: number;
        ids: number[];
        cardNos: string[];
    }>;
    sale(id: number, body: any): Promise<{
        externals: {
            channelCode: any;
            channelName: any;
            externalName: any;
            externalNo: any;
            remark: any;
        }[];
        memberCategory: {
            id: number;
            name: string;
            mode: 0 | 1 | 2;
            priceLevel: 1 | 2 | 3;
            discountRate: number;
            memberDay: import("../../common/member-pricing").MemberDayState;
        } | null;
        id: any;
        name: any;
        avatar: any;
        phone: any;
        cardNo: any;
        levelId: any;
        balance: any;
        points: any;
        totalConsumption: any;
        status: any;
        memberCategoryId: any;
        storeId: number | undefined;
        storeName: any;
        memberNo: any;
        origCardNo: any;
        cardType: any;
        registerSource: any;
        joinDate: string | null;
        expireDate: string | null;
        issueDate: string | null;
        issueOrg: any;
        deposit: any;
        remark: any;
        wechatNick: any;
        lunarBirthday: any;
        birthday: string | null;
        idCard: any;
        email: any;
        tel: any;
        gender: any;
        consumptionCount: any;
        totalRecharge: any;
        giftBalance: any;
        electronicChange: any;
        createdAt: string | null;
        taimiPoints: number;
        taimiBalance: number;
        taimiSyncStatus: number;
        taimiSyncMsg: any;
        taimiSyncedAt: string | null;
        taimiChannels: string[];
        channelSnaps: any[];
        ext: Record<string, any>;
    }>;
    voidCard(id: number, reason?: string): Promise<{
        ok: boolean;
    }>;
}
