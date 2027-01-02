import { UploadService } from './upload.service';
export declare class UploadController {
    private service;
    constructor(service: UploadService);
    productImage(body: any): {
        url: string;
        size: number;
    };
    memberAvatar(body: any): {
        url: string;
        size: number;
    };
}
