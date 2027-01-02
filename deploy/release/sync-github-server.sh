#!/bin/bash
# 米粒零售 · GitHub 第三源同步（在老机上执行，由 sync-github.ps1 通过 ssh 传进来跑）
#
# 管什么：把 CNB 上当前的 main / release 内容做成「单提交快照」推到 GitHub，供后台第三升级源取包。
# 关键表：无。只读后端 .env 里的升级源配置，不碰数据库。
#
# 为什么是孤立提交（--orphan）而不是普通推送：
#   仓库历史里留着早期明文密码与内网信息，GitHub 又是公开库，所以这里每次只把「当前内容」
#   做成一个没有父提交的快照推上去，历史永远只有 1 条，旧内容一个字节都不过去。
# 为什么必须 --force：
#   每次快照都是全新的无父提交，与上次没有共同祖先，不 force 会被 GitHub 判成 non-fast-forward。
#   代价是每推一次 sha 都会变，这不影响升级源：服务端按 ref=release 取最新 tarball，不认固定 sha。
#
# 用法：bash sync-github-server.sh [/path/to/backend-nestjs/.env]

set -u

ENV_FILE="${1:-/www/wwwroot/jsh-pos/backend-nestjs/.env}"

# 从 .env 取一项：只认 key=value 的第一行写法，去掉可能的引号与 Windows 回车
read_env() {
  grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '\r' | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}

CNB_REPO="$(read_env UPGRADE_GIT_REPO)"
CNB_TOKEN="$(read_env UPGRADE_GIT_TOKEN)"
GH_REPO="$(read_env UPGRADE_GIT_MIRROR2_REPO)"
GH_REF="$(read_env UPGRADE_GIT_MIRROR2_REF)"
GH_TOKEN="$(read_env UPGRADE_GIT_MIRROR2_TOKEN)"
GH_REF="${GH_REF:-release}"

if [ -z "$CNB_REPO" ] || [ -z "$CNB_TOKEN" ]; then
  echo "缺少 CNB 源配置（UPGRADE_GIT_REPO / UPGRADE_GIT_TOKEN），无法同步" >&2
  exit 2
fi
if [ -z "$GH_REPO" ] || [ -z "$GH_TOKEN" ]; then
  echo "缺少 GitHub 源配置（UPGRADE_GIT_MIRROR2_REPO / _TOKEN），跳过同步" >&2
  exit 3
fi

TMP="$(mktemp -d /tmp/mili-gh-sync.XXXXXX)"
trap 'rm -rf "$TMP"' EXIT

echo "源头 CNB：$CNB_REPO   目标 GitHub：$GH_REPO @ $GH_REF"

# 浅克隆：只要两个分支的最新内容，不需要任何历史（也不需要旧提交里的东西）
git clone --depth 1 --no-single-branch -q \
  "https://cnb:${CNB_TOKEN}@cnb.cool/${CNB_REPO}.git" "$TMP/repo" || {
    echo "从 CNB 克隆失败，检查网络或令牌" >&2
    exit 4
  }

cd "$TMP/repo" || exit 4

VER="$(git show "origin/main:VERSION.txt" 2>/dev/null | tr -d '\r\n')"
[ -z "$VER" ] && VER="$(git show "origin/${GH_REF}:VERSION.txt" 2>/dev/null | tr -d '\r\n')"
[ -z "$VER" ] && VER="unknown"
echo "待同步版本：$VER"

# 提交者身份写死，保证不同机器跑出来的快照行为一致
git config user.name "米粒零售发布"
git config user.email "release@mili.local"

# 把某个来源分支的内容压成一个无父提交，返回短 sha
snapshot() {
  local br="$1" src="$2" msg="$3"
  git checkout -q -f --orphan "$br" "$src" || return 1
  git add -A || return 1
  git commit -q -m "$msg" || return 1
  git rev-parse --short HEAD
}

M_SHA="$(snapshot snap_main origin/main "米粒零售管理系统 ${VER} 当前版本快照（仅本次内容；完整提交历史在 CNB 主源）")"
if [ -z "$M_SHA" ]; then echo "生成 main 快照失败" >&2; exit 5; fi

R_SHA="$(snapshot snap_release "origin/${GH_REF}" "米粒零售管理系统 ${VER} 发布包快照（${GH_REF} 分支内容；完整历史在 CNB 主源）")"
if [ -z "$R_SHA" ]; then echo "生成 release 快照失败" >&2; exit 5; fi

echo "快照已生成：main=$M_SHA  $GH_REF=$R_SHA"

# 推送：令牌直接放在 URL 的账号位置（这个细分令牌认这种写法；x-access-token: 前缀会拿到空响应）。
# 坑一：整包 30MB 以上，git 默认 postBuffer 只有 1MB 且走 HTTP/2，国内链路上容易被中间设备掐断，
#       表现为 'Empty reply from server'。这里把缓冲放到 500MB、压回 HTTP/1.1。
# 坑二：这条链路是间歇性中断（同一套参数，一次成功一次断），所以必须重试；
#       而且两个分支分开推，别让 main 的失败连累 release —— 升级源只认 release。
set -o pipefail

push_one() {
  local loc="$1" rem="$2" i
  for i in 1 2 3; do
    if git -c http.postBuffer=524288000 -c http.version=HTTP/1.1 -c http.lowSpeedLimit=0 \
        push -f "https://${GH_TOKEN}@github.com/${GH_REPO}.git" \
        "refs/heads/${loc}:refs/heads/${rem}" 2>&1 | tail -3; then
      echo "  -> ${rem} 推送成功（第 ${i} 次尝试）"
      return 0
    fi
    echo "  -> ${rem} 第 ${i} 次尝试失败，5 秒后重试" >&2
    sleep 5
  done
  return 1
}

FAILED=0
push_one snap_release "$GH_REF" || FAILED=1
push_one snap_main main || FAILED=1
[ "$FAILED" -ne 0 ] && { echo "部分分支推送失败，稍后可重跑本脚本补齐" >&2; exit 6; }

echo "OK GitHub 第三源已同步：版本 $VER  main=$M_SHA  $GH_REF=$R_SHA"
