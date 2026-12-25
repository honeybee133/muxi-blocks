# 木息方块 · Android 工程

这是一个很薄的 Android WebView 壳，把 `game/dist/index.html` 装进 APK：

```bash
cd ../game && npm install && npm run build
cd ../android
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-arm64
export ANDROID_HOME=/opt/android-sdk
./gradlew --no-daemon -Pandroid.aapt2FromMavenOverride=/opt/android-tools/aapt2 assembleRelease
```

产物：`app/build/outputs/apk/release/app-release.apk`。

## 要求

- JDK 17
- Android SDK：`platforms;android-34`、`build-tools;34.0.0`
- Gradle wrapper 使用 8.7；AGP 8.5.2
- minSdk 26（Android 8.0），targetSdk 34
- 普通 x86_64 主机无需覆盖 AAPT2；本项目当前主机是 ARM64，Google Maven 只提供 x86_64 的 Linux AAPT2，所以通过 `/opt/android-tools/aapt2`（qemu-x86_64 wrapper）覆盖运行。包装脚本和 amd64 依赖只在构建机需要，不进入 APK。

## 关键约定

- `app/build.gradle` 中的 `syncWebAsset` 任务在 `preBuild` 前把 `../game/dist/index.html` 复制到 `app/src/main/assets/index.html`。更新游戏后重新构建即可，不需要手动复制。
- `applicationId` 是 `com.muxiblocks.game`，应用名是“木息方块”。
- 只申请了 `VIBRATE` 权限，没有网络权限；游戏完全离线。
- 版本号由 `app/build.gradle` 的 `versionCode` / `versionName` 控制。当前：`10800` / `1.8.0`。
- 返回键先派发 Escape 键关闭游戏内弹层，没有弹层再退出。
- 固定竖屏；系统字体缩放被固定在 100%，避免棋盘布局被挤坏。

## 签名

release 构建使用 `keystore.properties` 里的本地侧载密钥：

```properties
storeFile=keystore/muxi-release.jks
storePassword=...
keyAlias=muxi
keyPassword=...
```

这把钥匙用于侧载和覆盖升级，方便试玩；**如果要上 Google Play 或公开发行，请重新生成自己的 keystore 并妥善保管**。

## 校验

```bash
/opt/android-sdk/build-tools/34.0.0/aapt2 dump badging \
  app/build/outputs/apk/release/app-release.apk
/opt/android-sdk/build-tools/34.0.0/apksigner verify --verbose \
  app/build/outputs/apk/release/app-release.apk
```

当前产物（v1.8.0，90,511 字节）已复制到 `../release/muxi-blocks-v1.8.0.apk`，SHA-256 与网页/ZIP 一起记录在 `../release/SHA256SUMS.txt`；校验结果见 `../docs/test-evidence/android-apk.txt`。

> 本机是 ARM64 主机，直接执行 build-tools 的 x86_64 原生工具会报格式错误；`aapt2` 走 `/opt/android-tools/aapt2` 的 qemu wrapper，`zipalign` 需要时用 `/usr/bin/qemu-x86_64-static` 运行。`apksigner` 是 Java 脚本，直接用 JDK 17 运行即可。

更完整的说明、安装方式和取舍见 [`../docs/09-android-app.md`](../docs/09-android-app.md)。
