# 21 · 小程序音效为什么不像 APK，以及如何对齐到同一套 App 音频

> 日期：2026-12-26  
> 当前包：`minigame/` 版本 **0.3.3**（0.3.1 完成同源；0.3.2 的压缩器补偿真机仍偏小；0.3.3 改为静态 tanh WaveShaper 输出整形，见第 6 节）  
> 结论：**已改为直接继承 App 使用的同一份 `game/src/ui/audio.js::SoundEngine`**，删除小游戏自制副本 / 逐音效增益。真机反馈同源后仍比 APK 小，0.3.2 的 `master×8 → DynamicsCompressor` 平台级仍偏小；0.3.3 改为静态 `tanh(8x)` WaveShaper 软削波（共享配方 / master 不变）。自动 parity 通过；0.3.3 尚未在荣耀真机听测。

## 1. 原因分析

### 1.1 APK 里实际是什么音频

`release/muxi-blocks-v1.8.0.apk` 是 WebView 壳，`MainActivity.java` 只加载本地 `assets/index.html`，没有原生音频处理、均衡器或额外音量逻辑。APK 内嵌 HTML 的音频仍是网页版 `SoundEngine`：

- `window.AudioContext / webkitAudioContext` 实时合成，无音频文件；
- `master = 0.95`；`sfxBus` 初始 `0.9` 后由 `_applyGains()` 在开启时调到目标 **1**；`musicBus = 0.9`；
- `prefs = { muted:false, sfx:true, ambience:true }`：**默认开启自然声景**（低通风声 + 每 2.6–7 秒一个带随机声像的五声音符）；
- 核心音效原值：`drop` 低音 `.22`、`callout` 主音 `.085`、`ui .035`、`pick` 木击 `.65`、`select .045`、`invalid .11/.08`、`refill .05` 等；
- 没有 DynamicsCompressor / WaveShaper / 自定义包络：所有 `_tone()` 都是“起音 → 指数衰减到 `0.0001`”，`_noise()` 同理；
- `_tone()` 支持 `StereoPanner`（自然音符带声像），无接口时跳过。

APK 审计：

- 路径：`release/muxi-blocks-v1.8.0.apk`；SHA-256 `b579dd0df27186760e26758809cfc0c551511d58eb4b17a927d7af31c512fe48`（与 `release/SHA256SUMS.txt` 一致）；
- 提取 `assets/index.html` 至 `minigame/artifacts/apk-audit/assets/index.html`（185,877 字节，SHA-256 `697961fe6d9013f3af74bf89bc773eb8ffbd993f3bcf4d5c6f84450ec8fef33d`）；
- 内嵌脚本可见 `master.gain.value=.95`、`sfxBus.gain.value=.9`、`musicBus.gain.value=.9`、`prefs={muted:!1,sfx:!0,ambience:!0}`、`_ambientTick`、`windGain`、`createStereoPanner`，`_playCallout` 主音 `vol:.085`。

### 1.2 小游戏之前实际跑的是什么

M0/M1 的小游戏音频是一个**手工移植的精简副本**，后续为解决真机偏小又连续改了输出级。具体偏差：

1. **没有自然声景**：删掉了 `musicBus`、风声节点、`_ambientTick()`、700ms 调度与随机五声音符；APK 默认一直有一层轻风声与偶尔音符，小游戏只有干音效，整体听感自然不同。
2. **没有声像**：移除了 `createStereoPanner` / `pan`，自然音缺失宽度。
3. **增益偏离 App**：从 App 的 `master .95 / sfxBus .9→1` 改成 `1.65/1.35 → 3.20/1.55`，并加了 App 没有的 `DynamicsCompressor(-12dB / 12:1)`；总增益约 5.8 倍，重音压限后音色 / 动态 / 相对平衡都变了。
4. **逐音效音量被改**：`callout` 主音 `.085 → .16`、泛音 `.03 → .06`、`ui .035 → .075`、`select .045 → .09`、`drop .22 → .30`、`invalid .11 → .18`、`refill .05 → .085`、木击同步提高；与 APK 的原配方不再是同一听感。
5. **曾试过自定义包络再回滚**：保持峰值 / 尾音虽更响，但用户反馈不如上一版，已回滚；根本问题不是继续调某个包络或增益，而是**小游戏没有和 App 共用同一份音频实现**。

> APK / 网页版在 WebView 里用 `AudioContext`；小游戏用 `wx.createWebAudioContext()`。即使合成代码相同，底层输出设备 / 媒体音量也可能有差异，但此前已存在的是明确的**代码与配方分歧**，应先消除它。

## 2. 本次对齐实现

### 2.1 直接共享 App 的 SoundEngine

`minigame/src/platform/sound-engine.js` 不再包含任何合成配方：

```js
import { SoundEngine as AppSoundEngine } from '../../../game/src/ui/audio.js';
export class SoundEngine extends AppSoundEngine { ... }
```

继承后自动复用 App 的：

- `_tone / _noise / _woodTap / _playClear / _playCallout / _playGameOver` 与 `play` 全部原配方（含原音量、原包络、无压缩器）；
- `_buildBuses`：`master .95 / sfxBus .9 / musicBus .9` 与 `_applyGains` 的静音 / 音效 / 声景目标；
- `_buildNoise` 的风声低通链、`_ambientTick` 的随机自然音符与 `createStereoPanner` 声像及降级；
- `prefs` 默认值与 `setPrefs({ muted, sfx, ambience })` 语义。

小游戏适配层只保留平台必需的部分：

- `prepare()` 用 `wx.createWebAudioContext()` 创建上下文并调用共享 `_buildBuses` / 延迟 `_buildNoise`（600ms 定时器，无 `window.requestIdleCallback`）；
- `unlock()` 在首次手势恢复上下文、保证噪声 / 风声就绪、启动 700ms `_ambientTick` 计时器、按 App 逻辑安排首音；
- `suspend()` / `resume()` 在切后台 / 音频中断时清计时器、挂起 / 恢复上下文，回前台重启计时器；
- `_ambientTick` 外包 `unlocked / paused` 保护；`_canPlay` 额外要求已解锁且不在后台；
- `play()` 只做事件白名单、解锁状态门槛与异常兜底，然后直接调用 `super.play()`；未知事件返回 false；
- 无 `wx.createWebAudioContext` / 创建失败 / 节点异常时静默降级，不阻断规则与存档。

`app.js` 的 `setPrefs` 现在同时传 `ambience: save.prefs.ambience !== false`；App 存档默认 `ambience:true`，因此小游戏默认也与 APK 一样带风声与稀疏五声音符。之后设置 UI 的“自然声景”开关可直接改这个既有字段。

### 2.2 已删除的小游戏自定义差异

- 自定义 master / sfxBus / 压缩器 / 波形整形器 / 逐音效增益提升全部删除；
- 不再复制任何音效合成代码；后续 App 调音会由共享文件自动进入小游戏产物；
- 玩法、视觉演出、存档结构、触屏与页面布局未改。

## 3. 验证

### 3.1 App ↔ 小游戏合成事件 parity（Node，新增）

`minigame/tests/sound-engine.test.mjs` 使用同一份确定性假 `AudioContext` 与相同 `Math.random` 序列，分别驱动：

- **App 原始** `game/src/ui/audio.js::SoundEngine`；
- **小游戏适配** `minigame/src/platform/sound-engine.js::SoundEngine`。

捕获每个节点创建、连接、参数调度、振荡器 / 噪声起止的完整事件日志，断言逐条相同。覆盖：

- 9 类核心事件：`pick / select / drop / invalid / refill / ui / gameover / clear / callout`；
- `clear` 1/2/3/4 线、连击、清屏 `allClear`；
- `callout` `opening / big / mid / combo / small`；
- 默认自然声景 tick（风声增益、低通频率、五声音符 MIDI、声像、三音符层叠）逐条一致；
- `ambience:false` 无自然音符；仅关音效仍保留声景；静音时音乐 / 音效总线为 0、风声极小；
- 无 `StereoPanner` 时两种实现都走同一跳过路径；
- 生命周期适配（未解锁 / suspend / resume / 后台无 tick / 无音频接口 / 创建失败）单独通过；
- 当前测试总数 **45/45**（原 44 中旧自定义音效测试替换为同源 parity 6 项；其余 39 项保留）。

### 3.2 Chromium `wx` 替身冒烟

同一案例继续通过并新增音频证据：

- `coreSound`: `unlocked=true, lastSfx=drop, oscillators=6, ambience=true, musicBus=0.9, wind=true, ambientTimer=true, compressor=false`；
- 前后台 / 音频中断模拟结束后 `{state:'running', paused:false, timer:true}`；
- 拖放 / 点选 / 非法拖放 / 刷新续玩 / 消线 FX 抓帧（本次 @142ms）/ 终局 / 重开全部通过；
- 报告：`wechat-m2-app-audio-browser-shim.json/.txt`。

### 3.3 官方开发者工具 preview

- 2026-12-26 **21:47:16**：`cli.bat preview` 成功；AppID `wxd2653e9dab0de5c5`；
- 预览包 **219.8 KB / 225,084 Byte**（包变大是共享引擎带入完整声景 / 声像代码，无新增音频文件）；
- 新二维码：`minigame/artifacts/m2-app-audio-qr.jpg`（会过期）；证据 `wechat-m2-app-audio-preview-info.json` / `wechat-m2-app-audio-devtools-preview.txt`。

## 4. 边界与下一步

- **尚未在荣耀真机上听测本版**；不能把合成事件 parity 当作真机最终听感结论。
- 本版优先保证与 App **同一套声音设计与相对平衡**：干音效不再带额外压缩 / 5.8 倍增益，且默认多了风声 / 自然音符。
- 由于 APK 走 WebView `AudioContext`、小游戏走 `wx.createWebAudioContext()`，若真机上同一数字信号仍比 APK 小或音色不同，下一步应在**保持共享合成不变**的前提下验证输出路由 / 平台增益补偿（例如独立于 App 的 `outputTrim`），而不是再改某几个音效配方。
- 0.3.1 当时的二维码为 `m2-app-audio-qr.jpg`；真机仍偏小后已由第 5 节的 0.3.2 `m2-output-comp-qr.jpg` 取代。更早的 `m2-rollback-qr.jpg`、`m2-sustain-qr.jpg` 等同源化前版本也不再代表当前音频。

## 5. 真机复测：同源后仍比 APK 小 → 微信端独立输出补偿（0.3.2，已被第 6 节取代）

0.3.1 真机实测反馈：**“真机上仍觉得比 APK 小。”** 这排除了“只是配方 / 音量 / 声景不一致”的解释：合成节点和事件已与 App 一致，剩余差异发生在 `wx.createWebAudioContext()` 与 APK WebView `AudioContext` 的**底层输出幅度 / 路由**。

官方 `wx.setInnerAudioOption` 文档目前注明该接口不兼容 `wx.createWebAudioContext`（`speakerOn` 等只作用于 InnerAudioContext），因此本版不通过它改路由，也不改共享 App 引擎；改在微信适配层加一段**位于共享 master 之后的平台输出级**：

```text
共享 App SoundEngine 的 sfxBus / musicBus
        ↓（不变：.9 初始 → 音效目标 1；音乐 .9；风声等全部由 App _applyGains 控制）
共享 master（基础 .95）
        ↓  仅微信平台补偿 × 8
platformDrive（实际 master.gain = 7.6）
        ↓
DynamicsCompressor 限幅器（threshold −3 dB / knee 6 / ratio 20:1 / attack 1 ms / release 120 ms）
        ↓
wx destination
```

- **不改上游**：音效 / 声景的振荡器、噪声、频率、声像、原音量、原包络、逐事件时序仍由同一份 App 代码决定。`new SoundEngine(wx, { compensation: false })` 时输出级不存在，parity 测试逐条比对共享层事件仍完全一致。
- **平台补偿量为线性 ×8**（`master .95 → 7.6`，约 +18.1 dB）：例如 `callout` 单音峰约 `.085 × .95 × 8 = .646`、`ui` 约 `.266`；它们低于约 `.71`（−3 dB）的限幅阈值，保持线性缩放、不改变波形。`drop` 单音约 `.22 × .95 × 8 = 1.67` 以及清屏 / 多音叠加会进入快速限幅，把峰值收在约 `.75–.9`，让高密度段也尽量接近满幅而不无限硬削。
- **限幅器只做峰值保护**：阈值 −3 dB、拐点 6 dB、比率 20:1、1ms 起音 / 120ms 释放。相比此前 0.3.0 的 −12 dB / 12:1（从低电平就开始压）只在高电平介入，且没有修改任何音效源音量或包络。
- **降级**：如果基础库不支持 `createDynamicsCompressor` 或构造失败，则回退为保守的直连平台增益 `×4`（master 3.8），不重复连接 destination；仍无上下文时静默。`compensation:false` 仅用于自动化共享层 parity，生产 runtime 使用默认开启补偿。
- 静音 / 关音效 / 关声景仍通过 App 的 `_applyGains` 把总线目标拉到 0 / 极低；平台级只放大 master，因此静音语义不变。

### 5.1 验证（2026-12-26 21:54–21:58）

- `npm run check`：**46/46 单测通过**（0.3.1 的 45 项 + 平台输出降级 1 项）。
  - 新增测试：共享层 `compensation:false` 时无平台限幅器、master .95；生产默认时 master=7.6、`master → limiter → destination` 无直连、限幅参数与节点拓扑正确、sfx/music 总线仍接共享 master 且目标值不变；
  - 降级测试：无 `createDynamicsCompressor` 或构造抛错时 mode=direct、master=3.8、master 只连接 destination 一次、未解锁不能播。
  - 原有 17 组核心音效 + 自然声景 App↔小游戏事件 parity 全通过（比较的是 compensation:false 的共享层）。
- Chromium `wx` 替身冒烟通过，新增证据：
  `coreSound = { unlocked:true, lastSfx:"drop", oscillators:6, ambience:true, musicBus:0.9, wind:true, ambientTimer:true, compressor:false, platformMode:"limiter", platformLimiter:true, platformGain:7.6, masterGain:7.6 }`；
  前后台 / 中断后 `{state:"running", paused:false, timer:true}`；拖放、点选、非法、续玩、消线 FX 抓帧 @154ms、终局与重开正常。
- 官方 CLI `preview` **通过**（**21:58:16**）：预览包 **221.7 KB / 227,046 Byte**；新二维码 `minigame/artifacts/m2-output-comp-qr.jpg`。
- 证据：`wechat-m2-output-comp-browser-shim.json/.txt`、`wechat-m2-output-comp-preview-info.json`、`wechat-m2-output-comp-devtools-preview.txt`。

### 5.2 边界

- **0.3.2 的新输出级尚未荣耀真机听测**；目前只证明共享合成 parity、平台补偿接入 / 降级和官方预览打包通过。
- 预期：整体比 0.3.1 明显更响，同时音色 / 相对配方仍与 App 同源；密集清屏段会因限幅器比 App 更“紧”一些，这是数字输出上限所必需。
- 若真机 0.3.2 仍不足：优先检查设备媒体音量 / 微信输出路由，或在设置菜单提供“标准 / 强提示”档位（标准可设回 ×8 以内的档位），不再直接改 App 合成配方。若过响 / 破音，反馈是落子、提示还是清屏，再调低平台驱动或限幅参数。

## 6. 0.3.3：压缩器补偿被测量出会压住短提示音，改用静态 tanh WaveShaper

用户复测 0.3.2 后反馈：**“仍然偏小。”**

### 6.1 测量发现 0.3.2 的方向不对

新增 `minigame/scripts/audio-loudness-probe.mjs`：在 Chromium `OfflineAudioContext` 中直接加载共享 `game/src/ui/audio.js::SoundEngine`，用真实振荡器 / 噪声渲染音效，经过不同平台输出级后测 **峰值 / 100ms 最大短时 RMS**。这是离线数字测量，不等于 wx 真机，但能验证补偿节点是否真的放大了音效。

关键结果（`峰值 dBFS / 100ms 短时 RMS dBFS`）：

| 音效 | App 基线（直出） | 0.3.2 master×8→压缩器 | 0.3.3 WaveShaper tanh(8x) |
|---|---|---|---|
| `ui` | −30.7 / −45.8 | **−29.7 / −42.8（仅 +1 dB）** | **−12.8 / −27.8** |
| `drop` | −14.1 / −27.7 | **−11.6 / −22.0（仅 +3 dB）** | **−0.7 / −11.4** |
| `refill` | −24.9 / −34.2 | −6.1 / −15.7 | −7.4 / −16.3 |
| `callout opening` | −17.2 / −27.9 | +0.1 / −9.6 | −1.8 / −10.6 |
| `clear 1 线` | −12.1 / −24.3 | +0.6 / −10.4 | −0.3 / −7.9 |
| `clear 4 线` | −1.6 / −13.9 | +1.5 / −7.6 | +0.1 / −2.6 |
| `clear 全清` | −1.9 / −13.3 | +2.0 / −7.2 | +0.5 / −2.5 |
| `gameover` | −14.2 / −21.8 | +0.5 / −7.5 | −0.8 / −5.6 |

0.3.2 的 `DynamicsCompressor` 对 `ui` / `drop` 这类**短瞬态**在起音段产生了额外压低：虽然 `master.gain=7.6`、输入线性 ×8，但压缩器输出峰值几乎回到基线，UI 仅提高 1 dB；对 `refill / callout / clear` 才正常放大。因此 0.3.2 并没有把最常听到的轻提示音、落子声整体做大，用户反馈“仍然偏小”与测量吻合。WebAudio 的压缩器有内部状态 / 起音与释放，行为不如静态曲线可控；不再使用。

### 6.2 0.3.3 实现：无状态的 WaveShaper 软削波

仍然不修改共享 `game/src/ui/audio.js` 的任何配方、原音量、包络或总线配置：

```text
共享 App sfxBus / musicBus → 共享 master(.95，保持原值)
        ↓
微信端平台 WaveShaper：curve[i] = tanh(8 × x)，8193 点，oversample = '2x'
        ↓
wx destination
```

- 曲线 `y = tanh(8x)`：小信号（|x|≪1）斜率约 **8**（配合 master .95 小信号约 7.6 倍），输出绝对值严格 ≤ 1；没有压缩器起音延迟 / 释放 / 状态，短到 55ms 的 `ui` 也按同一函数即时放大。
- 具体：共享 master 后的 `ui` 峰值约 `.028 → .218`；`drop` 约 `.182 → .897`；`callout opening` 约 `.135 → .792`；叠加清屏快速收束到约 `.95–1.0`，不再无限叠加削波。轻提示 / 落子的**峰值提升约 12–18 dB、短时 RMS 提升约 10–18 dB**（上表）。
- 代价：峰值较高的音（多线 / 清屏 / 结束和声）会有可闻的软饱和，这是为了在有限数字幅度内把 RMS 做上去；节奏 / 音高 / 音色来源与 App 同源，但不再是 App 的动态线性度。与此前改源音量 / 包络不同，源事件序列 parity 保持不变。
- 降级：无 `createWaveShaper` 或构造 / 重接失败时退回直连 `master .95×4=3.8`，不重复连接 destination；静音 / 音效 / 声景仍由共享 `_applyGains` 控制。
- 可复现测量脚本：`minigame/scripts/audio-loudness-probe.mjs`；结果见 `wechat-m2-waveshaper-loudness-probe.json`。

### 6.3 验证与当前并发工作区说明

- 音频相关定向验证 **31/31 通过**：`sound-engine.test.mjs` 7 项（共享层 `compensation:false` parity | 生产默认 shaper 曲线 / 无压缩器 / 无直连 / 降级 / 曲线取值 / 生命周期）+ runtime 6 + fx 8 + input-math 4 + layout 6。
- Chromium `wx` 替身冒烟：在允许共享规则基线漂移的音频专项模式下通过（见下）。音频证据 `coreSound={unlocked:true,lastSfx:"drop",oscillators:6,ambience:true,musicBus:0.9,wind:true,ambientTimer:true,compressor:false,platformMode:"shaper",platformShaper:true,platformGain:7.6,masterGain:0.95,shaperCurveLength:8193,shaperOversample:"2x"}`；lifecycle 恢复 `{state:"running",paused:false,timer:true}`；FX 抓帧 @147ms / 结算 / 重开均正常。
- **并发变更提示**：本轮期间其他任务修改了共享 `game/src/core/engine.js`（以及新增 ending-rules 等）且尚未更新小游戏冻结 parity 基线；因此完整 `npm run check` 当前为 44/46（失败项是 `parity.test.mjs` 的旧规则基线和 `session.test.mjs` 的每日贪心结束，均不是音频）。没有改这些规则 / 基线；音频专项冒烟通过环境变量 `SMOKE_ALLOW_PARITY_DRIFT=1` 跳过两处规则 parity 断言，其它拖放 / 音频 / FX / 结算断言全部执行。报告 `parityDriftAllowedForAudioRun:true` 已透明记录。
- 官方 CLI `preview` **通过**（**22:15:19**）：预览包 **218.8 KB / 224,014 Byte**；新二维码 `minigame/artifacts/m2-waveshaper-qr.jpg`。
- 仍**尚未真机听测 0.3.3**。从数字测量看，这版对轻提示 / 落子的短时 RMS 比 App 基线高约 10–18 dB；如果真机仍觉得小，代码侧已把峰值做到接近满幅，下一步应排查荣耀系统的**应用音量单独调节 / 微信媒体音量**（将微信单应用音量调高再对比 APK），而不是继续改音效配方。

> 当前请扫 `m2-waveshaper-qr.jpg`（0.3.3）。`m2-output-comp-qr.jpg`（0.3.2）及更早二维码均已过时。
