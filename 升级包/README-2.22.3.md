# 升级包 2.22.3 · 流水查到 + 收银门店校验

> 本包包含 2.22.1、2.22.2、2.22.3 全部内容。**只装这一个包，不用再装前面两个。**

## 一、这次为什么"收款了但流水查不到"

数据没丢，单都在库里，是**看数据的门店口径**和**收钱的门店**对不上：

- 安卓收银台收款时，单据记在它当时登录的那家门店（罗庄 001）。
- 后台顶栏当时是「临沂兰山店」，销售流水按当前门店过滤，罗庄的单自然一条都不显示。
- 首页报表在旧版里不按门店过滤，所以"首页有数字、流水没有"，看着像丢了单。

本包做了三件事把它堵死：

1. **单店视角下，列表不再沉默空白**：显示"当前只看「临沂兰山店」，该店暂无销售流水（别的门店或总部的单不会显示）"，后面直接给一个 **「改看全部门店」** 按钮，点一下就是全部单，不用再去顶栏找。
2. **总部账号不带门店不许收款**：安卓收银台/收银接口在门店为空时直接返回"总部账号请先选择收银门店"。以前这种情况单会落到 `store_id=0`（总部），任何门店视角都查不到，只有全部门店能看到，等于账落空。
3. **前台销售流水带「门店」列**，一眼看得出这单是哪家店收的。

## 二、商品档案的库存列（回应你的疑问）

- 不影响速度：**选具体某一门店时，不再额外查库存明细**，直接用主查询里的库存数字，SQL 条数和改动前一样。
- 只有选「全部门店」时，才多跑两条聚合查询（按商品把各门店库存拉出来，再按门店档案补齐）。几百个商品是毫秒级，和翻页查询同一量级。
- 所以按你说的先保留：全部门店看分布，具体门店看本店数，商品有多少库存还是去「库存查询」看明细。

## 三、覆盖清单

后端（编译产物）：

```
backend-nestjs/dist/infra/code.js
backend-nestjs/dist/modules/order/order.service.js
backend-nestjs/dist/modules/dashboard/dashboard.service.js
backend-nestjs/dist/modules/product/product.service.js
backend-nestjs/dist/modules/product/product.controller.js
backend-nestjs/dist/modules/member/member.service.js
backend-nestjs/dist/modules/pos-compat/pos-compat.service.js
```

前端：

```
backend-nestjs/public/index.html            + .gz
backend-nestjs/public/page.tpl.html
backend-nestjs/public/vendor/app.js         + .gz
backend-nestjs/public/vendor/style.css      + .gz
backend-nestjs/public/views/initSetting.html + .gz
backend-nestjs/public/views/products.html    + .gz
backend-nestjs/public/views/members.html     + .gz
backend-nestjs/public/views/orders.html      + .gz
```

数据库：

```
database/upgrade-2.22.2-member-no-global.sql   （会员号全局化，幂等，装过就不用再跑）
```

## 四、执行顺序

1. 装过 2.22.2 的跳过这步；没装过的先跑 SQL，末尾自检三行：重复号 0 / 序号 current = 现有最大号 / `uk_member_no=1`。
2. 覆盖 dist 与 public（开了 gzip_static 的把 `.gz` 一起传）。
3. `systemctl restart jsh-pos`。
4. 浏览器 Ctrl+F5，侧栏底部应显示 `V20261220u`。

## 五、验收

- 顶栏切到「临沂兰山店」→ 前台销售流水：出现"当前只看临沂兰山店…"提示和「改看全部门店」按钮；点按钮后立刻列出罗庄的 5 单，带门店列。
- 收银：总部账号不选门店直接收款，会提示"总部账号请先选择收银门店"；选了门店就能正常收，收完在「全部门店」视角下能看到这一单。
- 商品档案：选具体门店时库存只出这一家的数；选全部门店时按门店逐行。

## 六、已知未改

- 商品档案在 1366 及以下窄屏、左侧类别树展开时，表格列多仍会横向滚动（本次未动列结构）。
- 本地测试库库存负数（-2 / -3 / -24）仍在，需要的话做一次盘盈。
