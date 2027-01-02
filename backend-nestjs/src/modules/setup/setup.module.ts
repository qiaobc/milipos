import { Module } from '@nestjs/common';
import { SetupController } from './setup.controller';
import { SetupService } from './setup.service';

/** 首次使用初始化：DbService 由全局 CoreModule 提供 */
@Module({
  controllers: [SetupController],
  providers: [SetupService],
})
export class SetupModule {}
