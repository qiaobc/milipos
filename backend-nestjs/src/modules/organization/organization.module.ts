import { Module } from '@nestjs/common';
import { OrganizationController } from './organization.controller';
import { OrganizationService } from './organization.service';
import { PosSetupController } from './pos-setup.controller';

@Module({
  controllers: [OrganizationController, PosSetupController],
  providers: [OrganizationService],
  exports: [OrganizationService],
})
export class OrganizationModule {}
