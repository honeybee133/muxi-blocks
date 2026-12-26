import { describe, it, expect } from 'vitest';
import {
  SAVE_KEY,
  TONES,
  defaultPrefs,
  defaultSave,
  defaultLevels,
  sanitizeSave,
  loadSave,
  writeSave,
  clearSave,
} from '../src/store.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map),
  };
}

describe('本地存档 store', () => {
  it('空存储返回完整默认存档', () => {
    const s = loadSave(memoryStorage());
    expect(s.version).toBe(1);
    expect(s.prefs).toEqual(defaultPrefs());
    expect(s.stats).toEqual({ best: 0, games: 0, maxCombo: 0, totalLines: 0, totalPieces: 0 });
    expect(s.classic).toMatchObject({ best: 0, baseline: 0, engine: null });
    expect(s.daily).toMatchObject({ date: '', best: 0, baseline: 0, engine: null });
    expect(s.levels).toEqual(defaultLevels());
    expect(s.levels).toEqual({ selected: '1-1', records: {}, current: null });
    expect(s.activeMode).toBe('classic');
  });

  it('旧存档缺少 levels 字段时自动补默认值并保留经典/每日进度', () => {
    const old = {
      version: 1,
      prefs: { tone: 'moss', seenHowTo: true },
      stats: { best: 321, games: 4, maxCombo: 5, totalLines: 12, totalPieces: 30 },
      classic: { best: 321, baseline: 200, engine: { version: 1, fake: true } },
      daily: { date: '2026-12-26', best: 99, baseline: 80, engine: { version: 1, daily: true } },
      activeMode: 'daily',
    };
    const s = sanitizeSave(old);
    expect(s.levels).toEqual({ selected: '1-1', records: {}, current: null });
    expect(s.classic.best).toBe(321);
    expect(s.daily.best).toBe(99);
    expect(s.activeMode).toBe('daily');
  });

  it('levels 存档保留最佳星级、通关标记、最近选关与运行快照，并清洗损坏内容', () => {
    const current = {
      version: 1,
      levelId: '1-2',
      board: new Array(64).fill(0),
      pieces: ['sq2', null, 'v3'],
      trayIndex: 0,
      nextTileId: 3,
      score: 12,
      combo: 1,
      maxCombo: 2,
      lines: 1,
      singleMax: 1,
      piecesPlaced: 1,
      moves: 1,
      openingClaimed: true,
      targetsCleared: [],
      status: 'playing',
      failReason: null,
      stars: 0,
    };
    const s = sanitizeSave({
      activeMode: 'levels',
      levels: {
        selected: '1-2',
        records: {
          '1-1': { stars: 3, cleared: true },
          '1-2': { stars: 9, cleared: true },
          '1-3': { stars: 'x', cleared: true },
          '2-6': { stars: 0, cleared: false },
          '9-9': { stars: 3, cleared: true },
          broken: 'nope',
        },
        current,
      },
    });
    expect(s.activeMode).toBe('levels');
    expect(s.levels.selected).toBe('1-2');
    expect(s.levels.records).toEqual({
      '1-1': { stars: 3, cleared: true },
      '1-2': { stars: 3, cleared: true },
      '1-3': { stars: 1, cleared: true },
    });
    expect(s.levels.current).toEqual(current);

    const bad = sanitizeSave({
      levels: {
        selected: 'unknown',
        records: 'bad',
        current: { levelId: '1-1', board: [], pieces: ['h3'] },
      },
    });
    expect(bad.levels).toEqual({ selected: '1-1', records: {}, current: null });
  });

  it('闯关存档读写往返保持数据', () => {
    const storage = memoryStorage();
    const save = defaultSave();
    save.activeMode = 'levels';
    save.levels.selected = '2-1';
    save.levels.records['1-1'] = { stars: 3, cleared: true };
    save.levels.records['1-2'] = { stars: 2, cleared: true };
    expect(writeSave(save, storage)).toBe(true);
    expect(loadSave(storage)).toEqual(save);
  });

  it('读写往返保持数据，并写入约定的键名', () => {
    const storage = memoryStorage();
    const save = defaultSave();
    save.prefs.tone = 'moss';
    save.classic.best = 1234;
    save.classic.baseline = 1000;
    save.classic.engine = { version: 1, fake: true };
    save.stats.best = 1234;
    expect(writeSave(save, storage)).toBe(true);
    expect(storage.dump()[SAVE_KEY]).toBeTypeOf('string');
    expect(loadSave(storage)).toEqual(save);
  });

  it('损坏的 JSON 或非对象内容不会抛错，回退到默认值', () => {
    expect(loadSave(memoryStorage({ [SAVE_KEY]: '{broken json' }))).toEqual(defaultSave());
    expect(loadSave(memoryStorage({ [SAVE_KEY]: 'null' }))).toEqual(defaultSave());
    expect(loadSave(memoryStorage({ [SAVE_KEY]: '42' }))).toEqual(defaultSave());
    const throwing = {
      getItem() {
        throw new Error('blocked');
      },
    };
    expect(loadSave(throwing)).toEqual(defaultSave());
  });

  it('sanitizeSave 清洗类型、负数和未知主题', () => {
    const raw = {
      version: 99,
      activeMode: 'weird',
      prefs: { muted: 'yes', sfx: false, tone: 'neon', seenHowTo: true, haptics: false },
      stats: { best: -5, games: '7', totalLines: 3.9, totalPieces: Infinity },
      classic: { best: '120', engine: 'nope' },
      daily: { date: 123, best: 300, baseline: 200, engine: { version: 1 } },
    };
    const s = sanitizeSave(raw);
    expect(s.prefs.muted).toBe(false);
    expect(s.prefs.sfx).toBe(false);
    expect(s.prefs.tone).toBe('honey');
    expect(s.prefs.seenHowTo).toBe(true);
    expect(s.prefs.haptics).toBe(false);
    expect(s.stats).toEqual({ best: 120, games: 7, maxCombo: 0, totalLines: 3, totalPieces: 0 });
    expect(s.classic.best).toBe(120);
    expect(s.classic.baseline).toBe(120);
    expect(s.classic.engine).toBe(null);
    expect(s.daily.date).toBe('');
    expect(s.daily.best).toBe(300);
    expect(s.daily.baseline).toBe(200);
    expect(s.daily.engine).toEqual({ version: 1 });
    expect(s.activeMode).toBe('classic');
  });

  it('所有支持的主题都会保留', () => {
    for (const tone of TONES) {
      expect(sanitizeSave({ prefs: { tone } }).prefs.tone).toBe(tone);
    }
  });

  it('存储空间不足时写入返回 false 而不是抛错', () => {
    const full = {
      getItem: () => null,
      setItem() {
        throw new Error('QuotaExceededError');
      },
      removeItem() {},
    };
    expect(writeSave(defaultSave(), full)).toBe(false);
    expect(clearSave(full)).toBe(true);
  });
});
