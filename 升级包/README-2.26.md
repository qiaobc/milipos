# 零售系统 2.26 手机工作台升级包（看板与会员）v1.0

替换式升级，不涉及表结构变更，无需执行 SQL。

## 一、本次改了什么

### 1. 看板
- 顶部新增门店切换（全部门店汇总 / 各门店），仅总部账号可用；操作员账号固定本店，看不到切换器。
- 「今日营业额」提到第一位，大字显示，附实收 / 退款 / 环比。
- 会员卡新增「累计储值」，与会员总数、本期新增、储值余额组成 2×2。
- 新增趋势分析：今日 / 昨日按 24 小时分时柱图，近 7 日按天柱图，附合计与单数。
- 新增门店排行（总部汇总视角才出现）、类别排行、收款统计。
- 新增常用报表入口：销售汇总、销售分析、会员分析、进销存月报，进去可看明细。
- 原有「商品销售 TOP5」取消，用类别排行替代。

### 2. 会员
- 不再加载全部会员（几万条也不会卡），只保留搜索框 + 新增会员。
- 输入姓名 / 手机号 / 卡号搜索，搜到点进详情，可充值、编辑资料、查流水。
- 详情页新增「累计充值、消费次数、生日、开卡时间」，右上「编辑资料」可改姓名、手机、生日、性别、卡号、备注（余额积分不允许手改，只能靠充值消费产生）。
- 「全部流水」分页加载，显示备注、时间、变动金额、余额。

### 3. 全站
- 每页底部固定版权信息「© 2026 零售管理系统　版权所有」，不被 tabbar 遮挡。

## 二、文件清单

```
backend-nestjs/dist/main.js                                             （后端入口编译产物）
backend-nestjs/dist/modules/dashboard/*.js                              （后端编译产物，必需）
backend-nestjs/dist/modules/organization/*.js                           （后端编译产物，必需）
backend-nestjs/src/modules/dashboard/dashboard.service.ts               （源码，便于日后维护）
backend-nestjs/src/modules/dashboard/dashboard.controller.ts
backend-nestjs/src/modules/organization/organization.service.ts
backend-nestjs/public/m/index.html          + index.html.gz
backend-nestjs/public/m/m.js                + m.js.gz
backend-nestjs/public/m/m.css               + m.css.gz
README-2.26.md
```

## 三、升级步骤

1. 停服务（systemd：`systemctl stop jsh-pos`，或本机结束 node 进程）。
2. 按上面路径覆盖文件（`.gz` 与同名未压缩文件必须同时覆盖，否则浏览器可能拿到旧的压缩版）。
3. 启动服务，硬刷新手机端页面（版本号已抬到 `m.css?v=4` / `m.js?v=4`，正常刷新即可生效）。
4. 手机浏览器打开 `http://服务器/m/`，用总部账号登录验证门店切换。

## 四、接口变更

| 接口 | 变化 |
| --- | --- |
| `GET /api/dashboard/overview` | member 增加 `rechargeTotal`（全公司累计充值） |
| `GET /api/dashboard/trend-hours?range=today\|yesterday` | 新增，返回 24 小时分时金额/单数 |
| `GET /api/stores/options` | 每项增加 `type` 字段（1=总部），手机端据此过滤总部 |

`/api/dashboard/trend`（PC 端 7 日趋势）形状未改，PC 端不受影响。

## 五、验证记录（本机 54619）

- 看板（全部门店）：营业额 ¥80.24，实收 ¥113.55 / 退款 ¥33.31，19 单，客单价 ¥4.22，毛利 ¥39.55（34.8%）；会员 4 人、累计储值 ¥100.01。
- 切到「临沂兰山店」：营业额 ¥0.00（当日两单全退款），门店排行卡消失，收款统计显示「今日暂无收款」，证明门店视角生效。
- 会员搜索 13800008888：命中「手机测试会员」，详情余额 0.00、会员号 000004；编辑生日 1990-05-06、性别女、备注后保存成功并回写数据库。
- 会员流水 13800009999：显示「手机端充值 +0.01，2026-12-17 12:49:43，余额 ¥0.01」。
- 销售汇总报表：营业额 ¥80.24、17 单、客单价 ¥6.23、销售数量 41。

## 六、注意

- 报表接口带权限校验（`report:sales` / `report:analysis` / `report:member` / `report:monthly`），普通收银员进入会提示无权限，属预期。
- 手机摄像头扫码需要 HTTPS；当前 HTTP 下请用蓝牙 / PDA 扫码枪或手输。
- 收款统计取「今日各支付方式实收」，与看板营业额口径一致（已扣退款）。
