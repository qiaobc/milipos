"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AllExceptionsFilter = void 0;
const common_1 = require("@nestjs/common");
const result_1 = require("./result");
let AllExceptionsFilter = class AllExceptionsFilter {
    logger = new common_1.Logger('Exception');
    catch(exception, host) {
        const ctx = host.switchToHttp();
        const res = ctx.getResponse();
        const req = ctx.getRequest();
        let code = result_1.Code.SYSTEM_ERROR;
        let message = '系统繁忙，请稍后重试';
        let httpStatus = 200;
        if (exception instanceof result_1.BizException) {
            code = exception.code;
            message = exception.message;
        }
        else if (exception instanceof common_1.HttpException) {
            const status = exception.getStatus();
            if (status === 401) {
                code = result_1.Code.UNAUTHORIZED;
                message = '未登录或令牌已过期';
            }
            else if (status === 403) {
                code = result_1.Code.FORBIDDEN;
                message = '无权限访问';
            }
            else if (status === 404) {
                code = result_1.Code.PARAM_ERROR;
                message = exception.message;
                httpStatus = 404;
            }
            else {
                code = result_1.Code.PARAM_ERROR;
                message = exception.message;
            }
        }
        else if (exception?.code === 'ER_DUP_ENTRY') {
            code = result_1.Code.IDEMPOTENT_CONFLICT;
            message = '重复请求（幂等冲突）';
        }
        if (code === result_1.Code.UNAUTHORIZED &&
            String(req.headers['x-client'] || '') === 'web-admin' &&
            /^Bearer\s+\S+/.test(String(req.headers['authorization'] || ''))) {
            httpStatus = 401;
        }
        if (httpStatus === 404)
            this.logger.warn(`${req.method} ${req.url} -> 404`);
        else
            this.logger.error(`${req.method} ${req.url} -> code=${code} ${message}`, exception?.stack);
        res.status(httpStatus).json(result_1.Result.fail(code, message));
    }
};
exports.AllExceptionsFilter = AllExceptionsFilter;
exports.AllExceptionsFilter = AllExceptionsFilter = __decorate([
    (0, common_1.Catch)()
], AllExceptionsFilter);
//# sourceMappingURL=all-exceptions.filter.js.map