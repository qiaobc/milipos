import { Module } from '@nestjs/common';
import { OrganizationModule } from '../organization/organization.module';
import { TaimiController } from './taimi.controller';
import { TaimiService } from './taimi.service';

@Module({
  imports: [OrganizationModule],
  controllers: [TaimiController],
  providers: [TaimiService],
  exports: [TaimiService],
})
export class TaimiModule {}
