# 主界面 v1.9.0 实现 · UX 走查验收报告

> 验收对象：`pos_page.dart`(1894行) / `checkout_page.dart`(557行) / `number_pad.dart`(225行) / `settings_page.dart`(424行) / `config.dart`(115行)
> 方法：只读代码逐项核对，不改代码。目录非 git 仓库，无法 diff，业务逻辑以「方法存在性 + 关键逻辑核对」为准。

## 一、5 条高优先级项验收

| # | 项 | 结论 | 代码依据 |
|---|---|---|---|
| 1 | 数量 +− 命中区 ≥44×44 | ✅ 通过 | `_qtyBtn` L1603-1629：外层 `SizedBox(44×44)` 为命中区、内层 `Container(40×40)` 为视觉块；`_qtyBox` L1582-1600 中 − 与数量区间隔 `SizedBox(width:8)`（L1584/L1597），数量显示区 48 宽 |
| 2 | 抹零提出为主键 | ✅ 通过 | `_buildActionRail` L1439-1440 抹零在「整单组」内；`_morePanel` L675-718 更多里已无抹零（只剩开钱箱/按单退货/备注/积分抵现/清除优惠抹零）；三段分隔线 L1434、L1443 |
| 3 | 时钟抽独立 Widget、停每秒整页 setState | ✅ 通过 | `_ClockWidget` L1855-1893 独立 StatefulWidget，自带 `Timer.periodic`（L1870）、`dispose` cancel（L1876-1878）；`_buildTopBar` L1203 `const _ClockWidget()`；`CashierState` 字段区 L51-95 无 Timer/时钟字段，`dispose` L124-128 仅释放 `_scanCtrl` |
| 4 | 快捷支付走现金不找零通道 | ✅ 通过 | `_quickCheckout` L941-944 → `_checkout(quickCash:true)`；底栏 L1647-1656 快捷支付 `onPressed:_quickCheckout`、L1658-1677 结算 `onPressed:_checkout`（默认 false 走完整流程）；CheckoutPage initState L67-77 固定 CASH+实收=应收、build L278-297 隐藏支付方式/实收/找零/交易单号、按钮「确认收款（现金）」L415；提交 L110-111 现金按 `_paid`(=应收) 上报不超收、找零=0 |
| 5 | 删除行/减到0 接撤销 SnackBar | ✅ 通过 | `_removeLine` L563-579 删后 `_showUndoSnackbar` 插回；`_changeQty` L534-561 中 `removed=q<=0`（L539）删行后 L551-560 undo；`_showUndoSnackbar` L582-591 3 秒 + 「撤销」action |

## 二、附加核对

| 项 | 结论 | 依据 |
|---|---|---|
| 大键数字键盘设置页开关 | ✅ 通过 | `config.dart` L22/L30/L71-75 `bigKeypad` 持久化；`number_pad.dart` L71-84 关闭回落系统键盘；`settings_page.dart` L303-306 开关「启用大键数字键盘」+ `saveBigKeypad` |
| 权限 `_can`/`_require` 保留 | ✅ 通过 | 定义 L174-181；调用点 L535/L564/L611/L742/L875/L952/L959/L1092/L1805 等 |
| 业务逻辑方法未改动 | ✅ 通过（带 caveat） | 非 git 无法 diff，逐方法核对完整：`_addToCart` L432-452（秤重/会员价/合并行）、`_recalc` L454-516（促销试算+人工行识别+兜底）、`_applyDeductions` L519-523、`_checkout` L911-938、`_onScanSubmit` L315-353、`_loadPermsAndConfig` L140-171 等 |

## 三、已落地的体验细节（正向确认）

- 「移动支付」重复按钮 → 替换为真·快捷支付（现金不找零），比单纯移除更优。
- 结算按钮内嵌金额「结算 ¥xx.xx」L1674（FittedBox 防溢出）。
- 购物车弹性宽度 `_cartWidth` L1150-1154（24% clamp 300-360）。
- 选中行左侧 3px 主色竖条 L1538-1540。
- 分类条高 44 L1288、功能列整键热区 ≥48（40 块+标签+padding）、视觉块 40×40。
- 禁用文字 #5A6B68 `_textAux`、清空商品置底红 danger 图标 L1442/L1450。

## 四、返工/遗留问题（分级）

**P2 — 建议返工（非本次 5 项硬伤，但与 v1.1 承诺相关）**
1. 底栏结算按钮垂直溢出约 2px：底栏 `Container` 高 72 + 上下 padding 6 → 内容区 60，结算按钮 `SizedBox(height:62)` L1658 超出。建议底栏升 76、或结算降 60、或去掉 vertical padding。
2. Toast 未顶部居中：`_toast` L310-313 仍默认底部 SnackBar，v1.1 承诺的「顶部居中」未落地。
3. 加载态未改静态文案：L1140-1141 仍 `CircularProgressIndicator`，v1.1「静态文案」未落地。

**P3 — 建议后续优化（不阻塞）**
4. 未选中行时行操作仍静默回退第 0 行：删除已改为需选中（L1426-1427），但 数量/改价/单品折扣/赠品 仍经 `_selectedIndex` L1525-1529 回退 index 0，未做「自动高亮第 0 行 + 闪框」提示。
5. 数量 rail 弹窗（`_qtyDialog` L1775-1800）设 0 不删行，与 +/− 键「减到 0 自动删行」行为不一致，可能残留 qty=0 空行。

## 结论

5 条高优先级项全部通过；附加核对（键盘开关/权限/业务逻辑）全部通过。发现 2 条 P2 + 2 条 P3 遗留，均不阻塞当前验收结论，建议排入下一轮小修。
