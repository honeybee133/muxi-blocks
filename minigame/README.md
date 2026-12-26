# 木息方块 · 微信小游戏（M4 自动硬化，包版本 0.7.0）

这是 [总体计划](../docs/17-wechat-minigame-plan.md) 的 M2 开发版：在已通过荣耀真机的 M0 兼容性基础上，完成经典模式的完整界面、设置、重开确认、结算统计、消除视觉演出，以及和 App 同源的音频。当前仍是开发预览，不是可提审的正式版。

M4 自动硬化记录：[docs/25-wechat-minigame-m4-hardening.md](../docs/25-wechat-minigame-m4-hardening.md)；M3：[docs/24-wechat-minigame-m3-polish.md](../docs/24-wechat-minigame-m3-polish.md)；闯关：[docs/23-wechat-minigame-m3-levels.md](../docs/23-wechat-minigame-m3-levels.md)；M2：[docs/22-wechat-minigame-m2-complete.md](../docs/22-wechat-minigame-m2-complete.md)。  
此前记录：[M0 真机](../docs/18-wechat-minigame-m0.md)、[M1 会话/音效](../docs/19-wechat-minigame-m1.md)、[M2 视觉演出](../docs/20-wechat-minigame-m2-fx.md)、[App 音频差异与平台补偿](../docs/21-wechat-minigame-app-audio-parity.md)。

## 当前有什么

- `src/`：微信小游戏外壳（Canvas 2D 呈现、触摸状态机、`wx` 适配层、探针）。
  - `src/game/session.js`：回合会话控制器；按当前共享 store 的经典模式保存 / 恢复 / 统计，并保留 `levels` 字段。
  - `src/game/fx.js` + `src/render/effects.js`：消除演出时间线（闪线、冲击环、木屑/火花、飘分、Callout、屏震、减少动态）与 Canvas 绘制。
  - `src/platform/sound-engine.js`：直接继承 App 的 `game/src/ui/audio.js::SoundEngine`；音频配方、总线、风声、自然声景、声像全部同源。微信端只额外接无状态 `tanh(8x)` WaveShaper 平台输出补偿（`master .95` 保持；小信号约 ×7.6，无压缩器；无 WaveShaper 时回退直连保守 ×3.8）。
- 玩家界面：
  - 经典模式棋盘、托盘、拖动 + 点选、预览 / 非法回弹、消线 / 补牌 / 收尾、自动续玩；
  - 顶部「设置」：音效、自然声景、触感反馈、减少动态效果，独立开关、即时生效、持久化；
  - 顶部「说明」：首次三页引导（拖动/点选、消线、经典与闯关目标），可跳过 / 上一步；`prefs.seenHowTo` 持久化；随时可从顶部或设置重新打开；
  - 五种木色（蜜蜡 / 琥珀 / 樱桃 / 紫檀 / 青苔）：设置内循环切换，棋盘 / 托盘 / 拖动块即时变色并存 `prefs.tone`；
  - 重新开始本局需二次确认；结算面板显示分数、纪录、消除线数、最高连击、落子手数，并可打开设置（关闭回到结算）；
  - 底部三页签「经典 / 闯关 / 探针」；探针仅开发诊断用。
  - 闯关：两章 12 关选关页（卡片显示星级）、固定盘面 / 手牌、剩余步数与目标实时进度、叶印标记、通关三星 / 失败 0 星结算、下一关 / 重玩 / 选关 / 返回经典、进行中快照刷新续玩；进度写共享 `levels` 字段，与经典隔离。
- 共享模型：每日模式已由共享 `core/store` 下线；小游戏不再提供每日 UI 或第二套规则，旧 `daily` 存档由共享 store 清洗；闯关规则只用共享 `LevelEngine` / `LEVELS`。
- `dist/`：构建产物，把这个目录导入微信开发者工具，项目类型选 **小游戏**。
- `tests/`：布局、拖动几何、经典内核冻结基线、平台适配（含内存告警 / 中断生命周期）、经典会话、音频 App↔小游戏 parity + 平台补偿/降级、FX 共 **42 项** Node 单测。
- `scripts/browser-smoke.mjs`：无头 Chromium + `wx` 替身开发冒烟（**不是微信模拟器 / 真机**），覆盖交互、设置、重开确认、结算、关卡通关 / 失败 / 续玩、音频与截图。
- 共享规则唯一来源仍是 `../game/src/core/` 与 `../game/src/store.js`；本目录没有复制规则。当前无需修改网页版源码。

## 命令

```powershell
cd "F:\Working\Muxi Block\muxi-blocks\minigame"
npm install
npm run check             # 构建 + 产物检查 + 单测
npm run build             # 生成/更新 dist
npm run verify:prod       # minified 生产包 + 校验无调试全局（最终 dist 为生产包）
node scripts/browser-smoke.mjs   # 需先构建；截图与报告写入 artifacts/
```

AppID 放在本机 `project.private.config.json`（已忽略）；构建时也可用 `WX_MINIGAME_APPID`。不要把 AppSecret 提交到仓库。

## 导入 / 预览

1. 在微信开发者工具（Stable）导入 `minigame\dist`，项目类型 **小游戏**；或使用服务端口 CLI `preview --project ...\dist`。
2. 模拟器中应出现「木息方块 M4」：首次会先弹三页引导；关闭后是主界面、顶部说明 / 设置、经典 / 闯关 / 探针页签。
3. 预览二维码由 CLI 写入 `artifacts/`（会过期）；当前以最新生成图为准。
4. 真机复核重点：顶部设置四项开关及持久化、重开确认、结算设置返回路径、减少动态演出、音频与触感；本版 0.4.0 尚未真机复测，0.3.3 音频也未获新真机测量结论。

## 当前边界

- 0.7.0 自动硬化：内存告警只释放 backdrop 回退直绘；12 关参考解在真实控制器全部三星；坏档保留最高分 / 关卡纪录回干净新局；生产包 135.3KB 且无 `__MUXI_M0__` 调试全局。**尚未真机测性能 / 内存 / FPS / 安全区 / 真实中断**，最终包是生产构建，开发冒烟前需 `npm run build`。

- 仅经典模式可玩；每日模式已随共享核心 / store 下线；闯关 12 关只在内核参考解与存档字段中保留，UI 在 M3 接入。
- M3 开发版玩家主流程已齐（经典、12 关闯关、教学说明、设置、五木色）；分享入口与海报仍受平台限制待确认，不强行显示。
- 音频已获用户接受为当前基线（0.3.3，0.4.0 未改音频）；若真机仍觉得小，先核对荣耀系统「应用音量单独调节 / 微信媒体音量」，不要再改共享 App 配方。
- M0 真机通过只覆盖 M0；M2 的视觉特效、音频平台补偿与本次 UI 均只有自动测试、Chromium 替身与官方编译证据，不能替代真机验收结论。
