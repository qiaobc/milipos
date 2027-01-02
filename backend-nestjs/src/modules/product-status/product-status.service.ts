import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { BizException, Code } from '../../common/result';
import { ymd } from '../../common/datetime';

/** 五级生命周期：1新品 2正常 3停购 4停售 5淘汰 */
export const PRODUCT_STATUS_META: Record<number, { label: string; canBuy: boolean; canSell: boolean; remark: string }> = {
  1: { label: '新品', canBuy: true, canSell: true, remark: '试销期，可采购、可销售' },
  2: { label: '正常', canBuy: true, canSell: true, remark: '必经阶段，可采购、配送、销售' },
  3: { label: '停购', canBuy: false, canSell: true, remark: '停止采购订货，仍可销售清仓' },
  4: { label: '停售', canBuy: false, canSell: false, remark: '停止销售，不进不出' },
  5: { label: '淘汰', canBuy: false, canSell: false, remark: '生命周期结束，不可销售等业务' },
};

export const CONFIRM_MODE_KEY = 'productStatusConfirmMode';

@Injectable()
export class ProductStatusService implements OnModuleInit {
  private readonly logger = new Logger('ProductStatus');
  private scanTimer?: ReturnType<typeof setInterval>;

  constructor(private db: DbService) {}

  /**
   * 状态自动流转的定时触发：
   * 设置页打开「自动模式」后，不再依赖有人手工点「按规则扫描」——
   * 启动 60 秒后先扫一次，此后每 6 小时扫一次（规则按天计算，足够及时）。
   */
  onModuleInit() {
    const tick = async () => {
      try {
        const r = await this.scan();
        if (r.created || r.applied) {
          this.logger.log(`商品状态自动扫描：新增待确认 ${r.created} 个，自动流转 ${r.applied} 个`);
        }
      } catch (e: any) {
        this.logger.warn('商品状态自动扫描失败：' + (e?.message || e));
      }
    };
    const first = setTimeout(tick, 60_000);
    if (typeof first.unref === 'function') first.unref();
    this.scanTimer = setInterval(tick, 6 * 3600_000);
    if (typeof this.scanTimer.unref === 'function') this.scanTimer.unref();
  }

  /** 规则页数据：5 条规则 + 处理方式 + 各阶段商品数 + 待确认数 */
  async describe() {
    const rules = await this.db.query<any[]>(
      'SELECT status,enabled,auto_tip,keep_days,next_status,ahead_days,remark FROM product_status_rule ORDER BY status',
    );
    const modeRow = await this.db.one<any>(
      'SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=?',
      [CONFIRM_MODE_KEY],
    );
    const counts = await this.db.query<any[]>(
      'SELECT status,COUNT(*) cnt FROM product WHERE is_deleted=0 GROUP BY status',
    );
    const pending = await this.db.one<any>(
      'SELECT COUNT(*) cnt, SUM(days_left<=0) overdue FROM product_status_pending WHERE state=0',
    );
    return {
      confirmMode: String(modeRow?.config_value || 'manual'),
      rules: rules.map((r) => ({
        status: Number(r.status),
        label: PRODUCT_STATUS_META[Number(r.status)]?.label || String(r.status),
        canClose: ![2, 5].includes(Number(r.status)),
        enabled: Number(r.enabled) === 1,
        autoTip: Number(r.auto_tip) === 1,
        keepDays: Number(r.keep_days),
        nextStatus: r.next_status == null ? null : Number(r.next_status),
        aheadDays: Number(r.ahead_days),
        remark: r.remark || PRODUCT_STATUS_META[Number(r.status)]?.remark || '',
      })),
      statusCounts: counts.reduce((m: Record<number, number>, r: any) => {
        m[Number(r.status)] = Number(r.cnt);
        return m;
      }, {}),
      pendingCount: Number(pending?.cnt || 0),
      pendingOverdue: Number(pending?.overdue || 0),
      meta: PRODUCT_STATUS_META,
    };
  }

  /** 保存规则：只能改 3 条可关闭阶段的自动流转，正常/淘汰为必经阶段 */
  async saveRules(body: any) {
    const rules: any[] = Array.isArray(body?.rules) ? body.rules : [];
    for (const r of rules) {
      const status = Number(r.status);
      if (!PRODUCT_STATUS_META[status]) continue;
      const canClose = ![2, 5].includes(status);
      const enabled = canClose ? (r.enabled === true || r.enabled === 1 || r.enabled === 'true' ? 1 : 0) : 0;
      const autoTip = r.autoTip === false || r.autoTip === 0 || r.autoTip === 'false' ? 0 : 1;
      const keepDays = Math.max(1, Math.min(3650, Number(r.keepDays) || 30));
      const aheadDays = Math.max(0, Math.min(keepDays, Number(r.aheadDays) || 0));
      let nextStatus: number | null = r.nextStatus == null || r.nextStatus === '' ? null : Number(r.nextStatus);
      if (nextStatus != null && (!PRODUCT_STATUS_META[nextStatus] || nextStatus <= status)) nextStatus = null;
      if (status === 5) nextStatus = null;
      await this.db.execute(
        `UPDATE product_status_rule SET enabled=?,auto_tip=?,keep_days=?,next_status=?,ahead_days=? WHERE status=?`,
        [enabled, autoTip, keepDays, nextStatus, aheadDays, status],
      );
    }
    if (body?.confirmMode === 'auto' || body?.confirmMode === 'manual') {
      await this.db.execute(
        `INSERT INTO sys_config (store_id,config_key,config_value,remark) VALUES (0,?,?,?)
         ON DUPLICATE KEY UPDATE config_value=VALUES(config_value)`,
        [CONFIRM_MODE_KEY, body.confirmMode, '商品状态待确认数据处理方式 manual/auto'],
      );
    }
    return this.describe();
  }

  /**
   * 扫描：按规则算出「该动没动」的商品，落成待确认记录。
   * 起算日 = 最近一次销售日期，没有销售过则取建档日期。
   * 淘汰阶段额外要求库存为 0。
   *
   * 2026-12-29 重写（1.44.2）：老写法每个商品单独跑三条 SQL（相关子查询、查已有记录、逐条 INSERT），
   * 2 万商品就是 6 万次往返；压测库 20 万商品时这段要跑十几分钟，期间一直占着连接池和磁盘，
   * 后台列表、收银台查询全被拖慢（实测会员列表被拖到 120 秒）。现在只保留「阶段数 × 3」次往返。
   * 判定口径一个字没改。
   */
  async scan() {
    const rules = await this.db.query<any[]>(
      `SELECT status,enabled,auto_tip,keep_days,next_status,ahead_days FROM product_status_rule
       WHERE enabled=1 AND next_status IS NOT NULL ORDER BY status`,
    );
    const modeRow = await this.db.one<any>(
      'SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=?',
      [CONFIRM_MODE_KEY],
    );
    const autoMode = String(modeRow?.config_value || 'manual') === 'auto';
    let created = 0;
    let applied = 0;

    for (const rule of rules) {
      const fromStatus = Number(rule.status);
      const toStatus = Number(rule.next_status);
      const keepDays = Number(rule.keep_days) || 30;
      const aheadDays = Number(rule.ahead_days) || 0;
      const rows = await this.db.query<any[]>(
        // 2026-12-29（1.44.2）：原来是每行两次相关子查询（最近销售、合计库存），
        // 20 万商品时这一句要跑十几分钟。改成先按 product_id 聚合两张小表再 LEFT JOIN，
        // 口径不变（最近一次非作废销售时间；所有仓库库存之和）。
        `SELECT p.id,p.sku,p.name,p.created_at, ls.last_sale,
                COALESCE(iv.qty,0) AS stock
           FROM product p
           LEFT JOIN (
             SELECT soi.product_id pid, MAX(so.created_at) last_sale
               FROM sales_order_item soi
               JOIN sales_order so ON so.id=soi.order_id AND so.status<>4
              GROUP BY soi.product_id
           ) ls ON ls.pid=p.id
           LEFT JOIN (
             SELECT product_id pid, SUM(quantity) qty FROM inventory GROUP BY product_id
           ) iv ON iv.pid=p.id
          WHERE p.is_deleted=0 AND p.status=?`,
        [fromStatus],
      );
      // 该阶段的待确认记录一次查回：state=2（已忽略）不再打扰；其余走 ON DUPLICATE KEY 覆盖
      const pendingRows = await this.db.query<any[]>(
        'SELECT product_id,state FROM product_status_pending WHERE to_status=?',
        [toStatus],
      );
      const ignored = new Set<number>();
      for (const pr of pendingRows) {
        if (Number(pr.state) === 2) ignored.add(Number(pr.product_id));
      }
      // 攒批写回：200 行一次 INSERT，替掉原来「每个商品一条 INSERT」的逐条往返
      const batch: any[][] = [];
      const flush = async () => {
        if (!batch.length) return;
        const valuesSql = batch.map(() => '(?,?,?,?,?,?,?,?,?,?)').join(',');
        const args: any[] = [];
        for (const b of batch) args.push(...b);
        await this.db.execute(
          `INSERT INTO product_status_pending
             (product_id,sku,product_name,from_status,to_status,base_date,idle_days,days_left,state,confirmed_at)
           VALUES ${valuesSql}
           ON DUPLICATE KEY UPDATE sku=VALUES(sku),product_name=VALUES(product_name),
             from_status=VALUES(from_status),base_date=VALUES(base_date),
             idle_days=VALUES(idle_days),days_left=VALUES(days_left),state=VALUES(state),
             confirmed_at=VALUES(confirmed_at)`,
          args,
        );
        batch.length = 0;
      };
      for (const p of rows) {
        const base = p.last_sale ? new Date(p.last_sale) : new Date(p.created_at);
        const idleDays = Math.floor((Date.now() - base.getTime()) / 86400000);
        const daysLeft = keepDays - idleDays;
        if (daysLeft > aheadDays) continue;
        const stock = Number(p.stock || 0);
        if (toStatus === 5 && stock > 0) continue;
        if (ignored.has(Number(p.id))) continue; // 已忽略的不再打扰
        const overdue = daysLeft <= 0;
        // 坑（1.53.3）：这里以前用 toISOString 截日期，那是 UTC 日期 —— 服务器不在 +08:00 时
        // 早上 8 点前算出的基准日会退回前一天，临期提醒的日期跟着错一天。统一走东八区 ymd。
        const baseDate = ymd(base);
        if (autoMode && overdue) {
          // 自动模式：真改商品状态，同时留一条「已确认」记录
          await this.changeStatus(p.id, fromStatus, toStatus);
          batch.push([p.id, p.sku, p.name, fromStatus, toStatus, baseDate, idleDays, daysLeft, 1, new Date()]);
          applied += 1;
        } else {
          batch.push([p.id, p.sku, p.name, fromStatus, toStatus, baseDate, idleDays, daysLeft, 0, null]);
          created += 1;
        }
        if (batch.length >= 200) await flush();
      }
      await flush();
    }
    return { scanned: rules.length, created, applied, ...(await this.describe()) };
  }

  /** 待确认数据（分页 + 检索） */
  async pendingList(q: any, page = 1, size = 20) {
    const where: string[] = ['ps.state=0'];
    const params: any[] = [];
    if (q.status) { where.push('ps.to_status=?'); params.push(Number(q.status)); }
    if (q.keyword) {
      where.push('(ps.sku LIKE ? OR ps.product_name LIKE ?)');
      params.push(`%${q.keyword}%`, `%${q.keyword}%`);
    }
    if (q.overdue === '1' || q.overdue === 1 || q.overdue === true) where.push('ps.days_left<=0');
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = await this.db.one<any>(`SELECT COUNT(*) cnt FROM product_status_pending ps ${w}`, params);
    const sizeN = Math.max(1, Math.min(200, Number(size) || 20));
    const pageN = Math.max(1, Number(page) || 1);
    const rows = await this.db.query<any[]>(
      `SELECT ps.*, p.status cur_status, p.sale_price, p.cost_price,
              (SELECT COALESCE(SUM(i.quantity),0) FROM inventory i WHERE i.product_id=ps.product_id) stock,
              (SELECT COALESCE(SUM(i.quantity*i.cost_price),0) FROM inventory i WHERE i.product_id=ps.product_id) stock_amount
         FROM product_status_pending ps
         JOIN product p ON p.id=ps.product_id
         ${w}
         ORDER BY ps.days_left ASC, ps.id DESC
         LIMIT ${sizeN} OFFSET ${(pageN - 1) * sizeN}`,
      params,
    );
    return {
      records: rows.map((r) => ({
        id: Number(r.id),
        productId: Number(r.product_id),
        sku: r.sku,
        productName: r.product_name,
        fromStatus: Number(r.from_status),
        fromStatusLabel: PRODUCT_STATUS_META[Number(r.from_status)]?.label,
        toStatus: Number(r.to_status),
        toStatusLabel: PRODUCT_STATUS_META[Number(r.to_status)]?.label,
        baseDate: this.fmtDate(r.base_date),
        idleDays: Number(r.idle_days),
        daysLeft: Number(r.days_left),
        overdue: Number(r.days_left) <= 0,
        stock: Number(r.stock || 0),
        stockAmount: Number(r.stock_amount || 0),
        salePrice: Number(r.sale_price || 0),
        costPrice: Number(r.cost_price || 0),
      })),
      total: Number(total?.cnt || 0),
      page: pageN,
      size: sizeN,
    };
  }

  async confirm(id: number) {
    const row = await this.db.one<any>('SELECT * FROM product_status_pending WHERE id=?', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '待确认记录不存在');
    await this.changeStatus(Number(row.product_id), Number(row.from_status), Number(row.to_status));
    await this.db.execute(
      'UPDATE product_status_pending SET state=1,confirmed_at=NOW() WHERE id=?',
      [id],
    );
    return { id, productId: Number(row.product_id), toStatus: Number(row.to_status) };
  }

  async ignore(id: number) {
    await this.db.execute('UPDATE product_status_pending SET state=2 WHERE id=?', [id]);
    return { id };
  }

  async confirmAll(q: any) {
    const list = await this.pendingList({ ...q, overdue: '' }, 1, 1000);
    let done = 0;
    for (const r of list.records) {
      await this.changeStatus(r.productId, r.fromStatus, r.toStatus);
      await this.db.execute(
        'UPDATE product_status_pending SET state=1,confirmed_at=NOW() WHERE id=?',
        [r.id],
      );
      done += 1;
    }
    return { confirmed: done };
  }

  /** 手工批量改状态（商品档案批量操作 / 状态列快捷切换） */
  async setStatus(productIds: number[], status: number) {
    if (!PRODUCT_STATUS_META[status]) throw new BizException(Code.PARAM_ERROR, '商品状态取值不合法');
    const ids = (productIds || []).map(Number).filter((n) => n > 0);
    if (!ids.length) throw new BizException(Code.PARAM_ERROR, '请选择商品');
    const inList = ids.join(',');
    await this.db.execute(`UPDATE product SET status=? WHERE id IN (${inList}) AND is_deleted=0`, [status]);
    await this.db.execute(
      `UPDATE product_status_pending SET state=1,confirmed_at=NOW() WHERE product_id IN (${inList}) AND state=0`,
    );
    return { updated: ids.length, status };
  }

  private async changeStatus(productId: number, fromStatus: number, toStatus: number) {
    await this.db.execute(
      'UPDATE product SET status=? WHERE id=? AND status=? AND is_deleted=0',
      [toStatus, productId, fromStatus],
    );
  }

  /** DATE 字段统一输出 YYYY-MM-DD；空值保留 null（前端 v-if 依此判「没有日期」） */
  private fmtDate(v: any): string | null {
    return v ? ymd(v) : null;
  }
}
