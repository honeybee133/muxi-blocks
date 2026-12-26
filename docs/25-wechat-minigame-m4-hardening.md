# 25 · 微信小游戏 M4 自动硬化第一轮

> 版本：`minigame/` **0.7.0**（M4 自动硬化，非真机验收结论）  
> 日期：2026-12-26  
> 已通过：Node 单测 **42/42**、完整 Chromium 交互冒烟、开发版与生产包校验、官方 CLI `preview`（最终为压缩生产包）。  
> **未完成**：真机性能 / 内存 / FPS、Android + iOS 真机、安全区极端屏、真实设备触感音频、隐私资质材料、体验版上传与提审。

## 1. 本轮加固内容

### 1.1 内存告警降级

- `wx-runtime` 可选订阅 `wx.onMemoryWarning`：缺失接口不报错；收到告警计数到 `runtime.lifecycle.memoryWarning`，回调控制器。
- 控制器只做一件事：**释放整屏离屏静态 backdrop 缓存**，`offscreenMode='fallback'`，由既有 `paintBackdrop` 直绘背景；不清棋盘、不重置关卡、不丢设置 / 存档、不停止输入。窗口尺寸变化重新布局时会重建缓存（仍按 `MAX_RENDER_DPR=2` 上限）。
- 诊断页「前后台 / 中断」行追加 `内存N`；诊断报告生命周期段记录告警与释放次数。

### 1.2 12 关真实控制器走查

- Chromium 冒烟读取共享 `LEVEL_SOLUTIONS`，逐关通过 `app.startLevel` → `app.commitPlacement`（真实关卡提交、存档、演出、结算弹层）走完 12 关参考解；
- 每关断言：通关 `won`、步数 == `par`、三星、结算 overlay `stars=3`、`levels.records[id]={stars:3,cleared:true}`、`levels.current=null`；
- 完成后选关页显示 **12/12 关、36/36 星**（`m4-all-levels.png`），证明关卡 UI 与共享数据在全部 12 关一致，不只 1-1。

### 1.3 坏引擎 / 坏关卡快照恢复

- 冒烟把本地存档中 `classic.engine` 与 `levels.current` 写成损坏对象，保留 `classic.best=777 / levels.records(12关) / prefs.seenHowTo=true / tone=honey`，然后真实刷新页面；
- 恢复结果：回到经典干净新局（0 手 / 0 分 / 非结束）、overlay=null、最高分仍 777、12 关三星纪录完整、引导不再弹、无渲染异常（`m4-recovered-save.png`）；
- 与已有 Node 测试互补：Node 覆盖非法 JSON / 坏引擎 / 未知 daily / 存储写入失败；浏览器覆盖刷新入口与 UI 恢复结果。

### 1.4 生产构建去除调试全局

- `build.mjs --production` 用 esbuild `define __MUXI_DEV__=false` + minify 生成正式包；
- 仅开发构建在 `GameGlobal / globalThis` 暴露 `__MUXI_M0__`、`__MUXI_M0_SHAPES__`；生产包不暴露调试对象；
- 新 `npm run verify:prod`：生产构建 → `verify-dist` 语法 / 禁网络 / 禁新语法 / 包体预算 → `verify-prod` 检查无调试全局、无 `__MUXI_DEV__`、入口文案存在；
- `verify-dist` 的可选链检查排除压缩后三元 + 小数的误报（`cond?.26:.42` 合法）；仍检查真正的 `?.`、`??`、逻辑赋值与 vm 解析。
- 最终输出：生产 `dist/game.js` **135.3 KB minified**，整包 **139.8 KB / 143,159 Byte**（官方 preview 口径）；开发包此前约 261 KB。最终 `minigame/dist/` 保留生产构建，**不要用 `__MUXI_M0__` 调试生产包**；开发冒烟前重新 `npm run build`。

## 2. 验证汇总（2026-12-26 23:37–23:45）

- `npm run check`：42/42 通过；新增运行时生命周期单测（hide/show、audio interruption、memory warning 计数回调；旧基础库缺接口不抛错）。
- 开发包 Chromium 完整冒烟通过（无 drift 放行）：
  - 既有首启三页引导 / 经典拖动点选 / 设置四项 / 五种木色 / 重开确认 / 闯关 1-1→1-2 续玩→失败重试 / 设置重开全部继续通过；
  - 内存告警：`backdrop` 释放为 null、mode=fallback、计数 1、棋局 moves=2/score=6 不变、无渲染异常；resize 后 backdrop 重建、mode=ok、棋局仍一致；
  - 12 关逐关通关三星与 archive 写档；保存损坏后恢复如 1.3；页面异常 / 控制台 error 0。
- `npm run verify:prod` 通过：生产 minified 135.3 KB，`verify-dist` + `verify-prod` 通过。
- 官方 CLI `preview` 成功（生产包）：**TOTAL 139.8 KB / 143,159 Byte**，23:44:57；新二维码 `minigame/artifacts/m4-hardening-qr.jpg`。
- 归档：`docs/screenshots/minigame-m4-hardening/`（3 张 Chromium）、`docs/test-evidence/wechat-m4-hardening-browser-shim.json/.txt`、`wechat-m4-hardening-preview-info.json`、`wechat-m4-hardening-devtools-preview.txt`。

## 3. M4 剩余（必须真机 / 账号 / 主体才能完成，不声称通过）

- **真机性能与内存**：荣耀中端 Android 至少连续游玩 / 连续多关，记录帧间隔 p95、峰值内存、发热；低端 Android 与旧 iPhone 降效验证；当前只有 Chromium 逻辑测试，没有真机 FPS / 内存数据。
- **真机交互**：安全区 / 刘海 / 极端宽高比、系统字号 / 字体回退、真实触控拖动、震动与音频听感；0.3.3 音频仍未获新真机测量。
- **真实生命周期**：来电 / 系统中断 / 切后台杀进程 / 本地日期变化、弱网络无关（本作无网络）、本地存储满 / 权限异常；自动替身不能替代系统行为。
- **发布主体**：AppID 已是本机测试号；个人 / 企业主体、小游戏备案 / 软著 / 名称类目材料、隐私说明与实际数据行为核对；上传体验版、成员测试、提审与发布均未执行（无公开链接）。
- **分享**：仍受此前平台限制，不显示公开转发入口；待平台限制解除且真机验证分享 / 返回成功后再接入。

完成上述真机与主体项后，再冻结提审版本；在此之前 0.7.0 只是自动硬化候选用包，不是可发布结论。
