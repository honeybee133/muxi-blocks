# 19 · 微信小游戏 M1：回合会话、核心音效与适配层

> 对应代码：`minigame/`（版本 `0.2.0`，M0 基线 `0.1.0` 之上增量）  
> 对应计划：[`17-wechat-minigame-plan.md`](17-wechat-minigame-plan.md) 的 M1  
> 前置验收：[`18-wechat-minigame-m0.md`](18-wechat-minigame-m0.md)（M0 已于 2026-12-26 荣耀真机通过）  
> 当前状态：**M1 自动验证、官方开发者工具编译 / 预览打包完成**。M1 新增的正式音效与会话接线尚未重新在荣耀真机实测；不把 M0 的真机结论移花接木成 M1 实测结论

---

## 1. 本阶段交付

M0 已验证“共享内核 + Canvas + 触摸”的可行性；M1 把原先集中在小游戏 `app.js` 里的存档 / 统计 / 模式生命周期拆成可测试的会话层，并把网页版的核心合成音效移植到 `wx` WebAudio。

| 交付 | 路径 | 说明 |
|---|---|---|
| 回合会话控制器 | `minigame/src/game/session.js` | 经典 / 每日各自持有引擎；恢复、开新局、切模式、本地跨天、最高分与统计、存档失败容错 |
| 核心音效引擎 | `minigame/src/platform/sound-engine.js` | 从网页版 `game/src/ui/audio.js` 的合成配方精简移植，使用注入的 `wx.createWebAudioContext()` |
| 运行时注入 | `minigame/src/platform/wx-runtime.js` | 新增 `sound` 实例；原存储、探针、触感、分享、生命周期适配不变 |
| App 接线 | `minigame/src/game/app.js` | 改用 `GameSession`；通过 `onEvent` 语义事件驱动核心音效；首次触摸解锁、切后台挂起、回前台恢复 |
| 可见版本标识 | `minigame/src/render/screens.js` 等 | 品牌角标与探针副标题改为 `M1`，包版本 `0.2.0`；可玩内容仍是经典最小闭环 |

模块依赖方向保持单向：

```text
wx 小游戏
  └─ platform/wx-runtime.js（storage / audio probe / SoundEngine / haptics / share / lifecycle）
       └─ game/app.js（输入状态机、回合表现、探针页、Canvas 重绘）
            └─ game/session.js（存入 storage、取 clock / randomSeed / onEvent，不接触 wx）
                 └─ ../game/src/core/* 与 ../game/src/store.js（唯一规则与存档结构来源）
```

### 1.1 GameSession

- 构造注入 `{ storage, clock, randomSeed, onEvent }`。没有注入 `storage` 直接抛错；`clock` / `randomSeed` 可替换以便测试；`onEvent` 只接收语义事件。
- `init()`：`loadSave` 清洗旧档；经典与每日分别恢复未结束的引擎，损坏 / 已结束快照只重置对应模式；最高分、累计统计尽量保留；最后落盘。
- `newGame(mode)`：只开指定模式新局，基线写为该模式当前最高分；`activeMode` 不变。
- `switchMode(mode)`：支持 `classic` / `daily`；切回已结束模式时自动开新局；其他模式返回 `false`（闯关 UI 留到 M3）。
- `place(slot,row,col)`：先调共享引擎的 `place()`；非法落子返回 `null` 且不改状态 / 不写档；成功立即刷新最高分，`gameOver` 时累计 `games / best / maxCombo / totalLines / totalPieces`，随后 `persist()`。
- `persist()`：把两模式引擎快照、每日日期、`activeMode` 一并写回同一存档结构；`writeSave` 失败或 `wx` 存储抛错只返回 `false`，不阻断继续玩。
- `checkDate()` / `onShow()`：本地日历日跨天时只重置每日最高分和每日引擎（用新日期种子）；经典棋局、经典最佳、累计统计保持不变。
- 语义事件：`place`、`gameover`、`mode`、`rollover`。订阅方抛错会被吞掉并记警告，不影响规则结算和存档。

### 1.2 SoundEngine

- 首次触摸调用 `unlock()`；首屏渲染后空闲 `prepare()` 预建上下文，但真正出声仍需用户手势恢复；`suspend()` / `resume()` 跟随前后台和音频中断。
- 支持事件：`pick`、`select`、`drop`、`invalid`、`refill`、`clear(lines, combo, allClear)`、`callout(opening|big|mid|combo|small)`、`gameover`、`ui`。
- 音色保留网页版的核心层次：落子低闷木质敲击、非法短钝双音、消线五声音阶连奏随线数 / 连击升高、清屏满音阶和弦、结束下行小调与底音。**不复制浏览器独有 API**，不创建常驻定时器，不实现自然声景。
- 任何节点 / 参数异常或不支持 `wx.createWebAudioContext` 时静默无副作用并保留 `lastError` 诊断字段；不阻断规则、存档、触屏或启动。
- App 目前已接的声音反馈：
  - 拖起 / 选中 / 取消选中；
  - 落子 `drop`，消线 `clear(lines, comboAfter, allClear)`，三块用完补牌 `refill`；
  - 结束 `gameover`，开新局 `ui`；
  - 非法拖放 / 非法点选：提示音（释放 `invalid`）。
- `callout` 的合成配方已入库并单测，但**开场红 / 连击 / 大消除的提示音调度尚未接入画面**，留 M2 按网页版反馈层级统一排。

---

## 2. 验证结果

以下均为 2026-12-26 19:50–20:01 开发机结果：

| 检查 | 结果 |
|---|---|
| `npm run check` | **通过**：构建 + `verify-dist` + **35 项单测**（原 19 项 + 新增 12 项会话 + 4 项音效 = 35/35） |
| 原网页版回归 | `game/` 的 79 项测试未受影响（本阶段未改网页版 `core` / `store.js`） |
| 会话单测 | 首次启动双模式建档、落子即存、从存储恢复同一局、非法落子无副作用、经典 / 每日隔离、跨零点重置每日、隔天每日不恢复而经典续玩、终局只计一次、结束后自动重开、坏档 / 坏快照 / 存储失败、每日同日同种子、注入事件与订阅方异常 |
| 音效单测 | 未解锁 / 无接口 / 静音无副作用；解锁建总线与噪声缓冲；9 类音效均驱动节点；清屏比单线多声部；越界参数与节点失败不致游戏异常；前后台 suspend/resume |
| Chromium `wx` 替身冒烟 | **通过**：拖放 / 点选 / 非法拖拽 / 存档刷新续玩 / 结算重开 / 诊断页 / 前后台与中断模拟仍通过；新增断言：首次触摸解锁核心音频上下文、落子触发 `drop`、实际创建振荡器节点（本次 3 个） |
| 官方开发者工具编译 / 预览 | **通过**：2026-12-26 20:01:13 官方 CLI `preview` 成功；AppID `wxd2653e9dab0de5c5`；上传预览包 **187.2 KB / 191,719 字节**；二维码在 `minigame/artifacts/m1-preview-qr.jpg`（会过期） |
| 荣耀真机 | **未重测 M1**。M0 已通过真机；正式音效与 M1 会话接线目前只有自动测试与官方编译证据，不能声称 M1 真机通过 |

证据：

- 官方预览体积：[`test-evidence/wechat-m1-preview-info.json`](test-evidence/wechat-m1-preview-info.json)；构建与验证记录：[`test-evidence/wechat-m1-devtools-preview.txt`](test-evidence/wechat-m1-devtools-preview.txt)
- 替身报告：[`test-evidence/wechat-m1-browser-shim.json`](test-evidence/wechat-m1-browser-shim.json)、[`wechat-m1-browser-shim.txt`](test-evidence/wechat-m1-browser-shim.txt)（报告明确标注 Chromium 替身，非微信真机）
- 样张（Chromium 渲染，非荣耀截图）：`docs/screenshots/minigame-m1/m1-play.png`、`m1-diag-tested.png`、`m1-gameover.png`、`m1-drag-preview.png`、`m1-invalid-drag.png`、`m1-play-320x568.png`

---

## 3. M1 的边界 / 与 M2 的接口

- **可玩界面没有扩到每日**：会话和存档已经支持每日独立引擎、同日本地种子与跨天重置，但 M1 的 Canvas 仍只有 M0 的经典试玩页 + 探针。每日的标签、模式说明与切后台跨天刷新界面，是 M2 第一项可见工作。
- 闯关 12 关只在共享内核对拍中；会话未接闯关模式，UI / 关卡进度留 M3。
- 触屏、木色、字体回退与 M0 相同；M1 未改输入判定、吸附容差或布局公式。
- 声音设置项尚未做菜单 UI；`SoundEngine.setPrefs` 与 `save.prefs` 已对接，M2 设置面板可直接控制 `muted / sfx`。自然声景为后续 P1/P2，不在 M1。
- M1 没改 `game/` 规则源码；所有新功能均在小游戏外壳 / 适配层与测试中。

### 下一次真机需要确认（M2 一起）

1. M1 正式音效是否清晰、不过响、不卡顿：落子木击、选中轻音、非法钝音、消线连奏、补牌三音、终局下行。
2. 切后台再回来是否仍有声，不出现重复叠加或无声卡死。
3. 打开 / 回到前台是否被意外自动播放；首次未触摸不应有声。
4. 连续多步消线 / 长连击是否掉帧（音效声部数量需在真机看）。

> 在完成 M2 界面并通过新二维码实测前，以上只列待测，不写“真机通过”。

---

## 4. 下一步（M2）

按计划继续：把会话层已有的经典 / 每日能力接成完整可玩的模式切换与界面闭环（每日标签 / 说明、切换行为、跨天刷新、最高分展示、菜单 / 音效开关），并按网页版层级接入开场红 / 连击 / 大消提示音；随后再用官方预览二维码在荣耀上验证 M2。
