# 自助收银台（米粒掌柜收银台 · 自助大屏版）

面向无人值守场景的竖屏自助收银应用：顾客自己扫码选购、自己付款、自己取小票，不需要收银员在场。
与安卓收银台是**两个独立应用**（各自出包、各自升级），但共用同一套后端接口。
订单来源标识为 `SELF_<设备号>`，后台可按来源单独筛选核对，不会和安卓收款机的单混在一起。

- 当前版本：1.2.5+9（`pubspec.yaml` 的 `version`）
- 技术栈：Flutter / Dart，SDK 要求 `>=3.0.0 <4.0.0`
- 开发与出包实测环境：Flutter 3.24.5、Android `minSdk 21`

## 目录说明

| 路径 | 作用 |
| --- | --- |
| `lib/main.dart` | 入口：判断是否已初始化，未初始化进初始化向导，已初始化进自助首页 |
| `lib/self_init_page.dart` | 首启初始化：填服务器地址、设备号，连通性校验后落本地配置 |
| `lib/self_home.dart` | 自助首页：待机引导、扫码入口、购物车与结算入口 |
| `lib/self_payment.dart` | 自助支付：扫码付款（微信/支付宝）、现金/会员余额等，支付结果轮询 |
| `lib/self_settings.dart` | 自助机设置：打印机、待机超时、屏幕方向等 |
| `lib/self_config.dart`、`self_api.dart` | 自助端专用配置与接口封装 |
| `lib/pages/pos_page.dart` | 商品选购主体（与安卓端同源演化，自助端做了无人值守适配） |
| `lib/offline_sync.dart` | 断网离线单队列与上传重试 |
| `lib/receipt_print.dart`、`ticket.dart` | 小票排版与打印 |
| `assets/app_logo.png` | 应用内 logo |
| `android/` | 原生壳工程 |

## 构建

> 目录名必须保持纯 ASCII，不要把这个工程挪到含中文的路径下。Windows 上 Gradle 会报
> `Your project path contains non-ASCII characters` 并直接失败。

```bash
cd client/android-self-service
flutter pub get
flutter build apk --release
# 产物：build/app/outputs/flutter-apk/app-release.apk
```

## 部署要点

- 自助机建议固定竖屏、锁屏禁用、开机自启（在设备端做，不在应用里做系统级限制）
- 每台自助机的设备号必须唯一，后台按 `SELF_<设备号>` 归集订单
- 首次装好要进初始化向导填服务器地址与设备号，未初始化不允许直接进收银界面

## 入库说明（重要）

`build/`、`.dart_tool/`、`android/.gradle/`、`android/local.properties`、`.flutter-plugins*`、`*.iml`、`*.log` 都不进仓库，clone 后本机自行生成。

## 签名

release 构建目前仍用 debug 签名（`signingConfigs.debug`），对外分发前请自建 keystore 并改用 `signingConfigs.release`。

## 与后端的版本关系

自助端独立维护版本号，接口以本仓库 `backend-nestjs` 的 `pos-compat`、`orders`、`payments` 等模块实际实现为准。

## 构建常见报错

| 报错 | 原因与处理 |
| --- | --- |
| `Your project path contains non-ASCII characters` | 工程被挪到含中文的路径下了。挪回纯 ASCII 路径（如 `D:\work\android-pos`），别改 `gradle.properties` 去绕过，aapt 后面还会出问题 |
| `Could not connect to Kotlin compile daemon` / `compileFlutterBuildRelease ... exit value 5` | 机器内存不够，`android/gradle.properties` 里默认 `-Xmx4G` 起不来。改成 `-Xmx1536m`，再加一行 `kotlin.compiler.execution.strategy=in-process`；8G 内存机器实测约 6 分钟出包（32.3MB） |
| `No Android SDK found` | 设 `ANDROID_HOME` / `ANDROID_SDK_ROOT` 指向 SDK 根目录，JDK 用 17；`flutter doctor -v` 会指出还缺什么 |
| `Flutter pub get` 慢或超时 | 国内网络可设 `PUB_HOSTED_URL=https://pub.flutter-io.cn`、`FLUTTER_STORAGE_BASE_URL=https://storage.flutter-io.cn` |
