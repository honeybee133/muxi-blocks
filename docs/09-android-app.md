# 09 · Android 安装版（APK）说明

> 版本：v1.9.0（网页版同步包含双模式精简、八档连锁难度与 3 秒结束渐暗；历史见 [`15-level-mode.md`](15-level-mode.md) 与 [`14-v1.8-corners-lj-t-sz.md`](14-v1.8-corners-lj-t-sz.md)）  
> 目标系统：Android 8.0（API 26）及以上；纯 Java + 系统 WebView，APK 内没有原生 `.so`，对 ARM64/ARMv7/x86 均适用  
> 包名：`com.muxiblocks.game`  
> 应用名：木息方块  
> 版本：versionName `1.9.0` / versionCode `10900`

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

把 `release/muxi-blocks-v1.9.0.apk` 传到 Android 手机后：

1. 用手机文件管理器点开 APK。
2. 系统提示“未安装未知来源应用”时，允许当前文件管理器/浏览器“安装未知应用”。
3. 点击安装 → 打开 → 木息方块。

Android 8.0 以下无法安装；Android 8.0 及以上都可以。v1.9.0 APK 使用新的侧载 release key 签名（证书 SHA-256 `87:AA:31:B9:8D:28:8F:27:BB:FA:13:F7:1D:F5:D1:12:7C:F0:F5:73:A7:85:9C:63:5F:9C:D8:E8:A7:B2:06:4C`）。它与 v1.8.0 的签名证书不同，**不能直接覆盖 v1.8.0**：请先卸载旧版再安装；卸载会清空 App 本地存档。后续版本需继续使用同一 v1.9 keystore 才能覆盖升级。

> 这是供**侧载试玩**的签名密钥；本地文件在 `android/keystore/muxi-release.jks` 与 `android/keystore.properties`（均被 `.gitignore` 忽略）。GitHub Actions 使用仓库 Secrets `ANDROID_KEYSTORE_BASE64` 与 `ANDROID_KEYSTORE_PASSWORD`。如果以后要上 Google Play 或公开发布，请生成自己的新 keystore，不要把公网发布和这把测试钥匙混用。

## 3. 工程结构

```
android/
├── README.md                       # 构建/签名/升级说明
├── settings.gradle
├── build.gradle                    # AGP 8.5.2
├── gradle.properties
├── gradlew / gradle/wrapper/       # Gradle 8.7 wrapper
├── keystore.properties             # 侧载签名配置（本地/CI，不入库）
├── keystore/muxi-release.jks       # 侧载 release key（本地/CI，不入库）
└── app/
    ├── build.gradle                # applicationId / 版本 / 同步游戏资产 / 签名
    └── src/main/
        ├── AndroidManifest.xml
        ├── assets/index.html       # 构建时从 game/dist/index.html 复制
        ├── java/com/muxiblocks/game/MainActivity.java
        └── res/                    # 应用名、木色主题、自适应图标
```

## 4. 构建

推荐用仓库的 `.github/workflows/android-apk.yml`：在工作流中构建网页版、恢复 Secrets 中的签名材料、使用 runner 的 JDK 17 与 Android SDK 34 执行 `assembleRelease`，并上传 `muxi-blocks-apk` 产物。本地构建同样需要 JDK 17、Android SDK platform 34、build-tools 34.0.0 和 Gradle 8.7 wrapper：

```bash
# 1) 先构建网页版单文件
cd game && npm ci && npm run build

# 2) 再构建 APK（Gradle 会在 preBuild 自动同步新的 dist/index.html）
cd ../android
./gradlew --no-daemon assembleRelease
```

产物：`android/app/build/outputs/apk/release/app-release.apk`。

托管 runner 是 x86_64 Linux，不需要 AAPT2 覆盖参数。签名材料从 GitHub Actions Secrets `ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` 还原到 `android/keystore/muxi-release.jks` 和本地 `android/keystore.properties`；两者在本地均被 `.gitignore` 忽略，不能提交。

验证：

```bash
aapt2 dump badging release/muxi-blocks-v1.9.0.apk
apksigner verify --verbose --print-certs release/muxi-blocks-v1.9.0.apk
zipalign -c -v 4 release/muxi-blocks-v1.9.0.apk
```

## 5. 更新游戏版本时

1. 改 `game/` 里的源码并重新 `npm run build`；
2. 同时改 `android/app/build.gradle` 里的 `versionName` 和 `versionCode`（`versionCode` 必须递增，例如 10800 → 10801）；
3. 重新 `./gradlew assembleRelease`；
4. 用新的步骤验证，再把 APK 拷到 `release/` 并更新 `SHA256SUMS.txt`。

由于 `syncWebAsset` 每次构建都会从 `game/dist/index.html` 复制，网页版与 APK 内置页面不会出现版本漂移。

## 5.1 本次构建与校验结果

APK 产物：`release/muxi-blocks-v1.9.0.apk`（**101,295 字节**；`applicationId` `com.muxiblocks.game`；versionCode `10900` / versionName `1.9.0`；SHA-256 `951f9747e3e0b262776d6614c715564de46f9d6d51bf4dd7e10819a647dd2e27`）。APK 内已同步最终单文件游戏，大小 **223,885 字节**，SHA-256 `5fb0bb2b5bd761acd72cbc1a85ce8571b97825d46861f712639cfa2008dbba82`。`release/muxi-blocks-v1.9.0.html` 直接从该 APK 的 `assets/index.html` 提取，保证与安装包内页面逐字节一致；它和 Windows 上生成的 `game/dist/index.html` 只在 CRLF/LF 行尾上不同，内容归一化后一致。

- 构建：GitHub Actions 工作流 run `51969009359`（release 分支 `bd33df6`）成功，JDK 17 + Android SDK 34；日志保存于 [`test-evidence/android-apk.txt`](test-evidence/android-apk.txt)。
- `aapt2 dump badging`：`versionCode='10900' versionName='1.9.0'`，label 为“木息方块”，launchable activity 为 `com.muxiblocks.game.MainActivity`，minSdk 26 / targetSdk 34；
- 权限：**只有** `android.permission.VIBRATE`，没有 `INTERNET`、存储、定位等权限；
- `apksigner verify --verbose --print-certs`：**验签通过**（APK Signature Scheme v2），签名证书 SHA-256 为 `87aa31b98d288f27bbfa13f71df5d1127cf0f573a7859c635f9cd8e8a7b2064c`。新旧证书不同，v1.9.0 不能覆盖 v1.8.0，详见第 2 节；
- APK 内没有原生 `.so` 库（9 个条目，解压后共 237,859 字节内容，101,295 字节 APK），`zipalign -c -v 4` 通过。

完整验证摘录：[`test-evidence/android-apk.txt`](test-evidence/android-apk.txt)。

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
