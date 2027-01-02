import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { BizException, Code } from '../../common/result';
import { currentUser } from '../../common/context';

/**
 * 列表公共列设置：管理员在「列设置」里选「公共列设置」保存后，全店所有人打开这个列表都用这套列。
 *
 * 设计口径：
 *   · 个人设置存浏览器 localStorage，不进库；库里只存公共这一份，按 page 唯一。
 *   · 生效优先级（前端做）：个人设置 > 公共设置 > 出厂默认。
 *   · 服务端只做结构与边界校验，不认具体列 key —— 列定义属于页面（前端 PC_DEFS），
 *     后端硬编码一份列清单会在加列时两边不同步，反而更容易出错。
 *     所以这里只保证：是个非空数组、每项 key 是短字符串、title 不超长、w 在 50~600、
 *     至少留一列显示、总列数不超 50、JSON 不超过 8KB。
 */

/** 允许配置的页面键：加新页面前先在这里登记，避免库被任意键写满 */
const ALLOWED_PAGES = ['products'];

/** 单份配置的 JSON 上限，超了直接拒：正常 20 列也就 2KB 出头 */
const MAX_CONFIG_BYTES = 8 * 1024;

@Injectable()
export class ColSettingService {
  constructor(private db: DbService) {}

  /** 读某页的公共列设置；没设置过返回 config=null，前端按「无公共设置」处理 */
  async get(page: string) {
    const pg = this.normalizePage(page);
    const row = await this.db.one<any>(
      'SELECT page, config, updated_by, updated_by_name, updated_at FROM sys_col_setting WHERE page=?',
      [pg],
    );
    if (!row) return { page: pg, config: null, updatedBy: null, updatedByName: '', updatedAt: null };
    let config: any = null;
    try { config = row.config ? JSON.parse(row.config) : null; } catch (e) { config = null; }
    return {
      page: pg,
      config: Array.isArray(config) ? config : null,
      updatedBy: row.updated_by ?? null,
      updatedByName: row.updated_by_name || '',
      updatedAt: row.updated_at || null,
    };
  }

  /** 保存公共列设置（有则改、无则插）。同一 page 只留一条，靠唯一键兜住并发写 */
  async save(page: string, config: any) {
    const pg = this.normalizePage(page);
    const list = this.sanitize(config);
    const text = JSON.stringify(list);
    if (Buffer.byteLength(text, 'utf8') > MAX_CONFIG_BYTES) {
      throw new BizException(Code.PARAM_ERROR, '列设置内容过大（超过 8KB），请减少列数或缩短标题');
    }
    const u = currentUser();
    // 改前留底：谁在什么时候把这套列设置换成了什么，出问题能追溯
    const before = await this.db.one<any>('SELECT config FROM sys_col_setting WHERE page=?', [pg]);
    await this.db.execute(
      `INSERT INTO sys_col_setting (page, config, updated_by, updated_by_name)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE config=VALUES(config), updated_by=VALUES(updated_by),
         updated_by_name=VALUES(updated_by_name), updated_at=NOW()`,
      [pg, text, u?.userId ?? null, u?.realName || u?.username || ''],
    );
    const after = await this.get(pg);
    return { ...after, before: before?.config ? this.safeParse(before.config) : null };
  }

  /** 页面键白名单校验：前端传什么进来都得在这里过一遍 */
  private normalizePage(page: string) {
    const pg = String(page || '').trim();
    if (!ALLOWED_PAGES.includes(pg)) {
      throw new BizException(Code.PARAM_ERROR, `不支持的页面键：${pg || '(空)'}`);
    }
    return pg;
  }

  /** 把前端传来的列配置洗成可落库的结构；洗不干净就拒绝，不做“猜你想要”的容错 */
  private sanitize(config: any) {
    if (!Array.isArray(config) || !config.length) {
      throw new BizException(Code.PARAM_ERROR, '列设置不能为空');
    }
    if (config.length > 50) {
      throw new BizException(Code.PARAM_ERROR, '列数过多（超过 50 列）');
    }
    const out: Array<{ key: string; show: boolean; title: string; w: number }> = [];
    const seen = new Set<string>();
    for (const it of config) {
      const key = String(it?.key ?? '').trim();
      if (!key || key.length > 40 || !/^[A-Za-z][A-Za-z0-9_]*$/.test(key)) {
        throw new BizException(Code.PARAM_ERROR, `列标识不合法：${key || '(空)'}`);
      }
      if (seen.has(key)) throw new BizException(Code.PARAM_ERROR, `列标识重复：${key}`);
      seen.add(key);
      const title = String(it?.title ?? '').trim().slice(0, 20);
      const wRaw = Number(it?.w);
      const w = Number.isFinite(wRaw) ? Math.min(Math.max(Math.round(wRaw), 50), 600) : 100;
      out.push({ key, show: it?.show !== false, title, w });
    }
    if (!out.some((c) => c.show)) {
      throw new BizException(Code.PARAM_ERROR, '至少要留一列显示');
    }
    return out;
  }

  private safeParse(text: string) {
    try { return JSON.parse(text); } catch (e) { return null; }
  }
}
