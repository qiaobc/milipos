<#
.SYNOPSIS
  把 CNB 上当前的 main / release 内容同步成 GitHub 第三源的「单提交快照」。

.DESCRIPTION
  管什么：发布链路的最后一环。本机（Windows）连不上 github.com，只有老机能通，
  所以这里把同目录的 sync-github-server.sh 原样喂给老机的 bash 执行，老机去克隆 CNB、造孤立快照、推 GitHub。
  脚本随仓库走，老机上不落地任何文件，改脚本不用登服务器。

  为什么只推快照：GitHub 是公开库，历史里有早期明文密码与内网信息，所以只推当前内容（每次 1 个提交）。

  失败策略：同步失败不影响已完成的发布，因此 make_release_branch.ps1 调用时带 -NoFail 只报警告。

.PARAMETER Server
  老机 SSH 地址（用户@主机）。

.PARAMETER KeyFile
  发布同步专用私钥（只授权这一台机器，不用于其它用途）。

.PARAMETER RemoteEnv
  老机后端 .env 路径，里面存着 CNB 与 GitHub 两套源配置。

.PARAMETER NoFail
  同步失败只打警告、不抛异常（发布链路上必须用这个，避免把已成功的发布判成失败）。

.EXAMPLE
  .\sync-github.ps1
  .\sync-github.ps1 -NoFail
#>
param(
  [string]$Server = 'root@47.104.144.149',
  [string]$KeyFile = "$env:USERPROFILE\.ssh\mili_sync_ed25519",
  [string]$RemoteEnv = '/www/wwwroot/jsh-pos/backend-nestjs/.env',
  [switch]$NoFail
)

$ErrorActionPreference = 'Stop'

$shPath = Join-Path $PSScriptRoot 'sync-github-server.sh'
if (-not (Test-Path -LiteralPath $shPath)) { throw "缺少服务器端脚本：$shPath" }
if (-not (Test-Path -LiteralPath $KeyFile)) { throw "缺少 SSH 私钥：$KeyFile（发布同步专用）" }

# 坑一（踩过两次）：不能用 `$脚本内容 | ssh ...` 的管道喂脚本。
# Windows PowerShell 往原生进程写标准输入时会掺进 \r，老机 bash 收到只剩 \r 的空行就报
# `$'\r': command not found`，退出码 127 —— 命令其实全跑完了，脚本却判成失败。
# 这里改成 Start-Process 的 -RedirectStandardInput，直接把这个 .sh 文件当字节流喂进去，
# 文件本身是 LF，老机拿到的就是原始内容，中文注释与中文提交说明都不会被转码破坏。
$sshArgs = @(
  '-i', $KeyFile,
  '-o', 'BatchMode=yes',
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'ConnectTimeout=15',
  $Server,
  "bash -s -- $RemoteEnv"
)

$outFile = Join-Path $env:TEMP 'mili-gh-sync.out'
$errFile = Join-Path $env:TEMP 'mili-gh-sync.err'
Remove-Item $outFile, $errFile -Force -ErrorAction SilentlyContinue

Write-Output "同步 GitHub 第三源（经老机 $Server 执行）…"

$p = Start-Process -FilePath 'ssh' -ArgumentList $sshArgs -RedirectStandardInput $shPath `
  -RedirectStandardOutput $outFile -RedirectStandardError $errFile -NoNewWindow -PassThru -Wait
$code = $p.ExitCode

$out = ''
if (Test-Path $outFile) { $out += (Get-Content -LiteralPath $outFile -Raw -Encoding utf8) }
if (Test-Path $errFile) { $out += (Get-Content -LiteralPath $errFile -Raw -Encoding utf8) }
Remove-Item $outFile, $errFile -Force -ErrorAction SilentlyContinue

$out.Trim()

if ($code -ne 0) {
  if ($NoFail) {
    Write-Warning "GitHub 第三源同步失败（退出码 $code），本次发布结果不受影响，可稍后手动重跑 sync-github.ps1"
  } else {
    throw "GitHub 第三源同步失败，退出码 $code"
  }
} else {
  Write-Output 'GitHub 第三源已同步'
}
