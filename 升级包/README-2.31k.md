# 零售系统 2.31k 升级包 — 太米积分按整分抵扣 + 差额补收

## 本次修的是什么

上一版用太米积分收款时存在一个严重问题：**8.01 元的单只扣了 8 分（=8.00 元），系统却把整单当成已付清**，剩下的 0.01 元没有让顾客补付，账面等于少收钱。

用户口径：**1 元 = 1 分**，8.01 元只能抵 8 分，剩下的 0.01 元必须用现金 / 微信 / 支付宝等其他方式补收。

## 修复后的行为

1. 太米积分只按整分抵扣，抵掉多少就记多少（8.01 元 → 抵 8 分 = 8.00 元）。
2. 抵不满整单时，收款弹窗**不关闭、购物车不清空**，直接进入「补收差额」状态：
   - 标题变成「还需收款」，金额只显示差额（¥0.01）；
   - 上方标出「已收 ¥8.00（太米积分）」；
   - 青绿提示条：太米积分只抵整分，已抵 ¥X，还差 ¥Y，请用现金或扫码补收；
   - 太米积分按钮自动隐藏（本单不允许重复扣分）；
   - 按钮变成「补收 ¥0.01」。
3. 差额用现金/微信/支付宝/储值等收齐后才真正落单：扣库存、记会员消费、订单转「已支付」。
4. 后端同步改造：
   - 支持一单多笔收款（先太米，再现金补差）；
   - 太米通道不再套用老 EXE 的 0.02 元容差；
   - 重复提交太米会拦掉并提示「本单已扣过太米积分，剩余金额请改用其他付款方式」；
   - 退款时按渠道找到对应支付流水，拆分付款的订单也能正常退积分。

## 本地实测（已通过）

| 场景 | 结果 |
| --- | --- |
| 3.98 元单，太米抵 3 分 | 弹窗转「还需收款 ¥0.98」，已收 ¥3.00（太米积分） |
| 补收现金 0.98 | 收款成功 ¥3.98，订单 202612172238370000001 状态已支付 |
| 落库核对 | 支付流水两笔：太米 3.00（TM 单号）、现金 0.98；订单 paid_amount=3.98；备注「太米积分 15092989577 扣3分」 |
| 8.01 元单接口回归 | 太米 8.00 → 订单待支付 → 现金 0.01 → 已支付；整单退款后积分 8 分自动回补 |

截图见 `截图/2.31k-太米抵整分-提示补收差额.png`。

## 升级步骤

1. 备份 `public/` 与 `dist/`。
2. 按目录结构覆盖本包文件（`public/*` 覆盖前端，`dist/*`、`src/*` 覆盖后端）。
3. 前端版本串已抬到 `?v=20261218aa`，覆盖 `public/index.html`、`public/index.html.gz`、`public/page.tpl.html` 后强制刷新一次即可。
4. 重启后端服务：`systemctl restart jsh-pos`。
5. 无需改数据库。

## 文件清单

- `dist/modules/taimi/taimi.service.js`、`src/modules/taimi/taimi.service.ts`：扣分返回真实抵扣金额 covered，台账按实抵金额记账。
- `dist/modules/payment/payment.service.js`、`src/modules/payment/payment.service.ts`：按剩余应收校验与入账，支持多笔收款，太米重复扣拦截。
- `dist/modules/pos-compat/pos-compat.service.js`、`src/modules/pos-compat/pos-compat.service.ts`：太米免容差，返回 short / paid_ok / message。
- `dist/modules/refund/refund.service.js`、`src/modules/refund/refund.service.ts`：退款按渠道匹配支付流水。
- `public/vendor/app.js`：补收流程、应收金额取服务端 payable、支付弹窗金额绑定修复。
- `public/vendor/style.css`：补收提示条、已收金额样式。
- `public/views/modals/modal-posPay.html`：还需收款 / 已收金额 / 提示条 / 按钮文案。
- `public/index.html`、`public/index.html.gz`、`public/page.tpl.html`：重建与版本串。

## 公网状态

已于 2026-12-17 推送至 47.104.144.149（`/www/wwwroot/jsh-pos/backend-nestjs`），服务 jsh-pos 已重启并处于 active，线上版本串 `?v=20261218aa`。
