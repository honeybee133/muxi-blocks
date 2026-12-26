# 26 · 微信小游戏同步 App/APK v1.9.0（0.8.0）

> 日期：2026-12-27  
> 远程基线：`origin/main @ 42e386e`「合并 PR #4：发布 v1.9.0（README 与 Android APK）」；APK `release/muxi-blocks-v1.9.0.apk`、Android `versionName 1.9.0 / versionCode 10900`。  
> 小游戏：`minigame/` **0.8.0**；分支 `feat/wechat-minigame-v1.9-sync`。

## 1. 与远端最新版的差异核对

远端 v1.9.0 相对此前小游戏同步时新增 / 强调的玩法：

1. **仅经典 + 闯关两种模式**，每日模式已彻底下线（小游戏 0.4.0 起已按此建模）。
2. **八档分数自动难度 + 自然连锁手牌**：共享 `game/src/core/engine.js` 唯一实现；八档只改变连锁尝试概率 8% → 85%，三块始终可拿可放，不新增锁 / 扣牌 / 升档 UI；小游戏直接打包同一内核并保留经典 parity 冻结基线。
3. **无空间慢结束节奏（v1.9.0 补齐）**：此前小游戏在最后一步特效结束后直接弹结算，缺少远端 APK / 网页的 1.5 秒观察窗、3 秒渐暗与托盘查看暂停。本分支已对齐，见第 2 节。
4. 小游戏自己的平台层能力（教学、五木色、设置、音频波形输出补偿、内存回退、生产包）继续保留；不复制 APK 的 DOM/CSS，也不引入联网 / 账号。

## 2. 本次同步实现：慢结束节奏（0.8.0）

规则原因与时长直接取自共享 `game/src/core/ending-rules.js`（`endingKindFor / ENDING_FADE_MS / ENDING_PANEL_DELAY_MS`）；小游戏适配在 `minigame/src/game/ending-timing.js` 与 `app.js`：

- **无空间（no-space，经典自然结束 / 闯关死局失败）**：
  - 本步落子 / 消线演出收束后先进入 **1.5 秒观察窗**，不立刻变暗、不弹结算，棋盘与页签仍锁；
  - 观察窗只开放**剩余托盘木块拿起查看**：按住超过 1.5 秒也不会开始结束；只轻点未拖动不提前结束；真正拖动松手（含取消）立即开始渐暗；未操作则 1.5 秒后自动开始；
  - 进入 **3 秒线性渐暗**，暗幕在 Canvas 内以径向遮罩逐帧加深；渐暗期间不弹结算且持续锁输入；完成后再显示原游戏结算面板；
  - 观察窗 / 渐暗期间「减少动态」仍保留 3 秒（看清盘面属于功能性渐暗，不是位移弹跳）。
- **步数耗尽（moves，闯关步数用完）**：不设观察窗；正常约 0.58 秒短渐暗 / 600ms 后结算，减少动态时暗幕即时、120ms 后结算。
- **通关**：`endingKindFor` 返回 null，不渐暗，沿用闯关三星结算。
- 终局音效移到观察窗结束、渐暗开始时触发一次；取消 / 重开 / 切屏 / 切后台收束时取消未完成计时，避免迟到的旧局结算弹层。
- 内存告警 / resize 等平台事件在终局流程中不会提前弹结算；观察窗和渐暗由 App 状态机 + rAF 驱动，重开 / 切屏用 `cancelEnding()` 清理。

### 验证

- 新增 `tests/ending-timing.test.mjs` 3 项：无空间观察窗 / 3 秒渐暗 / 延迟（含减少动态）、步数短过渡（含减少动态 120ms）、共享 `endingKindFor` 映射；Node 单测 **45/45 通过**。
- Chromium `wx` 替身冒烟新增真实时钟断言：
  - 经典结束进入 `ending.kind='no-space'`、观察窗中段仍 `phase='grace'`、overlay=null、锁输入；
  - 真实鼠标按住最后一块剩余木块超过 1.5 秒（1.7 秒）仍停留在 grace，hint 显示「没有空位了 · 松开后结束」；
  - 松手后立即 `phase='fade'`，`fadeMs=3000`，中段渐暗进度约 0.31、仍无 overlay；实测从松手到结算约 **2.96 秒**（rAF / 计时误差内）；
  - 渐暗结束后旧结算面板正常出现；原有首次引导 / 五木色 / 经典 / 12 关逐关三星 / 坏档恢复 / 内存告警 / 音频断言继续全过，页面异常 0。
- `npm run verify:prod` 通过：生产 `game.js` **139.8 KB**，整包约 176.9 KB；官方 `preview` 成功：**144.3 KB / 147,734 Byte**（2026-12-27 00:28:38），新二维码 `minigame/artifacts/v190-sync-qr.jpg`。
- 截图：`docs/screenshots/minigame-v190-sync/v190-no-space-fade.png`（渐暗中段，Chromium 替身）；报告 `docs/test-evidence/wechat-v190-sync-browser-shim.json/.txt`、`wechat-v190-sync-preview-info.json`、`wechat-v190-sync-devtools-preview.txt`。

## 3. 分支、文档与项目信息

- 分支：`feat/wechat-minigame-v1.9-sync`（从 `main @ 42e386e` 拉出）。
- 提交 1：`新增微信小游戏工程（M0–M4 经典/闯关/教学/五木色与自动硬化）`；提交 2：同步 v1.9.0 慢结束 + 文档 / 项目版本 0.8.0。
- 根 `README.md`：保留 v1.9.0 APK / 离线网页 / 在线地址，规划段更新小游戏 0.8.0 与同步记录；`docs/17` 与 `minigame/README.md` 更新版本、功能与 45 项测试。
- 整体信息：`minigame/package.json / package-lock` 0.8.0；`build.mjs` / `project.config.json` 描述同步 v1.9.0；界面版本角标 `v1.9`。
- 提交范围不含小游戏 `dist / artifacts / node_modules / project.private.config.json`（由 `.gitignore` 排除）；当前工作区最终 `dist` 为生产包，开发冒烟前需 `npm run build`。

## 4. 边界

- 全部验证仍为 Node / Chromium 替身 / 官方开发者工具预览；**0.8.0 未真机复测**，慢结束观察窗 / 渐暗在真机的 60fps、触摸与系统后台行为需真机走查。
- 远端 APK 的每日模式、自然连锁锁链等旧 UI 已不存在；小游戏保持同一共享 core，未另写规则。
- 分享平台限制、主体资质 / 提审与 M4 真机性能内存项仍按 `docs/25` 保留为待办，PR 合入不等于可正式发布。
