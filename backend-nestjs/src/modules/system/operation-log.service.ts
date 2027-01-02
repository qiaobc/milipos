import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { currentUser, currentStoreId, requestContext } from '../../common/context';

export interface LogEntry {
  module: string;
  operation: string;
  params?: any;
  result?: any;
  success?: boolean;
  costMs?: number;
  url?: string;
  method?: string;
}

/** 操作日志：所有敏感动作（改价/打折/删行/退款/权限变更）统一落 sys_operation_log */
@Injectable()
export class OperationLogService {
  constructor(private db: DbService) {}

  /** 写日志：失败不影响主流程 */
  async write(entry: LogEntry): Promise<void> {
    try {
      const store = requestContext.getStore();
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
    } catch {
      // 日志失败不阻断业务
    }
  }

  async page(q: any) {
    const where: string[] = ['1=1'];
    const params: any[] = [];
    // P1：日志按门店隔离，别店店长看不到本店改价/退款记录
    const scoped = currentStoreId();
    if (scoped > 0) { where.push('l.store_id=?'); params.push(scoped); }
    if (q.module) { where.push('l.module=?'); params.push(q.module); }
    if (q.userId) { where.push('l.user_id=?'); params.push(Number(q.userId)); }
    if (q.keyword) {
      where.push('(l.operation LIKE ? OR l.params LIKE ? OR u.username LIKE ? OR u.real_name LIKE ?)');
      const k = `%${q.keyword}%`;
      params.push(k, k, k, k);
    }
    if (q.dateFrom) { where.push('l.created_at >= ?'); params.push(`${q.dateFrom} 00:00:00`); }
    if (q.dateTo) { where.push('l.created_at <= ?'); params.push(`${q.dateTo} 23:59:59`); }
    const w = where.join(' AND ');
    const page = Math.max(1, Number(q.page) || 1);
    const size = Math.min(200, Math.max(1, Number(q.size) || 20));

    const total = (await this.db.one<any>(
      `SELECT COUNT(*) c FROM sys_operation_log l LEFT JOIN sys_user u ON u.id=l.user_id WHERE ${w}`, params,
    )).c;
    const rows = await this.db.query<any[]>(
      `SELECT l.id, l.store_id, l.user_id, l.module, l.operation, l.ip, l.params, l.success,
              l.created_at, u.username, u.real_name, s.name AS store_name
       FROM sys_operation_log l
       LEFT JOIN sys_user u ON u.id=l.user_id
       LEFT JOIN store s ON s.id=l.store_id
       WHERE ${w} ORDER BY l.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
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
}
