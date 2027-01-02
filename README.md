# 米粒零售管理系统

面向中小超市、便利店、生鲜店的零售管理软件，一套后端配三端收银：后台管理（含 Web 收银台兜底）、Windows 收银台、安卓收银台（另含无人值守的自助大屏版）。

一条命令装完数据库、克隆下来就能跑，不依赖 Java、不依赖 Redis、不依赖外部 SaaS。

- 当前版本：见 `VERSION.txt`
- 技术栈：NestJS 10 + MySQL 5.7 + 原生 Vue 3（CDN，无构建步骤）+ WPF (.NET 8) + Flutter（安卓）
- 版本变更：见 `更新说明.md`（每次发布一个 `## 版本号 | 日期` 小节）

## 仓库里有什么

| 目录 | 说明 |
| --- | --- |
| `backend-nestjs/` | **后台服务 + 后台管理界面**，一个进程全包。`src/` 是 TypeScript 源码，`public/` 是已经能直接访问的页面 |
| `client/零售系统收银台/` | **Windows 收银台**（WPF，.NET 8），源码没有编译产物，需自行 `dotnet build` |
| `client/android-pos/` | **安卓收银台**（Flutter，横竖屏自适应一个包），适配安卓收款机、平板、手机 |
| `client/android-self-service/` | **自助大屏版**（Flutter，竖屏无人值守），独立应用，订单来源记为 `SELF_<设备号>` |
| `database/install-full.sql` | **一站式建库脚本**：建库 + 153 张表 + 干净基础数据，全新机器执行一次即可 |
| `deploy/release/` | 发版工具：打 release 分支、同步备用源、生成可选版本清单 |
| `docs/` | 架构与拆分说明（页面片段、app.js 拆分规则） |
| `tools/` | 传秤、价签打印等配套小工具 |

三端收银源码都在仓库里：Windows（WPF）、安卓收银台（Flutter）、自助大屏（Flutter）。安卓两个工程各有自己的 `README.md`，讲清了构建命令、要填的配置和入库排除项。

仓库**不含**编译产物（`dist/`、`bin/`、`build/`、`.dart_tool/`）、依赖目录（`node_modules/`）、安装包（`.exe`/`.apk`）、以及因人而异的本地路径文件（`android/local.properties`），这些都要自己构建，属于有意为之。

## 五分钟跑起来（Windows）

前置：Node.js 18 以上、MySQL 5.7、可选 .NET 8 SDK（要收银台才需要）。

```powershell
# 1. 建库并导入结构与基础数据（脚本自带建库语句，库名 jsh_pos）
mysql -uroot -p < database\install-full.sql

# 2. 进后端目录，按模板配好连接
cd backend-nestjs
copy .env.example .env
#    改这三项就够：DB_PASSWORD、JWT_SECRET、PORT（默认 54619）
#    JWT_SECRET 用随机串：openssl rand -hex 32

# 3. 装依赖并编译
npm ci                 # 约 3 分钟；只有 package-lock.json 变了才用 npm install
npx tsc -p tsconfig.json

# 4. 起服务
node dist\main.js
```

打开 `http://localhost:54619/`，默认管理员 `admin / 123456`（首次登录请立刻改密码）。

没有商品数据时先造一批演示主数据，建好商品、供应商、库存才能开单：

```powershell
cd backend-nestjs
node scripts\seed-demo-master-data.js
```

要收银台：

```powershell
cd client\零售系统收银台
dotnet build -c Release
# 产物：bin\Release\net8.0-windows\米粒掌柜收银台.exe
```

收银台首次启动必须填服务器 IP、端口、门店编号才能登录，没有内置测试入口。

要安卓收银台或自助大屏（Flutter 3.24.5 起可用，Android `minSdk 21`，覆盖安卓 5.0 以上）：

```bash
cd client/android-pos        # 换 client/android-self-service 就是自助大屏
flutter pub get
flutter build apk --release
# 产物：build\app\outputs\flutter-apk\app-release.apk  用 adb install -r 装到设备
```

**两个安卓目录名必须保持纯 ASCII，不要挪到带中文的路径下**：Windows 上 Gradle 会直接拒绝非 ASCII 项目路径（`Your project path contains non-ASCII characters`），aapt 处理中文路径也容易出错。想改中文名就在文档里写，目录名别动。

两个安卓应用的服务器地址都在应用内填：安卓收银台在「设置」页，自助端在首启初始化向导里。没填通不进去，也不带内置测试数据。
release 构建目前用 debug 签名出包（方便自测），正式分发前请自建 keystore，改法见各自 `README.md`。

## 装到 Linux 服务器

`新机部署指南.md` 是实测过的完整流程（MySQL 版本、目录、systemd、Nginx 反代、健康检查、回滚）。`部署说明.md` 是 1.0 时代的历史文档，端口和表数已经过时，只在查老表结构时参考。

## 数据库

| 文件 | 用途 |
| --- | --- |
| `database/install-full.sql` | **新装只用这个**。153 张表，含所有历史增量，无演示门店与演示数据 |
| `database/install.sql` | 历史脚本（81 张表 + 临沂演示数据），只用于对比老结构，**不要拿去装新机** |
| `database/upgrade-*.sql` | 老库逐版本升级用；新装不需要，也不该手工按顺序跑 |

老库升级走后台「系统升级」，由升级器按顺序执行 SQL 并做健康检查，手工跑容易重复列报错。

## 发版与升级源

四源互为备份，后台检测到主源故障会自动往下切换：

| 源 | 地址 | 说明 |
| --- | --- | --- |
| CNB（主源） | `https://cnb.cool/qiaobc/bldpos` | 完整 git 历史只在这里 |
| Gitee（备） | `https://gitee.com/qiao-baochun/milipos` | 镜像 main 与 release |
| GitHub（备） | `https://github.com/qiaobc/milipos` | 公开镜像，只放当前版本单提交快照，不带历史 |
| 阿里云 Codeup（备） | `https://milinet-cn-hangzhou.devops.aliyuncs.com/codeup/milipos` | 专属版，服务器用 git clone 取包 |

发版流程与踩坑见 `deploy/release/README.md`。一键升级那一下永远由使用方在后台自己点。

## 约定

- 页面改造只能改 `backend-nestjs/public/views/*.html` 片段，再跑 `node tools/build-html.js` 重建，不要直接改 `public/index.html`
- 前端脚本只能改 `backend-nestjs/frontend/app` 片段，`node tools/build-app.js` 后再 `node tools/split-app.js --check` 校验逐字节一致
- 数据库增量一律新增 `database/upgrade-<版本>-<主题>.sql`，不做破坏性改动

## 许可证

尚未指定开源许可证，正式对外分发前需补充 `LICENSE` 文件。在此之前，代码可读可学，商用授权请联系作者。
