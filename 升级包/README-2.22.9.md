# 升级包 2.22.9 — 巨彩付真实通道打通（测试商户号已配）

日期：2026-12-17
类型：后端（dist 覆盖 + 配置说明），无前端改动、无 SQL 结构变更
前置：2.22.8

---

## 一、拿来就能付的真实测试参数

巨彩这台测试商户就在 Windows 收银台的 `appsettings.json` 里，我把同一套参数写进了后台「付款方式 → 巨彩付」：

| 项目 | 值 |
|---|---|
| 模式 | `production`（真连网关，不再走演示模拟） |
| 网关 | `https://dev.jucaishangfu.com`（巨彩测试环境） |
| 商户号 | `MCH_I293975931` |
| 应用ID | `MCH_A698612520` |
| 密钥 | `d0194c1024f180065d2434fa8b6a2f82` |
| 终端号 / 渠道号 | `88888888` / `A007` |
| 回调地址 | `http://47.104.144.149/api/payments/notify/jucai` |

> 换正式商户时只改这几项，模式保持 production。

## 二、这一版修掉的四个真问题（不修就付不了）

1. **C扫B 出码必填字段缺失**：原报文没带 `version`、`body`、`wayCode`、`clientIp`、`notifyUrl`，网关依次报「通知地址不能为空 / 实时交易终端IP不能为空 / 支付方式不能为空」。补齐后才出得了二维码。
2. **B扫C 报文缺 `version`/`body`**：补齐，与 Windows 端报文口径一致。
3. **回调被 JWT 挡死**：`notify/:channel` 原来挂在带 `JwtGuard` 的控制器里，支付平台回调不带 token → 一律 401，结果就是「顾客付了钱、后台还是待支付」。已拆成独立控制器 `PaymentNotifyController`（免登录），安全性交给通道验签；应答返回纯文本 `success`，避免巨彩重试 5 次。
4. **回调验签和金额单位错**：
   - 验签时内部注入的 `__config` 字段被算进了签名串，必然验不过 → 已过滤 `__` 前缀字段；
   - 巨彩回调 `amount` 单位是**分**，原来直接当元入账（3.80 会被记成 380 元）→ 已除 100；
   - 回调订单号取 `mchOrderNo`、流水号取 `transactionId`、`returnCode` 非 `000000` 直接拒绝。

## 三、实测记录（全部打真实测试网关）

| 场景 | 结果 |
|---|---|
| 微信 C扫B 出码 | `SUCCESS`，返回真实码 `https://ccloud.fuioupay.com/decca/native?token=...` |
| 支付宝 C扫B 出码 | `SUCCESS`，返回 `https://qr.alipay.com/...`（同一订单号不能重复下单） |
| 微信 B扫C（假付款码） | 网关明确回「101 付款码无效，请重新扫码」——说明报文、签名、字段全部合格，只差真实付款码 |
| 回调（正确签名，金额 420 分） | 返回 `success`，订单转已支付、入账 **4.20 元**（不是 420），通道 `jucai` |
| 回调（错误签名） | 正确拒绝：`9003 支付回调签名验证失败` |

测试用的订单与库存已清理/冲正，没有留下虚增营业额。

## 四、覆盖文件

```
backend-nestjs/dist/modules/payment/channels/jucai.channel.js
backend-nestjs/dist/modules/payment/payment.controller.js
backend-nestjs/dist/modules/payment/payment.notify.controller.js
backend-nestjs/dist/modules/payment/payment.service.js
backend-nestjs/dist/modules/payment/payment.module.js
README-2.22.9.md
```

覆盖后**必须重启后台进程**。

## 五、测试时要知道的两件事

1. 回调地址现在指公网 `47.104.144.149`。本机跑后台时收不到回调，**付款结果要靠主动查询**（`GET /api/payments/query?channel=jucai&tradeNo=<订单号>`）或收银台轮询确认；公网上线后把 notify_url 指到实际域名即可自动入账。
2. 客户端不用改：Windows 收银台本来就是本地直连同一套测试商户；安卓收款机扫顾客付款码走的是同一条 B扫C 接口。
