import { DocAction, DocStatus } from '../../common/doc-flow';
export interface DocKindDef {
    key: string;
    label: string;
    table: string;
    keyCol: string;
    noCol: string;
    statusCol: string;
    timeCol: string;
    toDoc: Record<string, DocStatus>;
    legacyTitle: Record<string, string>;
    actions?: Array<{
        action: DocAction;
        label: string;
        to: string;
        perm?: string;
        danger?: boolean;
    }>;
    sort?: number;
}
export declare function statusKey(v: any): string;
export declare const DOC_KINDS: Record<string, DocKindDef>;
export declare function kindSummaries(): {
    key: string;
    label: string;
    governed: boolean;
    actions: {
        action: DocAction;
        label: string;
        perm: string | null;
        danger: boolean;
    }[];
    statuses: {
        value: string;
        title: string;
        docStatus: DocStatus;
    }[];
}[];
export declare function getKind(key: string): DocKindDef | null;
