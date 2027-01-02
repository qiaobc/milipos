import { Module } from '@nestjs/common';
import { FinModule } from '../fin/fin.module';
import { StoreCashController } from './storecash.controller';
import { StoreCashService } from './storecash.service';

/**
 * 现金侧单据模块（1.48.0）：门店存款单 + 门店收支单 + 总收对账。
 * 表（store_deposit / store_cash_bill）由 infra/schema-registry 声明，启动自愈迁移建表；
 * 记账统一走 FinService（fin_ledger），所以这里必须导入 FinModule 才能拿到它导出的服务。
 */
@Module({
  imports: [FinModule],
  controllers: [StoreCashController],
  providers: [StoreCashService],
  exports: [StoreCashService],
})
export class StoreCashModule {}
