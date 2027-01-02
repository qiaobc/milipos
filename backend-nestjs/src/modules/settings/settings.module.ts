import { Module } from '@nestjs/common';
import { SettingsController } from './settings.controller';
import { InitController } from './init.controller';
import { ConfigCenterController } from './config-center.controller';
import { ConfigCenterService } from './config-center.service';

@Module({
  controllers: [SettingsController, InitController, ConfigCenterController],
  providers: [ConfigCenterService],
})
export class SettingsModule {}
