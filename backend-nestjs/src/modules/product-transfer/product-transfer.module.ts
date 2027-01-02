import { Module } from '@nestjs/common';
import { ProductTransferController } from './product-transfer.controller';
import { ProductTransferService } from './product-transfer.service';

/** 商品转供应商单：供应商改经营方式前，先把商品批量换到别家（库存必须为 0） */
@Module({
  controllers: [ProductTransferController],
  providers: [ProductTransferService],
  exports: [ProductTransferService],
})
export class ProductTransferModule {}
