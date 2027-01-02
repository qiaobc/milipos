# 米粒零售 · 后台服务与后台界面（NestJS）

> 一个 Node.js 进程同时提供 REST 接口和后台管理页面，面向低配服务器（1 核 2G 可跑）。
> 早期的 Spring Boot 版已经不在本仓库，文中不再引用它的路径。

## 为什么用 NestJS 而不是 Java

| 原方案（已弃用） | 现在 | 收益 |
| --- | --- | --- |
| JVM，常驻内存高 | Node.js 单进程 | 内存占用显著降低，1 核 2G 能跑 |
| Redis（缓存 / 锁 / 单号序号） | 进程内 `src/infra/cache.ts`（Map + TTL） | 少装一个服务，少一份内存 |
| MyBatis-Plus | 轻量 mysql2 数据层 `src/infra/db.ts` | 依赖少、启动快、SQL 可读 |

单实例部署下进程内缓存与锁完全够用。要上多实例时，把 `cache.ts` 换成 Redis 实现即可，接口不用动。

## 环境与启动

```powershell
# 前置：Node.js 18 以上（实测 22）、MySQL 5.7
npm ci                        # 按 package-lock.json 精确安装，约 3 分钟
copy .env.example .env        # 至少改 DB_PASSWORD、JWT_SECRET、PORT
npx tsc -p tsconfig.json      # 编译到 dist\
node dist\main.js
```

- 后台地址：`http://localhost:54619/`（端口取 `.env` 的 `PORT`）
- 接口文档：`http://localhost:54619/api/doc`，默认关闭，`ENABLE_API_DOC=1` 才开（长期开着等于把全部接口暴露给外人）
- 健康检查：`GET /api/health`
- 默认账号：`admin / 123456`，首次登录后请立刻改

`.env.example` 里每一项都有中文注释，升级源、支付通道、CORS、会话有效期都在里面，按需填写即可。**令牌类配置不要写进仓库**。

## 数据库

新装的库直接导仓库根目录的全量脚本，它自带建库语句、153 张表和干净的基础数据（用户、角色、权限、付款方式、打印模板、会员等级、单位、主仓等）：

```powershell
mysql -uroot -p < ..\database\install-full.sql
```

- 老库升级不要手工跑 SQL，走后台「系统升级」或服务启动时的自迁移，升级器会按序执行并做健康检查
- 全量脚本由 `tools\build-install-full.ps1` 从开发库导出并自检，**不要手改**
- 新加表结构一律写 `..\database\upgrade-<版本>-<主题>.sql`，只做新增，不做破坏性改动

## 目录结构

```
src/
├─ main.ts                 入口：全局 /api 前缀、静态页、Swagger 开关
├─ app.module.ts           总模块装配
├─ auth/                   登录、JWT 守卫、权限声明、门店上下文
├─ common/                 统一响应、错误码、异常过滤器、请求上下文
├─ infra/                  mysql2 连接池与事务、进程内缓存、单号生成
└─ modules/                46 个业务模块，见下
public/
├─ views/                  165 个页面片段（后台各页面的源码）
├─ vendor/                 app.js / style.css 等构建产物
└─ index.html              由片段拼出来的成品页
frontend/app/              前端脚本源码片段（拼成 vendor/app.js）
tools/                     构建、体检、数据脚本
```

业务模块（46 个）包含：`product` 商品、`member` 会员、`member-compat` 会员兼容、`points` 积分、`timescard` 次卡、`coupon` 优惠券、`gift-card` 礼品卡、`prize` 抽奖、`promotion` 促销、`price` 调价、`order` 开单、`payment` 支付、`refund` 退款、`shift` 交班、`supply` 采购与库存、`distribution` 配送、`wholesale` 批发、`settlement` 结算、`fin` 财务、`report` 报表、`analysis` 决策分析、`dashboard` 概览、`organization` 组织与门店、`customer` 客户、`custom-field` 自定义字段、`print-template` 打印模板、`receipt-template` 小票模板、`receipt-review` 小票复核、`sync` 离线单同步、`pos-compat` 收银台兼容层、`fusion-pos` 融合收银、`open` 对外接口、`upgrade` 系统升级、`setup` 首次初始化、`system` / `settings` 系统设置、`data-io` 导入导出、`upload` 上传、`archive` 归档、`doc-flow` 单据流、`process` 流程、`product-status` 商品状态、`product-transfer` 商品转供应商、`taimi` / `bizscope` 第三方对接。

## 改页面和改前端脚本的规矩

后台页面不是整张 HTML，而是片段拼装，改错地方下次发布会把改动冲掉：

- 页面：改 `public/views/*.html` → `node tools\build-html.js` 重建 `public/index.html`
- 脚本：改 `frontend/app/*` 片段 → `node tools\build-app.js` → `node tools\split-app.js --check` 校验逐字节一致
- **不要**直接改 `public/index.html`、**不要**手改 `public/vendor/app.js`、**不要**跑 `split-html.js`（那是反向工具，会把片段覆盖掉）

前端静态资源带缓存串 `?v=<产品版本>.<构建号>`，改前端必须抬串，一次发布只用一个串。

## 测试与体检

```powershell
npm run typecheck             # 类型检查
npm run test:routes           # 全部路由跑一遍（基线在 test\routes.json）
npm run test:smoke            # 冒烟
```

## 收银台对接

Windows 收银台（`..\client\零售系统收银台`）通过 `/api/pos/*` 兼容层取数，安卓端走同一套接口。改这些接口时注意保持字段与返回结构不变，否则已装出去的收银台会跟着坏。
