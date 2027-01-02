/**
 * 开放接口的标记装饰器。
 *
 * 用途有两个，缺一不可：
 *   1. 让 PermGuard 认出「这是开放接口」，走签名/应用身份，而不是员工权限码；
 *      没有这个标记，全局 PermGuard 会按「未声明 @RequirePerm 的写接口」告警甚至在
 *      PERM_STRICT=1 时直接拒绝，第三方永远调不通。
 *   2. 声明这个接口需要应用被授予哪个能力（scope），例如 product.read；
 *      一个应用只授权了 stock.read 时，调商品接口要能明确拒绝，而不是靠页面记住。
 *
 * 关键表：能力清单存在 open_app.scopes（逗号分隔），见 open.service.ts。
 */
import { SetMetadata } from '@nestjs/common';

/** PermGuard 用的元数据键：命中就放行（真正的校验由 OpenGuard 完成） */
export const OPEN_API_KEY = 'OPEN_API';

/** 接口上声明的能力码元数据键：OpenGuard 用它比对该应用的 scopes */
export const OPEN_SCOPE_KEY = 'OPEN_SCOPE';

/**
 * 「门店由报文体里的门店编码决定」的元数据键。
 * 外卖收单是 POST，门店写在 body.storeCode 里（平台按我们给的门店编码推单），
 * 不会带 ?storeId= —— 不标这个的话，授权了多家的应用会被 resolveStore 以
 * 「请用 storeId 指明门店」挡在门口，收单永远进不来。
 * 标了之后 Guard 跳过 query 门店解析，由 takeaway.service 按 storeCode 找店并校验授权范围。
 */
export const OPEN_STORE_BODY_KEY = 'OPEN_STORE_BODY';

/** 门店从报文体取：跳过 query 门店口径校验（授权范围仍由拿到 storeCode 的业务代码校验） */
export const OpenStoreFromBody = () => SetMetadata(OPEN_STORE_BODY_KEY, true);

/** 带报文（POST）的开放接口需要哪些员工侧权限码 —— 只有被授予 order.write 的应用才拿到 */
export const OPEN_WRITE_PERMS = ['pos:sell', 'pos:price', 'pos:price:below-cost', 'pos:discount'];

/**
 * 标记一个接口属于开放接口。
 * @param scope 这个接口需要的能力码（如 'product.read'）；不传表示登录应用即可调用
 */
export const OpenApi = (scope?: string) => (target: any, key?: any, descriptor?: any) => {
  SetMetadata(OPEN_API_KEY, true)(target, key, descriptor);
  if (scope) SetMetadata(OPEN_SCOPE_KEY, scope)(target, key, descriptor);
  return descriptor;
};
