export declare function buildSignString(params: Record<string, any>): string;
export declare function signOf(params: Record<string, any>, secret: string): string;
export declare function signed(params: Record<string, any>, secret: string): Record<string, any>;
export declare function verifySign(params: Record<string, any>, secret: string): boolean;
export declare function fmtTime(d?: Date): string;
