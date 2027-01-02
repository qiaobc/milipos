import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { BizException, Code } from '../common/result';
import { requestContext } from '../common/context';

/**
 * 鉴权守卫：只做检查，登录态由 AuthMiddleware 解析 JWT 后写入 AsyncLocalStorage。
 * 这样中间件用 run(next) 包裹整条请求链，service 层可稳定读取上下文。
 */
@Injectable()
export class JwtGuard implements CanActivate {
  canActivate(_ctx: ExecutionContext): boolean {
    const user = requestContext.getStore()?.user;
    if (!user) throw new BizException(Code.UNAUTHORIZED, '未登录或令牌已过期');
    return true;
  }
}
