import { DbService } from '../infra/db';

/**
 * 浏览器跨域白名单（V1.25.0 改成后台可配）。
 *
 * 为什么不再写死在 main.ts 里：
 *   以前允许来源固定在代码里的两个公网 IP，换机器、加域名、临时用别的端口访问，
 *   都得改代码重新发版。现在挪到「设置中心 → 系统设置 → 访问与安全」，
 *   存在 sys_config 的 corsOrigins 里，保存后 10 秒内（含立即标记失效）就生效。
 *
 * 兼容老部署：环境变量 CORS_ORIGINS 仍然有效，且与后台配置取并集，谁配都不会丢。
 * 无 Origin 头的请求（curl、Windows/安卓客户端直连、短信/图文外链）一律放行 —— 收银台不发 Origin，不能被拦。
 */

/**
 * 后台留空时使用的内置默认：只放本机开发地址，不写死任何公网 IP。
 *
 * 以前这里内置了两台服务器的 IP，等于把「某台机器」固化进代码：
 * 客户把系统装到自己的 IP/域名上、或者我们换机，白名单就不认了。
 * 现在公网来源一律由「设置中心 → 系统设置 → 访问与安全」或 .env 的 CORS_ORIGINS 配，
 * 同源访问（后台页面、收银台、安卓客户端直连）本来就不需要白名单，不受影响。
 */
export const CORS_DEFAULT_ORIGINS = [
  'http://127.0.0.1:54619',
  'http://localhost:54619',
  'http://127.0.0.1',
  'http://localhost',
];

const CONFIG_KEY = 'corsOrigins';
const TTL_MS = 10 * 1000;

let cache: { list: string[]; ts: number; loaded: boolean } = { list: [], ts: 0, loaded: false };

/** 拆分配置值：换行 / 逗号 / 分号 / 空格都当分隔符，顺手去掉尾部斜杠 */
export function parseOrigins(raw: any): string[] {
  return String(raw ?? '')
    .split(/[\s,;，；]+/)
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

/**
 * 来源匹配：先精确比对，再按通配比对。
 * `*` 只在本段内匹配（不跨 /），常见写法：
 *   http://1.2.3.4:*       任意端口
 *   https://*.example.com  任意子域
 */
export function matchOrigin(origin: string, list: string[]): boolean {
  const o = String(origin || '').trim().replace(/\/+$/, '');
  if (!o) return false;
  for (const raw of list || []) {
    const rule = String(raw || '').trim().replace(/\/+$/, '');
    if (!rule) continue;
    if (rule === o) return true;
    if (!rule.includes('*')) continue;
    const pattern = rule
      .split('*')
      .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('[^/]*');
    try {
      if (new RegExp(`^${pattern}$`, 'i').test(o)) return true;
    } catch {
      /* 单条规则写错不影响其它规则 */
    }
  }
  return false;
}

/** 后台保存白名单后调用，让下一次请求立刻重新读库，不用等 TTL */
export function markCorsDirty(): void {
  cache.ts = 0;
  cache.loaded = false;
}

/** 当前生效的白名单（后台配置 > 内置默认，环境变量追加） */
export async function resolveOrigins(db: DbService): Promise<string[]> {
  const now = Date.now();
  if (cache.loaded && now - cache.ts < TTL_MS) return cache.list;

  let list: string[] = [];
  try {
    const row = await db.one<any>(
      'SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=? LIMIT 1',
      [CONFIG_KEY],
    );
    list = parseOrigins(row?.config_value);
  } catch {
    /* 库还没就绪（首次安装/迁移中）不报错，退回默认，等 TTL 后重试 */
    list = [];
  }
  if (!list.length) list = CORS_DEFAULT_ORIGINS.slice();

  const env = parseOrigins(process.env.CORS_ORIGINS);
  env.forEach((e) => {
    if (!list.includes(e)) list.push(e);
  });

  cache = { list, ts: now, loaded: true };
  return list;
}

/** CORS 判定：无 Origin（客户端直连/服务端调用）直接放行，其它按白名单 */
export async function isOriginAllowed(db: DbService, origin: string): Promise<boolean> {
  if (!origin || origin === 'null') return true;
  const list = await resolveOrigins(db);
  return matchOrigin(origin, list);
}

/** 从请求头里取「当前这次访问真正的来源」，用于保存白名单时防锁死校验 */
export function originOfRequest(req: any): string {
  const origin = String(req?.headers?.origin || '').trim();
  if (origin && origin !== 'null') return origin;
  const ref = String(req?.headers?.referer || '').trim();
  if (ref) {
    try {
      const u = new URL(ref);
      return `${u.protocol}//${u.host}`;
    } catch {
      /* 畸形 referer 忽略 */
    }
  }
  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim();
  if (!host) return '';
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim() || (req?.secure ? 'https' : 'http');
  return `${proto}://${host}`;
}
