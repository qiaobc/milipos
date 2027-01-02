import { DbService } from '../../infra/db';
export declare class DocFlowService {
    private readonly db;
    private readonly log;
    constructor(db: DbService);
    meta(): {
        statuses: {
            value: string;
            title: string;
            color: string;
        }[];
        actions: {
            value: import("../../common/doc-flow").DocAction;
            title: string;
        }[];
        kinds: {
            key: string;
            label: string;
            governed: boolean;
            actions: {
                action: import("../../common/doc-flow").DocAction;
                label: string;
                perm: string | null;
                danger: boolean;
            }[];
            statuses: {
                value: string;
                title: string;
                docStatus: import("../../common/doc-flow").DocStatus;
            }[];
        }[];
    };
    current(kind: string, noOrId: string): Promise<{
        kind: string;
        label: string;
        id: number;
        docNo: any;
        legacyStatus: string;
        legacyTitle: string;
        status: import("../../common/doc-flow").DocStatus;
        statusTitle: string;
        statusColor: string;
        canOperate: boolean;
        actions: {
            action: import("../../common/doc-flow").DocAction;
            label: string;
            to: string;
            danger: boolean;
            allowed: boolean;
            hasPerm: boolean;
        }[];
    }>;
    timeline(kind: string, no: string): Promise<{
        id: number;
        action: any;
        actionTitle: string;
        fromStatus: any;
        fromTitle: string;
        toStatus: any;
        toTitle: string;
        reason: any;
        operatorName: any;
        source: string;
        createdAt: any;
    }[]>;
    recent(limit?: number): Promise<{
        id: number;
        kind: any;
        kindLabel: any;
        docNo: any;
        action: any;
        actionTitle: string;
        fromTitle: string;
        toTitle: string;
        operatorName: any;
        source: string;
        createdAt: any;
    }[]>;
    apply(input: {
        kind: string;
        id: number;
        action: string;
        reason?: string;
    }): Promise<{
        kind: string;
        label: string;
        id: number;
        docNo: any;
        legacyStatus: string;
        legacyTitle: string;
        status: import("../../common/doc-flow").DocStatus;
        statusTitle: string;
        statusColor: string;
        canOperate: boolean;
        actions: {
            action: import("../../common/doc-flow").DocAction;
            label: string;
            to: string;
            danger: boolean;
            allowed: boolean;
            hasPerm: boolean;
        }[];
    }>;
    backfill(opts?: {
        kind?: string;
        limit?: number;
        includeOrders?: boolean;
    }): Promise<{
        result: {
            kind: string;
            label: string;
            docs: number;
            logs: number;
        }[];
        totalLogs: number;
    }>;
    private needKind;
}
