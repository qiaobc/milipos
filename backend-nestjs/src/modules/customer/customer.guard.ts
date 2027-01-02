import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { BizException, Code } from '../../common/result';

/**
 * 顾客端鉴权：和后台员工账号完全两套。
 * 员工令牌 payload 带 uid，顾客令牌带 mid + typ='m'，互不认。
 * 顾客接口不走 JwtGuard（它认的是员工上下文），只走这个守卫。
 */
@Injectable()
export class CustomerGuard implements CanActivate {
  constructor(private jwt: JwtService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req: any = ctx.switchToHttp().getRequest();
    const header = req.headers['authorization'] || '';
    const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) throw new BizException(Code.UNAUTHORIZED, '请先登录');
    try {
      const payload: any = await this.jwt.verifyAsync(token);
      if (payload?.typ !== 'm' || !payload?.mid) throw new Error('bad token');
      req.memberId = Number(payload.mid);
      return true;
    } catch {
      throw new BizException(Code.UNAUTHORIZED, '登录已过期，请重新登录');
    }
  }
}
