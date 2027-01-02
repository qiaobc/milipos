export type ClientSource = 'WEB' | 'ANDROID' | 'SELF' | 'WINDOWS' | 'MOBILE';
export declare const CLIENT_SOURCE_TEXT: Record<string, string>;
export declare function clientSourceText(src?: string | null): string;
export declare function isSelfClientId(clientId?: string | null): boolean;
export declare function isBrowserUa(ua?: string | null): boolean;
export declare function detectClientPlatform(req: any): string;
export declare function webMachineLabel(platform?: string | null): string;
export declare function clientSourceFullText(src?: string | null, platform?: string | null): string;
export declare function detectClientSource(req: any, fallback: ClientSource, clientId?: string): ClientSource;
