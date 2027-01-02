import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';

/** 健康探针模块：只挂一个不需要鉴权、不写日志的 GET /api/health */
@Module({
  controllers: [HealthController],
})
export class HealthModule {}
