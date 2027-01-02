# 升级包 2.22.8 — 支付通道三处修复（收款/退货全通）

日期：2026-12-17
类型：后端（dist 覆盖，无 SQL、无前端改动）
来源：外部《后台支付缺陷修复方案 v1.0》审阅 + 我实测复核

---

## 一、聪明付款的 code 不再和巨彩付撞车

**原来**：`/api/pay-method/list` 返回两条 `code=JUCAI`（巨彩付、聪明付款），收银 App 上两项同时高亮；更麻烦的是收银时 `mapChannel()` 没有 CONGMINGPAY 分支，**聪明付款的单被当成现金落库**（payment_method=cash），账和通道都对不上。

**现在**：
- 列表返回 `{JUCAI: 巨彩付}`、`{CONGMINGPAY: 聪明付款}` 两条独立 code，8 条全不重复。
- 结算走真正的聪明付款通道，落库 `payment_method=congmingpay`。

涉及：`pos-compat.service.ts` 的 `mapChannel()` 加分支、`payMethods()` 别名表改回 `CONGMINGPAY: 'CONGMINGPAY'`。

## 二、优惠券 / 积分退货不再报「系统繁忙」

**原来**：`channel.factory.ts` 只注册了 7 个通道，缺 `coupon`、`points`。收款时金额直接折抵能过，一退货 `channelRefund('coupon')` 就抛「支付通道 coupon 未接入」，被异常过滤器统一吞成 `1000 系统繁忙`。

**现在**：补注册两个本地通道（`OfflineChannel('coupon','优惠券')`、`OfflineChannel('points','积分')`），退货正常走完：回滚库存、冲减已退金额、订单转已退款。

## 三、顺手补的一个坑：券支付退货，券要还回来

方案里没有这条，是我复核时发现的：原代码退款只回退积分（`points_refund`），**核销掉的优惠券不退**——钱退了，券却永久作废。

现在：**整单退完时**把券退回「未使用」（清掉核销时间、订单号、核销门店），顾客可以下次再用；**部分退款**不退券（券视为已消耗），避免一张券反复薅。

- 会员券（`coupon_instance`）和打印券（`coupon_code`）都覆盖。

---

## 实测记录（本机，专门开的验证单）

| 场景 | 结果 |
|---|---|
| 支付列表 8 条 | code 全唯一：CASH / BALANCE / COUPON / POINTS / WECHAT / ALIPAY / JUCAI / CONGMINGPAY |
| 优惠券开单 ¥3.80 → 退货 | `code:0`，退款单 TK20261217100025A998 |
| 积分开单 ¥4.20 → 退货 | `code:0`，退款单 TK20261217100033 0B78（修复前是 1000 系统繁忙） |
| 聪明付款开单 ¥2.50 | 落库 `payment_method=congmingpay`（修复前是 cash），退货 `code:0` |
| 券核销后退货 | 券状态 2 已使用 → 1 未使用，核销时间/订单号已清空 |

四张验证单（订单 20/21/22/23）均已全额冲正，净额 0，未污染营业额。验证用的临时券已删除。

---

## 覆盖文件

```
backend-nestjs/dist/modules/pos-compat/pos-compat.service.js
backend-nestjs/dist/modules/payment/channel.factory.js
backend-nestjs/dist/modules/refund/refund.service.js
README-2.22.8.md
```

**覆盖后必须重启后台进程**（node dist/main.js），否则仍是旧代码。无 SQL、无前端改动，版本号不变（仍 V20261220y）。

## 还没动的两件事（原方案「附加提醒」，涉及资金流，等你点头）

1. **混合支付只退最后一笔**：一单多笔支付（比如券 + 现金）退货时，只走最后一条支付流水的通道退款，其余通道不退。
2. **先调通道后退本地事务**：通道退款成功、本地事务失败时会重复退款，这是资金风险，优先级最高，建议单独排期。

另外：Windows 收银台只传 `JUCAI`（聚合收款=巨彩付），本次改动不影响它；安卓端从接口拉 code，v1.2.0 已兼容独立 code。
