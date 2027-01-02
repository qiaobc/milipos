import { Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { currentStoreId } from '../../common/context';
import { ABNORMAL_REPORTS, STOCK_REPORTS } from './reports.stock';
import { MEMBER_REPORTS, PROMO_REPORTS } from './reports.ops';
import { FINANCE_REPORTS, PURCHASE_REPORTS, WHOLESALE_REPORTS } from './reports.biz';
import { SALES_REPORTS } from './reports.sales';
import { Ctx, RepDef } from './reports.sales';

/**
 * 决策分析报表中心。
 * 报表是数据驱动的：每张报表在 reports.*.ts 里声明列 + 一条 SQL，
 * 这里只负责统一参数（门店、日期区间、关键字、条数）与执行，前端一个渲染器出全部页面。
 */

/** 分组顺序按这个数组来，前端菜单也照这个顺序排 */
const GROUP_ORDER = ['销售报表', '库存报表', '七大异常', '促销报表', '会员报表', '采购报表', '批发报表', '财务报表'];

/** 顺序即菜单顺序 */
const ALL: RepDef[] = [
  ...SALES_REPORTS,
  ...STOCK_REPORTS,
  ...ABNORMAL_REPORTS,
  ...PROMO_REPORTS,
  ...MEMBER_REPORTS,
  ...PURCHASE_REPORTS,
  ...WHOLESALE_REPORTS,
  ...FINANCE_REPORTS,
];

@Injectable()
export class AnalysisService {
  private readonly map = new Map<string, RepDef>();

  constructor(private db: DbService) {
    for (const r of ALL) this.map.set(r.key, r);
  }

  /** 菜单 + 列定义，前端据此渲染，不在前端重复写字段 */
  meta() {
    const groups = GROUP_ORDER.map((g) => ({
      group: g,
      items: ALL.filter((r) => r.group === g).map((r) => ({ key: r.key, name: r.name, desc: r.desc || '' })),
    })).filter((g) => g.items.length);
    return { groups, total: ALL.length };
  }

  /** 报表中文名：写"查看报表"日志时用，别在日志里只有一串英文 key */
  titleOf(key: string): string {
    return this.map.get(key)?.name || key;
  }

  private today() {
    const d = new Date();
    const p = (x: number) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  private addDays(day: string, delta: number) {
    const t = new Date(day + 'T00:00:00');
    t.setDate(t.getDate() + delta);
    const p = (x: number) => String(x).padStart(2, '0');
    return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
  }

  /**
   * 门店口径：总部未切店（storeId=0）时按「全部门店」汇总，不能一条都不给。
   * 报表 SQL 里门店条件统一写成 store_id=?，这里把该占位符换成
   * IF(?=0, store_id, ?) 并把同一个门店参数补一份，其它参数顺序不动。
   */
  private scopeStore(sql: string, params: any[], storeId: number) {
    if (storeId > 0) return { sql, params };
    const re = /([A-Za-z_]\w*\.)?store_id\s*=\s*\?/g;
    const next: any[] = [];
    let out = '';
    let last = 0;
    let pi = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(sql))) {
      for (const ch of sql.slice(last, m.index)) {
        out += ch;
        if (ch === '?') next.push(params[pi++]);
      }
      const alias = m[1] || '';
      out += `${alias}store_id=IF(?=0, ${alias}store_id, ?)`;
      next.push(storeId, storeId);
      pi++; // 这个占位符原来吃的就是门店参数
      last = m.index + m[0].length;
    }
    for (const ch of sql.slice(last)) {
      out += ch;
      if (ch === '?') next.push(params[pi++]);
    }
    return { sql: out, params: next };
  }

  /**
   * 执行单张报表：正常查询与「一键体检」共用同一个入口，
   * 保证体检看到的行数与点开这张报表看到的是同一套口径。
   */
  private async execOne(def: RepDef, q: any) {
    const today = this.today();
    const to = String(q.end || q.to || today).slice(0, 10);
    const from = String(q.start || q.from || this.addDays(to, -29)).slice(0, 10);
    const limit = Math.min(Math.max(Number(q.limit) || 200, 10), 1000);
    const days = Math.min(Math.max(Number(q.days) || 30, 1), 3650);

    const storeId = currentStoreId();
    const ctx: Ctx = {
      storeId,
      from,
      to,
      keyword: String(q.keyword || '').trim(),
      limit,
      days,
      today,
      q: <T = any>(sql: string, params?: any[]) => {
        const s = this.scopeStore(sql, params || [], storeId);
        return this.db.query<T>(s.sql, s.params);
      },
      one: <T = any>(sql: string, params?: any[]) => {
        const s = this.scopeStore(sql, params || [], storeId);
        return this.db.one<T>(s.sql, s.params);
      },
    };

    const res = await def.run(ctx);
    return {
      key: def.key,
      name: def.name,
      group: def.group,
      desc: def.desc || '',
      from,
      to,
      storeId,
      allStores: storeId <= 0,
      cols: def.cols,
      rows: res.rows || [],
      totals: res.totals || [],
      count: (res.rows || []).length,
      limit,
    };
  }

  async run(key: string, q: any) {
    // 前端菜单用 rc:<key> 作为页面标识，这里统一剥掉前缀，避免旧标签页/书签带前缀进来报「报表不存在」
    let k = String(key == null ? '' : key);
    while (k.startsWith('rc:')) k = k.slice(3);
    const def = this.map.get(k);
    if (!def) throw new NotFoundException('报表不存在：' + k);
    return this.execOne(def, q);
  }

  /** 本地时间戳（体检报告上写「什么时候查的」，不能用 UTC 显示给用户） */
  private stamp() {
    const d = new Date();
    const p = (x: number) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  /**
   * 体检备注：把统计卡里「未设安全库存 / 未设库存上限」这类缺配置信息翻译成一句人话。
   * 空表分两种——真没业务发生、或客户没填阈值；后者必须写清楚，否则看着就是报表坏了。
   */
  private hintOf(totals: any[]): string {
    const miss = (totals || []).filter((t) => t && /未设/.test(String(t.label)));
    if (!miss.length) return '';
    return miss.map((t) => `${t.value} 个品项${t.label}`).join('；') + '，填了才会进表';
  }

  /**
   * 报表一键体检：把全部报表按默认区间（近 30 天）各跑一遍，
   * 只回「有没有行、有没有报错、耗时、缺配置提示」，不拉具体明细。
   * 客户说「好多报表没数据」时，点一下就能分清是真没业务、还是某几张真坏了。
   */
  async health(q: any) {
    const started = Date.now();
    const today = this.today();
    const to = String(q?.end || q?.to || today).slice(0, 10);
    const from = String(q?.start || q?.from || this.addDays(to, -29)).slice(0, 10);
    // 体检只关心「有没有行」，条数压到 200（和报表页默认一致），52 张串起来也够快；
    // 命中 200 说明还有更多，页面按「200+」显示，别让人误以为只有 200 行
    const q2 = { ...(q || {}), start: from, end: to, limit: 200 };
    const items: any[] = [];
    for (const def of ALL) {
      const t0 = Date.now();
      try {
        const r = await this.execOne(def, q2);
        items.push({
          key: def.key,
          name: def.name,
          group: def.group,
          status: r.count > 0 ? 'ok' : 'empty',
          count: r.count,
          costMs: Date.now() - t0,
          hint: this.hintOf(r.totals),
        });
      } catch (e: any) {
        // 单张挂掉不影响其它 51 张，把错误原样带回去给页面看
        items.push({
          key: def.key,
          name: def.name,
          group: def.group,
          status: 'error',
          count: 0,
          costMs: Date.now() - t0,
          hint: String(e?.message || '执行失败').slice(0, 300),
        });
      }
    }
    return {
      checkedAt: this.stamp(),
      from,
      to,
      limit: 200,
      storeId: currentStoreId(),
      allStores: currentStoreId() <= 0,
      total: ALL.length,
      okCnt: items.filter((i) => i.status === 'ok').length,
      emptyCnt: items.filter((i) => i.status === 'empty').length,
      errCnt: items.filter((i) => i.status === 'error').length,
      costMs: Date.now() - started,
      items,
    };
  }
}
