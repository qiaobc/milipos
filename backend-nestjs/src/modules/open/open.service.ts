/**
 * 开放接口的应用登记与调用留痕。
 *
 * 管两张表（建表语句在 infra/schema-registry.ts，启动自动补，不写手写迁移）：
 *   open_app       应用登记：app_id / 加密后的 app_secret / 授权门店 / 授权能力 / 回调地址 /
 *                  IP 白名单 / 每分钟限流 / 启停 / 最近调用时间
 *   open_call_log  调用留痕：谁（app_id）在什么时候、从哪个 IP、调了哪个接口、
 *                  耗时多少、返回码是多少 —— 出问题时先看这张表，不靠猜
 *
 * 不做什么：不发员工账号、不碰员工表。第三方拿的是 app_id + app_secret，
 * 换来的只是「按授权范围读数据」的进程内身份（见 open.guard.ts）。
 *
 * 密钥怎么存：app_secret 与支付通道密码走同一套加密（common/secret.ts 的 encryptSecret），
 * 库里没有明文密钥；后台「重置密钥」时明文只回一次，之后谁也取不到。
 */
import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import { DbService } from '../../infra/db';
import { CacheService } from '../../infra/cache';
import { BizException, Code } from '../../common/result';
import { encryptSecret, decryptSecret } from '../../common/secret';
import { parseStoreList, parseScopeList } from './open-sign.util';

/** 应用登记的对外形态（不带 secret 密文，secret 只在新增/重置时单独返回一次） */
export interface OpenAppRow {
  id: number;
  appId: string;
  appName: string;
  secretEnc: string;
  stores: string;
  scopes: string;
  notifyUrl: string;
  ipWhitelist: string;
  ratePerMin: number;
  ratePerSec: number;
  rowsPerHour: number;
  status: number;
  remark: string;
  lastUsedAt: string | null;
  createdAt: string;
}

/**
 * 应用缓存：每个请求都要查一次应用，直接打库在高峰会拖慢，30 秒过期足够。
 * 改了应用（启停 / 重置密钥 / 改授权门店）时主动清缓存，是立即生效的主路径；
 * 30 秒过期是兜底，防的是「另一台实例改了、这台还没清」这种多进程场景。
 */
const APP_CACHE_TTL_MS = 30 * 1000;
const APP_CACHE_KEY = (appId: string) => `open:app:${appId}`;

/**
 * 限流默认值（1.44.0 起）。
 *
 * 为什么要有这两项：以前只有「每分钟 120 次」一层，而且所有接口共用一个计数。
 * 爬虫的特征不是「请求快」，而是「持续往回搬行」——每分钟 120 次、每次 size=200，
 * 一小时就是 144 万行，分钟限流根本挡不住。所以补两层：
 *   ratePerSec  秒级平均速率（令牌桶，允许少量突发），挡「1 秒内连打几十次」；
 *   rowsPerHour 每小时累计返回行数上限，挡「一直翻页把表搬走」——正常业务一次查几十条，到不了。
 * 两个都填 0 表示关掉该项，只留每分钟那层。
 */
export const OPEN_RATE_PER_SEC_DEFAULT = 1.2;
export const OPEN_ROWS_PER_HOUR_DEFAULT = 30000;

/** 秒级令牌桶的突发容量：1.2 次/秒的速率下允许一次打出 3 个请求，再多就要等补充 */
const OPEN_BURST = 3;
/** 行数预算的统计窗口：滚动 60 分钟 */
const ROW_WINDOW_MS = 60 * 60 * 1000;

@Injectable()
export class OpenService {
  private readonly logger = new Logger('OpenApi');

  constructor(private readonly db: DbService, private readonly cache: CacheService) {}

  /** 生成 app_id：opl_ + 12 位随机（够用且不至于和员工账号混淆） */
  newAppId(): string {
    return 'opl_' + crypto.randomBytes(6).toString('hex');
  }

  /** 生成 app_secret：32 字节随机，明文只在新增/重置的响应里出现一次 */
  newSecret(): string {
    return crypto.randomBytes(32).toString('hex');
  }

  /** 应用列表（后台页面用；不返回密钥） */
  async listApps(q: any = {}) {
    const page = Math.max(1, Number(q?.page) || 1);
    const size = Math.min(100, Math.max(1, Number(q?.size) || 20));
    const where: string[] = ['1=1'];
    const params: any[] = [];
    if (q?.keyword) {
      where.push('(app_id LIKE ? OR app_name LIKE ? OR remark LIKE ?)');
      const kw = `%${String(q.keyword).trim()}%`;
      params.push(kw, kw, kw);
    }
    if (q?.status !== '' && q?.status != null) {
      where.push('status=?');
      params.push(Number(q.status));
    }
    const sqlWhere = where.join(' AND ');
    const total = (await this.db.one<any>(`SELECT COUNT(*) c FROM open_app WHERE ${sqlWhere}`, params))?.c || 0;
    const rows = await this.db.query<any[]>(
      `SELECT * FROM open_app WHERE ${sqlWhere} ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return { total: Number(total), size, page, records: rows.map((r) => this.toView(r)) };
  }

  /** 单条（编辑回显用） */
  async getApp(id: number) {
    const row = await this.db.one<any>('SELECT * FROM open_app WHERE id=?', [Number(id)]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '应用不存在');
    return this.toView(row);
  }

  /**
   * 新增应用：返回明文 secret 一次，同时把「授权门店」按门店档案校验一遍。
   * 门店填错（比如填了已删除的 id）在这里就报，别等第三方调接口时才发现查不到数。
   */
  async createApp(body: any) {
    const appName = String(body?.appName ?? '').trim();
    if (!appName) throw new BizException(Code.PARAM_ERROR, '请填写应用名称');
    const stores = parseStoreList(body?.stores);
    await this.assertStoresExist(stores);
    const appId = this.newAppId();
    const secret = this.newSecret();
    await this.db.insert('open_app', {
      app_id: appId,
      app_name: appName,
      secret_enc: encryptSecret(secret),
      stores: stores.join(','),
      scopes: parseScopeList(body?.scopes).join(','),
      notify_url: String(body?.notifyUrl ?? '').trim(),
      ip_whitelist: String(body?.ipWhitelist ?? '').trim(),
      rate_per_min: Math.min(6000, Math.max(1, Number(body?.ratePerMin) || 120)),
      rate_per_sec: this.pickRatePerSec(body?.ratePerSec),
      rows_per_hour: this.pickRowsPerHour(body?.rowsPerHour),
      status: Number(body?.status) === 0 ? 0 : 1,
      remark: String(body?.remark ?? '').trim().slice(0, 200),
    });
    this.cache.delete(APP_CACHE_KEY(appId));
    return { appId, appSecret: secret };
  }

  /** 编辑应用：不允许改 app_id（对接方已经写进代码，改了等于换应用）；密钥另走重置 */
  async updateApp(id: number, body: any) {
    const row = await this.db.one<any>('SELECT * FROM open_app WHERE id=?', [Number(id)]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '应用不存在');
    const patch: Record<string, any> = {};
    if (body?.appName != null) {
      const name = String(body.appName).trim();
      if (!name) throw new BizException(Code.PARAM_ERROR, '请填写应用名称');
      patch.app_name = name;
    }
    if (body?.stores != null) {
      const stores = parseStoreList(body.stores);
      await this.assertStoresExist(stores);
      patch.stores = stores.join(',');
    }
    if (body?.scopes != null) patch.scopes = parseScopeList(body.scopes).join(',');
    if (body?.notifyUrl != null) patch.notify_url = String(body.notifyUrl).trim();
    if (body?.ipWhitelist != null) patch.ip_whitelist = String(body.ipWhitelist).trim();
    if (body?.ratePerMin != null) patch.rate_per_min = Math.min(6000, Math.max(1, Number(body.ratePerMin) || 120));
    // 秒级与行数两项都允许显式传 0 表示「不限」，所以不能写 `|| 默认值`（0 会被吃掉变回默认）
    if (body?.ratePerSec != null) patch.rate_per_sec = this.pickRatePerSec(body.ratePerSec);
    if (body?.rowsPerHour != null) patch.rows_per_hour = this.pickRowsPerHour(body.rowsPerHour);
    if (body?.status != null) patch.status = Number(body.status) === 0 ? 0 : 1;
    if (body?.remark != null) patch.remark = String(body.remark).trim().slice(0, 200);
    if (Object.keys(patch).length) await this.db.update('open_app', Number(id), patch);
    this.cache.delete(APP_CACHE_KEY(row.app_id));
    return { ok: true };
  }

  /** 启停（后台列表上的开关，单独接口，避免整表单提交） */
  async setStatus(id: number, status: number) {
    const row = await this.db.one<any>('SELECT * FROM open_app WHERE id=?', [Number(id)]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '应用不存在');
    await this.db.update('open_app', Number(id), { status: Number(status) === 0 ? 0 : 1 });
    this.cache.delete(APP_CACHE_KEY(row.app_id));
    return { ok: true };
  }

  /**
   * 重置密钥：新密钥明文只在这里返回一次。
   * 不提供「查看原密钥」——库里只有密文，能随时看等于密钥形同虚设。
   */
  async resetSecret(id: number) {
    const row = await this.db.one<any>('SELECT * FROM open_app WHERE id=?', [Number(id)]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '应用不存在');
    const secret = this.newSecret();
    await this.db.update('open_app', Number(id), { secret_enc: encryptSecret(secret) });
    this.cache.delete(APP_CACHE_KEY(row.app_id));
    return { appId: row.app_id, appSecret: secret };
  }

  /** 删除应用：只允许删已停用的，避免正在对接的应用被误删导致第三方直接断掉 */
  async removeApp(id: number) {
    const row = await this.db.one<any>('SELECT * FROM open_app WHERE id=?', [Number(id)]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '应用不存在');
    if (Number(row.status) !== 0) throw new BizException(Code.PARAM_ERROR, '请先停用再删除（避免对接中的第三方直接断掉）');
    await this.db.execute('DELETE FROM open_app WHERE id=?', [Number(id)]);
    this.cache.delete(APP_CACHE_KEY(row.app_id));
    return { ok: true };
  }

  /** 调用日志分页（后台排查用） */
  async listLogs(q: any = {}) {
    const page = Math.max(1, Number(q?.page) || 1);
    const size = Math.min(200, Math.max(1, Number(q?.size) || 20));
    const where: string[] = ['1=1'];
    const params: any[] = [];
    if (q?.appId) { where.push('app_id=?'); params.push(String(q.appId).trim()); }
    if (q?.path) { where.push('path LIKE ?'); params.push(`%${String(q.path).trim()}%`); }
    if (q?.bizCode !== '' && q?.bizCode != null) { where.push('biz_code=?'); params.push(Number(q.bizCode)); }
    if (q?.dateFrom) { where.push('created_at>=?'); params.push(`${String(q.dateFrom).slice(0, 10)} 00:00:00`); }
    if (q?.dateTo) { where.push('created_at<=?'); params.push(`${String(q.dateTo).slice(0, 10)} 23:59:59`); }
    const sqlWhere = where.join(' AND ');
    const total = (await this.db.one<any>(`SELECT COUNT(*) c FROM open_call_log WHERE ${sqlWhere}`, params))?.c || 0;
    const rows = await this.db.query<any[]>(
      `SELECT id, app_id, method, path, query, biz_code, http_status, cost_ms, ip, created_at
       FROM open_call_log WHERE ${sqlWhere} ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return {
      total: Number(total), size, page,
      records: rows.map((r) => ({
        id: r.id, appId: r.app_id, method: r.method, path: r.path, query: r.query,
        bizCode: Number(r.biz_code) || 0, httpStatus: Number(r.http_status) || 200,
        costMs: Number(r.cost_ms) || 0, ip: r.ip || '', createdAt: r.created_at,
      })),
    };
  }

  /** 写一条调用留痕。写失败只记日志不抛：审计不能反过来把正常请求打挂 */
  async writeLog(entry: {
    appId: string; method: string; path: string; query: string;
    bodyHash: string; bizCode: number; httpStatus: number; costMs: number; ip: string;
  }) {
    try {
      await this.db.insert('open_call_log', {
        app_id: entry.appId || '',
        method: String(entry.method || '').slice(0, 10),
        path: String(entry.path || '').slice(0, 200),
        query: String(entry.query || '').slice(0, 500),
        body_hash: String(entry.bodyHash || '').slice(0, 64),
        biz_code: Number(entry.bizCode) || 0,
        http_status: Number(entry.httpStatus) || 200,
        cost_ms: Math.max(0, Math.round(Number(entry.costMs) || 0)),
        ip: String(entry.ip || '').slice(0, 64),
      });
    } catch (e: any) {
      this.logger.warn('调用日志写入失败：' + (e?.message || e));
    }
  }

  /** 取应用（带 30 秒缓存）；不存在返回 null，由守卫决定报什么 */
  async findApp(appId: string): Promise<OpenAppRow | null> {
    const key = APP_CACHE_KEY(appId);
    const cached = this.cache.get<OpenAppRow | null>(key);
    if (cached !== undefined) return cached;
    const row = await this.db.one<any>('SELECT * FROM open_app WHERE app_id=?', [appId]);
    const view = row ? this.toRow(row) : null;
    this.cache.set(key, view, APP_CACHE_TTL_MS);
    return view;
  }

  /** 解密应用密钥（只在验签时用，不对外返回） */
  secretOf(app: OpenAppRow): string {
    return decryptSecret(app.secretEnc);
  }

  /** 最近调用时间：只更新这一列，顺带的副产品，不阻塞请求（失败就算了） */
  touchLastUsed(appId: string) {
    this.db.execute('UPDATE open_app SET last_used_at=NOW() WHERE app_id=?', [appId]).catch(() => null);
  }

  /**
   * 三层限流：返回 null 表示放行，返回文字就是拒绝原因（直接回给调用方）。
   *
   * 分「读」「写」两个桶：外卖收单（order.write）单独计数，
   * 免得平台推单高峰被同应用的商品/订单查询把额度吃掉，出现「该开的单开不出来」。
   * 三层计数全在单进程内存（和 main.ts 的登录限流同一套思路），重启清零可接受：
   * 这是防滥用的软闸，不是计费口径，不该为它加一次库写的开销。
   */
  checkRate(app: OpenAppRow, bucket: 'read' | 'write'): string | null {
    const now = Date.now();
    const bkey = bucket === 'write' ? 'w' : 'r';

    // 第一层：每分钟总量（固定窗口，沿用 1.42.0 的字段，口径没变）
    if (app.ratePerMin > 0) {
      const minute = Math.floor(now / 60000);
      const used = this.cache.increment(`open:rl:${app.appId}:${bkey}:${minute}`, 60 * 1000);
      if (used > app.ratePerMin) return `超出该应用每分钟 ${app.ratePerMin} 次的调用上限`;
    }

    // 第二层：秒级令牌桶。分钟限流是固定窗口，59 秒攒下的额度能在第 60 秒一次打光，
    // 所以 1 秒内连打几十次这种突发必须靠令牌桶挡；1.2 次/秒这类小数速率也只有它能表达。
    // 只对「读」桶生效：外卖收单是真业务，平台高峰期一秒推几单很正常，
    // 用 1.2 次/秒去卡会把该开的单挡掉——它的防滥用靠每分钟上限与平台自身的推单节奏就够了。
    if (app.ratePerSec > 0 && bucket === 'read') {
      if (!this.takeToken(`${app.appId}:${bkey}`, app.ratePerSec, now)) {
        return `调用太快：该应用每秒最多 ${app.ratePerSec} 次，请稍后重试`;
      }
    }

    // 第三层：每小时累计取数行数。行数由 controller 出数后回报（recordRows），
    // 这里只做「已经超了就提前拒」，避免超了还继续翻页。
    if (app.rowsPerHour > 0) {
      const used = this.rowsUsed(app.appId, now);
      if (used >= app.rowsPerHour) {
        return `本小时取数已达上限（${app.rowsPerHour} 行），请稍后再试`;
      }
    }
    return null;
  }

  /** 秒级令牌桶状态：key = appId:桶，值 = 当前令牌数 + 上次补充时间 */
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  /** 取一个令牌：够就扣掉返回 true，不够返回 false。桶容量固定 OPEN_BURST */
  private takeToken(key: string, ratePerSec: number, now: number): boolean {
    const cur = this.buckets.get(key);
    if (!cur) {
      // 首次见到这个应用：给满桶再扣一个，别让第一个请求就被误判成超速
      this.buckets.set(key, { tokens: OPEN_BURST - 1, at: now });
      return true;
    }
    // 按流逝时间线性补充，封顶桶容量（多了会攒成大突发，就失去平滑意义）
    const gained = (Math.max(0, now - cur.at) / 1000) * ratePerSec;
    cur.tokens = Math.min(OPEN_BURST, cur.tokens + gained);
    cur.at = now;
    if (cur.tokens < 1) return false;
    cur.tokens -= 1;
    return true;
  }

  /** 取数行数窗口：key = appId，值 = 「分钟片号 → 该分钟累计行数」 */
  private readonly rowHits = new Map<string, Map<number, number>>();

  /** 记录本次返回了多少行；0 行也记，方便在日志里看出「一直在查但没数据」的爬取行为 */
  recordRows(appId: string, rows: number): void {
    if (!appId) return;
    const n = Math.max(0, Math.round(Number(rows) || 0));
    const now = Date.now();
    const slice = Math.floor(now / 60000);
    let m = this.rowHits.get(appId);
    if (!m) {
      m = new Map<number, number>();
      this.rowHits.set(appId, m);
    }
    m.set(slice, (m.get(slice) || 0) + n);
    // 顺手丢掉窗口外的分钟片，避免这张表只增不减
    const floor = Math.floor((now - ROW_WINDOW_MS) / 60000);
    for (const k of Array.from(m.keys())) {
      if (k <= floor) m.delete(k);
    }
  }

  /** 最近 60 分钟该应用累计返回的行数 */
  rowsUsed(appId: string, now: number): number {
    const m = this.rowHits.get(appId);
    if (!m) return 0;
    const floor = Math.floor((now - ROW_WINDOW_MS) / 60000);
    let sum = 0;
    m.forEach((v, k) => {
      if (k > floor) sum += v;
    });
    return sum;
  }

  /**
   * 秒级速率清洗：不传用默认 1.2；传 0 表示不限；其余夹在 0.1~50 并保留两位小数。
   * 不能写 `Number(v) || 默认`——那样「显式传 0 想关掉」会被吃成默认值，改了配置却不生效。
   */
  private pickRatePerSec(v: any): number {
    if (v == null || v === '') return OPEN_RATE_PER_SEC_DEFAULT;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return OPEN_RATE_PER_SEC_DEFAULT;
    if (n === 0) return 0;
    return Math.min(50, Math.round(Math.max(0.1, n) * 100) / 100);
  }

  /** 每小时行数清洗：不传用默认 30000；传 0 表示不限；其余夹在 1~2000000 */
  private pickRowsPerHour(v: any): number {
    if (v == null || v === '') return OPEN_ROWS_PER_HOUR_DEFAULT;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return OPEN_ROWS_PER_HOUR_DEFAULT;
    if (n === 0) return 0;
    return Math.min(2000000, Math.max(1, Math.round(n)));
  }

  /** 防重放：同一个 nonce 在时间窗内只能用一次 */
  useNonce(appId: string, nonce: string, ttlMs: number): boolean {
    return this.cache.tryLock(`open:nonce:${appId}:${nonce}`, ttlMs);
  }

  /** 门店档案校验：填了不存在的门店直接报错，别让第三方查半天空数据 */
  private async assertStoresExist(stores: number[]) {
    if (!stores.length) return;
    const rows = await this.db.query<any[]>(
      `SELECT id FROM store WHERE is_deleted=0 AND id IN (${stores.map(() => '?').join(',')})`,
      stores,
    );
    const found = new Set(rows.map((r) => Number(r.id)));
    const missing = stores.filter((id) => !found.has(id));
    if (missing.length) throw new BizException(Code.PARAM_ERROR, `门店不存在或已删除：${missing.join('、')}`);
  }

  /** 库里行 → 内部结构 */
  private toRow(r: any): OpenAppRow {
    return {
      id: Number(r.id),
      appId: r.app_id,
      appName: r.app_name || '',
      secretEnc: r.secret_enc || '',
      stores: r.stores || '',
      scopes: r.scopes || '',
      notifyUrl: r.notify_url || '',
      ipWhitelist: r.ip_whitelist || '',
      ratePerMin: Number(r.rate_per_min) || 0,
      // 老库刚补列时这两列可能还是 NULL：按「没配过」处理，回落到默认值，
      // 不能读成 0（0 的语义是「不限」，会把老应用的限流静默关掉）
      ratePerSec: r.rate_per_sec == null ? OPEN_RATE_PER_SEC_DEFAULT : Number(r.rate_per_sec) || 0,
      rowsPerHour: r.rows_per_hour == null ? OPEN_ROWS_PER_HOUR_DEFAULT : Number(r.rows_per_hour) || 0,
      status: Number(r.status) || 0,
      remark: r.remark || '',
      lastUsedAt: r.last_used_at || null,
      createdAt: r.created_at || '',
    };
  }

  /** 库里行 → 页面视图（不带密钥密文） */
  private toView(r: any) {
    const row = this.toRow(r);
    return {
      id: row.id,
      appId: row.appId,
      appName: row.appName,
      stores: parseStoreList(row.stores),
      scopes: parseScopeList(row.scopes),
      notifyUrl: row.notifyUrl,
      ipWhitelist: row.ipWhitelist,
      ratePerMin: row.ratePerMin,
      ratePerSec: row.ratePerSec,
      rowsPerHour: row.rowsPerHour,
      status: row.status,
      remark: row.remark,
      lastUsedAt: row.lastUsedAt,
      createdAt: row.createdAt,
    };
  }
}
