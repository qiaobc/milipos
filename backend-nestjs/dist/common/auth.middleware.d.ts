import { NestMiddleware } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NextFunction, Request, Response } from 'express';
import { AuthContextService } from '../infra/auth-context.service';
import { CacheService } from '../infra/cache';
import { DbService } from '../infra/db';
export declare class AuthMiddleware implements NestMiddleware {
    private jwt;
    private authCtx;
    private cache;
    private db;
    constructor(jwt: JwtService, authCtx: AuthContextService, cache: CacheService, db: DbService);
    private ipOf;
    private uaOf;
    private noteSessionEnd;
    private idleMinutes;
    private touchWebSession;
    use(req: Request, res: Response, next: NextFunction): Promise<void>;
}
