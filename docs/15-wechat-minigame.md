# 微信小游戏版实现说明

实现分支：`feat/wechat-minigame`。本版把木息方块做成**微信小游戏原生 Canvas 2D** 版本，复用现有 H5 的规则引擎与存档 schema，不把网页塞进 `web-view`。

> 当前状态：代码、构建、自动测试和浏览器 Canvas 预览已通过；**尚未在微信开发者工具或真机微信里运行**，因为本机没有微信开发者工具和可用的 AppID。上线前必须按第 5 节在开发者工具与真机验证。

## 1. 首版范围

已对齐 H5 的功能：

- 经典模式、每日挑战（按本机日期生成固定种子）。
- 8×8 棋盘、现有 30 种积木、开局预置、构造式发牌、清风整理、清风收尾（≤7 格 / 9 步冷却）。
- 点选放置与拖动放置；触屏拿起时木块底边抬到手指上方 1.4 个棋盘行距，半格吸附，拖动浮块和非法位置提示。
- 计分、连击、开门红 +50、清屏 64 格基础分并随机换木色、阶段提示。
- 首次四页玩法说明、菜单、统计、五种木色、音效/自然声景/触感/减少动态开关、重新开始确认。
- 结束流程：画面渐暗，随后在屏幕中央显示「重新开始 / 菜单 / 分享成绩」；遮罩和返回键不能关闭结束层或回看棋盘；菜单可以叠在结束层上，关闭后回到结束层。
- 本地自动存档、坏档回退、前后台暂停与恢复、跨日每日重置、震动、分享。

首版不做：微信登录、云存档、好友/世界排行榜、广告、内购、多语言。H5 与小游戏的存档彼此独立；每日种子首版取本机日期，不防改时间。

## 2. 代码结构

共享且未改规则：

- `game/src/core/engine.js`、`shapes.js`、`rng.js`
- `game/src/store.js`（继续用原存档 key 与 schema）

新增小游戏外壳：

| 文件 | 作用 |
| --- | --- |
| `game/src/minigame/main.js` | 小游戏入口，创建平台和 App，只读调试接口 `__MUXI_MINI__` |
| `game/src/minigame/app.js` | 触摸、拖动、流程、弹层、动画、音效、分享、生命周期 |
| `game/src/minigame/session.js` | 存档、两套棋局、模式切换、落子结算、统计 |
| `game/src/minigame/layout.js` | 全屏布局、棋盘/托盘/弹层矩形和命中区域，纯函数 |
| `game/src/minigame/renderer.js` | Canvas 2D 绘制主界面与全部弹层 |
| `game/src/minigame/effects.js` | 消除残影、粒子、飘字、中央提示、棋盘震动 |
| `game/src/minigame/audio.js` | `InnerAudioContext` 音频适配 |
| `game/src/minigame/platform.js` | 唯一直接调用 `wx` 的适配层 |
| `game/src/minigame/tokens.js` | 木色色板与界面颜色 |
| `game/src/minigame/preview.js` | 仅开发用的浏览器预览适配，不进小游戏包 |
| `game/minigame/game.json` | 小游戏竖屏配置 |
| `game/minigame/project.config.json` | 开发者工具项目模板，`compileType: "game"` |
| `game/scripts/build-minigame.mjs` | esbuild 打包 + 生成本地 WAV 音频 + 复制配置 |
| `game/tests/minigame.test.js` | 布局、会话存档、交互流程、结束/弹层、音频测试 |

包内只有 `game.js`、`game.json`、`project.config.json`、`assets/audio/*.wav`。`main.js` 不引用预览代码，也不依赖 DOM/CSS。

## 3. 本地开发

依赖安装：

```bash
cd game
npm install
```

浏览器预览（不需要 AppID）：

```bash
npm run dev
# 打开 http://localhost:4173/minigame-preview.html
# 可模拟安全区：?safeTop=47&safeBottom=34
```

预览页用 Pointer Events、`localStorage`、Canvas 2D 模拟小游戏平台，音效替换为静音桩；它只用于检查画面、布局与交互，不代替微信真机。

构建小游戏包：

```bash
cd game
npm run build:minigame
# 输出 game/dist-minigame/
# 指定 AppID / 基础库：
WECHAT_MINIGAME_APPID=wx你的AppID npm run build:minigame
```

不设置环境变量时 `project.config.json` 里是占位 `wx0000000000000000`，仅用于导入后临时替换；不要把真实 AppSecret 写进仓库。

## 4. 微信开发者工具与真机

1. 安装/打开微信开发者工具，选择「小游戏」，导入 `game/dist-minigame`（每次重新构建会覆盖该目录，AppID 用环境变量传入或导入后在工具里改）。
2. 先确认 `game.json`、`game.js` 被识别；编译基础库建议 3.0.0 以上，最低需支持 `BigInt`（规则引擎发牌使用 64 位棋盘掩码）。老系统若不支持 `BigInt` 会在开局报错，需先真机确认。
3. 在模拟器、真机预览和体验版分别走一遍：首次四页教学、整局经典、每日跨日、拖动/点选、非法拖动回弹、切后台/来电/锁屏、静音与震动、分享返回、小屏与平板。
4. 检查控制台：`__MUXI_MINI__.snapshot()` 可查看模式、棋盘、手牌、存档、弹层和结算状态。
5. 真机通过后再配置小程序头像/名称/简介/类目、隐私保护指引、截图和提审材料。备案、软著、版号等是否需要以及具体要求，以微信公众平台当前审核口径为准；这些是外部流程，建议与真机调试并行准备。

平台关键点：

- `wx.createCanvas()` 第一个画布作为屏幕画布；DPR 限制在 2 倍，绘制使用逻辑像素，避免高清屏过度渲染。
- 触摸只跟踪主触点 identifier，第二根手指不打断拖动；切后台取消拖动并保存。
- 存储走 `wx.getStorageSync/setStorageSync` 适配器；每步落子、结算、设置变更后保存。
- 音频用构建时生成的本地 WAV 和 `InnerAudioContext`，不依赖小游戏 Web Audio；切后台/音频中断暂停，回来按偏好恢复；首次触摸后解锁。
- 分享按钮先用 `canvasToTempFilePath` 截当前结算画面，再带标题调 `shareAppMessage`；失败时仍可只分享标题。
- 网络：首版无网络请求，不需要配置服务器域名。

## 5. 验证记录

自动测试：

```bash
cd game
npm test                # 80 项：44 engine + 6 store + 30 minigame
npm run test:e2e        # 原有 H5 端到端回归，12/12
npm run build           # H5 单文件
npm run build:minigame  # 小游戏包
```

当前结果见 `docs/test-evidence/minigame.txt`：小游戏包 `game.js` 85.6 KB，音频 257.3 KB，总计约 343 KB（主包上限 4 MB）。

真实 Chromium Canvas 预览检查过：

- 320×568（安全区上 20）、390×844（上 47 / 下 34）、768×1024（上 24 / 下 20）。
- 首次教学四页、棋盘、选中、拖动浮块与落点预览、松手落子、菜单、确认框、结束渐暗与结算、分享截图回调。
- 页面控制台无错误；拖动使用真实 Pointer 事件，浮块位置和落点一致。

预览截图（浏览器模拟，不是微信真机）：

![玩法说明](screenshots/minigame-howto.png)
![棋盘](screenshots/minigame-board.png)
![拖动与落点预览](screenshots/minigame-drag.png)
![菜单](screenshots/minigame-menu.png)
![结束结算](screenshots/minigame-result.png)

## 6. 已知限制与后续

- 未在微信开发者工具/真机运行；真机差异主要在音频播放、`canvasToTempFilePath`、分享、安全区和触摸事件，需要按第 4 节确认。
- 结束过渡、弹层层次与操作规则已对齐 H5，但 Canvas 画面不追求与 CSS 逐像素一致；原 Fredoka 字体未打包，改用系统圆润无衬线字体，图标改为 Canvas 矢量绘制。
- 无后端，排行榜/云存档需另起阶段：用云开发或自有服务存分，服务端校验落子序列与每日日期，不能直接信任客户端分数。
- 本地双端存档不互通。
- 首版包体很小，后续若加入大图/长音频，注意主包 4 MB 限制与分包策略。
