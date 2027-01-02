import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DbService } from '../infra/db';
import { CacheService } from '../infra/cache';
import { AuthContextService } from '../infra/auth-context.service';
import { BizException, Code } from '../common/result';
import { currentUser, requestContext } from '../common/context';
import * as bcrypt from 'bcryptjs';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';

@Injectable()
export class AuthService {
  private readonly logger = new Logger('Auth');

  constructor(
    private db: DbService,
    private jwt: JwtService,
    private cache: CacheService,
    private authCtx: AuthContextService,
  ) {}

  /** 可信登录来源：本机回环 + 环境变量 TRUSTED_LOGIN_IPS（逗号分隔）。这些来源不计登录失败次数，
   *  避免「管理员在服务器本机跑脚本 / 门店内网固定出口」把自己锁在外面。 */
  private isTrustedLoginIp(ip: string): boolean {
    if (!ip) return true;
    const extra = String(process.env.TRUSTED_LOGIN_IPS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const list = extra.concat(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
    return list.includes(ip);
  }

  /** 记一次登录失败：只累加「来源」两个维度（IP+账号、IP 总量），不累加账号维度 */
  private markLoginFail(input: string, ip: string): void {
    if (this.isTrustedLoginIp(ip)) return;
    const ttl = 10 * 60 * 1000;
    const pairKey = `login:fail:pair:${String(input).toLowerCase()}|${ip}`;
    const ipKey = `login:fail:ip:${ip}`;
    this.cache.set(pairKey, Number(this.cache.get(pairKey) ?? 0) + 1, ttl);
    this.cache.set(ipKey, Number(this.cache.get(ipKey) ?? 0) + 1, ttl);
  }

  /**
   * 登录通道判定（决定令牌有效期与会话号 sid）。
   *
   * 为什么要判：后台网页和收银台的会话口径必须分开——
   *  · 后台网页（浏览器打开）：24 小时过期，到期必须重新登录，且带 sid 参与「别处登录」提示；
   *  · 收银台（Windows exe / 安卓收款机 / Web 收银台兜底）：30 天，避免营业中途到期打断结算，
   *    不带 sid，绝不参与、也不会被后台那套会话策略打断。
   *
   * 判定用「显式来源头优先、UA 兜底」，默认归收银台（保守）：判错成收银台最多是多给几天有效期，
   * 判错成后台网页会让收银机被迫重登 —— 后者对营业的伤害更大。
   */
  private isPosChannel(opts?: { webHeader?: boolean; srcHeader?: string; clientIdHeader?: string; ua?: string; clientId?: string }): boolean {
    if (opts?.webHeader) return false; // 后台前端显式声明 X-Client: web-admin
    if (opts?.clientId || opts?.clientIdHeader || opts?.srcHeader) return true;
    const ua = String(opts?.ua || '');
    // 浏览器（含微信内置、手机 Safari/Chrome）才算后台网页；Dart(.NET/Flutter) 一律当收银台
    const browser = /Mozilla\/|Chrome\/|Safari\/|Firefox\/|Edg\/|OPR\/|MicroMessenger/i.test(ua);
    return !browser;
  }

  async login(
    username: string,
    password: string,
    clientId?: string,
    confirm?: boolean,
    opts?: { webHeader?: boolean; srcHeader?: string; clientIdHeader?: string },
  ) {
    // 登录名支持两种：账号（username）或 已绑定的手机号（phone）
    const input = String(username ?? '').trim();
    // 防恶意锁号（V1.11.2）：旧逻辑按「用户名」计数，谁都能在别处连错 5 次把 admin 锁死 10 分钟，
    // 属于可以被利用的拒绝服务。现在改成双维度、只锁「来源」，账号本身永不因别人输错被锁：
    //   ① 同一 IP 对同一账号 10 分钟内错 5 次 → 只锁这个 IP 登录这个账号；
    //   ② 同一 IP 10 分钟内累计错 20 次（跨任意账号）→ 锁这个 IP 10 分钟，防撞库喷洒。
    // 可信来源（本机回环 + TRUSTED_LOGIN_IPS 配置）不参与计数，后台自身运维不受影响。
    const reqIp = String((requestContext.getStore() as any)?.ip || '').trim();
    const pairKey = `login:fail:pair:${input.toLowerCase()}|${reqIp}`;
    const ipKey = `login:fail:ip:${reqIp}`;
    const pairFails = Number(this.cache.get(pairKey) ?? 0);
    const ipFails = Number(this.cache.get(ipKey) ?? 0);
    if (!this.isTrustedLoginIp(reqIp) && (pairFails >= 5 || ipFails >= 20)) {
      await this.writeAuthLog(input, '登录被拒：该来源密码错误次数过多已锁定', false, { clientId });
      throw new BizException(Code.LOGIN_ERROR, '密码错误次数过多，请 10 分钟后再试');
    }
    // 先按账号查；账号查不到且输入是手机号时，再按绑定手机号查
    let user = await this.db.one<any>(
      'SELECT * FROM sys_user WHERE username=? AND is_deleted=0 LIMIT 1', [input],
    );
    let loginByPhone = false;
    if (!user && /^1[3-9]\d{9}$/.test(input)) {
      const rows = await this.db.query<any[]>(
        'SELECT * FROM sys_user WHERE phone=? AND is_deleted=0 ORDER BY status DESC, id ASC', [input],
      );
      if (rows.length > 1) {
        await this.writeAuthLog(input, '登录失败：手机号绑定了多个账号', false, { clientId });
        throw new BizException(Code.LOGIN_ERROR, '该手机号绑定了多个账号，请用账号登录');
      }
      if (rows.length === 1) { user = rows[0]; loginByPhone = true; }
    }
    if (!user) {
      this.markLoginFail(input, reqIp);
      await this.writeAuthLog(input, '登录失败：账号不存在', false, { clientId });
      throw new BizException(Code.LOGIN_ERROR, '账号或密码错误');
    }

    // 兼容明文初始密码（老库遗留）与 BCrypt 哈希。
    // 2026-12-22 修复：明文登录成功后立刻换成 BCrypt 落库，
    // 不再让「123456 明文存在库表里」长期留着（被拖库就是全部门店密码）。
    // 这一步不改密码本身，用户完全无感，下次登录起就走 bcrypt 比对。
    let ok = false;
    let needRehash = false;
    if (user.password?.startsWith('$2')) {
      ok = await bcrypt.compare(password, user.password);
    } else {
      ok = user.password === password;
      needRehash = ok;
    }
    if (!ok) {
      this.markLoginFail(input, reqIp);
      await this.writeAuthLog(username, '登录失败：密码错误', false, { clientId });
      throw new BizException(Code.LOGIN_ERROR, '账号或密码错误');
    }
    this.cache.delete(pairKey);
    if (needRehash) {
      try {
        const hash = await bcrypt.hash(password, 10);
        await this.db.execute('UPDATE sys_user SET password=? WHERE id=?', [hash, user.id]);
        user.password = hash;
        // 明文密码留在库里就是风险。升级动作写进日志中心，事后能查到哪些账号曾经是明文；
        // 想一次清干净，用「用户管理 → 账号安全体检」批量升级，不用等每个人登录。
        await this.writeAuthLog(username, '检测到明文密码登录，已自动升级为加密存储', true, { clientId });
      } catch { /* 升级或留痕失败都不挡登录，下次登录再试 */ }
    }
    if (user.status !== 1) {
      await this.writeAuthLog(username, '登录失败：账号已禁用', false, { clientId });
      throw new BizException(Code.FORBIDDEN, '账号已禁用');
    }

    const auth = await this.authCtx.load(user.id, false);
    if (!auth) throw new BizException(Code.LOGIN_ERROR, '账号不可用，请联系管理员');

    const isHq = user.store_id == null || user.user_type === 3;
    const reqCtx0 = requestContext.getStore();
    // 后台网页会话号：只有 Web 后台登录才生成，收银台令牌里不带，
    // 保证「重复登录提示」只作用于后台，绝不参与、不打断收银台。
    const posChannel = this.isPosChannel({ ...(opts || {}), ua: String(reqCtx0?.ua || ''), clientId });
    const sid = posChannel ? null : randomUUID().replace(/-/g, '');
    const reqCtx = requestContext.getStore();
    const loginIp = String(reqCtx?.ip || '').slice(0, 64);
    const loginUa = String(reqCtx?.ua || '').slice(0, 255);

    // V1.10.0：在登录这一步就问清楚「这个账号是不是还在别处登录着」。
    // 有的话这次先不发令牌、也不进后台，把提示送回登录界面，等操作员自己确认（confirm=true 才继续）。
    let otherSessions: any[] = [];
    if (sid) {
      try {
        // 同一台电脑、同一个浏览器（IP + UA 都相同）的上一条会话视为被这次登录替换，先结算掉，不误报
        await this.db.execute(
          "UPDATE sys_web_session SET logout_at=NOW() WHERE user_id=? AND logout_at IS NULL AND IFNULL(ip,'')=? AND IFNULL(ua,'')=?",
          [user.id, loginIp, loginUa],
        );
        const rows = await this.db.query<any[]>(
          `SELECT ip, ua, login_at FROM sys_web_session
            WHERE user_id=? AND logout_at IS NULL AND login_at > DATE_SUB(NOW(), INTERVAL 30 MINUTE)
            ORDER BY login_at DESC LIMIT 5`,
          [user.id],
        );
        otherSessions = rows.map((r) => ({
          ip: r.ip || '未知',
          device: this.deviceText(r.ua),
          loginAt: this.fmtTime(r.login_at),
        }));
      } catch (e: any) { this.logger.warn('查询同账号其他会话失败：' + (e?.message || e)); otherSessions = []; }

      if (otherSessions.length && !confirm) {
        await this.writeAuthLog(input, '登录提示：该账号已在其他位置登录，等操作员确认', true, { clientId });
        return { needConfirm: true, username: user.username, realName: user.real_name, otherSessions } as any;
      }
    }

    // 收银台（Windows / 安卓 / Web 兜底）开机常驻，令牌给 30 天，避免营业中途到期打断结算；
    // 后台网页 24 小时硬过期（1.24.0 修正）：以前这里不传 expiresIn，签出来的是「永不过期」的令牌，
    // 手机浏览器从历史记录点开就能直接进后台、既不提示也不留痕，等于会话没有边界。
    // 到期后由 auth.middleware 的滑动续期在剩余不足 12 小时时换发新令牌，长驻页面不会突然掉线。
    // ★ 1.41.0：收银台令牌里带上设备标识（cid），下单时据此分清「安卓收款机」与「自助收款机」。
    //   两种安卓应用都声明 X-Client-Source: android，UA 也都是 Dart，只有 clientId 前缀不同
    //   （ANDROID_ = 收款机、SELF_ = 自助机），所以必须随令牌带下去；后台网页令牌不需要。
    const token = await this.jwt.signAsync(
      {
        uid: user.id,
        username: user.username,
        realName: user.real_name,
        storeId: user.store_id,
        userType: user.user_type,
        tv: auth.tokenVersion,
        ...(sid ? { sid } : {}),
        ...(clientId ? { cid: clientId } : {}),
      },
      { expiresIn: posChannel ? '30d' : '24h' },
    );

    await this.db.execute('UPDATE sys_user SET last_login_at=NOW() WHERE id=?', [user.id]);
    // 写收银台登录日志：同终端上一条未退出的记录先自动结算
    if (clientId) {
      await this.db.execute(
        'UPDATE pos_login_log SET logout_at=NOW(), online_minutes=TIMESTAMPDIFF(MINUTE, login_at, NOW()) WHERE user_id=? AND client_id=? AND logout_at IS NULL',
        [user.id, clientId],
      );
    }
    await this.db.insert('pos_login_log', {
      store_id: user.store_id ?? null,
      user_id: user.id,
      username: user.username,
      real_name: user.real_name,
      client_id: clientId || null,
      login_at: new Date(),
      user_type: user.user_type,
    });
    if (clientId) this.cache.set(`pos:client:${user.id}`, clientId, 24 * 3600 * 1000);

    // 记一条后台网页会话：下次同一账号在别处登录时，用来判断「是不是还登录着」
    if (sid) {
      try {
        await this.db.insert('sys_web_session', {
          user_id: user.id,
          sid,
          username: user.username,
          real_name: user.real_name,
          ip: loginIp,
          ua: loginUa,
          login_at: new Date(),
          last_active_at: new Date(),
        });
      } catch (e: any) {
        // 会话表不可用（没跑升级脚本）时不影响正常登录，只是下次不提示
        this.logger.warn('写入 Web 会话失败（检查 sys_web_session 表是否已建）：' + (e?.message || e));
      }
      // 后台网页登录成功留痕：日志中心能查到「谁、什么时间、从哪个 IP、什么设备」进的后台
      await this.writeAuthLog(
        user.username,
        `登录成功（网页后台 · ${this.deviceText(loginUa)}）`,
        true,
        { sid, ua: loginUa, ttl: '24h' },
        { userId: user.id, realName: user.real_name, ip: loginIp, storeId: user.store_id ?? null },
      );
    }

    const config = await this.loadStoreConfig(user.store_id ?? 0);
    return {
      token,
      userId: user.id,
      username: user.username,
      realName: user.real_name,
      phone: user.phone ?? null,
      storeId: user.store_id,
      storeName: user.store_name || this.storeName(user.store_id),
      userType: user.user_type,
      isHeadquarters: isHq,
      roles: auth.roles,
      permissions: auth.permCodes,
      isSuper: auth.isSuper,
      limits: auth.limits,
      config,
      /** 同一账号在别处还登录着的会话（Web 后台专用，空数组=没有） */
      otherSessions,
    };
  }

  /** 当前登录人信息（刷新页面后恢复身份与权限，不再显示成默认「收银员」） */
  async me() {
    const ctxUser = currentUser();
    const ctx = requestContext.getStore();
    // 姓名/手机号可能刚在个人中心改过，这里以数据库为准，避免 token 里的旧姓名回显
    const row = await this.db.one<any>(
      'SELECT id, username, real_name, phone, store_id, user_type, last_login_at FROM sys_user WHERE id=? LIMIT 1',
      [ctxUser.userId],
    );
    // 本次后台会话信息（1.24.0）：页面右上角/个人中心直接显示「本次登录时间 · IP · 设备」，
    // 让操作员一眼看出自己是什么时候、从哪台设备登录进来的，而不是莫名就「已经进后台了」。
    let session: any = null;
    if (ctx?.sessionId) {
      try {
        const s = await this.db.one<any>(
          'SELECT login_at, ip, ua FROM sys_web_session WHERE sid=? LIMIT 1',
          [ctx.sessionId],
        );
        if (s) session = { loginAt: this.fmtTime(s.login_at), ip: s.ip || '', device: this.deviceText(s.ua) };
      } catch { /* 会话表不可用不影响个人信息 */ }
    }
    return {
      userId: ctxUser.userId,
      username: row?.username ?? ctxUser.username,
      realName: row?.real_name ?? ctxUser.realName,
      phone: row?.phone ?? null,
      lastLoginAt: this.fmtTime(row?.last_login_at),
      session,
      storeId: ctxUser.storeId,
      userType: ctxUser.userType,
      isHeadquarters: ctxUser.isHeadquarters,
      roles: ctxUser.roles,
      permissions: ctxUser.permCodes,
      isSuper: ctxUser.isSuper,
      limits: ctxUser.limits,
      config: await this.loadStoreConfig(ctxUser.storeId ?? 0),
    };
  }

  /** 修改自己的显示名称 / 手机号 */
  async updateProfile(body: { realName?: string; phone?: string }) {
    const user = currentUser();
    const patch: Record<string, any> = {};

    if (body.realName != null) {
      const realName = String(body.realName).trim();
      if (!realName) throw new BizException(Code.PARAM_ERROR, '显示名称不能为空');
      if (realName.length > 20) throw new BizException(Code.PARAM_ERROR, '显示名称最多 20 个字');
      patch.real_name = realName;
    }
    if (body.phone != null) {
      const phone = String(body.phone).trim();
      if (phone && !/^[0-9\-+ ]{5,20}$/.test(phone)) throw new BizException(Code.PARAM_ERROR, '手机号格式不正确');
      patch.phone = phone || null;
    }
    if (!Object.keys(patch).length) throw new BizException(Code.PARAM_ERROR, '没有需要修改的内容');

    const sets = Object.keys(patch).map((k) => `${k}=?`).join(', ');
    await this.db.execute(
      `UPDATE sys_user SET ${sets}, updated_at=NOW() WHERE id=?`,
      [...Object.values(patch), user.userId],
    );
    // 登录日志里的一行姓名同步改掉，收银台在线记录不显示错名字
    if (patch.real_name) {
      await this.db.execute(
        'UPDATE pos_login_log SET real_name=? WHERE user_id=? AND logout_at IS NULL',
        [patch.real_name, user.userId],
      );
    }
    const row = await this.db.one<any>('SELECT real_name, phone FROM sys_user WHERE id=?', [user.userId]);
    return { realName: row?.real_name, phone: row?.phone ?? null };
  }

  /** 修改自己的密码：必须校验原密码 */
  async changePassword(oldPassword: string, newPassword: string) {
    const user = currentUser();
    if (!oldPassword) throw new BizException(Code.PARAM_ERROR, '请输入原密码');
    if (!newPassword) throw new BizException(Code.PARAM_ERROR, '请输入新密码');
    // 规则：8-20 位，必须同时含字母和数字，不能是纯重复/连续字符
    if (newPassword.length < 8 || newPassword.length > 20) {
      throw new BizException(Code.PARAM_ERROR, '新密码长度需为 8-20 位');
    }
    if (!/[a-zA-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      throw new BizException(Code.PARAM_ERROR, '新密码需同时包含字母和数字');
    }
    if (/^(.)\1+$/.test(newPassword) || '12345678abcdefgh'.includes(newPassword)) {
      throw new BizException(Code.PARAM_ERROR, '新密码过于简单，请更换');
    }

    const row = await this.db.one<any>('SELECT password FROM sys_user WHERE id=? LIMIT 1', [user.userId]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '账号不存在');

    const stored = String(row.password || '');
    const sameAsOld = stored.startsWith('$2')
      ? await bcrypt.compare(newPassword, stored)
      : stored === newPassword;
    if (sameAsOld) throw new BizException(Code.PARAM_ERROR, '新密码不能与原密码相同');

    const okOld = stored.startsWith('$2') ? await bcrypt.compare(oldPassword, stored) : stored === oldPassword;
    if (!okOld) throw new BizException(Code.PARAM_ERROR, '原密码不正确');

    // 耗时哈希放异步，避免登录/改密高峰把 Node 主线程卡住（compareSync/hashSync 会阻塞事件循环）
    const hash = await bcrypt.hash(newPassword, 10);
    await this.db.execute('UPDATE sys_user SET password=?, updated_at=NOW() WHERE id=?', [hash, user.userId]);
    // 不改 token_version：当前会话保持在线，下次登录用新密码。
    // 但把这个账号在其他地方的后台网页会话作废（本人发现异地登录时改密，对方当场掉线）；
    // 收银台令牌不带 sid、也不进这张表，改密不会打断任何收银台。
    try {
      const mySid = requestContext.getStore()?.sessionId || '';
      const others = await this.db.query<any[]>(
        'SELECT sid FROM sys_web_session WHERE user_id=? AND logout_at IS NULL AND sid<>? LIMIT 50',
        [user.userId, mySid],
      );
      await this.db.execute(
        'UPDATE sys_web_session SET logout_at=NOW() WHERE user_id=? AND logout_at IS NULL AND sid<>?',
        [user.userId, mySid],
      );
      for (const r of others) this.cache.set(`ws:dead:${r.sid}`, 1, 24 * 3600 * 1000);
    } catch (e: any) { this.logger.warn('改密后作废旧会话失败：' + (e?.message || e)); }
    return { changed: true };
  }

  /** 个人中心 → 其他工具：收银台安装包信息 + 运行环境版本 */
  async profileTools() {
    const publicDir = path.join(__dirname, '..', '..', 'public');
    const dir = path.join(publicDir, 'download');

    // 收银台安装包：Windows 端新版本只发 .exe（历史版本是 .zip），两种都认，取最新的一个。
    // 版本号优先从文件名里取（MiLiCashier_Setup_1.0.24.exe / 零售系统收银台-1.0.21-Windows.zip），
    // 文件名里没有三段版本号时才回落到 client-version.txt，避免"页面显示 1.0.24、实际给 1.0.21"的错配。
    let pkg: any = null;
    try {
      const files = fs.readdirSync(dir).filter((f: string) => /\.(exe|zip)$/i.test(f) && !/^unins/i.test(f));
      if (files.length) {
        const stats = files
          .map((f: string) => ({ f, st: fs.statSync(path.join(dir, f)) }))
          .sort((a: any, b: any) => b.st.mtimeMs - a.st.mtimeMs);
        const pick = stats.filter((x: any) => /收银台|Windows|MiLi/i.test(x.f));
        const top = (pick.length ? pick : stats)[0];
        const verFile = path.join(dir, 'client-version.txt');
        const vm = top.f.match(/(\d+\.\d+\.\d+)/);
        let version = vm ? vm[1] : '';
        if (!version) { try { version = fs.readFileSync(verFile, 'utf8').trim(); } catch { version = ''; } }
        pkg = {
          fileName: top.f,
          url: '/download/' + encodeURIComponent(top.f),
          size: top.st.size,
          sizeText: this.sizeText(top.st.size),
          version: version || null,
          updatedAt: this.fmtTime(top.st.mtime),
        };
      }
    } catch {
      pkg = null;
    }

    /**
     * 在 download 目录里挑一个 apk，返回安装包信息（没有就返回 null）。
     * include：文件名命中它的优先；exclude：命中它的一律排除（用来把大屏/竖屏包从手机版里剔出去）；
     * strict：必须命中 include 才算数。大屏版、竖屏版必须传 strict，
     *         否则包没上传时会回落到最新 apk（手机版），把手机版当大屏版发下去是错的。
     * 都按修改时间取最新一个，版本号从文件名里取三段数字。
     */
    const pickApk = (include: RegExp, exclude?: RegExp, strict?: boolean): any => {
      try {
        const files = fs.readdirSync(dir).filter((f: string) => f.toLowerCase().endsWith('.apk'));
        if (!files.length) return null;
        const stats = files
          .map((f: string) => ({ f, st: fs.statSync(path.join(dir, f)) }))
          .filter((x: any) => !(exclude && exclude.test(x.f)))
          .sort((a: any, b: any) => b.st.mtimeMs - a.st.mtimeMs);
        if (!stats.length) return null;
        const pick = stats.filter((x: any) => include.test(x.f));
        if (strict && !pick.length) return null;
        const top = pick.length ? pick[0] : stats[0];
        const m = top.f.match(/v?(\d+\.\d+\.\d+)/i);
        return {
          fileName: top.f,
          url: '/download/' + encodeURIComponent(top.f),
          size: top.st.size,
          sizeText: this.sizeText(top.st.size),
          version: m ? m[1] : null,
          updatedAt: this.fmtTime(top.st.mtime),
        };
      } catch {
        return null;
      }
    };

    // 安卓收银台安装包（手机 / 平板 / 手持收款机）：名字像收银台的优先，其次取最新的 apk。
    // 大屏版、竖屏版的包名同样带"收银台"，必须排除，否则会被当成手机版推给客户。
    const android: any = pickApk(/收银台|android/i, /大屏|自助|竖屏|横屏/);
    // 安卓自主大屏（自助大屏机 / 立式一体机，横屏界面）：strict，没上传就留空，页面显示「待上传」
    const androidBig: any = pickApk(/大屏|自助|横屏/, undefined, true);
    // 安卓竖屏版（竖屏收款机 / 竖屏一体机）：同上，没上传就留空
    const androidPortrait: any = pickApk(/竖屏/, undefined, true);

    // 远程协助（向日葵）：download 里名字含 sunlogin/向日葵/remote/todesk 的 exe，取最新的一个
    let remote: any = null;
    try {
      const files = fs.readdirSync(dir).filter((f: string) => /\.exe$/i.test(f) && /sunlogin|向日葵|remote|todesk/i.test(f));
      if (files.length) {
        const top = files
          .map((f: string) => ({ f, st: fs.statSync(path.join(dir, f)) }))
          .sort((a: any, b: any) => b.st.mtimeMs - a.st.mtimeMs)[0];
        remote = {
          fileName: top.f,
          url: '/download/' + encodeURIComponent(top.f),
          size: top.st.size,
          sizeText: this.sizeText(top.st.size),
          updatedAt: this.fmtTime(top.st.mtime),
        };
      }
    } catch {
      remote = null;
    }

    // 解压工具（360 压缩）：客户电脑没装解压软件时，先下这个再解 zip 包
    let zipTool: any = null;
    try {
      const files = fs.readdirSync(dir).filter((f: string) => /\.exe$/i.test(f) && /360zip|360压缩|7z|winrar|bandizip/i.test(f));
      if (files.length) {
        const top = files
          .map((f: string) => ({ f, st: fs.statSync(path.join(dir, f)) }))
          .sort((a: any, b: any) => b.st.mtimeMs - a.st.mtimeMs)[0];
        zipTool = {
          fileName: top.f,
          url: '/download/' + encodeURIComponent(top.f),
          size: top.st.size,
          sizeText: this.sizeText(top.st.size),
          updatedAt: this.fmtTime(top.st.mtime),
        };
      }
    } catch {
      zipTool = null;
    }

    // 系统名称仍是可配置项（设置中心能改过），所以继续从 sys_config 取；
    // 但版本号和构建号不再读这张表，见下面 versionFromDeploy() 的说明。
    const cfg = await this.db.query<any[]>(
      "SELECT config_key, config_value FROM sys_config WHERE config_key = 'systemName'",
    );
    const map: Record<string, string> = {};
    for (const r of cfg) map[r.config_key] = r.config_value;

    // 传秤价签打印工具：download 里名字含 传秤/价签/label 的 exe/zip，取最新的一个
    let labelTool: any = null;
    try {
      const files = fs.readdirSync(dir).filter((f: string) => /\.(exe|zip)$/i.test(f) && /传秤|价签|label/i.test(f));
      if (files.length) {
        const top = files
          .map((f: string) => ({ f, st: fs.statSync(path.join(dir, f)) }))
          .sort((a: any, b: any) => b.st.mtimeMs - a.st.mtimeMs)[0];
        const m = top.f.match(/v?(\d+\.\d+\.\d+)/i);
        labelTool = {
          fileName: top.f,
          url: '/download/' + encodeURIComponent(top.f),
          size: top.st.size,
          sizeText: this.sizeText(top.st.size),
          version: m ? m[1] : null,
          updatedAt: this.fmtTime(top.st.mtime),
        };
      }
    } catch {
      labelTool = null;
    }

    // 版本号、构建号一律以部署产物为准，和升级中心读的是同一份，不再用库里那份手填值
    const sysVer = this.versionFromDeploy();

    return {
      clientPackage: pkg,
      androidPackage: android,
      androidBigPackage: androidBig,
      androidPortraitPackage: androidPortrait,
      remotePackage: remote,
      zipToolPackage: zipTool,
      labelToolPackage: labelTool,
      system: {
        name: map.systemName || '零售管理系统',
        version: sysVer.version || '-',
        build: sysVer.build,
        node: process.version,
        serverTime: this.fmtTime(new Date()),
        uptimeSeconds: Math.floor(process.uptime()),
        uptimeHours: Math.round(process.uptime() / 3600),
        // 服务器开机运行时长（2026-12-29 加）：os.uptime() 是操作系统自本次开机以来的秒数，
        // 和上面的 process.uptime()（进程自己活了多久）不是一回事——重启一下服务进程那段会归零，
        // 但机器一直没关机的话这里应该还在涨。运维排查「机器到底多久没重启过」看这个。
        serverUptimeSeconds: Math.floor(os.uptime()),
        // 开机时间点 = 当前时间 - 开机至今的秒数，直接给前端一个可读时间，免得前端自己算时区。
        serverBootTime: this.fmtTime(new Date(Date.now() - os.uptime() * 1000)),
      },
    };
  }

  /**
   * 版本号与构建号的真实来源。
   *
   * 以前这两个值读 sys_config 的 systemVersion / systemBuild，而那两个字段是人工填的，
   * 没有任何代码在发版时回写它：线上实测停在 1.6.3 / 20261222.9 一直没动，
   * 实际部署早已 1.54.14 —— 个人中心「系统信息」因此长期显示一个旧版本号。
   *
   * 现在改成从部署产物里读，和升级中心同源：
   *   版本号 → VERSION.txt。部署根上一级那份才是生效的，部署根里那份是历史残留，
   *            上一级读不到才回落（和 upgrade.service 的 versionFile 顺序一致）。
   *   构建号 → public/index.html 里静态资源上的 ?v= 串，形如 1.54.11.20270101.18，
   *            前三段是产品版本，后面几段是构建号。前端没改的版本不抬这个串属于正常，
   *            所以它可能落后于 VERSION.txt，这代表「本次发布没动前端」，不是出错。
   */
  private versionFromDeploy(): { version: string; build: string } {
    const root = path.join(__dirname, '..', '..');
    let version = '';
    for (const f of [path.join(root, '..', 'VERSION.txt'), path.join(root, 'VERSION.txt')]) {
      try {
        const v = fs.readFileSync(f, 'utf8').trim().split(/\r?\n/)[0].trim();
        if (v) { version = v; break; }
      } catch { /* 读不到就看下一处，两份都缺就留空，页面显示 - */ }
    }
    let build = '';
    try {
      const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
      const m = /[?&]v=(\d+\.\d+\.\d+(?:\.\d+)*)/.exec(html);
      const parts = m ? decodeURIComponent(m[1]).split('.') : [];
      // 只有串里的产品版本和 VERSION.txt 一致，才算「本次发布」的构建号。
      // 只改后端、没动前端的版本不会抬这个串，它仍停在上一版，
      // 硬拿来配新版本号会让人以为前端资源是新的，所以这种情况干脆不显示。
      if (parts.length > 3 && version && parts.slice(0, 3).join('.') === version) {
        build = parts.slice(3).join('.');
      }
    } catch { /* 取不到构建号就留空，页面按 v-if 不显示括号那一段 */ }
    return { version, build };
  }

  private sizeText(bytes: number): string {
    if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
    return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }

  private fmtTime(v: any): string | null {
    if (!v) return null;
    if (typeof v === 'string') return v.replace('T', ' ').slice(0, 19);
    const d = new Date(v);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  /**
   * 校验「当前登录人」自己的密码（锁屏解锁用，1.35.0）。
   *
   * 为什么只认令牌里的账号、绝不接受前端传 userId：锁屏界面要是能指定账号，
   * 它就成了一个「任意账号密码对不对」的探针接口，比登录接口还好用（不必管登录失败锁定）。
   * 校验口径与登录完全一致：bcrypt 优先，老库明文比对；明文比对成功顺手升级成 bcrypt 落库。
   */
  private async checkOwnPassword(password: string): Promise<boolean> {
    const ctxUser = currentUser();
    if (!ctxUser?.userId) return false;
    const pwd = String(password ?? '');
    if (!pwd) return false;
    const row = await this.db.one<any>(
      'SELECT id, password FROM sys_user WHERE id=? AND is_deleted=0 LIMIT 1',
      [ctxUser.userId],
    );
    if (!row) return false;
    const stored = String(row.password || '');
    if (stored.startsWith('$2')) return bcrypt.compare(pwd, stored);
    const ok = stored === pwd;
    // 明文密码留在库里风险大：解锁成功正好是一次真实验证，顺手换成哈希（用户无感）
    if (ok) {
      try {
        const hash = await bcrypt.hash(pwd, 10);
        await this.db.execute('UPDATE sys_user SET password=? WHERE id=?', [hash, row.id]);
      } catch { /* 升级失败不挡解锁 */ }
    }
    return ok;
  }

  /**
   * 锁屏留痕（1.35.0）：本人点「临时离开」或长时间无操作自动锁屏时各记一条。
   * 只记「谁、什么时候、为什么锁的」，不记任何密码内容；解锁成功/失败另记一条，
   * 日志中心按 AUTH 模块就能查到一整天「谁锁了哪台机、锁了多久」。
   */
  async lockScreen(reason?: string) {
    const ctxUser = currentUser();
    const ctx = requestContext.getStore();
    const why = String(reason || '') === 'idle' ? '无操作自动锁屏' : '临时离开（手动锁屏）';
    await this.writeAuthLog(
      ctxUser?.username || '',
      `锁屏：${why}`,
      true,
      { sid: ctx?.sessionId || null, clientId: ctx?.clientId || null },
      { userId: ctxUser?.userId ?? null, realName: ctxUser?.realName ?? null, ip: (ctx as any)?.ip ?? null, storeId: ctxUser?.storeId ?? null },
      '/api/auth/lock',
    );
    return { locked: true };
  }

  /**
   * 锁屏解锁（1.35.0）：校验本人密码，通过就放行，**不重发令牌、不动会话**。
   *
   * 为什么不换令牌：锁屏是「人还在、只是走开一会儿」，令牌还有效，
   * 重新签发会顺带换 sid、还要再走一遍「别处登录」判断，反而容易把人踢出去。
   * 真正过期（24 小时到点 / 被改密作废）时前端走的是重新登录，不是这里。
   *
   * 防暴力：同一账号解锁连错 5 次锁 10 分钟（可信来源不计），
   * 免得有人守着锁屏界面慢慢试密码；锁住后只能「换人登录」。
   */
  async unlockScreen(password: string) {
    const ctxUser = currentUser();
    const ctx = requestContext.getStore();
    const uid = ctxUser?.userId || 0;
    const ip = String((ctx as any)?.ip || '');
    const failKey = `unlock:fail:uid:${uid}`;
    const fails = Number(this.cache.get(failKey) ?? 0);
    if (!this.isTrustedLoginIp(ip) && fails >= 5) {
      throw new BizException(Code.LOGIN_ERROR, '密码错误次数过多，请 10 分钟后再试，或点「换人登录」重新登录');
    }
    if (!String(password || '')) throw new BizException(Code.PARAM_ERROR, '请输入登录密码');
    const ok = await this.checkOwnPassword(String(password || ''));
    if (!ok) {
      if (!this.isTrustedLoginIp(ip)) this.cache.set(failKey, fails + 1, 10 * 60 * 1000);
      await this.writeAuthLog(
        ctxUser?.username || '',
        '锁屏解锁失败：密码错误',
        false,
        { sid: ctx?.sessionId || null, fails: fails + 1 },
        { userId: uid, realName: ctxUser?.realName ?? null, ip: ip || null, storeId: ctxUser?.storeId ?? null },
        '/api/auth/unlock',
      );
      throw new BizException(Code.LOGIN_ERROR, '密码不正确');
    }
    this.cache.delete(failKey);
    await this.writeAuthLog(
      ctxUser?.username || '',
      '锁屏解锁成功',
      true,
      { sid: ctx?.sessionId || null },
      { userId: uid, realName: ctxUser?.realName ?? null, ip: ip || null, storeId: ctxUser?.storeId ?? null },
      '/api/auth/unlock',
    );
    return { unlocked: true };
  }

  async logout() {
    const ctx = requestContext.getStore();
    const uid = ctx?.user?.userId;
    if (uid) {
      await this.db.execute(
        'UPDATE pos_login_log SET logout_at=NOW(), online_minutes=GREATEST(1,TIMESTAMPDIFF(MINUTE, login_at, NOW())) WHERE user_id=? AND logout_at IS NULL ORDER BY id DESC LIMIT 1',
        [uid],
      );
    }
    // 后台网页正常退出：把本会话标成已退出，下次别人登录时不再提示「别处登录」
    if (ctx?.sessionId) {
      try {
        await this.db.execute(
          'UPDATE sys_web_session SET logout_at=NOW() WHERE sid=? AND logout_at IS NULL',
          [ctx.sessionId],
        );
      } catch { /* 会话表不可用不影响退出 */ }
      // 退出即作废这次后台会话：同一个令牌再拿来用一律 401（和「别处改密作废」同一套标记）。
      // 只针对带 sid 的后台会话，收银台令牌没有 sid，退出跟它无关。
      this.cache.set(`ws:dead:${ctx.sessionId}`, 1, 24 * 3600 * 1000);
    }
    // 退出留痕：日志中心能查到这一班是谁退的、从哪儿退的
    if (uid) {
      await this.writeAuthLog(
        ctx?.user?.username || '',
        `退出登录（${ctx?.clientId ? '收银台' : '网页后台'}）`,
        true,
        { sid: ctx?.sessionId || null },
        { userId: uid, realName: ctx?.user?.realName, ip: (ctx as any)?.ip ?? null },
      );
    }
    return null;
  }

  /** 把 User-Agent 翻成收银员看得懂的设备说明：「Windows · Chrome」 */
  private deviceText(ua: any): string {
    const s = String(ua || '');
    if (!s) return '未知设备';
    let os = '其他系统';
    if (/Windows NT 10/.test(s)) os = 'Windows';
    else if (/Windows NT 6\.1/.test(s)) os = 'Win7';
    else if (/Windows/.test(s)) os = 'Windows';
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
  }

  private storeName(storeId: number | null): string {
    return storeId ? `门店${storeId}` : '总部';
  }

  /**
   * 登录相关动作留痕（写日志中心「登录/退出」页签）。
   *
   * 1.24.0 起后台网页「登录成功 / 退出 / 会话过期」都走这里——
   * 以前只在失败时写，成功登录只在 pos_login_log 留一条没有 IP 的记录，
   * 事后查「谁什么时候从哪台设备进了后台」查不出来。
   */
  private async writeAuthLog(
    username: string,
    operation: string,
    success: boolean,
    extra?: any,
    who?: { userId?: number | null; realName?: string | null; ip?: string | null; storeId?: number | null },
    // 1.35.0：锁屏/解锁也走这张表，url 跟着真实接口走，日志中心能分清是登录还是锁屏
    url?: string,
  ) {
    try {
      const ctx = requestContext.getStore();
      await this.db.insert('sys_operation_log', {
        // 1.27.0：以前这里固定写 null，门店账号在日志中心按本店过滤就查不到自己的
        // 后台登录/退出/会话失效记录，看着像「今天根本没登录过」。改成跟着账号的门店走。
        store_id: who?.storeId ?? ((ctx as any)?.storeId || null),
        user_id: who?.userId ?? null,
        module: 'AUTH',
        operation: String(operation).slice(0, 190),
        method: 'POST',
        url: url || '/api/auth/login',
        ip: (who?.ip ?? (ctx as any)?.ip ?? null) || null,
        params: JSON.stringify({ username, realName: who?.realName ?? null, ...(extra || {}) }).slice(0, 60000),
        result: success ? '成功' : '失败',
        success: success ? 1 : 0,
        cost_ms: 0,
        created_at: new Date(),
      });
    } catch { /* 日志失败不影响登录 */ }
  }

  private async loadStoreConfig(storeId: number): Promise<any> {
    const rows = await this.db.query<any[]>(
      'SELECT config_key, config_value FROM sys_config WHERE store_id IN (0, ?)', [storeId],
    );
    const cfg: Record<string, any> = {};
    for (const r of rows) {
      const v = r.config_value;
      cfg[r.config_key] = v === 'true' ? true : v === 'false' ? false : v;
    }
    return {
      // 商户名称（V1.26.1）：客户自己的名字，登录后用于页面标题前段与小票抬头；
      // 读不到就留空，前端标题只显示品牌名。品牌名与版权归米粒，不在这里配。
      // merchant_name 是当前键，system_name 是 1.26.0 的旧键，兜底用。
      merchantName: String(cfg.merchant_name || cfg.system_name || '').trim(),
      autoRounding: cfg.auto_rounding ?? true,      roundingMode: Number(cfg.rounding_mode ?? 0),
      roundingFreeYuan: Number(cfg.rounding_free_yuan ?? 0),
      roundingFreeJiao: Number(cfg.rounding_free_jiao ?? 5),
      roundingFreeFen: Number(cfg.rounding_free_fen ?? 0),
      autoPrintReceipt: cfg.auto_print_receipt ?? true,
      payAsMember: cfg.pay_as_member ?? false,
      offlineEnabled: cfg.offline_pos_enabled ?? true,
      paymentChannels: cfg.payment_channels ?? 'wechat,alipay,cash,card,balance',
      pointsDeductRate: Number(cfg.points_deduct_rate ?? 0.01),
      pointsEarnRate: Number(cfg.points_earn_rate ?? 1),
      // 后台网页无操作自动退出（分钟）：0 = 不自动退出。前端按这个值起空闲计时，
      // 走开忘了退的人到时自动回登录页，避免共用电脑上别人直接接着用他的权限。
      idleLogoutMin: Number(cfg.idle_logout_min ?? 10),
    };
  }
}
