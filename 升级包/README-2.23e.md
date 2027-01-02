# 零售系统 2.23e 升级包 —— 前台销售流水：明细显示商品编码 + 收银台来源

## 一、这次改了什么

### 1. 流水明细增加「商品编码」列
- 明细表第一列显示商品编码（product.sku，如 010001、01701），与商品档案对得上。
- 后端订单列表/详情接口的明细行新增 `productCode`（左连 product 取 sku，不再靠商品名猜）。

### 2. 新增「收银台来源」，三端分开
- 订单新增 `sourceText`：**Web 收银台 / 安卓收款机 / Windows 收银台**，历史老单显示**收银台（旧数据）**。
- 左侧流水号列表每条下方带来源小标签；右侧详情多了「来源」一行。
- 来源怎么判（后端 `src/common/client-source.ts`）：
  1. 客户端请求头 `X-Client-Source: windows|android|web` 最优先；
  2. 其次看 User-Agent：安卓 WebView / okhttp / iOS → 安卓收款机；
  3. 都没有就按接口入口兜底：`/api/orders` 算 Web 收银台，`/api/pos/checkout` 算 Windows 收银台
     （.NET HttpClient 默认不发 UA，正好对应 Windows 收银台）。

### 3. Windows 收银台客户端（可选同步）
- `client/零售系统收银台/Data/BackendAuth.cs`：给所有请求加 `X-Client-Source: windows` 头。
- **不重新编译 exe 也能识别**（走第 3 条兜底）；重新打包后标识更硬，不受未来 UA 策略影响。
- 安卓收款机：原生 okhttp 或安卓 WebView 打开 Web 收银台都会自动识别为「安卓收款机」，无需改客户端。

### 4. 布局调整（窄屏不挤）
- 加了编码列后明细变 7 列，窄屏（<1240px）自动收起「条码 / 折扣」两列，保证编码、数量、单价、金额完整不截断；
- 宽屏（≥1240px）7 列全显。
- **没有加任何门店切换控件**，门店仍由登录账号/授权门店决定。

## 二、本机实测（2026-12-17）

用三种请求特征各开一单（各 0.01 元，现金付清）验证来源识别：

| 请求特征 | 落库 source | 流水显示 |
| --- | --- | --- |
| UA = okhttp/4.9.0 | ANDROID | 安卓收款机 |
| 头 X-Client-Source: windows | WINDOWS | Windows 收银台 |
| 浏览器 UA（Chrome） | WEB | Web 收银台 |
| 历史老单 | POS | 收银台（旧数据） |

明细接口返回：商品编码 010001 / 商品 本地小白菜 / 条码 01701 / 数量 1 / 单价 ¥0.01 / 金额 ¥0.01。
截图：`截图/2.23e-销售流水-商品编码与来源.png`。

## 三、升级步骤（增量覆盖，不用重传整包）

1. 停服务：`systemctl stop jsh-pos`（本机为 54619 端口的 node 进程）。
2. 覆盖文件（保持目录结构）：
   - `backend-nestjs/dist/common/client-source.js`（新增）
   - `backend-nestjs/dist/modules/order/order.controller.js`、`order.service.js`
   - `backend-nestjs/dist/modules/pos-compat/pos-compat.controller.js`、`pos-compat.service.js`
   - `backend-nestjs/src/...` 同名 5 个源文件（仅为下次重编译，服务器可不放）
   - `backend-nestjs/public/index.html`、`index.html.gz`、`page.tpl.html`
   - `backend-nestjs/public/views/orders.html`、`orders.html.gz`
   - `backend-nestjs/public/vendor/style.css`、`style.css.gz`
3. 起服务：`systemctl start jsh-pos`。
4. 浏览器强刷（版本号已抬到 `?v=20261217k`，正常会自动更新）。

**无数据库改动**：不动表结构，不需要跑 SQL。

## 四、注意

- 历史流水（source='POS'）统一显示「收银台（旧数据）」，不猜来源、不改库；从本版起新单才三端可分。
- 若某门店改用别的收银端，只要在请求头带 `X-Client-Source`，即可正确归类。
