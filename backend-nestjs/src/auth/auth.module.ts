import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

// JwtModule / JwtGuard 由全局 CoreModule 提供，此处无需重复注册
@Module({
  controllers: [AuthController],
  providers: [AuthService],
})
export class AuthModule {}
