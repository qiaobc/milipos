export declare function secretKeyConfigured(): boolean;
export declare function looksEncrypted(value: string): boolean;
export declare function migrateSecretValue(value: string): {
    value: string;
    migrated: boolean;
    reason: string;
};
export declare function encryptSecret(plain: string): string;
export declare function decryptSecret(value: string): string;
