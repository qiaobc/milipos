"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CoreModule = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const jwt_1 = require("@nestjs/jwt");
const db_1 = require("./db");
const cache_1 = require("./cache");
const sequence_1 = require("./sequence");
const product_rules_1 = require("./product-rules");
const code_1 = require("./code");
const auth_context_service_1 = require("./auth-context.service");
const self_migrate_service_1 = require("./self-migrate.service");
const jwt_guard_1 = require("../auth/jwt.guard");
const LEGACY_SECRET = 'jsh-pos-secret-key-for-jwt-token-must-be-at-least-32-chars';
let CoreModule = class CoreModule {
};
exports.CoreModule = CoreModule;
exports.CoreModule = CoreModule = __decorate([
    (0, common_1.Global)(),
    (0, common_1.Module)({
        imports: [
            jwt_1.JwtModule.registerAsync({
                imports: [config_1.ConfigModule],
                inject: [config_1.ConfigService],
                useFactory: (cfg) => {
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
        providers: [db_1.DbService, cache_1.CacheService, sequence_1.SequenceService, product_rules_1.ProductRulesService, code_1.CodeService, auth_context_service_1.AuthContextService, jwt_guard_1.JwtGuard, self_migrate_service_1.SelfMigrateService],
        exports: [db_1.DbService, cache_1.CacheService, sequence_1.SequenceService, product_rules_1.ProductRulesService, code_1.CodeService, auth_context_service_1.AuthContextService, jwt_guard_1.JwtGuard, jwt_1.JwtModule],
    })
], CoreModule);
//# sourceMappingURL=core.module.js.map