import { UpgradeService } from './upgrade.service';
export declare class UpgradeController {
    private svc;
    constructor(svc: UpgradeService);
    info(): Promise<{
        recent: any[];
        root: string;
        versionFile: string;
        currentVersion: string;
        platform: NodeJS.Platform;
        restartCmd: string;
        healthUrl: string;
        manifestUrl: string;
        gitSource: string;
        gitUrl: string;
        gitRepo: string;
        gitRef: string;
        gitHost: string;
        gitTokenSet: boolean;
        gitMirrorRepo: string;
        gitMirrorRef: string;
        gitMirrorHost: string;
        gitMirrorKind: string;
        gitMirror2Repo: string;
        gitMirror2Ref: string;
        gitMirror2Host: string;
        gitMirror3Repo: string;
        gitMirror3Ref: string;
        gitMirror3Host: string;
        gitSources: {
            kind: "cnb" | "gitee" | "github" | "codeup";
            label: string;
            configured: boolean;
            repo: string;
            repoName: string;
            ref: string;
            host: string;
            tokenSet: boolean;
            primary: boolean;
            active: boolean;
        }[];
        gitActiveSource: string;
        gitActiveKind: string;
        gitActiveAt: string;
        sandbox: boolean;
    }>;
    check(manifestUrl?: string): Promise<{
        failover: boolean;
        source: string;
        manifestUrl: string;
        sourceKind: "cnb" | "gitee" | "github" | "codeup";
        current: string;
        latest: string;
        build: string;
        notes: string;
        size: number;
        sql: string[];
        schemaChange: boolean;
        upgradable: boolean;
        versions: ({
            version: string;
            ref: string;
            latest: boolean;
            date: string | undefined;
            notes: string;
        } | {
            version: string;
            ref: string;
            latest: boolean;
            notes: string;
        })[];
        reason: string;
    } | {
        manifestUrl: string;
        current: string;
        latest: string;
        build: string;
        notes: string;
        size: number;
        sql: string[];
        schemaChange: boolean;
        upgradable: boolean;
        reason: string;
    }>;
    apply(body: any): Promise<{
        id: number;
        from: string;
        to: string;
        dryRun: boolean;
    }>;
    status(id: string): Promise<any>;
    history(page?: string, size?: string): Promise<{
        records: any[];
        total: number;
        page: number;
        size: number;
        currentVersion: string;
        rollbackRule: string;
    }>;
    rollback(id: string, body: any): Promise<{
        ok: boolean;
        restoredFrom: string;
        currentBackup: string;
        version: string;
        rolledbackId: number;
    }>;
    backups(): Promise<{
        dir: string;
        keepDays: number;
        minKeep: number;
        count: number;
        sizeBytes: any;
        rollbackCount: number;
        cleanableCount: number;
        items: {
            name: any;
            version: any;
            kind: any;
            sizeBytes: any;
            createdAt: any;
            keep: boolean;
            keepReason: string;
        }[];
    }>;
    cleanBackups(body: any): Promise<{
        keepDays: number;
        mode: string;
        removedCount: number;
        removed: string[];
        freedBytes: number;
    }>;
}
