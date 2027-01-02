import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Request, Response } from 'express';
import { BizException, Code, Result } from './result';

/** 全局异常过滤器：业务错误 HTTP 状态码恒为 200，靠 code 区分（Windows 收银台按 code 判断）。
 *  例外：路由不存在（404）返回真实 404，便于监控与外部探测区分"接口不存在"和"业务失败"。 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  catch(exception: any, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    let code: number = Code.SYSTEM_ERROR;
    let message = '系统繁忙，请稍后重试';
    let httpStatus = 200;

    if (exception instanceof BizException) {
      code = exception.code;
      message = exception.message;
    } else if (exception instanceof HttpException) {
      const status = exception.getStatus();
      if (status === 401) { code = Code.UNAUTHORIZED; message = '未登录或令牌已过期'; }
      else if (status === 403) { code = Code.FORBIDDEN; message = '无权限访问'; }
      else if (status === 404) { code = Code.PARAM_ERROR; message = exception.message; httpStatus = 404; }
      else { code = Code.PARAM_ERROR; message = exception.message; }
    } else if (exception?.code === 'ER_DUP_ENTRY') {
      code = Code.IDEMPOTENT_CONFLICT;
      message = '重复请求（幂等冲突）';
    }

    // 401 例外：只对「后台网页」请求返回真实 401，让网关/监控能统计到登录失效。
    // Windows 收银台、安卓收款机、H5 会员端都靠 code=2001 判断（HTTP 恒 200），
    // 它们不带这个头，行为保持不变 —— 改认证状态码不能顺手把收银台打挂。
    // 且必须「确实带了令牌」才算登录失效：登录前页面会拉 /settings/rounding 这类公开配置，
    // 那种请求本来就该 200，不能因为缺令牌抛 401 让前端误判成掉线。
    if (
      code === Code.UNAUTHORIZED &&
      String(req.headers['x-client'] || '') === 'web-admin' &&
      /^Bearer\s+\S+/.test(String(req.headers['authorization'] || ''))
    ) {
      httpStatus = 401;
    }

    // 404 是扫描器/爬虫的日常噪音，不当成错误刷日志
    if (httpStatus === 404) this.logger.warn(`${req.method} ${req.url} -> 404`);
    else this.logger.error(`${req.method} ${req.url} -> code=${code} ${message}`, exception?.stack);
    res.status(httpStatus).json(Result.fail(code, message));
  }
}
