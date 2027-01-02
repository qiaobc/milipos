/**
 * 开放接口守卫单测。
 * 用内存假应用 + 假上下文跑，不连数据库、不启 Nest：验的是「判定顺序与拒绝口径」本身。
 * 覆盖：缺头 / 应用不存在 / 停用 / 白名单 / 时间窗 / 签名 / 重放 / 能力 / 门店口径 / 上下文注入。
 */
import { OpenGuard } from '../src/modules/open/open.guard';
import { OpenAppRow } from '../src/modules/open/open.service';
import { requestContext, currentStoreId, storeScopeIds, assertStoreAccess } from '../src/common/context';
import { OPEN_SCOPE_KEY, OPEN_STORE_BODY_KEY, OPEN_WRITE_PERMS } from '../src/modules/open/open.decorator';
import { signRequest } from '../src/modules/open/open-sign.util';

const SECRET = 's3cret-for-test-1234567890';
const PATH = '/api/open/v1/products?page=1';

/**
 * 造一个应用登记行（默认：启用、无白名单、无授权门店=全部、无能力限制）。
 * ratePerSec / rowsPerHour 是 1.44.0 加的三层限流字段，0 表示「关掉该项」——
 * 本用例只验判定顺序，不验限流数值，所以固定给 0（漏给会因类型必填而整套编译失败）。
 */
function appOf(over: Partial<OpenAppRow> = {}): OpenAppRow {
  return {
    id: 1, appId: 'opl_test0001', appName: '测试应用', secretEnc: 'enc',
    stores: '', scopes: '', notifyUrl: '', ipWhitelist: '', ratePerMin: 120,
    ratePerSec: 0, rowsPerHour: 0,
    status: 1, remark: '', lastUsedAt: null, createdAt: '', ...over,
  };
}

/** 假 service：只实现守卫用到的方法，别的不用假装。
 * 1.44.0 起守卫调的是 checkRate(app, 'read'|'write')（三层限流合并成一个入口），
 * 原来的 hitRateLimit 已经不在了，这里跟着改；opts.rate=true 表示「这次就被限流」。
 */
function svcOf(app: OpenAppRow | null, opts: { rate?: boolean; scope?: string } = {}) {
  const used = new Set<string>();
  const logs: any[] = [];
  const svc: any = {
    findApp: async () => app,
    secretOf: () => SECRET,
    checkRate: (_app: OpenAppRow, _bucket: 'read' | 'write') =>
      opts.rate ? '超出该应用每分钟 120 次的调用上限' : null,
    useNonce: (_appId: string, nonce: string) => {
      if (used.has(nonce)) return false;
      used.add(nonce);
      return true;
    },
    touchLastUsed: () => undefined,
    writeLog: async (e: any) => { logs.push(e); },
  };
  return { svc, logs };
}

/** 假 Reflector：只回答真被问到的键。
 * 注意不能一律 return true：守卫还会问 OPEN_STORE_BODY_KEY（外卖收单那种「门店写在 body 里」的接口），
 * 一律 true 的话所有用例都被当成 body 取店，门店口径整段被跳过，断言会集体飘。
 */
function reflectorOf(scope: string, storeFromBody = false) {
  return {
    getAllAndOverride: (key: string) => {
      if (key === OPEN_SCOPE_KEY) return scope;
      if (key === OPEN_STORE_BODY_KEY) return storeFromBody;
      return true;
    },
  } as any;
}

/** 假 ExecutionContext */
function ctxOf(req: any) {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => () => undefined,
    getClass: () => class {},
  } as any;
}

/** 造一个签名齐全的请求 */
function reqOf(over: any = {}) {
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = over.nonce || 'nonce-abcdef-123456';
  const sign = over.sign || signRequest(SECRET, 'GET', PATH, ts, nonce);
  // 先铺默认值，再让 over 覆盖标量字段，最后单独合并 headers：
  // 如果把 ...over 放在 headers 后面，over.headers 会把合并好的头整体替换掉，
  // 结果就是「看起来改了 ts，其实四个头全丢了」，断言会变成 1001 而不是预期码。
  return {
    ...over,
    method: 'GET',
    originalUrl: PATH,
    query: { ...(over.query || {}) },
    ip: '1.2.3.4',
    headers: {
      'x-open-app': 'opl_test0001',
      'x-open-ts': ts,
      'x-open-nonce': nonce,
      'x-open-sign': sign,
      ...(over.headers || {}),
    },
  };
}

/** 在请求上下文里跑（生产环境由 AuthMiddleware 建，测试里自己建） */
async function run<T>(fn: () => Promise<T>): Promise<T> {
  return requestContext.run({ ip: '1.2.3.4', ua: 'jest' }, fn);
}

/** 断言抛出的业务码 */
async function expectCode(fn: () => Promise<any>, code: number) {
  await expect(fn()).rejects.toMatchObject({ code });
}

describe('开放接口守卫：拒绝口径', () => {
  it('缺签名头 → 1001', async () => {
    const { svc } = svcOf(appOf());
    const guard = new OpenGuard(reflectorOf(''), svc);
    const req = reqOf();
    req.headers = {} as any;
    await run(() => expectCode(() => guard.canActivate(ctxOf(req)), 1001));
  });

  it('应用不存在 → 2001', async () => {
    const { svc } = svcOf(null);
    const guard = new OpenGuard(reflectorOf(''), svc);
    await run(() => expectCode(() => guard.canActivate(ctxOf(reqOf())), 2001));
  });

  it('应用已停用 → 2002', async () => {
    const { svc } = svcOf(appOf({ status: 0 }));
    const guard = new OpenGuard(reflectorOf(''), svc);
    await run(() => expectCode(() => guard.canActivate(ctxOf(reqOf())), 2002));
  });

  it('来源 IP 不在白名单 → 2002；在白名单则继续', async () => {
    const { svc } = svcOf(appOf({ ipWhitelist: '9.9.9.9' }));
    const guard = new OpenGuard(reflectorOf(''), svc);
    await run(() => expectCode(() => guard.canActivate(ctxOf(reqOf())), 2002));

    const ok = svcOf(appOf({ ipWhitelist: '1.2.3.*' }));
    const guard2 = new OpenGuard(reflectorOf(''), ok.svc);
    await run(async () => { await expect(guard2.canActivate(ctxOf(reqOf()))).resolves.toBe(true); });
  });

  it('时间戳超出 5 分钟 → 9003', async () => {
    const ts = String(Math.floor(Date.now() / 1000) - 600);
    const nonce = 'old-nonce-1';
    const sign = signRequest(SECRET, 'GET', PATH, ts, nonce);
    const req = reqOf({ headers: { 'x-open-ts': ts, 'x-open-nonce': nonce, 'x-open-sign': sign } });
    const { svc } = svcOf(appOf());
    const guard = new OpenGuard(reflectorOf(''), svc);
    await run(() => expectCode(() => guard.canActivate(ctxOf(req)), 9003));
  });

  it('签名错 → 9003', async () => {
    const req = reqOf({ sign: 'f'.repeat(64) });
    const { svc } = svcOf(appOf());
    const guard = new OpenGuard(reflectorOf(''), svc);
    await run(() => expectCode(() => guard.canActivate(ctxOf(req)), 9003));
  });

  it('同一个 nonce 第二次 → 9003（防重放）', async () => {
    const nonce = 'replay-nonce-1';
    const { svc } = svcOf(appOf());
    const guard = new OpenGuard(reflectorOf(''), svc);
    await run(async () => {
      await expect(guard.canActivate(ctxOf(reqOf({ nonce })))).resolves.toBe(true);
      // 第二次换成新签名（时间戳可能变）也不行：nonce 已经用掉了
      await expectCode(() => guard.canActivate(ctxOf(reqOf({ nonce }))), 9003);
    });
  });

  it('能力不足 → 2002（只授权 stock.read 却调商品接口）', async () => {
    const { svc } = svcOf(appOf({ scopes: 'stock.read' }));
    const guard = new OpenGuard(reflectorOf('product.read'), svc);
    await run(() => expectCode(() => guard.canActivate(ctxOf(reqOf())), 2002));
  });

  it('超出限流 → 2004（留痕记 429，方便对接方退避）', async () => {
    // Code.RATE_LIMITED 在 common/result.ts 里是 2004，不是 2002（2002 是 FORBIDDEN）。
    // 这条原来按 2002 断言，守卫换了限流实现后一直红着。
    const { svc, logs } = svcOf(appOf(), { rate: true });
    const guard = new OpenGuard(reflectorOf(''), svc);
    await run(() => expectCode(() => guard.canActivate(ctxOf(reqOf())), 2004));
    expect(logs[0].httpStatus).toBe(429);
  });

  it('授权多家门店但不带 storeId → 1001；带授权门店则通过', async () => {
    const { svc } = svcOf(appOf({ stores: '1,2' }));
    const guard = new OpenGuard(reflectorOf(''), svc);
    await run(() => expectCode(() => guard.canActivate(ctxOf(reqOf())), 1001));

    const { svc: svc2 } = svcOf(appOf({ stores: '1,2' }));
    const guard2 = new OpenGuard(reflectorOf(''), svc2);
    await run(async () => {
      const req = reqOf({ query: { storeId: '2' } });
      await expect(guard2.canActivate(ctxOf(req))).resolves.toBe(true);
    });
  });
});

describe('开放接口守卫：上下文注入', () => {
  it('只授权 1 家：不带 storeId 也落在这家，越权门店被 assertStoreAccess 挡住', async () => {
    const { svc } = svcOf(appOf({ stores: '1' }));
    const guard = new OpenGuard(reflectorOf(''), svc);
    await run(async () => {
      await expect(guard.canActivate(ctxOf(reqOf()))).resolves.toBe(true);
      expect(currentStoreId()).toBe(1);
      expect(storeScopeIds()).toEqual([1]);
      // 业务 service 里的门店校验照常生效：查 2 号店直接 403
      expect(() => assertStoreAccess(2)).toThrow();
      expect(() => assertStoreAccess(1)).not.toThrow();
    });
  });

  it('未授权门店（全部）：不带 storeId 是全部视角，storeId=0', async () => {
    const { svc } = svcOf(appOf());
    const guard = new OpenGuard(reflectorOf(''), svc);
    await run(async () => {
      await expect(guard.canActivate(ctxOf(reqOf()))).resolves.toBe(true);
      expect(currentStoreId()).toBe(0);
      expect(storeScopeIds()).toBeNull();
    });
  });

  it('注入的身份：只读应用无员工权限码，外卖收单应用才带那四个码', async () => {
    // 1.44.x 起守卫只给「被授予 order.write（外卖收单）」的对接身份发四个开单相关权限码，
    // 其余一律空——因为 order.create 内部要 requirePerm 校验开单/改价/低于成本价/打折。
    // scopes 为空表示「全部能力」，也算含 order.write，所以这条用例显式写只读能力。
    const readOnly = svcOf(appOf({ stores: '1', scopes: 'product.read,stock.read' }));
    const guard = new OpenGuard(reflectorOf(''), readOnly.svc);
    await run(async () => {
      await guard.canActivate(ctxOf(reqOf()));
      const user = requestContext.getStore()!.user!;
      expect(user.isSuper).toBe(false);
      expect(user.permCodes).toEqual([]);
      expect(user.isHeadquarters).toBe(true);
      // 成本价屏蔽：产品 vo 认这个清单
      expect(user.hidePrices).toContain('cost');
      expect(user.dataScope).toBe(3);
    });
  });

  it('注入的身份：被授予 order.write 的应用才带四个开单权限码，限额也放开', async () => {
    const writeSvc = svcOf(appOf({ stores: '1', scopes: 'order.write,product.read' }));
    const guard = new OpenGuard(reflectorOf(''), writeSvc.svc);
    await run(async () => {
      await guard.canActivate(ctxOf(reqOf()));
      const user = requestContext.getStore()!.user!;
      expect(user.permCodes).toEqual(OPEN_WRITE_PERMS);
      // 外卖平台定价，所以改价不设卡、允许低于成本、不校验最低折扣
      expect(user.limits.allowBelowCost).toBe(true);
      expect(user.limits.maxPriceChangeRate).toBe(100);
      expect(user.limits.maxDiscountRate).toBe(0);
    });
  });

  it('失败也写一条调用留痕（含业务码）', async () => {
    const { svc, logs } = svcOf(appOf());
    const guard = new OpenGuard(reflectorOf(''), svc);
    await run(async () => {
      const req = reqOf({ sign: 'f'.repeat(64) });
      await expectCode(() => guard.canActivate(ctxOf(req)), 9003);
      // writeLog 在 finally 里发起，等一个微任务轮次让它落地
      await new Promise((r) => setImmediate(r));
      expect(logs.length).toBe(1);
      expect(logs[0].bizCode).toBe(9003);
      expect(logs[0].appId).toBe('opl_test0001');
    });
  });
});
