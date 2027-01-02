# 升级包 2.22.2 · 会员号全局化 + 商品分店库存

> 本包**已包含 2.22.1（门店视角修复）的全部内容**，公网环境只需按本包覆盖一次，不用再单独装 2.22.1。

## 一、改了什么

### 1. 会员号不再拼门店码（全公司一套流水号）

- 之前：总部（门店编码 000）建的会员，会员号会拼成 `00` + `00000001` 这种"门店码 + 流水号"的长串。
- 现在：会员号 = 纯流水号（默认 6 位，如 `000001`、`000002`），**全公司一条号段**，不拼门店码。
- 开卡门店不再写在会员号里，而是单独存进会员档案的 `store_id` 字段：**会员号只管编号，开卡门店只管统计**。总部账号开卡记为"全公司"，门店账号开卡记为该门店。
- 会员档案页新增「开卡门店」列，一眼能看到这张卡是哪家店开的。
- 初始化设置页「会员号」卡片里原来的「带门店码」开关已去掉，换成固定说明：全公司一套流水号，不拼门店码，开卡门店单独记录。

### 2. 商品档案：库存按门店一行一行显示

- 「库存门店」下拉新增第一项 **全部门店**：此时每条商品的「库存」格子按门店逐行列出（罗庄 -2 / 兰山 0 / 总部 0），最后不留合计干扰。
- 选具体某家店时，库存只显示该店数字，不再串到别家店的数。
- 门店列表取的是门店档案里的真实门店，不再是只有「总部」一项的静态筛选项。
- 会员列表口径同步调整：总部账号看全部会员；门店账号看"本店开卡的会员 + 全公司共享会员"，方便跨店用卡。

### 3. 顺带保留的 2.22.1 修复（已在包内）

- 后台顶栏新增「当前门店」切换器，可在 全部门店 / 罗庄 / 兰山 / 总部 之间切。
- 前台销售流水、首页统计按当前门店口径出数；全部门店时不过滤，能看到所有门店的收款记录（原来安卓收银台收的款在后台查不到，就是被门店过滤挡掉了）。
- 前台销售流水加「门店」列，去掉横向滚动。

## 二、覆盖清单

后端（编译产物，覆盖同名文件即可）：

```
backend-nestjs/dist/infra/code.js
backend-nestjs/dist/modules/order/order.service.js
backend-nestjs/dist/modules/dashboard/dashboard.service.js
backend-nestjs/dist/modules/product/product.service.js
backend-nestjs/dist/modules/product/product.controller.js
backend-nestjs/dist/modules/member/member.service.js
```

前端：

```
backend-nestjs/public/index.html          （二选一，二选一按下面说明）
backend-nestjs/public/index.html.gz
backend-nestjs/public/page.tpl.html
backend-nestjs/public/vendor/app.js
backend-nestjs/public/vendor/app.js.gz
backend-nestjs/public/vendor/style.css
backend-nestjs/public/vendor/style.css.gz
backend-nestjs/public/views/initSetting.html      + .gz
backend-nestjs/public/views/products.html         + .gz
backend-nestjs/public/views/members.html          + .gz
backend-nestjs/public/views/orders.html           + .gz
```

> 部署机开了 gzip_static 就传 `.gz`，没开就传原文件；稳妥做法是两个都传，nginx 会自己挑。

数据库：

```
database/upgrade-2.22.2-member-no-global.sql
```

## 三、执行顺序

1. **先跑 SQL**（幂等，可重复执行）：

   ```bash
   mysql --host=127.0.0.1 --port=3307 --user=root --password=admin -D jsh_pos \
         --default-character-set=utf8mb4 < upgrade-2.22.2-member-no-global.sql
   ```

   SQL 末尾会输出三行自检：

   - `跨店重复会员号` 应为 `0`
   - `member_no 序号` 的 current 应等于库里已有最大数字号
   - `uk_member_no` 应为 `1`（唯一索引已切换成全局）

   如果第一行不是 0，说明历史数据里有两家店生成了同一个号，SQL **不会**改索引，需要先把重复号手工改成别的号，再重跑一次本 SQL。

2. **覆盖后端 dist 与前端文件**。

3. **重启服务**：

   ```bash
   systemctl restart jsh-pos
   ```

4. 浏览器强刷（Ctrl+F5），确认侧栏底部版本号显示 `V20261220t`。

## 四、验收

- 系统管理 → 初始化设置：05 会员号 卡片里是「编号范围：全公司一套流水号，不拼门店码……」，没有"带门店码"开关；样本号是 `000004 / 000005 / 000006` 这种 6 位纯数字。
- 会员管理 → 会员档案：新增一个会员，会员号应为 6 位纯数字，不是 `00` 开头 8 位；列表多出「开卡门店」列，总部开的显示"总部"，门店账号开的显示该门店名。
- 商品档案：「库存门店」选 全部门店 → 库存格子按门店逐行列出，三家店三行；选某一家店 → 只显示这一家的数。
- 收银台收一笔款 → 后台 前台销售流水 能看到这一单，带门店列。

## 五、回滚

- 代码：把上一版 `dist` 与 `public` 覆盖回去，重启即可。
- 数据库：本 SQL 只改 `member_no` 号段配置与索引，不改业务数据。要回退需手工把 `sys_config` 的 `code.member.store_code` 改回 1、并把 `uk_member_no` 换回 `uk_store_member_no`，一般不需要。

## 六、已知未改

- 商品档案表格列多，在 1366 及以下窄屏、且左侧类别树展开时，表格仍会横向滚动（这是列数决定的，不是本次引入）。要彻底去掉得合并「采购/配送/批发因子」三列或改成双行卡片式，需要你点头再动。
- 本地测试库库存被卖成负数（罗庄 -2 / -3 / -24），要不要做一次盘盈由你定。
