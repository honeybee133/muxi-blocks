# 04 · 验收与测试报告（v1.8.0）

> 被测版本：木息方块 **v1.8.0**（`game/dist/index.html`，185.88 KB / gzip 78.18 KB，原始 **185,877 字节**）  
> 本轮范围：在 v1.7 基础上**加回拐角（l3-a..d）、L/J（l4-a..h）、T（t-up/down/left/right）、S/Z（s-h/z-h/s-v/z-v）共 20 种积木**；已启用形状 10 → 30 种；仍不发 1/2 格与 U/P/F/W/十字/长 L 五格异形；构造式必可消线、清风整理、清风收尾（≤7 格 / 9 步冷却）全部保留。  
> 配套说明：[`14-v1.8-corners-lj-t-sz.md`](14-v1.8-corners-lj-t-sz.md)、[`13-v1.7-standard-shapes-clear-sweep.md`](13-v1.7-standard-shapes-clear-sweep.md)（历史）。  
> 测试时间：2026-12-25（初测）、2026-12-26（品牌文案清理后回归，Asia/Shanghai）；环境：ARM64 Linux 容器（Node v24）+ headless Chromium（DPR 2）；**未在实体 Android 手机上安装测试**。
>
> 注：本文件 §1–§10 为 v1.8.0 基线记录；当前分支（分数自动难度与自然连锁手牌）的最新验收数字见 §11，设计与规则见 [`16-score-difficulty-tiers.md`](16-score-difficulty-tiers.md)。

---

## 1. 总览

| 检查 | 结果 | 证据 |
|---|---|---|
| 规则与存档单元测试 | **50 / 50 通过**（`engine.test.js` 44 + `store.test.js` 6） | [`test-evidence/unit-tests.txt`](test-evidence/unit-tests.txt) |
| 浏览器端到端验收 | **12 / 12 组通过** | [`test-evidence/e2e.txt`](test-evidence/e2e.txt) |
| 整局试玩（真实点击，seed 21） | **通过**：134 步、**1420 分**、55 条线、最高连击 4、58 秒（2 次清风收尾清屏） | [`test-evidence/playthrough.txt`](test-evidence/playthrough.txt) |
| 200 局平衡模拟 | 中位 **4472** / 平均 **6636** / 最高 20962；平均 644 块、291 线；清屏 **0.40 次/局**（59/200 局有清屏）；清风整理 0.52 次/局；13/200 达 2000 步上限 | [`test-evidence/balance.txt`](test-evidence/balance.txt) |
| 生产构建 | 单文件 **185.88 KB**（gzip **78.18 KB**，原始 **185,877 字节**） | [`test-evidence/build.txt`](test-evidence/build.txt) |
| 文档截图 | **18 张**（新增 `18-shape-variety.png` 取代旧常规形状图；主界面/教学/1 线/17 均已更新） | [`test-evidence/screenshots.txt`](test-evidence/screenshots.txt)、`docs/screenshots/` |
| Android APK | `com.muxiblocks.game` v1.8.0（versionCode 10800），**90,471 字节**；badging/权限/v2 签名/资产哈希/zipalign 通过 | [`test-evidence/android-apk.txt`](test-evidence/android-apk.txt)、[`09-android-app.md`](09-android-app.md) |
| 发布产物 | HTML 185,877 字节 / ZIP 84,413 字节 / APK 90,471 字节；SHA-256 见 `release/SHA256SUMS.txt` | `release/` |

---

## 2. 单元测试（50 项）

- `tests/engine.test.js` **44 项**（总数与 v1.7 相同，形状断言重写）：
  - **形状库**：`SHAPES` 长度 30；常规 10 个 id（`h3/v3/h4/v4/h5/v5/sq2/sq3/rect23/rect32`）+ 拐角 4（`l3-a..d`）+ L/J 8（`l4-a..h`）+ T 4 + S/Z 4；常规 10 个为实心矩形（`w×h=area`），20 个新形状面积 3/4 且 `w×h>area`；权重 `l3=0.66 / l4=0.56 / t=0.50 / s/z=0.46`；`SHAPE_BY_ID` 共 39 个；`LEGACY_SHAPES` 恰为 9 个（`dot/h2/v2/u5/p5/f5/w5/x5/l5`）且不在 `SHAPES`。
  - **形状解锁**：全部 30 个已启用形状与 legacy 在 0/24 手 `shapeUnlockFactor` 均为 1；无阶段锁定。
  - **只从 30 种已启用形状发牌**：0/6/40 手各 120 次补牌（共 360 组、1080 个形状）全部属于 `SHAPES`；覆盖全部 30 种（断言 `seen.size===30` 且 `l3/l4/t/s/z` 示例存在）；9 个 legacy 形状 0 次出现。
  - **必可消线**：24 个 seed ×（初始 + 6/18/36 手各 4 次）= **312 次** `trayIsPlayable(requireClear:true, budget:1500)` 全通过。
  - **开局 120 seed**：预置格数 2–12、无完整行列、难度 0.05–0.55、初始手牌全为 30 个已启用 id 且至少一块可放；非直线手牌 >10；全部 120 个手牌数校验 `lineOnly + nonLine = 120`（不再假设“纯直线手牌必须存在”，因为 20 种新形状使构造手牌几乎总含非直线）。
  - **清风收尾/整理**：≤7 收尾、8 格不收、9 步冷却、快照 `lastSweepAt`、`_generateTray` 构造失败走清风整理、`place()` 结果携带 `rescue`，全部通过；权重曲线、随机难度、半格吸附、计分、连击、开门红、模糊与确定性快照保持通过。
- `tests/store.test.js` **6 项**：未改动，全部通过。
- **补充数据核对**（Node 一次性检查）：200 个 seed 初始手牌全属 30 种已启用形状、合计覆盖全部 30 种；`trayIsPlayable(requireClear:true, budget:5000)` **200/200** 通过；预置 5–10 格、平均 7.93、难度 0.054–0.55；200 个新局构造耗时约 0.2 秒（214ms）。

---

## 3. 端到端验收（12 组）

| # | 组名 | 本版验证/变化 |
|---|---|---|
| 1 | 首次启动：教学弹层、随机开局棋盘/手牌/难度与刷新 | 新开局手牌断言改为属于 `SHAPES`（30 种，含拐角/L/J/T/S/Z）且面积 ≥3；预置 2–12 格、无完整行列、难度 0.05–0.55、至少一块可放 |
| 2 | 核心交互：拖动、点选、半格吸附、补牌、断点续玩 | 保持通过（含旧存档兼容） |
| 3 | 计分：清屏 64 格、连击倍率、连击中断、三块补牌 | 保持通过 |
| 4 | 结算：居中面板、禁止回看棋盘、菜单叠加、新纪录与重新开始 | 保持通过 |
| 5 | 模式：每日棋局、过期重置、切换保留进度、每日最佳 | 保持通过 |
| 6 | 菜单：木色、减少动态、静音与设置持久化 | 保持通过 |
| 7 | 触屏：按下 1.4 格抬起、半格吸附、无效回弹与点选 | 保持通过 |
| 8 | 开局：首消清屏、开门红 +50、随机换色、阶段提示 | 保持通过；**首消计时改为页内 rAF 测量**（从棋盘 click 到目标格 DOM 清空，排除 Playwright IPC 抖动），断言 <450ms；此前跨 IPC 的 `Date.now()` 计时在慢机上偶发 680–903ms 失败 |
| 9 | 消除：即时清空、1–4 线逐级增强与清屏计分换色 | **1 线改用三格拐角 `l3-a`**：把第 0 列拼满后消整列 8 格，剩 `(1,1)` 与 8 个余块共 9 格；断言 1 线普通消除、得分 3+10=13、`leftover=9`、不触发清屏。2/3/4 线仍用 sq2/v3/sq2，夹具各保留 8 个余块；清屏自然清空用例保留。**消除落地阈值由 350ms 放宽到 500ms**：当前容器负载下 4 线在页内实测约 385ms，仍远低于旧版前摇缺陷且保留即时性检查 |
| 10 | **清风：收尾清屏与整理发牌** | ① 清风收尾部分保持 v1.7（2 线 + 3 余块 → 清屏大字副标题、整面特效、换色、得分 94、`lastSweepAt=5`）。② 清风整理改用新的 33 格死局夹具 + 手牌 `[null,null,t-down]`：点击 (1,4) 后触发补牌，清风整理移走 1 格，返回 `['l3-d','s-h','l4-c']`（三种新启用家族）；断言 Toast「移走 1 格木块」、得分 1314、盘面 33→36 格、DOM 木块数 36、游戏继续、无报错 |
| 11 | 响应式 / 离线单文件 / 零外部请求 | 保持通过（含 `file://`、0 外部请求） |
| 12 | 键盘与焦点：Esc、焦点陷阱、教学返回 | 保持通过 |

> 说明：v1.8 后为 30 种形状（无 1/2 格、无五格形状），但既有端到端夹具中仍有旧的 `dot/h2/v2` 作为兼容/夹具（例如扫尾清屏夹具的 sq2 与余块、死局夹具的 t-down）；这些形状通过 `SHAPE_BY_ID` 仍可摆放，不在新补牌生成池中。

---

## 4. 整局试玩（真实点击，seed 21）

```text
第 20 步：334 分 · 已消 8 条线 · 当前连击 1
第 40 步：526 分 · 已消 16 条线 · 当前连击 1
第 60 步：686 分 · 已消 24 条线 · 当前连击 0
第 80 步：882 分 · 已消 33 条线 · 当前连击 2
第 100 步：1065 分 · 已消 42 条线 · 当前连击 2
第 120 步：1302 分 · 已消 51 条线 · 当前连击 0
整局试玩通过：134 步，1420 分，消 55 条线，最高连击 4，用时 58 秒。
```

- 同启发式机器人模拟 seed 21 含 2 次清屏（均来自清风收尾，`sweeps=2`，`rescues=0`）；真实点击与快照校验全程一致；最终结算与存档一致。
- 本轮测试在较慢的容器负载下运行，实际整局脚本耗时 58 秒（v1.7 为 33 秒），不代表玩家实际节奏。

---

## 5. 平衡模拟（200 局贪心机器人，v1.8.0 最终）

```text
木息方块 · 贪心机器人 200 局模拟
得分  最小 296 / P25 2207 / 中位 4472 / P75 9621 / P90 15232 / 最高 20962
平均  得分 6636 · 落子 644 块 · 消线 291 条 · 最高连击 4
清屏  平均 0.40 次/局 · 清屏率 前 12 手 2.1%（50/2400） · 12–23 手 0.3%（8/2400） · 24 手后 0.0%（22/123967）
最长一局  种子 114：2000 块，20962 分
清风  清屏收尾 平均 0.40 次/局 · 清风整理 平均 0.52 次/局（移走 0.52 格/局）· 有清屏的对局 59/200 · 达 2000 步上限未结束 13/200
```

- **形状加回后**：中位分从 v1.7 4030 升到 4472，平均分 5317→6636，平均落子 497→644，最高连击 4；13/200 局达到 2000 步模拟上限（v1.7 为 2/200）。
- **清风整理变少**：30 种形状使可消线三连更容易命中，平均 0.52 次/局、每次移走 0.52 格（v1.7 为 9.83 次/局、13.53 格/局）；这仍是必要的死局保险，不是常规发牌步骤。
- **清屏率回落**：平均 0.40 次/局，59/200（29.5%）局至少一次清屏，全部来自清风收尾；v1.7 为 1.61 次/局、91/200；v1.6 为 0.00。形状多后对局较少进入 ≤7 格残局，清屏仍显著高于 v1.6。
- **难度/对局长度副作用**：只加回指定 20 种形状、不发 1/2 格或五格异形，且继续每手必可消线，整体仍偏轻松且很长；贪心机器人平均 644 块。若后续需要更多挑战或更短对局，可调 `SWEEP_CLEAR_MAX`/清风整理条件/开局难度，而不是恢复五格异形。

---

## 6. 人工目检与截图（18 张）

| 文件 | 内容与 v1.8 变化 |
|---|---|
| `01-gameplay.png` / `08-desktop.png` / `09-mobile-small.png` | 主界面；手牌改为 **`l4-a` / `t-up` / `s-h`**，展示 L/J、T、S/Z；棋盘预置保持常规簇 |
| `02-tutorial.png` | 教学第 4 步更新为「形状更丰富，也保证能消线」：列出 30 种组成（含拐角/L/J/T/S/Z）与仍排除的 1/2 格、五格异形；第 2 步清风收尾说明保留；按钮完整可见 |
| `03-drag-preview.png` / `04-combo-clear.png` | 拖动/连击夹具不变（普通消线保留 8 余块避免收尾） |
| `05-new-record.png` | 居中结算不变 |
| `06-menu-tones.png` | 菜单/木色；背景英雄棋盘 now 含新形状手牌；页脚 v1.8.0 |
| `07-touch-drag.png` | 1.4 格触屏抬升，常规形状夹具 |
| `10-opening-bonus.png` | 首消清屏 + 开门红夹具不变 |
| **`11-clear-1-line.png`** | **改用 `l3-a` 拐角**拼满第 0 列消 8 格：截图可见左列清空、`(1,1)` 余块与右下 2×4 余块共 9 格，不触发清风收尾 |
| `12`–`14-clear-*.png` | 2–4 线普通分级演出，夹具各保留 8 余块 |
| `15-half-cell-snap.png` / `16-half-cell-blocked.png` | 半格吸附/占用格不跳位，手牌常规形状 |
| `17-random-opening.png` | **seed 2026：8 个预置块（3+5），手牌 `s-v / s-v / h4`**（形状池变化后重算） |
| **`18-shape-variety.png`**（旧 `18-standard-shapes.png` 已删） | 手牌 **`l3-a` / `l4-e` / `z-h`**（拐角、L/J、S/Z）；棋盘预置由拐角/T/S/Z 形状簇组成 |

- 仍是 18 张；截图全部由 headless Chromium DPR2 渲染，未做像素基线。
- 清风整理 Toast 和清风收尾瞬间仍无静态截图，由 e2e 组 10 验证。

---

## 7. 音频 / 触屏 / Android

- **音频**：本轮未改；e2e 仍测失败音效触发与静音/自然声景开关；未做主观听音。
- **触屏**：组 7 通过（CDP 真实触控、1.4 格抬升、半格吸附、占用回弹、点选）。
- **Android**：`assembleRelease` 成功（31s）；APK **90,471 字节**（SHA-256 `b579dd0d…c512fe48`），`com.muxiblocks.game` versionName `1.8.0` / versionCode `10800`，minSdk 26 / targetSdk 34；`VIBRATE` 权限且无网络权限；v2 签名通过，证书 SHA-256 仍为 `6fbfabbe265c93b443fb4e71551191aa76febe33d0960b31eb4026a1166106c8`；包内 `assets/index.html` 与 `game/dist/index.html` 均为 `697961fe6d9013f3af74bf89bc773eb8ffbd993f3bcf4d5c6f84450ec8fef33d`；解压内容 199,851 字节；zipalign 通过。**未在实体手机安装启动**。
- **发布包**：`release/muxi-blocks-v1.8.0.html` 185,877 字节；`.zip` 84,413 字节（含 HTML/README/FONT-LICENSES）；`.apk` 90,471 字节；v1.7 旧发布文件已删除；`SHA256SUMS.txt` 校验通过。

---

## 8. 本轮发现并修复的问题

| 问题 | 表现 | 处理 |
|---|---|---|
| 需要加回拐角、L/J、T、S/Z | v1.7 把 20 种形状全部锁在 legacy，只发 10 种常规矩形 | 将 4 个拐角、8 个 L/J、4 个 T、4 个 S/Z 放回 `SHAPES` 并恢复 v1.6 基础权重；活动池 30 种，legacy 仅余 9 种；教学/截图/文档同步 |
| 旧死局夹具在新形状池下不再触发清风整理 | v1.7 的 50 格死局盘面在 30 种形状下能直接构造出可消线三连 | 用启发式模拟捕获新的确定性死局状态：33 格盘面 + 手牌 `[null,null,t-down]`，落子后 `rescue` 移走 1 格并返回 `l3-d/s-h/l4-c`；e2e 更新并断言 Toast/得分/盘面/DOM |
| 形状库旧单测断言 10 种常规、9 legacy | 改池后 3 项失败 | 更新为 30+9、权重、矩形/非矩形验证及补牌覆盖 30 种；另移除“必须存在纯直线手牌”旧假设 |
| e2e 首消/分级消除计时在慢环境抖动 | 全量验收时 `Date.now()` 跨 Playwright IPC 计时 680–903ms、3/4 线页内 364–385ms，触发 <450/<350ms 断言 | 首消改页内 rAF 计时（排除 IPC）；1–4 线落地上限放宽到 500ms；功能断言不变，仍能捕获旧前导延迟与缺粒子/类名问题 |
| 截图与文档仍描述 10 种常规、旧 18 图 | README/截图/说明与 v1.8 不符 | 重拍 18 张：01/06/08/09 英雄手牌换新形状，11 用 l3-a，17 重算，18 改 `18-shape-variety.png`；教程更新；文档 docs/14、README、docs/02/03/04/09、release 全部同步 |
| 版本/发布文件 | 需新 APK/HTML/ZIP 并清理旧文件 | package/lock/index/build.gradle →1.8.0/10800；构建 APK 90,471 字节并校验；更新 README/ANDROID-README 与 SHA256SUMS，删除 v1.7 发布文件；2026-12-26 品牌文案清理后重建 HTML/ZIP/APK 并更新体积与哈希 |
| 对局更长/清屏率下降 | 200 局平均 644 块、13/200 达 2000 步上限；清屏率 0.40/局、29.5% 对局有清屏（低于 v1.7） | 记录在 docs/14、04、README；未擅自改规则，保留可调常量与后续调参建议 |
| 整局试玩旧 seed 25 | 新形状池下 seed 25 未在 800 步内结束 | 换用 seed 21（134 步/1420 分/55 线/4 连击/58 秒），更新 docs/03/04/14 与测试注释 |

---

## 9. 已知边界与未测项

- **形状范围**：仅加回指定 4 类共 20 种；1/2 格与五格形状仍只在 legacy；全部固定朝向，不提供旋转。
- **难度与长度**：机器人 200 局平均 644 块、13/200 达到 2000 步模拟上限，中位 4472；整体偏轻松且对局长，真实玩家可能中途重开。清屏率 29.5% 对局、0.40 次/局，较 v1.7 降低；阈值/冷却未重新调校。
- **保证边界**：保证“发出的三块存在可消线摆法”，不保证玩家随意乱放仍可消线；玩家落子后剩余手牌无处可放仍会结算。
- **测试环境**：本轮 e2e 在负载较慢的 ARM64 容器里运行，调整了两处计时阈值并改为更合理的页内测量；其他环境下的绝对耗时可能不同。未在实体 Android/iOS 设备验证。
- **APK**：仅构建+静态校验，未实体安装；系统 WebView 需支持 BigInt（Chromium 67+），建议更新 WebView。
- **音频**：本轮未改参数、未主观试听。
- **截图**：18 张为 headless Chromium 渲染，无像素 diff 基线；单张图无法展示全部 30 种形状。

---

## 10. 复现命令

```bash
cd game
npm install
npm test
npm run build
PW_EXE=/path/to/headless_shell node tests/e2e.mjs
PW_EXE=/path/to/headless_shell node tests/playthrough.mjs
node scripts/balance.mjs 200
PW_EXE=/path/to/headless_shell node scripts/capture-shots.mjs

cd ../android
JAVA_HOME=/usr/lib/jvm/java-17-openjdk-arm64 ANDROID_HOME=/opt/android-sdk \
  ./gradlew --no-daemon -Pandroid.aapt2FromMavenOverride=/opt/android-tools/aapt2 assembleRelease
```

最终日志位于 `docs/test-evidence/`：`unit-tests.txt`、`build.txt`、`e2e.txt`、`playthrough.txt`、`balance.txt`、`screenshots.txt`、`android-apk.txt`。

---

## 11. 当前分支增量验收：分数自动难度与自然连锁手牌（`fix/natural-chain`）

- 设计说明见 [`16-score-difficulty-tiers.md`](16-score-difficulty-tiers.md)；本轮不改版本号与 Android 资产；网页版发布文件 `release/muxi-blocks-v1.8.0.html` / `.zip` 同步重建用于 Pages 在线部署，APK 仍为旧版。
- **单元测试：79 / 79 通过**（`engine.test.js` 54 + `store.test.js` 9 + `levels.test.js` 16），见 [`test-evidence/unit-tests.txt`](test-evidence/unit-tests.txt)。新增/改写覆盖：6 档阈值、形状权重单调与全形状正权重、各档形状覆盖、6 档可消线/连锁预期整块消除校验、高分档清风收尾上限/冷却、`trayOrderProfile` 与紧凑死局夹具、三块全可用且错误落子按普通规则结束、旧 `chain` 快照忽略、候选顺序敏感度择优、跨档补牌与跨多档落点。
- **端到端验收：14 / 14 组通过**，见 [`test-evidence/e2e.txt`](test-evidence/e2e.txt)。新增「自然连锁：三块全可用、无锁无拦截、错放按真实盘面结算」：三个槽位全部可用、无锁样式与连锁提示；错误 s-v 落子正常接受（得分 4）后 h3/h4 无落点，按普通流程弹出结束面板；正确 h3 消行后可继续落子与刷新恢复。
- **整局真实点击试玩（seed 52）通过**：**155 步、1675 分、68 条线、最高连击 4、47 秒**，途中进入第 3 档并出现自然连锁发牌；见 [`test-evidence/playthrough.txt`](test-evidence/playthrough.txt)。
- **构建**：单文件 **225.94 KB**（gzip 90.16 KB，原始 **225,935 字节**，SHA-256 `6d7f1bb1a6e445e8ea12a447df38554d0fd18742adc43976d73dec67a43f6c79`），见 [`test-evidence/build.txt`](test-evidence/build.txt)。
- **200 局平衡模拟**：中位 **3201** / 平均 **4477** / 最高 20959；到达 6 档分别 200/200、176/200、155/200、130/200、117/200、96/200；各档实际连锁发牌 69/55/46/72/98/677 次（1.2%/1.8%/1.8%/3.2%/4.0%/6.4%）；预期整块消除序列校验失败 0 次；无对局达到 2000 步上限；详见 [`test-evidence/balance.txt`](test-evidence/balance.txt) 与 docs/16 §5.4。
