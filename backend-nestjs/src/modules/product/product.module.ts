import { Module } from '@nestjs/common';
import { ProductService } from './product.service';
import { ProductController } from './product.controller';
import { BizScopeModule } from '../bizscope/bizscope.module';
import { CustomFieldModule } from '../custom-field/custom-field.module';

@Module({
  // 自定义字段：商品保存/返回要靠 CustomFieldService 校验与解析 ext_json
  imports: [BizScopeModule, CustomFieldModule],
  controllers: [ProductController],
  providers: [ProductService],
  exports: [ProductService],
})
export class ProductModule {}
