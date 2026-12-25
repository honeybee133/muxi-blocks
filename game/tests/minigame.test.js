import { describe, it, expect } from 'vitest';
import {
  BOARD_SIZE,
  SHAPE_BY_ID,
  dailySeedFor,
  findPlacements,
  getShape,
} from '../src/core/engine.js';
import {
  cellAtPoint,
  cellRect,
  centerOf,
  computeConfirmLayout,
  computeHowtoLayout,
  computeLayout,
  computeMenuLayout,
  computeResultLayout,
  howtoPageCount,
  pointInBoard,
} from '../src/minigame/layout.js';
import { GameSession, getToday } from '../src/minigame/session.js';
import { MiniGameApp } from '../src/minigame/app.js';
import { MiniAudio } from '../src/minigame/audio.js';
import { SAVE_KEY } from '../src/store.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map);
    },
  };
}

function makeCtx() {
  const target = { globalAlpha: 1, font: '12px sans-serif' };
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      if (prop === 'measureText') {
        return (text) => {
          const size = Number.parseFloat(String(t.font).match(/(\d+(?:\.\d+)?)px/)?.[1] || 12);
          let units = 0;
          for (const ch of String(text)) units += ch.charCodeAt(0) > 255 ? 1 : 0.56;
          return { width: units * size };
        };
      }
      if (typeof prop === 'string' && prop.startsWith('create')) {
        return () => ({ addColorStop() {} });
      }
      return () => {};
    },
    set(t, prop, value) {
      t[prop] = value;
      return true;
    },
  });
}

function makeHarness({ width = 375, height = 667, startAt = '2026-12-26T10:00:00+08:00', storage } = {}) {
  let now = new Date(startAt).getTime();
  const rafQueue = new Map();
  let rafSeq = 1;
  const touchHooks = {};
  const hooks = { show: [], hide: [], resize: [], audioBegin: [], audioEnd: [] };
  const played = [];
  const shared = [];
  const haptics = [];
  const captures = [];
  const saved = storage || memoryStorage();
  const wx = {
    setInnerAudioOption() {},
    createInnerAudioContext() {
      return {
        src: '',
        loop: false,
        autoplay: false,
        volume: 1,
        play() {
          played.push(this.src);
        },
        pause() {},
        stop() {},
        seek() {},
        destroy() {},
        onError() {},
      };
    },
    shareAppMessage(payload) {
      shared.push(payload);
    },
  };
  const platform = {
    wx,
    canvas: { width: width * 2, height: height * 2 },
    ctx: makeCtx(),
    storage: saved,
    width,
    height,
    pixelRatio: 2,
    safeArea: { top: 20, bottom: 0, left: 0, right: 0 },
    raf(cb) {
      const id = rafSeq++;
      rafQueue.set(id, cb);
      return id;
    },
    caf(id) {
      rafQueue.delete(id);
    },
    now: () => now,
    newSeed: () => 123456789,
    onTouch(h) {
      Object.assign(touchHooks, h);
    },
    onShow(fn) {
      hooks.show.push(fn);
    },
    onHide(fn) {
      hooks.hide.push(fn);
    },
    onResize(fn) {
      hooks.resize.push(fn);
    },
    onAudioInterruptionBegin(fn) {
      hooks.audioBegin.push(fn);
    },
    onAudioInterruptionEnd(fn) {
      hooks.audioEnd.push(fn);
    },
    haptic(type) {
      haptics.push(type);
    },
    setShareHandler(fn) {
      platform._shareHandler = fn;
    },
    share(payload) {
      shared.push(payload);
    },
    captureShareImage(area, cb) {
      captures.push(area);
      cb('wxfile://share.png');
    },
  };
  const app = new MiniGameApp(platform);
  const event = (x, y, id = 1) => ({
    touches: [{ identifier: id, clientX: x, clientY: y }],
    changedTouches: [{ identifier: id, clientX: x, clientY: y }],
  });
  const harness = {
    app,
    platform,
    saved,
    played,
    shared,
    haptics,
    captures,
    draw() {
      if (!rafQueue.size) app._invalidate();
      const cbs = [...rafQueue.values()];
      rafQueue.clear();
      for (const cb of cbs) cb(now);
    },
    advance(ms, frames = 1) {
      now += ms;
      for (let i = 0; i < frames; i += 1) harness.draw();
    },
    setNow(ms) {
      now = ms;
    },
    touchStart(x, y, id = 1) {
      touchHooks.start(event(x, y, id));
    },
    touchMove(x, y, id = 1) {
      touchHooks.move(event(x, y, id));
    },
    touchEnd(x, y, id = 1) {
      touchHooks.end(event(x, y, id));
    },
    touchCancel(x, y, id = 1) {
      touchHooks.cancel(event(x, y, id));
    },
    tap(x, y) {
      touchHooks.start(event(x, y));
      touchHooks.end(event(x, y));
    },
    show() {
      hooks.show.forEach((fn) => fn());
    },
    hide() {
      hooks.hide.forEach((fn) => fn());
    },
    resize(w, h) {
      platform.width = w;
      platform.height = h;
      hooks.resize.forEach((fn) => fn({ width: w, height: h, pixelRatio: 2, safeArea: platform.safeArea }));
    },
  };
  return harness;
}

function finishHowto(h) {
  for (let i = 0; i < howtoPageCount(); i += 1) {
    const l = computeHowtoLayout(h.app.layout, h.app.howtoPage);
    const c = centerOf(l.next);
    h.tap(c.x, c.y);
  }
  expect(h.app.overlays).toEqual([]);
}

function tapSlot(h, index) {
  const c = centerOf(h.app.layout.slots[index]);
  h.tap(c.x, c.y);
}

function tapBoardCell(h, row, col) {
  const r = cellRect(h.app.layout, row, col);
  h.tap(r.x + r.w / 2, r.y + r.h / 2);
}

function placementFor(engine, pieceIndex, pick = 0) {
  const id = engine.pieces[pieceIndex];
  const shape = SHAPE_BY_ID[id];
  const placements = findPlacements(engine.board, shape);
  const p = placements[Math.min(pick, placements.length - 1)];
  if (!p) throw new Error('没有可放位置');
  return {
    shape,
    row: p.row,
    col: p.col,
    clickRow: p.row + Math.floor((shape.h - 1) / 2),
    clickCol: p.col + Math.floor((shape.w - 1) / 2),
  };
}

describe('小游戏布局', () => {
  const cases = [
    { width: 320, height: 568, safeArea: { top: 20, bottom: 0 } },
    { width: 375, height: 667, safeArea: { top: 20, bottom: 0 } },
    { width: 390, height: 844, safeArea: { top: 47, bottom: 34 } },
    { width: 430, height: 932, safeArea: { top: 47, bottom: 34 } },
    { width: 768, height: 1024, safeArea: { top: 24, bottom: 20 } },
  ];
  for (const c of cases) {
    it(`${c.width}×${c.height} 的主界面顺序正确且不出安全区`, () => {
      const l = computeLayout(c);
      expect(l.topbar.x).toBeGreaterThanOrEqual(0);
      expect(l.topbar.y).toBeGreaterThanOrEqual(c.safeArea.top - 1);
      expect(l.topbar.y + l.topbar.h).toBeLessThanOrEqual(l.hud.y);
      expect(l.hud.y + l.hud.h).toBeLessThanOrEqual(l.modeRow.y);
      expect(l.modeRow.y + l.modeRow.h).toBeLessThanOrEqual(l.frame.y);
      expect(l.frame.y + l.frame.h).toBeLessThanOrEqual(l.tray.y);
      expect(l.tray.y + l.tray.h).toBeLessThanOrEqual(l.hint.y);
      expect(l.hint.y + l.hint.h).toBeLessThanOrEqual(c.height - c.safeArea.bottom + 1);
      expect(l.frame.x).toBeGreaterThanOrEqual(0);
      expect(l.frame.x + l.frame.w).toBeLessThanOrEqual(c.width);
      expect(l.grid.cell).toBeGreaterThan(20);
      expect(l.slots[2].x + l.slots[2].w).toBeLessThanOrEqual(c.width);
      expect(centerOf(l.soundBtn).x).toBeLessThan(centerOf(l.menuBtn).x);
    });

    it(`${c.width}×${c.height} 的弹层控件都在表单内`, () => {
      const l = computeLayout(c);
      const sheets = [
        computeMenuLayout(l),
        computeHowtoLayout(l, 0),
        computeHowtoLayout(l, howtoPageCount() - 1),
        computeResultLayout(l),
        computeConfirmLayout(l),
      ];
      for (const s of sheets) {
        expect(s.sheet.x).toBeGreaterThanOrEqual(0);
        expect(s.sheet.y).toBeGreaterThanOrEqual(c.safeArea.top - 1);
        expect(s.sheet.x + s.sheet.w).toBeLessThanOrEqual(c.width);
        expect(s.sheet.y + s.sheet.h).toBeLessThanOrEqual(c.height - c.safeArea.bottom + 1);
      }
      const menu = computeMenuLayout(l);
      for (const r of [...menu.tones, ...menu.toggles, menu.howto, menu.restart]) {
        expect(r.x).toBeGreaterThanOrEqual(menu.sheet.x);
        expect(r.x + r.w).toBeLessThanOrEqual(menu.sheet.x + menu.sheet.w + 1);
        expect(r.y + r.h).toBeLessThanOrEqual(menu.sheet.y + menu.sheet.h);
      }
      const result = computeResultLayout(l);
      expect(result.share.y + result.share.h).toBeLessThanOrEqual(result.sheet.y + result.sheet.h);
      const confirm = computeConfirmLayout(l);
      expect(confirm.ok.x + confirm.ok.w).toBeLessThanOrEqual(confirm.sheet.x + confirm.sheet.w);
    });
  }

  it('点击格子中心能准确反推格子坐标', () => {
    const l = computeLayout({ width: 375, height: 667, safeArea: { top: 20, bottom: 0 } });
    for (const [row, col] of [[0, 0], [3, 4], [7, 7]]) {
      const r = cellRect(l, row, col);
      expect(cellAtPoint(l, r.x + r.w / 2, r.y + r.h / 2)).toEqual({ row, col });
    }
    const cell = cellRect(l, 2, 2);
    expect(pointInBoard(l, l.grid.x - 5, cell.y)).toBe(false);
    expect(pointInBoard(l, cell.x + 2, cell.y + 2)).toBe(true);
  });
});

describe('小游戏会话与存档', () => {
  it('首局建立两套棋局，并把初始状态写入存储', () => {
    const storage = memoryStorage();
    const now = new Date('2026-12-26T10:00:00+08:00');
    const s = new GameSession({ storage, now: () => now, randomSeed: () => 111 }).init();
    expect(s.activeMode).toBe('classic');
    expect(s.engines.classic.seed).toBe(111);
    expect(s.engines.daily.seed).toBe(dailySeedFor(s.today.key));
    expect(s.today).toEqual(getToday(now));
    const raw = JSON.parse(storage.getItem(SAVE_KEY));
    expect(raw.classic.engine.pieces).toHaveLength(3);
    expect(raw.daily.date).toBe(s.today.key);
  });

  it('落子会同步更新最佳成绩、统计和可恢复快照', () => {
    const storage = memoryStorage();
    const s = new GameSession({ storage }).init();
    const eng = s.current();
    const shapeId = eng.pieces.find(Boolean);
    const p = findPlacements(eng.board, SHAPE_BY_ID[shapeId])[0];
    const result = s.place(eng.pieces.indexOf(shapeId), p.row, p.col);
    expect(result.ok).toBe(true);
    expect(result.scoreAfter).toBeGreaterThan(0);
    expect(s.bestFor('classic')).toBe(result.scoreAfter);
    const reload = new GameSession({ storage }).init();
    expect(reload.engines.classic.score).toBe(result.scoreAfter);
    expect(reload.engines.classic.board).toEqual(eng.board);
    expect(reload.engines.classic.pieces).toEqual(eng.pieces);
  });

  it('非法落子不改变棋盘、分数和存储', () => {
    const storage = memoryStorage();
    const s = new GameSession({ storage }).init();
    const eng = s.current();
    const before = JSON.stringify(eng.toJSON());
    const stored = storage.getItem(SAVE_KEY);
    expect(s.place(0, -3, 99)).toBeNull();
    expect(JSON.stringify(eng.toJSON())).toBe(before);
    expect(storage.getItem(SAVE_KEY)).toBe(stored);
  });

  it('坏存档回退默认值，不阻止开局', () => {
    const storage = memoryStorage({ [SAVE_KEY]: '{broken' });
    const s = new GameSession({ storage }).init();
    expect(s.activeMode).toBe('classic');
    expect(s.current().board).toHaveLength(64);
    const storage2 = memoryStorage({ [SAVE_KEY]: JSON.stringify({ version: 1, classic: { engine: { version: 99 } } }) });
    const s2 = new GameSession({ storage: storage2 }).init();
    expect(s2.current().board).toHaveLength(64);
  });

  it('每日挑战在同一日期种子固定，跨日后重置且不影响经典局', () => {
    let now = new Date('2026-12-26T10:00:00+08:00');
    const storage = memoryStorage();
    const s = new GameSession({ storage, now: () => now }).init();
    const classicSeed = s.engines.classic.seed;
    s.switchMode('daily');
    expect(s.activeMode).toBe('daily');
    expect(s.engines.daily.seed).toBe(dailySeedFor('2026-12-26'));
    const day1 = s.engines.daily.seed;
    now = new Date('2026-12-27T08:00:00+08:00');
    expect(s.refreshDateIfNeeded()).toBe(true);
    expect(s.today.key).toBe('2026-12-27');
    expect(s.engines.daily.seed).toBe(dailySeedFor('2026-12-27'));
    expect(s.engines.classic.seed).toBe(classicSeed);
    expect(day1).not.toBe(s.engines.daily.seed);
  });

  it('偏好设置、静音与木色都会持久化', () => {
    const storage = memoryStorage();
    const s = new GameSession({ storage }).init();
    s.setPref('sfx', false);
    s.setPref('haptics', false);
    s.setTone('moss');
    expect(s.toggleMute()).toBe(true);
    s.toggleMute();
    expect(s.save.prefs.muted).toBe(false);
    const reload = new GameSession({ storage }).init();
    expect(reload.save.prefs.muted).toBe(false);
    expect(reload.save.prefs.sfx).toBe(false);
    expect(reload.save.prefs.haptics).toBe(false);
    expect(reload.save.prefs.tone).toBe('moss');
  });

  it('清屏换色不会选到当前木色，并且结果固定', () => {
    const s = new GameSession({ storage: memoryStorage() }).init();
    const r = { tileId: 8, scoreAfter: 900 };
    const first = s.nextClearTone(r);
    expect(first).not.toBe(s.prefs.tone);
    expect(s.nextClearTone(r)).toBe(first);
  });
});

describe('小游戏交互流程', () => {
  it('首次进入显示玩法说明，翻完四页后开始游戏并记住已读', () => {
    const h = makeHarness();
    h.draw();
    expect(h.app.overlays).toEqual(['howto']);
    expect(h.app.howtoPage).toBe(0);
    finishHowto(h);
    expect(h.app.prefs.seenHowTo).toBe(true);
    const h2 = makeHarness({ storage: h.saved });
    h2.draw();
    expect(h2.app.overlays).toEqual([]);
  });

  it('点选手牌再点棋盘可以落子，并写入存档', () => {
    const h = makeHarness();
    finishHowto(h);
    h.draw();
    const eng = h.app.session.current();
    const p = placementFor(eng, 0);
    tapSlot(h, 0);
    expect(h.app.selectedSlot).toBe(0);
    expect(h.app.hintText || h.app._hintText(h.platform.now())).toContain('已选中');
    tapBoardCell(h, p.clickRow, p.clickCol);
    expect(eng.score).toBeGreaterThan(0);
    expect(eng.pieces[0]).toBeNull();
    expect(h.app.selectedSlot).toBeNull();
    expect(h.app.locked).toBe(false);
    expect(h.saved.getItem(SAVE_KEY)).toContain('"piecesPlaced":1');
    expect(h.played.some((src) => src.endsWith('drop.wav'))).toBe(true);
    expect(h.played.some((src) => src.endsWith('select.wav'))).toBe(true);
  });

  it('按住手牌拖到棋盘，浮块按 1.4 格抬升并吸附落子', () => {
    const h = makeHarness();
    finishHowto(h);
    h.draw();
    const eng = h.app.session.current();
    const pieceIndex = eng.pieces.findIndex(Boolean);
    const p = placementFor(eng, pieceIndex);
    const l = h.app.layout;
    const slotC = centerOf(l.slots[pieceIndex]);
    const box = {
      w: p.shape.w * l.grid.cell + (p.shape.w - 1) * l.grid.gap,
      h: p.shape.h * l.grid.cell + (p.shape.h - 1) * l.grid.gap,
    };
    const ghostX = l.grid.x + p.col * l.grid.pitch;
    const ghostY = l.grid.y + p.row * l.grid.pitch;
    const lift = l.grid.pitch * 1.4;
    const tx = ghostX + box.w / 2;
    const ty = ghostY + lift + box.h;
    h.touchStart(slotC.x, slotC.y);
    h.touchMove(slotC.x, slotC.y - 40);
    expect(h.app.drag.active).toBe(true);
    h.touchMove(tx, ty);
    h.draw();
    expect(h.app.preview).not.toBeNull();
    expect(h.app.preview.row).toBe(p.row);
    expect(h.app.preview.col).toBe(p.col);
    expect(h.app.preview.lines).toBeGreaterThanOrEqual(0);
    h.touchEnd(tx, ty);
    expect(eng.pieces[pieceIndex]).toBeNull();
    expect(h.app.drag).toBeNull();
    expect(h.played.some((src) => src.endsWith('pick.wav'))).toBe(true);
  });

  it('拖到非法位置会留在托盘并给出提示，取消触摸不会落子', () => {
    const h = makeHarness();
    finishHowto(h);
    const eng = h.app.session.current();
    const pieceIndex = eng.pieces.findIndex(Boolean);
    const slotC = centerOf(h.app.layout.slots[pieceIndex]);
    const before = JSON.stringify(eng.toJSON());
    h.touchStart(slotC.x, slotC.y);
    h.touchMove(slotC.x, slotC.y - 30);
    h.touchMove(2, 2);
    expect(h.app.drag.target.valid).toBe(false);
    h.touchEnd(2, 2);
    expect(JSON.stringify(eng.toJSON())).toBe(before);
    expect(h.app.drag).toBeNull();
    expect(h.played.some((src) => src.endsWith('invalid.wav'))).toBe(true);

    h.touchStart(slotC.x, slotC.y);
    h.touchMove(slotC.x, slotC.y - 30);
    h.touchCancel(slotC.x, slotC.y);
    expect(JSON.stringify(eng.toJSON())).toBe(before);
    expect(h.app.drag).toBeNull();
  });

  it('同时按第二根手指不会打断当前拖动', () => {
    const h = makeHarness();
    finishHowto(h);
    const pieceIndex = h.app.session.current().pieces.findIndex(Boolean);
    const c = centerOf(h.app.layout.slots[pieceIndex]);
    h.touchStart(c.x, c.y, 1);
    h.touchStart(c.x + 30, c.y + 30, 2);
    expect(h.app.touchId).toBe(1);
    h.touchMove(c.x + 20, c.y - 50, 2);
    expect(h.app.drag.active).toBe(false);
    h.touchEnd(c.x + 20, c.y - 50, 2);
    expect(h.app.touchId).toBe(1);
    h.touchCancel(c.x, c.y, 1);
    expect(h.app.touchId).toBeNull();
  });

  it('切到每日模式使用当日种子，再切回经典保留棋局', () => {
    const h = makeHarness();
    finishHowto(h);
    const classicSeed = h.app.session.engines.classic.seed;
    h.draw();
    const dailyBtn = centerOf(h.app.layout.tabDaily);
    h.tap(dailyBtn.x, dailyBtn.y);
    expect(h.app.session.activeMode).toBe('daily');
    expect(h.app.session.engines.daily.seed).toBe(dailySeedFor(h.app.session.today.key));
    const classicBtn = centerOf(h.app.layout.tabClassic);
    h.tap(classicBtn.x, classicBtn.y);
    expect(h.app.session.activeMode).toBe('classic');
    expect(h.app.session.engines.classic.seed).toBe(classicSeed);
  });

  it('菜单可以改木色和开关，关闭后设置仍保存', () => {
    const h = makeHarness();
    finishHowto(h);
    h.draw();
    const menuBtn = centerOf(h.app.layout.menuBtn);
    h.tap(menuBtn.x, menuBtn.y);
    expect(h.app.overlays).toEqual(['menu']);
    const ml = computeMenuLayout(h.app.layout);
    const toneC = centerOf(ml.tones[3]);
    h.tap(toneC.x, toneC.y);
    expect(h.app.prefs.tone).toBe('plum');
    const toggleC = centerOf(ml.toggles[2]);
    h.tap(toggleC.x, toggleC.y);
    expect(h.app.prefs.haptics).toBe(false);
    const before = h.haptics.length;
    const toggleC2 = centerOf(ml.toggles[0]);
    h.tap(toggleC2.x, toggleC2.y);
    expect(h.app.prefs.sfx).toBe(false);
    expect(h.haptics.length).toBe(before);
    const closeC = centerOf(ml.close);
    h.tap(closeC.x, closeC.y);
    expect(h.app.overlays).toEqual([]);
    const reload = new GameSession({ storage: h.saved }).init();
    expect(reload.prefs.tone).toBe('plum');
    expect(reload.prefs.sfx).toBe(false);
    expect(reload.prefs.haptics).toBe(false);
  });

  it('菜单重新开始需要确认，确认后清空棋盘和分数', () => {
    const h = makeHarness();
    finishHowto(h);
    h.draw();
    const eng = h.app.session.current();
    const p = placementFor(eng, 0);
    tapSlot(h, 0);
    tapBoardCell(h, p.clickRow, p.clickCol);
    expect(eng.score).toBeGreaterThan(0);
    h.tap(centerOf(h.app.layout.menuBtn).x, centerOf(h.app.layout.menuBtn).y);
    const ml = computeMenuLayout(h.app.layout);
    h.tap(centerOf(ml.restart).x, centerOf(ml.restart).y);
    expect(h.app.overlays).toEqual(['menu', 'confirm']);
    const cl = computeConfirmLayout(h.app.layout);
    h.tap(centerOf(cl.cancel).x, centerOf(cl.cancel).y);
    expect(h.app.overlays).toEqual(['menu']);
    h.tap(centerOf(ml.restart).x, centerOf(ml.restart).y);
    h.tap(centerOf(cl.ok).x, centerOf(cl.ok).y);
    expect(h.app.overlays).toEqual([]);
    expect(h.app.session.current().score).toBe(0);
    expect(h.app.session.current().piecesPlaced).toBe(0);
    expect(h.app.locked).toBe(false);
  });

  it('结束流程先渐暗再弹出居中结算，遮罩与返回键都不能回看棋盘', () => {
    const h = makeHarness();
    finishHowto(h);
    h.draw();
    const app = h.app;
    const eng = app.session.current();
    eng.board = new Array(64).fill(7);
    for (let i = 0; i < 7; i += 1) eng.board[i * 8 + i] = 0;
    eng.board[6 * 8 + 7] = 0;
    for (let c = 0; c < 3; c += 1) eng.board[7 * 8 + c] = 0;
    eng.pieces = ['h3', 'sq3', 'sq3'];
    eng.score = 42;
    eng.combo = 0;
    eng.maxCombo = 0;
    eng.lines = 0;
    eng.piecesPlaced = 0;
    eng.moves = 0;
    eng.trayNo = 1;
    eng.openingClaimed = false;
    eng.lastSweepAt = -999;
    eng.gameOver = false;
    app.scoreDisplay = 42;
    app.locked = false;
    app.selectedSlot = null;
    app.preview = null;
    tapSlot(h, 0);
    tapBoardCell(h, 7, 1);
    expect(eng.gameOver).toBe(true);
    expect(app.ending).not.toBeNull();
    expect(app.result).toBeNull();
    expect(app.overlays).not.toContain('gameover');
    const scoreAtEnd = eng.score;

    h.advance(650, 2);
    expect(app.ending).toBeNull();
    expect(app.overlays).toEqual(['gameover']);
    expect(app.result.score).toBe(scoreAtEnd);
    expect(app.locked).toBe(true);
    const boardAtEnd = [...eng.board];

    // 点遮罩和棋盘无效，结算仍唯一存在；系统返回键也不能关掉
    h.tap(4, 4);
    h.tap(centerOf(app.layout.frame).x, centerOf(app.layout.frame).y);
    app.handleBack();
    expect(app.overlays).toEqual(['gameover']);
    expect(eng.board).toEqual(boardAtEnd);
    expect(eng.score).toBe(scoreAtEnd);

    // 打开菜单叠在结算上，可以改设置；关闭后仍回结算
    const rl = computeResultLayout(app.layout);
    h.tap(centerOf(rl.menu).x, centerOf(rl.menu).y);
    expect(app.overlays).toEqual(['gameover', 'menu']);
    const ml = computeMenuLayout(app.layout);
    h.tap(centerOf(ml.close).x, centerOf(ml.close).y);
    expect(app.overlays).toEqual(['gameover']);

    // 分享成绩会先截取当前画面，再带标题和图调起转发
    h.tap(centerOf(rl.share).x, centerOf(rl.share).y);
    expect(h.captures).toHaveLength(1);
    expect(h.shared).toHaveLength(1);
    expect(h.shared[0].title).toContain(String(scoreAtEnd));
    expect(h.shared[0].imageUrl).toBe('wxfile://share.png');

    // 重新开始解锁并开新局
    h.tap(centerOf(rl.again).x, centerOf(rl.again).y);
    expect(app.overlays).toEqual([]);
    expect(app.locked).toBe(false);
    expect(app.result).toBeNull();
    expect(app.session.current().score).toBe(0);
    expect(app.session.current().board).not.toEqual(new Array(64).fill(0));
  });

  it('切后台暂停音频并取消拖动，回前台重新排版', () => {
    const h = makeHarness();
    finishHowto(h);
    h.draw();
    const pieceIndex = h.app.session.current().pieces.findIndex(Boolean);
    const c = centerOf(h.app.layout.slots[pieceIndex]);
    h.touchStart(c.x, c.y);
    h.touchMove(c.x, c.y - 40);
    expect(h.app.drag).not.toBeNull();
    h.hide();
    expect(h.app.drag).toBeNull();
    expect(h.app.hidden).toBe(true);
    h.resize(320, 568);
    h.show();
    expect(h.app.hidden).toBe(false);
    expect(h.app.layout.width).toBe(320);
    expect(h.app.layout.frame.w).toBeLessThanOrEqual(292);
    h.draw();
  });

  it('跨日回到前台时每日模式自动开新局，经典局不受影响', () => {
    const h = makeHarness();
    finishHowto(h);
    h.draw();
    h.tap(centerOf(h.app.layout.tabDaily).x, centerOf(h.app.layout.tabDaily).y);
    const oldDailySeed = h.app.session.engines.daily.seed;
    const eng = h.app.session.current();
    const p = placementFor(eng, 0);
    tapSlot(h, 0);
    tapBoardCell(h, p.clickRow, p.clickCol);
    const classicBefore = JSON.stringify(h.app.session.engines.classic.toJSON());
    h.hide();
    h.setNow(new Date('2026-12-27T09:00:00+08:00').getTime());
    h.show();
    expect(h.app.session.today.key).toBe('2026-12-27');
    expect(h.app.session.engines.daily.seed).not.toBe(oldDailySeed);
    expect(h.app.session.activeMode).toBe('daily');
    expect(h.app.session.current().score).toBe(0);
    expect(JSON.stringify(h.app.session.engines.classic.toJSON())).toBe(classicBefore);
    expect(h.app.toast.text).toContain('每日棋局');
  });
});

describe('小游戏音频适配', () => {
  it('解锁后按偏好播放，静音、暂停和音频打断都会停声', () => {
    const played = [];
    const contexts = [];
    const wx = {
      setInnerAudioOption() {},
      createInnerAudioContext() {
        const c = {
          src: '',
          loop: false,
          volume: 1,
          play() {
            played.push(this.src);
          },
          pause() {
            played.push(`pause:${this.src}`);
          },
          stop() {},
          seek() {},
          destroy() {},
          onError() {},
        };
        contexts.push(c);
        return c;
      },
    };
    const audio = new MiniAudio(wx);
    audio.setPrefs({ sfx: true, ambience: true, muted: false });
    audio.play('drop');
    expect(played).toHaveLength(0);
    audio.unlock();
    expect(played.some((x) => x.endsWith('ambience.wav'))).toBe(true);
    audio.play('drop');
    expect(played.some((x) => x.endsWith('drop.wav'))).toBe(true);
    played.length = 0;
    audio.play('clear', 1, 1, false);
    expect(played.some((x) => x.endsWith('clear_small.wav'))).toBe(true);
    played.length = 0;
    audio.play('clear', 4, 2, false);
    expect(played.some((x) => x.endsWith('clear_big.wav'))).toBe(true);
    played.length = 0;
    audio.setPrefs({ sfx: false, ambience: false, muted: false });
    audio.play('ui');
    expect(played.some((x) => x.endsWith('ui.wav'))).toBe(false);
    expect(played.some((x) => x.startsWith('pause:') && x.endsWith('ambience.wav'))).toBe(true);
    played.length = 0;
    audio.setPrefs({ sfx: true, ambience: true, muted: false });
    audio.pause();
    played.length = 0;
    audio.play('drop');
    expect(played).toHaveLength(0);
    audio.resume();
    audio.interrupt();
    played.length = 0;
    audio.play('drop');
    expect(played).toHaveLength(0);
    audio.resumeAfterInterruption();
    audio.play('drop');
    expect(played.some((x) => x.endsWith('drop.wav'))).toBe(true);
    audio.destroy();
  });
});
