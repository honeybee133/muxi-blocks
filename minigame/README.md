# 木息方块 · 微信小游戏（同步 App/APK v1.9.0，包版本 0.8.0）

这是 [总体计划](../docs/17-wechat-minigame-plan.md) 的微信小游戏实现。当前与仓库最新 App/APK **v1.9.0** 共用同一份共享规则内核：仅经典与闯关两种模式、八档隐藏分数难度与自然连锁发牌、无空间 1.5 秒观察窗 + 3 秒渐暗。仍是开发预览，**未真机复测 0.8.0、未提审发布**。

最新同步记录：[docs/26-wechat-minigame-v1.9.0-sync.md](../docs/26-wechat-minigame-v1.9.0-sync.md)。  
此前往期记录：[M0 真机](../docs/18-wechat-minigame-m0.md)、[M1](../docs/19-wechat-minigame-m1.md)、[M2 视觉/经典闭环](../docs/20-wechat-minigame-m2-fx.md)、[音频同源与平台补偿](../docs/21-wechat-minigame-app-audio-parity.md)、[M3 闯关](../docs/23-wechat-minigame-m3-levels.md)、[M3 教学/五木色](../docs/24-wechat-minigame-m3-polish.md)、[M4 自动硬化](../docs/25-wechat-minigame-m4-hardening.md)。

## 当前功能

- **经典 / 闯关 / 探针**三页签；探针仅作开发诊断。
- **经典**：8×8 木块，拖动 / 点选、预览 / 非法回弹、消线 / 补牌 / 清风整理与收尾 / 连击、自动续玩。
- **闯关**：两章 12 关选关星级、固定盘面 / 手牌、剩余步数与目标进度、叶印标记、通关三星 / 失败结算、下一关 / 重玩 / 选关 / 返回经典、进行中刷新续玩；进度独立写共享 `levels`。
- **v1.9.0 规则同步**：
  - 经典与闯关直接打包共享 `game/src/core/` + `game/src/store.js`，不复制规则；八档隐藏难度只调自然连锁发牌尝试概率（8%→85%），三块始终全部可选可放，无锁槽、无难度提示；
  - 无空间结束：本步演出后先 **1.5 秒观察窗**（仅可拿起剩余木牌查看，按住超过 1.5 秒不结束；真正拖动松手才开始；未操作则到期开始），再 **3 秒渐暗**，之后才弹结算；减少动态仍保留这 3 秒；
  - 闯关步数耗尽走约 0.6 秒短过渡（减少动态 120ms）；通关不渐暗。
- **设置**：音效、自然声景、触感反馈、减少动态效果四项独立开关，加五种木色循环（蜜蜡 / 琥珀 / 樱桃 / 紫檀 / 青苔）；即时生效并写入 `save.prefs`。
- **教学 / 说明**：首启三页引导（拖动/点选、整行消除、经典与闯关目标），`prefs.seenHowTo` 持久化；顶部「说明」或设置内可重开。
- **结算 / 重开**：经典结算含分数、纪录、消除线数、最高连击、落子手数并可进设置；重新开始需二次确认，设置重开保留纪录；闯关结算含星级、得分、步数 / par / 上限与提示。
- **平台能力**：离屏背景 + DPR 上限 2；内存告警释放静态缓存回退直绘且不丢进度；前后台 / 音频中断挂起恢复；生产构建不暴露调试全局。

## 音频

音频直接继承 App 的共享 `game/src/ui/audio.js::SoundEngine`；音效配方、三总线、原音量、包络、风声、自然声景、声像均同源。微信平台层只额外加静态 `tanh(8x)` WaveShaper 输出补偿（`master .95` 保持，无压缩器；无 WaveShaper 回退保守直连），当前基线自 0.3.3 起未再调音。真机测量仍需复测。

## 工程与验证

- `src/game/ending-timing.js`：引用共享 `ending-rules` 的无空间 / 步数终局时序适配，不复制规则。
- `src/game/fx.js` + `src/render/effects.js`：消除演出时间线（闪线、环、粒子、飘分、Callout、屏震、减少动态）。
- `src/game/app.js`：Canvas 控制器，统一处理经典 / 闯关 / 引导 / 设置 / 终局观察窗与渐暗。
- `tests/`：布局、拖动几何、共享内核冻结基线、平台生命周期、经典会话、音频 App↔小游戏 parity / 补偿、FX、终局时序共 **45 项** Node 单测。
- `scripts/browser-smoke.mjs`：无头 Chromium + `wx` 替身（**不是微信模拟器 / 真机**），覆盖真实鼠标拖放、设置、教学、五木色、闯关全 12 关、坏档恢复、内存回退与慢结束真实时钟断言。
- `dist/`：构建产物；最终工作区默认生产包已去调试全局。`artifacts/` 本地截图 / 报告 / 预览二维码不提交。

```powershell
cd "F:\Working\Muxi Block\muxi-blocks\minigame"
npm install
npm run check             # 开发构建 + verify-dist + 45 项单测
npm run verify:prod       # minified 生产包 + 无调试全局校验（最终 dist 为生产包）
npm run build             # 生成开发包；运行 browser-smoke 前需先构建
node scripts/browser-smoke.mjs
```

AppID 放本机 `project.private.config.json`（已忽略），也可用 `WX_MINIGAME_APPID`；不要提交 AppSecret / 私有配置 / 构建产物。

## 导入 / 预览 / 真机待办

1. 微信开发者工具（Stable）导入 `minigame\dist`，项目类型 **小游戏**；或用服务端口 CLI `preview --project ...\dist`。
2. 首启应出现三页教学；关闭后主界面有「说明 / 设置」与经典 / 闯关 / 探针。最终 0.8.0 二维码见 `artifacts/v190-sync-qr.jpg`（本地忽略，会过期）。
3. **未完成**：0.8.0 真机连续游玩 / 帧率 / 内存 / 发热、安全区、真实来电中断、声音 / 震动听感；主体资质、隐私材料、上传体验版与提审。**不把自动测试 / 预览通过当作可发布结论**。
4. 分享入口仍受平台限制不显示；待限制解除并真机验证再接入。
