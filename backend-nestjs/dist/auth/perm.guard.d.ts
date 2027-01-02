import { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
export declare class PermGuard implements CanActivate {
    private reflector;
    private static readonly audited;
    constructor(reflector: Reflector);
    canActivate(ctx: ExecutionContext): boolean;
}
