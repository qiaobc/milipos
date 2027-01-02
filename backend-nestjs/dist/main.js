"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
require("reflect-metadata");
const path_1 = require("path");
const fs_1 = require("fs");
const core_1 = require("@nestjs/core");
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const app_module_1 = require("./app.module");
const cache_1 = require("./infra/cache");
const db_1 = require("./infra/db");
const cors_allow_1 = require("./common/cors-allow");
function sendGz(res, gzPath) {
    const stat = require('fs').statSync(gzPath);
    const etag = '"' + stat.size.toString(16) + '-' + stat.mtimeMs.toString(16) + '"';
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-cache');
    if (res.req && res.req.headers['if-none-match'] === etag) {
        res.statusCode = 304;
        return res.end();
    }
    res.setHeader('Content-Length', stat.size);
    (0, fs_1.createReadStream)(gzPath).on('error', () => res.end()).pipe(res);
}
async function bootstrap() {
    const app = await core_1.NestFactory.create(app_module_1.AppModule, { rawBody: true });
    app.use((req, res, next) => {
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
    app.useBodyParser('json', { limit: '20mb' });
    app.useBodyParser('urlencoded', { extended: true, limit: '20mb' });
    const RL_WINDOW = 60 * 1000;
    const rlHits = new Map();
    const rlRules = [
        { re: /\/auth\/login$/, group: 'login', max: 30 },
        { re: /^\/api\/upload/, group: 'upload', max: 60 },
        { re: /export/i, group: 'export', max: 30 },
        { re: /import/i, group: 'import', max: 30 },
        { re: /^\/api\/refunds?(\/|$)/, group: 'refund', max: 120 },
        { re: /^\/api\/member\/timescard/, group: 'timescard', max: 120 },
    ];
    const rlAllow = (key, max) => {
        const now = Date.now();
        const b = rlHits.get(key);
        if (!b || now - b.ts > RL_WINDOW) {
            rlHits.set(key, { n: 1, ts: now });
            return true;
        }
        b.n += 1;
        return b.n <= max;
    };
    app.use((req, res, next) => {
        const p = String(req.path || '');
        if (!p.startsWith('/api/'))
            return next();
        const rule = rlRules.find((r) => r.re.test(p));
        if (!rule)
            return next();
        const realIp = String(req.headers['x-real-ip'] || '').trim();
        const xffRaw = String(req.headers['x-forwarded-for'] || '');
        const xffLast = xffRaw.split(',').map((s) => s.trim()).filter(Boolean).pop() || '';
        const ip = (realIp || xffLast || String(req.socket?.remoteAddress || '')).replace(/^::ffff:/, '');
        if (rlAllow(rule.group + ':' + ip, rule.max))
            return next();
        res.status(429);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({
            code: 1000, message: '请求过于频繁，请稍后再试', msg: '请求过于频繁，请稍后再试',
            data: null, timestamp: Date.now(),
        }));
    });
    const MAX_PAGE_SIZE = 500;
    app.use((req, _res, next) => {
        if (req.method !== 'GET')
            return next();
        const p = String(req.path || '');
        if (/\.(png|jpe?g|gif|svg|webp|ico|zip|exe|pdf)$/i.test(p) || /export/i.test(p))
            return next();
        const q = req.query;
        if (q && typeof q === 'object') {
            for (const k of ['size', 'pageSize', 'page_size']) {
                if (q[k] === undefined)
                    continue;
                const n = Number(q[k]);
                if (!Number.isFinite(n) || n <= 0)
                    continue;
                if (n > MAX_PAGE_SIZE)
                    q[k] = String(MAX_PAGE_SIZE);
            }
        }
        next();
    });
    const SLOW_MS = Number(process.env.SLOW_LOG_MS || 800) || 800;
    const slowLogger = new common_1.Logger('SlowRequest');
    let seq = 0;
    app.use((req, res, next) => {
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
    const publicDir = (0, path_1.join)(__dirname, '..', 'public');
    app.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD')
            return next();
        if (!String(req.headers['accept-encoding'] || '').includes('gzip'))
            return next();
        let rel = decodeURIComponent(String(req.path || '')).replace(/^\/+/, '');
        if (rel === '' || rel === 'admin' || rel === 'admin/')
            rel = 'index.html';
        if (!/\.(js|css|html|svg|json)$/i.test(rel))
            return next();
        const segs = rel.split('/');
        if (segs.some((s) => !s || s === '.' || s === '..'))
            return next();
        const gz = (0, path_1.join)(publicDir, ...segs) + '.gz';
        if (!(0, fs_1.existsSync)(gz))
            return next();
        try {
            const src = (0, path_1.join)(publicDir, ...segs);
            if ((0, fs_1.existsSync)(src) && (0, fs_1.statSync)(src).mtimeMs > (0, fs_1.statSync)(gz).mtimeMs)
                return next();
        }
        catch (e) {
            return next();
        }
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
        if (type.startsWith('text/html'))
            res.setHeader('Cache-Control', 'no-store, must-revalidate');
        sendGz(res, gz);
    });
    app.useStaticAssets(publicDir, {
        index: false,
        setHeaders: (res, filePath) => {
            if (/\.html$/i.test(filePath))
                res.setHeader('Cache-Control', 'no-store, must-revalidate');
        },
    });
    const uploadsDir = (0, path_1.join)(__dirname, '..', 'uploads');
    (0, fs_1.mkdirSync)(uploadsDir, { recursive: true });
    app.useStaticAssets(uploadsDir, { prefix: '/uploads', index: false, maxAge: '7d' });
    const express = app.getHttpAdapter().getInstance();
    const sendAdminPage = (_req, res) => {
        res.setHeader('Cache-Control', 'no-store, must-revalidate');
        return res.sendFile((0, path_1.join)(publicDir, 'index.html'));
    };
    express.get('/', sendAdminPage);
    express.get('/admin', sendAdminPage);
    const sendPosPage = (_req, res) => {
        res.setHeader('Cache-Control', 'no-store, must-revalidate');
        return res.sendFile((0, path_1.join)(publicDir, 'index.html'));
    };
    express.get('/pos', sendPosPage);
    express.get('/pos/', sendPosPage);
    const sendMobilePage = (_req, res) => {
        res.setHeader('Cache-Control', 'no-store, must-revalidate');
        return res.sendFile((0, path_1.join)(publicDir, 'm', 'index.html'));
    };
    express.get('/m', sendMobilePage);
    express.get('/m/', sendMobilePage);
    const sendCustomerPage = (_req, res) => {
        res.setHeader('Cache-Control', 'no-store, must-revalidate');
        return res.sendFile((0, path_1.join)(publicDir, 'c', 'index.html'));
    };
    express.get('/c', sendCustomerPage);
    express.get('/c/', sendCustomerPage);
    app.setGlobalPrefix('api', {
        exclude: ['', '/', 'admin', 'admin/*', 'pos', 'pos/*', 'index.html', 'favicon.ico', 'vendor/*', 'm', 'm/*', 'c', 'c/*'],
    });
    const corsDb = app.get(db_1.DbService);
    app.enableCors({
        origin: (origin, cb) => {
            (0, cors_allow_1.isOriginAllowed)(corsDb, origin)
                .then((ok) => cb(null, ok))
                .catch(() => cb(null, !origin));
        },
        credentials: true,
        exposedHeaders: ['X-Refresh-Token', 'X-Session-End'],
    });
    if (process.env.ENABLE_API_DOC === '1') {
        const config = new swagger_1.DocumentBuilder()
            .setTitle('零售收银系统 API')
            .setDescription('Win exe 收银台对接接口 · NestJS 轻量版')
            .setVersion('0.1.0')
            .addBearerAuth()
            .build();
        const document = swagger_1.SwaggerModule.createDocument(app, config);
        swagger_1.SwaggerModule.setup('api/doc', app, document, { customSiteTitle: '收银系统接口文档' });
    }
    const cache = app.get(cache_1.CacheService);
    setInterval(() => cache.cleanup(), 5 * 60 * 1000).unref();
    setInterval(() => {
        const now = Date.now();
        for (const [k, v] of rlHits)
            if (now - v.ts > RL_WINDOW)
                rlHits.delete(k);
    }, 5 * 60 * 1000).unref();
    const port = Number(process.env.PORT || 54619);
    const host = String(process.env.HOST || '0.0.0.0').trim() || '0.0.0.0';
    await app.listen(port, host);
    try {
        const { migrateChannelSecrets } = require('./common/secret-migrate');
        await migrateChannelSecrets(app.get(db_1.DbService));
    }
    catch (e) {
        console.warn('[jsh-pos] 密码换钥迁移跳过：' + (e?.message || e));
    }
    console.log(`[jsh-pos] 服务已启动: http://localhost:${port}/api`);
    console.log(`[jsh-pos] 接口文档: http://localhost:${port}/api/doc`);
}
bootstrap();
//# sourceMappingURL=main.js.map