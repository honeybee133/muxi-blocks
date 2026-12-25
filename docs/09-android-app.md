# 09 · Android 安装版（APK）说明

> 版本：v1.8.0（当前增量见 [`14-v1.8-corners-lj-t-sz.md`](14-v1.8-corners-lj-t-sz.md)；历史 v1.7 见 [`13`](13-v1.7-standard-shapes-clear-sweep.md)）  
> 目标系统：Android 8.0（API 26）及以上；纯 Java + 系统 WebView，APK 内没有原生 `.so`，对 ARM64/ARMv7/x86 均适用  
> 包名：`com.muxiblocks.game`  
> 应用名：木息方块  
> 版本：versionName `1.8.0` / versionCode `10800`

---

## 1. 它是什么

- 原生 Android 壳 + 系统 WebView，加载打包在 APK 内的 `game/dist/index.html` 单文件游戏。
- **完全离线**：不申请 `INTERNET` 权限，不申请存储/定位/通讯录权限；只申请了 `VIBRATE` 以支持游戏触感。
- 适配手机竖屏；固定竖屏方向，防止误旋转。
- 启动即玩；无广告、无内购、无账号、无统计 SDK。
- 存档保存在应用自己的 WebView `localStorage` 中；清除应用数据或卸载会清空存档。
- 返回键：可关闭的游戏弹层（玩法、设置、确认、菜单）会先派发 Esc 关闭；结束面板不能关闭（按 Esc 无效，系统返回键会退出 App，不会回到棋盘查看布局）。没有弹层时退出 App。
- 没有做 iOS 原生版（需要 Mac + Xcode + 开发者签名）。iPhone 上仍可用浏览器直接打开单文件 HTML，再“添加到主屏幕”。

## 2. 安装（发给其他手机）

把 `release/muxi-blocks-v1.8.0.apk` 传到 Android 手机后：

1. 用手机文件管理器点开 APK。
2. 系统提示“未安装未知来源应用”时，允许当前文件管理器/浏览器“安装未知应用”。
3. 点击安装 → 打开 → 木息方块。

Android 8.0 以下无法安装；Android 8.0 及以上都可以。APK 使用项目自己的 release key 签名，后续版本必须用同一把 key 才能覆盖安装；本仓库的 `android/keystore/muxi-release.jks` 就是这把钥匙。

> 这是供**侧载试玩**的签名密钥，密码写在 `android/keystore.properties`。如果以后要上 Google Play 或公开发布，请生成自己的新 keystore，不要把公网发布和这把测试钥匙混用。

## 3. 工程结构

```
android/
├── README.md                       # 构建/签名/升级说明
├── settings.gradle
├── build.gradle                    # AGP 8.5.2
├── gradle.properties
├── gradlew / gradle/wrapper/       # Gradle 8.7 wrapper
├── keystore.properties             # 侧载签名配置（不是账号密钥）
├── keystore/muxi-release.jks       # 侧载 release key
└── app/
    ├── build.gradle                # applicationId / 版本 / 同步游戏资产 / 签名
    └── src/main/
        ├── AndroidManifest.xml
        ├── assets/index.html       # 构建时从 game/dist/index.html 复制
        ├── java/com/muxiblocks/game/MainActivity.java
        └── res/                    # 应用名、木色主题、自适应图标
```

## 4. 构建

环境需要 JDK 17、Android SDK（platform 34、build-tools 34.0.0）和 Gradle 8.7 wrapper：

```bash
# 1) 先构建网页版单文件
cd game && npm install && npm run build

# 2) 再构建 APK（Gradle 会在 preBuild 自动同步新的 dist/index.html）
cd ../android
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-arm64
export ANDROID_HOME=/opt/android-sdk
./gradlew --no-daemon -Pandroid.aapt2FromMavenOverride=/opt/android-tools/aapt2 assembleRelease
```

产物：`android/app/build/outputs/apk/release/app-release.apk`。

> 本项目的构建主机是 **ARM64 Linux**。Google Maven 里的 Linux AAPT2 只有 x86_64 二进制，所以本环境额外通过 `qemu-x86_64-static` 运行 AAPT2，并用上面这条 `android.aapt2FromMavenOverride` 覆盖（wrapper 在 `/opt/android-tools/aapt2`）。普通 x86_64 Linux/macOS 构建机不需要这个参数，直接 `./gradlew assembleRelease` 即可。

本环境首次构建准备（参考）：

- 安装 JDK 17、Android cmdline-tools、platform 34、build-tools 34.0.0；
- Gradle 8.7 + AGP 8.5.2；
- ARM64 主机额外安装 `qemu-user-static` + amd64 glibc（只用来运行 x86_64 AAPT2）；
- 没有额外 AndroidX 运行时依赖。

验证：

```bash
/opt/android-tools/aapt2 dump badging \
  release/muxi-blocks-v1.8.0.apk
JAVA_HOME=/usr/lib/jvm/java-17-openjdk-arm64 \
  /opt/android-sdk/build-tools/34.0.0/apksigner verify --verbose \
  release/muxi-blocks-v1.8.0.apk
/usr/bin/qemu-x86_64-static /opt/android-sdk/build-tools/34.0.0/zipalign -c -v 4 \
  release/muxi-blocks-v1.8.0.apk
```

## 5. 更新游戏版本时

1. 改 `game/` 里的源码并重新 `npm run build`；
2. 同时改 `android/app/build.gradle` 里的 `versionName` 和 `versionCode`（`versionCode` 必须递增，例如 10800 → 10801）；
3. 重新 `./gradlew assembleRelease`；
4. 用新的步骤验证，再把 APK 拷到 `release/` 并更新 `SHA256SUMS.txt`。

由于 `syncWebAsset` 每次构建都会从 `game/dist/index.html` 复制，网页版与 APK 内置页面不会出现版本漂移。

## 5.1 本次构建与校验结果

APK 产物：`release/muxi-blocks-v1.8.0.apk`（**90,471 字节**；`applicationId` `com.muxiblocks.game`；versionCode `10800` / versionName `1.8.0`）。APK 内已同步最终 `game/dist/index.html`（**185,877 字节**；v1.8.0：在 10 种常规矩形/直条基础上加回拐角 4、L/J 8、T 4、S/Z 4 共 20 种固定朝向形状，活动池 30 种；仍不发 1/2 格与五格异形；继续构造式必可消线补牌、清风整理移走挡路木块并提示、清风收尾（余块 ≤7 格且冷却 9 步）按清屏 64 格计分；保留居中且不可回看棋盘的结束面板、1.4 格触屏抬升、渐暗与分层音效）。

- `aapt2 dump badging`：`versionCode='10800' versionName='1.8.0'`，label 为“木息方块”，launchable activity 为 `com.muxiblocks.game.MainActivity`，minSdk 26 / targetSdk 34；
- `aapt2 dump permissions`：**只有** `android.permission.VIBRATE`，没有 `INTERNET`、存储、定位等权限；
- `apksigner verify --verbose --print-certs`：**验签通过**（APK Signature Scheme v2），签名证书 SHA-256 仍为 `6fbfabbe265c93b443fb4e71551191aa76febe33d0960b31eb4026a1166106c8`（覆盖安装可保留存档）；
- APK 内 `assets/index.html` 的 SHA-256 与 `game/dist/index.html` 相同（`697961fe6d9013f3af74bf89bc773eb8ffbd993f3bcf4d5c6f84450ec8fef33d`）；
- APK 内没有原生 `.so` 库（解压后共 199,851 字节内容，90,471 字节 APK），`zipalign -c -v 4` 通过。

完整日志：[`test-evidence/android-apk.txt`](test-evidence/android-apk.txt)。

> 本次验证在构建主机完成（包信息、权限、签名、资源哈希、zipalign）；**未在实体手机上实际走一遍系统安装与启动流程**，安装到真机仍需你手动点开 APK 并在系统弹窗中允许“安装未知应用”。

## 6. 已知边界与取舍

- **系统 WebView 版本决定兼容性**：游戏使用现代 CSS/Canvas API 与 `BigInt`（Chromium 67+），Android System WebView 最好保持更新到 Chromium 111+ 水平。Android 8.0 且 WebView 很旧的设备可能出现排版/功能异常，此时更新 WebView 或换新一些的手机。
- **不是原生重写**：手感、存档、声景、触感都由页面实现；WebView 壳只负责窗口、离线资产、返回键与触感权限。没有 Android 通知、桌面小组件、Google Play 结算。
- **安装验证**：本仓库提供静态校验日志，但没有在实体机/模拟器上回归触屏与音频链路；页面本体通过浏览器 e2e，实际安装后若遇到 OEM WebView 兼容问题，可在手机浏览器打开同版本 HTML 对照排查。
- **无自动更新**：分发新版本需要重新传 APK 覆盖安装；因为签名一致，存档和覆盖安装可以保留。
- **iOS 未做**：本环境无法编译/签名 iOS；iPhone 可以先用浏览器版或 PWA“添加到主屏幕”，要真正的 App Store 包需要 Mac + Xcode。
- **签名密钥**：本仓库包含侧载用 keystore，方便以后覆盖升级；请勿把它当作面向公众/Play 商店的生产密钥。

## 7. 相关文档

- [README](../README.md)
- [v1.8 加回拐角/L/J/T/S/Z](14-v1.8-corners-lj-t-sz.md)
- [v1.7 常规积木/必可消线/清风收尾与整理](13-v1.7-standard-shapes-clear-sweep.md)
- [v1.6 更低难度/居中结束面板/新形状说明](12-v1.6-easier-opening-centered-end.md)
- [v1.5 随机开局/结束渐暗说明](11-v1.5-random-opening-end-fade.md)
- [v1.4 规则与性能说明](10-v1.4-half-cell-clear-difficulty.md)
- [v1.3.1 性能诊断](08-performance-notes.md)
- [v1.3 容错吸附](07-v1.3-tolerant-snap.md)
- [Android 工程构建说明](../android/README.md)
