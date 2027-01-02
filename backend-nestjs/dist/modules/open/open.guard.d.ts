import { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { OpenService } from './open.service';
export declare class OpenGuard implements CanActivate {
    private readonly reflector;
    private readonly service;
    constructor(reflector: Reflector, service: OpenService);
    canActivate(ctx: ExecutionContext): Promise<boolean>;
    private injectContext;
}
