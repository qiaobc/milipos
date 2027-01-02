import { Injectable, NestMiddleware } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NextFunction, Request, Response } from 'express';
import { LoginUser, requestContext } from './context';
import { AuthContextService } from '../infra/auth-context.service';
import { CacheService } from '../infra/cache';
import { DbService } from '../infra/db';

/**
 * 鉴权中间件：解析 JWT → 回库校验账号状态/角色权限 → 用 AsyncLocalStorage.run() 包裹整条请求链。
 *
 * V1.1 起不再只信任令牌内容：
 *  - 每次请求（60 秒缓存）回库确认账号未删除、未禁用；
 *  - 校验 token_version：改密、改角色后旧令牌立即失效；
 *  - 把角色与权限码一并放进上下文，供 PermGuard 与业务层判断。
 *
 * V1.24.0 起后台会话有边界：
 *  - 后台网页令牌 24 小时到期（收银台仍 30 天，没有 sid，不受这里影响）；
 *  - 历史签发的不带 exp 的「永久」后台令牌一律作废，强制重新登录（原来从浏览器历史记录
 *    点开就能直接进后台，既不提示也不留痕）；
 *  - 失效时在日志中心记一条「会话失效」，同一会话每小时只记一次，不刷屏。
 */
@Injectable()
export class AuthMiddleware implements NestMiddleware {
  constructor(
    private jwt: JwtService,
    private authCtx: AuthContextService,
    private cache: CacheService,
    private db: DbService,
  ) {}

  /** 真实来访 IP：nginx 反代会带 X-Real-IP（= $remote_addr，客户端改不了）/ X-Forwarded-For，直连时退回 req.ip。
   *  优先级必须是 X-Real-IP → XFF 最后一段 → req.ip：
   *  XFF 是「客户端给的 + 代理追加的」，取第一段等于让调用方自己决定 IP，
   *  攻击者伪造 X-Forwarded-For 就能绕过按 IP 的登录失败锁定（V1.11.2 修正）。 */
  private ipOf(req: Request): string {
    const real = req.headers['x-real-ip'];
    const rip = String((Array.isArray(real) ? real[0] : real) || '').trim();
    if (rip) return rip.replace(/^::ffff:/, '');
    const xff = req.headers['x-forwarded-for'];
    const raw = String((Array.isArray(xff) ? xff[0] : xff) || '');
    const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1].replace(/^::ffff:/, '');
    return String(req.ip || '').replace(/^::ffff:/, '');
  }

  /** 浏览器 UA：登录时用来判断「另一处登录」是不是同一台电脑同一浏览器 */
  private uaOf(req: Request): string {
    return String(req.headers['user-agent'] || '').slice(0, 255);
  }

  /**
   * 后台会话失效留痕（写日志中心「登录/退出」页签）。
   * 同一 sid（或同一 IP）1 小时只记一次：页面里并发的几个请求同时 401 时不会刷出一串重复日志。
   */
  private async noteSessionEnd(payload: any, req: Request, reason: string) {
    try {
      const uid = Number(payload?.uid || 0);
      if (!uid) return;
      const sid = String(payload?.sid || '');
      const ip = this.ipOf(req);
      const key = `ws:end:${sid || ip}:${uid}`;
      if (this.cache.get(key)) return;
      this.cache.set(key, 1, 60 * 60 * 1000);
      const ua = this.uaOf(req);
      const dev = (() => {
        const s = ua;
        let os = '其他系统';
        if (/Windows/.test(s)) os = 'Windows';
        else if (/Android/.test(s)) os = '安卓';
        else if (/iPhone|iPad|iPod/.test(s)) os = 'iOS';
        else if (/Mac OS X|Macintosh/.test(s)) os = 'Mac';
        else if (/Linux/.test(s)) os = 'Linux';
        let br = '浏览器';
        if (/MicroMessenger/.test(s)) br = '微信';
        else if (/Edg\//.test(s)) br = 'Edge';
        else if (/Chrome\//.test(s)) br = 'Chrome';
        else if (/Firefox\//.test(s)) br = 'Firefox';
        else if (/Safari\//.test(s)) br = 'Safari';
        return `${os} · ${br}`;
      })();
      await this.db.insert('sys_operation_log', {
        store_id: Number(payload?.storeId || 0) || null,
        user_id: uid,
        module: 'AUTH',
        operation: String(`会话失效：${reason}`).slice(0, 190),
        method: String(req.method || 'GET').slice(0, 10),
        url: String(req.originalUrl || '').slice(0, 200),
        ip: ip || null,
        params: JSON.stringify({ sid, ua, device: dev }).slice(0, 2000),
        result: '失败',
        success: 0,
        cost_ms: 0,
        created_at: new Date(),
      });
    } catch { /* 留痕失败不能影响鉴权流程 */ }
  }

  /**
   * 后台网页空闲上限（分钟）：取设置中心「系统设置 → 无操作自动退出」，0 = 不自动退出。
   * 配置一分钟读一次，不必每个请求都查表。
   */
  private async idleMinutes(): Promise<number> {
    const hit = this.cache.get('cfg:idle:min');
    if (hit !== undefined && hit !== null && hit !== '') return Number(hit);
    let min = 10;
    try {
      const row = await this.db.one<any>(
        "SELECT config_value FROM sys_config WHERE config_key='idle_logout_min' AND store_id=0 LIMIT 1",
      );
      const n = Number(row?.config_value);
      if (Number.isFinite(n) && n >= 0) min = n;
    } catch { /* 配置表读不到按默认 10 分钟 */ }
    this.cache.set('cfg:idle:min', min, 60 * 1000);
    return min;
  }

  /**
   * 后台网页会话心跳 + 空闲判定（V1.27.0）。
   *
   * 为什么放在服务端：页面里的计时器只在「页面开着」时才算数。手机浏览器从历史记录把页面
   * 恢复回来、令牌还躺在本地存储里，页面一刷新计时器就重置，人走了会话仍然活着。
   * 这里以 sys_web_session.last_active_at 为准：距上一次请求超过 idle 分钟就把这次令牌作废，
   * 记一条「会话失效：超过 N 分钟无操作」到日志中心，并要求重新登录。
   *
   * 返回 true = 会话可用（或无法判定时放行），false = 已超时空闲，调用方直接 401。
   */
  private async touchWebSession(payload: any, req: Request, res?: Response): Promise<boolean> {
    const sid = String(payload?.sid || '');
    if (!sid) return true;
    const min = await this.idleMinutes();
    if (!min) return true;
    const aliveKey = `ws:act:${sid}`;
    try {
      // 30 秒内刚续过就不用再写库（SESSION 表不会因为高频请求被刷写）
      if (this.cache.get(aliveKey)) return true;
      const r = await this.db.execute(
        `UPDATE sys_web_session SET last_active_at=NOW()
          WHERE sid=? AND logout_at IS NULL AND last_active_at >= DATE_SUB(NOW(), INTERVAL ? MINUTE)`,
        [sid, min],
      );
      if (Number(r?.affectedRows || 0) > 0) {
        this.cache.set(aliveKey, 1, 30 * 1000);
        return true;
      }
      // 没更新到：要么会话行不存在（老库没跑升级脚本/被清理），要么真的闲太久了
      const row = await this.db.one<any>(
        'SELECT last_active_at, logout_at FROM sys_web_session WHERE sid=? LIMIT 1',
        [sid],
      );
      if (!row) return true;
      this.cache.set(`ws:dead:${sid}`, 1, 24 * 3600 * 1000);
      // 记下作废原因：随后并发的请求会走下面的 ws:dead 分支，也要能告诉前端「是闲太久」而不是笼统过期
      this.cache.set(`ws:why:${sid}`, 'idle', 24 * 3600 * 1000);
      try {
        await this.db.execute(
          'UPDATE sys_web_session SET logout_at=NOW() WHERE sid=? AND logout_at IS NULL',
          [sid],
        );
      } catch { /* 结算时间写不进去不影响作废这次令牌 */ }
      await this.noteSessionEnd(payload, req, `超过 ${min} 分钟没有操作，会话已自动退出`);
      // 带上原因，前端能说「长时间没操作自动退出」而不是笼统的「会话过期」
      try { res?.setHeader('X-Session-End', 'idle'); } catch { /* 头设不上不影响结果 */ }
      return false;
    } catch {
      // 会话表不可用（没跑升级脚本）时不能把人挡在门外，按可用处理
      return true;
    }
  }

  async use(req: Request, res: Response, next: NextFunction) {
    const header = req.headers['authorization'] || '';
    const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : null;
    if (token) {
      try {
        const payload: any = await this.jwt.verifyAsync(token);
        // 后台网页会话被作废（本人在别处改了密码）：这次令牌不再给登录态，
        // 交给 guard 统一返回 401 让页面重新登录。收银台令牌没有 sid，永远不会走到这里。
        if (payload.sid) {
          // 历史遗留：早期后台令牌没写 expiresIn，签出来是永不过期的（浏览器历史记录一打开就直接进后台）。
          // 这里一律作废，逼一次重新登录；收银台令牌没有 sid，不会被这条规则波及。
          if (!payload.exp) {
            await this.noteSessionEnd(payload, req, '旧版长期令牌已作废，要求重新登录');
            throw new Error('legacy web token without exp');
          }
          if (this.cache.get(`ws:dead:${payload.sid}`)) {
            // 页面打开时会并发发好几个请求：第一个请求判定「闲太久」后作废会话，后面的请求都会落到这里。
            // 原因一并带回去，免得前端把这些并发的 401 说成「会话已过期」。
            const why = String(this.cache.get(`ws:why:${payload.sid}`) || '');
            if (why === 'idle') {
              try { res?.setHeader('X-Session-End', 'idle'); } catch { /* 头设不上不影响结果 */ }
            }
            await this.noteSessionEnd(payload, req, why === 'idle'
              ? '会话已因长时间无操作退出，要求重新登录'
              : '会话已退出或已作废，要求重新登录');
            throw new Error('web session revoked');
          }
          // 1.27.0：后台网页「N 分钟没操作就退出」由服务端说了算。
          // 以前只靠页面里的计时器：手机浏览器从历史记录把页面恢复回来、令牌还留在本地，
          // 页面一刷新计时器就重置，等于人走了会话还一直活着。这里按 sys_web_session
          // 的 last_active_at 判定，超过设置中心 idle_logout_min（默认 10 分钟）没请求就作废。
          // 收银台令牌没有 sid，不会走到这里。
          if (!(await this.touchWebSession(payload, req, res))) {
            throw new Error('web session idle timeout');
          }
        }
        const auth = await this.authCtx.load(Number(payload.uid));
        if (auth && auth.status === 1 && Number(payload.tv ?? 0) === auth.tokenVersion) {
          const user: LoginUser = {
            userId: auth.userId,
            username: auth.username,
            realName: auth.realName,
            storeId: auth.storeId,
            userType: auth.userType,
            isHeadquarters: auth.storeId == null || auth.userType === 3,
            roles: auth.roles,
            permCodes: auth.permCodes,
            isSuper: auth.isSuper,
            limits: auth.limits,
            userCode: auth.userCode,
            personTypes: auth.personTypes,
            hidePrices: auth.hidePrices,
            dataScope: auth.dataScope,
            scopeStoreIds: auth.scopeStoreIds,
            salesmanScope: auth.salesmanScope,
            scopeSalesmanIds: auth.scopeSalesmanIds,
            scopeSupplierIds: auth.scopeSupplierIds,
            scopeCategoryIds: auth.scopeCategoryIds,
            purchasePriceUpLimit: auth.purchasePriceUpLimit,
            freshPriceUpLimit: auth.freshPriceUpLimit,
            wholesalePriceDownLimit: auth.wholesalePriceDownLimit,
            cashierPerms: auth.cashierPerms,
          };
          const storeHeader = req.headers['x-store-id'];
          // 只有总部（000）账号能用 X-Store-Id 指定门店；门店账号一律以个人档案绑定门店为准，
          // 门店由管理员在用户管理里设置，收银员自己改不了。
          const storeId = storeHeader != null && user.isHeadquarters ? Number(storeHeader) : (user.storeId ?? undefined);
          const ctx = {
            user, storeId,
            // 设备标识：优先请求头，其次令牌里的 cid（1.41.0 起收银台令牌带 cid，用来分安卓机/自助机）
            clientId: (req.headers['x-client-id'] as string) || (payload.cid ? String(payload.cid) : undefined),
            ip: this.ipOf(req),
            ua: this.uaOf(req),
            // 后台网页令牌里带 sid（会话号），收银台令牌没有
            sessionId: payload.sid ? String(payload.sid) : undefined,
          };
          // 滑动续期：后台网页令牌剩余不足 12 小时时，重新签一个 24 小时令牌放到响应头，
          // 前端拿到后自动替换本地令牌（长驻的后台页面不会突然报「登录已过期」）。
          // 收银台令牌没有 sid，走 30 天长效令牌，不进这里。
          try {
            const nowSec = Math.floor(Date.now() / 1000);
            const exp = Number(payload.exp || 0);
            if (payload.sid && exp && exp - nowSec < 12 * 3600) {
              const fresh = await this.jwt.signAsync({
                uid: payload.uid,
                username: payload.username,
                realName: payload.realName,
                storeId: payload.storeId,
                userType: payload.userType,
                tv: payload.tv,
                sid: payload.sid,
              });
              res.setHeader('X-Refresh-Token', fresh);
            }
          } catch { /* 续期失败不影响本次请求，下次再续 */ }
          // 用 run 包裹，保证 controller/service 的整条异步链共享此上下文
          return requestContext.run(ctx, () => next());
        }
      } catch {
        // token 无效 / 已过期 / 账号已禁用 / 令牌版本过期：交给 guard 统一返回 401。
        // 后台会话（有 sid）再补一条留痕，说明是「什么时候失效的」，同一会话每小时只记一次。
        try {
          const p: any = this.jwt.decode(token);
          if (p?.sid) {
            const expMs = Number(p.exp || 0) * 1000;
            const reason = expMs && expMs <= Date.now()
              ? '已超过有效期，要求重新登录'
              : '令牌校验未通过，要求重新登录';
            await this.noteSessionEnd(p, req, reason);
          }
        } catch { /* 解不出载荷就算了，不挡流程 */ }
      }
    }
    // 无 token（含登录、文档页）：上下文里也要带 IP / 客户端标识 ——
    // 登录成功与失败都要进操作日志，没 IP 的日志等于查不到人（v1.6.2 修）。
    return requestContext.run({ ip: this.ipOf(req), ua: this.uaOf(req), clientId: req.headers['x-client-id'] as string }, () => next());
  }
}
