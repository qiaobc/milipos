import { Controller, Get } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';

/**
 * 健康探针（给服务器上的巡检脚本 / 负载均衡用）。
 *
 * 为什么要单独做一个：以前巡检脚本是拿一个故意错账号去 POST /api/auth/login 探活，
 * 结果每 5 分钟往「操作日志」里写一条「登录失败：账号不存在」，
 * 把真正的撞库痕迹埋在噪声里，还会把登录失败计数器刷到锁定。
 *
 * 这个接口：
 *  - 不查库、不写日志、不需要令牌，只回 { ok: true }；
 *  - 只证明 NestJS 进程活着、路由注册正常。
 * 库里通不通由巡检脚本另外用 mysqladmin 判。
 */
@ApiTags('系统')
@Controller('health')
export class HealthController {
  @Get()
  @ApiOperation({ summary: '健康探针（不查库、不写日志）' })
  ping() {
    return { ok: true, service: 'jsh-pos', ts: Date.now() };
  }
}
