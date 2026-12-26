# 木息方块 · Android 工程

这是一个很薄的 Android WebView 壳，把 `game/dist/index.html` 装进 APK。当前版本：`versionName 1.9.0` / `versionCode 10900`。

## 托管构建（推荐）

仓库的 GitHub Actions 工作流 `.github/workflows/android-apk.yml` 会在推送到 `main`、`release/**` 分支、推送 `v*` 标签或手动触发时构建签名 APK：

- 网页版：`cd game && npm ci && npm run build`
- Android：JDK 17、Android SDK platform 34、build-tools 34.0.0，运行 `./gradlew --no-daemon assembleRelease`
- 构建机使用 runner 预装的 Android SDK，并在 job 内安装所需 platform/build-tools。
- 签名材料以 GitHub Actions Secret 保存：`ANDROID_KEYSTORE_BASE64`（PKCS12 keystore 的 Base64）和 `ANDROID_KEYSTORE_PASSWORD`。等价本地文件为被 `.gitignore` 忽略的 `keystore/muxi-release.jks` 与 `keystore.properties`。不要提交明文密钥。
- 产物：`app/build/outputs/apk/release/app-release.apk`，工作流 artifact 名 `muxi-blocks-apk`。

## 本地构建

要求：JDK 17、Android SDK（platform 34、build-tools 34.0.0）。

```bash
cd ../game && npm ci && npm run build
cd ../android
./gradlew --no-daemon assembleRelease
```

`syncWebAsset` 会在 `preBuild` 前把 `../game/dist/index.html` 复制到 `app/src/main/assets/index.html`，网页版与 APK 内置页面同源。

## 关键约定

- `applicationId` 是 `com.muxiblocks.game`，应用名是“木息方块”。
- 只申请 `VIBRATE` 权限；没有网络、存储等权限，游戏完全离线。
- 固定竖屏；系统字体缩放固定在 100%，避免棋盘布局被挤坏。
- 最小 Android 8.0（API 26），targetSdk 34。

## 签名说明

- v1.9.0 使用新的侧载 release key 签名，证书 SHA-256：`87:AA:31:B9:8D:28:8F:27:BB:FA:13:F7:1D:F5:D1:12:7C:F0:F5:73:A7:85:9C:63:5F:9C:D8:E8:A7:B2:06:4C`。
- v1.8.0 APK 的旧证书不同（SHA-256 `6fbfabbe265c93b443fb4e71551191aa76febe33d0960b31eb4026a1166106c8`），因此 v1.9.0 不能直接覆盖 v1.8.0；请先卸载旧版，再安装新版（卸载会清除应用内本地存档）。后续版本请继续使用同一 v1.9 keystore 才能直接覆盖升级。
- 当前 keystore 与本机 `keystore.properties` 均被 `.gitignore` 排除；GitHub Actions 使用仓库 Secrets，不要把密钥或密码提交到仓库。
