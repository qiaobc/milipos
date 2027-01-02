# 运行产物分支（release 入口 / v1.54.18 版本锚点）

这个分支只放**跑得起来的产物**，不放源码，供后台「一键升级」直接下载覆盖。

目录结构与线上部署一致：

```
backend-nestjs/dist/        Node 编译产物（src 的 JS）
backend-nestjs/public/      前端静态页与资源（不含 download 安装包目录、不含 views 源片段）
backend-nestjs/sql/         本版本要执行的升级 SQL（升级器按文件名顺序跑，同版本同文件只跑一次）
backend-nestjs/package.json
backend-nestjs/package-lock.json
VERSION.txt                 当前版本号：1.54.18
```

下载归档（私有仓库，请求需带访问令牌）：

```
curl -H "Authorization: Bearer <TOKEN>" \
  https://api.cnb.cool/qiaobc/bldpos/-/git/archive/release.tar.gz
```

升级步骤：解压后按同名路径覆盖到站点 backend-nestjs 目录，然后重启服务。

源码在 `main` 分支；这份产物同时挂在 `v1.54.18`（这一版长期的锚点，可选版本清单里的 sha 就指向它）
和 `release`（最新版入口，每次发布整体替换）上，均由 `deploy\release\make_release_branch.ps1` 自动生成，不要手工改。
