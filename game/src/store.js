/**
 * 本地存档：设置、统计、经典与每日两个模式的棋局快照。
 * 所有读写都做了容错，坏存档不会阻止游戏启动。
 */
export const SAVE_KEY = 'muxi-blocks.save.v1';
export const TONES = ['honey', 'amber', 'cherry', 'plum', 'moss'];

export function defaultPrefs() {
  return {
    muted: false,
    sfx: true,
    ambience: true,
    haptics: true,
    reduceMotion: false,
    tone: 'honey',
    seenHowTo: false,
  };
}

export function defaultSave() {
  return {
    version: 1,
    prefs: defaultPrefs(),
    stats: { best: 0, games: 0, maxCombo: 0, totalLines: 0, totalPieces: 0 },
    classic: { best: 0, baseline: 0, engine: null },
    daily: { date: '', best: 0, baseline: 0, engine: null },
    activeMode: 'classic',
  };
}

function toNonNegInt(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function sanitizePrefs(raw = {}) {
  const base = defaultPrefs();
  return {
    muted: typeof raw.muted === 'boolean' ? raw.muted : base.muted,
    sfx: typeof raw.sfx === 'boolean' ? raw.sfx : base.sfx,
    ambience: typeof raw.ambience === 'boolean' ? raw.ambience : base.ambience,
    haptics: typeof raw.haptics === 'boolean' ? raw.haptics : base.haptics,
    reduceMotion: typeof raw.reduceMotion === 'boolean' ? raw.reduceMotion : base.reduceMotion,
    tone: TONES.includes(raw.tone) ? raw.tone : base.tone,
    seenHowTo: typeof raw.seenHowTo === 'boolean' ? raw.seenHowTo : base.seenHowTo,
  };
}

/** 将任意输入整理为完整存档结构，不抛错。 */
export function sanitizeSave(raw) {
  const base = defaultSave();
  if (!raw || typeof raw !== 'object') return base;
  const prefs = sanitizePrefs(raw.prefs);
  const statsIn = raw.stats && typeof raw.stats === 'object' ? raw.stats : {};
  const classicIn = raw.classic && typeof raw.classic === 'object' ? raw.classic : {};
  const dailyIn = raw.daily && typeof raw.daily === 'object' ? raw.daily : {};
  const stats = {
    best: toNonNegInt(statsIn.best),
    games: toNonNegInt(statsIn.games),
    maxCombo: toNonNegInt(statsIn.maxCombo),
    totalLines: toNonNegInt(statsIn.totalLines),
    totalPieces: toNonNegInt(statsIn.totalPieces),
  };
  const classicBest = toNonNegInt(classicIn.best);
  const classicBaseline = toNonNegInt(classicIn.baseline, classicBest);
  const dailyBest = toNonNegInt(dailyIn.best);
  const dailyBaseline = toNonNegInt(dailyIn.baseline, dailyBest);
  stats.best = Math.max(stats.best, classicBest);
  return {
    version: 1,
    prefs,
    stats,
    classic: {
      best: classicBest,
      baseline: classicBaseline,
      engine: classicIn.engine && typeof classicIn.engine === 'object' ? classicIn.engine : null,
    },
    daily: {
      date: typeof dailyIn.date === 'string' ? dailyIn.date : '',
      best: dailyBest,
      baseline: dailyBaseline,
      engine: dailyIn.engine && typeof dailyIn.engine === 'object' ? dailyIn.engine : null,
    },
    activeMode: raw.activeMode === 'daily' ? 'daily' : 'classic',
  };
}

export function loadSave(storage = globalThis.localStorage) {
  try {
    const text = storage.getItem(SAVE_KEY);
    if (!text) return defaultSave();
    return sanitizeSave(JSON.parse(text));
  } catch {
    return defaultSave();
  }
}

export function writeSave(save, storage = globalThis.localStorage) {
  try {
    storage.setItem(SAVE_KEY, JSON.stringify(save));
    return true;
  } catch {
    return false;
  }
}

export function clearSave(storage = globalThis.localStorage) {
  try {
    storage.removeItem(SAVE_KEY);
    return true;
  } catch {
    return false;
  }
}
