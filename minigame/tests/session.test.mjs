import test from 'node:test';
import assert from 'node:assert/strict';
import { SAVE_KEY } from '../../game/src/store.js';
import { pickGreedyMove } from '../src/game/parity.js';
import { GameSession, localDateKey } from '../src/game/session.js';

const DAY1 = new Date(2026, 11, 26, 10, 0, 0);
const DAY2 = new Date(2026, 11, 27, 10, 0, 0);

function memoryStorage(seed = {}) {
  const data = new Map(Object.entries(seed));
  let writable = true;
  return {
    data,
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) {
      if (!writable) throw new Error('模拟配额不足');
      data.set(key, String(value));
    },
    removeItem(key) { data.delete(key); },
    setWritable(value) { writable = value; },
    saved() { return JSON.parse(data.get(SAVE_KEY) || 'null'); },
  };
}

function movableClock(initial) {
  let current = new Date(initial.getTime());
  return {
    now: () => new Date(current.getTime()),
    set(date) { current = new Date(date.getTime()); },
  };
}

function makeSession({ storage = memoryStorage(), clock = () => DAY1, seed = 20261226, onEvent = null } = {}) {
  const session = new GameSession({ storage, clock, randomSeed: () => seed, onEvent }).init();
  return { session, storage };
}

test('本地日期键按本地日历日；首次启动建立经典引擎并保留新 store 的 levels 字段', () => {
  assert.equal(localDateKey(new Date(2026, 11, 26, 23, 59, 59)), '2026-12-26');
  assert.equal(localDateKey(new Date(2026, 11, 27, 0, 0, 0)), '2026-12-27');
  const { session, storage } = makeSession();
  assert.equal(session.activeMode, 'classic');
  assert.equal(session.getEngine('daily'), null, '共享 store 已下线每日模式，不保留第二套规则');
  const engine = session.getEngine('classic');
  assert.equal(engine.mode, 'classic');
  assert.equal(engine.seed, 20261226);
  assert.equal(engine.moves, 0);
  const saved = storage.saved();
  assert.equal(saved.activeMode, 'classic');
  assert.equal(saved.classic.best, 0);
  assert.equal(saved.classic.baseline, 0);
  assert.equal(saved.classic.engine.seed, 20261226);
  assert.ok(saved.levels && typeof saved.levels === 'object', '持久化不得丢失共享 levels 进度');
  assert.equal(saved.daily, undefined);
});

test('落子即结算、刷新最高分并写档；同一存储恢复同一局；非法落子无副作用', () => {
  const { session, storage } = makeSession();
  const move = pickGreedyMove(session.getEngine('classic'));
  const outcome = session.place(move.slot, move.row, move.col);
  assert.ok(outcome && outcome.saved && outcome.newBest);
  assert.equal(outcome.mode, 'classic');
  assert.equal(outcome.best, outcome.result.scoreAfter);
  assert.equal(storage.saved().classic.engine.moves, 1);
  assert.equal(storage.saved().classic.best, outcome.result.scoreAfter);
  const digest = JSON.stringify(storage.saved());
  assert.equal(session.place(99, 0, 0), null);
  assert.equal(session.place(0, -1, 0), null);
  assert.equal(JSON.stringify(storage.saved()), digest);
  const restored = makeSession({ storage, seed: 999 }).session;
  assert.equal(restored.getEngine('classic').moves, 1);
  assert.equal(restored.getEngine('classic').score, outcome.result.scoreAfter);
  assert.equal(restored.best(), outcome.result.scoreAfter);
});

test('主动 newGame：基线记为本局前最高分、清空当前局，不更改另一套共享 levels', () => {
  const storage = memoryStorage();
  const { session } = makeSession({ storage });
  const move = pickGreedyMove(session.getEngine('classic'));
  const first = session.place(move.slot, move.row, move.col);
  session.save.levels.records = { '1-1': { stars: 3, cleared: true } };
  const fresh = session.newGame('classic');
  assert.equal(fresh.moves, 0);
  assert.equal(fresh.score, 0);
  assert.equal(session.save.classic.baseline, first.result.scoreAfter);
  assert.equal(session.save.classic.best, first.result.scoreAfter);
  assert.equal(storage.saved().levels.records['1-1'].stars, 3);
  assert.equal(session.newGame('daily'), null);
  assert.equal(session.switchMode('daily'), false);
});

test('经典局完整走到结束：只计一次完成局数、写统计；重新启动开新局但保留累计', () => {
  const storage = memoryStorage();
  const { session } = makeSession({ storage, seed: 20261226 });
  let steps = 0;
  let last = null;
  while (!session.getEngine('classic').gameOver && steps < 2500) {
    const move = pickGreedyMove(session.getEngine('classic'));
    assert.ok(move);
    last = session.place(move.slot, move.row, move.col);
    assert.ok(last && last.saved);
    steps += 1;
  }
  const ended = session.getEngine('classic');
  assert.equal(ended.gameOver, true);
  assert.equal(steps, 86);
  assert.equal(last.result.gameOver, true);
  assert.equal(session.save.stats.games, 1);
  assert.equal(session.save.stats.totalPieces, ended.piecesPlaced);
  assert.equal(session.save.stats.totalLines, ended.lines);
  assert.equal(session.save.stats.maxCombo, ended.maxCombo);
  assert.equal(session.save.stats.best, ended.score);
  assert.equal(storage.saved().classic.engine.gameOver, true);
  assert.equal(session.place(0, 0, 0), null);
  assert.equal(session.save.stats.games, 1, '结束后重复调用不得重复计局');
  const next = makeSession({ storage, seed: 7 }).session;
  assert.equal(next.save.stats.games, 1);
  assert.equal(next.best(), ended.score);
  assert.equal(next.getEngine('classic').moves, 0);
  assert.equal(next.getEngine('classic').gameOver, false);
  assert.equal(next.save.classic.baseline, ended.score);
});

test('坏存档 / 坏引擎快照 / 旧 daily 存档：保留清洗后的最高分并只重建经典，不抛错', () => {
  const storage = memoryStorage({
    [SAVE_KEY]: JSON.stringify({
      version: 1,
      prefs: { sfx: false, ambience: false, haptics: false, reduceMotion: true },
      stats: { games: 3 },
      classic: { best: 50, baseline: 50, engine: { version: 1, seed: 1, board: [1, 2], pieces: ['unknown'], mode: 'classic' } },
      daily: { date: '2026-12-26', best: 77, engine: { stale: true } },
      activeMode: 'daily',
      levels: { selected: '1-2', records: { '1-1': { stars: 2, cleared: true } }, current: null },
    }),
  });
  const { session } = makeSession({ storage });
  assert.equal(session.activeMode, 'classic');
  assert.equal(session.best(), 50);
  assert.equal(session.getEngine('classic').moves, 0);
  assert.equal(session.save.classic.baseline, 50);
  assert.equal(session.save.levels.selected, '1-2');
  assert.equal(session.save.prefs.reduceMotion, true);
  assert.equal(session.save.prefs.sfx, false);
  const saved = storage.saved();
  assert.equal(saved.activeMode, 'classic');
  assert.equal(saved.daily, undefined);
  assert.equal(saved.classic.engine.board.length, 64);
  assert.equal(saved.levels.records['1-1'].stars, 2);
  const garbage = makeSession({ storage: memoryStorage({ [SAVE_KEY]: '{not-json' }) }).session;
  assert.equal(garbage.getEngine('classic').moves, 0);
});

test('存储写入失败：游戏继续、saved=false，下一次成功时写入最新状态', () => {
  const storage = memoryStorage();
  const { session } = makeSession({ storage });
  storage.setWritable(false);
  const m1 = pickGreedyMove(session.getEngine('classic'));
  const r1 = session.place(m1.slot, m1.row, m1.col);
  assert.ok(r1);
  assert.equal(r1.saved, false);
  assert.equal(r1.newBest, true);
  assert.equal(session.getEngine('classic').moves, 1);
  const m2 = pickGreedyMove(session.getEngine('classic'));
  const r2 = session.place(m2.slot, m2.row, m2.col);
  assert.ok(r2 && r2.saved === false);
  assert.equal(session.getEngine('classic').moves, 2);
  storage.setWritable(true);
  assert.equal(session.onHide(), true);
  assert.equal(storage.saved().classic.engine.moves, 2);
});

test('本地日期跨天只更新 todayKey；经典进度与最高分不重置，事件出口仍容错', () => {
  const clock = movableClock(DAY1);
  const events = [];
  const storage = memoryStorage();
  const { session } = makeSession({ storage, clock: clock.now, onEvent: (event) => events.push(event) });
  const move = pickGreedyMove(session.getEngine('classic'));
  const outcome = session.place(move.slot, move.row, move.col);
  assert.deepEqual(events.map((event) => event.type), ['place']);
  assert.equal(events[0].mode, 'classic');
  assert.equal(events[0].result.scoreAfter, outcome.result.scoreAfter);
  clock.set(DAY2);
  assert.equal(session.checkDate(), true);
  assert.equal(session.todayKey, '2026-12-27');
  assert.equal(session.checkDate(), false);
  assert.equal(session.getEngine('classic').moves, 1);
  assert.equal(session.getEngine('classic').score, outcome.result.scoreAfter);
  assert.equal(session.best(), outcome.result.scoreAfter);
  const noisy = makeSession({ storage: memoryStorage(), seed: 20261226, onEvent: () => { throw new Error('订阅方崩溃'); } }).session;
  const m = pickGreedyMove(noisy.getEngine('classic'));
  assert.ok(noisy.place(m.slot, m.row, m.col).saved);
});
