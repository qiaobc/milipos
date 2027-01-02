import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { currentStoreId, currentUser } from '../../common/context';

/**
 * 日志中心：把分散在各处的留痕统一成一套视图
 *  1) 登录/退出     pos_login_log（收银台终端）+ sys_operation_log 的 AUTH（后台网页）
 *  2) 收银员操作    sys_operation_log.module = POS（改价/改量/删行/打折/抹零/退单/越权尝试）
 *  3) 进销存        sys_operation_log.module = 采购管理 / 库存管理 / 批发管理 / 连锁配送 / 零售管理
 *  4) 报表查看      sys_operation_log.module = REPORT
 *  5) 系统设置      sys_operation_log.module = SYSTEM（用户/角色/权限/打印模板）
 *  6) 失败与越权    以上 success = 0 的记录
 */

export interface LogTypeMeta {
  key: string;
  name: string;
  hint: string;
}

export const LOG_TYPES: LogTypeMeta[] = [
  { key: 'all', name: '全部日志', hint: '所有类型的留痕，按时间倒序' },
  { key: 'auth', name: '登录 / 退出', hint: '后台网页与收银台终端的登录、退出、在线时长' },
  { key: 'pos', name: '收银员操作', hint: '改价、改量、删行、打折、抹零、退单等收银动作' },
  { key: 'member', name: '会员 / 储值', hint: '会员开卡、改档案、删除会员、充值、密码重置、流水冲正' },
  { key: 'stock', name: '进销存', hint: '采购、入库、出库、盘点、调拨、批发等单据动作' },
  { key: 'report', name: '报表查看', hint: '谁在什么时候看了哪张报表' },
  { key: 'upgrade', name: '系统升级', hint: '检查更新、升级、演练与回滚：谁在什么时候把系统升到哪个版本' },
  { key: 'system', name: '系统设置', hint: '用户、角色、权限、打印模板等配置变更' },
  { key: 'fail', name: '失败 / 越权', hint: '操作被拒绝、无权限尝试，重点排查用' },
];

/** 类型 → 前端展示名 */
const TYPE_NAME: Record<string, string> = LOG_TYPES.reduce((m: Record<string, string>, t) => {
  m[t.key] = t.name;
  return m;
}, {});

@Injectable()
export class LogCenterService {
  constructor(private db: DbService) {}

  /**
   * 今天的日期（服务器本地时区）。
   *
   * 1.27.0 修正：以前这里用 toISOString()（UTC），东八区凌晨 0–8 点算出来还是昨天，
   * 日志中心默认日期就停在昨天、当天登录记录被筛掉看不见，而首页按数据库 CURDATE()
   * 已经是今天 —— 两个页面日期不一致的根因就在这一行。
   */
  private dateStr(d: Date): string {
    const p = (x: number) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  /**
   * 日志可见范围：总部（超管/总部账号）看全部门店，门店账号只看本店。
   * 总部页面右上角切了门店，也不该把别店的日志藏起来 —— 日志就是用来跨店追溯的。
   */
  private scopedStoreId(): number {
    const user = currentUser();
    if (user?.isHeadquarters || user?.userType === 3) return 0;
    return currentStoreId();
  }

  /** 筛选项 + 今日各类型条数（顶部标签角标） */
  async meta() {
    const scoped = this.scopedStoreId();
    const stores = await this.db.query<any[]>(
      'SELECT id, name FROM store WHERE is_deleted=0 ORDER BY id',
    );
    const today = this.dateStr(new Date());
    const counts: Record<string, number> = {};
    for (const t of LOG_TYPES) counts[t.key] = 0;

    const from = `${today} 00:00:00`;
    const to = `${today} 23:59:59`;
    const storeCond = scoped > 0 ? ' AND store_id=? ' : ' ';
    const storeParam = scoped > 0 ? [scoped] : [];

    const loginCnt = await this.db.one<any>(
      `SELECT COUNT(*) c FROM pos_login_log WHERE login_at BETWEEN ? AND ?${storeCond}`,
      [from, to, ...storeParam],
    );
    const logoutCnt = await this.db.one<any>(
      `SELECT COUNT(*) c FROM pos_login_log WHERE logout_at BETWEEN ? AND ?${storeCond}`,
      [from, to, ...storeParam],
    );
    counts.auth = Number(loginCnt?.c || 0) + Number(logoutCnt?.c || 0);

    const byModule = await this.db.query<any[]>(
      `SELECT module,
              CASE WHEN module='SYSTEM' AND IFNULL(url,'') LIKE '/api/upgrade%' THEN 1 ELSE 0 END AS is_upgrade,
              COUNT(*) c FROM sys_operation_log
       WHERE created_at BETWEEN ? AND ?${storeCond} GROUP BY module, is_upgrade`,
      [from, to, ...storeParam],
    );
    for (const r of byModule) {
      const key = Number(r.is_upgrade) === 1 ? 'upgrade' : this.typeOfModule(r.module);
      counts[key] = (counts[key] || 0) + Number(r.c || 0);
      counts.all += Number(r.c || 0);
    }
    counts.all += counts.auth;

    const failCnt = await this.db.one<any>(
      `SELECT COUNT(*) c FROM sys_operation_log
       WHERE created_at BETWEEN ? AND ? AND success=0${storeCond}`,
      [from, to, ...storeParam],
    );
    counts.fail = Number(failCnt?.c || 0);

    return {
      types: LOG_TYPES,
      stores: stores.map((s) => ({ id: Number(s.id), name: s.name })),
      counts,
      today,
    };
  }

  /** 统一分页查询 */
  async page(q: any) {
    const scoped = this.scopedStoreId();
    const type = String(q.type || 'all');
    const page = Math.max(1, Number(q.page) || 1);
    const size = Math.min(200, Math.max(1, Number(q.size) || 20));

    const p1: any[] = [];
    const p2: any[] = [];
    const p3: any[] = [];
    let cond = '';

    // 门店隔离：非总部只看本店
    const storeFilter = (alias: string, arr: any[]) => {
      if (scoped > 0) { arr.push(scoped); return ` AND ${alias}store_id=? `; }
      return ' ';
    };
    // 手工选门店（总部可切）
    const picked = Number(q.storeId) || 0;

    let f1 = storeFilter('l.', p1);
    let f2 = storeFilter('l.', p2);
    let f3 = storeFilter('o.', p3);
    if (picked > 0 && scoped === 0) {
      p1.push(picked); f1 += ' AND l.store_id=? ';
      p2.push(picked); f2 += ' AND l.store_id=? ';
      p3.push(picked); f3 += ' AND o.store_id=? ';
    }
    if (q.dateFrom) {
      p1.push(`${q.dateFrom} 00:00:00`); f1 += ' AND l.login_at>=? ';
      p2.push(`${q.dateFrom} 00:00:00`); f2 += ' AND l.logout_at>=? ';
      p3.push(`${q.dateFrom} 00:00:00`); f3 += ' AND o.created_at>=? ';
    }
    if (q.dateTo) {
      p1.push(`${q.dateTo} 23:59:59`); f1 += ' AND l.login_at<=? ';
      p2.push(`${q.dateTo} 23:59:59`); f2 += ' AND l.logout_at<=? ';
      p3.push(`${q.dateTo} 23:59:59`); f3 += ' AND o.created_at<=? ';
    }

    // 登录 / 退出两段来自 pos_login_log，各算一次
    const union = `
      SELECT 'auth' AS log_type, l.id AS src_id, l.login_at AS log_time,
             l.real_name AS real_name, l.username AS username,
             IFNULL(s.name, IF(l.store_id IS NULL, '总部', CONCAT('门店', l.store_id))) AS store_name,
             '登录' AS module_name,
             CONCAT('登录成功', IF(l.client_id IS NOT NULL AND l.client_id<>'', '（收银台）', '（后台）')) AS action,
             CONCAT('终端：', IFNULL(NULLIF(l.client_id, ''), '后台网页')) AS detail,
             IFNULL(NULLIF(l.client_id, ''), '后台网页') AS terminal,
             '-' AS ip, 1 AS result, l.user_id AS user_id, l.store_id AS store_id
        FROM pos_login_log l
        LEFT JOIN store s ON s.id = l.store_id
       WHERE 1=1 ${f1}
      UNION ALL
      SELECT 'auth', l.id, l.logout_at,
             l.real_name, l.username,
             IFNULL(s.name, IF(l.store_id IS NULL, '总部', CONCAT('门店', l.store_id))),
             '退出',
             '退出登录',
             CONCAT('本次在线 ', IFNULL(l.online_minutes, 0), ' 分钟'),
             IFNULL(NULLIF(l.client_id, ''), '后台网页'),
             '-', 1, l.user_id, l.store_id
        FROM pos_login_log l
        LEFT JOIN store s ON s.id = l.store_id
       WHERE l.logout_at IS NOT NULL ${f2}
      UNION ALL
      SELECT
             CASE WHEN o.module='AUTH' THEN 'auth'
                  WHEN o.module='POS' THEN 'pos'
                  WHEN o.module='REPORT' THEN 'report'
                  WHEN o.module='SYSTEM' AND IFNULL(o.url,'') LIKE '/api/upgrade%' THEN 'upgrade'
                  WHEN o.module='SYSTEM' THEN 'system'
                  WHEN o.module='会员管理' THEN 'member'
                  ELSE 'stock' END,
             o.id, o.created_at,
             u.real_name, u.username,
             IFNULL(s.name, IF(o.store_id IS NULL, '总部', CONCAT('门店', o.store_id))),
             CASE WHEN o.module='AUTH' THEN '登录/退出'
                  WHEN o.module='POS' THEN '收银员'
                  WHEN o.module='REPORT' THEN '报表'
                  WHEN o.module='SYSTEM' AND IFNULL(o.url,'') LIKE '/api/upgrade%' THEN '系统升级'
                  WHEN o.module='SYSTEM' THEN '系统设置'
                  WHEN o.module='会员管理' THEN '会员'
                  ELSE IFNULL(o.module, '其他') END,
             o.operation,
             IFNULL(o.params, ''),
             IFNULL(NULLIF(o.url, ''), '-'),
             IFNULL(NULLIF(o.ip, ''), '-'),
             IFNULL(o.success, 1), o.user_id, o.store_id
        FROM sys_operation_log o
        LEFT JOIN sys_user u ON u.id = o.user_id
        LEFT JOIN store s ON s.id = o.store_id
       WHERE 1=1 ${f3}
    `;

    const outer: string[] = ['1=1'];
    const outParams: any[] = [];
    if (type === 'fail') {
      outer.push('t.result=0');
    } else if (type !== 'all') {
      outer.push('t.log_type=?');
      outParams.push(type);
    }
    if (q.keyword) {
      outer.push('(t.real_name LIKE ? OR t.username LIKE ? OR t.action LIKE ? OR t.detail LIKE ?)');
      const k = `%${q.keyword}%`;
      outParams.push(k, k, k, k);
    }
    if (q.userId) { outer.push('t.user_id=?'); outParams.push(Number(q.userId)); }
    const where = outer.join(' AND ');

    const allParams = [...p1, ...p2, ...p3];
    const total = (await this.db.one<any>(
      `SELECT COUNT(*) c FROM (${union}) t WHERE ${where}`, [...allParams, ...outParams],
    ))?.c || 0;

    const rows = await this.db.query<any[]>(
      `SELECT t.* FROM (${union}) t WHERE ${where}
       ORDER BY t.log_time DESC, t.src_id DESC LIMIT ? OFFSET ?`,
      [...allParams, ...outParams, size, (page - 1) * size],
    );

    return {
      records: rows.map((r) => ({
        id: `${r.log_type}-${r.src_id}`,
        logType: r.log_type,
        typeName: TYPE_NAME[r.log_type] || r.log_type,
        moduleName: r.module_name,
        time: r.log_time,
        realName: r.real_name || '-',
        username: r.username || '-',
        storeName: r.store_name || '-',
        action: r.action || '-',
        detail: this.shortDetail(r.detail),
        terminal: r.terminal || '-',
        ip: r.ip || '-',
        success: Number(r.result) === 1 ? 1 : 0,
        userId: r.user_id,
      })),
      total: Number(total),
      page,
      size,
    };
  }

  private typeOfModule(module: string): string {
    if (module === 'AUTH') return 'auth';
    if (module === 'POS') return 'pos';
    if (module === 'REPORT') return 'report';
    if (module === 'SYSTEM') return 'system';
    if (module === '会员管理') return 'member';
    return 'stock';
  }

  /** 明细：JSON 参数转成「中文名=值」，太长的截断，避免表格被撑爆；动作名已在操作列，不重复 */
  private shortDetail(v: any): string {
    const KEY_CN: Record<string, string> = {
      productName: '商品', before: '改前', after: '改后', amount: '金额', cartTotal: '购物车合计',
      key: '报表', start: '起', end: '止', limit: '条数', days: '天数', username: '账号',
      clientId: '终端', orderNo: '单号', refundNo: '退款单', qty: '数量', price: '价格',
      supplierId: '供应商', warehouseId: '仓库', storeId: '门店', memberId: '会员',
      type: '类型', status: '状态', remark: '备注', receiveDate: '收货日期', returnDate: '退货日期',
      checkNo: '盘点单', receiptNo: '入库单', keyword: '关键词', dateFrom: '开始日期', dateTo: '结束日期',
    };
    const SKIP = new Set(['action', 'roles', 'password', 'label', 'id', 'productId', 'userId', 'storeId', 'supplierId', 'warehouseId']);
    const s = String(v ?? '').trim();
    if (!s) return '';
    if (s.startsWith('{') || s.startsWith('[')) {
      try {
        const o = JSON.parse(s);
        const parts: string[] = [];
        if (o && !Array.isArray(o) && (o.before != null || o.after != null)) {
          parts.push(`改前→改后：${o.before ?? '-'} → ${o.after ?? '-'}`);
        }
        const walk = (obj: any, prefix = '') => {
          for (const k of Object.keys(obj || {})) {
            if (SKIP.has(k)) continue;
            if (k === 'before' || k === 'after') continue;
            const val = obj[k];
            if (val === null || val === undefined || val === '') continue;
            if (typeof val === 'object') { walk(val, prefix + k + '.'); continue; }
            parts.push(`${prefix}${KEY_CN[k] || k}=${val}`);
            if (parts.length >= 6) return;
          }
        };
        if (!Array.isArray(o)) walk(o);
        else parts.push(`${o.length} 项`);
        const text = parts.join('，');
        return text.length > 160 ? text.slice(0, 160) + '…' : text;
      } catch { /* 不是合法 JSON，原样截断 */ }
    }
    return s.length > 160 ? s.slice(0, 160) + '…' : s;
  }
}
