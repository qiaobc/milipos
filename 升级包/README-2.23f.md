# 零售系统 2.23f 升级包 —— 纯数字单号 + 前台销售流水（编码/来源）

本包把 2.23e 和 2.23f 两次改动打在一起，**从 2.23d 直接升到 2.23f** 即可，不用先装 2.23e。
无数据库改动，不用跑 SQL。

---

## 一、收银单号改纯数字（2.23f，本次）

**规则（业务方）：日期+时间 14 位 + 设备号 3 位 + 流水 4 位 = 21 位纯数字。**
例：`20261217120512` + `888` + `1234` → `202612171205128881234`

- 后台以前生成的是 `XS20261217000002769A`（带 XS 前缀 + 十六进制尾号，会出现字母），已废弃；
- 现在后台按上面规则生成，**小票号与销售单号是同一个号**：
  - Windows 收银台先用同一规则生成本地小票号，上报时原样带来，后台直接用（不再另编一个）；
  - 格式不符（老版本 MT 前缀、Web 旧 `WEB-` 号）才由后台补一个按规则的新号；
- 流水 4 位按「门店+当天」自增，`0001` 起；超过 9999 自动变 5 位，不截断、不重号；
- 设备号 3 位：Windows 收银台按机器名散列成固定的 3 位（同一台机器永远同一个号），随请求头 `X-Device-No` 上报；
- 安卓收款机、Web 收银台没上报设备号时按 `000` 兜底；
- 采购单、配送单、批发单等**非收银单据的单号规则没动**（仍带业务前缀），这次只改收银销售单。

改到的文件：

| 位置 | 文件 |
| --- | --- |
| 后端源码 | `src/infra/sequence.ts`（新增 `ticketNo()` / `device3()`）、`src/modules/order/order.service.ts`、`order.controller.ts`、`src/modules/pos-compat/pos-compat.controller.ts`、`pos-compat.service.ts`、`src/modules/sync/sync.service.ts`（离线单同规则） |
| 后端产物 | `dist/` 下同名 6 个 js |
| Windows 收银台 | 新增 `Data/TicketNo.cs`、改 `Data/BackendAuth.cs`（加 `X-Device-No`）、`MainWindow.xaml.cs`（`EnsureTicket` 改调 `TicketNo.Next()`） |
| Web 收银台 | `public/vendor/app.js` 外部单号去掉 `WEB-` 前缀，改纯数字 |

顺手修的小毛病：收银员名没上报时，单据备注不再留一个光秃秃的「收银台:」，直接留空。

**实测（本机 2026-12-17 12:05）**
- Web 开单（带 `X-Device-No: 888`，不传单号）→ 后台生成 `202612171203358880001`（21 位，0001 起）；
- 模拟 Windows 上报（`ticket_no = 202612171205128881234`）→ 落库单号完全一致 `202612171205128881234`，来源 Windows 收银台；
- 截图：`截图/2.23f-纯数字单号-流水.png`。

### Windows 收银台要重打包 exe
`TicketNo.cs` 是客户端改动，**必须重新编译/发布 exe 才生效**（本机 `dotnet build` 已通过，0 警告 0 错误）。
不重打包的老 exe 仍会用 `MT…` 小票号，但后台会自动补一个 21 位纯数字销售单号，流水里不会再出现带字母的新单。

---

## 二、前台销售流水：商品编码 + 收银台来源（2.23e）

### 1. 明细增加「商品编码」
明细第一列显示商品编码（product.sku，如 010001、01701），接口明细行新增 `productCode`（左连 product 取 sku）。

### 2. 新增「收银台来源」
- 订单新增 `sourceText`：**Web 收银台 / 安卓收款机 / Windows 收银台**，历史老单显示**收银台（旧数据）**；
- 左侧流水号列表每条下方带来源小标签，右侧详情多一行「来源」；
- 判定顺序：请求头 `X-Client-Source` → User-Agent（安卓 WebView / okhttp / iOS 判安卓）→ 按接口入口兜底（`/api/orders` 算 Web，`/api/pos/checkout` 算 Windows）。

### 3. 明细列宽（窄屏不挤）
7 列布局：窄屏（<1240px）自动收起「条码 / 折扣」，保证编码、数量、单价、金额完整不截断；宽屏 7 列全显。
**没有加任何门店切换控件**，门店仍由登录账号/授权门店决定。

---

## 三、升级步骤（增量覆盖）

1. 停服务：`systemctl stop jsh-pos`。
2. 覆盖（保持目录结构，服务器可只放 `dist` + `public`）：
   - `backend-nestjs/dist/infra/sequence.js`
   - `backend-nestjs/dist/modules/order/order.service.js`、`order.controller.js`
   - `backend-nestjs/dist/modules/pos-compat/pos-compat.controller.js`、`pos-compat.service.js`
   - `backend-nestjs/dist/modules/sync/sync.service.js`
   - `backend-nestjs/dist/common/client-source.js`
   - `backend-nestjs/public/index.html`、`index.html.gz`、`page.tpl.html`
   - `backend-nestjs/public/views/orders.html`、`orders.html.gz`
   - `backend-nestjs/public/vendor/app.js`、`app.js.gz`、`style.css`、`style.css.gz`
   - `src/**` 同名源文件（只为下次重编译，可不上服务器）
3. 起服务：`systemctl start jsh-pos`；浏览器强刷（版本号已抬到 `?v=20261217l`）。
4. Windows 收银台：用包内 3 个客户端文件重新打包 exe 下发（`Data/TicketNo.cs`、`Data/BackendAuth.cs`、`MainWindow.xaml.cs`）。

---

## 四、注意

- 历史单号（`XS…`）不改库、不重编号，老单照旧显示；从本版起新单才 21 位纯数字。
- 老单 `source='POS'` 统一显示「收银台（旧数据）」，不猜来源。
- 安卓收款机若自己生成小票号，需按同一规则（时间14+设备3+流水4）改造后才完全对齐；当前后台已能保证销售单号纯数字。
