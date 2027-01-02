import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { DbService } from './db';
import { CacheService } from './cache';
import { SequenceService } from './sequence';
import { ProductRulesService } from './product-rules';
import { CodeService } from './code';
import { AuthContextService } from './auth-context.service';
import { SelfMigrateService } from './self-migrate.service';
import { JwtGuard } from '../auth/jwt.guard';

/** 源码里出现过的公开默认密钥：绝不允许继续使用 */
const LEGACY_SECRET = 'jsh-pos-secret-key-for-jwt-token-must-be-at-least-32-chars';

/**
 * 全局基础设施模块：DbService / CacheService / SequenceService / AuthContextService / JwtGuard
 * JWT 密钥只从环境变量（.env）读取，缺失、过短或仍是公开默认值时直接拒绝启动。
 */
@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => {
        const secret = String(cfg.get('JWT_SECRET') || '');
        if (!secret || secret.length < 32) {
          throw new Error('JWT_SECRET 未配置或长度不足 32 位：请在 .env 中设置一个随机长密钥后重启');
        }
        if (secret === LEGACY_SECRET) {
          throw new Error('JWT_SECRET 仍是源码中的公开默认值，存在令牌伪造风险：请更换后重启');
        }
        return { secret, signOptions: { expiresIn: '24h' } };
      },
    }),
  ],
  providers: [DbService, CacheService, SequenceService, ProductRulesService, CodeService, AuthContextService, JwtGuard, SelfMigrateService],
  exports: [DbService, CacheService, SequenceService, ProductRulesService, CodeService, AuthContextService, JwtGuard, JwtModule],
})
export class CoreModule {}
