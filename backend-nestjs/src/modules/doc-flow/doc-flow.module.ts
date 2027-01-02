import { Module } from '@nestjs/common';
import { DocFlowController } from './doc-flow.controller';
import { DocFlowService } from './doc-flow.service';

/**
 * 单据流转模块：只读字典/轨迹 + 受管单据的统一流转入口。
 * 表结构由 infra/schema-registry 声明、启动自愈迁移创建，这里不建表。
 */
@Module({
  controllers: [DocFlowController],
  providers: [DocFlowService],
  exports: [DocFlowService],
})
export class DocFlowModule {}
