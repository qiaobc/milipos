export declare const DOC_STATUS: {
    readonly DRAFT: "draft";
    readonly SUBMITTED: "submitted";
    readonly APPROVED: "approved";
    readonly COMPLETED: "completed";
    readonly VOIDED: "voided";
};
export type DocStatus = (typeof DOC_STATUS)[keyof typeof DOC_STATUS];
export type DocAction = 'submit' | 'withdraw' | 'approve' | 'unapprove' | 'complete' | 'void';
export declare const DOC_ACTION_LIST: DocAction[];
export declare const DOC_TRANSITIONS: Record<DocStatus, Array<{
    action: DocAction;
    to: DocStatus;
}>>;
export declare function nextStatus(from: string | null | undefined, action: DocAction | string): DocStatus | null;
export declare function isDocStatus(v: any): v is DocStatus;
export declare function statusTitle(status: string | null | undefined): string;
export declare function statusColor(status: string | null | undefined): string;
export declare function actionTitle(action: string | null | undefined): string;
export declare function actionsOf(status: string | null | undefined): Array<{
    action: DocAction;
    to: DocStatus;
    label: string;
}>;
export declare function canTransition(from: string | null | undefined, action: DocAction): boolean;
export declare function pathTo(from: string | null | undefined, to: string | null | undefined): DocAction[] | null;
export declare function isFinal(status: string | null | undefined): boolean;
export declare const DOC_FLOW_TABLE = "doc_flow_log";
export interface DocFlowLogEntry {
    kind: string;
    docNo: string;
    docId?: number | null;
    action: DocAction | string;
    from?: string | null;
    to?: string | null;
    reason?: string | null;
    operatorId?: number | null;
    operatorName?: string | null;
    storeId?: number | null;
    source?: string;
}
export declare function logDocTransition(exec: {
    execute: (sql: string, params?: any[]) => Promise<any>;
}, e: DocFlowLogEntry): Promise<void>;
