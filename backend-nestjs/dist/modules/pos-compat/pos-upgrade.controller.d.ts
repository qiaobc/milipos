import { PosCompatService } from './pos-compat.service';
export declare class PosUpgradeController {
    private service;
    constructor(service: PosCompatService);
    clientVersion(v: string): Promise<{
        ok: boolean;
        latest: string;
        notes: string;
        size: number;
        sha256: string;
        filename: string;
        has_file: boolean;
        has_update: boolean;
        pkg_url: string;
        disk_url: string;
        disk_pwd: string;
    }>;
    clientDownload(v: string, res: any): Promise<any>;
}
