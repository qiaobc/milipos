export interface PackageNorm {
    name: string;
    factor: number;
    barcode: string | null;
    salePrice: number | null;
    isBase: boolean;
    sort: number;
}
export interface PackageBrief {
    name: string;
    factor: any;
    isBase?: any;
}
export declare function normalizePackages(input: any): PackageNorm[] | undefined;
export declare function baseName(pkgs?: PackageBrief[]): string;
export declare function splitQty(qty: any, pkgs?: PackageBrief[]): string;
export declare function toBaseQty(qty: any, factor: any): number;
