import { DbService } from '../infra/db';
export declare const CORS_DEFAULT_ORIGINS: string[];
export declare function parseOrigins(raw: any): string[];
export declare function matchOrigin(origin: string, list: string[]): boolean;
export declare function markCorsDirty(): void;
export declare function resolveOrigins(db: DbService): Promise<string[]>;
export declare function isOriginAllowed(db: DbService, origin: string): Promise<boolean>;
export declare function originOfRequest(req: any): string;
