import { Injectable, OnModuleInit } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService, DbLike } from '../../infra/db';
import { BizException, Code } from '../../common/result';
import { todayYmd } from '../../common/datetime';
import { assertStoreAccess, currentStoreId, currentUser, hasPerm } from '../../common/context';
import { decryptSecret, encryptSecret, secretKeyConfigured } from '../../common/secret';
import { OrganizationService } from '../organization/organization.service';
import { TaimiGateway, TaimiConfig, TaimiSession } from './taimi.gateway';
import { TAIMI_FAMILY, channelByCode, TaimiFamilyChannel } from './taimi-channels';

const PID_CACHE_TTL = 30 * 1000;

/** 结算通道键（taimi/jingyoumi）→ 付款方式编码（TAIMI/JINGYOUMI） */
function channelByKeyLocal(key?: string): string {
  const k = String(key || '').trim().toLowerCase();
  if (k === 'jingyoumi') return 'JINGYOUMI';
  return 'TAIMI';
}

/**
 * 太米积分（外部积分抵扣）业务层
 *
 * 与「本店会员积分」完全独立：
 *  - 本店积分：本地 member.points，结算时本地事务扣减；
 *  - 太米积分：按手机号查太米会员，调太米接口实时扣减，本地只记 taimi_point_log 台账。
 * 抵扣比例按「1 元 = N 积分」，金额转积分向下取整（少扣不多扣）。
 */
@Injectable()
export class TaimiService implements OnModuleInit {
  // 按通道编码缓存付款方式 id（太米 / 鲸有米各一条，不能共用一份缓存）
  private pidCache = new Map<string, { id: number; at: number }>();

  constructor(private db: DbService, private org: OrganizationService) {}

  async onModuleInit() {
    await this.ensureTables();
    this.startVerifyLoop();
    this.startAlertLoop();
  }

  /** 台账/会话表（升级 SQL 里也有，这里兜底，避免漏跑 SQL 就报 500） */
  private async ensureTables() {
    await this.db.execute(`CREATE TABLE IF NOT EXISTS taimi_point_log (
      id INT AUTO_INCREMENT PRIMARY KEY,
      store_id BIGINT NOT NULL DEFAULT 0,
      order_no VARCHAR(40) NOT NULL DEFAULT '',
      phone VARCHAR(20) NOT NULL DEFAULT '',
      member_id VARCHAR(32) NOT NULL DEFAULT '',
      member_name VARCHAR(50) NOT NULL DEFAULT '',
      member_card_id BIGINT NOT NULL DEFAULT 0 COMMENT '本地会员卡ID',
      payment_id INT NOT NULL DEFAULT 0,
      direction VARCHAR(10) NOT NULL DEFAULT '',
      points DECIMAL(12,2) NOT NULL DEFAULT 0.00,
      amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
      ratio DECIMAL(10,4) NOT NULL DEFAULT 0.0000,
      biz_no VARCHAR(64) NOT NULL DEFAULT '',
      remark VARCHAR(200) NOT NULL DEFAULT '',
      status VARCHAR(10) NOT NULL DEFAULT 'pending',
      checked_at DATETIME NULL,
      checked_by BIGINT NOT NULL DEFAULT 0,
      checked_by_name VARCHAR(50) NOT NULL DEFAULT '',
      resp_msg VARCHAR(255) NOT NULL DEFAULT '',
      operator_id BIGINT DEFAULT 0,
      operator_name VARCHAR(50) DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_order (order_no),
      KEY idx_phone (phone),
      KEY idx_status (status),
      KEY idx_biz (biz_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await this.db.execute(`CREATE TABLE IF NOT EXISTS taimi_session (
      id INT AUTO_INCREMENT PRIMARY KEY,
      payment_id INT NOT NULL,
      store_id BIGINT NOT NULL DEFAULT 0,
      cookies TEXT,
      token VARCHAR(255) NOT NULL DEFAULT '',
      public_key TEXT,
      shop_name VARCHAR(100) NOT NULL DEFAULT '',
      login_at DATETIME NULL,
      last_active INT NOT NULL DEFAULT 0,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uk_pid_store (payment_id, store_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await this.ensureSchema();
  }

  /**
   * 增量补列/补索引（升级 SQL 漏跑也不至于 500）
   * 2026-12-24 加固：
   *  - used_before：扣减前该会员「已使用积分」，超时后靠它的增量判断到底扣没扣
   *  - checked_at：未知态核对时间
   *  - uk_biz_dir：同一业务号+方向只允许一条，防止连点/补跑插两条 reduce
   */
  private async ensureSchema() {
    const hasCol = async (col: string) => Number((await this.db.one<any>(
      'SELECT COUNT(*) c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?',
      ['taimi_point_log', col],
    ))?.c || 0) > 0;
    if (!(await hasCol('used_before'))) {
      await this.db.execute("ALTER TABLE taimi_point_log ADD COLUMN used_before DECIMAL(12,2) NULL COMMENT '扣减前已使用积分（未知态核对锚点）' AFTER ratio");
    }
    if (!(await hasCol('checked_at'))) {
      await this.db.execute("ALTER TABLE taimi_point_log ADD COLUMN checked_at DATETIME NULL COMMENT '未知态核对时间' AFTER status");
    }
    // 2026-12-24 P0：核对/处置是谁点的（「未知→未扣」会放开重新收款，必须查得到人）
    if (!(await hasCol('checked_by'))) {
      await this.db.execute("ALTER TABLE taimi_point_log ADD COLUMN checked_by BIGINT NOT NULL DEFAULT 0 COMMENT '核对/处置人ID' AFTER checked_at");
    }
    if (!(await hasCol('checked_by_name'))) {
      await this.db.execute("ALTER TABLE taimi_point_log ADD COLUMN checked_by_name VARCHAR(50) NOT NULL DEFAULT '' COMMENT '核对/处置人姓名' AFTER checked_by");
    }
    // 2026-12-24 P0：这笔扣分属于哪张本地会员卡（没有它就成「无归属记录」，退款客诉对不上人）
    if (!(await hasCol('member_card_id'))) {
      await this.db.execute("ALTER TABLE taimi_point_log ADD COLUMN member_card_id BIGINT NOT NULL DEFAULT 0 COMMENT '本地会员卡ID' AFTER member_name");
    }
    // status 要装得下 not_charged（11 字符），老表是 VARCHAR(10)
    const statusLen = Number((await this.db.one<any>(
      'SELECT CHARACTER_MAXIMUM_LENGTH l FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?',
      ['taimi_point_log', 'status'],
    ))?.l || 0);
    if (statusLen > 0 && statusLen < 16) {
      await this.db.execute("ALTER TABLE taimi_point_log MODIFY COLUMN status VARCHAR(16) NOT NULL DEFAULT 'pending'");
    }
    const hasIdx = Number((await this.db.one<any>(
      'SELECT COUNT(*) c FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND INDEX_NAME=?',
      ['taimi_point_log', 'uk_biz_dir'],
    ))?.c || 0) > 0;
    if (!hasIdx) {
      try {
        await this.db.execute('ALTER TABLE taimi_point_log ADD UNIQUE KEY uk_biz_dir (biz_no, direction)');
      } catch (e: any) {
        // 历史重复数据会挡住唯一键：不阻断启动，升级 SQL 里带改名清理
        // eslint-disable-next-line no-console
        console.warn('[taimi] 唯一键 uk_biz_dir 建不上（历史重复数据），请跑 upgrade-2.34：', e?.message || e);
      }
    }
  }

  /** 付款方式行的 id（TAIMI / JINGYOUMI 各一条），登录会话按这个 id 隔离 */
  async paymentId(code = 'TAIMI'): Promise<number> {
    const ch = channelByCode(code);
    if (!ch) return 0;
    const hit = this.pidCache.get(ch.code);
    if (hit?.id && Date.now() - hit.at < PID_CACHE_TTL) return hit.id;
    const row = await this.db.one<any>(
      'SELECT id FROM payment_method WHERE code=? AND is_deleted=0 ORDER BY id LIMIT 1', [ch.code],
    );
    const id = Number(row?.id || 0);
    if (id) this.pidCache.set(ch.code, { id, at: Date.now() });
    return id;
  }

  /**
   * 太米族通道清单（后台付款方式 / 收银台按这个决定显示哪几家）
   * 2026-12-24 新增「鲸有米」：同一套协议、不同 OEM 站点与账号，各自一条付款方式。
   */
  async channels() {
    const out: any[] = [];
    for (const ch of TAIMI_FAMILY) {
      const cfg = await this.config(0, ch.code).catch(() => null as any);
      const pid = await this.paymentId(ch.code);
      out.push({
        code: ch.code, key: ch.key, name: ch.name, logo: ch.logo || '',
        defaultBase: ch.defaultBase,
        exists: !!pid, enabled: !!cfg?.enabled, mode: cfg?.mode || 'demo', ratio: cfg?.ratio || 1,
      });
    }
    return out;
  }

  /** 由付款方式 id 反查通道编码（历史台账行只有 payment_id） */
  private async codeOfPaymentId(pid: number): Promise<string> {
    const id = Number(pid) || 0;
    if (!id) return 'TAIMI';
    const row = await this.db.one<any>('SELECT code FROM payment_method WHERE id=?', [id]);
    return channelByCode(String(row?.code || '').toUpperCase())?.code || 'TAIMI';
  }

  /**
   * 当前操作人（核对人/处置人留痕用）。
   * 定时任务、启动自检都没有登录上下文，currentUser() 会抛「未登录」——这里必须吞掉，
   * 否则后台核对循环一跑就把整轮核对打断。
   */
  private actor(): { id: number; name: string } {
    try {
      const u = currentUser();
      return { id: Number(u.userId) || 0, name: String(u.realName || u.username || '') || '未记录' };
    } catch {
      return { id: 0, name: '系统自动' };
    }
  }

  /**
   * 按手机号确保「本地会员卡」存在（太米扣分自动建档，独立连接提交）。
   *
   * 为什么必须用独立连接、而不是写进结算事务：
   *   台账是独立提交的，结算事务一旦回滚（库存不足、后面一笔支付失败、接口报错），
   *   事务里建的会员卡会一起消失，台账就变成「有扣分、没人头」的孤儿记录 ——
   *   退款找不到人、客诉对不上、会员消费统计里也没有这笔，正是线上那 3 笔的问题。
   *
   * 口径与结算里的自动建档保持一致：store_id=0（全公司会员池）、member_no=M+手机号，
   * 已删除的档案优先复活（member_no 全局唯一，只查 is_deleted=0 会撞唯一键）。
   */
  async ensureLocalMember(phoneRaw: string, nameRaw = '', channelName = '太米积分'): Promise<{ id: number; memberNo: string } | null> {
    const phone = String(phoneRaw || '').trim();
    if (!/^1[3-9]\d{9}$/.test(phone)) return null;
    const old = await this.db.one<any>(
      'SELECT id, is_deleted, member_no FROM member WHERE phone=? ORDER BY (is_deleted=0) DESC, id LIMIT 1', [phone],
    );
    if (old?.id) {
      if (Number(old.is_deleted) !== 0) {
        await this.db.execute('UPDATE member SET is_deleted=0, status=1 WHERE id=?', [Number(old.id)]);
      }
      return { id: Number(old.id), memberNo: String(old.member_no || '') };
    }
    const name = (String(nameRaw || '').trim() || `${channelName}会员${phone.slice(-4)}`).slice(0, 50);
    try {
      const id = await this.db.insert('member', {
        store_id: 0, member_no: `M${phone}`, name, phone, card_type: 1,
        register_source: channelName, remark: `${channelName}扣分自动建档（台账可追溯）`.slice(0, 200),
        balance: 0, points: 0, total_consumption: 0, consumption_count: 0, status: 1,
      });
      return { id: Number(id), memberNo: `M${phone}` };
    } catch (e: any) {
      // 并发/收银台重试会同时建档：撞唯一键就当已存在，再查一次
      if (!/ER_DUP_ENTRY|Duplicate entry/i.test(String(e?.message || e))) throw e;
      const again = await this.db.one<any>(
        'SELECT id, member_no FROM member WHERE phone=? AND is_deleted=0 ORDER BY id LIMIT 1', [phone],
      );
      return again?.id ? { id: Number(again.id), memberNo: String(again.member_no || '') } : null;
    }
  }

  /** 读通道配置（含解密的操作员密码）；code = TAIMI / JINGYOUMI */
  async config(storeId = currentStoreId(), code = 'TAIMI') {
    const ch: TaimiFamilyChannel = channelByCode(code) || channelByCode('TAIMI')!;
    const { enabled, config } = await this.org.channelConfig(ch.code, storeId);
    const c = config || {};
    return {
      code: ch.code,
      key: ch.key,
      bizPrefix: ch.bizPrefix,
      channelName: ch.name,
      logo: ch.logo || '',
      enabled,
      mode: String(c.mode || 'demo'),
      baseUrl: String(c.base_url || ch.defaultBase).trim(),
      shopNo: String(c.shop_no || '').trim(),
      username: String(c.username || '').trim(),
      password: decryptSecret(String(c.password || '')),
      ratio: Number(c.ratio || 1) || 1,
      // 默认必须校验证书；只有后台显式配 insecure_tls=1 才关（关掉会红字警告）
      insecureTls: c.insecure_tls === true || String(c.insecure_tls || '') === '1',
      // 告警外发地址（企业微信/钉钉/飞书机器人）；空 = 只在后台页面告警
      alertWebhook: String(c.alert_webhook || '').trim(),
      configured: !!(c.shop_no && c.username && c.password),
      pid: await this.paymentId(ch.code),
    };
  }

  private gateway(cfg: { baseUrl: string; shopNo: string; username: string; password: string; insecureTls?: boolean; channelName?: string }, timeoutMs = 12000) {
    const gw: TaimiConfig = {
      baseUrl: cfg.baseUrl, shopNo: cfg.shopNo, username: cfg.username, password: cfg.password,
      insecureTls: !!cfg.insecureTls, channelName: cfg.channelName || '太米积分',
    };
    return new TaimiGateway(gw, timeoutMs);
  }

  async sessionRow(storeId = currentStoreId(), code = 'TAIMI'): Promise<any> {
    const pid = await this.paymentId(code);
    if (!pid) return null;
    const scope = await this.sessionScope(storeId, code);
    return this.db.one<any>('SELECT * FROM taimi_session WHERE payment_id=? AND store_id=?', [pid, scope]);
  }

  /**
   * 会话归属（2026-12-23 修）
   * ------------------------------------------------------------------
   * 现象：后台「付款方式 → 太米积分」登录成功了，收银台还是报「太米后台未登录」。
   * 原因：会话表 taimi_session 一律按门店隔离，而管理员是在「总部」（store_id=0）
   *       登录的，门店收银台（store_id=1）去查 1 那条，永远是空的。
   * 口径：太米本来就是一个店铺号一套后台账号 ——
   *       · 门店没单独填过太米门店号（payment_method_store.config_json.shop_no 为空）
   *         → 用总部那条会话，全公司共用；
   *       · 门店自己填了太米门店号 → 才是这个门店独立的一套会话。
   */
  private async sessionScope(storeId = currentStoreId(), code = 'TAIMI'): Promise<number> {
    const sid = Number(storeId) || 0;
    if (sid <= 0) return 0;
    const pid = await this.paymentId(code);
    if (!pid) return sid;
    const ps = await this.db.one<any>(
      'SELECT config_json FROM payment_method_store WHERE payment_method_id=? AND store_id=? AND is_deleted=0',
      [pid, sid],
    );
    let ownShopNo = '';
    try { ownShopNo = String(JSON.parse(ps?.config_json || '{}')?.shop_no || '').trim(); } catch { ownShopNo = ''; }
    return ownShopNo ? sid : 0;
  }

  private async saveSession(patch: Record<string, any>, storeId = currentStoreId(), code = 'TAIMI') {
    const pid = await this.paymentId(code);
    const chName = channelByCode(code)?.name || '太米积分';
    if (!pid) throw new BizException(Code.PARAM_ERROR, `付款方式里没有${chName}，请先在付款方式里启用`);
    // 写会话也按同一口径落库，避免「门店现场登录」和「后台登录」各存一条、状态互相看不见
    const scope = await this.sessionScope(storeId, code);
    const old = await this.db.one<any>('SELECT id FROM taimi_session WHERE payment_id=? AND store_id=?', [pid, scope]);
    const data = { ...patch, payment_id: pid, store_id: scope, last_active: Math.floor(Date.now() / 1000) };
    if (old) await this.db.update('taimi_session', old.id, data);
    else await this.db.insert('taimi_session', data);
    return pid;
  }

  /** 通道状态：给后台配置弹窗显示 */
  async status(storeId = currentStoreId(), code = 'TAIMI') {
    const cfg = await this.config(storeId, code);
    let ses = await this.sessionRow(storeId, code);
    // 2026-12-24：历史会话的 shop_name 是空串（登录返回里本来就没店名），
    // 后台一直用「太米门店」兜底，看着像登录成功。这里用现有 cookie 去首页把店名补回来，不用重新登。
    if (ses?.cookies && ses.login_at && !ses.shop_name) {
      const filled = await this.refreshShopName(storeId, false, code).catch(() => '');
      if (filled) ses = { ...ses, shop_name: filled };
    }
    return {
      code: cfg.code, key: cfg.key, channelName: cfg.channelName, logo: cfg.logo,
      enabled: cfg.enabled, mode: cfg.mode, ratio: cfg.ratio,
      baseUrl: cfg.baseUrl, shopNo: cfg.shopNo, username: cfg.username,
      hasPassword: !!cfg.password, configured: cfg.configured, storeId,
      loggedIn: !!(ses && ses.cookies && ses.login_at), shopName: ses?.shop_name || '',
      loginAt: ses?.login_at || null,
      // 加固状态：密钥是否独立配置、是否关掉了证书校验 —— 后台要能看见风险
      secretKeyConfigured: secretKeyConfigured(),
      tlsVerify: !cfg.insecureTls,
    };
  }

  /**
   * 用已保存的 cookie 去太米门店后台首页读店铺名（右上角「门店名-角色」）。
   * 不重新登录、不需要验证码；10 分钟内只试一次，避免收银台轮询把太米打爆。
   */
  private shopNameTryAt = new Map<string, number>();

  async refreshShopName(storeId = currentStoreId(), force = false, code = 'TAIMI'): Promise<string> {
    const ses = await this.sessionRow(storeId, code);
    if (!ses?.cookies || !ses.login_at) return '';
    const scope = Number(ses.store_id) || 0;
    const now = Date.now();
    const cacheKey = `${channelByCode(code)?.code || 'TAIMI'}:${scope}`;
    const last = this.shopNameTryAt.get(cacheKey) || 0;
    if (!force && now - last < 10 * 60 * 1000) return ses.shop_name || '';
    this.shopNameTryAt.set(cacheKey, now);

    const cfg = await this.config(storeId, code);
    const jar = JSON.parse(ses.cookies || '{}');
    const gw = this.gateway(cfg, 8000);
    const name = await gw.resolveShopName(jar).catch(() => '');
    if (!name) return ses.shop_name || '';
    await this.saveSession({ cookies: JSON.stringify(jar), shop_name: name }, scope, code);
    return name;
  }

  /** 收银台用的登录状态（不含密码） */
  async posStatus(storeId = currentStoreId(), code = 'TAIMI') {
    const st = await this.status(storeId, code);
    return {
      code: st.code, name: st.channelName, logo: st.logo,
      enabled: st.enabled, mode: st.mode, ratio: st.ratio,
      shopNo: st.shopNo, username: st.username, hasPassword: st.hasPassword, configured: st.configured,
      loggedIn: st.loggedIn, shopName: st.shopName, loginAt: st.loginAt,
    };
  }

  /**
   * 收款前预检：收银员扫完商品才被告知「积分用不了」是最难受的体验，所以结算前先探一次。
   *
   * 三层判断，任一不满足都不能用积分收款：
   *   1) 付款方式里启用了太米积分；
   *   2) 会话还在（登录过、未被踢）；
   *   3) 太米真的连得上（3 秒超时的轻量请求，别把收银台拖住）。
   * 结果按门店缓存 15 秒：一个晚高峰几十单，不能每单都去敲太米。
   */
  private precheckCache = new Map<string, { at: number; data: any }>();

  async precheck(storeId = currentStoreId(), code = 'TAIMI') {
    const now = Date.now();
    const cacheKey = `${channelByCode(code)?.code || 'TAIMI'}:${storeId}`;
    const hit = this.precheckCache.get(cacheKey);
    if (hit && now - hit.at < 15000) return hit.data;

    const st = await this.status(storeId, code);
    const data: any = {
      checkedAt: new Date().toISOString(),
      enabled: st.enabled, mode: st.mode, ratio: st.ratio,
      loggedIn: st.loggedIn, shopName: st.shopName,
      online: null, latencyMs: null, ready: false,
      reason: '', message: '',
    };

    if (!st.enabled) {
      data.reason = 'disabled';
      data.message = `付款方式里没有启用${st.channelName}`;
    } else if (st.mode === 'demo') {
      data.online = true; data.ready = true;
      data.reason = 'demo';
      data.message = '演示模式：不连通道，可直接试流程';
    } else if (!st.loggedIn) {
      data.reason = 'not_login';
      data.message = `${st.channelName}后台未登录，积分付款用不了`;
    } else {
      const ses = await this.sessionRow(storeId, code);
      if (!ses?.cookies) {
        data.reason = 'not_login';
        data.message = `${st.channelName}后台未登录，积分付款用不了`;
      } else {
        const cfg = await this.config(storeId, code);
        try {
          const jar = JSON.parse(ses.cookies || '{}');
          const t0 = Date.now();
          const r = await this.gateway(cfg, 3000).ping(jar);
          data.latencyMs = Date.now() - t0;
          data.online = true;
          if (r.ok) {
            data.ready = true;
            data.reason = 'ok';
            data.message = `${st.channelName}在线（${data.latencyMs}ms）`;
          } else {
            data.reason = 'expired';
            data.message = `${st.channelName}登录已失效，请重新登录后再用积分`;
          }
        } catch (e: any) {
          data.online = false;
          data.reason = 'offline';
          data.message = `${st.channelName}网络不可达：` + (e?.message || e);
        }
      }
    }

    this.precheckCache.set(cacheKey, { at: now, data });
    return data;
  }

  /** 收银台现场填的门店号/账号/密码：勾了保存才落库（密码加密），否则只在本次请求里用
   *  门店（storeId>0）保存到该门店专属参数，总部（0）保存到付款方式全局参数
   *
   *  权限边界（2026-12-24 修）：只有持 system:payment 的管理员才能改写太米账号密码。
   *  收银员（pos:sell）可以在自己的终端临时登录，但绝不能把整店的太米积分账户改成他的号。 */
  private async saveCreds(dto: { shopNo?: string; username?: string; password?: string; save?: boolean }, storeId = currentStoreId(), code = 'TAIMI') {
    if (!dto?.save) return false;
    if (!hasPerm('system:payment')) return false;
    const shopNo = String(dto.shopNo || '').trim();
    const username = String(dto.username || '').trim();
    if (!shopNo || !username) throw new BizException(Code.PARAM_ERROR, '保存账号密码需要先填门店编号和操作员账号');
    const pid = await this.paymentId(code);
    const chName = channelByCode(code)?.name || '太米积分';
    if (!pid) throw new BizException(Code.PARAM_ERROR, `付款方式里没有${chName}，请先在付款方式里启用`);
    const pwd = String(dto.password || '');
    const patch: any = { shop_no: shopNo, username };
    if (pwd) patch.password = encryptSecret(pwd);
    if (storeId > 0) {
      const ps = await this.db.one<any>(
        'SELECT id, config_json FROM payment_method_store WHERE payment_method_id=? AND store_id=?',
        [pid, storeId],
      );
      let cfg: any = {};
      try { cfg = ps?.config_json ? JSON.parse(ps.config_json) : {}; } catch { cfg = {}; }
      Object.assign(cfg, patch);
      delete cfg.session;
      const json = JSON.stringify(cfg);
      if (ps) await this.db.execute('UPDATE payment_method_store SET config_json=?, is_deleted=0 WHERE id=?', [json, ps.id]);
      else await this.db.insert('payment_method_store', { payment_method_id: pid, store_id: storeId, status: 1, config_json: json });
      return;
    }
    const row = await this.db.one<any>('SELECT config_json FROM payment_method WHERE id=?', [pid]);
    let cfg: any = {};
    try { cfg = row?.config_json ? JSON.parse(row.config_json) : {}; } catch { cfg = {}; }
    Object.assign(cfg, patch);
    delete cfg.session;
    await this.db.execute('UPDATE payment_method SET config_json=? WHERE id=?', [JSON.stringify(cfg), pid]);
  }

  /** 收银台取验证码：账号密码可在收银台现场填，勾了保存就记住（仅管理员可保存） */
  async posCaptcha(dto: { shopNo?: string; username?: string; password?: string; save?: boolean }, storeId = currentStoreId(), code = 'TAIMI') {
    const saved = await this.saveCreds(dto || {}, storeId, code);
    const r = await this.captcha({ shopNo: dto?.shopNo, username: dto?.username, password: dto?.password }, storeId, code);
    return {
      ...r, saved, status: await this.posStatus(storeId, code),
      saveTip: dto?.save && !saved ? '当前账号无「付款方式」管理权限，只在本次登录临时使用，未保存账号' : '',
    };
  }

  /** 收银台登录太米后台（人工填图形验证码） */
  async posLogin(dto: { verifyCode: string; shopNo?: string; username?: string; password?: string; save?: boolean }, storeId = currentStoreId(), code = 'TAIMI') {
    const saved = await this.saveCreds(dto || ({} as any), storeId, code);
    const r = await this.login(dto?.verifyCode, { shopNo: dto?.shopNo, username: dto?.username, password: dto?.password }, storeId, code);
    return {
      ...r, saved, status: await this.posStatus(storeId, code),
      saveTip: dto?.save && !saved ? '已登录，但无「付款方式」管理权限，账号未保存' : '',
    };
  }

  /**
   * 保活：收银台每隔几分钟调一次，访问太米需要登录的页面，让会话不因闲置过期。
   * 真掉线才把登录态清掉；网络抖动不改状态，避免误报「未登录」。
   */
  async posKeepalive(storeId = currentStoreId(), code = 'TAIMI') {
    const st = await this.posStatus(storeId, code);
    if (!st.loggedIn || st.mode === 'demo') return st;
    const cfg = await this.config(storeId, code);
    const ses = await this.sessionRow(storeId, code);
    if (!ses?.cookies) return this.posStatus(storeId, code);
    const jar = JSON.parse(ses.cookies || '{}');
    try {
      const r = await this.gateway(cfg).ping(jar);
      if (r.ok) {
        await this.saveSession({ cookies: JSON.stringify(jar) }, storeId, code);
      } else {
        await this.saveSession({ cookies: JSON.stringify(jar), login_at: null, shop_name: '' }, storeId, code);
      }
    } catch (e: any) {
      // 太米接口暂时不可达时保持原登录态，等下一轮
      // eslint-disable-next-line no-console
      console.warn('[taimi keepalive] 探测失败，保持原状态：', e?.message || e);
    }
    return this.posStatus(storeId, code);
  }

  /** 取图形验证码：先开登录页拿 token/公钥与 cookie，再取验证码图片 */
  async captcha(over?: { shopNo?: string; username?: string; password?: string }, storeId = currentStoreId(), code = 'TAIMI') {
    const cfg = await this.config(storeId, code);
    const cn = cfg.channelName || '太米积分';
    if (over) {
      // 收银台现场填的账号优先，密码留空则用已保存的
      cfg.shopNo = String(over.shopNo || '').trim() || cfg.shopNo;
      cfg.username = String(over.username || '').trim() || cfg.username;
      if (String(over.password || '')) cfg.password = String(over.password);
    }
    if (!cfg.shopNo || !cfg.username || !cfg.password) {
      throw new BizException(Code.PARAM_ERROR, `请先填写${cn}门店编号、操作员账号和密码并保存，再获取验证码`);
    }
    const gw = this.gateway(cfg);
    const jar: Record<string, string> = {};
    const page = await gw.openLoginPage(jar);
    if (!page.publicKey || !page.token) throw new BizException(Code.PARAM_ERROR, `${cn}登录页结构变化，取不到公钥/令牌`);
    const img = await gw.captcha(jar);
    await this.saveSession({
      cookies: JSON.stringify(jar), token: page.token, public_key: page.publicKey,
      login_at: null, shop_name: '',
    }, storeId, code);
    return { image: img.image, mime: img.mime, mode: 'base64' };
  }

  /** 登录太米后台（人工输图形验证码），成功后保存会话 */
  async login(verifyCode: string, over?: { shopNo?: string; username?: string; password?: string }, storeId = currentStoreId(), channel = 'TAIMI') {
    const vcode = String(verifyCode || '').trim();
    if (!vcode) throw new BizException(Code.PARAM_ERROR, '请输入图形验证码');
    const cfg = await this.config(storeId, channel);
    const cn = cfg.channelName || '太米积分';
    if (over) {
      cfg.shopNo = String(over.shopNo || '').trim() || cfg.shopNo;
      cfg.username = String(over.username || '').trim() || cfg.username;
      if (String(over.password || '')) cfg.password = String(over.password);
    }
    const ses = await this.sessionRow(storeId, channel);
    if (!ses || !ses.cookies) throw new BizException(Code.PARAM_ERROR, '请先获取验证码');
    const jar = JSON.parse(ses.cookies || '{}');
    const gw = this.gateway(cfg);
    let r: { shopName: string };
    try {
      r = await gw.login(jar, ses.token, ses.public_key, vcode);
    } catch (e: any) {
      throw new BizException(Code.PARAM_ERROR, e?.message || `${cn}登录失败`);
    }
    await this.saveSession({
      cookies: JSON.stringify(jar), shop_name: r.shopName || '',
      login_at: new Date(), last_active: Math.floor(Date.now() / 1000),
    }, storeId, channel);
    // 登录成功后自动把付款方式启用（和对接文档一致）
    const pid = await this.paymentId(channel);
    if (pid) await this.db.execute('UPDATE payment_method SET status=1 WHERE id=?', [pid]);
    return {
      shopName: r.shopName || '',
      channelName: cn, code: cfg.code,
      message: r.shopName ? '登录成功' : `登录成功，但没取到店铺名（建议重新登录一次或到${cn}后台核对）`,
    };
  }

  /** 实时查太米会员 + 按比例算可抵金额（演示模式不给外部请求） */
  async queryMember(phoneRaw: string, storeId = currentStoreId(), code = 'TAIMI') {
    const phone = String(phoneRaw || '').trim();
    if (!/^1[3-9]\d{9}$/.test(phone)) throw new BizException(Code.PARAM_ERROR, '请输入正确的手机号');
    const cfg = await this.config(storeId, code);
    const cn = cfg.channelName || '太米积分';
    if (!cfg.enabled) throw new BizException(Code.PARAM_ERROR, `${cn}通道未启用，请到付款方式里启用`);
    let member: any;
    if (cfg.mode === 'demo') {
      member = { memberId: 'DEMO' + phone.slice(-6), name: `${cn}演示会员`, phone, points: 99999, balance: 0 };
    } else {
      const ses = await this.sessionRow(storeId, code);
      if (!ses || !ses.cookies) throw new BizException(Code.PARAM_ERROR, `${cn}登录已失效，请到后台重新登录`);
      try {
        member = await this.gateway(cfg).findMember({
          cookies: ses.cookies, token: ses.token, publicKey: ses.public_key,
        } as TaimiSession, phone);
      } catch (e: any) {
        throw new BizException(Code.PARAM_ERROR, e?.message || `${cn}会员查询失败`);
      }
    }
    const ratio = cfg.ratio;
    const yuan = Math.floor((Number(member.points) / ratio) * 100) / 100;
    return {
      memberId: member.memberId, name: member.name, phone,
      points: Number(member.points), balance: Number(member.balance || 0),
      usedPoints: Number(member.usedPoints) || 0,
      ratio, yuanAvailable: yuan, mode: cfg.mode,
      channel: cfg.key, channelName: cfg.channelName,
    };
  }

  /**
   * 结算扣减：写台账 → 调太米扣积分 → 回写台账；返回台账业务号（写进支付流水的 channel_trade_no）
   *
   * ★ 2026-12-24 加固（两条铁律）
   * 1) **台账独立提交**：以前台账写在结算事务里，接口一失败就抛错 → 整个事务回滚 → 台账那一行
   *    也跟着没了，等于「先写台账再调接口」根本没有留痕作用。现在台账用独立连接写，事务回滚不影响它。
   * 2) **超时 ≠ 失败**：12 秒超时时请求可能已经到达太米、积分已经扣了。这种情况下不能按失败回滚，
   *    否则顾客被扣了积分又付了全款，本地还查无此事。凡是「可能已到达」的错误（超时/网络/5xx/解析失败）
   *    一律落 status='unknown'，记下扣减前的「已使用积分」作为核对锚点，1 分钟后自动重查增量，
   *    未结清前这单不算付清。
   */
  async deduct(tx: DbLike, order: any, phoneRaw: string, amount: Decimal, channel = 'taimi') {
    const phone = String(phoneRaw || '').trim();
    if (!/^1[3-9]\d{9}$/.test(phone)) throw new BizException(Code.PARAM_ERROR, '积分支付需要顾客手机号');
    // 按订单所属门店取该店的门店编号/账号/会话（1 店一套、2 店一套）
    const storeId = Number(order?.store_id) || 0;
    const code = channelByKeyLocal(channel);
    const cfg = await this.config(storeId, code);
    const cn = cfg.channelName || '太米积分';
    if (!cfg.enabled) throw new BizException(Code.PARAM_ERROR, `${cn}通道未启用`);
    if (cfg.mode !== 'demo') {
      const ses = await this.sessionRow(storeId, code);
      if (!ses || !ses.cookies) throw new BizException(Code.PARAM_ERROR, `${cn}登录已失效，请到后台重新登录`);
    }
    let member: any;
    if (cfg.mode === 'demo') {
      member = { memberId: 'DEMO' + phone.slice(-6), name: `${cn}演示会员`, phone, points: 99999, usedPoints: 0 };
    } else {
      const ses = await this.sessionRow(storeId, code);
      try {
        member = await this.gateway(cfg).findMember({
          cookies: ses.cookies, token: ses.token, publicKey: ses.public_key,
        } as TaimiSession, phone);
      } catch (e: any) {
        throw new BizException(Code.PAY_AMOUNT_ERROR, `${cn}会员查询失败：` + (e?.message || '未知错误'));
      }
    }
    const ratio = cfg.ratio;
    const points = Math.floor(Number(amount) * ratio + 1e-9);
    if (points <= 0) throw new BizException(Code.PARAM_ERROR, `抵扣金额折算后不足 1 积分，不能使用${cn}`);
    if (Number(member.points) < points) {
      throw new BizException(Code.PAY_AMOUNT_ERROR,
        `${cn}不足：该会员可用 ${member.points} 分，本单需 ${points} 分（1 元 = ${ratio} 分）`);
    }
    // 1 元 = N 分是整数比，8.01 元只能抵 8 分（=8.00 元）：能抵多少算多少，
    // 剩下的分位差额必须由现金/微信/支付宝补收，不能按整单记「已付清」。
    const covered = new Decimal(points).div(ratio).toDecimalPlaces(2, Decimal.ROUND_DOWN);
    const user = currentUser();
    // 两家通道各自一个业务号前缀：同一单先扣太米再扣鲸有米也不会撞 uk_biz_dir
    const bizNo = (cfg.bizPrefix || 'TM') + String(order.order_no || '');
    const usedBefore = Number(member.usedPoints) || 0;

    // ① 本地会员卡归属：台账必须能指到人，退款/客诉/回冲才查得到（P0）
    const card = await this.ensureLocalMember(phone, member.name || '', cfg.channelName || '太米积分').catch(() => null);

    // ② 台账独立提交（不放进结算事务）：进程崩了、事务回滚了，这一行都在
    let ledgerId = 0;
    try {
      ledgerId = await this.db.insert('taimi_point_log', {
        store_id: order.store_id, order_no: order.order_no, phone,
        member_id: String(member.memberId), member_name: member.name || '',
        member_card_id: card?.id || 0,
        payment_id: cfg.pid, direction: 'reduce', points, amount: covered.toNumber(),
        ratio, used_before: usedBefore, biz_no: bizNo, remark: `收款抵扣 订单${order.order_no}`,
        status: 'pending', operator_id: user.userId, operator_name: user.realName || user.username,
      });
    } catch (e: any) {
      // 唯一键 uk_biz_dir 撞了 = 本单已经扣过一次（连点/重复提交），必须拦住
      if (/ER_DUP_ENTRY|Duplicate entry/i.test(String(e?.message || e))) {
        throw new BizException(Code.PARAM_ERROR, `本单已有一笔${cn}积分扣减记录，请勿重复收款`);
      }
      throw e;
    }

    try {
      let msg = '演示模式：模拟扣减成功';
      if (cfg.mode !== 'demo') {
        const ses = await this.sessionRow(storeId, code);
        const r = await this.gateway(cfg).changePoints(
          { cookies: ses.cookies, token: ses.token, publicKey: ses.public_key } as TaimiSession,
          String(member.memberId), points, 'reduce', `收银抵扣 单号${order.order_no} 金额${covered.toFixed(2)}`,
        );
        msg = r.message;
      }
      await this.db.update('taimi_point_log', ledgerId, { status: 'success', resp_msg: String(msg).slice(0, 255) });
      return {
        bizNo, points, covered: covered.toNumber(),
        memberId: String(member.memberId), memberName: member.name || '', phone,
        memberCardId: card?.id || 0, memberCardNo: card?.memberNo || '',
        channel: cfg.key, channelName: cn,
      };
    } catch (e: any) {
      const uncertain = e?.uncertain === true;
      await this.db.update('taimi_point_log', ledgerId, {
        status: uncertain ? 'unknown' : 'failed',
        resp_msg: String(e?.message || e).slice(0, 255),
      });
      if (uncertain) {
        // 结果未知：不能当失败让收银员重刷，也不能当成功放行 —— 先冻结，1 分钟后自动核对
        this.scheduleVerify(ledgerId);
        throw new BizException(Code.PAY_AMOUNT_ERROR,
          `${cn}扣减结果未知（${e?.message || '请求超时'}）：积分可能已经扣了，请勿重复收款。`
          + '到「积分台账」点「核对」，或等 1 分钟后系统自动核对完成再决定。');
      }
      throw new BizException(Code.PAY_AMOUNT_ERROR, `${cn}积分扣减失败：` + (e?.message || '未知错误'));
    }
  }

  /** 未知态自动核对：60 秒后重查该会员「已使用积分」，用增量断定到底扣没扣 */
  private scheduleVerify(ledgerId: number) {
    if (!ledgerId) return;
    const t = setTimeout(() => {
      this.verifyUnknown(ledgerId).catch((e: any) => {
        // eslint-disable-next-line no-console
        console.warn('[taimi verify] 自动核对失败：', e?.message || e);
      });
    }, 60 * 1000);
    if (typeof (t as any).unref === 'function') (t as any).unref();
  }

  /**
   * 核对一条未知态台账
   *  - 扣减（reduce）：已使用积分增量 ≥ 本次积分 → 判定已扣；增量 ≤ 0 → 判定未扣
   *  - 退回（add）  ：已使用积分减少量 ≥ 本次积分 → 判定已退；没有减少 → 判定未退
   * 结论写回 status（success / not_charged）与 checked_at，resp_msg 追加核对结论。
   */
  async verifyUnknown(id: number) {
    const row = await this.db.one<any>('SELECT * FROM taimi_point_log WHERE id=?', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '台账记录不存在');
    if (row.status !== 'unknown') {
      return { id, status: row.status, message: '该记录不是待核对状态' };
    }
    const who = this.actor();
    // 加固前写的历史记录没有「扣前已使用积分」锚点：以前按 0 兜底算增量，
    // 会把「会员本来就用过 500 分」误判成这次扣了 500 分（或把已扣判成未扣 → 让收银员重复收款）。
    // 没有锚点就不许自动下结论，只能人工处置（核对人强制留痕）。
    if (row.used_before == null || row.used_before === '') {
      return {
        id, status: 'unknown', needManual: true,
        message: '这条记录建于加固前，没有「扣前已使用积分」锚点，系统无法自动判断扣没扣：'
          + '请到通道后台按会员核对该笔，再点「人工处置」确认结论（会记录处置人）',
      };
    }
    const rowCode = await this.codeOfPaymentId(Number(row.payment_id) || 0);
    const cfg = await this.config(Number(row.store_id) || 0, rowCode);
    const cn = cfg.channelName || '太米积分';
    if (cfg.mode === 'demo') {
      await this.db.execute(
        "UPDATE taimi_point_log SET status='success', checked_at=NOW(), checked_by=?, checked_by_name=?, resp_msg=CONCAT(LEFT(resp_msg,150),' | 演示模式直接判定成功') WHERE id=?",
        [who.id, who.name, id],
      );
      return { id, status: 'success', message: '演示模式：判定为已扣' };
    }
    const ses = await this.sessionRow(Number(row.store_id) || 0, rowCode);
    if (!ses?.cookies) return { id, status: 'unknown', message: `${cn}未登录，无法核对，请先重新登录` };
    let member: any;
    try {
      member = await this.gateway(cfg).findMember({
        cookies: ses.cookies, token: ses.token, publicKey: ses.public_key,
      } as TaimiSession, String(row.phone || ''));
    } catch (e: any) {
      return { id, status: 'unknown', message: `${cn}查询失败，暂无法核对：` + (e?.message || e) };
    }
    const usedNow = Number(member.usedPoints) || 0;
    const before = Number(row.used_before) || 0;
    const points = Number(row.points) || 0;
    const delta = usedNow - before;
    let status = 'unknown';
    let note = '';
    if (row.direction === 'reduce') {
      if (delta >= points - 1e-9) { status = 'success'; note = `已扣（已使用积分 ${before}→${usedNow}）`; }
      else if (delta <= 0) { status = 'not_charged'; note = `未扣（已使用积分仍为 ${usedNow}）`; }
      else { note = `增量 ${delta} 分，小于应扣 ${points} 分，需人工判断`; }
    } else {
      if (delta <= -points + 1e-9) { status = 'success'; note = `已退回（已使用积分 ${before}→${usedNow}）`; }
      else if (delta >= 0) { status = 'not_charged'; note = `未退回（已使用积分仍为 ${usedNow}）`; }
      else { note = `减少 ${-delta} 分，小于应退 ${points} 分，需人工判断`; }
    }
    await this.db.execute(
      "UPDATE taimi_point_log SET status=?, checked_at=NOW(), checked_by=?, checked_by_name=?, resp_msg=CONCAT(LEFT(COALESCE(resp_msg,''),150),' | 核对：',?) WHERE id=?",
      [status, who.id, who.name, note, id],
    );
    return { id, status, delta, usedBefore: before, usedNow, points, message: note };
  }

  /**
   * 人工处置（P1）：系统判断不了的单子必须有人能收口，否则永远挂在台账上没人管。
   *
   * action：
   *  - confirm_charged    ：确认这次扣/退在太米侧已经生效（历史无锚点、增量不完整的单据）
   *  - confirm_not_charged：确认太米侧没生效 —— 这是唯一允许「重新收款」的口子，必须填原因
   *  - retire             ：作废这条台账（重复录入/测试单），不动额度
   * 处置人、时间、原因一律落库，并写操作日志，事后能查是谁放开的。
   */
  async dispose(id: number, body: any) {
    const who = this.actor();
    if (!who.id) throw new BizException(Code.UNAUTHORIZED, '未登录或令牌已过期');
    const action = String(body?.action || '').trim();
    const note = String(body?.note || '').trim();
    const allow = ['confirm_charged', 'confirm_not_charged', 'retire'];
    if (!allow.includes(action)) throw new BizException(Code.PARAM_ERROR, '处置动作不合法');
    if (note.length < 4) throw new BizException(Code.PARAM_ERROR, '请填写处置原因（至少 4 个字），事后要能查是谁放开的');
    const row = await this.db.one<any>('SELECT * FROM taimi_point_log WHERE id=?', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '台账记录不存在');
    if (!['unknown', 'failed', 'pending', 'not_charged'].includes(String(row.status))) {
      throw new BizException(Code.PARAM_ERROR, `当前状态「${row.status}」不需要人工处置`);
    }
    if (action === 'retire' && String(row.status) === 'success') {
      throw new BizException(Code.PARAM_ERROR, '已成功的扣减不能作废，请走退款流程');
    }
    const next = action === 'confirm_charged' ? 'success'
      : (action === 'confirm_not_charged' ? 'not_charged' : 'skipped');
    const label = action === 'confirm_charged' ? '人工确认已生效'
      : (action === 'confirm_not_charged' ? '人工确认未生效' : '人工作废');
    await this.db.execute(
      `UPDATE taimi_point_log SET status=?, checked_at=NOW(), checked_by=?, checked_by_name=?,
        resp_msg=CONCAT(LEFT(COALESCE(resp_msg,''),120),' | ',?,'：',?)
       WHERE id=?`,
      [next, who.id, who.name, label, note.slice(0, 80), id],
    );
    // 留痕到操作日志（后台「操作日志」里能按操作人查到）
    try {
      await this.db.insert('sys_operation_log', {
        store_id: Number(row.store_id) || 0, user_id: who.id,
        module: '太米积分', operation: `台账${label}`.slice(0, 190),
        params: JSON.stringify({
          ledgerId: id, orderNo: row.order_no, phone: row.phone, direction: row.direction,
          points: Number(row.points), before: row.status, after: next, note,
        }),
        result: `${label}：${note}`.slice(0, 2000), success: 1, cost_ms: 0, created_at: new Date(),
      });
    } catch (e: any) {
      // 日志写失败不能把处置结果回滚（处置已经落库），只提示
      // eslint-disable-next-line no-console
      console.warn('[taimi dispose] 操作日志写入失败：', e?.message || e);
    }
    return { id, status: next, message: `${label}，已记录处置人 ${who.name}` };
  }

  /**
   * 补建会员归属（P0）：历史台账里「有扣分、本地没卡」的孤儿记录，
   * 按手机号补一张会员卡并回填同手机号的全部台账行。
   */
  async linkMember(id: number) {
    const row = await this.db.one<any>('SELECT * FROM taimi_point_log WHERE id=?', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '台账记录不存在');
    const phone = String(row.phone || '').trim();
    if (!/^1[3-9]\d{9}$/.test(phone)) throw new BizException(Code.PARAM_ERROR, '这条记录没有可用手机号，无法建档');
    const rowChName = channelByCode(await this.codeOfPaymentId(Number(row.payment_id) || 0))?.name || '太米积分';
    const card = await this.ensureLocalMember(phone, row.member_name || '', rowChName);
    if (!card) throw new BizException(Code.PARAM_ERROR, '建档失败，请稍后重试');
    const r = await this.db.execute(
      'UPDATE taimi_point_log SET member_card_id=? WHERE phone=? AND member_card_id=0',
      [card.id, phone],
    );
    // 订单上没挂会员的，顺手把会员挂上（会员消费统计/客诉回溯都能对上人）
    await this.db.execute(
      'UPDATE sales_order SET member_id=? WHERE order_no=? AND (member_id IS NULL OR member_id=0)',
      [card.id, row.order_no],
    ).catch(() => null);
    return {
      id, memberCardId: card.id, memberNo: card.memberNo,
      linked: Number((r as any)?.affectedRows || 0),
      message: `已建/关联会员卡 ${card.memberNo}，回填 ${Number((r as any)?.affectedRows || 0)} 条台账`,
    };
  }

  /** 定时兜底：每分钟扫一次「超过 1 分钟还没核对」的未知态，最多 20 条 */
  private verifyTimer: any = null;
  private verifyRunning = false;
  private startVerifyLoop() {
    if (this.verifyTimer) return;
    this.verifyTimer = setInterval(async () => {
      if (this.verifyRunning) return;
      this.verifyRunning = true;
      try {
        const rows = await this.db.query<any[]>(
          // 没有 used_before 锚点的历史单自动核对必然误判，直接排除，交给人工处置
          "SELECT id FROM taimi_point_log WHERE status='unknown' AND used_before IS NOT NULL"
          + ' AND created_at <= DATE_SUB(NOW(), INTERVAL 60 SECOND) ORDER BY id LIMIT 20',
        );
        for (const r of rows) {
          await this.verifyUnknown(Number(r.id)).catch(() => null);
        }
      } catch (e: any) {
        // eslint-disable-next-line no-console
        console.warn('[taimi verify loop] ', e?.message || e);
      } finally {
        this.verifyRunning = false;
      }
    }, 60 * 1000);
    if (typeof this.verifyTimer.unref === 'function') this.verifyTimer.unref();
  }

  /** 退款：按退款金额折算积分退回太米账户（不足 1 分写 skipped 不调接口，
   *  累计退回不超过原扣减 —— 2026-12-24 加，防止重复退款把积分刷出来） */
  async refundPoints(bizNo: string, refundNo: string, amount: string, channel?: string) {
    const reduce = await this.db.one<any>(
      "SELECT * FROM taimi_point_log WHERE biz_no=? AND direction='reduce' AND status='success' ORDER BY id DESC LIMIT 1",
      [bizNo],
    );
    if (!reduce) return { status: 'SUCCESS', message: '没有积分扣减记录，跳过积分退回' } as any;
    // 同一退款单号已经写过台账：幂等返回，绝不重复调太米
    const dup = await this.db.one<any>(
      "SELECT id,status,points FROM taimi_point_log WHERE biz_no=? AND direction='add' LIMIT 1",
      [refundNo],
    );
    if (dup) {
      return {
        status: dup.status === 'success' ? 'SUCCESS' : (dup.status === 'skipped' ? 'SUCCESS' : 'FAILED'),
        message: dup.status === 'success'
          ? `该退款单已退过 ${Number(dup.points)} 分，未重复调用`
          : (dup.status === 'skipped' ? '该退款单折算不足 1 分，无需退积分' : '该退款单上次退回失败，请到台账点「核对」后再决定'),
      } as any;
    }
    const already = await this.db.one<any>(
      "SELECT COALESCE(SUM(points),0) p FROM taimi_point_log WHERE order_no=? AND direction='add' AND status IN ('success','unknown','pending')",
      [reduce.order_no],
    );
    const ratio = Number(reduce.ratio) || 1;
    const originalPoints = Number(reduce.points) || 0;
    const refundedPoints = Number(already?.p || 0);
    const leftPoints = Math.max(0, originalPoints - refundedPoints);
    let wantPoints = Math.floor(Number(amount) * ratio + 1e-9);
    let capNote = '';
    if (wantPoints > leftPoints) {
      capNote = `（本单原扣 ${originalPoints} 分，已退/在途 ${refundedPoints} 分，本次最多退 ${leftPoints} 分）`;
      wantPoints = Math.floor(leftPoints);
    }
    if (wantPoints <= 0) {
      await this.db.insert('taimi_point_log', {
        store_id: reduce.store_id, order_no: reduce.order_no, phone: reduce.phone,
        member_id: reduce.member_id, member_name: reduce.member_name, payment_id: reduce.payment_id,
        // 退回行必须跟扣减行挂同一张本地会员卡：否则「今日核对」会把这条退回判成「无会员归属」，
        // 台账里也查不到这 9 分退回是谁的（2026-12-24 真单实测发现）
        member_card_id: reduce.member_card_id || 0,
        direction: 'add', points: 0, amount: Number(amount), ratio, biz_no: refundNo,
        remark: `退款${refundNo} 无可退积分`, status: 'skipped',
        resp_msg: `原扣 ${originalPoints} 分，已退 ${refundedPoints} 分，剩余可退 0${capNote}`,
      });
      return { status: 'SUCCESS', message: `本单积分已退完（原扣 ${originalPoints} 分），本次未再退回${capNote}` } as any;
    }
    const reduceCode = await this.codeOfPaymentId(Number(reduce.payment_id) || 0);
    const cfg = await this.config(Number(reduce.store_id) || 0, reduceCode);
    const cn = cfg.channelName || '太米积分';
    const ru = currentUser();
    const ledgerId = await this.db.insert('taimi_point_log', {
      store_id: reduce.store_id, order_no: reduce.order_no, phone: reduce.phone,
      member_id: reduce.member_id, member_name: reduce.member_name, payment_id: reduce.payment_id,
      member_card_id: reduce.member_card_id || 0,
      direction: 'add', points: wantPoints, amount: Number(amount), ratio, biz_no: refundNo,
      remark: `退款退回积分 ${refundNo}`, status: 'pending', resp_msg: capNote ? capNote.slice(0, 200) : '',
      operator_id: ru.userId, operator_name: ru.realName || ru.username,
    });
    try {
      let msg = '演示模式：模拟退回成功';
      if (cfg.mode !== 'demo') {
        const ses = await this.sessionRow(Number(reduce.store_id) || 0, reduceCode);
        if (!ses || !ses.cookies) throw new Error(`${cn}登录已失效，请到后台重新登录后再退款`);
        const r = await this.gateway(cfg).changePoints(
          { cookies: ses.cookies, token: ses.token, publicKey: ses.public_key } as TaimiSession,
          String(reduce.member_id), wantPoints, 'add', `退款退积分 单号${reduce.order_no} 退${refundNo}`,
        );
        msg = r.message;
      }
      await this.db.update('taimi_point_log', ledgerId, { status: 'success', resp_msg: String(msg).slice(0, 255) });
      return { status: 'SUCCESS', message: `${cn}积分已退回 ${wantPoints} 分` } as any;
    } catch (e: any) {
      const uncertain = e?.uncertain === true;
      await this.db.update('taimi_point_log', ledgerId, {
        status: uncertain ? 'unknown' : 'failed',
        resp_msg: String(e?.message || e).slice(0, 255),
      });
      if (uncertain) {
        this.scheduleVerify(ledgerId);
        return {
          status: 'FAILED',
          message: `${cn}积分退回结果未知（${e?.message || '超时'}）：可能已退回，请到「积分台账」点「核对」确认后再处理`,
        } as any;
      }
      return { status: 'FAILED', message: `${cn}积分退回失败：` + (e?.message || '未知错误') } as any;
    }
  }

  /** 台账查询（按通道 / 订单号 / 手机号 / 状态 / 日期） */
  async logs(q: any) {
    const page = Math.max(1, Number(q?.page || 1));
    // 导出要一次拉全量：单页上限放到 1000（以前夹在 200，前端又只导当前 20 条，等于白导）
    const size = Math.min(1000, Math.max(1, Number(q?.size || 20)));
    const where: string[] = ['1=1'];
    const params: any[] = [];
    if (q?.orderNo) { where.push('l.order_no LIKE ?'); params.push(`%${String(q.orderNo).trim()}%`); }
    if (q?.phone) { where.push('l.phone LIKE ?'); params.push(`%${String(q.phone).trim()}%`); }
    if (q?.status) { where.push('l.status=?'); params.push(String(q.status)); }
    if (q?.direction) { where.push('l.direction=?'); params.push(String(q.direction)); }
    if (q?.dateFrom) { where.push('l.created_at >= ?'); params.push(q.dateFrom); }
    if (q?.dateTo) { where.push('l.created_at < DATE_ADD(?, INTERVAL 1 DAY)'); params.push(q.dateTo); }
    // 查询串门店同属客户端输入：门店账号传别家店 id 就能查别家的积分台账，先校验归属
    if (q?.storeId && Number(q.storeId) > 0) { assertStoreAccess(Number(q.storeId)); where.push('l.store_id=?'); params.push(Number(q.storeId)); }
    if (q?.noMember === '1') { where.push('l.member_card_id=0'); }
    // 通道隔离（2026-12-24）：太米 / 鲸有米各看各的台账，老数据 payment_id=0 归太米
    const chCode = channelByCode(q?.ch)?.code || 'TAIMI';
    const chPid = await this.paymentId(chCode);
    if (chCode === 'TAIMI') { where.push('(l.payment_id=? OR l.payment_id=0)'); params.push(chPid); }
    else { where.push('l.payment_id=?'); params.push(chPid); }
    const sql = where.join(' AND ');
    const total = (await this.db.one<any>(`SELECT COUNT(*) c FROM taimi_point_log l WHERE ${sql}`, params))?.c || 0;
    const rows = await this.db.query<any[]>(
      `SELECT l.id,l.store_id,l.order_no,l.phone,l.member_name,l.member_card_id,l.direction,l.points,l.amount,
              l.ratio,l.used_before,l.biz_no,l.status,l.resp_msg,l.checked_at,l.checked_by,l.checked_by_name,
              l.payment_id,l.operator_name,l.created_at, m.member_no
       FROM taimi_point_log l LEFT JOIN member m ON m.id=l.member_card_id AND m.is_deleted=0
       WHERE ${sql} ORDER BY l.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return {
      total: Number(total),
      channel: chCode, channelName: channelByCode(chCode)?.name || '太米积分',
      records: rows.map((r) => ({
        id: r.id, storeId: Number(r.store_id), orderNo: r.order_no, phone: r.phone, memberName: r.member_name,
        memberCardId: Number(r.member_card_id) || 0, memberCardNo: r.member_no || '',
        direction: r.direction, points: Number(r.points), amount: Number(r.amount),
        ratio: Number(r.ratio), usedBefore: r.used_before == null ? null : Number(r.used_before),
        bizNo: r.biz_no, status: r.status, respMsg: r.resp_msg, checkedAt: r.checked_at,
        checkedByName: r.checked_by_name || '',
        operatorName: r.operator_name, createdAt: r.created_at,
        channelCode: chCode,
      })),
    };
  }

  /**
   * 今日核对（后台「太米积分台账 → 今日核对」按钮）
   * 把方案 §14 的几条对账 SQL 固化成一次调用，返回数字 + 需要处理的明细。
   */
  async reconcile(dateStr?: string, code = 'TAIMI') {
    const ch = channelByCode(code) || channelByCode('TAIMI')!;
    const pid = await this.paymentId(ch.code);
    // 不传日期就核对今天（东八区）：以前这里手写 +8 小时再 toISOString，等价但容易看错
    const day = String(dateStr || '').trim() || todayYmd();
    const mine = 'l.payment_id IN (?,0)';
    const one = async (sql: string, p: any[] = []) => (await this.db.one<any>(sql, p)) || {};
    const reduce = await one(
      `SELECT COUNT(*) c, COALESCE(SUM(l.points),0) pts, COALESCE(SUM(l.amount),0) amt
       FROM taimi_point_log l WHERE l.direction='reduce' AND l.status='success' AND l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         AND ${mine}`, [day, day, pid]);
    const add = await one(
      `SELECT COUNT(*) c, COALESCE(SUM(l.points),0) pts FROM taimi_point_log l
       WHERE l.direction='add' AND l.status IN ('success','skipped') AND l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         AND ${mine}`, [day, day, pid]);
    const bad = await one(
      `SELECT
        SUM(l.status='failed') failed,
        SUM(l.status='unknown') unknown,
        SUM(l.status='not_charged') notCharged,
        SUM(l.status='pending') pending
       FROM taimi_point_log l WHERE l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY) AND ${mine}`, [day, day, pid]);
    const stalePending = await one(
      `SELECT COUNT(*) c FROM taimi_point_log l
       WHERE l.status='pending' AND l.created_at < DATE_SUB(NOW(), INTERVAL 10 MINUTE) AND ${mine}`, [pid]);
    // 已扣积分但订单还没收满（差额没补收）
    const unpaid = await this.db.query<any[]>(
      `SELECT l.order_no, l.store_id, l.points, l.amount, o.status order_status,
              o.payable_amount, o.paid_amount
       FROM taimi_point_log l JOIN sales_order o ON o.order_no=l.order_no
       WHERE l.direction='reduce' AND l.status='success' AND o.status IN (1,5) AND ${mine}
       ORDER BY l.id DESC LIMIT 50`, [pid]);
    // 台账与支付流水金额不一致
    const mismatch = await this.db.query<any[]>(
      `SELECT l.order_no, l.amount ledger_amount, p.amount pay_amount
       FROM taimi_point_log l
       JOIN sales_payment p ON p.channel_trade_no=l.biz_no AND p.channel=?
       WHERE l.direction='reduce' AND l.status='success' AND ABS(l.amount-p.amount)>0.004 AND ${mine}
       ORDER BY l.id DESC LIMIT 50`, [ch.key, pid]);
    const unknownRows = await this.db.query<any[]>(
      `SELECT l.id,l.order_no,l.phone,l.points,l.used_before,l.status,l.resp_msg,l.created_at
       FROM taimi_point_log l WHERE l.status IN ('unknown','not_charged','failed') AND ${mine}
       ORDER BY l.id DESC LIMIT 50`, [pid]);
    // 无归属记录（扣了分但本地没有会员卡）：退款、客诉、回冲都找不到人
    const noMember = await one(
      `SELECT COUNT(*) c FROM taimi_point_log l
       WHERE l.member_card_id=0 AND l.status IN ('success','unknown','pending')
         AND l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY) AND ${mine}`, [day, day, pid]);
    const noMemberRows = await this.db.query<any[]>(
      `SELECT l.id,l.order_no,l.phone,l.member_name,l.points,l.status,l.created_at FROM taimi_point_log l
       WHERE l.member_card_id=0 AND l.status IN ('success','unknown','pending') AND ${mine}
       ORDER BY l.id DESC LIMIT 50`, [pid]);
    return {
      channel: ch.name, channelCode: ch.code, key: ch.key,
      date: day,
      stats: {
        reduceCount: Number(reduce.c || 0), reducePoints: Number(reduce.pts || 0), reduceAmount: Number(reduce.amt || 0),
        addCount: Number(add.c || 0), addPoints: Number(add.pts || 0),
        failed: Number(bad.failed || 0), unknown: Number(bad.unknown || 0),
        notCharged: Number(bad.notCharged || 0), pending: Number(bad.pending || 0),
        stalePending: Number(stalePending.c || 0),
        unpaidOrders: unpaid.length, amountMismatch: mismatch.length,
        noMember: Number(noMember.c || 0),
      },
      issues: { unpaid, mismatch, unknownRows, noMemberRows },
      ok: Number(bad.unknown || 0) === 0 && Number(bad.failed || 0) === 0
        && Number(stalePending.c || 0) === 0 && unpaid.length === 0 && mismatch.length === 0
        && Number(noMember.c || 0) === 0,
    };
  }

  /**
   * 告警汇总（P1）：/taimi/alerts 与定时外发共用同一份口径。
   * 以前仪表盘的告警卡只在页面里算，后台没有任何接口，外部也拿不到 —— 出事只能靠人盯着看。
   */
  async alerts(code = 'TAIMI') {
    const ch = channelByCode(code) || channelByCode('TAIMI')!;
    const pid = await this.paymentId(ch.code);
    const mine = 'l.payment_id IN (?,0)';
    const one = async (sql: string, p: any[] = []) => (await this.db.one<any>(sql, p)) || {};
    const unknown = await one(`SELECT COUNT(*) c FROM taimi_point_log l WHERE l.status='unknown' AND ${mine}`, [pid]);
    const unknownStale = await one(
      `SELECT COUNT(*) c FROM taimi_point_log l
       WHERE l.status='unknown' AND l.created_at < DATE_SUB(NOW(), INTERVAL 10 MINUTE) AND ${mine}`, [pid]);
    const failed = await one(
      `SELECT COUNT(*) c FROM taimi_point_log l
       WHERE l.status='failed' AND l.created_at >= CURDATE() AND l.created_at < DATE_ADD(CURDATE(), INTERVAL 1 DAY) AND ${mine}`, [pid]);
    const stalePending = await one(
      `SELECT COUNT(*) c FROM taimi_point_log l
       WHERE l.status='pending' AND l.created_at < DATE_SUB(NOW(), INTERVAL 10 MINUTE) AND ${mine}`, [pid]);
    const unpaid = await one(
      `SELECT COUNT(*) c FROM taimi_point_log l JOIN sales_order o ON o.order_no=l.order_no
       WHERE l.direction='reduce' AND l.status='success' AND o.status IN (1,5) AND ${mine}`, [pid]);
    const mismatch = await one(
      `SELECT COUNT(*) c FROM taimi_point_log l
       JOIN sales_payment p ON p.channel_trade_no=l.biz_no AND p.channel=?
       WHERE l.direction='reduce' AND l.status='success' AND ABS(l.amount-p.amount)>0.004 AND ${mine}`,
      [ch.key, pid]);
    const noMember = await one(
      `SELECT COUNT(*) c FROM taimi_point_log l
       WHERE l.member_card_id=0 AND l.status IN ('success','unknown','pending') AND ${mine}`, [pid]);
    const noAnchor = await one(
      `SELECT COUNT(*) c FROM taimi_point_log l WHERE l.status='unknown' AND l.used_before IS NULL AND ${mine}`, [pid]);
    const critical = Number(unknownStale.c || 0) + Number(failed.c || 0)
      + Number(stalePending.c || 0) + Number(unpaid.c || 0) + Number(mismatch.c || 0);
    const warn = Number(noMember.c || 0) + Number(noAnchor.c || 0);
    const items: any[] = [];
    const push = (level: string, label: string, n: number, hint: string) => {
      if (n > 0) items.push({ level, label, count: n, hint });
    };
    push('critical', '待核对超过 10 分钟', Number(unknownStale.c || 0), `${ch.name}可能已扣分但本地没落成功，点「核对」判定`);
    push('critical', '今日扣减/退回失败', Number(failed.c || 0), '明确失败的记录，确认顾客没被扣后再重新收款');
    push('critical', '卡在处理中超过 10 分钟', Number(stalePending.c || 0), '请求发出后没回来，需人工确认');
    push('critical', '已扣积分但订单没收满', Number(unpaid.c || 0), '差额没补收，直接是少收钱');
    push('critical', '台账与支付流水金额不符', Number(mismatch.c || 0), '台账和流水对不上，先别对账');
    push('warn', '扣分没有本地会员卡', Number(noMember.c || 0), '点「补建会员」把人头补上，退款客诉才查得到人');
    push('warn', '历史单缺少扣前锚点', Number(noAnchor.c || 0), '系统无法自动核对，需到通道后台核对后人工处置');
    return {
      channel: ch.name, channelCode: ch.code,
      level: critical > 0 ? 'critical' : (warn > 0 ? 'warn' : 'ok'),
      critical, warn, total: critical + warn,
      stats: {
        unknown: Number(unknown.c || 0), unknownStale: Number(unknownStale.c || 0),
        failed: Number(failed.c || 0), stalePending: Number(stalePending.c || 0),
        unpaidOrders: Number(unpaid.c || 0), amountMismatch: Number(mismatch.c || 0),
        noMember: Number(noMember.c || 0), noAnchor: Number(noAnchor.c || 0),
      },
      items,
    };
  }

  /**
   * 外发告警：配了 webhook（企业微信/钉钉/飞书机器人）就推一条，
   * 有严重项时 30 分钟最多推一次，避免刷屏；没配就只在页面显示。
   */
  private alertTimer: any = null;
  // 两家通道各记一份限流状态，否则「鲸有米」的告警会被「太米」的签名盖掉
  private alertLastAt = new Map<string, number>();
  private alertLastSig = new Map<string, string>();
  private startAlertLoop() {
    if (this.alertTimer) return;
    const tick = async () => {
      for (const ch of TAIMI_FAMILY) { await this.alertOnce(ch.code).catch(() => null); }
    };
    this.alertTimer = setInterval(tick, 10 * 60 * 1000);
    if (typeof this.alertTimer.unref === 'function') this.alertTimer.unref();
  }

  /** 单通道一轮告警外发（有严重项时 30 分钟最多推一次） */
  private async alertOnce(code: string) {
    try {
      // 太米与鲸有米共用同一个 webhook；哪家没配账号就自动跳过（没数据也就没告警）
      const cfg = await this.config(0, code).catch(() => null as any);
      const hook = String((cfg as any)?.alertWebhook || '').trim();
      if (!hook) return;
      const a = await this.alerts(code);
      if (!a.critical) { this.alertLastSig.set(code, ''); return; }
      const sig = a.items.filter((i) => i.level === 'critical').map((i) => `${i.label}:${i.count}`).join('|');
      const now = Date.now();
      const lastAt = this.alertLastAt.get(code) || 0;
      if (sig === this.alertLastSig.get(code) && now - lastAt < 30 * 60 * 1000) return;
      const text = [`【${a.channel || '积分'}告警】` + new Date().toLocaleString('zh-CN', { hour12: false })]
        .concat(a.items.map((i) => `${i.level === 'critical' ? '●' : '○'} ${i.label}：${i.count} 项`))
        .concat([`请到 后台 → 系统管理 → 积分台账（${a.channel || ''}）处理`]).join('\n');
      const res = await fetch(hook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ msgtype: 'text', text: { content: text } }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.alertLastSig.set(code, sig); this.alertLastAt.set(code, now);
    } catch (e: any) {
      // eslint-disable-next-line no-console
      console.warn('[taimi alert] 外发失败：', e?.message || e);
    }
  }
}
