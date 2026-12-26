# 23 · 微信小游戏 M3 第一阶段：12 关闯关 UI 与存档闭环

> 版本：`minigame/` **0.5.0**；日期：2026-12-26  
> 状态：自动测试 41/41、Chromium 交互冒烟、官方预览通过；**尚未真机复测 0.5.0**。  
> 基线未动：经典模式、设置、0.3.3 音频（共享 SoundEngine + tanh8 WaveShaper）、消除 FX 全部沿用。

## 1. 本次交付

### 1.1 入口与选关

- 底部三页签：**经典 / 闯关 / 探针**（每项由 `tabRects` 等分，默认 393×871 与 320×568 均通过几何检查）。
- 「闯关」打开两章 12 关选关页：2 列 × 3 行 / 章，卡片显示关卡号、标题、简短目标、三星状态（★ 已获 / ☆ 未获）；章节标题与本章 ★ 合计；当前选中卡高亮。
- 数据与目标文案只来自共享 `game/src/core/levels.js`（`LEVELS / CHAPTER_TITLES / goalShortSummary`），没有复制关卡表或目标计算。

### 1.2 关卡棋盘与 HUD

- 固定盘面、固定手牌与步数；只用共享 `LevelEngine`，选择关卡后建立 / 恢复运行态，拖动、点选、预览、非法反馈复用原输入管线。
- 闯关 HUD 左卡：`第 x/12 关 · 剩余步数`、大号剩余步数、得分；右卡：关名、多个目标的实时进度（例如 `消线 0/1`、`叶印 0/2`、`连击 0/2`、`清盘`）。
- 底部提示继续显示目标与剩余步数；仍在盘上的标记格右上角绘制**叶印徽记**，被消掉后不再出现。
- 关卡内无随机补牌 / 清风整理；落子直接调用 `LevelEngine.place`（共享规则判定胜负、步数、星级与失败原因）。

### 1.3 结算与弹层

- 通关 / 失败都先等本步演出与输入锁结束，再弹关卡结算；结算不再允许回看棋盘。
- 通关：显示关序号、章节、标题、三颗星、首次通关 / 星级新纪录、本关得分、步数 / 参考步数(par) / 上限、提示；提供「下一关」主按钮、重玩本关、选择关卡、返回经典。
- 失败（步数用完 / 无落点）：显示目标进度、已用步数、提示；主按钮「再试一次」，次按钮选择关卡 / 返回经典；不写通关纪录。
- 重复通关只保留更高星级；`save.levels.records[id] = { stars, cleared }`，进行中每次落子写 `save.levels.current`，结束时清空；`selected` 同步。
- 关卡内顶部设置仍可用；设置里的「重新开始本局」二次确认后回到本关固定初始状态，不清除已获纪录。选关页不显示该重开按钮。

### 1.4 续玩与模式隔离

- 关卡进行中的快照存入共享存档 `levels.current`；刷新后若该快照合法且 `status==='playing'`，启动直接恢复关卡棋盘与手牌。
- 切回「经典」会恢复经典会话引擎，不影响经典分数 / 最高分；经典进度不写 `levels`，闯关进度不写 `classic.engine`。
- 通关后快照为 null，刷新回到选关 / 经典（本次不自动开启下一关）。

## 2. 修改文件

- `minigame/src/game/app.js`：`LevelEngine` / `LEVELS` 接入、三页签、选关与关卡落子提交、关卡结算、重开分支、关卡快照恢复。
- `minigame/src/game/layout.js`：`NAV_TABS=['classic','levels','diag']`、`levelSelectLayout`、`levelResultLayout`。
- `minigame/src/render/screens.js`：关卡 HUD、选关页、叶印标记、关卡结算（通关/失败）。
- `minigame/tests/layout.test.mjs`：三页签、12 关卡片不压页签、三种结算按钮布局断言。
- `minigame/scripts/browser-smoke.mjs`：新增选关 → 1-1 通关 → 下一关 → 刷新续玩 → 1-1 步数耗尽失败 → 重试 → 设置确认重开断言与截图。
- 版本 `0.5.0`，包 / lock / 构建说明同步；未修改共享规则层与音频配方。

## 3. 验证（2026-12-26 23:00–23:12）

- `npm run check`：**41/41 通过**（构建、verify-dist、Node 单测；layout 断言扩展）。
- Chromium `wx` 替身完整冒烟（无 drift 放行）通过，新增关卡链路全部断言成立：
  1. 点「闯关」→ screen=levels/view=select，12 关、无纪录；
  2. 点 1-1 卡片 → 进入 1-1 playing，`selected/current` 写档；
  3. 共享参考解落子 → won、3 星、首次通关、124 分、1 步；存档 record `{stars:3,cleared:true}`、current=null；
  4. 点「下一关」→ 进入 1-2 0 手，刷新后仍恢复 1-2 playing 且 1-1 三星保留；
  5. 1-1 三步不达标 → failed/moves、overlay won=false/stars=0、纪录仍为三星；「再试一次」重开 0 手；
  6. 关卡内设置 → 重开二次确认 → 新 1-1 0 手、纪录保留；
  7. 既有经典拖放 / 点选 / 非法 / 续玩 / 消线 FX / 结算 / 设置四项开关 / 重开确认全部继续通过，页面异常 0。
- 截图：`docs/screenshots/minigame-m3-levels/`（选关、1-1 棋盘、三星通关结算、步数耗尽失败结算；Chromium，不是真机）。
- 报告：`docs/test-evidence/wechat-m3-levels-browser-shim.json/.txt`、`wechat-m3-levels-preview-info.json`。
- 官方 CLI `preview` 成功：**249.2 KB / 255,161 Byte**，新二维码 `minigame/artifacts/m3-levels-qr.jpg`（会过期）；此前二维码均过时。

## 4. 边界与后续

- 0.5.0 尚未真机复测；新三页签、选关卡片触控、关卡提示与结算的实机排版 / 手感待荣耀走查。
- 本次只是 M3 第一阶段：教学进阶层、五种木色切换、更多作品说明 / 完整菜单仍待做；分享入口仍按平台限制不强行上线。
- 关卡数据 / 胜负 / 星级全部用共享 `LevelEngine`；本阶段未改 `game/`。若后续共享 level 规则变化，应象 M2 一样刷新 parity 与回归，不在小游戏复制规则。
