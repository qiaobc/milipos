import { DocFlowService } from './doc-flow.service';
export declare class DocFlowController {
    private service;
    constructor(service: DocFlowService);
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
    current(kind: string, no: string): Promise<{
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
    recent(limit?: string): Promise<{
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
    apply(body: any): Promise<{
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
    backfill(body: any): Promise<{
        result: {
            kind: string;
            label: string;
            docs: number;
            logs: number;
        }[];
        totalLogs: number;
    }>;
}
