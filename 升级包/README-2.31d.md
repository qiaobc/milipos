# 零售系统 2.31d 升级包 —— 收银台「米」按钮（太米积分登录 / 自动保活）

## 这版改了什么

2.31c 的登录入口在「收款弹窗 → 太米积分 → 积分登录」里，等于每单都要点一次，不符合实际业务。
2.31d 把登录入口搬到**购物车标题栏最上方**，做成一个「米」字按钮：

| 状态 | 按钮外观 | 点开看到 |
| --- | --- | --- |
| 太米后台已登录 | 绿色实心「米」，右下角亮点 | 已登录门店 + 登录时间，可「重新登录」或「关闭」 |
| 太米后台未登录 | 灰色「米」 | 直接展开登录表单（门店编号 / 操作员账号 / 密码 / 图形验证码） |

- **登录一次就够了**：收银台每 **3 分钟**自动调一次保活接口（`POST /api/taimi/pos/keepalive`），
  用已有会话访问一个需要登录的太米页面，让太米服务端会话不过期。
- 真掉线（被顶号 / 太米闲置超时）时，「米」按钮自动变灰，并弹提示「太米积分登录已过期，请点购物车顶部「米」重新登录」；
  网络抖动、太米接口临时不可达**不会**误判掉线。
- 收款弹窗里不再放登录表单，只剩一行状态 + 「去登录」按钮（点了直接打开「米」弹窗），
  查积分碰到会话失效也会自动弹出登录框。
- 登录账号密码仍然可以勾选「保存账号密码」，加密写在付款方式配置里；密码留空表示沿用已保存的。

## 安装（三步）

1. 备份后覆盖文件（包内目录结构与线上一致，直接对 `backend-nestjs` 解压覆盖即可）。
2. 重启后端：`systemctl restart jsh-pos`（Windows 本地：杀掉 54619 进程后 `node dist/main.js` 重启）。
3. 前端强制刷新：Ctrl + F5。版本串已抬到 **`?v=20261217zs`**，不刷新会用到旧缓存。

本次只增量覆盖，无需再跑 SQL（`taimi_session` / `taimi_point_log` 是 2.31 建好的）。

## 文件清单

```
dist/modules/taimi/taimi.gateway.js       保活 ping + 掉线判定加强
dist/modules/taimi/taimi.service.js       posKeepalive() / 失败日志
dist/modules/taimi/taimi.controller.js    POST /api/taimi/pos/keepalive
src/modules/taimi/taimi.gateway.ts        源码
src/modules/taimi/taimi.service.ts        源码
src/modules/taimi/taimi.controller.ts     源码
public/views/pos.html                     购物车标题栏「米」按钮
public/views/modals/modal-taimiLogin.html 新增：米登录弹窗
public/views/modals/modal-posPay.html     去掉登录面板，改为状态 + 去登录
public/vendor/app.js(.gz)                 posTaimi 状态、保活定时器、登录弹窗逻辑
public/vendor/style.css(.gz)              .taimi-mi-btn / .taimi-login-* 样式
public/page.tpl.html / index.html(.gz)     版本串 20261217zs
README-2.31d.md / 截图/
```

## 接口

- `POST /api/taimi/pos/keepalive`（权限 `pos:sell`）：有会话就 ping 太米并回写新 cookie；掉线则清 `login_at`
  并返回 `loggedIn:false`。返回结构与 `pos/status` 一致，前端直接拿它刷新按钮状态。

## 本地验证记录（2026-12-17）

1. `pos/status` 与 `pos/keepalive` 均正常返回；保活单次约 0.6 s，`taimi_session.last_active` 同步刷新。
2. 把会话 cookie 改成假值：keepalive 返回 `loggedIn:false`，按钮变灰；恢复真实 cookie 后又返回 `loggedIn:true`，
   证明掉线判定不是「永远在线」，也不会误杀。
3. 收银台（cashier 令牌调接口、admin 在窗口里点）：
   - 未登录：灰色「米」→ 点开是登录表单，门店编号 0207579、账号 jianbinshihua 自动带出，密码显示「已保存，留空不修改」；
   - 取验证码 → 输错 → 红条「登录失败：验证码错误」并自动换图；
   - 再取一张，输入正确 → 绿条「已登录：…（2026-12-17 18:03）」，按钮变绿实心，提示「登录成功，可以查积分收款了」。
4. 掉线判定补强：太米会话失效时 `memberList` 是 302 到登录页（页面里没有 `doLogin` 字样，老规则抓不到），
   现在按登录页特征 `js_form` / `verify_code` 识别，避免「明明掉线还显示已登录」。

## 已知限制

- 保活只能维持会话，不能凭空造会话：太米主动让会话失效（顶号、风控、后台点退出）时仍要人工过一次图形验证码。
- 同一付款方式共用一套太米会话；后台「获取验证码」会把收银台这边的登录态顶掉（太米机制决定）。
- 收款弹窗里的「太米积分」仍是整单抵扣，组合支付（积分抵一部分 + 现金补差）未做。
