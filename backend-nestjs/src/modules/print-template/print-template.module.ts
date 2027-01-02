import { Module } from '@nestjs/common';
import { PrintTemplateController } from './print-template.controller';
import { PrintTemplateService } from './print-template.service';

@Module({
  controllers: [PrintTemplateController],
  providers: [PrintTemplateService],
  exports: [PrintTemplateService],
})
export class PrintTemplateModule {}
