# 代码质量与 `index.html` 瘦身汇报

> 排查范围：`D:\零售系统-V1.0.0\` 有效代码（git 跟踪 559 个源码文件，10.22 MB），忽略截图、缓存、`node_modules`、`dist`、`coverage`、升级包与备份目录。
> 数据快照：2026-12-25 17:44–17:46（期间检测到外部构建进程在重写前端产物，`index.html` 在 892–914 KB 间波动，下列数字以 17:46 快照为准）。

---

## 一、结论摘要（先看这 4 条）

1. **「快一兆」的文件是 `backend-nestjs/public/index.html`：913.8 KB / 12,997 行**。其中 **79 个业务页面 + 74 个弹窗 = 824 KB / 11,748 行，占 90.2%**，是纯粹的「所有业务模板一次性塞进单文件」。
2. **它本来就有拆分工具链**：`tools/split-html.js` + `tools/build-html.js`，12-24 还做过一次拆分并校验逐字节一致，产物被归档到 `_archive_20261224/public-views/`（249 个文件）。**后来又合回了单文件**，目前 `public/views` 不存在。恢复这条工作流是成本最低、风险最小的方案。
3. **现在传输比实际需要大 4 倍多**：`index.html.gz` 只有 **162.1 KB（压缩率 82.3%）**，但 `.gz` 时间戳（16:55）比源文件（17:46）旧，按 `gzip-static.js` 的机制服务端会**回落到未压缩版下发**。同理 `app.js`、`style.css` 的 `.gz` 也已过期。跑一次 `node tools/gzip-static.js` 即可把首屏三个主资源的传输量从 **2.15 MB 降到约 462 KB（-78.5%）**——这是零代码改动的立竿见影收益。
4. **只需要源码层拆分，运行时层本来就没问题（原 P2 判断已更正）**：页面模板写的是 `<section v-if="pageTabsOn.xxx" v-show="page==='xxx'">`，而 `pageTabsOn` 只在标签页被打开时置真、关标签时 `delete`，所以**没打开的页面根本不挂载 DOM**，`v-show` 只在「已打开的标签」之间切显示。
   2026-12-25 晚实测（沙箱 54621、headless Chrome、真实接口数据）：首屏 DOM **513 个节点 / 仅 1 个 `<section>`**；首屏到启动遮罩消失 **917 ms**（DCL 194 ms，app.js 传输 223 KB + style.css 79 KB）；首次打开一个业务页 **37–145 ms**；切回已打开页面 **27–85 ms**。
   结论：所谓「72 个页面全部常驻 DOM、首屏模板 824 KB」不成立，**P2 懒挂载没有收益，不做**。

> **本次已实际落地 P0 + P1**（17:47 构建稳定后执行）：
> - `index.html` 已拆为 **79 个页面片段 + 74 个弹窗片段 = 153 个文件**，骨架 `public/page.tpl.html` 仅 **74 KB**；
> - `build-html.js` 重建后的 `index.html` 与拆分前 **SHA256 完全一致**（`a7efa55409872be0cd33f501c798dadb2b3431abeb651e0e52394b69715c24d6`），老内核 `?.` / `??` 语法检查通过，**运行时零变化**；
> - 已预压缩 161 个静态文件（4,214 KB → 984 KB），过期 `.gz` 归零，首屏三件套传输量降至约 462 KB。

---

## 二、`index.html` 解剖：体积都花在哪

| 构成 | 数量 | 体积 | 行数 | 占比 |
|---|---:|---:|---:|---:|
| `<section>` 业务页面 | 79 个 | 470.9 KB | 6,738 行 | 51.5% |
| `div.modal-mask` 弹窗 | 74 个 | 353.1 KB | 5,010 行 | 38.6% |
| `<head>` 内联 `<style>` | 1 块 | 24.8 KB | 360 行 | 2.7% |
| `<script>` 内联（主题初始化 + 启动引导） | 2 块 | 7.1 KB | 152 行 | 0.8% |
| 登录页 / 主框架 / 侧栏 / 标签栏 / 注释空行 | — | ~58 KB | ~737 行 | 6.4% |
| **合计** | — | **913.8 KB** | **12,997 行** | 100% |

**最大的 10 个业务页面**：

| 页面 key | 业务域 | 体积 | 行数 | 行号 |
|---|---|---:|---:|---|
| `processOrders` | 加工单 | 27.4 KB | 398 | L4861–5258 |
| `pos` | 前台收银 | 25.5 KB | 318 | L1441–1758 |
| `taimiLog` | 太米积分台账 | 21.2 KB | 289 | L7185–7473 |
| `dashboard` | 首页看板 | 17.8 KB | 256 | L838–1093 |
| `receiptTemplates` | 小票模板 | 17.1 KB | 237 | L6341–6577 |
| `inventory` | 库存查询 | 15.5 KB | 244 | L3646–3889 |
| `initSetting` | 初始化配置 | 14.7 KB | 225 | L2509–2733 |
| `orders` | 订单管理 | 12.3 KB | 186 | L1761–1946 |
| `products` | 商品档案 | 11.5 KB | 156 | L2351–2506 |
| `memberRecharge` | 会员充值 | 11.3 KB | 170 | L3422–3591 |

**最大的 5 个弹窗**：

| 弹窗 key | 业务域 | 体积 | 行数 | 行号 |
|---|---|---:|---:|---|
| `productModal` | 商品新增/编辑 | 43.6 KB | 570 | L11223–11792 |
| `receiptModal` | 小票模板编辑 | 18.0 KB | 230 | L10574–10803 |
| `retModal` | 退货单编辑 | 14.8 KB | 196 | L10807–11002 |
| `userModal` | 用户编辑 | 11.8 KB | 190 | L9895–10084 |
| `memberModal` | 会员编辑 | 11.8 KB | 147 | L8067–8213 |

**重复内容**：去掉空白与短标签后，重复行合计 **647 行 ≈ 31 KB**，典型如 `<table class="data-table">` 出现 65 次、`<div class="panel-body no-pad">` 41 次、`<div class="form-group span-2">` 27 次、门店下拉 `<option v-for="s in currentStoreOptions"...>` 13 次、空态 `<span v-else class="txt-muted">-</span>` 20 次。

---

## 三、可拆分的业务模块清单（按业务域分组）

以下为 70 个带 `pageTabsOn` 的页面 + 74 个弹窗的建议分组，`tools/split-html.js` 可直接按 `<section>` 与 `modal-mask` 自动切出，无需手改标签。

| 业务域 | 页面 key（数量） | 建议目录 |
|---|---|---|
| 首页与决策分析 | `dashboard`, `salesSummary`, `salesAnalysis`, `memberAnalysis`, `inventoryMonthly`, `reportCenter`, `inventorySummary`（7） | `views/analysis/` |
| 前台收银 | `pos`, `orders`, `refunds`, `shiftList`, `payPending`（5） | `views/pos/` |
| 商品档案 | `products`, `productSettings`, `productStatusSetting`, `priceChange`, `initSetting`, `categories`, `bizScopes`, `brands`, `units`（9） | `views/product/` |
| 会员与营销 | `members`, `memberCategories`, `timesCardTemplates`, `timesCards`, `memberSettings`, `coupons`, `points`, `memberRecharge`, `giftCards`, `promotion`（10） | `views/member/` |
| 采购与库存 | `suppliers`, `purchaseOrders`, `purchaseReceive`, `purchaseReturns`, `inventory`, `stockQuery`, `stockFlows`, `stockAlerts`, `stockChecks`, `stockCheckDiff`, `stockQuickCheck`（11） | `views/inventory/` |
| 加工与调拨 | `processOrders`, `productTransfers`, `transfers`（3） | `views/process/` |
| 批发与配送 | `wholesaleCustomers`, `wholesaleLevels`, `wholesaleOrders`, `wholesaleShipping`, `wholesaleReturns`, `distributionRequests`, `distributions`, `distributionDiffs`（8） | `views/distribution/` |
| 结算与财务 | `settleLedger`, `prizeRecords`, `staffDeductions`（3） | `views/settlement/` |
| 系统设置与运维 | `stores`, `warehouses`, `paymentMethods`, `posManagement`, `settingsCenter`, `printTemplates`, `receiptTemplates`, `receiptReviews`, `users`, `logCenter`, `cashierLog`, `taimiLog`, `upgradeCenter`, `softwareDownload`（14） | `views/system/` |

> 另有 9 个非 `pageTabsOn` 的 `<section>`（含登录页等框架区块），保留在 `page.tpl.html` 骨架中。

---

## 四、三档优化方案（按投入产出排序）

### P0｜立刻做：修复预压缩（0 代码改动，5 分钟，收益最大）✅ 已执行

当前过期文件实测：

| 资源 | 源文件 | `.gz` | 压缩率 | 状态 |
|---|---:|---:|---:|---|
| `public/index.html` | 892.4 KB | 162.1 KB | -81.9% | **过期，回落未压缩** |
| `public/vendor/app.js` | 874.4 KB | 221.0 KB | -74.7% | **过期，回落未压缩** |
| `public/vendor/style.css` | 385.6 KB | 78.7 KB | -79.6% | **过期，回落未压缩** |
| `public/vendor/app.legacy.js` | 837.1 KB | 170.1 KB | -79.7% | OK |

执行：

```bat
cd D:\零售系统-V1.0.0\backend-nestjs
node tools\gzip-static.js
```

**效果**：首屏三件套传输量 **2,152 KB → 462 KB（-78.5%）**。建议把这一步加进 `build-html.js` 末尾或发布脚本，防止再次漏压。

### P1｜源码层拆分：启用现成的 153 模块工作流（低风险，不改运行时行为）✅ 已执行

项目已有完整工具链，且上次拆分经 SHA256 校验「构建结果与原文件逐字节一致」：

```bat
cd D:\零售系统-V1.0.0\backend-nestjs
node tools\split-html.js     :: 拆出 79 页面 + 74 弹窗 → public/views/，生成 public/page.tpl.html
node tools\build-html.js     :: 从模板 + 片段重建 public/index.html（含老内核 ?. / ?? 守卫 + 自动预压缩）
```

**收益**：
- `index.html` 从 913.8 KB 骨架化到约 **90 KB**（只剩占位注释），后续改某个页面只动对应 5–40 KB 的片段，避免 13,000 行文件里搜索替换、避免合并冲突。
- `public/index.html` 可改为**构建产物**（加进 `.gitignore`），git 只跟踪 `page.tpl.html` + `views/**`，仓库 diff 可读性大幅提升。
- 可进一步把 `views/*.html` 按上表移到 `views/analysis|pos|product|...` 子目录，同步调整 `build-html.js` 的占位路径解析（当前支持 `<!--@view:modals/xxx-->` 形式）。

**注意**：`split-html.js` 目前把页面放 `views/`、弹窗放 `views/modals/`，按业务域分子目录需小改 `build-html.js` 的路径映射；若追求零改动，直接用现有目录即可。

### P2｜运行时瘦身（已实测否决，不做）

1. ~~**按页懒挂载**~~：**这条判断是错的，已实测更正**。模板虽是 `<section v-if="pageTabsOn.xxx" v-show="page==='xxx'">`，但 `pageTabsOn` 初始只有 `dashboard: true`，`openPageTab()` 打开标签时才置真、`closePageTab()` 时 `delete`——即「打开过才渲染，关掉就销毁」。实测首屏只有 1 个 `<section>`、513 个 DOM 节点，改成 `v-if="page==='xxx'"` 顶多省掉已打开标签的保活（而那正是「切回来查询条件、滚动位置还在」的体验），**收益为负**。
   - 真正的启动成本是「浏览器解析 914 KB HTML + Vue 编译整份模板」，实测 DCL 194 ms、启动遮罩消失 917 ms，不属于需要优化的量级。
2. **抽公共模板组件**：把重复 65 次的 `<table class="data-table">`、27 次的 `<div class="form-group span-2">`、13 次的门店下拉、20 次的空态占位抽成 Vue 组件或 `<template>` 复用，可回收 ≈31 KB 并降低维护成本。
3. **CSS 内联与外链合并**：`<head>` 内联 `<style>` 24.8 KB 与 `/vendor/style.css` 385.6 KB 存在交集；把内联块并入 `style.css`（带版本号）后 HTML 再减 ~25 KB，并统一缓存策略。
4. **JS 模块化（建议暂缓）**：`public/vendor/app.js` 是 **16,467 行扁平脚本**，没有上游 TS/Vue 源码（`build-app.js` 只是把它降级编译成 `app.legacy.js`）。它和 `index.html` 的响应式变量高度耦合，硬拆 chunk 风险高。建议先按业务域给 `app.js` 加分区注释、整理 `methods` 归属，待有稳定回归测试后再拆。

---

## 五、其他代码质量问题明细（按优先级）

| 优先级 | 问题 | 实测数据 | 建议 |
|---|---|---|---|
| 高 | **预压缩 `.gz` 过期** | 3 个主资源失效，导致多传 1.69 MB | P0 立即修复，并把压缩纳入发布流程 |
| 高 | **单文件过大** | `index.html` 913.8 KB / 12,997 行；`MainWindow.xaml.cs` 8,244 行 / 405 KB；`App.xaml.cs` 4,242 行；`SettingsDialog.xaml.cs` 2,640 行；`vendor/app.js` 16,467 行 | HTML 走 P1/P2；C# 按区域拆 partial class（如 `MainWindow.Pos.cs`、`MainWindow.Cart.cs`） |
| 高 | **后端 Service 巨型化** | `supply.service.ts` 3,401 行 / 187 KB（233 处 `any`）；`member.service.ts` 1,450 行（95 处 `any`）；`product.service.ts` 1,265 行（94 处 `any`） | 按已有分节注释（如 `supply.service.ts` 的「供应商档案 / 采购订单 / 库存查询 / 采购入库单…」）拆成独立 Service |
| 中 | **`any` 泛滥** | `src/` 共 **2,449 处 `any`** | 优先给订单、支付、退款、库存的 DTO 与返回行补类型，其余逐步收敛 |
| 中 | **空 `catch` 静默吞异常** | 108 处（主要在 `public/vendor/app.js`、`m/m.js`） | 至少补 `console.warn` 或上报，避免失败无从排查 |
| 中 | **动态 SQL 拼接** | 140 处 `SELECT/INSERT/UPDATE/DELETE` 含 `${}` | 多数是列名/条件白名单拼接、值仍走 `?` 参数化；建议逐条审计列名来源，确保无用户输入直入 |
| 中 | **注释与代码错配** | `AccentManager.cs:22-23` 仍称默认米粒橙 `#FF7A1A`，实际 `Dark/Light.xaml` 的 `Brand/PayGo` 已是 `#2563EB`；配色注释署名 `v1.0.26`，`VERSION.txt` 为 `1.21.0` | 同步注释与版本署名 |
| 低 | **硬编码他人机器路径** | 6 处：`_pack.py:43,44,69`、`_pack_manual.py:5`、`gen_accent.py:29` 含 `C:\Users\Linyi2023\...`、`C:\Users\qjr\...` | 改为环境变量或相对路径 |
| 低 | **测试目录 AI 生成痕迹** | `backend-nestjs/test/` 19 个文件 2,364 行，118 个 Jest 用例全绿 | 代码可用，建议保留；若对外交付可标注「AI 辅助生成测试」 |

### 正面项（避免误判）

- `vendor/app.js` 与 `vendor/app.legacy.js` 不是重复备份：`app.legacy.js` 是 `app.js` 经 esbuild `--target=es2016` 降级生成，供安卓收款机 Chromium 49 级老内核使用，运行时二选一加载。**不要删 legacy 包**。
- 业务后端与 WPF 主体注释含大量真实人名、日期、版本号与踩坑复盘，属于长期人工迭代代码，无「去 AI 化」必要。

---

## 六、风险与约束

1. **老内核红线**：`build-html.js` 已内置守卫，禁止模板出现 `?.`、`??`（Chromium 49 会整页白屏）。任何拆分或模板改造后必须跑 `node tools/build-html.js` 校验。
2. **部署方式不变**：门店/收款机是「一个 `index.html` + 静态资源」直接下发，P1 拆分后仍由 `build-html.js` 合回单文件，不改变客户端与服务端下发逻辑。
3. **活跃构建**：17:45–17:46 检测到外部进程重写 `public/index.html`、`vendor/app.js`、`vendor/style.css`；17:46:08 后文件稳定，已在该时点执行 P0/P1 并校验 SHA256 一致。**今后每次改完 `views/**` 必须跑 `node tools/build-html.js` 重建，否则 `index.html` 不会更新**。
4. **回归重点**：源码拆分后改动一律改 `views/**` 再 `node tools/build-html.js`；**不要直接编辑 `index.html`**（会被下次构建覆盖，见下节「脱节」事故）。

---

## 七、建议执行顺序

| 步骤 | 动作 | 命令 | 验收 |
|---|---|---|---|
| 1 | 重压静态资源 ✅ | `node tools\gzip-static.js` | 161 个 `.gz` 全部新鲜，首屏传输 ≈462 KB |
| 2 | 启用源码拆分 ✅ | `node tools\split-html.js` && `node tools\build-html.js` | 已生成 79 页面 + 74 弹窗片段；重建产物 SHA256 与拆分前一致、老内核语法检查通过 |
| 3 | 提交 `views/` + `page.tpl.html` + `tools/*.js` 进仓库 | — | 换机器 / 回滚后仍能 `build-html.js` 重建 |
| 4 | ~~P2 懒挂载~~ **已实测否决** | 实测首屏 1 个 section / 513 节点 / 917 ms | 不做，省下的只是负收益 |
| 5 | C# / 后端大文件拆分 | `MainWindow.xaml.cs` partial 化、`supply.service.ts` 分子服务 | 单文件 < 1,000 行，现有测试全绿 |

---

## 八、「脱节」事故与修复（18:20–18:35，必须记住的教训）

**事故**：17:47 拆分完成后，1.22.0「会员类别会员日」这一步是**直接在 `public/index.html` 上改的**，没有回写 `public/views/modals/modal-mc.html`。结果：

| 项 | `index.html`（产物） | `views/modal-mc.html`（源码） |
|---|---|---|
| 会员日区块 | 完整（含「留空不算 / 每周和每月可同时用」等文案、按 `discountType` 分支） | **旧版，缺 173 字节内容** |
| 资源版本串 | `?v=1.22.0.20261225.26` | 仍是 `1.21.1.20261225.25` |

后果：任何人跑一次 `node tools/build-html.js`，会员日配置界面会被**静默回退**成旧版，而 `app.js` 里的新字段/新校验还在——界面会读不到配置项，属于「上线后被构建脚本悄悄改回去」的隐蔽故障。

**修复**（已做，逐字节校验）：
1. 备份 `index.html` / `page.tpl.html` / `views` 到 `升级包\_backup_20261225\public_bak\`；
2. 以当前 `index.html` 为准跑 `node tools/split-html.js` 反向重拆（79 页面 + 74 弹窗，key 未变、无孤儿片段），再跑 `node tools/build-html.js` 重建；
3. 重建产物 SHA256 = `D35A4A0C7F4647D9F573A5BC0B54684CFD97E4C6D574E656AB70D8C19FEB4EDB`，与重拆前**完全一致**；老内核 `?.` / `??` 检查通过；`views` 153 个文件与模板 153 个占位一一对应、零孤儿。

**规矩**：以后改页面只动 `views/**`（或 `page.tpl.html`），改完 `node tools/build-html.js`；`index.html` 视作构建产物，不再手改。发布脚本 `make_release_branch.ps1` 已排除 `public/views`，源码片段不会进 release 包。
