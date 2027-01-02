<#
  build-install-full.ps1
  ------------------------------------------------------------------
  作用：从开发库导出一份「全新机器一次装完」的安装脚本 database\install-full.sql
        结构取开发库全量表结构（含所有历史增量），基础数据取白名单表并清洗测试数据。

  为什么要有这个脚本：
        以前 database\install.sql 只到 80 张表，剩下的 60 多张表全靠 52 个 upgrade-*.sql
        逐个打补丁，新机安装要按版本顺序执行几十个文件，还经常报重复列/缺表。
        这个脚本保证 install-full.sql 永远等于「最新代码需要的完整结构 + 干净基础数据」。

  用法：
        cd D:\零售系统-V1.0.0
        powershell -ExecutionPolicy Bypass -File backend-nestjs\tools\build-install-full.ps1

  参数：
        -SourceDb   开发库名，默认 jsh_pos
        -OutFile    输出文件，默认 database\install-full.sql
        -MysqlBin   mysql.exe 路径
        -DumpBin    mysqldump.exe 路径
        -SkipVerify 跳过装到干净库自检（不建议）

  每次发版改完表结构后跑一次，然后提交 database\install-full.sql 即可。
#>
param(
  [string]$SourceDb = 'jsh_pos',
  [string]$OutFile  = '',
  [string]$MysqlBin = 'D:\BtSoft\mysql\MySQL5.7\bin\mysql.exe',
  [string]$DumpBin  = 'D:\BtSoft\mysql\MySQL5.7\bin\mysqldump.exe',
  [string]$Conn     = '',
  [switch]$SkipVerify
)

# mysql 客户端会把 "Using a password ..." 警告写到 stderr，Stop 模式下会被当成致命错误，这里用 Continue
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)   # D:\零售系统-V1.0.0
if (-not $OutFile) { $OutFile = Join-Path $root 'database\install-full.sql' }

# 连接参数（默认本机开发库）
if (-not $Conn) { $Conn = '--host=127.0.0.1 --port=3307 --user=root --password=admin' }
$connArgs = @($Conn.Split(' ') | Where-Object { $_ }) + @('--default-character-set=utf8mb4')
$mysqlArgs = $connArgs
$dumpArgs  = $connArgs + @('--no-tablespaces','--skip-comments','--skip-lock-tables')

# ---------- 基础数据白名单：表名 => 数据过滤条件（'' 表示全表） ----------
$SeedSpec = [ordered]@{
  'sys_permission'      = ''
  'sys_role'            = ''
  'sys_role_permission' = 'role_id<=5'
  'sys_user'            = "username='admin'"
  'sys_user_role'       = 'user_id=1'
  # sys_config 必须排掉「运行期状态」：初始化标记、客户商户名这些是每台服务器各自产生的，
  # 带进安装包会让新机器一装完就显示「已初始化」，向导不弹、admin/123456 又能直接用。
  'sys_config'          = "store_id=0 AND config_key NOT IN ('setup_completed','setup_completed_at','merchant_name','system_name','store_name')"
  'payment_method'      = ''
  'print_template'      = ''
  'member_category'     = ''
  'member_level'        = ''
  'points_rule'         = ''
  'product_unit'        = ''
  'product_grade'       = ''
  'product_status_rule' = ''
  'holiday_calendar'    = ''
  'store'               = ''
  'warehouse'           = ''
}

# ---------- 安装后必须执行的清洗：去掉演示/测试数据 ----------
$CleanSql = @'
SET FOREIGN_KEY_CHECKS = 0;
-- 门店：只留 1 条总部，名称与电话留空，由客户自己填
DELETE FROM store WHERE id <> 1;
UPDATE store SET name='', code='000', type=1, parent_id=NULL, phone=NULL, address=NULL,
  category=NULL, mnemonic=NULL, region=NULL, property=NULL, supervisor=NULL,
  distribution_center=NULL, delivery_cycle=NULL, delivery_days=0,
  use_flag=1, allow_inout=1, allow_retail=1, allow_delivery=1,
  negative_stock_mode='同系统设置', rounding_mode='同系统设置',
  request_cycle_days=7, arrive_delay_days=1, safe_days=2 WHERE id=1;

-- 仓库：只留一个主仓挂在总部下
DELETE FROM warehouse WHERE id <> 1;
UPDATE warehouse SET store_id=1, code='WH000', name='主仓' WHERE id=1;
DELETE FROM warehouse_location;

-- 账号：只留 admin（密码 123456 的 bcrypt），手机号留空
DELETE FROM sys_user WHERE id <> 1;
UPDATE sys_user SET phone=NULL, real_name='管理员' WHERE id=1;
DELETE FROM sys_user_role WHERE NOT (user_id=1 AND role_id=1);

-- 会员类别：去掉测试类别，保留普通/储值/金卡/礼品卡
DELETE FROM member_category WHERE id NOT IN (1,2,3,6);

-- 付款方式：去掉测试加的币种，保留现金/会员卡/优惠券/积分/微信/支付宝/巨彩付/萤火虫/太米/鲸有米
DELETE FROM payment_method WHERE code IN ('USD','EUR','HKD');
UPDATE payment_method SET status=1 WHERE status IS NULL;

-- 打印模板：每种单据只留一条标准版，挂全局
DELETE FROM print_template WHERE code='receipt' AND id <> (SELECT * FROM (SELECT MIN(id) FROM print_template WHERE code='receipt') x);
DELETE FROM print_template WHERE code='return'  AND id <> (SELECT * FROM (SELECT MIN(id) FROM print_template WHERE code='return') x);
DELETE FROM print_template WHERE code NOT IN ('receipt','return');
UPDATE print_template SET store_id=0, is_default=1, status=1;

-- 积分规则：只留一条标准 1 倍，去掉测试规则
DELETE FROM points_rule WHERE id <> (SELECT * FROM (SELECT MIN(id) FROM points_rule) x);
UPDATE points_rule SET name='全场每元 1 分', store_scope=1, store_ids='', member_category_ids='',
  scope_type=1, scope_ids='', earn_mode=1, earn_rate=1.0000, earn_multiple=1.00,
  day_type=0, weekdays='', start_date=NULL, end_date=NULL, min_amount=0.00,
  no_points=0, priority=100, status=1, is_deleted=0;
DELETE FROM points_deduct_rule;

-- 编码序号从零开始
DELETE FROM sys_code_seq;
SET FOREIGN_KEY_CHECKS = 1;
'@

$work = Join-Path $env:TEMP ('build_install_' + (Get-Date -Format 'yyyyMMddHHmmss'))
New-Item -ItemType Directory -Path $work -Force | Out-Null
$ver = (Get-Content (Join-Path $root 'VERSION.txt') -Raw).Trim()
Write-Host "== 生成 install-full.sql  版本 $ver  来源库 $SourceDb" -ForegroundColor Cyan

function Invoke-MySql([string]$sql, [string]$db = '') {
  $a = $mysqlArgs.Clone()
  if ($db) { $a += $db }
  $a += @('-e', $sql)
  $out = & $MysqlBin @a 2>&1 | Where-Object { "$_" -notmatch 'Using a password' }
  return $out
}
function Invoke-SqlFile([string]$path, [string]$db = '') {
  $a = $mysqlArgs.Clone()
  if ($db) { $a += $db }
  $a += @('-e', ('source ' + ($path -replace '\\','/')))
  $out = & $MysqlBin @a 2>&1 | Where-Object { "$_" -notmatch 'Using a password' }
  return $out
}

# ---------- 孤儿检查：非空表但没进白名单，提醒人工判断 ----------
$tabs = Invoke-MySql "SELECT table_name FROM information_schema.tables WHERE table_schema='$SourceDb' ORDER BY table_name;"
$countParts = @()
foreach ($t in $tabs) { $countParts += "SELECT '$t' tbl, COUNT(*) n FROM ``$t``" }
$cntFile = Join-Path $work '_cnt.sql'
[System.IO.File]::WriteAllText($cntFile, ($countParts -join " UNION ALL ") + ';', (New-Object System.Text.UTF8Encoding($false)))
$cntOut = Invoke-SqlFile $cntFile $SourceDb
$notCovered = @()
foreach ($line in ($cntOut | Select-Object -Skip 1)) {
  $p = $line -split "`t"
  if ($p.Count -lt 2) { continue }
  $tn = $p[0]; $rn = [int]$p[1]
  if ($rn -gt 0 -and -not $SeedSpec.Contains($tn) -and $tn -notlike 'tmp_*') { $notCovered += "$tn($rn)" }
}
if ($notCovered.Count) {
  Write-Host "-- 提示：以下表有数据但不在基础数据白名单里（不会进安装包，确认是否该加进 SeedSpec）" -ForegroundColor Yellow
  Write-Host ("   " + (($notCovered | Select-Object -First 40) -join ', ')) -ForegroundColor Yellow
}

# ---------- 1) 表结构 ----------
$tmpDb = 'mili_build_tmp'
Invoke-MySql "DROP DATABASE IF EXISTS ``$tmpDb``; CREATE DATABASE ``$tmpDb`` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;" | Out-Null
$ignore = @()
foreach ($x in ($tabs | Where-Object { $_ -like 'tmp_*' })) { $ignore += "--ignore-table=$SourceDb.$x" }
$structRaw = & $DumpBin @dumpArgs --no-data --skip-add-drop-table @ignore $SourceDb 2>&1 | Where-Object { $_ -notmatch 'Using a password' }
$struct = ($structRaw -join "`n") -replace ' AUTO_INCREMENT=\d+','' -replace 'DEFINER=`[^`]*`@`[^`]*` ',''
$structFile = Join-Path $work 'struct.sql'
[System.IO.File]::WriteAllText($structFile, $struct, (New-Object System.Text.UTF8Encoding($false)))
$r = Invoke-SqlFile $structFile $tmpDb
if ($r) { throw "结构导入失败：$($r -join ' | ')" }
Write-Host "1) 表结构导入完成" -ForegroundColor Green

# ---------- 2) 基础数据 ----------
$sb = New-Object System.Text.StringBuilder
[void]$sb.AppendLine('SET NAMES utf8mb4;')
[void]$sb.AppendLine('SET FOREIGN_KEY_CHECKS = 0;')
foreach ($t in $SeedSpec.Keys) {
  $wa = @()
  if ($SeedSpec[$t]) { $wa = @('--where', $SeedSpec[$t]) }
  $d = & $DumpBin @dumpArgs --no-create-info --skip-triggers --complete-insert @wa $SourceDb $t 2>&1 | Where-Object { $_ -notmatch 'Using a password' }
  [void]$sb.AppendLine("-- >>> $t")
  [void]$sb.AppendLine(($d -join "`n"))
}
[void]$sb.AppendLine('SET FOREIGN_KEY_CHECKS = 1;')
$seedFile = Join-Path $work 'seed.sql'
[System.IO.File]::WriteAllText($seedFile, $sb.ToString(), (New-Object System.Text.UTF8Encoding($false)))
$r = Invoke-SqlFile $seedFile $tmpDb
if ($r) { throw "基础数据导入失败：$($r -join ' | ')" }
Write-Host "2) 基础数据导入完成" -ForegroundColor Green

# ---------- 3) 清洗演示数据 ----------
$cleanFile = Join-Path $work 'clean.sql'
[System.IO.File]::WriteAllText($cleanFile, $CleanSql, (New-Object System.Text.UTF8Encoding($false)))
$r = Invoke-SqlFile $cleanFile $tmpDb
if ($r) { throw "清洗失败：$($r -join ' | ')" }
Write-Host "3) 演示数据清洗完成" -ForegroundColor Green

# ---------- 4) 导出成品 ----------
$bodyRaw = & $DumpBin @dumpArgs --skip-add-drop-table --complete-insert --single-transaction $tmpDb 2>&1 | Where-Object { $_ -notmatch 'Using a password' }
$body = ($bodyRaw -join "`n") -replace ' AUTO_INCREMENT=\d+','' -replace 'DEFINER=`[^`]*`@`[^`]*` ',''
$body = $body -replace ('`' + $tmpDb + '`\.'),''
$body = $body -replace '(?m)^CREATE TABLE `', 'CREATE TABLE IF NOT EXISTS `'
$body = $body -replace '(?m)^INSERT INTO `', 'INSERT IGNORE INTO `'

$head = @"
-- =====================================================================
--  米粒零售系统 · 全量安装脚本（一次装完，不用再逐个打升级包）
--  ---------------------------------------------------------------------
--  生成时间：$(Get-Date -Format 'yyyy-MM-dd HH:mm')    对应版本：V$ver
--  由 backend-nestjs\tools\build-install-full.ps1 自动生成，不要手改
--
--  用法一（命令行，宝塔终端 / SSH）：
--      mysql -uroot -p < install-full.sql
--  用法二（图形工具）：
--      phpMyAdmin / Navicat / DBeaver 打开本文件 → 全选 → 执行一次
--
--  内容：
--    1. 建库 jsh_pos（utf8mb4）
--    2. 全部表结构（与开发库逐字段一致，含所有历史增量）
--    3. 基础数据：管理员账号占位、角色与权限、系统参数、付款方式、打印模板、
--       会员等级与类别、商品单位与状态规则、节假日备货档期、主仓
--
--  装完打开后台：http://服务器IP/index.html
--  第一次打开是「初始化向导」，自己填软件名称、管理员账号、密码，填完直接进后台。
--  预置的 admin / 123456 只是占位：向导一提交就会被改名改密，不能用它登录。
--
--  注意：
--    · 要装到别的库名：把本文件里的 ``jsh_pos`` 全部替换成你的库名（共 3 处），
--      同时把后端 .env 里的 DB_NAME 设成同一个名字
--    · 门店名称与管理员手机号一律留空，由客户自己在后台填写
--    · 支付通道参数（太米 / 鲸有米 / 巨彩付等）为空，需要门店自己填密钥
--    · 脚本可重复执行：CREATE TABLE IF NOT EXISTS / INSERT IGNORE
--    · 老库升级不要用本文件，仍走后台「系统升级」逐版本升
-- =====================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE DATABASE IF NOT EXISTS ``jsh_pos``
  DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;
USE ``jsh_pos``;

"@
$tail = @"

SET FOREIGN_KEY_CHECKS = 1;
-- ============================ 安装结束 ============================
"@
$final = $head + $body + $tail
[System.IO.File]::WriteAllText($OutFile, $final, (New-Object System.Text.UTF8Encoding($false)))
$outInfo = Get-Item $OutFile
$tc = ([regex]::Matches($final, '(?m)^CREATE TABLE IF NOT EXISTS')).Count
$ic = ([regex]::Matches($final, '(?m)^INSERT IGNORE INTO')).Count
Write-Host ("4) 已生成 $OutFile  ({0:N0} 字节 / {1} 张表 / {2} 条 INSERT)" -f $outInfo.Length, $tc, $ic) -ForegroundColor Green

# ---------- 5) 自检：装到干净库比对 ----------
if (-not $SkipVerify) {
  $vDb = 'mili_build_verify'
  Invoke-MySql "DROP DATABASE IF EXISTS ``$vDb``;" | Out-Null
  $vFile = Join-Path $work 'verify.sql'
  [System.IO.File]::WriteAllText($vFile, ($final -replace '`jsh_pos`', "``$vDb``"), (New-Object System.Text.UTF8Encoding($false)))
  $r1 = Invoke-SqlFile $vFile
  $r2 = Invoke-SqlFile $vFile
  $structDiff = Invoke-MySql @"
SELECT COUNT(*) FROM (
 SELECT a.table_name FROM information_schema.tables a
 WHERE a.table_schema='$tmpDb'
   AND IFNULL((SELECT MD5(GROUP_CONCAT(CONCAT_WS('|',c.column_name,c.column_type,c.is_nullable,IFNULL(c.column_default,'~'),c.extra) ORDER BY c.ordinal_position SEPARATOR ';')) FROM information_schema.columns c WHERE c.table_schema='$tmpDb' AND c.table_name=a.table_name),'') <>
       IFNULL((SELECT MD5(GROUP_CONCAT(CONCAT_WS('|',c.column_name,c.column_type,c.is_nullable,IFNULL(c.column_default,'~'),c.extra) ORDER BY c.ordinal_position SEPARATOR ';')) FROM information_schema.columns c WHERE c.table_schema='$vDb' AND c.table_name=a.table_name),'')
) x;
"@
  $sdRaw = if ($structDiff -is [array]) { ($structDiff -join ' ') } else { "$structDiff" }
  $m = [regex]::Match("$sdRaw", '\d+')
  $sd = if ($m.Success) { $m.Value } else { '?' }
  Write-Host ("5) 自检：全新安装 {0} / 重复安装 {1} / 结构差异 {2} 张" -f `
    $(if($r1){'FAIL'}else{'OK'}), $(if($r2){'FAIL'}else{'OK 幂等'}), $sd) -ForegroundColor Green
  if ($sd -ne '0') { Write-Host "   !! 结构与参照库不一致，请检查 seed/清洗语句" -ForegroundColor Red }
  Invoke-MySql "DROP DATABASE IF EXISTS ``$vDb``;" | Out-Null
}

Invoke-MySql "DROP DATABASE IF EXISTS ``$tmpDb``;" | Out-Null
Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "完成" -ForegroundColor Cyan
