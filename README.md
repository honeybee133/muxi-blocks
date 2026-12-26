# 木息方块

一款 8×8 木质方块消除小游戏。

## 游玩

- 在线游玩：<https://honeybee133.github.io/muxi-blocks/>
- 离线网页版：[muxi-blocks-v1.9.0.html](release/muxi-blocks-v1.9.0.html)（下载后用浏览器打开）
- Android 安装包：[muxi-blocks-v1.9.0.apk](release/muxi-blocks-v1.9.0.apk)（Android 8.0+）

## 玩法

- 仅保留经典与闯关两个模式：每次给出三块积木，拖到棋盘上放下；积木不能旋转。
- 填满一整行或一整列即可消除并得分。
- 三块用完后会补上新的三块；棋盘上没有位置可放时游戏结束。
- 连续消线可累积连击，加分更多；清空整盘可获得额外奖励。
- 分数提高后难度会在后台自动上升：按分数分为 8 档，只提高「自然连锁」发牌的尝试概率（8% 起，每档 +11 个百分点，最高 85%）；三块始终都能拿放，若顺序选错，剩余积木可能无格可放而自然结束。详见 [难度说明](docs/score-difficulty-chain-tiers.md)。
- 无空间可下时先留出 1.5 秒观察窗；窗内拖起剩余木块会等到松手后才进入 3 秒渐暗并结算。详见 [结束节奏说明](docs/slow-ending.md)。
- 闯关模式：2 章 × 6 关固定盘面解谜，按目标（消线、连击、标记格、清屏）与步数评 1–3 星。详见 [docs/15-level-mode.md](docs/15-level-mode.md)。

## 规划

- 微信小游戏化总体计划：[docs/17-wechat-minigame-plan.md](docs/17-wechat-minigame-plan.md)。
- 小游戏工程：[minigame/README.md](minigame/README.md)。**M0 已于荣耀真机通过验证**（[docs/18](docs/18-wechat-minigame-m0.md)）；M1 [docs/19](docs/19-wechat-minigame-m1.md)；M2 [docs/20](docs/20-wechat-minigame-m2-fx.md)、[docs/22](docs/22-wechat-minigame-m2-complete.md)；音频 [docs/21](docs/21-wechat-minigame-app-audio-parity.md)；M3 [docs/23](docs/23-wechat-minigame-m3-levels.md)、[docs/24](docs/24-wechat-minigame-m3-polish.md)；M4 自动硬化 [docs/25](docs/25-wechat-minigame-m4-hardening.md)；**最新 0.8.0 已同步 App/APK v1.9.0 的无空间 1.5 秒观察窗 + 3 秒渐暗、自然连锁 / 八档隐藏难度与双模式，45 项自动测试与预览通过，见 [docs/26](docs/26-wechat-minigame-v1.9.0-sync.md)**。仍待真机性能 / 内存与资质提审，未发布。
