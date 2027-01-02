import { Module } from '@nestjs/common';
import { CustomFieldController } from './custom-field.controller';
import { CustomFieldService } from './custom-field.service';
import { SystemModule } from '../system/system.module';

/**
 * 自定义字段模块。
 * 定义存在 sys_custom_field，值存在 product.ext_json / member.ext_json（见 schema-registry）。
 * ProductModule / MemberModule 会 import 本模块来拿 CustomFieldService 做保存校验与返回解析。
 */
@Module({
  imports: [SystemModule],
  controllers: [CustomFieldController],
  providers: [CustomFieldService],
  exports: [CustomFieldService],
})
export class CustomFieldModule {}
