/**
 * 开放接口守卫：把「应用身份」换成「一次请求的只读上下文」。
 *
 * 一次请求的完整校验顺序（顺序是有讲究的，别随手调换）：
 *   1. 四件套是否齐全            —— 缺头直接 1001，省掉后面的库查询；
 *   2. 应用是否存在、是否启用    —— 不存在 2001、已停用 2002；
 *   3. IP 白名单                —— 先挡来源不明的调用，再算签名（省 CPU）；
 *   4. 三层限流                  —— 挡在签名前面，防止有人拿错密钥暴力试签；
 *                                  每分钟总量 / 秒级令牌桶 / 每小时取数行数（1.44.0 加的后两层）
 *   5. 时间窗（±5 分钟）          —— 过期请求即使签名对也不收；
 *   6. HMAC 签名                —— 用解密出来的 app_secret 校验，常量时间比较；
 *   7. nonce 防重放              —— 同一个 nonce 在时间窗内只放一次；
 *   8. 能力范围（scope）          —— 该应用没被授予这个能力就拒绝；
 *   9. 门店口径                  —— 按 open_app.stores 落定本次查询门店（resolveStore）；
 *  10. 注入上下文               —— 伪装成「只读的对接身份」交给业务 service。
 *
 * 为什么第 10 步是「注入上下文」而不是「另写一套查询」：
 * 商品 / 库存 / 订单 / 会员 / 门店这五张查询已经在各自 service 里写好了门店权限校验，
 * 再抄一遍等于养两套口径，迟早对不上。这里只把身份塞进 requestContext，
 * 让 currentStoreId / storeScopeIds / assertStoreAccess 照常工作 —— 一行都没改它们。
 *
 * 关键表：open_app（读应用与授权范围）、open_call_log（每次调用写一条，含失败）。
 */
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { BizException, Code } from '../../common/result';
import { requestContext, LoginUser } from '../../common/context';
import { OpenService, OpenAppRow } from './open.service';
import { OPEN_SCOPE_KEY, OPEN_STORE_BODY_KEY, OPEN_WRITE_PERMS } from './open.decorator';
import {
  readOpenHeaders, checkTs, verifySign, ipAllowed, parseStoreList, parseScopeList,
  scopeAllows, resolveStore, clientIpOf, signedPathOf, sha256Hex,
  OPEN_NONCE_TTL_MS, EMPTY_BODY_SHA256,
} from './open-sign.util';

/** 把报文变成用于签名的原始字符串；无报文（GET）返回空串 */
function rawBodyOf(req: any): string {
  // main.ts 建应用时已开 rawBody:true，POST 能从 req.rawBody 拿到原始 buffer。
  // 万一哪天被改掉，这里必须明确报错：静默按解析后的 body 重算摘要，会让第三方
  // 每单都验签失败、逐个字段排查半天。
  const raw = req?.rawBody;
  if (raw && Buffer.isBuffer(raw)) return raw.toString('utf8');
  const body = req?.body;
  const empty = body == null || (typeof body === 'object' && !Array.isArray(body) && !Object.keys(body).length);
  if (empty) return '';
  throw new BizException(Code.PARAM_ERROR, '该开放接口只接受无报文请求；带报文的接口需要先开启原始报文保留');
}

@Injectable()
export class OpenGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly service: OpenService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req: any = ctx.switchToHttp().getRequest();
    const started = Date.now();
    const method = String(req?.method || 'GET').toUpperCase();
    const path = signedPathOf(req);
    const queryText = String(req?.originalUrl || '').split('?')[1] || '';
    const ip = clientIpOf(req);
    const headers = readOpenHeaders(req?.headers || {});
    const needScope = this.reflector.getAllAndOverride<string>(OPEN_SCOPE_KEY, [ctx.getHandler(), ctx.getClass()]) || '';

    let bizCode = 0;
    let httpStatus = 200;
    let bodyHash = EMPTY_BODY_SHA256;
    try {
      if (!headers.appId || !headers.ts || !headers.nonce || !headers.sign) {
        throw new BizException(Code.PARAM_ERROR, '缺少签名请求头：X-Open-App / X-Open-Ts / X-Open-Nonce / X-Open-Sign');
      }
      const app: OpenAppRow | null = await this.service.findApp(headers.appId);
      if (!app) throw new BizException(Code.UNAUTHORIZED, '应用不存在或已被删除');
      if (Number(app.status) !== 1) throw new BizException(Code.FORBIDDEN, '该应用已停用');
      if (!ipAllowed(ip, app.ipWhitelist)) {
        throw new BizException(Code.FORBIDDEN, `来源 IP ${ip || '未知'} 不在该应用的白名单内`);
      }
      // 1.44.0 起限流分三层（每分钟总量 / 秒级令牌桶 / 每小时取数行数），
      // 并且分「读」「写」两个桶：外卖收单单独计数，免得平台推单高峰被同应用的查询吃掉额度。
      const rateErr = this.service.checkRate(app, needScope === 'order.write' ? 'write' : 'read');
      if (rateErr) throw new BizException(Code.RATE_LIMITED, rateErr);
      const tsCheck = checkTs(headers.ts);
      if (!tsCheck.ok) throw new BizException(Code.SIGN_ERROR, tsCheck.reason);
      const rawBody = rawBodyOf(req);
      bodyHash = rawBody ? sha256Hex(rawBody) : EMPTY_BODY_SHA256;
      const okSign = verifySign(this.service.secretOf(app), method, path, headers.ts, headers.nonce, rawBody, headers.sign);
      if (!okSign) throw new BizException(Code.SIGN_ERROR, '签名校验失败（请按 方法/路径/时间戳/随机串/报文摘要 的顺序拼串后 HMAC-SHA256）');
      if (!this.service.useNonce(app.appId, headers.nonce, OPEN_NONCE_TTL_MS)) {
        throw new BizException(Code.SIGN_ERROR, '该 nonce 在 5 分钟内已被使用（防重放）');
      }
      const scopes = parseScopeList(app.scopes);
      if (needScope && !scopeAllows(scopes, needScope)) {
        throw new BizException(Code.FORBIDDEN, `该应用未被授予「${needScope}」能力`);
      }
      const appStores = parseStoreList(app.stores);
      // 外卖收单这类「门店写在 body 里」的接口跳过 query 门店口径，
      // 由业务代码按 storeCode 找店后自己校验授权范围（见 OpenStoreFromBody 注释）
      const storeFromBody = this.reflector.getAllAndOverride<boolean>(OPEN_STORE_BODY_KEY, [ctx.getHandler(), ctx.getClass()]) === true;
      const resolved = storeFromBody
        ? { ok: true, storeId: 0, code: 0, message: '' }
        : resolveStore(appStores, Number(req?.query?.storeId));
      if (!resolved.ok) throw new BizException(resolved.code, resolved.message);

      this.injectContext(app, appStores, resolved.storeId, scopes);
      this.service.touchLastUsed(app.appId);
      return true;
    } catch (e: any) {
      bizCode = Number(e?.code) || Code.SYSTEM_ERROR;
      // 业务异常的 HTTP 状态恒为 200（系统全局约定，见 all-exceptions.filter），
      // 这里只是把「真实回给调用方的状态码」记进留痕，方便对接方和我们自己对账。
      // 被限流记 429：对接方按 429 退避重试是行业惯例，比 403 更好识别。
      httpStatus = bizCode === Code.UNAUTHORIZED ? 401
        : bizCode === Code.FORBIDDEN ? 403
          : bizCode === Code.RATE_LIMITED ? 429
            : 200;
      throw e;
    } finally {
      // 审计不阻塞响应：写库失败只记服务日志（writeLog 内部已兜底），绝不反过来把请求打挂
      this.service.writeLog({
        appId: headers.appId,
        method,
        path,
        query: queryText,
        bodyHash,
        bizCode,
        httpStatus,
        costMs: Date.now() - started,
        ip,
      });
    }
  }

  /**
   * 注入对接身份：一个进程内对象，不落库、不发员工账号、进不了 /api/* 的员工权限体系。
   *   isHeadquarters=true   → 走「总部可用 X-Store-Id 指定门店」那条分支，门店由授权范围决定；
   *   storeId=null          → 不给任何固定门店，一切以 store.storeId（本次落定门店）为准；
   *   dataScope=3 + scopeStoreIds=授权门店 → storeScopeIds() 返回授权门店，越权查询会被
   *                                          assertStoreAccess 挡下（403 文案沿用原有那句）；
   *   授权门店为空时 dataScope=1          → storeScopeIds() 返回 null（不限制）= 授权全部门店。
   * permCodes 默认留空：开放接口不认员工权限码，能不能调只看 open_app.scopes。
   * 例外是被授予 order.write（外卖收单）的应用：落单要走 order.create，它内部会 requirePerm
   * 校验「开单 / 改价 / 低于成本价 / 打折」四个码，不给就会被限价规则整单拒掉。
   * 这一步只是把码发给这个进程内的对接身份，员工账号体系一个字段都没动。
   */
  private injectContext(app: OpenAppRow, appStores: number[], storeId: number, scopes: string[]) {
    const store = requestContext.getStore();
    if (!store) {
      // AuthMiddleware 是 forRoutes('*')，正常不会缺；真缺了说明中间件顺序被人改过，直接报错别硬撑
      throw new BizException(Code.SYSTEM_ERROR, '请求上下文缺失，请检查鉴权中间件是否被调整');
    }
    // 外卖单的价格由平台定（比门店售价高或低都正常），所以限额要放开：
    // maxPriceChangeRate=100 表示改价幅度不设卡；maxDiscountRate=0 表示不校验最低折扣（0 是"不启用校验"的既有语义）；
    // allowBelowCost=true 表示平台补贴后的低价单可以过。
    const canWrite = scopeAllows(scopes, 'order.write');
    const fakeUser: LoginUser = {
      userId: 0,
      username: `open:${app.appId}`,
      realName: app.appName || app.appId,
      storeId: null,
      userType: 3,
      isHeadquarters: true,
      roles: [],
      permCodes: canWrite ? [...OPEN_WRITE_PERMS] : [],
      isSuper: false,
      limits: canWrite
        ? { maxDiscountRate: 0, maxPriceChangeRate: 100, allowBelowCost: true }
        : { maxDiscountRate: 100, maxPriceChangeRate: 0, allowBelowCost: false },
      // 成本价属于内部经营数据：第三方（美团/抖音/连接器）一律看不到。
      // product.vo() 已经认这个清单（product.service.ts 的 hideCost 判断），
      // 这里置上就等于全站按「屏蔽成本价」口径返回，不需要在开放接口里另写一套裁剪。
      hidePrices: ['cost'],
      dataScope: appStores.length ? 3 : 1,
      scopeStoreIds: appStores.length ? appStores : undefined,
    };
    store.user = fakeUser;
    store.storeId = Number(storeId) > 0 ? Number(storeId) : 0;
    // 设备标识带上应用 id：万一以后要按来源统计接口调用，日志里就能看出是谁
    store.clientId = `OPEN_${app.appId}`;
  }
}
