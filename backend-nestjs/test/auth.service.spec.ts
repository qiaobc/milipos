import * as bcrypt from 'bcryptjs';
import { AuthService } from '../src/auth/auth.service';
import { BizException, Code } from '../src/common/result';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';
import { requestContext } from '../src/common/context';

function setup(userOverrides: any = {}) {
  const password = '123456';
  const user = {
    id: 1002, username: '1002', real_name: '店长', phone: '13800138000',
    password: '$2a$10$abcdefghijklmnopqrstuv', status: 1, store_id: 1,
    user_type: 2, is_deleted: 0,
    ...userOverrides,
  };
  const db = new FakeDb().seed('sys_user', [user]).seed('sys_config', [{ store_id: 0, config_key: 'auto_rounding', config_value: 'true' }]);
  const store = new Map<string, any>();
  const cache = {
    get: jest.fn((k: string) => store.get(k)),
    set: jest.fn((k: string, v: any) => store.set(k, v)),
    delete: jest.fn((k: string) => store.delete(k)),
  };
  const jwt = { signAsync: jest.fn(async (payload: any, opts?: any) => `JWT:${opts?.expiresIn || '24h'}:${payload.uid}`) };
  const authCtx = {
    load: jest.fn(async (): Promise<any> => ({
      tokenVersion: 1, roles: [], permCodes: ['pos:sell'], isSuper: false,
      limits: { maxDiscountRate: 0, maxPriceChangeRate: 0, allowBelowCost: false },
    })),
  };
  const authContextService: any = {};
  const svc = new AuthService(db as any, jwt as any, cache as any, authContextService);
  (svc as any).authCtx = authCtx;
  return { db, svc, cache, jwt, authCtx, user, password };
}

/**
 * 登录失败计数现在按「来源」两个维度：
 *   login:fail:pair:<账号小写>|<IP>  同一 IP 对同一账号 10 分钟错 5 次
 *   login:fail:ip:<IP>               同一 IP 10 分钟累计错 20 次
 * 并且「可信来源」（本机回环、TRUSTED_LOGIN_IPS）不计数，
 * 所以用例必须把 ip 放进请求上下文，否则 reqIp 为空会被当成可信来源直接跳过。
 */
function withIp(ip: string, fn: () => Promise<any>) {
  return requestContext.run({ user: makeUser(), storeId: 1, ip }, fn);
}

describe('AuthService · 登录安全', () => {
  test('连续密码错误 5 次后锁定，不再查库', async () => {
    const { svc, cache } = setup();
    cache.set('login:fail:pair:1002|10.9.9.9', 5);
    await expect(withIp('10.9.9.9', () => svc.login('1002', 'wrong', 'POS-01')))
      .rejects.toMatchObject({ code: Code.LOGIN_ERROR, message: /次数过多/ });
  });

  test('账号不存在 / 密码错误累加失败次数并写审计日志', async () => {
    const { db, svc, cache } = setup();
    await expect(withIp('203.0.113.7', () => svc.login('ghost', '123456')))
      .rejects.toThrow(/账号或密码错误/);
    expect(cache.get('login:fail:pair:ghost|203.0.113.7')).toBe(1);
    expect(cache.get('login:fail:ip:203.0.113.7')).toBe(1);
    expect(db.rows('sys_operation_log')[0].result).toBe('失败');

    const hash = await bcrypt.hash('123456', 4);
    const s2 = setup({ password: hash });
    await expect(withIp('203.0.113.8', () => s2.svc.login('1002', 'wrong')))
      .rejects.toThrow(/账号或密码错误/);
    expect(s2.cache.get('login:fail:pair:1002|203.0.113.8')).toBe(1);
  });

  test('明文初始密码登录成功后自动升级为 BCrypt', async () => {
    const { db, svc, jwt } = setup({ password: '123456' });
    const r = await withUser(makeUser(), () => svc.login('1002', '123456', 'POS-01'));
    expect(r.token).toBe('JWT:30d:1002');
    expect(db.rows('sys_user')[0].password.startsWith('$2')).toBe(true);
    expect(await bcrypt.compare('123456', db.rows('sys_user')[0].password)).toBe(true);
    expect(jwt.signAsync).toHaveBeenCalledWith(expect.objectContaining({ uid: 1002 }), { expiresIn: '30d' });
  });

  test('BCrypt 密码登录成功，失败计数清零', async () => {
    const hash = await bcrypt.hash('123456', 4);
    const { svc, cache } = setup({ password: hash });
    cache.set('login:fail:pair:1002|203.0.113.9', 3);
    const r = await withIp('203.0.113.9', () => svc.login('1002', '123456', 'POS-01'));
    expect(r.userId).toBe(1002);
    expect(cache.get('login:fail:pair:1002|203.0.113.9')).toBeUndefined();
  });

  test('账号被禁用返回 2002', async () => {
    const hash = await bcrypt.hash('123456', 4);
    const { svc } = setup({ status: 0, password: hash });
    await expect(withUser(makeUser(), () => svc.login('1002', '123456', 'POS-01')))
      .rejects.toMatchObject({ code: Code.FORBIDDEN, message: /账号已禁用/ });
  });

  test('手机号绑定多个账号拒绝登录；单一绑定可登录', async () => {
    const hash = await bcrypt.hash('123456', 4);
    const { db, svc } = setup({ password: hash });
    db.seed('sys_user', [
      ...db.rows('sys_user'),
      { id: 1003, username: 'other', phone: '13800138000', password: hash, status: 1, store_id: 1, user_type: 2, is_deleted: 0 },
    ]);
    await expect(withUser(makeUser(), () => svc.login('13800138000', '123456', 'POS-01')))
      .rejects.toThrow(/绑定了多个账号/);
    db.rows('sys_user').pop();
    await expect(withUser(makeUser(), () => svc.login('13800138000', '123456', 'POS-01')))
      .resolves.toMatchObject({ userId: 1002 });
  });

  test('Web 登录检测到其他在线会话时先返回 needConfirm，确认后签发令牌', async () => {
    const hash = await bcrypt.hash('123456', 4);
    const { db, svc } = setup({ password: hash });
    db.on(/SELECT ip, ua, login_at FROM sys_web_session/, async () => [
      { ip: '10.0.0.5', ua: 'Chrome', login_at: new Date() },
    ]);
    // 后台网页靠显式来源头 X-Client: web-admin 判定（不带头且没有 UA 时按收银台处理，避免误踢营业中的收银机）
    const web = { webHeader: true };
    const first = await withUser(makeUser(), () => svc.login('1002', '123456', undefined, undefined, web));
    expect(first).toMatchObject({ needConfirm: true, username: '1002' });
    const second = await withUser(makeUser(), () => svc.login('1002', '123456', undefined, true, web));
    expect(second.token).toMatch(/^JWT:24h:/);
  });

  test('收银台登录不触发 Web 会话确认，直接发放 30 天令牌', async () => {
    const hash = await bcrypt.hash('123456', 4);
    const { svc } = setup({ password: hash });
    const r = await withUser(makeUser(), () => svc.login('1002', '123456', 'POS-01'));
    expect(r.token).toBe('JWT:30d:1002');
    expect(r.permissions).toContain('pos:sell');
  });
});
