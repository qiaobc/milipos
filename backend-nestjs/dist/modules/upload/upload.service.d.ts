export declare class UploadService {
    private dir;
    saveImage(body: any): {
        url: string;
        size: number;
    };
    saveMemberAvatar(body: any): {
        url: string;
        size: number;
    };
    private saveTo;
}
