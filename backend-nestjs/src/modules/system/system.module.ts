import { Module } from '@nestjs/common';
import { SystemController } from './system.controller';
import { PermissionService } from './permission.service';
import { UserService } from './user.service';
import { OperationLogService } from './operation-log.service';
import { LogCenterService } from './log-center.service';
import { ColSettingService } from './col-setting.service';

@Module({
  controllers: [SystemController],
  providers: [PermissionService, UserService, OperationLogService, LogCenterService, ColSettingService],
  exports: [PermissionService, UserService, OperationLogService, LogCenterService, ColSettingService],
})
export class SystemModule {}
