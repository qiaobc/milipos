# 2.29c 用户弹窗精简 + 收银前选门店（本地已验，待上线）

日期：2026-12-17　版本号：?v=20261217y

## 一、用户编辑弹窗（按截图红框删除）
- 删掉「手机号码 + 地址」整行
- 删掉「列设置权限 / 公共列设置」整行
- 「权限复制」入口挪到「屏蔽价格」同一行末尾；复制范围说明去掉“列设置权限”
- 字段仍在库里和接口里保留（只是界面不显示），老数据不受影响

## 二、admin 点收银台：默认收银到总部 000
- 点顶部「前台收银」不再直接进收银台，先弹「选择收银门店」
- 总部账号默认选中「000 总部」，进入后门店按钮显示「门店：总部」，开单、扣库存、交班全部落在 000
- 门店账号默认选中自己那家，同样可以改

## 三、收银员进收银台：必须选一家门店（单选）
- 选择器单选、必填，不选点「进入收银台」会提示“请选择一家收银门店”
- 收银台左上角「门店：xxx 切换」随时可换门店；换店后商品价、库存、促销、交班都跟着切
- 后端配合改造：
  - `auth.middleware`：持 `pos:cashier` 的账号允许用请求头 `X-Store-Id` 指定收银门店（其它场景仍只认账号绑定门店）
  - `context.currentStoreId()`：优先用请求上下文里的有效门店（总部与收银员选店都走这里）
  - `assertStoreAccess()`：按“有效门店”校验，收银员在别家店开的单能正常看明细、退款
  - `order.create()`：开单前校验门店存在且启用，停用门店直接拦下并给出门店名

## 四、验证记录（本地 54619）
- 接口：admin 无 header 开单 → 提示“未指定开单门店：请在收银台选择收银门店后再开单”
- 接口：cashier01（绑定 001）带 `X-Store-Id:2` 开单 → orderStore=2；带 3 → orderStore=3；admin 带 3 → orderStore=3（测试单已清理）
- 页面：admin 点收银 → 弹窗默认勾「000 总部」→ 进收银台显示“门店：总部”
- 页面：收银员点收银 → 弹窗默认勾「001 临沂罗庄店」→ 进收银台显示“门店：临沂罗庄店”
- 收银台点「切换」换到罗庄店后，商品价从 6.58 变 6.88（门店价生效），提示“已切换到「临沂罗庄店」收银”
- 截图见 `截图\2.29c-*.png`

## 五、文件清单（覆盖到部署目录同名路径）
后端（需 restart jsh-pos）：
- backend-nestjs/dist/common/context.js
- backend-nestjs/dist/common/auth.middleware.js
- backend-nestjs/dist/modules/order/order.service.js

前端（含 .gz 预压缩）：
- backend-nestjs/public/index.html / index.html.gz
- backend-nestjs/public/vendor/app.js / app.js.gz
- backend-nestjs/public/vendor/style.css / style.css.gz
- backend-nestjs/public/views/modals/modal-posStore.html（新增）
- backend-nestjs/public/views/modals/modal-user.html
- backend-nestjs/public/views/pos.html
- backend-nestjs/public/page.tpl.html

## 六、注意
- 门店账号现在能选任意启用门店收银（按你的要求）；如果以后要限制“只能选自己店”，说一声就收紧
- 总部账号在除收银台以外的页面仍不带门店范围（看板/报表照旧看全公司），只有收银台按所选门店执行
