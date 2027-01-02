// P2-2 配套：以前全靠代码里的「默认 jsh_pos」兜着，.env 其实没被读取。
// 现在 DB_NAME 改成必填，这里显式加载 .env，本地与服务器都以 .env / systemd 环境变量为准。
import 'dotenv/config';
import 'reflect-metadata';
import { join } from 'path';
import { createReadStream, existsSync, mkdirSync, statSync } from 'fs';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { CacheService } from './infra/cache';
import { DbService } from './infra/db';
import { isOriginAllowed } from './common/cors-allow';

/** 下发预压缩文件，带 ETag 与 304 协商，没改动时浏览器直接用本地缓存 */
function sendGz(res: any, gzPath: string) {
  const stat = require('fs').statSync(gzPath);
  const etag = '"' + stat.size.toString(16) + '-' + stat.mtimeMs.toString(16) + '"';
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'no-cache');
  if (res.req && res.req.headers['if-none-match'] === etag) {
    res.statusCode = 304;
    return res.end();
  }
  res.setHeader('Content-Length', stat.size);
  createReadStream(gzPath).on('error', () => res.end()).pipe(res);
}

async function bootstrap() {
  // rawBody: 开放接口的 POST（外卖收单）要按「原始报文摘要」验签，
  // 解析后的 req.body 再序列化字段顺序会变、空格也会变，签名必然对不上，所以必须留原始 buffer。
  // 只是多存一份 buffer，JSON 解析行为不变，其它接口不受影响。
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });

  // 安全响应头（V1.11.2）：后台/收银页、接口、静态资源统一加。
  // CSP 只收窄「谁能嵌我们、能不能加载插件对象」，不限制脚本与接口，避免把现有页面搞坏。
  // HSTS 只在确实是 https 时下发，纯 http 环境下发了也没用，还会让浏览器记住「必须 https」。
  app.use((req: any, res: any, next: any) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'self'; base-uri 'self'; object-src 'none'");
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
    if (req.secure || proto.includes('https')) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // 导入 CSV 走 JSON 提交，几千行商品会超过 express 默认 100kb，放宽到 20mb
  // 坑：这里不能用 app.use(json(...)) 手工挂 express 解析器——它排在 Nest 自带的解析器之前，
  // 先吃掉报文体并把 req._body 置 true，Nest 的解析器就直接跳过，rawBody 永远拿不到，
  // 外卖收单 POST 验签会一直报「需要先开启原始报文保留」。useBodyParser 会带上 rawBody 保留逻辑。
  app.useBodyParser('json', { limit: '20mb' });
  app.useBodyParser('urlencoded', { extended: true, limit: '20mb' });

  // 敏感接口限流（V1.10.1）：只拦"高频刷"的入口，收银台结算/查商品等主链路完全不受影响。
  // 按 IP 计数，1 分钟窗口。登录、上传、导入导出、退款、发卡这几类被脚本刷的代价最大。
  const RL_WINDOW = 60 * 1000;
  const rlHits = new Map<string, { n: number; ts: number }>();
  const rlRules: Array<{ re: RegExp; group: string; max: number }> = [
    { re: /\/auth\/login$/, group: 'login', max: 30 },
    { re: /^\/api\/upload/, group: 'upload', max: 60 },
    { re: /export/i, group: 'export', max: 30 },
    { re: /import/i, group: 'import', max: 30 },
    { re: /^\/api\/refunds?(\/|$)/, group: 'refund', max: 120 },
    { re: /^\/api\/member\/timescard/, group: 'timescard', max: 120 },
  ];
  const rlAllow = (key: string, max: number) => {
    const now = Date.now();
    const b = rlHits.get(key);
    if (!b || now - b.ts > RL_WINDOW) {
      rlHits.set(key, { n: 1, ts: now });
      return true;
    }
    b.n += 1;
    return b.n <= max;
  };
  app.use((req: any, res: any, next: any) => {
    const p = String(req.path || '');
    if (!p.startsWith('/api/')) return next();
    const rule = rlRules.find((r) => r.re.test(p));
    if (!rule) return next();
    // 取真实 IP：nginx 的 X-Real-IP 优先（客户端伪造不了），XFF 只取最后一段（代理追加的真 IP），
    // 不能取第一段——那是调用方自己填的，换个 XFF 就能绕过限流。
    const realIp = String(req.headers['x-real-ip'] || '').trim();
    const xffRaw = String(req.headers['x-forwarded-for'] || '');
    const xffLast = xffRaw.split(',').map((s: string) => s.trim()).filter(Boolean).pop() || '';
    const ip = (realIp || xffLast || String(req.socket?.remoteAddress || '')).replace(/^::ffff:/, '');
    if (rlAllow(rule.group + ':' + ip, rule.max)) return next();
    res.status(429);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({
      code: 1000, message: '请求过于频繁，请稍后再试', msg: '请求过于频繁，请稍后再试',
      data: null, timestamp: Date.now(),
    }));
  });

  // 分页参数统一限幅：外部传 size=100000 也不能一次拉全表（V1.10.1）
  // 排除图片路径（?size=640 是二维码尺寸参数）与导出接口（导出要全量）
  const MAX_PAGE_SIZE = 500;
  app.use((req: any, _res: any, next: any) => {
    if (req.method !== 'GET') return next();
    const p = String(req.path || '');
    if (/\.(png|jpe?g|gif|svg|webp|ico|zip|exe|pdf)$/i.test(p) || /export/i.test(p)) return next();
    const q = req.query;
    if (q && typeof q === 'object') {
      for (const k of ['size', 'pageSize', 'page_size']) {
        if (q[k] === undefined) continue;
        const n = Number(q[k]);
        if (!Number.isFinite(n) || n <= 0) continue;
        if (n > MAX_PAGE_SIZE) q[k] = String(MAX_PAGE_SIZE);
      }
    }
    next();
  });

  // ---- 慢请求与请求号（P1 可观测性）-------------------------------------------
  // 解决什么：现场说「页面点了没反应 / 卡半天」，过去只能靠人猜是前端还是数据库。
  // 现在每个请求都带一个 X-Request-Id 回给前端，慢请求（默认 ≥800ms）和 5xx 才落 warn 日志，
  // 日志里有 方法+路径+耗时+状态码+请求号，能直接对上用户报的那一次操作。
  // 阈值故意不低：收银台结算轮询、小票下载本来就是重请求，阈值太低会把日志打满。
  // 可用环境变量 SLOW_LOG_MS 覆盖（老服务器性能弱时可调到 1500）。
  const SLOW_MS = Number(process.env.SLOW_LOG_MS || 800) || 800;
  const slowLogger = new Logger('SlowRequest');
  let seq = 0;
  app.use((req: any, res: any, next: any) => {
    // 请求号：时间戳后 6 位 + 进程内自增，够区分同秒并发，也不用引入 uuid 依赖
    const rid = (Date.now() % 1e6).toString(36) + '-' + (++seq % 100000).toString(36);
    const startedAt = Date.now();
    req.requestId = rid;
    res.setHeader('X-Request-Id', rid);
    res.on('finish', () => {
      const ms = Date.now() - startedAt;
      const status = Number(res.statusCode) || 0;
      if (ms >= SLOW_MS || status >= 500) {
        slowLogger.warn(`${req.method} ${req.originalUrl || req.url} ${status} ${ms}ms rid=${rid}`);
      }
    });
    next();
  });

  // 管理后台静态页面（/admin 及根路径），与 API 共用同一端口
  const publicDir = join(__dirname, '..', 'public');

  // 预压缩静态资源：构建时生成同名 .gz，这里直接下发，体积约降 80%
  // （index.html 413KB→68KB、app.js 437KB→110KB，刷新打开快很多）
  app.use((req: any, res: any, next: any) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (!String(req.headers['accept-encoding'] || '').includes('gzip')) return next();
    let rel = decodeURIComponent(String(req.path || '')).replace(/^\/+/, '');
    if (rel === '' || rel === 'admin' || rel === 'admin/') rel = 'index.html';
    if (!/\.(js|css|html|svg|json)$/i.test(rel)) return next();
    // 路径穿越防护：含 .. / 空段的一律不接管，交给静态服务的正常 404
    const segs = rel.split('/');
    if (segs.some((s) => !s || s === '.' || s === '..')) return next();
    const gz = join(publicDir, ...segs) + '.gz';
    if (!existsSync(gz)) return next();
    // 源文件比 .gz 新（改完忘了重新压缩）时，宁可发未压缩的，也不能发旧页面
    try {
      const src = join(publicDir, ...segs);
      if (existsSync(src) && statSync(src).mtimeMs > statSync(gz).mtimeMs) return next();
    } catch (e) { return next(); }
    const type = /\.js$/i.test(rel)
      ? 'application/javascript; charset=utf-8'
      : /\.css$/i.test(rel)
        ? 'text/css; charset=utf-8'
        : /\.svg$/i.test(rel)
          ? 'image/svg+xml'
          : /\.json$/i.test(rel)
            ? 'application/json; charset=utf-8'
            : 'text/html; charset=utf-8';
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Type', type);
    res.setHeader('Vary', 'Accept-Encoding');
    if (type.startsWith('text/html')) res.setHeader('Cache-Control', 'no-store, must-revalidate');
    sendGz(res, gz);
  });

  // HTML 一律不缓存：门店浏览器 / 收银机常驻页面，改版后必须立刻拿到新页面
  app.useStaticAssets(publicDir, {
    index: false,
    setHeaders: (res: any, filePath: string) => {
      if (/\.html$/i.test(filePath)) res.setHeader('Cache-Control', 'no-store, must-revalidate');
    },
  });
  // 供应商证照等上传文件（uploads/supplier/<编码>/...），与 public 分开，方便单独备份
  const uploadsDir = join(__dirname, '..', 'uploads');
  mkdirSync(uploadsDir, { recursive: true });
  app.useStaticAssets(uploadsDir, { prefix: '/uploads', index: false, maxAge: '7d' });
  // express.static 的 index:false 不会自动响应目录根，显式注册首页路由
  const express = app.getHttpAdapter().getInstance();
  const sendAdminPage = (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store, must-revalidate');
    return res.sendFile(join(publicDir, 'index.html'));
  };
  express.get('/', sendAdminPage);
  express.get('/admin', sendAdminPage);
  // 独立收银页（/pos）：同一份 index.html，前端识别路径后只渲染收银台，
  // 登录 / 退出重登都停在这个地址，收银端可以直接把它设成开机页
  const sendPosPage = (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store, must-revalidate');
    return res.sendFile(join(publicDir, 'index.html'));
  };
  express.get('/pos', sendPosPage);
  express.get('/pos/', sendPosPage);
  // 手机工作台（/m）：独立单页，看板 + 收货/退货/调价/会员
  const sendMobilePage = (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store, must-revalidate');
    return res.sendFile(join(publicDir, 'm', 'index.html'));
  };
  express.get('/m', sendMobilePage);
  express.get('/m/', sendMobilePage);
  // 顾客手机端（/c）：扫码即开，会员中心 / 券包 / 积分兑券 / 签到，独立单页
  const sendCustomerPage = (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store, must-revalidate');
    return res.sendFile(join(publicDir, 'c', 'index.html'));
  };
  express.get('/c', sendCustomerPage);
  express.get('/c/', sendCustomerPage);
  app.setGlobalPrefix('api', {
    exclude: ['', '/', 'admin', 'admin/*', 'pos', 'pos/*', 'index.html', 'favicon.ico', 'vendor/*', 'm', 'm/*', 'c', 'c/*'],
  });
  // CORS 白名单（V1.25.0）：从前写死两个 IP，换机器/换域名都得改代码发版；
  // 现在改到「设置中心 → 系统设置 → 访问与安全」维护，存 sys_config.corsOrigins，
  // 后台保存后立即生效（markCorsDirty，不用重启）。环境变量 CORS_ORIGINS 仍兼容，与后台配置取并集。
  // 支持通配：http://1.2.3.4:*、https://*.example.com。
  // 无 Origin 头的请求（curl、Windows/安卓客户端直连、图文消息外链）一律放行，不影响收银台。
  const corsDb = app.get(DbService);
  app.enableCors({
    origin: (origin: string, cb: (err: Error | null, allow?: boolean) => void) => {
      isOriginAllowed(corsDb, origin)
        .then((ok) => cb(null, ok))
        .catch(() => cb(null, !origin));
    },
    credentials: true,
    exposedHeaders: ['X-Refresh-Token', 'X-Session-End'],
  });

  // Swagger 接口文档：默认关闭，只有显式设置 ENABLE_API_DOC=1 才挂载。
  // 以前公网直接暴露 /api/doc 且无鉴权，等于把全部接口清单和参数交给外部。
  if (process.env.ENABLE_API_DOC === '1') {
    const config = new DocumentBuilder()
      .setTitle('零售收银系统 API')
      .setDescription('Win exe 收银台对接接口 · NestJS 轻量版')
      .setVersion('0.1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/doc', app, document, { customSiteTitle: '收银系统接口文档' });
  }

  // 定时清理内存缓存过期项，防止长运行内存增长
  const cache = app.get(CacheService);
  setInterval(() => cache.cleanup(), 5 * 60 * 1000).unref();
  // 顺手清理限流桶，长期运行不涨内存
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of rlHits) if (now - v.ts > RL_WINDOW) rlHits.delete(k);
  }, 5 * 60 * 1000).unref();

  // 兜底端口跟产品默认一致（54619，.env 的 PORT 是权威来源）。
  // 以前兜底写 8080 是开发机习惯，漏配 PORT 时会跑到一个客户防火墙没开的端口上。
  const port = Number(process.env.PORT || 54619);
  // 监听地址可配（V1.15.2 安全加固）：服务器上由 nginx 反代到本机，.env 里配 HOST=127.0.0.1
  // 后端口子就不再直接暴露在公网，外部无法绕过 nginx 伪造 X-Real-IP。不配则保持 0.0.0.0 兼容旧部署。
  const host = String(process.env.HOST || '0.0.0.0').trim() || '0.0.0.0';
  await app.listen(port, host);
  // 配了 JSH_SECRET_KEY 时，把用内置常量加密的历史密码迁到新密钥（幂等，没配就跳过）
  try {
    const { migrateChannelSecrets } = require('./common/secret-migrate');
    await migrateChannelSecrets(app.get(DbService));
  } catch (e: any) {
    console.warn('[jsh-pos] 密码换钥迁移跳过：' + (e?.message || e));
  }
  console.log(`[jsh-pos] 服务已启动: http://localhost:${port}/api`);
  console.log(`[jsh-pos] 接口文档: http://localhost:${port}/api/doc`);
}
bootstrap();
