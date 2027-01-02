import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, map } from 'rxjs';
import { Result } from './result';

/** 自动包装成功响应为统一结构；已带 code 字段的（异常过滤器产物）原样放行 */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<any> {
    return next.handle().pipe(
      map((data) => {
        // 只认异常过滤器那种带 code + msg + timestamp 的完整信封；
        // 业务数据里也可能有 code 字段（如促销单的单据编号），不能因为同名就跳过包装
        if (data && typeof data === 'object' && 'code' in data && 'msg' in data && 'timestamp' in data) return data;
        return Result.ok(data);
      }),
    );
  }
}
