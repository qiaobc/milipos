import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { BizException, Code } from '../common/result';
import { requestContext } from '../common/context';
import { PERM_KEY } from './require-perm.decorator';
import { OPEN_API_KEY } from '../modules/open/open.decorator';

/**
 * 权限守卫（全局注册）：只在接口声明了 @RequirePerm 时生效。
 * 登录态仍由 JwtGuard / AuthMiddleware 负责，这里只判断「这个角色能不能做这个动作」。
 */
@Injectable()
export class PermGuard implements CanActivate {
  // 已告警过的接口，避免每个请求刷日志
  private static readonly audited = new Set<string>();

  constructor(private reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    // 开放接口（1.42.0）：带 @OpenApi() 的接口认应用签名、不认员工权限码，
    // 这里必须显式放行，否则会被下面的「未声明 @RequirePerm」审计甚至 PERM_STRICT 拦掉。
    // 只是放行本守卫，登录态与身份由 OpenGuard 自己负责，不会影响其它 /api/* 路由。
    const isOpenApi = this.reflector.getAllAndOverride<boolean>(OPEN_API_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (isOpenApi) return true;
    const codes = this.reflector.getAllAndOverride<string[]>(PERM_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!codes || !codes.length) {
      // 审计（V1.10.1）：没有声明 @RequirePerm 的写接口，第一次被调用时打一条告警，
      // 让"漏注解 = 人人可调"变成看得见的清单；行为维持放行，不打断营业。
      // 需要灰度收紧时设环境变量 PERM_STRICT=1，这类接口直接拒绝。
      const req: any = ctx.switchToHttp().getRequest();
      const method = String(req?.method || '');
      if (method && method !== 'GET' && method !== 'HEAD') {
        const key = method + ' ' + String(req?.route?.path || req?.path || '');
        if (!PermGuard.audited.has(key)) {
          PermGuard.audited.add(key);
          console.warn('[perm-audit] 写接口未声明 @RequirePerm：' + key);
        }
        if (process.env.PERM_STRICT === '1') {
          throw new BizException(Code.FORBIDDEN, '该接口未配置权限，已按严格模式拒绝');
        }
      }
      return true;
    }
    const user = requestContext.getStore()?.user;
    if (!user) throw new BizException(Code.UNAUTHORIZED, '未登录或令牌已过期');
    if (user.isSuper) return true;
    if (codes.some((c) => (user.permCodes || []).includes(c))) return true;
    throw new BizException(Code.FORBIDDEN, '无操作权限，请联系店长授权');
  }
}
