import { Module } from '@nestjs/common';
import { MemberService } from './member.service';
import { MemberController } from './member.controller';
import { MemberCategoryService } from './member-category.service';
import { MemberCategoryController } from './member-category.controller';
import { SystemModule } from '../system/system.module';
import { TaimiModule } from '../taimi/taimi.module';
import { FinModule } from '../fin/fin.module';
import { CustomFieldModule } from '../custom-field/custom-field.module';

@Module({
  // CustomFieldModule：会员档案的自定义字段（ext_json）保存校验与回显
  imports: [SystemModule, TaimiModule, FinModule, CustomFieldModule],
  controllers: [MemberController, MemberCategoryController],
  providers: [MemberService, MemberCategoryService],
  exports: [MemberService, MemberCategoryService],
})
export class MemberModule {}
