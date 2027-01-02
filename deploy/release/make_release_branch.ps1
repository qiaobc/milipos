<#
.SYNOPSIS
  生成并推送 release 分支：只放「跑得起来的产物」，供后台一键升级直接下载覆盖。

.DESCRIPTION
  这个脚本管的是发布链路，不是业务代码。它做的事：
    1) 发布前自检：frontend/app 片段拼接结果必须与 public/vendor/app.js 逐字节一致（tools/split-app.js --check）
    2) 同步静态资源的 .gz 预压缩（gz_sync.js，源文件比 .gz 新就重压）
    3) 收集 dist + public（排除 download 安装包目录与 views 源片段）+ package.json/lock + 本版升级 SQL + VERSION.txt + 更新说明.md
    4) 校验「更新说明.md 里有 ## <当前版本号> 小节」，缺了直接中止（升级页说明会空白，1.39.1/1.39.2 就是漏了这一步）
    5) 生成 VERSIONS.json（可选版本清单：后台「只升到某一版」靠它），推版本分支与 release 并补全清单

  分支形态（1.54.17 定稿，一版一分支）：
    - 一个版本一条分支 v<版本号>，内容就是这一版的运行产物，只覆盖自己那条分支（push --force 安全）；
    - release 只当「最新版入口」，每次允许重建，升级器取最新版就是取 release 的归档，不靠它的历史；
    - 可选版本清单里每个版本的 sha 指向对应 v<版本号> 分支的提交。分支 ref 在，提交就不会被回收，
      所以「只升到某一版」按 sha 取归档永远取得到，不同商户才能各自挑不同版本。
  为什么不用「浅克隆 release 再追加提交」：CNB 的 git-upload-pack 在发版机上实测十几分钟不返回，
  一发布就卡死；而 HTTP 归档下载和 push 都是秒级。发布改成完全在本地造提交，不 clone、不 fetch。
  1.54.15 升级失败的根因（清单 sha 指向 main 上的源码提交，按 sha 取到的包里没有 dist）也在这里拦住。

  发布产出物边界：本脚本只推 release 分支到 $Repo（默认 CNB）。Gitee / Codeup / GitHub 备用源只同步
  「最新那一版」（见 sync-github.ps1 与 README.md），历史版本只有主源 CNB 可取。
  一键升级那一下永远由用户自己在后台点，脚本不代点 POST /api/upgrade/apply。

.PARAMETER Token
  CNB 访问令牌（repo-code:rw）。

.PARAMETER Repo
  目标仓库地址，默认 CNB 主仓 https://cnb.cool/qiaobc/bldpos.git。

.PARAMETER Src
  源码根目录。不传就按脚本位置推算（deploy\release 的上两级），换机器克隆到哪都能跑。

.PARAMETER Branch
  产物分支名，默认 release。

.PARAMETER Message
  首个提交的说明，不传就是「release: V<版本> 运行产物（dist+public）」。

.PARAMETER AllowNoNotes
  应急开关：确实写不了更新说明时才加。正常情况没有说明就别发版。

.PARAMETER SkipTests
  应急开关：跳过发布前置的 typecheck + jest。默认不跳——2026-12-30 的自动化检测发现
  「测试红了好几周没人看」，所以发分支前先跑一遍，红就直接中止。

.PARAMETER RebuildBranch
  历史参数，已无实际作用（一版一分支后每次都是用 --force 覆盖自己那条版本分支，本来就不接旧历史）。
  保留只为兼容老的发布命令，传了只打一行提示。
#>
param(
  [Parameter(Mandatory = $true)][string]$Token,
  [string]$Repo = 'https://cnb.cool/qiaobc/bldpos.git',
  [string]$Src = '',
  [string]$Branch = 'release',
  [string]$Message,
  [switch]$AllowNoNotes,
  [switch]$SkipTests,
  [switch]$RebuildBranch
)

$ErrorActionPreference = 'Stop'

# 源码根：不传就按「脚本在 <源码根>\deploy\release 下」推算，避免写死 D 盘路径导致换机器就跑不了
if (-not $Src) { $Src = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent }
$be = Join-Path $Src 'backend-nestjs'
if (!(Test-Path (Join-Path $be 'dist\main.js'))) { throw "找不到 $be\dist\main.js，先编译再打包（npm run build）" }

$verFile = Join-Path $Src 'VERSION.txt'
$ver = if (Test-Path $verFile) { (Get-Content -LiteralPath $verFile -Raw).Trim() } else { 'unknown' }

$tmp = Join-Path $env:TEMP ('bldpos_rel_' + (Get-Date -Format 'yyyyMMdd_HHmmss'))
if (-not $tmp) { throw '临时目录变量为空，不敢往下删东西' }
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }

# 发布分支怎么长（1.54.17 定稿，一版一分支）：
# 早期每次 git init 造孤儿提交再 push --force 覆盖 release，旧提交全变不可达，
# 「只升到某一版」选到旧版本就取不到包（1.54.15 升级失败就是这么来的）。
# 1.54.16 试过「浅克隆 release 再追加父提交」，但 CNB 的 git-upload-pack 在发版机上实测
# 十几分钟不返回，发一次版卡死一次；而 HTTP 归档下载和 push 都只要一两秒。
# 所以现在改成：本次产物打进一个本机临时仓，push 到 v<版本号> 独立分支（force 只覆盖自己），
# release 再 force 成最新版入口。历史靠 v<版本号> 的 ref 活着，清单里的 sha 就指这些提交。
$repoUrl = $Repo -replace '^https://', "https://cnb:$Token@"
if ($RebuildBranch) { Write-Host '[info] -RebuildBranch 已无作用（现在每次都是独立版本分支，不接旧历史）' -ForegroundColor Yellow }
New-Item -ItemType Directory -Path $tmp -Force | Out-Null
& git -C $tmp init --initial-branch=main 2>&1 | Out-Null
$verBranch = "v$ver"
Write-Output "本次产物仓已建好：版本分支 $verBranch，入口分支 $Branch（不 clone 远端，发布不再等 git 打包）"

# 先把 .gz 和源文件对齐：后端对 html/js/css 优先发同名 .gz，
# 只改源文件不重压的话，客户浏览器会一直拿到旧页面（本次就踩过这个坑）
$nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $nodeExe) {
  $cand = Get-ChildItem "$env:LOCALAPPDATA\Doubao\User Data\sandbox_runtime\bases\*\node\node.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cand) { $nodeExe = $cand.FullName }
}
if ($nodeExe) {
  # 发布前置（1.44.23 起）：typecheck + 单元测试必须全绿，红就不许发分支。
  # 起因：2026-12-30 的代码自动化检测报告发现 jest 早就红了（open-guard 整套不跑、
  # upgrade-sql 因登记簿缺行报错），但没人看，包照样发出去——发版安全不能靠人工记忆。
  # 应急确实要跳（比如只改前端静态资源）就加 -SkipTests，输出里会留一行黄字痕迹。
  if ($SkipTests) {
    Write-Host '[precheck] 已按 -SkipTests 跳过 typecheck / jest' -ForegroundColor Yellow
  } else {
    & $nodeExe (Join-Path $be 'node_modules\typescript\bin\tsc') --noEmit -p (Join-Path $be 'tsconfig.json')
    if ($LASTEXITCODE -ne 0) { throw '发布前置失败：typecheck 有错，已中止发布' }
    Push-Location $be
    try {
      & $nodeExe (Join-Path $be 'node_modules\jest\bin\jest.js') --runInBand
      if ($LASTEXITCODE -ne 0) { throw '发布前置失败：jest 有用例没过，已中止发布' }
    } finally {
      Pop-Location
    }
  }

  # 发布前必跑的自检（1.34.0 起）：frontend/app 下 50 个片段的拼接结果，
  # 必须与要发出去的 public/vendor/app.js 逐字节一致，且每个片段都带文件头。
  # 防的是「有人直接改产物、或改了片段忘了重新 build」——这种包发出去，页面行为和源码对不上，事后查不出原因。
  & $nodeExe (Join-Path $be 'tools\split-app.js') --check
  if ($LASTEXITCODE -ne 0) { throw '片段与产物自检没通过（tools/split-app.js --check），已中止发布' }
  & $nodeExe (Join-Path $PSScriptRoot 'gz_sync.js') (Join-Path $be 'public')
} else {
  Write-Warning '没找到 node，跳过 .gz 同步；改了 index.html 这类文件请手工重压'
}

$dst = Join-Path $tmp 'backend-nestjs'
New-Item -ItemType Directory -Path $dst -Force | Out-Null

& robocopy "$be\dist" "$dst\dist" /E /NFL /NDL /NJH /NJS /NP | Out-Null
# views 是页面片段的源码，产物 index.html 已经拼好了，包里不带
& robocopy "$be\public" "$dst\public" /E /XD download views /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -gt 7) { throw "robocopy 复制失败，退出码 $LASTEXITCODE" }

foreach ($f in @('package.json', 'package-lock.json')) {
  if (Test-Path (Join-Path $be $f)) { Copy-Item (Join-Path $be $f) $dst -Force }
}

# 随包带出本版本的升级 SQL：升级器从解包目录的 sql/ 子目录读（按文件名排序逐条执行，
# 同版本同文件只跑一次，记在 sys_upgrade_sql），所以只放「当前版本号打头」的那几个脚本，
# 历史版本的脚本绝不重复带，否则会被当成本次新脚本再跑一遍。
$sqlDst = Join-Path $dst 'sql'
$verSql = @(Get-ChildItem (Join-Path $Src 'database') -Filter "upgrade-$ver*.sql" -File -ErrorAction SilentlyContinue)
if ($verSql.Count) {
  New-Item -ItemType Directory -Path $sqlDst -Force | Out-Null
  $verSql | ForEach-Object { Copy-Item $_.FullName $sqlDst -Force }
  Write-Output ("随包带出 SQL {0} 个：{1}" -f $verSql.Count, (($verSql | ForEach-Object { $_.Name }) -join ', '))
} else {
  Write-Output "本版本没有 database\upgrade-$ver*.sql，包里不带 SQL"
}
if (Test-Path $verFile) { Copy-Item $verFile $tmp -Force }

# 更新说明：源码根的「更新说明.md」随包带出去（release 里叫 UPDATE_NOTES.md），
# 后台检查更新时按版本取出这一段，显示成「本次更新简介」
$notesFile = Join-Path $Src '更新说明.md'
if (Test-Path $notesFile) {
  Copy-Item $notesFile (Join-Path $tmp 'UPDATE_NOTES.md') -Force
} else {
  Write-Warning "没找到 $notesFile，本版升级页不会显示更新简介"
}

# 发布前必检（2026-12-28 加）：更新说明.md 里必须有一节「## <当前版本号>」。
# 后台升级页是按版本号从 UPDATE_NOTES.md 里切段的（pickNotes 认 ^## v?x.y.z），
# 这个版本号没有小节，页面「本次更新简介」就整段空白——1.39.1 / 1.39.2 发布时就是漏了这一步，
# 升完上去客户看不到改了什么。所以宁可在这里拦住，也不要再发一个「没有说明」的包。
if (Test-Path $notesFile) {
  $notesText = Get-Content -LiteralPath $notesFile -Raw
  $hit = [regex]::IsMatch($notesText, ('(?m)^##[ \t]+v?' + [regex]::Escape($ver) + '([ \t]|\r?$)'))
  if (-not $hit) {
    if ($AllowNoNotes) {
      Write-Warning "更新说明.md 里没有 ## $ver 这一节，按 -AllowNoNotes 放行；升级页本版说明会是空白"
    } else {
      throw "更新说明.md 里没有「## $ver」这一节，升级页会没有本次更新简介。先在 <源码根>\更新说明.md 顶部按 `"## $ver | yyyy-MM-dd`" 补一段再发布（确实不用写就加 -AllowNoNotes）"
    }
  } else {
    Write-Output "更新说明已带：## $ver"
  }
}

# 可选版本清单：后台要支持「只升到 1.16.9、不跟最新」，就得知道每个历史版本对应的 commit。
# 归档只能按 ref/sha 取，而平台接口列不出 release 的历史，所以清单在仓库里累积（deploy\release\versions.json），
# 每次发布时把「已发布过的历史」写进 release 根的 VERSIONS.json；本次的 sha 要 push 完才知道，
# 所以本次只回写到本地清单，下次发布再带给 release。
$verList = Join-Path $PSScriptRoot 'versions.json'
$hist = @()
if (Test-Path $verList) {
  try {
    $rawList = Get-Content -LiteralPath $verList -Raw | ConvertFrom-Json
    # 文件写成 { "versions": [...] }，也兼容裸数组
    $arr = if ($rawList -is [array]) { $rawList } else { $rawList.versions }
    $hist = @($arr | Where-Object { $_ -and $_.version -and $_.sha })
  } catch { Write-Warning "versions.json 解析失败，本轮按空清单处理：$($_.Exception.Message)" }
}
if (-not $hist.Count) { Write-Warning "可选版本清单是空的（$verList），本次 release 里 VERSIONS.json 就没有历史可选" }
$histOut = @($hist | Where-Object { $_.version -ne $ver } | ForEach-Object {
  [ordered]@{ version = "$($_.version)"; sha = "$($_.sha)"; date = "$($_.date)" }
})
$versJson = [ordered]@{ versions = $histOut } | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText((Join-Path $tmp 'VERSIONS.json'), $versJson, (New-Object System.Text.UTF8Encoding($false)))
Write-Output ("可选版本清单：release 带出 {0} 个历史版本（本次 {1} 的 sha 发布后回写本地，下次带上）" -f $histOut.Count, $ver)

$notes = @"
# 运行产物分支（$Branch 入口 / $verBranch 版本锚点）

这个分支只放**跑得起来的产物**，不放源码，供后台「一键升级」直接下载覆盖。

目录结构与线上部署一致：

``````
backend-nestjs/dist/        Node 编译产物（src 的 JS）
backend-nestjs/public/      前端静态页与资源（不含 download 安装包目录、不含 views 源片段）
backend-nestjs/sql/         本版本要执行的升级 SQL（升级器按文件名顺序跑，同版本同文件只跑一次）
backend-nestjs/package.json
backend-nestjs/package-lock.json
VERSION.txt                 当前版本号：$ver
``````

下载归档（私有仓库，请求需带访问令牌）：

``````
curl -H "Authorization: Bearer <TOKEN>" \
  https://api.cnb.cool/qiaobc/bldpos/-/git/archive/$Branch.tar.gz
``````

升级步骤：解压后按同名路径覆盖到站点 backend-nestjs 目录，然后重启服务。

源码在 ``main`` 分支；这份产物同时挂在 ``$verBranch``（这一版长期的锚点，可选版本清单里的 sha 就指向它）
和 ``$Branch``（最新版入口，每次发布整体替换）上，均由 ``deploy\release\make_release_branch.ps1`` 自动生成，不要手工改。
"@
Set-Content -LiteralPath (Join-Path $tmp 'RELEASE.md') -Value $notes -Encoding utf8

$msg = if ($Message) { $Message } else { "release: V$ver 运行产物（dist+public）" }
Push-Location $tmp
try {
  if (!(Test-Path (Join-Path $tmp '.git'))) { git init --initial-branch=main 2>&1 | Out-Null }
  git add -A
  # --allow-empty：同版本内容一个字没变时也要落一个提交（重发同一版得有个落点）
  git -c user.name=cnb -c user.email=cnb@local commit --allow-empty -m $msg 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw '提交失败，产物仓没落成，发布中止' }
  $env:GIT_TERMINAL_PROMPT = '0'
  $url = $Repo -replace '^https://', "https://cnb:$Token@"
  # 坑：脚本开头是 $ErrorActionPreference='Stop'，git 往 stderr 打一行 'remote: ...' 会被 PowerShell
  # 当成终止错误直接中断发布（1.30.0 就栽在这，release 已推上去但清单没补、脚本报错退出）。
  # 所以推送这段临时降回 Continue，只认退出码。
  $ErrorActionPreference = 'Continue'
  # 推送前先校验产物：清单里记的 sha 必须是「带 dist 的产物提交」，
  # 1.54.15 那条记成了 main 上的源码提交，后台照它取包只有源码树，报「没有 dist」、四个源全挂。
  # 在本地拦住，不通过就不推，别把废提交推到远端再回滚。
  $head = "$(git rev-parse HEAD)".Trim()
  git cat-file -e "${head}:backend-nestjs/dist/main.js" 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "提交 $head 里没有 backend-nestjs/dist/main.js，不是产物提交，拒绝推送" }
  # 一次推两个 ref：版本分支 v<版本号>（--force 只覆盖自己这条，别的版本分支一点不受影响）
  # 和 release（最新版入口，整体替换没关系，历史版本靠各自的版本分支存着）。
  # 必须带 http.version=HTTP/1.1：这台机器走 HTTP/2 推大仓会长时间卡住。
  $o = git -c credential.helper= -c http.version=HTTP/1.1 push --force $url "HEAD:refs/heads/$verBranch" "HEAD:refs/heads/$Branch" 2>&1 | Out-String
  $pushCode = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  $o.Trim()
  if ($pushCode -ne 0) { throw "推送失败，退出码 $pushCode（版本分支 $verBranch / 入口分支 $Branch）`n$o" }
  Write-Output "OK  版本 $ver -> 分支 $verBranch + $Branch  提交 $head"
  # 完整 40 位 sha：短 sha 以后可能撞前缀，归档接口按完整 sha 取最稳
  $shaFull = $head
  $histNext = @($hist | Where-Object { $_.version -ne $ver }) + @([ordered]@{ version = $ver; sha = $shaFull; date = (Get-Date -Format 'yyyy-MM-dd') })
  $histNext = $histNext | Where-Object { $_.version } | Sort-Object { [version]($_.version) }
  # 第一次推送时还不知道本次的 sha，所以清单里缺本次版本（1.28.5 就是这么漏掉的）。
  # 这里把刚拿到的 sha 补进 release 的 VERSIONS.json 再推一次，清单当次就完整：
  # 「升级到版本」才能从旧版直接挑到中间某一版，而不是永远只有最新那一档。
  $histOut2 = @($histNext | ForEach-Object {
    [ordered]@{ version = "$($_.version)"; sha = "$($_.sha)"; date = "$($_.date)" }
  })
  $versJson2 = [ordered]@{ versions = $histOut2 } | ConvertTo-Json -Depth 4
  [System.IO.File]::WriteAllText((Join-Path $tmp 'VERSIONS.json'), $versJson2, (New-Object System.Text.UTF8Encoding($false)))
  git add -A 2>&1 | Out-Null
  git -c user.name=cnb -c user.email=cnb@local commit --allow-empty -m "release: V$ver 可选版本清单补全" 2>&1 | Out-Null
  $ErrorActionPreference = 'Continue'
  # 清单提交只推 release 入口：版本分支留着指向「初版提交」，清单里记的 sha 与 v<版本号> 一致，好追溯
  $o2 = git -c credential.helper= -c http.version=HTTP/1.1 push --force $url "HEAD:refs/heads/$Branch" 2>&1 | Out-String
  $pushCode2 = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  if ($pushCode2 -ne 0) { throw "清单二次推送失败，退出码 $pushCode2`n$o2" }
  Write-Output "可选版本清单已含本次版本：$ver = $shaFull"
  $nextJson = [ordered]@{ versions = @($histNext) } | ConvertTo-Json -Depth 4
  [System.IO.File]::WriteAllText($verList, $nextJson, (New-Object System.Text.UTF8Encoding($false)))
  Write-Output "已记入可选版本清单：$ver = $shaFull（$verList）"

  # ===== 同步 GitHub 第三源（A 方式：发完版自动推一份）=====
  # 本机（Windows）连不上 github.com，真正推包由老机执行：拉 CNB 当前内容 → 造单提交快照 → 推 GitHub。
  # 只推当前内容不带历史，因为 GitHub 是公开库，老提交里留着早期明文密码与内网信息。
  # 必须带 -NoFail：同步失败只报警告，不能把已经发成功的这一版判成失败（release 已经在 CNB 上了）。
  $syncPs1 = Join-Path $PSScriptRoot 'sync-github.ps1'
  if (Test-Path -LiteralPath $syncPs1) {
    try {
      & $syncPs1 -NoFail
    } catch {
      Write-Warning "GitHub 第三源同步异常：$($_.Exception.Message)"
    }
  } else {
    Write-Warning "找不到 $syncPs1，本次跳过 GitHub 第三源同步"
  }
} finally {
  Pop-Location
}
