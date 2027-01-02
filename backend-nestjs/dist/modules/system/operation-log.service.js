"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.OperationLogService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
let OperationLogService = class OperationLogService {
    db;
    constructor(db) {
        this.db = db;
    }
    async write(entry) {
        try {
            const store = context_1.requestContext.getStore();
            const user = store?.user;
            await this.db.insert('sys_operation_log', {
                store_id: store?.storeId ?? user?.storeId ?? null,
                user_id: user?.userId ?? null,
                module: entry.module,
                operation: entry.operation?.slice(0, 190) ?? null,
                method: entry.method ?? null,
                url: entry.url ?? null,
                ip: store?.ip ?? null,
                params: entry.params === undefined ? null : JSON.stringify(entry.params).slice(0, 60000),
                result: entry.result === undefined ? null : String(entry.result).slice(0, 2000),
                success: entry.success === false ? 0 : 1,
                cost_ms: entry.costMs ?? 0,
                created_at: new Date(),
            });
        }
        catch {
        }
    }
    async page(q) {
        const where = ['1=1'];
        const params = [];
        const scoped = (0, context_1.currentStoreId)();
        if (scoped > 0) {
            where.push('l.store_id=?');
            params.push(scoped);
        }
        if (q.module) {
            where.push('l.module=?');
            params.push(q.module);
        }
        if (q.userId) {
            where.push('l.user_id=?');
            params.push(Number(q.userId));
        }
        if (q.keyword) {
            where.push('(l.operation LIKE ? OR l.params LIKE ? OR u.username LIKE ? OR u.real_name LIKE ?)');
            const k = `%${q.keyword}%`;
            params.push(k, k, k, k);
        }
        if (q.dateFrom) {
            where.push('l.created_at >= ?');
            params.push(`${q.dateFrom} 00:00:00`);
        }
        if (q.dateTo) {
            where.push('l.created_at <= ?');
            params.push(`${q.dateTo} 23:59:59`);
        }
        const w = where.join(' AND ');
        const page = Math.max(1, Number(q.page) || 1);
        const size = Math.min(200, Math.max(1, Number(q.size) || 20));
        const total = (await this.db.one(`SELECT COUNT(*) c FROM sys_operation_log l LEFT JOIN sys_user u ON u.id=l.user_id WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT l.id, l.store_id, l.user_id, l.module, l.operation, l.ip, l.params, l.success,
              l.created_at, u.username, u.real_name, s.name AS store_name
       FROM sys_operation_log l
       LEFT JOIN sys_user u ON u.id=l.user_id
       LEFT JOIN store s ON s.id=l.store_id
       WHERE ${w} ORDER BY l.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            records: rows.map((r) => ({
                id: Number(r.id),
                storeName: r.store_name ?? (r.store_id == null ? '总部' : `门店${r.store_id}`),
                username: r.username ?? '-',
                realName: r.real_name ?? '-',
                module: r.module,
                operation: r.operation,
                ip: r.ip ?? '-',
                params: r.params,
                success: Number(r.success),
                createdAt: r.created_at,
            })),
            total, page, size,
        };
    }
};
exports.OperationLogService = OperationLogService;
exports.OperationLogService = OperationLogService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], OperationLogService);
//# sourceMappingURL=operation-log.service.js.map