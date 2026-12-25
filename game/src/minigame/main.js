import { MiniGameApp } from './app.js';
import { createWxPlatform } from './platform.js';

const wxApi = typeof wx !== 'undefined' ? wx : globalThis.wx;
const platform = createWxPlatform(wxApi);
const app = new MiniGameApp(platform);

// 只读调试接口：开发者工具控制台与真机验收时可检查状态，不参与规则
if (typeof globalThis !== 'undefined') {
  globalThis.__MUXI_MINI__ = {
    version: 1,
    snapshot: () => {
      const eng = app.session.current();
      return {
        mode: app.session.activeMode,
        locked: app.locked,
        selectedSlot: app.selectedSlot,
        dragging: Boolean(app.drag),
        overlays: [...app.overlays],
        ending: Boolean(app.ending),
        result: app.result ? { ...app.result } : null,
        classic: app.session.engines.classic.toJSON(),
        daily: app.session.engines.daily.toJSON(),
        prefs: { ...app.prefs },
        stats: { ...app.session.save.stats },
        today: { ...app.session.today },
        view: {
          score: eng.score,
          combo: eng.combo,
          gameOver: eng.gameOver,
          pieces: [...eng.pieces],
          board: [...eng.board],
        },
      };
    },
  };
}

app.start();
