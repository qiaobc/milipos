export declare class HttpJsonClient {
    private timeoutMs;
    private retries;
    constructor(timeoutMs?: number, retries?: number);
    postJson(url: string, body: any): Promise<any>;
    postForm(url: string, params: Record<string, any>): Promise<any>;
    get(url: string, params: Record<string, any>): Promise<any>;
    private request;
    private tryWrapRaw;
}
