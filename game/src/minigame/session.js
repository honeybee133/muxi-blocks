import { GameEngine, dailySeedFor, stageIndexFor } from '../core/engine.js';
import { hashSeed } from '../core/rng.js';
import { loadSave, writeSave, TONES } from '../store.js';

export function getToday(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return {
    key: `${y}-${m}-${d}`,
    short: `${date.getMonth() + 1}月${date.getDate()}日`,
    weekday: `周${'日一二三四五六'[date.getDay()]}`,
  };
}

function restoreEngine(snapshot, mode) {
  if (!snapshot) return null;
  try {
    const engine = GameEngine.fromJSON(snapshot);
    if (engine.mode !== mode || engine.gameOver) return null;
    return engine;
  } catch {
    return null;
  }
}

/**
 * 小游戏会话：负责存档、两套棋局、模式切换与落子结算，不接触 Canvas 和 wx。
 * 房间流程/动画由 app.js 管，这里只产出可核对的结果与事件。
 */
export class GameSession {
  constructor({ storage, now = () => new Date(), randomSeed = () => (Date.now() >>> 0) || 1 } = {}) {
    this.storage = storage;
    this.now = now;
    this.randomSeed = randomSeed;
    this.save = loadSave(storage);
    this.engines = { classic: null, daily: null };
    this.activeMode = 'classic';
    this.today = getToday(now());
  }

  init() {
    this.today = getToday(this.now());
    this.activeMode = this.save.activeMode === 'daily' ? 'daily' : 'classic';
    const classic = restoreEngine(this.save.classic.engine, 'classic');
    this.engines.classic = classic || this._freshEngine('classic');

    if (this.save.daily.date !== this.today.key) {
      this.save.daily = { date: this.today.key, best: 0, baseline: 0, engine: null };
    }
    const daily = restoreEngine(this.save.daily.engine, 'daily');
    this.engines.daily = daily || this._freshEngine('daily');
    this.save.daily.date = this.today.key;
    this.persist();
    return this;
  }

  current() {
    return this.engines[this.activeMode];
  }

  get prefs() {
    return this.save.prefs;
  }

  bestFor(mode = this.activeMode) {
    return mode === 'daily' ? this.save.daily.best : this.save.classic.best;
  }

  _freshEngine(mode) {
    if (mode === 'daily') {
      this.save.daily.baseline = this.save.daily.best;
      return new GameEngine({ seed: dailySeedFor(this.today.key), mode: 'daily' });
    }
    this.save.classic.baseline = this.save.classic.best;
    return new GameEngine({ seed: this.randomSeed(), mode: 'classic' });
  }

  persist() {
    try {
      this.save.classic.engine = this.engines.classic ? this.engines.classic.toJSON() : null;
      this.save.daily.engine = this.engines.daily ? this.engines.daily.toJSON() : null;
      this.save.daily.date = this.today.key;
      this.save.activeMode = this.activeMode;
      writeSave(this.save, this.storage);
      return true;
    } catch {
      return false;
    }
  }

  /** 跨日后重置每日棋；返回是否发生了重置 */
  refreshDateIfNeeded() {
    const now = getToday(this.now());
    if (now.key === this.today.key) return false;
    this.today = now;
    this.save.daily = { date: this.today.key, best: 0, baseline: 0, engine: null };
    this.engines.daily = this._freshEngine('daily');
    this.persist();
    return true;
  }

  switchMode(mode) {
    if (mode !== 'classic' && mode !== 'daily') return false;
    if (mode === this.activeMode) {
      if (this.current().gameOver) {
        this.startNewGame(mode);
        return true;
      }
      return false;
    }
    this.persist();
    this.activeMode = mode;
    this.save.activeMode = mode;
    if (mode === 'daily') this.refreshDateIfNeeded();
    if (this.engines[mode].gameOver) {
      this.engines[mode] = this._freshEngine(mode);
    }
    this.persist();
    return true;
  }

  startNewGame(mode = this.activeMode) {
    if (mode === 'daily') this.refreshDateIfNeeded();
    this.engines[mode] = this._freshEngine(mode);
    this.persist();
    return this.engines[mode];
  }

  /**
   * 落子并把结算写进存档。返回的结果带有 H5 界面需要的演出/提示信息。
   * 非法落子返回 null 且不修改任何状态。
   */
  place(pieceIndex, row, col) {
    const eng = this.current();
    if (eng.gameOver) return null;
    const mode = this.activeMode;
    const baseline = mode === 'daily' ? this.save.daily.baseline : this.save.classic.baseline;
    const stageBefore = stageIndexFor(eng.piecesPlaced);
    const result = eng.place(pieceIndex, row, col);
    if (!result) return null;

    if (mode === 'classic') {
      if (result.scoreAfter > this.save.classic.best) this.save.classic.best = result.scoreAfter;
    } else if (result.scoreAfter > this.save.daily.best) {
      this.save.daily.best = result.scoreAfter;
    }

    const newBest = result.scoreAfter > baseline && result.scoreAfter > 0;
    if (result.gameOver) {
      this.save.stats.games += 1;
      this.save.stats.best = Math.max(
        this.save.stats.best,
        result.scoreAfter,
        this.save.classic.best,
      );
      this.save.stats.maxCombo = Math.max(this.save.stats.maxCombo, eng.maxCombo);
      this.save.stats.totalLines += eng.lines;
      this.save.stats.totalPieces += eng.piecesPlaced;
    }
    this.persist();
    return {
      ...result,
      mode,
      baseline,
      newBest,
      fullClear: Boolean(result.allClear),
      stageBefore,
      stageAfter: stageIndexFor(eng.piecesPlaced),
      trayNoAfter: eng.trayNo,
    };
  }

  setPref(key, value) {
    if (!(key in this.save.prefs)) return false;
    this.save.prefs[key] = value;
    this.persist();
    return true;
  }

  toggleMute() {
    const p = this.save.prefs;
    if (p.muted || (!p.sfx && !p.ambience)) {
      p.muted = false;
      if (!p.sfx && !p.ambience) {
        p.sfx = true;
        p.ambience = true;
      }
    } else {
      p.muted = true;
    }
    this.persist();
    return p.muted;
  }

  setTone(tone) {
    if (!TONES.includes(tone)) return false;
    this.save.prefs.tone = tone;
    this.persist();
    return true;
  }

  markHowtoSeen() {
    if (this.save.prefs.seenHowTo) return;
    this.save.prefs.seenHowTo = true;
    this.persist();
  }

  /** 清屏后的随机换色：从当前木色以外的四种里按落子信息确定，便于复盘 */
  nextClearTone(result) {
    const eng = this.current();
    const options = TONES.filter((tone) => tone !== this.save.prefs.tone);
    if (!options.length) return this.save.prefs.tone;
    const h = hashSeed(`${eng.seed}:${result.tileId}:${result.scoreAfter}:clear-tone`);
    return options[h % options.length];
  }
}

export const STAGE_UP_MESSAGES = [
  '',
  '渐入佳境 · 拐角与 T 形开始加入手牌',
  '得心应手 · 更长的木条与大方块陆续登场',
  '全面挑战 · 记得给大块和拐角留空间',
];
