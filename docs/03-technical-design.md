# 03 · 技术设计文档

> 对应实现：`game/`  
> 版本：v1.8.0（当前增量见 [`14-v1.8-corners-lj-t-sz.md`](14-v1.8-corners-lj-t-sz.md)；历史：[`13-v1.7-standard-shapes-clear-sweep.md`](13-v1.7-standard-shapes-clear-sweep.md)、[`12-v1.6-easier-opening-centered-end.md`](12-v1.6-easier-opening-centered-end.md)、[`11-v1.5-random-opening-end-fade.md`](11-v1.5-random-opening-end-fade.md)、[`10-v1.4-half-cell-clear-difficulty.md`](10-v1.4-half-cell-clear-difficulty.md)、[`05-v1.1-optimization-notes.md`](05-v1.1-optimization-notes.md)、[`06-v1.2-drag-pickup.md`](06-v1.2-drag-pickup.md)、[`07-v1.3-tolerant-snap.md`](07-v1.3-tolerant-snap.md)、[`08-performance-notes.md`](08-performance-notes.md)）  
> 构建产物：`game/dist/index.html`（单文件）与 `release/muxi-blocks-v1.8.0.html`  
> 运行环境：现代浏览器（Chromium / Safari / Firefox 的较新版本），无需后端与数据库。

---

## 1. 技术选型

| 层面 | 选择 | 理由 |
|---|---|---|
| 语言 | 原生 ES Modules JavaScript（无 TypeScript 编译层） | 规则与界面规模可控；零运行时框架；测试可直接导入引擎模块 |
| 构建 | Vite 7 + `vite-plugin-singlefile` | 开发热更新；生产构建把 JS/CSS/字体全部内联为一个 HTML |
| 界面 | 原生 DOM + CSS 变量与动画 | 棋盘 64 格、托盘 3 块规模很小；DOM 便于无障碍与点击命中；木块质感用 CSS 渐变即可达到目标 |
| 粒子 | Canvas 2D 覆盖层 | 分级粒子/光效总数上限 380，Canvas 比创建大量 DOM 更稳、更省 |
| 音频 | Web Audio API 实时合成 | 零音频资源、离线可用、音高可随连击变化 |
| 测试 | Vitest（Node 单元）+ Playwright（真实 Chromium 端到端） | 规则与真实浏览器行为分层验证 |
| 存储 | `localStorage`（键 `muxi-blocks.save.v1`） | 无需后端，完全离线 |
| 字体 | 系统中文无衬线/衬线 + 内嵌 Fredoka（OFL） | 中文不打包以控制体积；数字统一圆润风格 |

**没有使用**：React/Vue、Canvas 游戏框架、WebGL、第三方动画库、音频文件、网络字体、统计/埋点 SDK、Service Worker。

---

## 2. 目录结构

```
muxi-blocks/
├── README.md
├── docs/
│   ├── 02-game-design.md
│   ├── 03-technical-design.md
│   ├── 04-test-report.md
│   └── screenshots/
├── game/
│   ├── index.html                 # 页面骨架、SVG 图标、弹层结构
│   ├── package.json
│   ├── vite.config.js
│   ├── vitest.config.js
│   ├── src/
│   │   ├── main.js                # 主流程控制器
│   │   ├── styles.css             # 全部视觉、布局、动画
│   │   ├── store.js               # 存档结构、清洗、读写
│   │   ├── assets/fonts/          # Fredoka 600/700 + OFL 许可
│   │   ├── core/
│   │   │   ├── shapes.js          # 30 种已启用形状（常规 10 + 拐角/L/J/T/S/Z 20）+ 9 种历史兼容形状
│   │   │   ├── rng.js             # mulberry32 + FNV-1a 日期散列
│   │   │   └── engine.js          # 纯规则引擎、计分、手牌生成、序列化
│   │   └── ui/
│   │       ├── audio.js           # 合成音效与环境声景
│   │       └── effects.js         # Canvas 木屑/星火/光带/冲击环 + 飘字/大字
│   ├── scripts/balance.mjs        # 平衡性模拟
│   ├── tests/
│   │   ├── engine.test.js         # 44 项规则单测
│   │   ├── store.test.js          # 6 项存档单测
│   │   ├── e2e.mjs                # 12 组真实浏览器验收
│   │   └── playthrough.mjs        # 机器人整局试玩
│   └── dist/index.html            # 构建产物（约 186 KB）
└── release/                       # 可分发版本、zip、校验和
```

---

## 3. 模块架构与数据流

```
                      ┌───────────────────────────────────────────┐
                      │                  main.js                  │
  DOM 事件 ──────────▶│  输入状态机（选中 / 拖动 / 锁定）          │
 (pointer, click, key)│  渲染（棋盘 / 托盘 / HUD / 弹层）          │
                      │  落子演出编排（await 时间线）              │
                      │  存档协调（save + persist）                │
                      └───────┬───────────────┬───────────┬──────┘
                              │               │           │
                    place()   ▼      play()   ▼    burst() ▼  floatAt()
                      ┌──────────────┐ ┌─────────────┐ ┌─────────────┐
                      │ core/engine  │ │ ui/audio    │ │ ui/effects  │
                      │ 纯函数/可序列化│ │ Web Audio   │ │ Canvas 2D   │
                      └──────┬───────┘ └─────────────┘ └─────────────┘
                             │ 使用
                      ┌──────▼───────┐
                      │ core/shapes  │
                      │ core/rng     │
                      └──────────────┘
```

- **规则引擎完全不知道 DOM、音频、存档键名的存在**，只接收种子与操作，返回新状态与事件结果。
- `main.js` 是唯一协调者：任何视觉/音频/存储副作用都由它发起；`engine` 不直接触发渲染。
- `engine.place()` 立即完成逻辑上的落子、消线、计分、补牌和结束判定；界面拿到结果事件后再按时间线“回放”视觉演出。因此即使动画被打断，逻辑状态仍正确。

---

## 4. 规则引擎（`src/core/`）

### 4.1 形状库 `shapes.js`

- 形状对象：`{ id, label, cells: [[r,c]...], w, h, area, weight }`，全部 `Object.freeze`。
- `shape()` 先把坐标归一化到左上角 `(0,0)`，再计算 `w/h`，并按行列排序；避免手写坐标未归一化导致包围盒错误。
- `SHAPES` 共 30 个已启用 id：常规实心矩形/直条 10 个（`h3/v3/h4/v4/h5/v5/sq2/sq3/rect23/rect32`）加上拐角 4 个（`l3-a..d`）、L/J 8 个（`l4-a..h`）、T 形 4 个（`t-up/down/right/left`）和 S/Z 4 个（`s-h/z-h/s-v/z-v`）；`LEGACY_SHAPES` 保留 9 个历史 id（`dot/h2/v2/u5/p5/f5/w5/x5/l5`），共 39 个 `SHAPE_BY_ID` 条目。单测验证 30 个已启用形状中 10 个常规形状 `width×height = area`、20 个非矩形形状面积 3/4 且 `w×h > area`、几何唯一、归一化、四连通，9 个历史形状不再进入生成池。
- `getShape(id)` 对未知 id 抛错。

### 4.2 随机数 `rng.js`

- `PRNG`：mulberry32，状态仅一个 `uint32`（`state`），可序列化；`next()`、`int(n)`。
- `hashSeed(text)`：FNV-1a 32 位 + 三轮位移/乘法混淆，用于由日期生成每日种子。
- `dailySeedFor('YYYY-MM-DD') = hashSeed('muxi-daily:' + dateKey)`。
- 引擎中所有随机性（难度系数、开局预置场景、初始手牌、补牌、重复重抽、保底槽位）都经过同一个 RNG，因此同种子可完整复现。

### 4.3 `GameEngine` 状态

```js
{
  version: 1,
  seed: uint32, mode: 'classic' | 'daily',
  rng: PRNG,                 // 序列化为 rng.state
  board: number[64],         // 0 空；正整数=放置时的 tileId
  pieces: (string|null)[3],  // 形状 id；null 表示该槽已用
  trayNo: number,            // 第几组手牌（初始 1）
  score, combo, maxCombo, lines, piecesPlaced, moves,
  gameOver: boolean,
  nextTileId: number,
  openingClaimed: boolean,   // v1.1：本局“开门红 +50”是否已领取
  difficulty: number,        // v1.5 起：0.05–0.55 随机难度系数；旧快照缺失读 0.3
  lastSweepAt: number        // v1.7：最近一次清风收尾的步数（9 步冷却）；旧快照缺失读 -999
}
```

- 棋盘用长度为 64 的一维数组，索引 `row * 8 + col`；`tileId` 仅用于 DOM 追踪同一块木块，不参与规则。
- 不变量：`pieces` 长度恒为 3；任何时刻至少有一个非空槽，除非处于本局结束的中间状态；`score` 是累计值。
- `_pendingRescue` 是构造补牌期间的一次性内部字段，不写入快照；`place()` 会把它转成结果的 `rescue`。

### 4.4 关键方法

| 方法 | 行为 |
|---|---|
| `constructor({seed, mode})` | 新局：按种子抽取随机难度系数 `difficulty`（0.05–0.55）→ `_seedOpeningBoard()` 随机预置 2–4 组常规矩形棋盘 → `_generateTray()` 从 30 种已启用形状构造可消线初始手牌；`openingClaimed=false`、`lastSweepAt=-999` |
| `static fromJSON(snapshot)` | 严格校验版本、棋盘长度、手牌长度/形状 id 后恢复状态与 RNG；损坏则抛错 |
| `toJSON()` | 返回纯 JSON 快照（含 `difficulty`、`lastSweepAt`；缺失时分别读 0.3 与 -999） |
| `hasPlacement(shapeId)` / `allPlacements(shapeId)` | 扫描所有合法左上角 |
| `hasAnyMove(pieceIds?)` | 检查手牌中是否有任意一块可放 |
| `place(pieceIndex, row, col)` | 校验 → 落子 → 消线 → 计分/连击 → 清槽/补牌 → 结束判定；返回事件对象或 `null` |

### 4.5 `place()` 事件对象

```js
{
  ok: true, pieceIndex, shapeId, row, col,
  placedCells: [{ index, row, col }], tileId,
  rows, cols, lines, cleared: [{ index, row, col, tileId }], swept, rescue: { cells, count } | null, allClear,
  comboBefore, comboAfter, multiplier,
  base, lineBonus, bonus, openingBonus, openingClaimed, gain,
  scoreBefore, scoreAfter,
  trayRefilled, trayNo, piecesAfter, gameOver
}
```

- `cleared` 同时包含旧木块与被新放置的格子，供界面定位木屑起点；`rows/cols` 供光带与高亮。v1.7 起若消线后余块 ≤7 且冷却已过，`swept` 记录清风收尾的余块数，`cleared` 末尾追加这些余块，`allClear` 置 true；补牌触发清风整理时 `rescue = {cells:[{index,row,col,tileId}], count}`，否则为 null。
- 非法落子（越界、重叠、空槽、不存在的槽）不修改任何状态，直接返回 `null`。
- `allClear = lines > 0 && 清格后棋盘 64 格全空`（v1.7 起包含清风收尾清空）；基础分 `base = allClear ? CELL_COUNT(64) : shape.area`（清屏按整屏格数替换方块格数，不叠加）；`lineBonus = 10 * n * (n + 1) / 2`；`bonus = lineBonus * comboAfter`；若 `n>0` 且 `openingClaimed=false`，置 `true`、`openingBonus=OPENING_BONUS(50)`，否则 0；`gain = base + bonus + openingBonus`。
- 消除后再判定补牌：`pieces.every(p => p === null)` 时调用 `_generateTray()` 并 `trayNo += 1`；若补牌期间触发清风整理，被移走的木块以 `rescue` 返回，界面负责清除对应 DOM 并提示。
- 结束判定使用**补牌后的** `pieces`：任一块能放就继续。因此三块用完时会先补牌再判断；剩余有牌时直接判断。

### 4.6 手牌生成算法（v1.7：构造可消线 + 清风整理）

见 GDD §3.7–3.8 与 [`13-v1.7-standard-shapes-clear-sweep.md`](13-v1.7-standard-shapes-clear-sweep.md)；实现要点：

- **位掩码与摆放缓存**：`ROW_MASKS / COL_MASKS / LINE_MASKS`（64 位 BigInt）、`PLACEMENT_MASK_CACHE`、`activePlacementsByCell()`（缓存每个格子被 30 种已启用形状的哪些合法摆法覆盖）、`applyPieceOnMask()`（落子并同时消掉所有完整行列）。这些工具只在构造/测试时使用，不依赖 DOM。
- **`_constructClearableTray(occupiedMask)`**：
  - 把 16 条行/列按缺口数升序作为目标线；每条目标线有 260 个搜索节点预算；
  - 递归时只取目标线第一个空格，从 `activePlacementsByCell()[cell]` 中随机旋转顺序枚举 30 种已启用形状的合法摆法，最多放 3 块；
  - 某一步填满目标线并消线后，调用 `_appendPlaceableShapes(nextMask, remaining, activeChoices)` 按权重继续放合法常规形状来补齐 3 块；
  - 成功即返回 3 个已启用形状 id（同时保证存在“按顺序全部放下且至少消一行/列”的解）。30 种形状全部可用，无解锁门槛；拐角/L/J/T/S/Z 的加入使可消线组合更多，构造与清风整理更容易命中。
- **补齐与保底**：`_appendPlaceableShapes()` 在模拟掩码上按 `_shapeWeights()` 权重选择当前有合法摆法的已启用形状并随机选一个合法落点，模拟消线后继续下一槽；若构造全部目标线失败，`_generateTray()` 还会使用旧的 `_constructPlayableTray()` 与随机候选作为极限降级（正常不会到达）。
- **`_rescueBoardForTray(occupiedMask)`**：构造失败（当前棋盘不存在任何可消线三连）时：
  1. 打乱占用格，尝试移走 1 格（最多 8 个候选）并在新掩码上重新构造；
  2. 尝试随机移走 2 格（12 组）；
  3. 按占用从少到多清空一整条行/列再构造；
  4. 最后清空全部木块，在空盘上构造（空盘 200 次构造全部成功）。
  - 每次命中的移除集合通过 `_pendingRescue = {cells, count}` 返回；`place()` 将其附加到结果 `rescue`；`_newGame()` 会清除该临时字段。
- **开局场景 `_seedOpeningBoard()`**：组数 `2 + round(difficulty×2) + rng.int(2)`（2–4）、占格上限 `round(7 + difficulty×6)`（7–10）；刻意只从 9 种常规矩形/直条 `h3/v3/h4/v4/h5/v5/sq2/rect23/rect32` 加权抽取并随机放合法位置，每步用 `wouldCompleteLine()` 排除会填满整行/列的位置；每组递增 `tileId`，最多尝试 64 次；一组都没放下时随机位置放 1 格（200 局实测未触发）。新局初始手牌与补牌统一由 `_generateTray()` 从 30 种已启用形状产生，缺失 `difficulty` 用 0.3。
- **形状权重 `_shapeWeights(occupancy, piecesPlaced)`**：30 种已启用形状全部解锁（`SHAPE_PROGRESSION` 为空，`shapeUnlockFactor` 恒为 1）；权重仍按阶段/填充需求调整大小块相对比例（3 格 ×`(1+0.9·ease)`、4 格 ×`(1+0.15·ease)`、5+ 格 ×`(1−0.45·ease)`、后期 3 格 ×`(1+0.25·harden)` 等；占用压力按 `(occupancy−0.36)/0.64` 压低 5+ 格与长条），基础权重沿用：拐角 0.66、L/J 0.56、T 0.50、S/Z 0.46、直条 0.34–0.90、方块 0.20–0.80、长方 0.36。权重用于补齐槽位与旧接口；主手牌选择由上面的构造器按可消线优先。
- **清风收尾**（发生在 `place()`，不在补牌器内）：`apply` 先清除正常消线格；若 `lines>0` 且余块 `1..7` 且 `moves+1-lastSweepAt >= 9`，把余块也加入 `cleared`、`swept` 计数、置空并使 `allClear=true`、更新 `lastSweepAt = moves+1`。常量：`SWEEP_CLEAR_MAX=7`、`SWEEP_COOLDOWN_MOVES=9`。
- **复杂度/性能**：构造型补牌在真实对局中开销很低（200 个新局含构造约 0.1s；十局联调 3752 步、1244 次补牌与校验总耗时约 2.5s，其中包含测试端 `trayIsPlayable` 校验）；`trayIsPlayable(board, shapeIds, {requireClear, requireFullClear, budget})` 作为同一模拟的测试/工具接口。
- **边界**：随机发牌从 30 种已启用形状中产生且不产生不可消线手牌；但玩家落子后剩余手牌无处可放时的自然失败条件仍保留，清风整理不在落子后/每次手牌中间主动触发。`LEGACY_SHAPES` 的 9 种形状仍可读取旧存档，但不会出现在随机手牌与补牌中。

### 4.7 确定性保证

- 相同种子、相同落子序列 → 相同的结果与后续手牌。
- 单测验证：两局同种子引擎的预置棋盘、初始手牌、`difficulty` 与后续状态一致；快照往返后状态完全一致，继续同策略走 24 步仍一致。每日棋局的日期种子同时决定棋盘预置场景、初始手牌与难度系数。
- **v1.4 半格吸附**：`findNearestPlacement(board, shape, desiredRow, desiredCol, tolerance=SNAP_TOLERANCE_CELLS=0.5)` 是纯函数，只读棋盘、无随机性：先算 `baseRow/baseCol=Math.round(desired)`；`base` 在容差内且 `canPlace` 直接返回；否则仅在 `ceil(tolerance)` 范围且每轴与原始位置偏移 `≤ tolerance + 1e-9` 的候选中按欧氏距离取最近，同距按行列升序；`base` 被占用不会自动跳到相邻空位，无候选返回 `null`。`tolerance=2` 仍可用于兼容测试，但游戏默认 `0.5`。该函数不参与补牌 RNG，不改变同种子确定性。

---

## 5. 界面控制器（`main.js`）

### 5.1 运行时状态

| 变量 | 用途 |
|---|---|
| `engines = {classic, daily}` | 两个模式各自的引擎实例；切换模式只切换引用，互不丢进度 |
| `activeMode` | 当前模式 |
| `locked` | 落子演出中或结算后为 true；阻断棋盘/托盘输入 |
| `selectedSlot` | 点选模式下已选中的槽位，或 null |
| `drag` | 拖动候选/进行中的状态：指针 id、形状、抓取比例、幽灵块节点、几何缓存、当前目标、触屏抬升量 `lift` |
| `preview` | 当前棋盘预览 `{row, col, shapeId, lines}` |
| `overlayStack` | 当前打开的弹层名列表；用于 Esc、焦点陷阱、body 滚动锁 |
| `suppressClickUntil` | 拖动结束后 140ms 内忽略紧随其后的合成 click，不影响之后点选 |
| `hudScore` / `scoreTweenToken` | 数字滚动与取消机制 |

### 5.2 渲染职责

| 函数 | 说明 |
|---|---|
| `buildBoard()` | 启动时创建 64 个 `.cell`，带 `data-index` |
| `renderBoard()` | 把 `state.board` 同步到 DOM：没有则清空、tileId 变化则替换；同时清掉预览/高亮/动画临时类；同 id 的 tile 保留，避免不必要重建 |
| `renderTray({entrance})` | 按状态重建 3 个槽位的木块 DOM（按钮保留），根据槽位与形状尺寸实时计算格宽，确保横五/竖五在任意宽度下不溢出；`entrance` 时加 `.is-entering` 与槽位延迟变量 |
| `computeTraySize(slot, shape)` | 以棋盘格宽 ×0.66 为基准，按槽位内宽/内高与形状行列数取最小值，求出 `mini` 与 `gap` |
| `renderHUD({animateScoreFrom, comboBump})` | 总分滚动或直设、连击数/倍率/激活与炽热状态、最高分胶囊、数字跳动 |
| `renderModeUi()` | 两个标签激活状态、`aria-selected`、模式说明 |
| `setHint()` / `flashHint()` | 默认/选中/结束提示与临时提示 |
| `measureBoardGeometry()` | 读取首格与相邻格矩形，得到 `cell/cellH/pitchX/pitchY/gap/left/top/right/bottom`，拖动与预览几何都基于真实 DOM |

### 5.3 输入状态机

**托盘 `pointerdown`**

1. 任何新的托盘 `pointerdown` 先解除上一个拖动收尾设置的 `suppressClickUntil`（真实操作优先）；若 `locked`、已有拖动、非鼠标左键、槽为空 → 忽略。拖动结束时短暂设置的 140ms 抑制只拦截没有新 `pointerdown` 的浏览器合成 click，不再吞掉下一块木块的快速点选。
2. 记录 `drag` 候选对象：指针 id、槽位、形状、起始点、`slotEl`、`pieceEl`、抓取比例 `grabXRatio/grabYRatio`（鼠标使用；指针在源木块矩形内的 0–1 位置）。
3. **立即 `pickupGhost(d)`**：测量棋盘几何；触屏/触控笔 `lift = 1.4 × pitchY`（v1.5 从 2 格下调），鼠标 `lift = 0`；计算幽灵块宽高、创建 DOM、按当前位置摆放并给源槽加 `.is-dragging`。不立即 `preventDefault`（保留轻点后生成的 click 用于选中）；CSS `touch-action: none` 阻止触摸滚动。

**窗口 `pointermove`**

- 读取 `pointermove` 的 `getCoalescedEvents()` 最后一项作为当前坐标（不支持则用事件本身），保证高刷合并事件下使用最新点位。
- 移动未超过阈值（鼠标 2px / 触屏与笔 3px）：只调用 `positionGhost()` 让幽灵块立即继续跟随，不显示预览、不取消选中；松手时移除幽灵块并交给 click 点选。
- 移动超过阈值才激活拖动：取消选中、清除预览、播放轻木击、更新提示（幽灵块已在按下时创建，不重复生成）；越过阈值的那一下立即刷新一次预览，不等下一帧。
- **v1.4 帧合并**：激活后把移动坐标存入 `pendingDragPoint` 并只挂一个 `requestAnimationFrame(flushPendingDragPoint)`；每帧最多写一次幽灵块位置/预览。`pointerup` 先 `cancelAnimationFrame` 并把最后一个挂起点同步 `updateDrag()`，落点仍由最后位置决定；`pointercancel/blur/Esc/reset` 通过 `cancelDragFrame()` 清理挂起帧。
- 激活后每次刷新：
  - 位置由 `ghostPositionFor()` 计算：
    - 鼠标：`left = clientX − grabXRatio × ghostW`，`top = clientY − grabYRatio × ghostH`（不抬升）；
    - 触屏/触控笔：`left = clientX − ghostW / 2`，`top = clientY − lift − ghostH`（水平居中、底边在手指上方 1.4 × pitchY；与木块高度无关）；
  - 直接用 `translate3d` 写入（无 transition）；
  - `desiredCol = (left − gridLeft) / pitchX`，`desiredRow = (top − gridTop) / pitchY`（保留小数）；
  - 调 `findNearestPlacement(board, shape, desiredRow, desiredCol, SNAP_TOLERANCE_CELLS=0.5)`：四舍五入预判格合法且在容差内就直接用它；否则只在每轴 ±0.5 格内找最近合法格（只可能在恰好半格边界出现并列候选）；
  - 找到 → 去掉 `.is-invalid`；仅当目标与四舍五入预判格不同（半格边界并列）时 `assisted=true`，`applyPreview(row,col,shape,true)` 给目标格加 `.is-assisted`；提示“已帮你对齐最近可放位置 · 拖远取消”；精确命中则提示“松手吸附到高亮位置 · 拖远取消”；能消线时提示“松手后消除 N 条线”/“已对齐 · 松手消除 N 条线”；
  - 找不到（含压到已占用格中心）→ `.is-invalid`、`clearPreview`、提示“这里放不下 · 换个位置试试”；松手回托盘；
  - 用 `lastKey = (不合法?'x':assisted?'a':'v') + ':' + row + ':' + col` 去重，避免同一目标反复写入 DOM；
  - `applyPreview`/`clearPreview` 与放置清理路径都会移除 `.preview`、`.is-assisted`、`.line-preview`，避免残留辅助高亮。
- 事件设为 `passive: false`，激活拖动后 `preventDefault`，避免触摸滚动与鼠标选中文本。

**窗口 `pointerup`**

- 未激活拖动：移除临时幽灵块与 `.is-dragging`，清空 `drag`，让随后的 `click` 触发选中/取消。
- 激活且目标合法（精确或半格并列命中）：移除幽灵块、清预览、移除 `.is-dragging`、`handlePlace(pieceIndex, target.row, target.col)`。
- 激活但半格内没有合法落点：幽灵块以 240ms 弹性动画飞回槽位并淡出；槽位木块抖动；播放低沉“invalid”；提示复位；不消耗手牌。
- `pointercancel`、窗口失焦、`Esc`：`cancelDrag()` 无落子、无扣分。

**点选模式**

- 托盘 `click` → `selectSlot()`；选中后 `board.pointermove`（鼠标/笔）实时预览；`board.click` 计算重心落点；合法即落子，不合法则抖动 + 提示。触屏点击同样走 `click` 路径，边缘格自动贴边。
- `desiredOrigin = clamp(cellRow − floor((h−1)/2), 0, 8−h)`，列同理。**不会自动改投到别的合法位置**。

### 5.4 落子演出时间线

`handlePlace()` 是 `async` 函数，使用 `await wait(ms)` 编排；`locked=true` 后所有输入被禁用。v1.1 的核心原则是**先立刻爆发，再极短同步 DOM，不等待前摇**；长度只与消线档位相关。

| 步骤 | 有消线 | 无消线 |
|---|---|---|
| 0 | 记录 `baseline/stageBefore`；`place()` 逻辑结算（含 `openingBonus`）；若超过最高分立刻更新 `save[mode].best` | 同左 |
| 1 | 新木块上屏（消线时不做错峰延迟，`--d:0`），旧槽木块 `.is-leaving`，播 `drop`，震动 6ms；计算 `tier/lines`、`comboHeat`、`power=min(4,tier+comboHeat)` | 同左 |
| 2 | 让出一帧（`wait(10)`，减少动态为 0） | 立即 `renderHUD` 滚动得分/连击卡；落点基础分飘字；有旧连击则播报中断；`wait(16/0)` |
| 3 | 同一帧：`cleared` 加 `.is-clearing`；`renderHUD`；播 `clear(lines, combo)` 与 `callout` 音效；`fx.burstClear({tier, combo, rows, cols, ...})`（内部计算 power/连击增幅）；`calloutFor()` 生成开门红/分级大字；基础、奖励、开门红飘字；震动；棋盘挂 `is-shaking tier-${power}` 720ms 后自动移除（统一 `boardFxTimer` 防旧计时器误删新特效）；给被消木块 `.is-vanishing` | — |
| 4 | `wait(62 + 18×tier)`（减少动态 25ms）→ `renderBoard()` 清空对齐；给被清格 `.is-empty-flash` 340ms | — |
| 5 | 若补牌：`renderTray({entrance:true})` + `refill` 音；否则 `renderTray()`；`renderModeUi()`；若补牌跨过阶段阈值，弹 `STAGE_UP_MESSAGES` Toast 2.4s；若结果带 `rescue`，清掉被整理格的 DOM/tile 并高亮，弹「清风整理：移走 N 格木块」Toast 1.8s（优先于阶段 Toast），同时 `aria-live` 播报 | 同左；`rescue` 由 `place()` 在补牌返回前挂载 |
| 6 | 若结束：写统计、`persist()`、保持锁定、等 320ms（减少动态 40ms）弹结算；否则解锁、`persist()`、`setHint()`、`announce()` | 同左 |

- **设计要点**：逻辑消线在步骤 0 已完成；DOM 旧木块只保留到步骤 4 的 `renderBoard()`（1 线约 80ms、4 线约 134ms 后），作为 `.is-clearing`/`.is-vanishing` 的真实目标；粒子从落子时的格矩形中心爆出并独立播放，不阻塞输入。无消线步不再调用 `renderBoard()`，避免抹掉木块入场动画。
- 减少动态模式下：粒子/震屏/木框光晕不生成，无消线不等，消线只等 25ms；大字改为纯淡入淡出；总分滚动 token 处理相同。
- 数字滚动与解锁并行：用户可以在分数仍在小幅滚动时就开始下一步；下一次 `handlePlace` 以引擎的准确旧分数为起点开新滚动，不会累计错误。
- 结算统计只在 `result.gameOver === true` 的那一次落子里写入；重新开始与刷新都不重复计数（刷新时若读到 `gameOver=true` 的旧局，会直接开新局）。

### 5.5 选中与预览细节

- `clearPreview()` 只在 `preview !== null` 时遍历 64 格清除类名；避免无谓 DOM 操作。
- `applyPreview(row, col, shape)`：复制 64 长度数组 → 填 -1 → 调 `fullRowsAndCols` 找完整行列 → 给对应格加 `.line-preview`；被放置的格加 `.preview`。
- 鼠标在同一格内多次移动时，如果目标 `preview` 的 `row/col/shapeId` 未变，直接返回，避免闪烁。
- **v1.4 几何缓存**：`boardGeometry()` 缓存一次棋盘 5 点几何（cell 宽高、间距、left/top/right/bottom）；拿起幽灵块、`updateDrag()`、点选、`handlePlace()` 与飘字定位全部读缓存，仅 resize、字体就绪、弹层开合、页面重新可见时由 `invalidateBoardGeometry()` 失效并同步 `fx.syncLayout()`。

---

## 6. 粒子与飘字（`ui/effects.js`）

- 一张 Canvas 绝对定位在 `board-wrap` 上，四边各外扩 26px（`.fx-layer`），DPR 封顶 **1.5**（v1.4 从 2 下调）；`ResizeObserver`、`window.resize`、`scroll` 与主流程失效时同步 `layerLeft/layerTop`（`syncLayout()`），`_toLayer()`/爆发/飘字不再逐次读布局。
- 粒子数组最多 **380** 个（v1.4 从 460 下调）；`_tick` 对高刷屏按 11ms 节流，每帧开头重置 transform/alpha/合成模式，使用 `setTransform` 直接绘制粒子（不再每粒子 `save/rotate/restore`），数组原地压缩、无每帧新分配；分两个 pass 绘制（`lighter` 发光层：rays/beam/ring/spark；`source-over` 实体层：chip/shard/petal）；**没有粒子时不运行 rAF**。
- `burstClear({crumbs, rows, cols, cell, origin, boardCenter, tier, combo, fullBoard})` 根据 `tier=1..4` 与 `comboHeat(0/1/2)` 生成，`power=min(4, tier+comboHeat)`；v1.4 起 `fullBoard=true`（清屏）时强制 `power=4`，木屑来源是整屏 64 格心、每格 2 片并按格子到爆发中心的距离错峰，放射光束 28、长木刺 34、星火 108、金瓣 24；普通线预算整体下调，`CAP=380`。所有爆发的木屑、光带、环心坐标都从缓存层偏移一次换算，`burstClear` 内零 `getBoundingClientRect()`：
  - `chip` 木屑：普通线每格约 1.6–3.4 片按档位（加组合热），清屏固定每格 2 片（目标 112 片）；圆角小矩形 + 高光/阴影边；重力、阻力、旋转。
  - `shard` 长木刺（tier≥2 或清屏）：更快的长条木片；普通线约 `min(40, 6+8×tier+6×comboHeat)`，清屏 34。
  - `spark` 星火：四角星形，叠加混合；普通线约 `min(160, (rows+cols)×(8+6×tier)+8×tier+8×comboHeat)`，清屏 108。
  - `beam` 光带：行/列各一条，厚度 `cell×(0.58+0.2×power)`、寿命 `0.19+0.055×power` 秒；power≥2 时加白色束芯。
  - `ring` 冲击环：1–4 层，按 `delay=i×55ms` 错峰扩散；power≥3 时多一圈内描边。
  - `rays` 放射光束（power≥3）：以棋盘中心为主，普通线 24 道（power 3–4），清屏 28 道，`lighter` 径向渐变填充；寿命约 0.58/0.76s。
  - `petal` 金瓣（power=4）：普通线 22 片、清屏 24 片旋转椭圆金色薄片，寿命约 1.05–1.6s，作为 4 线 / 清屏 / 高连击的收尾。
  - 粒子颜色从根 CSS 变量（主题）读取，调色板切换时 `updatePalette()` 同步。
- 飘字 `.fx-float` 与大字 `.callout` 是 DOM 节点，放入 `.fx-text`：
  - `floatAt()` 将视口坐标换算为层内坐标，按需设置延迟/时长，按时移除节点；
  - `callout({main, sub, tone, duration, tier=1, opening=false})` 构造主文案与胶囊副文案，支持 `is-gold/is-silver/is-hot/is-cool`，并附加 `tier-1..4` 样式类；`opening` 加 `.is-opening`；CSS 用 `--callout-size` / `--pop` 做逐级字号与弹跳；减少动态模式不写内联动画时长；
  - 额外飘字类型 `.fx-float.is-opening`（开门红）、以及奖励/基础分；
  - 两者均使用 `pointer-events: none`，不阻挡操作。
- `FxLayer.clearAll()` 在重开、切换模式、重开确认时调用，立刻停止动画并清空飘字。
- **v1.4 清屏演出**：`handlePlace()` 对 `result.allClear` 传 `fullBoard:true`、`tier:4`、全 64 格 `crumbs`；棋盘 `.board-wrap` 追加 `is-shaking tier-4 is-full-clear`，CSS `::before/::after` 用仅 `transform/opacity` 的整盘闪白与外扩金环，0.72s 后结束，类名与震动 920ms 后清理；`calloutFor()` 优先“清屏!” tier-4，飘字 `整屏 +64`；减少动态时关闭闪白/震动/粒子。
- **v1.4 清屏换色**：`handlePlace()` 在 `renderBoard()` 清空棋盘后调用 `nextClearTone(eng,result)`（排除当前色，`hashSeed(seed:tileId:scoreAfter:clear-tone)` 选色，确定性）；写 `save.prefs.tone` 并 `applyPrefs()` 更新 `data-tone`，`fx.updatePalette()` 延后 360ms，避免在释放/爆发路径读取 CSS 变量；换色在收尾 `persist()` 写入存档。`resetRuntime()` 与清屏计时器同时移除 `is-full-clear`/`tier-*`。

---

## 7. 合成音频（`ui/audio.js`）

### 7.1 图与状态

```
AudioContext
 ├─ master (0.95)
 │   ├─ sfxBus (0 → 1, 0.04s)
 │   └─ musicBus (0 → 0.9, 0.25s)
 │       └─ wind: 噪声 → lowpass(340~560Hz) → windGain(0.0001~0.025) → musicBus
```

- **v1.4 预热**：页面初始化后通过 `requestIdleCallback(..., {timeout:900})`（降级 `setTimeout 350ms`）调 `sound.prepare()`：在空闲时创建 `AudioContext`（通常为 `suspended`）、`_buildBuses()` 并 `_scheduleNoise()`；首次用户手势（全局捕获 `pointerdown`/`keydown` 或 `ensureAudio`）只对未运行上下文调 `unlock()` → `resume()`，不再在拖动首帧里同步创建上下文/生成噪声。若手势早于预热仍按原路径同步创建。`setInterval(700ms)` 驱动环境音调度。
- 所有创建节点/设置参数的代码包裹 `try/catch`；`checkAudioSupport` 缺失时静默；所有 `play` 在未解锁时直接返回。这样在无声环境、音频被策略拦截或节点创建失败时，游戏流程不受影响。
- 白噪声 **1 秒**缓冲（v1.4 从 2 秒缩短）在空闲时生成一次，用 `loop=true` 复用于风声与敲击噪声；随机切片起始偏移避免相位感。生成与风声节点由 `_scheduleNoise()` 放到 `requestIdleCallback(timeout:1500)`（降级 600ms 定时器）执行，首次拖动不再承担主线程长任务。`noiseBuffer` 尚未生成前敲击/风声的噪声组件静默跳过，不影响核心音高与流程。

### 7.2 接口

- `setPrefs({muted, sfx, ambience})`：存偏好、刷新各总线增益（0.04s/0.25s 平滑）。
- `play(name, ...args)`：`pick / select / drop / invalid / refill / clear(lines, combo, fullClear) / callout(level) / gameover / ui`；为调试验收记录 `lastSfx/lastSfxArgs/lastSfxAt`（通过 `window.__MUXI__.audio()` 暴露）。
- `sfxOn = !muted && sfx`；`ambienceOn = !muted && ambience`；任一为假时对应类型直接不建节点，减少开销。
- `clear` 的马林巴音高：`baseMidi = 62 + min(12, floor(log2(combo)) * 3)`，音阶 `PENTA = [0,2,4,7,9,12,14,16,19,21,24,26,28]`，音符数 `min(11, 3 + lines*2)`；v1.5 起叠加低频双冲击/木质底音、四层错峰木片噪声、低八度托底与五度和音、2 线起风铃、3 线起高频泛音/和声、4 线/清屏奖章和弦，以及清屏专属高音风铃上行与低音钟。
- `gameover`（v1.5 失败音效）：低沉落地冲击 + 七音小调下行 `72→70→67→64→62→59→57`（三角波、低八度、隔音木击）+ A 小调低音收束（45/52/57/60）与极轻小二度不协和，约 2.4 秒；由 `handlePlace` 在开始渐暗时同步触发，与 `.gameover-veil` 渐暗联动。
- 环境音调度：`_ambientTick()` 每 700ms 检查 `ambienceOn`、`document.hidden`、是否到达 `nextNoteAt`；达到则随机一个五声泛音（基频 + 2× + 3.01× 分音，随机声像、2.6 秒衰减），并将下一次时间推到 2.6–7 秒后；同时缓慢更新风声增益/滤波频率制造起伏。

### 7.3 资源与性能

- 无音频文件；v1.4 起 `AudioContext` 在首屏空闲预热时创建（`suspended`），手势中仅 `resume()`；页面隐藏时只保留风声（极低）且不调度新音符。控制台可能出现 Chrome 关于“AudioContext 需要在手势后启动”的 warning（非 error），实测首次 `pointerdown` 后状态从 `suspended` → `running`。
- 消线时同时存在的音频节点约 20–40 个，寿命均 < 3 秒，不存在节点泄漏。

---

## 8. 存档（`store.js`）

- `defaultPrefs()` / `defaultSave()` 定义初始结构。
- `sanitizeSave(raw)`：纯函数，任何输入都返回一个完整可用的存档：
  - 偏好逐字段检查类型，`tone` 必须在 `TONES` 中，否则回退默认；
  - 数值经 `toNonNegInt()` 过滤非有限值、负数并取整；
  - `classic.baseline` 缺省回退到 `classic.best`，`daily.baseline` 缺省回退到 `daily.best`（兼容旧格式）；
  - 非对象引擎快照重置为 `null`；`activeMode` 仅接受 `'daily'`，否则 `'classic'`；
  - 全局 `stats.best` 至少不低于 `classic.best`。
- `loadSave(storage)`：读 + `JSON.parse` + `sanitizeSave`；任何异常回退默认。
- `writeSave(save, storage)` / `clearSave(storage)`：返回布尔值，不抛错。
- `main.js` 的 `persist()` 每次把两个引擎的 `toJSON()`、`daily.date`、`activeMode` 写回；`engine` 校验失败时 `tryRestore()` 返回 `null` 并开新局，绝不因坏存档卡死启动。

### 8.1 两个模式的存档协调

- `initEngines()`：先恢复经典（坏/结束则开新局并记录 baseline=best）；再检查每日日期，过期则整块重置为 `{date: today, best: 0, baseline: 0, engine: null}`，然后恢复或开新局。
- `switchMode(mode)`：若存在弹层或演出锁定中（且不是已结束的锁定）则忽略；当前局已结束则允许直接切走；切换后如果目标模式引擎已结束则开新局；重置运行时状态并整体重绘。切回未结束模式保留进度。
- `startNewGame(mode)`：先重置运行时，再 `freshEngine(mode)`（记录 baseline 为当前 best），重绘并持久化。
- `refreshDateIfNeeded()`：在页面重新可见、切到每日标签时检查本地日期；变化则重置每日引擎/最佳，如当前正在每日则重绘。

---

## 9. 事件、弹层与焦点

- 弹层打开：`el.style.zIndex = 1000 + overlayStack.length × 10`（保证后开的菜单/确认/说明层压在结束面板之上）→ `el.hidden=false` → 强制 reflow → `.is-open`；等待 300ms 过渡；`overlayStack.push(name)`；`body.style.overflow='hidden'`；焦点移到面板。
- 弹层关闭：从栈移除、移除 `.is-open`，`setTimeout(250ms)` 后 `hidden=true`（减少动态时 20ms）；恢复焦点到触发元素或菜单按钮。
- `overlayMeta`（`Map`）为每个弹层保存 `lastFocus` 与隐藏定时器；同一弹层未完全隐藏时再次打开会取消旧定时器。
- `data-close` 元素统一委托：遮罩、关闭按钮按弹层名关闭（仅用于 howto/menu/confirm 等可关闭弹层；结束面板的 backdrop 没有 `data-close`）。
- **v1.6 居中、不可回看的结束面板**：`handlePlace()` 在 `result.gameOver` 时仍先 `dom.body.classList.add('is-ending')`、同步 `sound.play('gameover')` 与震动，再 `await wait(600)`（减少动态 120ms）后才调用 `showGameOver()` → `openOverlay('gameover')`。`.gameover-veil` 固定全屏 z-index 950，`opacity` 0→1 过渡 0.58s；`body.is-ending` 时 `pointer-events:auto` 挡住过渡期间的操作。
  - 结束面板用 `#gameover.overlay` 的 ID 级样式覆盖移动端 `.overlay{flex-end}`：居中显示、宽 `min(100%,356px)`、圆角 26px；`.result-actions` 等宽两列“重新开始 / 菜单”，下方小号“分享成绩”，无 `#btn-view-board`，结算引语在结束面板隐藏。
  - 遮罩无关闭委托，`closeTopOverlay()` 对 `gameover` 直接返回，`Esc` 无效；`closeGameOverToBoard()` 已移除。
  - `#btn-result-menu` 不再关闭 gameover，而是 `openOverlay('menu')` 叠加在它上方；菜单 Esc/遮罩关闭后 `overlayStack===['gameover']`，`closeOverlay` 的焦点恢复逻辑在最上层为 gameover 时调用 `focusFirstInOverlay('gameover')`。
  - 菜单确认重开：`closeOverlay('confirm') → closeOverlay('menu') → 若栈中含 gameover 再 closeOverlay('gameover')`，栈清空后 `startNewGame()`；`closeOverlay('gameover')`/`resetRuntime()` 移除 `is-ending`。只有 `#btn-again` 或菜单确认重开能离开结束面板。
- 全局 `keydown`：
  - `Escape` → 关最上层可关闭弹层（`gameover` 例外：不关闭、不切回棋盘）；否则取消拖动；否则取消选中。
  - `Tab` 且存在弹层 → `trapFocus()` 在最上层 `.sheet` 内循环可聚焦元素。
- 规则：弹层存在时忽略模式切换与“重新开始”；`btnMenu` 在普通演出锁定时忽略，在“已结束但未重开”状态下允许打开菜单；`switchMode` 同理。

---

## 10. 构建与离线

- `vite.config.js`：
  - `base: './'`，`plugins: [viteSingleFile()]`；
  - `cssCodeSplit: false`，`assetsInlineLimit: 100000000`，`chunkSizeWarningLimit: 6000`。
- 构建结果只有 `dist/index.html` 一个文件：JS、CSS、Fredoka 字体全部内联（`data:`）；页面无任何外部 URL（图标为内联 SVG data URI；favicon 为 data URI）。
- 用 `file://` 直接打开已验证可启动、教学可关闭、可落子、零 HTTP(S) 请求。
- 构建体积约 **185.88 KB**（gzip 约 **78.18 KB**，原始 185,877 字节）。
- 样式使用 CSS 变量做木色主题；`html[data-tone]` 切换时所有木块、色板立即更新；手动选色立即刷新粒子调色板（`fx.updatePalette()` 从 computedStyle 读取），清屏自动换色则延后 360ms 刷新粒子调色板（当前爆发保留旧色）。

---

## 11. 测试策略

| 层级 | 文件 | 内容 |
|---|---|---|
| 规则单测 | `tests/engine.test.js`（44） | v1.8 改写：30 种已启用形状（常规 10 + 拐角 4 / L/J 8 / T 4 / S/Z 4）与 9 种兼容形状（1/2 格 + 五格异形）、权重、取消解锁门槛、360 次补牌样本全部覆盖 30 种且不混入兼容形状、`requireClear:true` 312 次可消线、清风收尾与清风整理/`place().rescue` 仍通过；保留半格吸附、清屏计分、连击、开门红、补牌、模糊与确定性快照等覆盖 |
| 存档单测 | `tests/store.test.js`（6） | 默认值；读写往返；坏 JSON/异常存储回退；类型清洗与 baseline 回退；主题白名单；配额错误返回 false |
| 端到端 | `tests/e2e.mjs`（12 组） | v1.8 更新：首启手牌须来自 30 种已启用形状；1 线夹具改用三格拐角 `l3-a` 消除整列；清风整理死局夹具换成 33 格盘面 + `t-down`，触发移走 1 格并返回 `l3-d/s-h/l4-c`；保留 v1.7 的清风收尾/整理组、1–4 线 8 余块防收尾、h3 直条以外全部旧覆盖与居中结束面板等 |
| 整局试玩 | `tests/playthrough.mjs` | 启发式机器人（seed 21）通过真实点击打完一整局（134 步 / 1420 分 / 55 线 / 最高连击 4 / 58 秒；覆盖 2 次清屏（均为清风收尾），补牌、连击、结束、结算、存档验证；手牌会包含拐角/L/J/T/S/Z） |
| 平衡模拟 | `scripts/balance.mjs` | 200 局种子统计，指导难度与文档数据 |

- 单元测试不依赖浏览器或网络；端到端需要 Playwright 的 Chromium（如无自带浏览器，可用环境变量 `PW_EXE` 指向任意 Chrome/Chromium/headless_shell 可执行文件）。
- 本次实际执行与结果见 `docs/04-test-report.md`。

---

## 12. 兼容性、性能与已知限制

### 兼容性

- 目标：Chrome/Edge 111+、Safari 16.4+、Firefox 121+（主要使用：Pointer Events、CSS `clamp()/min()/svh`、`clip-path`、`backdrop-filter`、`overflow-x: clip`、Web Audio、ResizeObserver）。旧浏览器有 `vh` 回退与渐变底色，但 `svh` 与 `overflow-x: clip` 不可用时布局/横向溢出可能降级。
- **生成器使用 BigInt**（64 位位掩码）：要求 Chromium 67+ / Safari 14+ / Firefox 68+ 以上；当前建议版本已远超此下限，但 Android WebView 若长期未更新可能不支持（表现为脚本解析失败），需更新系统 WebView。
- 移动端依赖 `touch-action: none`、`PointerEvent.pointerType`；iOS Safari 上 Web Audio 需用户手势解锁（本作在首次 pointerdown/keydown 自动处理）。
- 已测：Chromium headless（真实渲染）在 320×568 ～ 1440×900 六种视口、鼠标与 CDP 真实 touch 事件、`file://` 离线。
- **未测**：实体 Android/iOS 设备上的 Safari/Firefox、微信内置浏览器、旧版 WebView。不同设备字体回退（中文字体栈）可能带来轻微排版差异。

### 性能

- 初始 DOM 很小（约 64 格 + 少量弹层）；每次重绘仅 64 格 + 3 个木块。
- 粒子总量上限 380（v1.4），rAF 只在粒子存在时运行且高刷屏 11ms 节流；空闲时无动画循环（只有 700ms 环境音定时器且只在解锁后存在）。
- 无外部图片/字体网络请求；单文件约 186 KB 可快速加载。
- 4 线 + 高连击/清屏时达最高档粒子预算（清屏 64 格木屑来源、28 放射光束、24 金瓣）；已在 headless Chromium 验证功能与像素绘制，尚未在低端真机测长时间帧率/发热；若需要可通过 `CAP` 下调粒子上限或依赖系统减少动态。v1.4 的 4× CPU 节流剖析与 e2e 结果见 docs/10 与 docs/04。
- 触屏/触控笔当前固定把木块底边放在手指上方 **1.4** × pitchY（v1.5 从 2 下调）；鼠标不抬升。若后续要改成中心对齐、1 格间距、鼠标也抬升或可配置高度，修改 `ghostPositionFor()` / `TOUCH_PICKUP_GAP_CELLS` 即可。
- 补牌构造用 BigInt 位掩码与目标线 DFS：每条目标线 260 节点预算，30 种形状使候选摆法增多但首条可完成目标线通常很快命中；200 个新局含初始构造约 0.2s（214ms），200 个初始手牌用 5000 节点预算校验全部可消线（886ms）。v1.8 对局仍然很长（见 docs/14 的 200 局统计），未在低端手机上测长局性能。
- 容错吸附半径固定在 `SNAP_TOLERANCE_CELLS = 0.5`（半格，最多 3×3 邻域且每轴偏移 ≤0.5）；四舍五入预判格被占用时不再跳到相邻空位，只有恰好半格边界的并列候选才会出现金色辅助高亮。若调整半径，需同步单测、教学与提示。

### 已知限制

- 分享在桌面无 `navigator.share` 时依赖 `navigator.clipboard` 或 `execCommand('copy')`；若浏览器均禁止剪贴板（如无权限的 iframe/file 环境），会提示截图分享而非复制。
- 键盘可完成选中，但棋盘落子需要指针/触屏；没有完整键盘落子或屏幕阅读器棋盘导航。对纯键盘玩家不友好，属于后续可改进项。
- 每日最佳只存在本机；清除站点数据/换设备会重置。不同玩家同一天只保证随机预置棋盘、初始手牌与难度系数一致，后续手牌会随各自棋盘状态触发公平重抽而不同。
- 没有 PWA manifest / Service Worker；离线能力来自“单 HTML 文件已包含全部资源”，而不是安装式 PWA。
- 未做真实设备上的长时间发热/耗电与音频延迟测量。
- 若 `localStorage` 不可用（隐私模式等），游戏仍可玩但刷新后不保存。
