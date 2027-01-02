# 2.29d 收银门店改为「按个人档案」，只有总部 000 能选

日期：2026-12-17　版本号：?v=20261217z

## 一、按你的要求重做（2.29c 的“收银员自己选店”已废弃）
- 门店收银员：点「前台收银」直接进收银台，门店取**个人档案里的「所属机构」**，页面只显示「门店：xxx」，没有「切换」按钮，也弹不出选择器
- 总部（000）账号：点「前台收银」仍然先弹选店，默认「000 总部」，可以切到任意启用门店；进收银台后左上角有「切换」
- 收银台门店显示：总部账号=可点按钮；门店账号=只读文本（悬停提示“门店由个人档案（所属机构）指定”）
- 账号没分配门店时：提示“账号未分配门店，请联系管理员在用户管理里设置所属机构”，不再让他自己挑

## 二、后端同步收紧（防止绕过页面伪造门店）
- `auth.middleware`：只有 `user.isHeadquarters` 才认请求头 `X-Store-Id`；门店账号一律用账号绑定门店
- `assertStoreAccess`：门店账号只认个人档案门店（与 2.29 之前一致）
- `currentStoreId()`：总部用所选门店、门店账号用绑定门店；交班/退款/明细查询都走这个口径
- 实测：cashier01（绑定 001）带 `X-Store-Id: 2` 开单 → 仍落 store_id=1，伪造无效（测试单已清理）

## 三、用户管理里把门店说清楚
- 「用户管理 → 编辑 → 所属机构」下新增提示：“收银台按这里的门店开单、扣库存，收银员本人不能改。”
- 管理员改这里就等于改这个收银员的收银门店

## 四、验证（本地 54619，?v=20261217z）
- admin 点收银：弹「选择收银门店」，默认勾 000 总部；确认后显示“门店：总部”+「切换」
- admin 点「切换」→ 选罗庄店：油麦菜 6.58→6.88，提示“已切换到「临沂罗庄店」收银”
- cashier01 点收银：无弹窗，直接进入，显示“门店：临沂罗庄店”，无「切换」
- 截图：`截图\2.29d-管理员-收银台总部.png`、`截图\2.29d-收银员-按档案门店.png`

## 五、文件清单（覆盖到部署目录同名路径）
后端（需 restart jsh-pos）：
- backend-nestjs/dist/common/context.js
- backend-nestjs/dist/common/auth.middleware.js
- backend-nestjs/dist/modules/order/order.service.js

前端（含 .gz）：
- backend-nestjs/public/index.html / index.html.gz
- backend-nestjs/public/vendor/app.js / app.js.gz
- backend-nestjs/public/vendor/style.css / style.css.gz
- backend-nestjs/public/views/modals/modal-posStore.html
- backend-nestjs/public/views/modals/modal-user.html
- backend-nestjs/public/views/pos.html
- backend-nestjs/public/page.tpl.html

## 六、备注
- 用户弹窗删「手机号码+地址」「列设置权限」两行、权限复制挪到屏蔽价格行末，这部分沿用 2.29c，已在本地验证通过
