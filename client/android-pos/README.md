# 安卓收银台（米粒掌柜收银台 · 安卓版）

米粒零售管理系统的安卓端收银台，横屏、竖屏自适应，同一个包同时适配安卓收款机、平板与手机。
与 Windows 收银台、Web 后台共用同一套后端接口（`/api/*`），订单来源标识为 `ANDROID_<设备号>`。

- 当前版本：2.5.1+37（`pubspec.yaml` 的 `version`，`+` 前是 versionName、后面是 versionCode）
- 技术栈：Flutter / Dart，SDK 要求 `>=3.0.0 <4.0.0`
- 开发与出包实测环境：Flutter 3.24.5、Android `minSdk 21`（兼容安卓 5.0 及以上）

## 目录说明

| 路径 | 作用 |
| --- | --- |
| `lib/main.dart` | 入口：读本地配置，有有效令牌进收银台，否则进登录页 |
| `lib/config.dart` | 本地配置与登录态（服务器地址、门店、令牌，存 SharedPreferences） |
| `lib/api.dart` | 后端接口封装，统一带 `Authorization: Bearer <token>` |
| `lib/pages/pos_page.dart` | 收银主界面：分类栏、商品区、购物车、会员区、工具条 |
| `lib/pages/checkout_page.dart` | 结算：多种付款方式、找零、会员余额/积分抵扣 |
| `lib/pages/member_page.dart`、`member_list_page.dart` | 会员识别、开卡、充值 |
| `lib/pages/held_orders_dialog.dart` | 挂单 / 取单 |
| `lib/pages/scan_page.dart` | 摄像头扫码 + 扫码枪输入 |
| `lib/offline_sync.dart` | 断网离线单队列与上传重试 |
| `lib/receipt_print.dart`、`ticket.dart` | 小票排版与打印（蓝牙/USB/网口打印机） |
| `lib/app_orientation.dart` | 横竖屏自适应与旋转控制 |
| `assets/app_logo.png` | 应用内 logo |
| `android/` | 原生壳工程（Gradle、清单、图标、启动图） |

## 构建

> 目录名必须保持纯 ASCII，不要把这个工程挪到含中文的路径下。Windows 上 Gradle 会报
> `Your project path contains non-ASCII characters` 并直接失败，aapt 处理中文路径也容易出错。

前置：本机装好 Flutter（3.24.5 起可用）与 Android SDK，`flutter doctor` 无致命项。

```bash
cd client/android-pos
flutter pub get
flutter build apk --release
# 产物：build/app/outputs/flutter-apk/app-release.apk
```

装到机器上：`adb install -r build/app/outputs/flutter-apk/app-release.apk`，或直接把 apk 拷进设备安装。

## 首次使用要填的东西

- 服务器地址：进「设置」填后台地址（形如 `http://192.168.1.81:54619`，端口是后端实际端口，不带 `/api`）
- 门店编号、收银员账号：随登录一起校验
- 打印机：在设置里选连接方式与纸张宽度（58mm / 80mm）

> `lib/config.dart` 里的 `defaultServer` 是我们内部联调用的示例内网地址，正式部署前请改成你自己的地址，或保持默认让使用者在设置页填写。

## 入库说明（重要）

以下内容**不进仓库**，clone 下来后由本机自行生成，勿手工提交：

- `build/`、`.dart_tool/`、`android/.gradle/`：构建产物与缓存
- `android/local.properties`：写死了本机 Flutter SDK 与 Android SDK 路径，因人而异
- `.flutter-plugins`、`.flutter-plugins-dependencies`、`*.iml`、`*.log`

## 签名

当前 `android/app/build.gradle` 的 release 构建仍用 debug 签名（`signingConfigs.debug`），方便直接出包自测。
正式对外分发前请自建 keystore，把 `key.properties` 放到 `android/` 下（该文件不入库），并按 Flutter 官方文档把 `signingConfigs.release` 指过去。

## 与后端的版本关系

安卓端独立维护版本号（三位 SemVer + versionCode），与后端 `VERSION.txt` 不强行对齐；
接口以本仓库 `backend-nestjs/src/modules/pos-compat`、`pos`、`orders` 等模块实际实现为准。后端升级若改了接口契约，需同步改 `lib/api.dart` 并重新出包。

## 构建常见报错

| 报错 | 原因与处理 |
| --- | --- |
| `Your project path contains non-ASCII characters` | 工程被挪到含中文的路径下了。挪回纯 ASCII 路径（如 `D:\work\android-pos`），别改 `gradle.properties` 去绕过，aapt 后面还会出问题 |
| `Could not connect to Kotlin compile daemon` / `compileFlutterBuildRelease ... exit value 5` | 机器内存不够，`android/gradle.properties` 里默认 `-Xmx4G` 起不来。改成 `-Xmx1536m`，再加一行 `kotlin.compiler.execution.strategy=in-process`；8G 内存机器实测约 6 分钟出包（32.3MB） |
| `No Android SDK found` | 设 `ANDROID_HOME` / `ANDROID_SDK_ROOT` 指向 SDK 根目录，JDK 用 17；`flutter doctor -v` 会指出还缺什么 |
| `Flutter pub get` 慢或超时 | 国内网络可设 `PUB_HOSTED_URL=https://pub.flutter-io.cn`、`FLUTTER_STORAGE_BASE_URL=https://storage.flutter-io.cn` |
