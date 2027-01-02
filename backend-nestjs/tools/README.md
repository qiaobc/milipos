# tools 目录说明

本目录都是一次性或历史脚本，**不参与运行时**。改业务代码时不需要跑这里的任何文件，除非下表说明。

| 文件 | 状态 | 说明 |
|---|---|---|
| `build-app.js` | 需要时用，但当前不可用 | 设计用途：把 `public/vendor/app.js` 用 esbuild 降级到 ES2016 生成 `app.legacy.js`。**本机 node_modules 里没有 esbuild**，直接跑会报 MODULE_NOT_FOUND。装回 esbuild（`npm i -D esbuild`）后才可用。 |
| `build-html.js` | **已废弃，禁止运行** | 会把 `public/views/**` 拼成 `index.html`。而 `views/` 已在 2026-12-24 归档（见 `D:\零售系统-V1.0.0\_archive_20261224\public-views`），现在跑它只会生成残缺页面，覆盖线上首页。 |
| `split-html.js` | **已废弃** | 反向操作，把 `index.html` 拆成 `views/**`。同理不再使用。 |
| `_tc_block.js` `_tc_patch.js` `_tc_pos_patch.js` `_tc_pos_view.js` `_tpl_patch.js` | 一次性补丁，已完成 | 次卡/小票模板功能上线时用正则改文件的历史脚本，功能已进正式代码，不要重复跑（会把老代码片段重新写回文件）。 |

## 现在的页面在哪

- 后台全部页面：`public\index.html`（单文件，含 74 个弹窗）
- 前端逻辑：`public\vendor\app.js`
- 老内核兼容包：`public\vendor\app.legacy.js`，**改完 app.js 必须手工同步一份**（同逻辑、ES2016 语法）
- 样式：`public\vendor\style.css`

## app.legacy.js 的双份维护约定

`app.legacy.js` 目前是手工维护的第二份，不是构建产物。改 `app.js` 时：

1. 同样的改动要在 `app.legacy.js` 里再做一遍（可选链 `?.` 改 `var x = a && a.b`、`async` 改 Promise 链、箭头函数可保留）。
2. 改完在无痕窗口打开 `/pos` 用老内核 UA 或安卓收款机验一次。

漏改一份的后果：老安卓收款机上功能不生效或少一段逻辑，Windows 收银台不受影响。
