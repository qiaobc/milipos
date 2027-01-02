import { Module } from '@nestjs/common';
import { FinController } from './fin.controller';
import { FinService } from './fin.service';

/**
 * 账务中心模块：统一账务流水、期间月结、对账。
 * 表（fin_ledger / fin_period / fin_reconcile_run）由 infra/schema-registry 声明，
 * 启动自愈迁移负责创建；服务内部还有一次兜底建表，老升级器不跑 SQL 也不会白屏。
 */
@Module({
  controllers: [FinController],
  providers: [FinService],
  exports: [FinService],
})
export class FinModule {}
