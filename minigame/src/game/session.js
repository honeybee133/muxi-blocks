/**
 * 回合会话控制器（M2）：按当前共享 store / core 的经典模式模型管理引擎生命周期、
 * 自动存档、恢复、坏档回退、统计与语义事件。共享 store 已下线每日模式；这里不保留第二套
 * 规则或旧 daily 存档字段，经典进度外仅透传 levels 进度（闯关 UI 后续接入）。
 * 只依赖注入的 storage / clock / randomSeed，不接触 wx、Canvas 或 DOM。
 */
import { GameEngine } from '../../../game/src/core/engine.js';
import { loadSave, writeSave } from '../../../game/src/store.js';

export const SUPPORTED_MODES = Object.freeze(['classic']);

/** 本地日期键；会话只用于记录今天日期（不再驱动任何每日重置逻辑）。 */
export function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function defaultRandomSeed() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const values = new Uint32Array(1);
      crypto.getRandomValues(values);
      if (values[0]) return values[0];
    }
  } catch {
    // 忽略并回退随机数
  }
  return ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1;
}

export class GameSession {
  constructor({ storage, clock = () => new Date(), randomSeed = defaultRandomSeed, onEvent = null } = {}) {
    if (!storage) throw new Error('GameSession 需要注入 storage');
    this.storage = storage;
    this.clock = typeof clock === 'function' ? clock : () => new Date();
    this.randomSeed = typeof randomSeed === 'function' ? randomSeed : defaultRandomSeed;
    this.onEvent = typeof onEvent === 'function' ? onEvent : null;
    this.save = null;
    this.todayKey = '';
    this.activeMode = 'classic';
    this.engines = { classic: null };
  }

  _notify(event) {
    if (!this.onEvent) return;
    try {
      this.onEvent(event);
    } catch (error) {
      console.warn('[木息] 会话事件订阅方异常', error);
    }
  }

  /** 读取清洗后的存档并恢复经典引擎；损坏或已结束的快照只重置经典局，最高分保留。 */
  init() {
    this.save = loadSave(this.storage);
    this.todayKey = localDateKey(this.clock());
    this.activeMode = 'classic';
    this.engines = { classic: null };
    const classic = this._restore(this.save.classic && this.save.classic.engine);
    if (classic) this.engines.classic = classic;
    else this._newFor(false);
    this.save.activeMode = 'classic';
    this.persist();
    return this;
  }

  _restore(snapshot) {
    if (!snapshot) return null;
    try {
      const engine = GameEngine.fromJSON(snapshot);
      if (engine.mode !== 'classic' || engine.gameOver) return null;
      return engine;
    } catch {
      return null;
    }
  }

  _newFor(persist) {
    this.save.classic.baseline = Number.isFinite(this.save.classic.best) ? this.save.classic.best : 0;
    const engine = new GameEngine({ seed: this.randomSeed() });
    this.engines.classic = engine;
    if (persist) this.persist();
    return engine;
  }

  newGame(mode = 'classic', { persist = true } = {}) {
    if (mode !== 'classic') return null;
    return this._newFor(persist);
  }

  getEngine(mode = 'classic') {
    return mode === 'classic' ? this.engines.classic : null;
  }

  best(mode = 'classic') {
    return mode === 'classic' && this.save ? this.save.classic.best : 0;
  }

  switchMode(mode) {
    return mode === 'classic' && this.activeMode === 'classic' ? false : false;
  }

  /** 提交一步落子：规则引擎同步结算后刷新最高分 / 统计并立即尝试存档。 */
  place(slot, row, col) {
    if (!this.save) return null;
    const engine = this.engines.classic;
    if (!engine || engine.gameOver) return null;
    const result = engine.place(slot, row, col);
    if (!result) return null;
    const record = this.save.classic;
    const baseline = record.baseline;
    if (result.scoreAfter > record.best) record.best = result.scoreAfter;
    if (result.gameOver) {
      const stats = this.save.stats;
      stats.games += 1;
      stats.best = Math.max(stats.best, result.scoreAfter, record.best);
      stats.maxCombo = Math.max(stats.maxCombo, engine.maxCombo);
      stats.totalLines += engine.lines;
      stats.totalPieces += engine.piecesPlaced;
    }
    const saved = this.persist();
    const outcome = {
      mode: 'classic',
      result,
      saved,
      newBest: result.scoreAfter > baseline,
      baseline,
      best: record.best,
    };
    this._notify({ type: 'place', mode: 'classic', result, saved, newBest: outcome.newBest });
    if (result.gameOver) this._notify({ type: 'gameover', mode: 'classic', result, saved });
    return outcome;
  }

  persist() {
    if (!this.save) return false;
    try {
      this.save.classic.engine = this.engines.classic ? this.engines.classic.toJSON() : null;
      this.save.activeMode = 'classic';
      return writeSave(this.save, this.storage);
    } catch (error) {
      console.warn('[木息] 会话存档失败', error);
      return false;
    }
  }

  checkDate() {
    if (!this.save) return false;
    const key = localDateKey(this.clock());
    if (key === this.todayKey) return false;
    this.todayKey = key;
    return true;
  }

  onHide() {
    return this.persist();
  }

  onShow() {
    return this.checkDate();
  }
}
