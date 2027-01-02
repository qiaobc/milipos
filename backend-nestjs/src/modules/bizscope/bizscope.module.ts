import { Module } from '@nestjs/common';
import { BizScopeController } from './bizscope.controller';
import { BizScopeService } from './bizscope.service';

@Module({
  controllers: [BizScopeController],
  providers: [BizScopeService],
  exports: [BizScopeService],
})
export class BizScopeModule {}
