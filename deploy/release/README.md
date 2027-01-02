# 发布脚本（deploy\release）

米粒零售的发布工具放在这里，跟源码一起入库，换机器克隆下来就能直接发版。
以前放在 `升级包\_tools` 里（那个目录是 `.gitignore` 的临时堆放区），发布前校验只在本机生效，
别人在其他机器发版就绕过了——1.39.1 / 1.39.2 漏写升级说明、1.39.1 重建页面把四源卡片冲掉，
都是「脚本和产物不在仓库里、没人校验」的后果。

## 文件

| 文件 | 作用 |
|---|---|
| `make_release_branch.ps1` | 打包产物并推送 `v<版本号>` 与 `release` 两条分支（发布主入口） |
| `gz_sync.js` | 同步 `public` 下 `.gz` 预压缩文件，源文件比 `.gz` 新就重压 |
| `versions.json` | 可选版本清单（版本号 → 版本分支 `v<版本号>` 的提交 sha），后台「只升到某一版」靠它 |

## 发布流程（固定四步）

1. **本地跑通**：`cd backend-nestjs` → `npm run typecheck` → `node tools/split-app.js --check` → 本地起服务看一眼页面。
2. **推 main**：全源码推到三个仓库的 `main`（CNB 主、Gitee 备、Codeup 备）。
   前端改动记得同时抬缓存串 `?v=<产品版本>.<构建号>`（`public/page.tpl.html`），一次发布只用一个串。
3. **打版本分支 + release**：
   ```powershell
   & .\deploy\release\make_release_branch.ps1 -Token <CNB 令牌> -Message 'release: V1.40.1 …'
   ```
   脚本会自带四项校验：片段与产物逐字节一致、`.gz` 同步、`更新说明.md` 有 `## <版本>` 小节、
   可选版本清单带上历史。缺说明直接中止（应急才加 `-AllowNoNotes`）。
   分支形态（1.54.17 起）：一个版本一条分支 `v<版本号>`，内容是这一版的运行产物，只 force 覆盖自己那条；
   `release` 只当最新版入口，每次整体替换。可选版本清单里的 sha 指向对应 `v<版本号>` 分支的提交，
   分支 ref 在、提交就不会被回收，所以「只升到某一版」按 sha 取归档永远取得到。
   发布过程**不 clone、不 fetch**：CNB 的 `git-upload-pack` 在本机实测十几分钟不返回，一 clone 就卡死发版。
4. **同步备用源**：release 推完把同一个提交 force push 到 Gitee 与 Codeup，兜底才真的可用
   （备用源只保最新一版，历史版本只有主源 CNB 的 `v<版本号>` 分支可取）：
   ```powershell
   git fetch https://cnb:<CNB令牌>@cnb.cool/qiaobc/bldpos.git release:refs/heads/rel_tmp --force
   git push https://qiao-baochun:<Gitee令牌>@gitee.com/qiao-baochun/milipos.git rel_tmp:release --force
   git push https://<Codeup账号>:<Codeup令牌>@milinet-cn-hangzhou.devops.aliyuncs.com/codeup/milipos.git rel_tmp:release --force
   ```
5. **GitHub（第三源）已自动化，不用手推**：`make_release_branch.ps1` 末尾会调 `sync-github.ps1`，
   由老机去 CNB 拉当前内容、做成「单提交快照」（`--orphan`、无父提交、`--force`）推到 GitHub 的 `main` 与 `release`。
   - 为什么只推快照：GitHub 是**公开库**，老提交里有早期明文密码与内网信息，历史一律不跟过去，完整历史只在 CNB。
   - 本机 Windows 连不上 `github.com`（只有 `api.github.com` 通），所以推送必须经老机中转，链路靠专用私钥
     `~/.ssh/mili_sync_ed25519`（只授权老机 root）。
   - 这条链路是间歇性中断的（同一套参数会一次成功一次断），脚本已内置：分支分开推、每支最多重试 3 次、
     `postBuffer=500MB`、压回 HTTP/1.1。手动补跑：`.\deploy\release\sync-github.ps1`。

**一键升级那一下永远由用户自己在后台点。** 不要代点 `POST /api/upgrade/apply`：
连续代点两次会让上一笔升级失去回滚资格（`canRollback` 只保留最近一次成功升级）。
只有升级失败（`status=failed` 或升级后起不来）才由助手介入。

## 踩过的坑（别再犯）

- **改页面只能改 `backend-nestjs/public/views/*.html` 片段，再跑 `node tools/build-html.js` 重建 `index.html`。**
  直接改 `public/index.html` 或 `public/vendor/app.js` 产物，下一次重建就被冲掉（1.39.1 升级源四卡片就是这么丢的）。
- **`app.js` 只能改 `frontend/app` 片段**，改完 `node tools/build-app.js` 再 `node tools/split-app.js --check` 验证逐字节一致。
- **发版前必须在 `更新说明.md` 顶部写 `## <当前版本号> | 日期` 小节**，否则后台升级页「本次更新简介」整块空白。
- **`升级包\` 目录（打包临时产物、截图）不入库**，只有 `.md` 说明保留；发布产出物统一在 `升级包\`，不要写 C 盘。

## 四个仓库

| 源 | 地址 | 用途 |
|---|---|---|
| CNB | `https://cnb.cool/qiaobc/bldpos` | 主源，`v<版本号>` 与 release 都由本脚本推，各版本产物只在这里 |
| Gitee | `https://gitee.com/qiao-baochun/milipos` | 备用源，任意故障自动切换 |
| GitHub | `https://github.com/qiaobc/milipos` | 第三源（公开库）。只放当前版本单提交快照，由 `sync-github.ps1` 经老机自动同步 |
| Codeup | `https://milinet-cn-hangzhou.devops.aliyuncs.com/codeup/milipos` | 备用源（专属版，不能走 HTTP 归档，服务器上 git clone 取包） |

令牌不进仓库，只放各服务器 `.env` 与本地使用时的命令行参数。
