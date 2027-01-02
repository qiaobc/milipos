# 米粒收银台 · UI 改造交接说明（科技蓝配色体系重构）

> 本文用于把当前 UI 改造的完整上下文移交给下一位接手者（AI 或人），包含三部分：**① 改了哪些东西 ② 怎么生成/验证 ③ 怎么发布**。
> 整理时间：2026-12-20。目标读者：需要在此基础上继续微调细节的开发者/设计者。

---

## 0. 项目基本盘（先认清对象）

| 项目 | 说明 |
|---|---|
| 客户端类型 | **WPF 桌面收银台**（C# / .NET 8，`net8.0-windows`） |
| 源码根目录 | `D:\零售系统-V1.0.0\client\零售系统收银台\` |
| 项目文件 | `MiLiCashier.csproj`（`AssemblyName = 零售系统收银台`），发布后主程序是 `零售系统收银台.exe` |
| 当前客户端版本 | `1.1.0`（三处：`版本配置.ini` / `BuildInfo.g.cs` / `version.txt`） |
| 产品版本 | 见根目录 `D:\零售系统-V1.0.0\VERSION.txt`（注意：该产品文档在本次会话期间被外部迭代到 **V1.2.1 品牌小票版**，与客户端版本文件 1.1.0 不同步。接手时以实际文件为准，不要想当然） |
| 不要混淆 | 交付目录里的 `.apk` 是**安卓端 Flutter**、还有 **Web 收银台**，都与本 WPF 桌面端是不同客户端，本次改造只涉及桌面端 |

**⚠️ 三条铁律（改动前必读，违反必出事）：**

1. **明暗色板键名必须完全一致**：`Themes\Dark.xaml` 与 `Themes\Light.xaml` 各 **92 个键**，换主题就是整本字典替换。改一个键，另一个必须同步加/改，否则运行时报 `XamlParseException` 或切主题有一半界面不变色。
2. **颜色一律用 `{DynamicResource 键名}` 引用，禁止写死 `#RRGGBB`**：静态引用 `StaticResource` 在换字典时不会重解析；写死颜色则完全不跟随主题。
3. **不要动 `MainWindow.xaml` 里的 `x:Name`（169 个）和 `Click` 事件（53 个）**：这些名字挂接了几千行业务逻辑代码，改名/删名 = 编译通过但运行时功能失效。视觉调整只改外观属性（颜色、圆角、字号、边距、Opacity 等）。

---

## 一、改了哪些东西

### 1.1 改造目标与背景

原始界面的核心问题：**同一个「确认 / 收款 / 结算」动作散落着 5 种主色**，颜色一路跳变：

| 位置 | 改造前颜色 |
|---|---|
| 底栏结算键 | 绿 `PayGo #16A34A` |
| 结算弹窗收款键 | 橙 `Brand #FF8A2B` |
| 收满后结算键 | 绿 `Success #22C55E` |
| 现金收款弹窗 | 墨绿 `Teal #0F766E` |
| 左下角会员卡 | 金 `Gold #FFC93C` |

后果：收银员点绿色"结算"→ 弹出橙色"收款"→ 收满又变绿，无法凭颜色建立"同一动作"的认知。此外，项目虽内置 5 套换肤主题（`AccentManager`），但那套叠加层只覆盖约 31 个键，管不到结算键、金额金、成功色——切主题后依旧不一致。

**解法**：不靠换肤叠加层，而是**直接重构默认色板 `Dark.xaml` / `Light.xaml`**，让所有键落在同一套体系里。采用用户选定的 **A 科技蓝方案**（主色 `#2563EB`）。

### 1.2 设计体系：四层语义配色

| 层级 | 用途 | 键 | 深色值（Dark） | 亮色值（Light） |
|---|---|---|---|---|
| **主操作色** | 收款 / 结算 / 保存 / 确认，全系统唯一主色 | `Brand` / `BrandHov` / `BrandDeep` | `#2563EB` / `#3B75EE` / `#1D4FD1` | `#2563EB` / `#1D4FD1` / `#1A44B8` |
| **结算键** | 与主色完全同色，消除"点了变脸" | `PayGo` / `PayGoHov` / `PayGoDown` | `#2563EB` / `#3B75EE` / `#1D4FD1` | `#2563EB` / `#1D4FD1` / `#1A44B8` |
| **金额强调** | 只给合计金额 / 会员 / 快捷键字母 | `Gold` / `Amber` | `#F5B301` / `#E5A900` | `#A16207` / `#B45309`（亮色下用深琥珀，亮金铺白底看不清） |
| **语义色** | 只表达状态，不做普通按钮底色 | `Success` 绿 / `Danger` 红 / `Warn` 金 | `#22C55E` / `#E0463C` / `#F5B301` | `#16A34A` / `#DC2626` / `#A16207` |
| **收敛项** | 原本各自为政的次级色并入蓝系 | `Teal` / `Blue` / `PayCellOn` / `IconPurple` 等 | 全部并入蓝色系 | 全部并入蓝色系 |

> 保留的合理例外：微信绿 `#1AAD19`、支付宝蓝 `#1677FF` 是支付品牌固有辨识色；"待付红 / 已付绿"（`PaySumDue` / `PaySumPaid`）是金额状态语义，都不算冲突。

### 1.3 逐个文件改动清单（共 6 个源文件）

> 所有"改造前"原件备份在：`D:\零售系统-V1.0.0\升级包\V1.1.0-20261220.1-配色体系重构\原始文件备份\`

#### ① `Themes\Dark.xaml`（核心色板，改动最多）
- 底色层级：窗口底 `#0E1726`→`#0B1220`，顶栏 `#071C33`→`#101A2E`，整体更沉、层次更清楚。
- 文字：`TxtMain`→`#F0F4FC`、`TxtDim`→`#96A9CC`（略提亮）。
- 品牌与状态色整块重写为四层语义（见上表）：`Brand` 橙→蓝、`PayGo` 绿→蓝、`Teal` 墨绿→蓝、`Gold`→`#F5B301`、`Success` 保留语义绿但不再做主按钮底色。
- 收敛：`Teal` / `TealHov` / `PayCellOn` / `IconBlue` / `IconSky` / `IconPurple` / `Purple` 全部并入蓝色系。
- 键名与键数量**完全不变**（92 键）。

#### ② `Themes\Light.xaml`（亮色色板，与 Dark 一一对应）
- 与 Dark 同步重构为科技蓝四层语义。
- 刻意差异：金额金用深琥珀 `#A16207`（亮金在白底看不清）；`PayGo` 等主色按钮用深一档 `#1D4FD1` 保证白字对比度。
- 键名与键数量**完全不变**（92 键）。

#### ③ `Themes\Controls.xaml`（公共按钮样式，弹窗全局生效）
- `BtnSuccess`（收款确认 / 收满可结算）：背景从 `{DynamicResource Success}`（绿）改为 `{DynamicResource BrandDeep}`（深蓝）——**这是"收款按钮不再变脸"的关键**，且**没改任何 C# 业务逻辑**。
- `BtnTeal`（现金收款 / 会员）：背景从 `Teal`（墨绿）改为 `Brand`（主色蓝）。
- `BtnInfo`（信息类次要操作）：仍是 `{DynamicResource Blue}`，仅更新注释说明其定位；`Blue` 键本身已在色板中收敛到蓝系。
- 按钮三态规则（在 `BtnBase` 模板里）：hover `Opacity=0.88`、pressed `0.74`、disabled `0.40`，全程不回灰。这套规则**本次未改**，是既有正确实现。

#### ④ `MainWindow.xaml`（主界面，本次只加一处）
- 会员卡（`MemberCard`，Border）补 hover 反馈：加 `Border.Style` 的 `IsMouseOver` 触发器，只改 `Opacity=0.85`。
- **刻意不碰 Background**——因为 C# 会按"待识别金 / 已识别中性"动态改它的底色，抢了会冲突。
- `x:Name` / `Click` 数量与值逐个比对**完全一致**（169 / 53）。

#### ⑤ `SettingsDialog.xaml.cs`（设置页换肤预览卡兜底色值）
设置页预览卡的 `HexOf(...)` 兜底值同步为新色板，避免设置页显示旧橙、与主界面科技蓝不符：
- `BgApp`: `#0E1726` → `#0B1220`
- `BgBar`: `#071C33` → `#101A2E`
- `GoodsCell`: `#22304B` → `#202E4A`
- `Brand`: `#FF7A1A` → `#2563EB`

#### ⑥ `AccentManager.cs`（换肤兜底色值）
- `PreviewHex` 兜底：`?? "#FF7A1A"` → `?? "#2563EB"`

### 1.4 安全校验（改造后已验证）

| 检查项 | 结果 |
|---|---|
| Dark / Light 键名一致 | ✓ 各 92 键，diff 无差异 |
| 颜色走 DynamicResource | ✓ 未新增写死颜色 |
| MainWindow `x:Name` | ✓ 169 个逐个一致 |
| MainWindow `Click` | ✓ 53 个逐个一致 |
| 白字 on 主色按钮 `#2563EB` | ✓ 5.17:1（WCAG AA ≥4.5） |
| 深字 on 金按钮 `#F5B301` | ✓ 7.5:1（WCAG AA） |
| 编译 | ✓ 0 错误（仅 10 个既有的空引用警告，与改造前基线一致） |
| 业务逻辑 | ✓ 未改动任何 C# 业务流程 |

### 1.5 已知遗留项（如实告知）
默认主题现在是干净的科技蓝；但若手动切到绿/红/青等换肤主题，主色按钮会跟随主题，而结算/金额等键仍沿用新色板值——**没有做到 5 套换肤各自完全成体系**。这是刻意的取舍（避免一次性改动过大），可作为后续独立任务处理。

---

## 二、怎么生成（编译 / 出图）

### 2.1 环境前提

- **.NET 8 SDK**：装在本机 `C:\Program Files\dotnet\dotnet.exe`（版本 8.0.404），**不在 PATH**。所有命令要用完整路径，或先把该目录加进 PATH。
- **Python**：`C:\Users\jucai2013\.workbuddy\binaries\python\versions\3.13.12\python.exe`（打包脚本用）。打包脚本 `打包发布.bat` 里写死了 `C:\Users\Linyi2023\...` 的旧路径，本机不存在时会 fallback 到 PATH 的 `python`。
- **Inno Setup**：本机**未安装**（`_innosetup\InnoSetup6\ISCC.exe` 不存在），所以出不了 `.exe` 安装包，只能出单文件 exe。

### 2.2 编译验证（改完源码先编译）

```bat
"C:\Program Files\dotnet\dotnet.exe" build "D:\零售系统-V1.0.0\client\零售系统收银台\MiLiCashier.csproj" -c Release --nologo
```

看输出里"错误"行是否为 0。有 10 个 `CS8602/CS8604` 空引用警告是既有的，不用管。

### 2.3 发布单文件程序（本机可用方式）

因为本机没装 Inno Setup，直接用 `dotnet publish` 出**单文件自包含 exe**（本次交付就是这么出的）：

```bat
cd /d "D:\零售系统-V1.0.0\client\零售系统收银台"
set DOTNET=C:\Program Files\dotnet\dotnet.exe
rem 先清 publish 目录（增量发布会掉 dll，必须清）
if exist "bin\Release\net8.0-windows\win-x64\publish" rd /s /q "bin\Release\net8.0-windows\win-x64\publish"
"%DOTNET%" publish -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:EnableCompressionInSingleFile=true -p:Version=1.1.0 -p:InformationalVersion=1.1.0 --nologo
```

产物在 `bin\Release\net8.0-windows\win-x64\publish\`，关键文件：`零售系统收银台.exe`（约 74MB）+ `appsettings.json`。

> 注：仓库自带的 `publish.bat` 里写了 `DOTNET=C:\Users\Linyi2023\.dotnet\dotnet.exe`，本机不存在会 fallback 到 PATH 的 `dotnet`，而本机 `dotnet` 不在 PATH，所以直接双击 `publish.bat` 会失败——用上面手写的完整路径命令即可。

### 2.4 生成真实运行截图（项目内置能力，不需外部抓屏）

**这是本项目一个非常实用的内置功能**：程序带 `--shot=<目录>` 自动截图模式，会自己渲染各个窗口成 PNG（包含主界面、登录页、结算弹窗、设置页等 85 张），跑完自动 `Environment.Exit(0)` 退出，约 2 分钟。比外部抓屏更清晰、且兼容 WPF/GPU 渲染。

```bat
"D:\零售系统-V1.0.0\client\零售系统收银台\dist\零售系统收银台.exe" "--shot=D:\输出目录" --theme=dark
```

参数说明（源码 `App.xaml.cs` 的 `ShotDirFrom` / `ShotThemeFrom` / `ShotAccentFrom`）：
- `--shot=<目录>`：必填，截图输出目录。
- `--theme=dark|light`：指定明暗主题，不传则跟随设置。
- `--accent=blue|green|red|teal`：指定换肤色。**注意：要看默认科技蓝成果就不要传 `--accent`**（传了会触发那套只覆盖 31 键的换肤叠加层，拍不到默认色板的真实效果）。

**⚠️ 关键点**：截图模式用的是**已发布的 exe**。改完源码后必须先执行 2.3 重新 `publish`，再用新 exe 跑截图，图才会反映你的改动。

> 已有的截图成果：`D:\零售系统-V1.0.0\升级包\V1.1.0-20261220.1-配色体系重构\真实运行截图\`（85 张）和 `真实运行效果速览.html`（4 张关键图的内嵌速览页）。

---

## 三、怎么发布（版本 + 打包 + 交付）

### 3.1 版本号机制

| 文件 | 作用 | 当前值 |
|---|---|---|
| `版本配置.ini`（源码根目录） | **打包的权威版本来源**，`_pack.py` 读它 | `version = 1.1.0` |
| `BuildInfo.g.cs` | 由 `_pack.py` 从 ini 生成的编译期常量（勿手改，改了下次打包会被覆盖） | `Version = "1.1.0"` |
| `version.txt` | ini 的镜像，方便查看 | `1.1.0` |
| `D:\零售系统-V1.0.0\VERSION.txt` | **产品版本**的唯一来源（三位 SemVer），发布说明以此为准 | 当前被外部迭代到 V1.2.1 |

**规则**（见 `VERSION.txt`）：产品版本三位式；客户端安装包版本取 `版本配置.ini`，与产品版本同主次号，每次打包自动 +1 修订号用于升级检测。

**⚠️ 会话中发现的现象**：`VERSION.txt` 会被外部流程迭代（本次从 V1.1.0 变到 V1.2.1），而客户端版本文件可能没同步。接手时**以实际文件为准**，若要发布新版本，先确认这几个文件的当前值再决定递增到多少。

### 3.2 官方打包流程（`_pack.py` / `打包发布.bat`）

`_pack.py` 的完整流程（读源码注释与实现确认）：
1. 读 `版本配置.ini` → 生成 `BuildInfo.g.cs`（版本号 / 公司 / 版权等编译期常量）。
2. `dotnet publish`（先清 publish 目录）。
3. 同步 `dist/` 并校验文件齐全。
4. 按需出包：EXE 安装包（Inno Setup，含许可协议页）/ ZIP 绿色包。
5. 成功后自动把 `版本配置.ini` 的版本号 +1。

命令：
```bat
cd /d "D:\零售系统-V1.0.0\client\零售系统收银台"
python _pack.py           rem 交互菜单：1=ZIP / 2=EXE / 3=两个都要
python _pack.py --exe     rem 直接出 EXE 安装包
python _pack.py --zip     rem 直接出 ZIP 绿色包
python _pack.py --all     rem 两个都出
python _pack.py --ver 1.0.08 --notes "修复说明"   rem 指定版本 + 升级说明
```

**本机限制**：`--exe` 会因缺 Inno Setup 失败；`--zip` 可用。若要用官方脚本，先确保 `打包发布.bat` 里的 Python 路径正确，且 `dotnet` 可被找到（否则需临时把 `C:\Program Files\dotnet` 加进 PATH）。

### 3.3 本次实际采用的交付方式（无 Inno Setup 时）

1. 更新三处版本号为 `1.1.0`（`版本配置.ini` / `BuildInfo.g.cs` / `version.txt`）。
2. 用 2.3 的 `dotnet publish` 出单文件 exe。
3. 按"版本递增 + 保留历史不覆盖"的项目规范，新建交付目录：
   ```
   D:\零售系统-V1.0.0\升级包\V1.1.0-20261220.1-配色体系重构\
   ```
   目录结构：
   ```
   ├─ 零售系统收银台.exe        （单文件程序，内嵌版本 1.1.0.0）
   ├─ appsettings.json
   ├─ 配色体系对照.html          （改造前后对照）
   ├─ 真实运行效果速览.html      （4 张关键真实截图）
   ├─ 说明.md                    （更新说明）
   ├─ 原始文件备份\              （改造前 6 个源文件，可回滚）
   └─ 真实运行截图\              （85 张程序自渲染截图）
   ```
4. 同步源码 `dist\零售系统收银台.exe` 为最新。
5. 验证 exe 内嵌版本：`(Get-Item exe).VersionInfo` 应为 `1.1.0.0`。

### 3.4 交付规范（项目铁律，务必遵守）
- **版本递增、保留历史、禁止覆盖**：每次发布新建目录，不覆盖旧版本目录。
- 命名格式：`V<产品版本>-<构建号>-<简述>`，如 `V1.1.0-20261220.1-配色体系重构`。

---

## 四、接手改细节的实用指引

### 想改某个颜色
→ 只改 `Themes\Dark.xaml` 和 `Themes\Light.xaml` 对应键（**两个文件都要改**），改完刷新即全局生效。

### 想改按钮外观 / 交互
→ 公共弹窗按钮在 `Themes\Controls.xaml`（`BtnBase` 模板管三态，`BtnPrimary` / `BtnSuccess` 等管配色）；主界面底部功能条在 `MainWindow.xaml`。

### 想让收款按钮换状态色
→ 改 `Controls.xaml` 里 `BtnSuccess` 的 `Background` 指向哪个键；不要去改 `CheckoutDialog.xaml.cs` 里的样式切换逻辑（那里按收满状态切 `BtnSuccess`/`BtnPrimary`，本次就是靠改样式指向实现的）。

### 改完想快速看效果
→ 先 `publish`（2.3），再跑 `--shot`（2.4），打开输出的 PNG 或速览页。

### 改完想回滚
→ 从 `原始文件备份\` 目录拷回对应源文件即可。

### 常用路径速查
```
源码：        D:\零售系统-V1.0.0\client\零售系统收银台\
色板：        ...\Themes\Dark.xaml / Light.xaml
按钮样式：    ...\Themes\Controls.xaml
主界面：      ...\MainWindow.xaml
设计提案：    D:\零售系统-V1.0.0\docs\收银台-配色体系重构方案.html（3 套候选）
本次交付：    D:\零售系统-V1.0.0\升级包\V1.1.0-20261220.1-配色体系重构\
原始备份：    ...\原始文件备份\
dotnet：      C:\Program Files\dotnet\dotnet.exe
```

---

**文档结束。** 有任何一步的命令在本机跑不通，优先怀疑三件事：① dotnet 不在 PATH；② Python/Inno Setup 路径写死成别人的了；③ 版本号文件之间不同步。
