/**
 * 木息方块 · 主流程
 * 负责：界面渲染、拖放与点选输入、消除演出、声音、存档和弹层。
 */
import './styles.css';
import {
  GameEngine,
  BOARD_SIZE,
  SHAPE_BY_ID,
  canPlace,
  fullRowsAndCols,
  OPENING_BONUS,
  stageIndexFor,
  findNearestPlacement,
  SNAP_TOLERANCE_CELLS,
} from './core/engine.js';
import {
  LEVELS,
  LEVEL_BY_ID,
  LEVEL_COUNT,
  DEFAULT_LEVEL_ID,
  CHAPTER_TITLES,
  goalSummary,
  goalShortSummary,
  formatGoalProgress,
} from './core/levels.js';
import { LevelEngine } from './core/level-engine.js';
import { ENDING_FADE_MS, ENDING_PANEL_DELAY_MS, endingKindFor } from './core/ending-rules.js';
import { loadSave, writeSave, TONES } from './store.js';
import { hashSeed } from './core/rng.js';
import { SoundEngine } from './ui/audio.js';
import { FxLayer } from './ui/effects.js';

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */
const $ = (sel, root = document) => root.querySelector(sel);
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fmt = (n) => String(Math.round(Number(n) || 0));

const STAGE_UP_MESSAGES = [
  '',
  '渐入佳境 · 拐角与 T 形开始加入手牌',
  '得心应手 · 长条、长方与 3×3 大块陆续登场',
  '全面挑战 · 记得给大块和拐角留空间',
];
const TONE_LABELS = Object.freeze({
  honey: '蜜蜡',
  amber: '琥珀',
  cherry: '樱桃',
  plum: '紫檀',
  moss: '青苔',
});
/** 触屏/触控笔拿起时，木块底边与手指保持的棋盘行距（格） */
const TOUCH_PICKUP_GAP_CELLS = 1.4;
/** 无空间可下后留给玩家拿起剩余木块的缓冲时间（毫秒）。 */
const NO_SPACE_GRACE_MS = 1500;

function randomSeed() {
  try {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return a[0] || 1;
  } catch {
    return (Math.random() * 0xffffffff) >>> 0 || 1;
  }
}

/* ------------------------------------------------------------------ */
/* DOM 引用                                                            */
/* ------------------------------------------------------------------ */
const dom = {
  html: document.documentElement,
  body: document.body,
  boardWrap: $('#board-frame').parentElement,
  boardFrame: $('#board-frame'),
  board: $('#board'),
  fxLayer: $('#fx-layer'),
  fxCanvas: $('#fx-canvas'),
  fxText: $('#fx-text'),
  tray: $('#tray'),
  score: $('#score'),
  hudScoreLabel: $('#hud-score-label'),
  best: $('#best'),
  bestLabel: $('#best-label'),
  bestUnit: $('#best-unit'),
  hudComboLabel: $('#hud-combo-label'),
  combo: $('#combo'),
  comboCard: $('#combo-card'),
  comboMult: $('#combo-mult'),
  modeNote: $('#mode-note'),
  tabClassic: $('#tab-classic'),
  tabLevels: $('#tab-levels'),
  btnSound: $('#btn-sound'),
  btnMenu: $('#btn-menu'),
  hintText: $('#hint-text'),
  srLive: $('#sr-live'),
  howto: $('#howto'),
  menu: $('#menu'),
  gameover: $('#gameover'),
  confirm: $('#confirm'),
  toast: $('#toast'),
  btnHowtoStart: $('#btn-howto-start'),
  btnShowHowto: $('#btn-show-howto'),
  btnRestart: $('#btn-restart'),
  btnConfirmOk: $('#btn-confirm-ok'),
  btnConfirmCancel: $('#btn-confirm-cancel'),
  btnAgain: $('#btn-again'),
  btnShare: $('#btn-share'),
  btnResultMenu: $('#btn-result-menu'),
  prefSfx: $('#pref-sfx'),
  prefAmbience: $('#pref-ambience'),
  prefHaptics: $('#pref-haptics'),
  prefMotion: $('#pref-motion'),
  toneGrid: $('#tone-grid'),
  statBest: $('#stat-best'),
  statGames: $('#stat-games'),
  statCombo: $('#stat-combo'),
  statLines: $('#stat-lines'),
  resultMedal: $('#result-medal'),
  resultEyebrow: $('#result-eyebrow'),
  resultTitle: $('#result-title'),
  resultScore: $('#result-score'),
  newBest: $('#new-best'),
  resultSub: $('#result-sub'),
  resultLines: $('#result-lines'),
  resultCombo: $('#result-combo'),
  resultPieces: $('#result-pieces'),
  resultQuote: $('#result-quote'),
  levels: $('#levels'),
  levelsSummary: $('#levels-summary'),
  levelMap: $('#level-map'),
  btnLevelsClassic: $('#btn-levels-classic'),
  levelResult: $('#level-result'),
  levelResultEyebrow: $('#level-result-eyebrow'),
  levelResultTitle: $('#level-result-title'),
  levelResultStars: $('#level-result-stars'),
  levelResultBadge: $('#level-result-badge'),
  levelResultSub: $('#level-result-sub'),
  levelResultScore: $('#level-result-score'),
  levelResultMoves: $('#level-result-moves'),
  levelResultCombo: $('#level-result-combo'),
  levelResultQuote: $('#level-result-quote'),
  btnLevelNext: $('#btn-level-next'),
  btnLevelRetry: $('#btn-level-retry'),
  btnLevelSelect: $('#btn-level-select'),
  btnLevelResultClassic: $('#btn-level-result-classic'),
};

const traySlots = [...document.querySelectorAll('.tray-slot')].sort(
  (a, b) => Number(a.dataset.slot) - Number(b.dataset.slot),
);
const cellEls = [];

/* ------------------------------------------------------------------ */
/* 运行时状态                                                          */
/* ------------------------------------------------------------------ */
const save = loadSave();
const sound = new SoundEngine();
const reduceMedia =
  typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

let engines = { classic: null, levels: null };
let activeMode = save.activeMode === 'levels' ? 'levels' : 'classic';
let selectedLevelId = LEVEL_BY_ID[save.levels.selected] ? save.levels.selected : DEFAULT_LEVEL_ID;
let levelOutcome = null;
let locked = false;
let selectedSlot = null;
let drag = null;
let preview = null;
let suppressClickUntil = 0;
let hudScore = 0;
let scoreTweenToken = 0;
let hintTimer = 0;
let toastTimer = 0;
let boardFxTimer = 0;
let fx = null;
let resizeRaf = 0;
let boardGeometryCache = null;
let dragRaf = 0;
let pendingDragPoint = null;
let endingToken = 0;
let endingTimer = 0;
let endingResolve = null;
let endingPending = false;
let endingGrace = null;
const overlayStack = [];
const overlayMeta = new Map();
const overlayEls = {};

const current = () => engines[activeMode];

function isReduced() {
  return Boolean(save.prefs.reduceMotion || reduceMedia.matches);
}

/* ------------------------------------------------------------------ */
/* 终局渐暗                                                            */
/* ------------------------------------------------------------------ */
function clearEndingVisuals() {
  dom.body.classList.remove('is-ending');
  delete dom.body.dataset.endingKind;
  dom.body.style.removeProperty('--ending-fade-ms');
}

/** 取消尚未完成的结束过渡；已经变成 false 的等待结果不会再打开结算。 */
function cancelEndingTransition() {
  endingToken += 1;
  endingPending = false;
  if (endingTimer) {
    clearTimeout(endingTimer);
    endingTimer = 0;
  }
  if (endingResolve) {
    const resolve = endingResolve;
    endingResolve = null;
    resolve(false);
  }
  if (endingGrace) {
    clearTimeout(endingGrace.timer);
    const grace = endingGrace;
    endingGrace = null;
    grace.resolve(false);
  }
  clearEndingVisuals();
}

/** 结束缓冲结束：恢复普通锁定，随后由调用方开始 3 秒渐暗。 */
function finishNoSpaceGrace(grace) {
  if (!grace || endingGrace !== grace) return;
  clearTimeout(grace.timer);
  endingGrace = null;
  setInteractionLocked(true);
  grace.resolve(true);
}

/**
 * 无空间可下后不立即变暗：先开放托盘 1.5 秒，玩家可以拿起剩余木块查看。
 * 在窗口内开始拿起会暂停结束，松手后才开始渐暗；若拖放悬停超时，也不会在手中结束。
 */
function waitForNoSpaceGrace() {
  cancelEndingTransition();
  return new Promise((resolve) => {
    const grace = {
      timer: 0,
      resolve,
      deadline: performance.now() + NO_SPACE_GRACE_MS,
      holding: false,
      pointerId: null,
    };
    endingGrace = grace;
    endingPending = true;
    const state = current();
    // 棋盘仍锁着（已无合法落点），只把剩余的托盘木块设为可拖动。
    traySlots.forEach((slot, index) => {
      slot.disabled = !state.pieces[index];
    });
    setHint('没有空位了 · 可拿起剩余木块查看，松手后结束');
    grace.timer = window.setTimeout(() => {
      grace.timer = 0;
      if (!grace.holding) finishNoSpaceGrace(grace);
    }, NO_SPACE_GRACE_MS);
  });
}

/** 记下拿起剩余木块的动作；结束窗口内到达的按下都算“还拿着”。 */
function holdNoSpaceGrace(pointerId) {
  if (!endingGrace) return;
  endingGrace.holding = true;
  endingGrace.pointerId = pointerId;
}

/** 松手：真正拖动过就立刻开始渐暗；只是轻点则让原来的 1.5 秒窗口继续。 */
function releaseNoSpaceGrace(pointerId, dragged) {
  const grace = endingGrace;
  if (!grace || grace.pointerId !== pointerId) return;
  grace.holding = false;
  grace.pointerId = null;
  if (dragged) {
    finishNoSpaceGrace(grace);
    return;
  }
  const remaining = grace.deadline - performance.now();
  if (remaining <= 0) {
    finishNoSpaceGrace(grace);
  } else {
    clearTimeout(grace.timer);
    grace.timer = window.setTimeout(() => {
      grace.timer = 0;
      if (!grace.holding) finishNoSpaceGrace(grace);
    }, remaining);
  }
}

/**
 * 开始一次不可被普通操作打断的结束过渡。
 * 暗幕时长同时交给 CSS 变量和等待计时器，避免视觉与结算时机不一致。
 */
function beginEndingTransition(kind) {
  cancelEndingTransition();
  const token = endingToken;
  const fadeMs = ENDING_FADE_MS[kind] ?? ENDING_FADE_MS.moves;
  // 减少动态时，短过渡仍按原行为迅速结束；无空间渐暗承担“看清最后盘面”的功能，保留 3 秒。
  const delayMs =
    kind === 'no-space' ? ENDING_PANEL_DELAY_MS['no-space'] : isReduced() ? 120 : ENDING_PANEL_DELAY_MS.moves;
  endingPending = true;
  dom.body.dataset.endingKind = kind;
  dom.body.style.setProperty('--ending-fade-ms', `${fadeMs}ms`);
  dom.body.classList.add('is-ending');
  return new Promise((resolve) => {
    endingResolve = resolve;
    endingTimer = window.setTimeout(() => {
      endingTimer = 0;
      endingResolve = null;
      endingPending = false;
      resolve(token === endingToken && dom.body.classList.contains('is-ending'));
    }, delayMs);
  });
}

/* ------------------------------------------------------------------ */
/* 引擎初始化与存档                                                    */
/* ------------------------------------------------------------------ */
function tryRestore(snapshot) {
  if (!snapshot) return null;
  try {
    const e = GameEngine.fromJSON(snapshot);
    if (e.mode !== 'classic' || e.gameOver) return null;
    return e;
  } catch {
    return null;
  }
}

function newClassicEngine() {
  return new GameEngine({ seed: randomSeed(), mode: 'classic' });
}

function tryRestoreLevel(snapshot, levelId) {
  if (!snapshot) return null;
  try {
    const engine = LevelEngine.fromJSON(snapshot);
    if (engine.levelId !== levelId || engine.status !== 'playing') return null;
    return engine;
  } catch {
    return null;
  }
}

function initLevels() {
  const selected = LEVEL_BY_ID[save.levels.selected] ? save.levels.selected : DEFAULT_LEVEL_ID;
  selectedLevelId = selected;
  const restored = tryRestoreLevel(save.levels.current, selected);
  engines.levels = restored || new LevelEngine(selected);
  if (!restored) save.levels.current = null;
}

/** 开一局新的经典棋，并把“本局开始前的最高分”记为门槛，供结算判断新纪录 */
function freshClassicEngine() {
  save.classic.baseline = save.classic.best;
  return newClassicEngine();
}

function initEngines() {
  const classic = tryRestore(save.classic.engine);
  engines.classic = classic || freshClassicEngine();

  initLevels();
  activeMode = save.activeMode === 'levels' ? 'levels' : 'classic';
  hudScore = current().score;
}

function persist() {
  try {
    save.classic.engine = engines.classic ? engines.classic.toJSON() : null;
    if (engines.levels) {
      save.levels.selected = selectedLevelId;
      save.levels.current = engines.levels.status === 'playing' ? engines.levels.toJSON() : null;
    }
    save.activeMode = activeMode;
    writeSave(save);
  } catch (err) {
    console.warn('[木息] 保存失败', err);
  }
}

/* ------------------------------------------------------------------ */
/* 偏好设置                                                            */
/* ------------------------------------------------------------------ */
function audioPrefs() {
  return { muted: save.prefs.muted, sfx: save.prefs.sfx, ambience: save.prefs.ambience };
}

function audioIconMuted() {
  return save.prefs.muted || (!save.prefs.sfx && !save.prefs.ambience);
}

function ensureAudio() {
  sound.setPrefs(audioPrefs());
  sound.unlock();
}

function syncPrefsUi() {
  dom.html.dataset.tone = save.prefs.tone;
  dom.html.dataset.motion = isReduced() ? 'reduced' : 'full';
  dom.prefSfx.checked = save.prefs.sfx;
  dom.prefAmbience.checked = save.prefs.ambience;
  dom.prefHaptics.checked = save.prefs.haptics;
  dom.prefMotion.checked = save.prefs.reduceMotion;
  const muted = audioIconMuted();
  dom.btnSound.classList.toggle('is-muted', muted);
  dom.btnSound.setAttribute('aria-pressed', String(!muted));
  dom.btnSound.setAttribute('aria-label', muted ? '打开声音' : '关闭声音');
  dom.toneGrid.querySelectorAll('.tone-swatch').forEach((btn) => {
    const active = btn.dataset.tone === save.prefs.tone;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', String(active));
  });
}

function applyPrefs({ palette = false } = {}) {
  sound.setPrefs(audioPrefs());
  syncPrefsUi();
  if (fx) {
    fx.setReduced(isReduced());
    if (palette) fx.updatePalette();
  }
}

/** 清屏后的随机换色：从当前木色以外的 4 种里选，种子/落子决定，便于复盘与截图复现 */
function nextClearTone(eng, result) {
  const options = TONES.filter((tone) => tone !== save.prefs.tone);
  if (!options.length) return save.prefs.tone;
  const h = hashSeed(`${eng.seed}:${result.tileId}:${result.scoreAfter}:clear-tone`);
  return options[h % options.length];
}

function switchClearTone(tone) {
  if (!tone || tone === save.prefs.tone) return;
  save.prefs.tone = tone;
  // 先换 CSS 木色/托盘；粒子调色板需 getComputedStyle，延后到清屏后的小段空闲，
  // 当前爆发保留旧木色粒子，后续特效使用新色。
  applyPrefs();
  window.setTimeout(() => {
    if (fx) fx.updatePalette();
  }, 360);
}

function toneLabel(tone) {
  return TONE_LABELS[tone] || tone;
}

function vibrate(pattern) {
  if (!save.prefs.haptics) return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    /* noop */
  }
}

/* ------------------------------------------------------------------ */
/* 棋盘与方块的基础绘制                                                */
/* ------------------------------------------------------------------ */
function buildBoard() {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < BOARD_SIZE * BOARD_SIZE; i += 1) {
    const cell = document.createElement('div');
    cell.className = 'cell';
    cell.dataset.index = String(i);
    cell.setAttribute('aria-hidden', 'true');
    cellEls.push(cell);
    frag.appendChild(cell);
  }
  dom.board.appendChild(frag);
}

function createTileEl(tileId) {
  const el = document.createElement('div');
  el.className = 'tile';
  el.dataset.id = String(tileId);
  el.dataset.v = String(tileId % 3);
  return el;
}

function createPieceEl(shape) {
  const piece = document.createElement('div');
  piece.className = 'piece';
  piece.dataset.shapeId = shape.id;
  piece.style.setProperty('--w', String(shape.w));
  piece.style.setProperty('--h', String(shape.h));
  for (const [r, c] of shape.cells) {
    const cell = document.createElement('div');
    cell.className = 'piece-cell';
    cell.style.setProperty('--r', String(r));
    cell.style.setProperty('--c', String(c));
    cell.dataset.v = String((r * 3 + c) % 3);
    piece.appendChild(cell);
  }
  return piece;
}

function measureBoardGeometry() {
  const a = cellEls[0].getBoundingClientRect();
  const b = cellEls[1].getBoundingClientRect();
  const c = cellEls[8].getBoundingClientRect();
  const h = cellEls[7].getBoundingClientRect();
  const bottom = cellEls[56].getBoundingClientRect();
  return {
    cell: a.width,
    cellH: a.height,
    pitchX: b.left - a.left,
    pitchY: c.top - a.top,
    gap: Math.max(0, b.left - a.left - a.width),
    left: a.left,
    top: a.top,
    right: h.right,
    bottom: bottom.bottom,
  };
}

/** 棋盘几何只在尺寸/字体布局变化时更新；拿起、拖动预览与释放不再反复读取布局 */
function boardGeometry() {
  if (!boardGeometryCache || !boardGeometryCache.cell) boardGeometryCache = measureBoardGeometry();
  return boardGeometryCache;
}

function invalidateBoardGeometry() {
  boardGeometryCache = null;
  if (fx) fx.syncLayout();
}

function computeTraySize(slot, shape) {
  const slotRect = slot.getBoundingClientRect();
  const cs = getComputedStyle(slot);
  const padX = (parseFloat(cs.paddingLeft) || 5) + (parseFloat(cs.paddingRight) || 5);
  const padY = (parseFloat(cs.paddingTop) || 5) + (parseFloat(cs.paddingBottom) || 5);
  const innerW = Math.max(24, slotRect.width - padX - 4);
  const innerH = Math.max(24, slotRect.height - padY - 2);
  const cell = boardGeometry().cell || 38;
  const base = clamp(cell * 0.66, 17, 33);
  let gap = Math.max(2, Math.round(base * 0.11));
  let mini = base;
  for (let i = 0; i < 2; i += 1) {
    mini = Math.min(
      base,
      (innerW - (shape.w - 1) * gap) / shape.w,
      (innerH - (shape.h - 1) * gap) / shape.h,
    );
    gap = Math.max(1.5, Math.round(mini * 0.11 * 10) / 10);
  }
  return { mini: Math.max(8, Math.floor(mini * 10) / 10), gap };
}

function renderBoard() {
  const state = current();
  for (let i = 0; i < cellEls.length; i += 1) {
    const cell = cellEls[i];
    cell.classList.remove('preview', 'line-preview', 'is-assisted', 'is-clearing', 'is-empty-flash', 'is-target');
    const val = state.board[i];
    const child = cell.firstElementChild;
    if (!val) {
      if (child) cell.replaceChildren();
      continue;
    }
    if (!child || !child.classList.contains('tile') || child.dataset.id !== String(val)) {
      cell.replaceChildren(createTileEl(val));
    } else {
      child.classList.remove('is-new', 'is-crushing', 'is-vanishing');
      child.style.removeProperty('--d');
    }
    if (activeMode === 'levels' && state.isActiveTarget?.(i)) cell.classList.add('is-target');
  }
}

function renderTray({ entrance = false, relayout = false } = {}) {
  const state = current();
  traySlots.forEach((slot, i) => {
    const shapeId = state.pieces[i];
    slot.classList.remove('is-dragging');
    slot.classList.toggle('has-piece', Boolean(shapeId));
    slot.classList.toggle('is-selected', Boolean(shapeId) && selectedSlot === i);
    slot.disabled = locked || !shapeId;
    if (!shapeId) {
      if (slot.firstChild) slot.replaceChildren();
      slot.setAttribute('aria-label', `第 ${i + 1} 个位置，空`);
      slot.removeAttribute('title');
      return;
    }
    const shape = SHAPE_BY_ID[shapeId];
    let piece = slot.querySelector('.piece');
    // 普通落子后只重建真正变化的槽位：未被用掉的木块不再每次重新建 DOM/动画
    const needsNew = !piece || piece.dataset.shapeId !== shape.id || entrance || relayout;
    if (needsNew) {
      piece = createPieceEl(shape);
      slot.replaceChildren(piece);
      const { mini, gap } = computeTraySize(slot, shape);
      piece.style.setProperty('--mini', `${mini}px`);
      piece.style.setProperty('--gap', `${gap}px`);
      if (entrance) {
        piece.style.setProperty('--slot', String(i));
        piece.classList.add('is-entering');
      }
    }
    piece.classList.toggle('is-selected', selectedSlot === i && !locked);
    slot.setAttribute('aria-label', `${shape.label}，共 ${shape.area} 格${i === 0 ? '' : `，第 ${i + 1} 块`}`);
    slot.title = `${shape.label} · ${shape.area} 格`;
  });
}

function updateSelectionUi() {
  const state = current();
  traySlots.forEach((slot, i) => {
    const active = Boolean(state.pieces[i]) && selectedSlot === i && !locked;
    slot.classList.toggle('is-selected', active);
    slot.querySelector('.piece')?.classList.toggle('is-selected', active);
  });
}

function storedBest(mode = activeMode) {
  return mode === 'classic' ? save.classic.best : 0;
}

/* ------------------------------------------------------------------ */
/* 分数与连击的显示                                                    */
/* ------------------------------------------------------------------ */
function paintScore(value) {
  hudScore = value;
  const text = fmt(value);
  dom.score.textContent = text;
  dom.score.classList.toggle('is-long', text.length >= 6);
}

function cancelScoreTween() {
  scoreTweenToken += 1;
}

function tweenScore(from, to, duration = 460) {
  const token = ++scoreTweenToken;
  if (isReduced() || duration <= 0 || from === to) {
    paintScore(to);
    return;
  }
  const start = performance.now();
  const diff = to - from;
  paintScore(from);
  const step = (now) => {
    if (token !== scoreTweenToken) return;
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - (1 - t) ** 3;
    paintScore(Math.round(from + diff * eased));
    if (t < 1) requestAnimationFrame(step);
    else paintScore(to);
  };
  requestAnimationFrame(step);
}

function bumpEl(el) {
  if (!el || isReduced()) return;
  el.classList.remove('bump');
  void el.offsetWidth;
  el.classList.add('bump');
}

function renderHUD({ animateScoreFrom = null, comboBump = false } = {}) {
  cancelScoreTween();
  const state = current();
  if (animateScoreFrom === null) paintScore(state.score);
  else tweenScore(animateScoreFrom, state.score, 440);

  if (activeMode === 'levels') {
    const levelIndex = LEVELS.findIndex((level) => level.id === state.levelId);
    const parts = state.goalParts();
    const done = parts.filter((part) => part.met).length;
    dom.hudScoreLabel.textContent = `第 ${Math.max(0, levelIndex) + 1}/${LEVEL_COUNT} 关`;
    dom.bestLabel.textContent = '剩余';
    dom.best.textContent = fmt(state.remainingMoves);
    dom.bestUnit.textContent = ' 步';
    dom.hudComboLabel.textContent = '目标进度';
    dom.comboCard.classList.remove('is-hot');
    dom.comboCard.classList.add('is-level');
    dom.comboCard.classList.toggle('is-active', parts.length > 0 && done === parts.length);
    dom.combo.textContent = `${done}/${parts.length}`;
    dom.comboMult.textContent = `连击 ×${state.combo}`;
    dom.comboCard.setAttribute('aria-label', `目标进度 ${done}/${parts.length}：${formatGoalProgress(parts)}`);
    dom.comboCard.title = formatGoalProgress(parts);
    dom.score.setAttribute('aria-label', `第 ${Math.max(0, levelIndex) + 1} 关，当前得分 ${state.score}`);
    if (comboBump) bumpEl(dom.combo);
    return;
  }

  dom.hudScoreLabel.textContent = '得分';
  dom.bestLabel.textContent = '最佳';
  dom.bestUnit.textContent = '';
  dom.hudComboLabel.textContent = '连击';
  dom.comboCard.classList.remove('is-level');
  dom.comboCard.removeAttribute('title');
  dom.comboCard.removeAttribute('aria-label');
  dom.combo.textContent = fmt(state.combo);
  dom.comboCard.classList.toggle('is-active', state.combo > 0);
  dom.comboCard.classList.toggle('is-hot', state.combo >= 5);
  dom.comboMult.textContent = `奖励 ×${Math.max(1, state.combo)}`;
  dom.best.textContent = fmt(Math.max(storedBest(), state.score));
  if (comboBump) bumpEl(dom.combo);
}

function renderModeUi() {
  const classic = activeMode === 'classic';
  const levelsMode = activeMode === 'levels';
  dom.tabClassic.classList.toggle('is-active', classic);
  dom.tabLevels.classList.toggle('is-active', levelsMode);
  dom.tabClassic.setAttribute('aria-selected', String(classic));
  dom.tabLevels.setAttribute('aria-selected', String(levelsMode));
  const state = current();
  dom.score.setAttribute('aria-label', `当前得分 ${state.score}`);
  if (classic) {
    dom.modeNote.textContent = !state.openingClaimed && !state.gameOver ? `首消奖励 +${OPENING_BONUS}` : '8×8 · 没有倒计时';
  } else {
    const levelIndex = LEVELS.findIndex((level) => level.id === state.levelId);
    dom.modeNote.textContent = `第 ${Math.max(0, levelIndex) + 1}/${LEVEL_COUNT} 关 · ${goalShortSummary(state.level.goal)}`;
    dom.score.setAttribute('aria-label', `第 ${Math.max(0, levelIndex) + 1} 关，当前得分 ${state.score}`);
  }
}

function defaultHint() {
  const state = current();
  if (activeMode === 'levels') {
    if (state.status === 'won') return '本关已通关 · 可进入下一关或重试';
    if (state.status === 'failed') return '本关未完成 · 重试或选择其他关卡';
    if (selectedSlot !== null) return '已选中木块，点棋盘放下 · 再点木块取消';
    return `目标：${formatGoalProgress(state.goalParts())} · 剩余 ${state.remainingMoves} 步`;
  }
  if (state.gameOver) return '本局已结束 · 请在屏幕中间重新开始或打开菜单';
  if (selectedSlot !== null) return '已选中木块，点棋盘放下 · 再点木块取消';
  return '拖动木块到棋盘 · 木块不能旋转';
}

function setHint(text = null) {
  clearTimeout(hintTimer);
  const next = text ?? defaultHint();
  // 拖动时目标格频繁变化，相同提示反复写 DOM 没有意义
  if (dom.hintText.textContent !== next) dom.hintText.textContent = next;
}

function flashHint(text, ms = 1500) {
  setHint(text);
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => {
    if (!drag) setHint();
  }, ms);
}

function renderAll() {
  selectedSlot = null;
  preview = null;
  renderBoard();
  renderTray();
  renderHUD();
  renderModeUi();
  setHint();
}

function announce(text) {
  dom.srLive.textContent = '';
  window.setTimeout(() => {
    dom.srLive.textContent = text;
  }, 30);
}

/* ------------------------------------------------------------------ */
/* 预览（拖动 / 悬停 / 点选）                                          */
/* ------------------------------------------------------------------ */
function clearPreview() {
  if (!preview) return;
  const cells = preview.cells || [];
  const lineCells = preview.lineCells || [];
  for (const idx of cells) cellEls[idx]?.classList.remove('preview', 'is-assisted');
  for (const idx of lineCells) cellEls[idx]?.classList.remove('line-preview');
  preview = null;
}

function applyPreview(row, col, shape, assisted = false) {
  clearPreview();
  const state = current();
  const temp = state.board.slice();
  const previewCells = [];
  for (const [dr, dc] of shape.cells) {
    const idx = (row + dr) * BOARD_SIZE + (col + dc);
    temp[idx] = -1;
    cellEls[idx].classList.add('preview');
    if (assisted) cellEls[idx].classList.add('is-assisted');
    previewCells.push(idx);
  }
  const { rows, cols, cells: lineCells } = fullRowsAndCols(temp);
  for (const idx of lineCells) cellEls[idx].classList.add('line-preview');
  preview = { row, col, shapeId: shape.id, lines: rows.length + cols.length, assisted, cells: previewCells, lineCells };
}

function desiredOrigin(shape, cellRow, cellCol) {
  return {
    row: clamp(cellRow - Math.floor((shape.h - 1) / 2), 0, BOARD_SIZE - shape.h),
    col: clamp(cellCol - Math.floor((shape.w - 1) / 2), 0, BOARD_SIZE - shape.w),
  };
}

function cellAtPoint(clientX, clientY, g = boardGeometry()) {
  return {
    row: clamp(Math.round((clientY - g.top - g.cellH / 2) / g.pitchY), 0, BOARD_SIZE - 1),
    col: clamp(Math.round((clientX - g.left - g.cell / 2) / g.pitchX), 0, BOARD_SIZE - 1),
  };
}

function pointInBoard(clientX, clientY, g = boardGeometry()) {
  return clientX >= g.left - 4 && clientX <= g.right + 4 && clientY >= g.top - 4 && clientY <= g.bottom + 4;
}

function deselect({ silent = false } = {}) {
  if (selectedSlot === null) return;
  selectedSlot = null;
  clearPreview();
  updateSelectionUi();
  setHint();
  if (!silent) sound.play('ui');
}

function selectSlot(index) {
  const state = current();
  if (locked || !state.pieces[index]) return;
  if (selectedSlot === index) {
    deselect();
    return;
  }
  selectedSlot = index;
  clearPreview();
  updateSelectionUi();
  setHint();
  sound.play('select');
  announce(`已选中${SHAPE_BY_ID[state.pieces[index]].label}，点击棋盘放下`);
}

/* ------------------------------------------------------------------ */
/* 拖放                                                                */
/* ------------------------------------------------------------------ */
function onSlotPointerDown(e) {
  // 新的 pointerdown 总是真实操作：解除上一个拖动结束后的 click 抑制，
  // 这样快速点选下一块不会被 140ms 的防误触窗口吞掉。
  // 拖动末尾浏览器自动补发的合成 click 没有新的 pointerdown，仍会被 onSlotClick/onBoardClick 拦截。
  if (performance.now() < suppressClickUntil) suppressClickUntil = 0;
  if ((locked && !endingGrace) || drag) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const slot = e.currentTarget;
  const index = Number(slot.dataset.slot);
  const pieceId = current().pieces[index];
  if (!pieceId) return;
  const pieceEl = slot.querySelector('.piece');
  if (!pieceEl) return;
  const rect = pieceEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  drag = {
    pointerId: e.pointerId,
    pointerType: e.pointerType || 'mouse',
    pieceIndex: index,
    shapeId: pieceId,
    shape: SHAPE_BY_ID[pieceId],
    startX: e.clientX,
    startY: e.clientY,
    slotEl: slot,
    pieceEl,
    // 鼠标沿用“抓住哪里就按哪里”的锚点；触屏/触控笔改为底边居中抬到手指上方 1.4 格
    grabXRatio: clamp((e.clientX - rect.left) / rect.width, 0, 1),
    grabYRatio: clamp((e.clientY - rect.top) / rect.height, 0, 1),
    active: false,
    ghost: null,
    geometry: null,
    ghostW: 0,
    ghostH: 0,
    target: null,
    lastKey: '',
  };
  if (endingGrace) holdNoSpaceGrace(e.pointerId);
  // 按下木块的一瞬间就出现幽灵块；若只是轻点，松手后移除并交给 click 选中
  pickupGhost(drag);
}

function createGhostElement(d) {
  const g = d.geometry;
  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  ghost.style.setProperty('--w', String(d.shape.w));
  ghost.style.setProperty('--h', String(d.shape.h));
  ghost.style.setProperty('--mini', `${g.cell}px`);
  ghost.style.setProperty('--gap', `${g.gap}px`);
  for (const [r, c] of d.shape.cells) {
    const cell = document.createElement('div');
    cell.className = 'piece-cell';
    cell.style.setProperty('--r', String(r));
    cell.style.setProperty('--c', String(c));
    cell.dataset.v = String((r * 3 + c) % 3);
    ghost.appendChild(cell);
  }
  return ghost;
}

/** 根据指针类型计算幽灵块的左上角位置 */
function ghostPositionFor(d, clientX, clientY) {
  if (d.pointerType === 'mouse') {
    // 鼠标指针不会挡住木块：保持抓取比例 1:1 跟随
    return { left: clientX - d.grabXRatio * d.ghostW, top: clientY - d.grabYRatio * d.ghostH };
  }
  // 手指/触控笔：整个木块抬到手指上方，底边恒定留出 1.4 个棋盘行距，水平居中
  return { left: clientX - d.ghostW / 2, top: clientY - d.lift - d.ghostH };
}

function positionGhost(d, clientX, clientY) {
  if (!d?.ghost) return { left: 0, top: 0 };
  const pos = ghostPositionFor(d, clientX, clientY);
  d.ghost.style.transform = `translate3d(${pos.left}px, ${pos.top}px, 0)`;
  return pos;
}

/** 按下即拿起：生成幽灵块并立刻放到手指上方（鼠标按抓取锚点原地出现） */
function pickupGhost(d) {
  const g = boardGeometry();
  if (!g.cell) return;
  d.geometry = g;
  d.lift = d.pointerType === 'mouse' ? 0 : g.pitchY * TOUCH_PICKUP_GAP_CELLS;
  d.ghostW = d.shape.w * g.cell + (d.shape.w - 1) * g.gap;
  d.ghostH = d.shape.h * g.cell + (d.shape.h - 1) * g.gap;
  // 上一次无效落子的回弹幽灵可能还没淡出，新的拿起直接清掉旧残留
  document.querySelectorAll('.drag-ghost.is-returning').forEach((el) => el.remove());
  d.ghost = createGhostElement(d);
  document.body.appendChild(d.ghost);
  positionGhost(d, d.startX, d.startY);
  d.slotEl.classList.add('is-dragging');
}

function beginDrag() {
  const d = drag;
  if (!d) return;
  d.active = true;
  if (selectedSlot !== null) {
    selectedSlot = null;
    clearPreview();
    updateSelectionUi();
  }
  if (!d.ghost) pickupGhost(d);
  d.slotEl.classList.add('is-dragging');
  d.slotEl.classList.remove('is-selected');
  d.pieceEl.classList.remove('is-selected');
  sound.play('pick');
  flashHint(endingGrace ? '没有空位了 · 松开后结束' : '拖到棋盘上，松手吸附 · 拖远取消', 4000);
}

function updateDrag(clientX, clientY) {
  const d = drag;
  if (!d || !d.active) return;
  // 幽灵块即时跟随：触屏始终停在手指上方 1.4 格，松手时按它最后所在的最近棋盘格吸附
  const { left, top } = positionGhost(d, clientX, clientY);

  const g = d.geometry;
  const rawCol = (left - g.left) / g.pitchX;
  const rawRow = (top - g.top) / g.pitchY;
  const baseRow = Math.round(rawRow);
  const baseCol = Math.round(rawCol);
  // 半格吸附：只接受离木块原始位置不超过半格的落点；压到已有木块或越界时回到托盘。
  const snap = findNearestPlacement(current().board, d.shape, rawRow, rawCol, SNAP_TOLERANCE_CELLS);
  const valid = Boolean(snap);
  const row = snap ? snap.row : baseRow;
  const col = snap ? snap.col : baseCol;
  const assisted = valid && (row !== baseRow || col !== baseCol);
  const key = `${valid ? (assisted ? 'a' : 'v') : 'x'}:${row}:${col}`;
  if (key === d.lastKey) return;
  d.lastKey = key;
  d.target = valid ? { row, col, valid: true, assisted } : { row: baseRow, col: baseCol, valid: false, assisted: false };
  if (valid) {
    d.ghost.classList.remove('is-invalid');
    applyPreview(row, col, d.shape, assisted);
    if (preview && preview.lines > 0) {
      setHint(assisted ? `已对齐 · 松手消除 ${preview.lines} 条线` : `松手后消除 ${preview.lines} 条线`);
    } else if (assisted) {
      setHint('已帮你对齐最近可放位置 · 拖远取消');
    } else {
      setHint('松手吸附到高亮位置 · 拖远取消');
    }
  } else {
    d.ghost.classList.add('is-invalid');
    clearPreview();
    setHint(endingGrace ? '没有空位了 · 松开后结束' : '这里放不下 · 换个位置试试');
  }
}

function onWindowPointerMove(e) {
  const d = drag;
  if (!d || e.pointerId !== d.pointerId) return;
  // 高刷屏/合并指针事件时，取同一帧里最新的坐标，避免拖影与迟滞
  let point = e;
  if (typeof e.getCoalescedEvents === 'function') {
    const list = e.getCoalescedEvents();
    if (list && list.length) point = list[list.length - 1];
  }
  const dx = point.clientX - d.startX;
  const dy = point.clientY - d.startY;
  if (!d.active) {
    const threshold = d.pointerType === 'mouse' ? 2 : 3;
    if (Math.hypot(dx, dy) < threshold) {
      // 还没达到拖动阈值：幽灵块也要持续跟随并保持在手指上方 1.4 格；
      // 此时还不出现棋盘预览，避免轻点被误判为落子。
      positionGhost(d, point.clientX, point.clientY);
      return;
    }
    if (e.cancelable) e.preventDefault();
    beginDrag();
    if (!d.active) return;
    // 刚越过阈值的那一下立即出预览，不等下一帧
    updateDrag(point.clientX, point.clientY);
    return;
  }
  if (!d.active) return;
  if (e.cancelable) e.preventDefault();
  // 拖动中的幽灵块移动与预览合并到每帧一次：
  // 120/240Hz 触屏或高回报率鼠标不再为每个 pointermove 各写一遍 DOM。
  pendingDragPoint = { pointerId: point.pointerId, clientX: point.clientX, clientY: point.clientY };
  if (!dragRaf) dragRaf = requestAnimationFrame(flushPendingDragPoint);
}

function flushPendingDragPoint() {
  dragRaf = 0;
  const point = pendingDragPoint;
  pendingDragPoint = null;
  const d = drag;
  if (!d || !point || point.pointerId !== d.pointerId) return;
  if (!d.active) {
    positionGhost(d, point.clientX, point.clientY);
    return;
  }
  updateDrag(point.clientX, point.clientY);
}

function cancelDragFrame() {
  if (dragRaf) {
    cancelAnimationFrame(dragRaf);
    dragRaf = 0;
  }
  pendingDragPoint = null;
}

function removeGhost(d) {
  if (d?.ghost) {
    d.ghost.remove();
    d.ghost = null;
  }
}

function endDragWithoutReturn() {
  const d = drag;
  if (!d) return;
  cancelDragFrame();
  drag = null;
  removeGhost(d);
  d.slotEl.classList.remove('is-dragging');
  clearPreview();
}

function cancelDrag() {
  const d = drag;
  if (!d) return;
  cancelDragFrame();
  drag = null;
  removeGhost(d);
  d.slotEl.classList.remove('is-dragging');
  if (d.pieceEl) {
    d.pieceEl.classList.remove('is-nope');
    // 强制重启动画
    void d.pieceEl.offsetWidth;
  }
  clearPreview();
  updateSelectionUi();
  setHint();
}

function nopePiece(slotIndex) {
  const piece = traySlots[slotIndex]?.querySelector('.piece');
  if (!piece || isReduced()) return;
  piece.classList.remove('is-nope');
  void piece.offsetWidth;
  piece.classList.add('is-nope');
  window.setTimeout(() => piece.classList.remove('is-nope'), 340);
}

function returnGhost(d) {
  const slotRect = d.slotEl.getBoundingClientRect();
  const targetLeft = slotRect.left + slotRect.width / 2 - d.ghostW / 2;
  const targetTop = slotRect.top + slotRect.height / 2 - d.ghostH / 2;
  const ghost = d.ghost;
  if (!ghost) return;
  d.ghost = null;
  if (isReduced()) {
    ghost.remove();
    return;
  }
  ghost.classList.add('is-returning');
  requestAnimationFrame(() => {
    ghost.style.transform = `translate3d(${targetLeft}px, ${targetTop}px, 0) scale(0.82)`;
  });
  window.setTimeout(() => ghost.remove(), 270);
}

function onWindowPointerUp(e) {
  const d = drag;
  if (!d || e.pointerId !== d.pointerId) return;
  const dragged = d.active;
  // 松手前先把最后一个尚未落到屏幕的拖动帧同步刷入，落点永远按最后手指/鼠标位置判断
  if (dragRaf) {
    cancelAnimationFrame(dragRaf);
    dragRaf = 0;
  }
  if (pendingDragPoint) {
    const point = pendingDragPoint;
    pendingDragPoint = null;
    if (point.pointerId === d.pointerId && d.active) updateDrag(point.clientX, point.clientY);
  }
  drag = null;
  if (!d.active) {
    // 没有移动：拿走临时幽灵块，交给按钮的 click 事件处理选择（点选落子仍可用）
    removeGhost(d);
    d.slotEl.classList.remove('is-dragging');
    releaseNoSpaceGrace(e.pointerId, false);
    return;
  }
  // 只拦下紧接着拖动产生的那一次合成 click，不影响用户随后的正常点选
  suppressClickUntil = performance.now() + 140;
  if (d.target && d.target.valid) {
    removeGhost(d);
    clearPreview();
    d.slotEl.classList.remove('is-dragging');
    handlePlace(d.pieceIndex, d.target.row, d.target.col, { fromDrag: true });
  } else {
    returnGhost(d);
    d.slotEl.classList.remove('is-dragging');
    clearPreview();
    updateSelectionUi();
    setHint();
    sound.play('invalid');
    nopePiece(d.pieceIndex);
  }
  releaseNoSpaceGrace(e.pointerId, dragged);
}

function onWindowPointerCancel(e) {
  const d = drag;
  if (!d || e.pointerId !== d.pointerId) return;
  const dragged = d.active;
  cancelDrag();
  releaseNoSpaceGrace(e.pointerId, dragged);
}

function onSlotClick(e) {
  if (performance.now() < suppressClickUntil) {
    e.preventDefault();
    return;
  }
  if (drag?.active) return;
  ensureAudio();
  selectSlot(Number(e.currentTarget.dataset.slot));
}

/* ------------------------------------------------------------------ */
/* 点选：悬停预览与点击落子                                            */
/* ------------------------------------------------------------------ */
function onBoardPointerMove(e) {
  if (locked || drag?.active || selectedSlot === null) return;
  if (e.pointerType === 'touch') return;
  const shapeId = current().pieces[selectedSlot];
  if (!shapeId) {
    deselect({ silent: true });
    return;
  }
  const geo = boardGeometry();
  if (!pointInBoard(e.clientX, e.clientY, geo)) {
    clearPreview();
    return;
  }
  const shape = SHAPE_BY_ID[shapeId];
  const cell = cellAtPoint(e.clientX, e.clientY, geo);
  const want = desiredOrigin(shape, cell.row, cell.col);
  if (canPlace(current().board, shape, want.row, want.col)) {
    if (preview && preview.row === want.row && preview.col === want.col && preview.shapeId === shapeId) return;
    applyPreview(want.row, want.col, shape);
  } else {
    clearPreview();
  }
}

function onBoardPointerLeave() {
  if (drag?.active || selectedSlot === null) return;
  clearPreview();
}

function onBoardClick(e) {
  if (locked || drag?.active) return;
  if (performance.now() < suppressClickUntil) return;
  if (selectedSlot === null) return;
  ensureAudio();
  const slotIndex = selectedSlot;
  const shapeId = current().pieces[slotIndex];
  if (!shapeId) {
    deselect({ silent: true });
    return;
  }
  const shape = SHAPE_BY_ID[shapeId];
  const cell = cellAtPoint(e.clientX, e.clientY);
  const want = desiredOrigin(shape, cell.row, cell.col);
  clearPreview();
  if (!canPlace(current().board, shape, want.row, want.col)) {
    sound.play('invalid');
    nopePiece(slotIndex);
    flashHint('这里放不下，换个位置或换一块木头试试');
    return;
  }
  handlePlace(slotIndex, want.row, want.col, { fromTap: true });
}

/* ------------------------------------------------------------------ */
/* 落子与消除演出                                                      */
/* ------------------------------------------------------------------ */
function setInteractionLocked(flag) {
  dom.board.classList.toggle('is-locked', flag);
  const state = current();
  traySlots.forEach((slot, i) => {
    slot.disabled = flag || !state.pieces[i];
  });
}

function calloutFor(result) {
  const { lines, comboAfter, openingBonus, allClear } = result;
  const tier = Math.min(4, Math.max(1, lines));
  const comboText = comboAfter > 1 ? ` · 连击 ×${comboAfter}` : '';
  if (allClear) {
    const bits = [result.swept > 0 ? '清风收尾 · 整屏 64 格' : '整屏 64 格'];
    if (openingBonus > 0) bits.push(`开门红 +${fmt(openingBonus)}`);
    if (comboAfter > 1) bits.push(`连击 ×${comboAfter}`);
    return { main: '清屏!', sub: bits.join(' · '), tone: 'is-hot', audio: 'big', tier: 4, fullClear: true };
  }
  if (openingBonus > 0) {
    return {
      main: '开门红!',
      sub: `${lines >= 2 ? `${lines} 线齐消 · ` : '首次消线 · '}额外 +${fmt(openingBonus)}`,
      tone: 'is-hot',
      audio: 'opening',
      tier: Math.max(2, tier),
      opening: true,
    };
  }
  if (lines >= 4) {
    return {
      main: '完美!',
      sub: `${lines >= 5 ? `${lines} 线齐消` : '四线齐消'}${comboText}`,
      tone: 'is-hot',
      audio: 'big',
      tier: 4,
    };
  }
  if (lines === 3) {
    return {
      main: '惊艳!',
      sub: `三线齐消${comboText}`,
      tone: comboAfter >= 3 ? 'is-hot' : 'is-gold',
      audio: 'mid',
      tier: 3,
    };
  }
  if (lines === 2) {
    return {
      main: '漂亮!',
      sub: `双线消除${comboText}`,
      tone: comboAfter >= 4 ? 'is-hot' : 'is-gold',
      audio: 'mid',
      tier: 2,
    };
  }
  if (comboAfter >= 3) {
    return {
      main: `连击 ×${comboAfter}`,
      sub: comboAfter >= 5 ? '手感正热' : '节奏来了',
      tone: comboAfter >= 5 ? 'is-hot' : 'is-silver',
      audio: 'combo',
      tier: comboAfter >= 5 ? 3 : 2,
    };
  }
  return null;
}

function centerOfCells(cells, geo = null) {
  if (geo) {
    let gx = 0;
    let gy = 0;
    for (const c of cells) {
      const row = Math.floor(c.index / BOARD_SIZE);
      const col = c.index % BOARD_SIZE;
      gx += geo.left + col * geo.pitchX + geo.cell / 2;
      gy += geo.top + row * geo.pitchY + geo.cellH / 2;
    }
    return { x: gx / cells.length, y: gy / cells.length };
  }
  let x = 0;
  let y = 0;
  for (const c of cells) {
    const r = cellEls[c.index].getBoundingClientRect();
    x += r.left + r.width / 2;
    y += r.top + r.height / 2;
  }
  return { x: x / cells.length, y: y / cells.length };
}

async function handlePlace(pieceIndex, row, col) {
  if (locked) return false;
  const eng = current();
  const pieceId = eng.pieces[pieceIndex];
  if (!pieceId) return false;
  const shape = SHAPE_BY_ID[pieceId];
  if (!canPlace(eng.board, shape, row, col)) return false;

  const modeAtMove = activeMode;
  const mode = modeAtMove;
  const baselineAtMove = mode === 'classic' ? save.classic.baseline : 0;
  const stageBefore = stageIndexFor(eng.piecesPlaced);

  // 选中状态收尾（同时清掉预览）
  selectedSlot = null;
  clearPreview();
  const reduce = isReduced();

  const slotEl = traySlots[pieceIndex];
  slotEl.classList.remove('is-selected', 'is-dragging');
  const leavingPiece = slotEl.querySelector('.piece');
  leavingPiece?.classList.remove('is-selected');
  leavingPiece?.classList.add('is-leaving');

  const beforeScore = eng.score;
  const result = eng.place(pieceIndex, row, col);
  if (!result) {
    leavingPiece?.classList.remove('is-leaving');
    return false;
  }
  const fullClear = Boolean(result.allClear);
  const rescueCells = result.rescue && Array.isArray(result.rescue.cells) ? result.rescue.cells : [];

  locked = true;
  setInteractionLocked(true);

  // 最高分随当前得分即时刷新：即使中途重开或离开，打出的最高分也不会丢
  if (mode === 'classic') {
    if (result.scoreAfter > storedBest(mode)) {
      save.classic.best = result.scoreAfter;
    }
  }

  // 1) 把新木块放上棋盘
  for (const c of result.placedCells) {
    const cell = cellEls[c.index];
    cell.classList.remove('preview', 'line-preview', 'is-assisted', 'is-clearing', 'is-empty-flash');
    const tile = createTileEl(result.tileId);
    tile.classList.add('is-new');
    const order = c.row + c.col;
    tile.style.setProperty('--d', result.lines > 0 ? '0' : String((order % 7) + 1));
    cell.replaceChildren(tile);
  }
  sound.play('drop');
  vibrate(6);

  let calloutInfo = null;
  const tier = result.lines > 0 ? Math.min(4, result.lines) : 0;
  const comboHeat = result.comboAfter >= 8 ? 2 : result.comboAfter >= 5 ? 1 : 0;

  if (result.lines > 0) {
    // 不再等待前摇：只让出一帧让新木块先上屏，紧接着立即爆发
    if (!reduce) await wait(10);
    const geo = boardGeometry();
    const boardCenter = { x: (geo.left + geo.right) / 2, y: (geo.top + geo.bottom) / 2 };
    const boardTop = geo.top;
    const boardHeight = geo.bottom - geo.top;
    const pieceCenter = centerOfCells(result.placedCells, geo);
    // 一次几何测量后按行列推算所有格心，避免在消除路径里逐格调用
    // getBoundingClientRect()（4 线同时消除时会读 40+ 次，造成主线程卡顿）。
    const crumbs = fullClear
      ? Array.from({ length: 64 }, (_, i) => ({
          x: geo.left + (i % BOARD_SIZE) * geo.pitchX + geo.cell / 2,
          y: geo.top + Math.floor(i / BOARD_SIZE) * geo.pitchY + geo.cellH / 2,
        }))
      : result.cleared.map((c) => ({
          x: geo.left + (c.index % BOARD_SIZE) * geo.pitchX + geo.cell / 2,
          y: geo.top + Math.floor(c.index / BOARD_SIZE) * geo.pitchY + geo.cellH / 2,
        }));
    const rows = result.rows.map((r) => ({
      y: geo.top + r * geo.pitchY + geo.cellH / 2,
      left: geo.left,
      right: geo.right,
    }));
    const cols = result.cols.map((c) => ({
      x: geo.left + c * geo.pitchX + geo.cell / 2,
      top: geo.top,
      bottom: geo.bottom,
    }));

    const power = fullClear ? 4 : Math.min(4, tier + comboHeat);
    for (const c of result.cleared) cellEls[c.index].classList.add('is-clearing');
    for (const cell of cellEls) cell.classList.remove('preview', 'line-preview', 'is-assisted');

    renderHUD({ animateScoreFrom: beforeScore, comboBump: true });
    sound.play('clear', result.lines, result.comboAfter, fullClear);
    calloutInfo = calloutFor(result);
    if (calloutInfo) sound.play('callout', calloutInfo.audio);
    fx.burstClear({
      crumbs,
      rows,
      cols,
      cell: geo.cell,
      origin: pieceCenter,
      boardCenter,
      tier: fullClear ? 4 : tier,
      combo: result.comboAfter,
      fullBoard: fullClear,
    });

    if (!reduce) {
      clearTimeout(boardFxTimer);
      dom.boardWrap.classList.remove('is-shaking', 'is-full-clear', 'tier-1', 'tier-2', 'tier-3', 'tier-4');
      void dom.boardWrap.offsetWidth;
      dom.boardWrap.classList.add('is-shaking', `tier-${power}`);
      if (fullClear) dom.boardWrap.classList.add('is-full-clear');
      boardFxTimer = window.setTimeout(() => {
        dom.boardWrap.classList.remove('is-shaking', 'is-full-clear', 'tier-1', 'tier-2', 'tier-3', 'tier-4');
      }, fullClear ? 920 : 720);
    }

    for (const c of result.cleared) {
      const tile = cellEls[c.index].querySelector('.tile');
      if (tile) {
        tile.classList.remove('is-new');
        tile.classList.add('is-vanishing');
      }
    }

    // 得分飘字：基础分贴落点；消线奖励居中；开门红再单独提示
    fx.floatAt({
      x: pieceCenter.x,
      y: pieceCenter.y - geo.cell * 0.35,
      text: fullClear ? `整屏 +${fmt(result.base)}` : `+${fmt(result.base)}`,
      variant: 'is-base',
      duration: 620,
    });
    if (result.bonus > 0) {
      fx.floatAt({
        x: boardCenter.x,
        y: boardTop + boardHeight * (result.openingBonus > 0 ? 0.5 : 0.57),
        text: `+${fmt(result.bonus)}`,
        variant: 'is-bonus',
        delay: reduce ? 0 : 40,
        duration: 920 + power * 40,
      });
    }
    if (result.openingBonus > 0) {
      fx.floatAt({
        x: boardCenter.x,
        y: boardTop + boardHeight * (result.bonus > 0 ? 0.63 : 0.57),
        text: `开门红 +${fmt(result.openingBonus)}`,
        variant: 'is-opening',
        delay: reduce ? 0 : (result.bonus > 0 ? 130 : 30),
        duration: 1250,
      });
    }
    if (calloutInfo) {
      const longBurst = calloutInfo.opening || tier >= 3;
      fx.callout({
        main: calloutInfo.main,
        sub: calloutInfo.sub,
        tone: calloutInfo.tone,
        tier: calloutInfo.tier ?? tier,
        opening: Boolean(calloutInfo.opening),
        duration: reduce ? 950 : longBurst ? 1350 : 1200,
      });
    }
    vibrate(
      fullClear
        ? [18, 30, 18, 30, 24, 38, 22]
        : tier >= 4
          ? [14, 28, 16, 30, 24]
          : tier === 3
            ? [12, 24, 14, 24, 18]
            : tier === 2
              ? [10, 20, 12]
              : 10,
    );

    // 极短高亮后立即清空：1 线约 80ms，4 线约 134ms；粒子与声音继续在后台绽放
    await wait(reduce ? 25 : 62 + tier * 18);
    renderBoard();
    if (fullClear) {
      // 清屏之后再换后续木色：新木色用于下一批方块、托盘与 HUD 强调色
      switchClearTone(nextClearTone(eng, result));
    }
    for (const c of result.cleared) {
      const cell = cellEls[c.index];
      if (cell && !cell.firstElementChild) cell.classList.add('is-empty-flash');
    }
    window.setTimeout(() => {
      for (const c of result.cleared) cellEls[c.index]?.classList.remove('is-empty-flash');
    }, 340);
  } else {
    renderHUD({ animateScoreFrom: beforeScore, comboBump: result.comboBefore > 0 });
    const geo = boardGeometry();
    const center = centerOfCells(result.placedCells, geo);
    fx.floatAt({
      x: center.x,
      y: center.y - geo.cell * 0.6,
      text: `+${fmt(result.base)}`,
      variant: 'is-base',
      duration: 600,
    });
    if (result.comboBefore > 0) announce('连击中断');
    await wait(reduce ? 0 : 16);
  }

  // 清风整理：补牌时自动移走了少量挡路木块（仅在没有可消线组合时发生）
  if (rescueCells.length) {
    for (const c of rescueCells) {
      const cell = cellEls[c.index];
      if (!cell) continue;
      if (result.lines === 0) cell.replaceChildren();
      if (!cell.firstElementChild) cell.classList.add('is-empty-flash');
    }
    window.setTimeout(() => {
      for (const c of rescueCells) cellEls[c.index]?.classList.remove('is-empty-flash');
    }, 340);
  }

  // 3) 托盘与提示收尾
  if (result.trayRefilled) {
    renderTray({ entrance: true });
    sound.play('refill');
  } else {
    renderTray();
  }
  renderModeUi();
  if (rescueCells.length) {
    showToast(`清风整理：移走 ${rescueCells.length} 格木块`, 1800);
    announce(`棋盘太挤，清风整理移走了 ${rescueCells.length} 格木块`);
  } else if (mode !== 'levels' && !result.gameOver && result.trayRefilled) {
    const stageAfter = stageIndexFor(eng.piecesPlaced);
    if (stageAfter > stageBefore && STAGE_UP_MESSAGES[stageAfter]) {
      showToast(STAGE_UP_MESSAGES[stageAfter], 2400);
    }
  }

  if (mode === 'levels' && result.gameOver) {
    return finishLevelAttempt(result);
  }

  if (result.gameOver) {
    const prevBest = baselineAtMove;
    const newBest = result.scoreAfter > prevBest && result.scoreAfter > 0;
    if (mode === 'classic') {
      save.classic.best = Math.max(save.classic.best, result.scoreAfter);
    }
    save.stats.games += 1;
    save.stats.best = Math.max(save.stats.best, result.scoreAfter, save.classic.best);
    save.stats.maxCombo = Math.max(save.stats.maxCombo, eng.maxCombo);
    save.stats.totalLines += eng.lines;
    save.stats.totalPieces += eng.piecesPlaced;
    renderHUD();
    renderModeUi();
    persist();
    locked = true;
    setInteractionLocked(true);
    setHint();
    const endingKind = endingKindFor(eng, result);
    if (endingKind === 'no-space') {
      // 先留 1.5 秒观察窗；若玩家拿起剩余木块，则一直等到松手才开始结束。
      const canEnterEnding = await waitForNoSpaceGrace();
      if (!canEnterEnding) return false;
    }
    // 结束过渡：无路可走时用 3 秒慢慢暗下来，让人看清最后盘面；结算等暗幕完成后再出现。
    sound.play('gameover');
    vibrate([20, 40, 26, 50, 18, 72, 26]);
    const linesText =
      result.lines > 0
        ? `消除 ${result.lines} 条线，连击 ${result.comboAfter}，本步 +${result.gain} 分。`
        : `本步 +${result.gain} 分。`;
    announce(`${linesText}本局结束，总分 ${result.scoreAfter}。`);
    const canSettle = await beginEndingTransition(endingKind);
    if (!canSettle) return false;
    showGameOver(result, newBest, prevBest);
    return true;
  }

  locked = false;
  setInteractionLocked(false);
  setHint();
  persist();

  if (result.lines > 0) {
    const comboPart = result.comboAfter > 1 ? `，连击 ${result.comboAfter}` : '';
    const clearPart = fullClear ? `清屏，整屏 64 格基础分，木色换成${toneLabel(save.prefs.tone)}。` : '';
    announce(`消除 ${result.lines} 条线${comboPart}，本步 +${result.gain} 分，总分 ${result.scoreAfter}。${clearPart}`);
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* 本局结算                                                            */
/* ------------------------------------------------------------------ */
function quoteFor(result) {
  if (result.comboAfter >= 5 || (result.lines >= 3 && result.bonus >= 300)) return '「连击不是运气，是你一步一步摆出来的。」';
  if (result.scoreAfter >= 500) return '「留一点空，是给下一组木头的余地。」';
  return '「慢一点，反而摆得更远。」';
}

function showGameOver(result, newBest, prevBest) {
  dom.resultEyebrow.textContent = '本局结束';
  dom.resultTitle.textContent = newBest ? '这一局，摆出了新纪录' : '摆到这里，也很好了';
  dom.resultScore.textContent = fmt(result.scoreAfter);
  dom.newBest.hidden = !newBest;
  const bestNow = save.classic.best;
  dom.resultSub.textContent = newBest
    ? prevBest > 0
      ? `超过了之前的 ${fmt(prevBest)} 分`
      : '第一次记录，就由你来写下'
    : `历史最佳 ${fmt(bestNow)} 分`;
  dom.resultLines.textContent = fmt(current().lines);
  dom.resultCombo.textContent = fmt(current().maxCombo);
  dom.resultPieces.textContent = fmt(current().piecesPlaced);
  dom.resultQuote.textContent = quoteFor(result);
  dom.resultMedal.classList.toggle('is-new', newBest);
  openOverlay('gameover');
}

/* ------------------------------------------------------------------ */
/* 闯关：结算、选关与进度                                              */
/* ------------------------------------------------------------------ */
function levelOrdinal(levelId) {
  return LEVELS.findIndex((level) => level.id === levelId) + 1;
}

function nextLevelId(levelId) {
  const index = LEVELS.findIndex((level) => level.id === levelId);
  return index >= 0 && index + 1 < LEVELS.length ? LEVELS[index + 1].id : null;
}

async function finishLevelAttempt(result) {
  const eng = current();
  const level = eng.level;
  const prev = save.levels.records[level.id] || { stars: 0, cleared: false };
  const firstClear = Boolean(result.won && !prev.cleared);
  const newBest = Boolean(result.won && result.stars > (prev.stars || 0));
  if (result.won) {
    save.levels.records[level.id] = {
      stars: Math.max(prev.stars || 0, result.stars),
      cleared: true,
    };
  }
  save.levels.current = null;
  persist();
  renderHUD();
  renderModeUi();
  setHint();
  locked = true;
  setInteractionLocked(true);
  const reduce = isReduced();

  if (result.failed) {
    const endingKind = endingKindFor(eng, result);
    if (endingKind === 'no-space') {
      const canEnterEnding = await waitForNoSpaceGrace();
      if (!canEnterEnding) return false;
    }
    sound.play('gameover');
    vibrate([20, 40, 26, 50, 18, 72, 26]);
    const reason =
      result.failReason === 'deadlock'
        ? '没有可继续落子的位置了'
        : `步数用完了（${eng.moves}/${level.maxMoves}）`;
    announce(`第 ${levelOrdinal(level.id)} 关未完成：${reason}。目标进度：${formatGoalProgress(eng.goalParts())}。`);
    const canSettle = await beginEndingTransition(endingKind);
    if (!canSettle) return false;
    showLevelResult(result, { firstClear: false, newBest: false });
    return true;
  }

  sound.play('callout', 'opening');
  vibrate([12, 22, 14, 22, 18]);
  announce(`第 ${levelOrdinal(level.id)} 关通关，获得 ${result.stars} 星。`);
  await wait(reduce ? 140 : 420);
  showLevelResult(result, { firstClear, newBest });
  return true;
}

function showLevelResult(result, { firstClear = false, newBest = false } = {}) {
  const eng = current();
  const level = eng.level;
  const won = Boolean(result.won);
  const nextId = nextLevelId(level.id);
  const hasNext = Boolean(won && nextId);
  levelOutcome = { levelId: level.id, won, stars: result.stars, failReason: result.failReason };

  dom.levelResultEyebrow.textContent = `第 ${levelOrdinal(level.id)}/${LEVEL_COUNT} 关 · 第 ${level.chapter} 章`;
  dom.levelResultTitle.textContent = won
    ? `${level.title} · 通关`
    : result.failReason === 'deadlock'
      ? '没有可放的位置了'
      : '步数用完了';
  dom.levelResultStars.querySelectorAll('.level-star').forEach((star, index) => {
    star.classList.toggle('is-on', won && index < result.stars);
  });
  dom.levelResultStars.setAttribute('aria-label', won ? `获得 ${result.stars} 星` : '未获得星星');
  dom.levelResultBadge.hidden = !(won && (firstClear || newBest));
  dom.levelResultBadge.textContent = firstClear ? '首次通关' : newBest ? '星级新纪录' : '';
  dom.levelResultSub.textContent = won
    ? `用 ${eng.moves} 步完成 · 参考 ${level.par} 步 · 上限 ${level.maxMoves} 步`
    : `目标：${formatGoalProgress(eng.goalParts())} · 已用 ${eng.moves}/${level.maxMoves} 步`;
  dom.levelResultScore.textContent = fmt(eng.score);
  dom.levelResultMoves.textContent = `${eng.moves}/${level.maxMoves}`;
  dom.levelResultCombo.textContent = fmt(eng.maxCombo);
  dom.levelResultQuote.textContent = won
    ? result.stars === 3
      ? `三星通关，和参考解一样利落。${level.hint}`
      : `参考 ${level.par} 步内完成可拿 3 星。${level.hint}`
    : `本关提示：${level.hint}`;

  dom.btnLevelNext.hidden = !hasNext;
  const retryPrimary = !won;
  const selectPrimary = won && !hasNext;
  dom.btnLevelRetry.classList.toggle('primary', retryPrimary);
  dom.btnLevelRetry.classList.toggle('soft', !retryPrimary);
  dom.btnLevelSelect.classList.toggle('primary', selectPrimary);
  dom.btnLevelSelect.classList.toggle('soft', !selectPrimary);
  [dom.btnLevelNext, dom.btnLevelRetry, dom.btnLevelSelect].forEach((btn) => btn.removeAttribute('data-autofocus'));
  if (hasNext) dom.btnLevelNext.setAttribute('data-autofocus', '');
  else if (retryPrimary) dom.btnLevelRetry.setAttribute('data-autofocus', '');
  else dom.btnLevelSelect.setAttribute('data-autofocus', '');
  openOverlay('level-result');
}

function renderLevelMap() {
  const records = save.levels.records;
  let totalStars = 0;
  let clearedCount = 0;
  for (const level of LEVELS) {
    const record = records[level.id];
    if (record?.cleared) {
      clearedCount += 1;
      totalStars += record.stars || 0;
    }
  }
  dom.levelsSummary.textContent = `已通关 ${clearedCount}/${LEVEL_COUNT} 关 · 已收集 ${totalStars}/${LEVEL_COUNT * 3} 星。固定盘面与手牌，达成目标即可过关。`;
  const frag = document.createDocumentFragment();
  const chapters = [...new Set(LEVELS.map((level) => level.chapter))];
  for (const chapter of chapters) {
    const levels = LEVELS.filter((level) => level.chapter === chapter);
    const section = document.createElement('section');
    section.className = 'level-chapter';
    const head = document.createElement('div');
    head.className = 'level-chapter-head';
    const title = document.createElement('h3');
    title.textContent = CHAPTER_TITLES[chapter] || `第 ${chapter} 章`;
    const count = document.createElement('span');
    const clearedInChapter = levels.filter((level) => records[level.id]?.cleared).length;
    const starsInChapter = levels.reduce((sum, level) => sum + (records[level.id]?.stars || 0), 0);
    count.textContent = `${clearedInChapter}/${levels.length} 关 · ${starsInChapter}/${levels.length * 3} ★`;
    head.append(title, count);

    const grid = document.createElement('div');
    grid.className = 'level-grid';
    for (const level of levels) {
      const record = records[level.id];
      const stars = record?.stars || 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'level-card';
      btn.dataset.levelId = level.id;
      btn.classList.toggle('is-cleared', Boolean(record?.cleared));
      btn.classList.toggle('is-current', level.id === selectedLevelId);
      if (level.id === selectedLevelId) {
        btn.setAttribute('aria-current', 'true');
        btn.setAttribute('data-autofocus', '');
      }
      btn.setAttribute('aria-label', `第 ${level.id} 关 ${level.title}，${goalSummary(level.goal)}，最佳 ${stars} 星`);
      const top = document.createElement('span');
      top.className = 'level-card-top';
      const no = document.createElement('span');
      no.className = 'level-card-no';
      no.textContent = level.id;
      const starEl = document.createElement('span');
      starEl.className = 'level-card-stars';
      starEl.textContent = `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`;
      top.append(no, starEl);
      const name = document.createElement('strong');
      name.className = 'level-card-title';
      name.textContent = level.title;
      const goal = document.createElement('span');
      goal.className = 'level-card-goal';
      goal.textContent = goalSummary(level.goal);
      btn.append(top, name, goal);
      grid.append(btn);
    }
    section.append(head, grid);
    frag.append(section);
  }
  dom.levelMap.replaceChildren(frag);
}

function openLevelSelect() {
  renderLevelMap();
  openOverlay('levels');
}

function startLevel(levelId, { resume = true } = {}) {
  const def = LEVEL_BY_ID[levelId];
  if (!def) return;
  const same = selectedLevelId === levelId && engines.levels && engines.levels.levelId === levelId;
  if (!resume || !same || engines.levels.status !== 'playing') {
    engines.levels = new LevelEngine(levelId);
  }
  selectedLevelId = levelId;
  save.levels.selected = levelId;
  levelOutcome = null;
  if (activeMode !== 'levels') {
    activeMode = 'levels';
    save.activeMode = 'levels';
  }
  resetRuntime();
  renderAll();
  persist();
}

function chooseLevelFromMap(levelId) {
  if (!LEVEL_BY_ID[levelId]) return;
  closeOverlay('levels', { restoreFocus: false });
  if (overlayStack.includes('level-result')) closeOverlay('level-result', { restoreFocus: false });
  startLevel(levelId, { resume: true });
  sound.play('select');
  announce(`已进入第 ${levelOrdinal(levelId)} 关，${LEVEL_BY_ID[levelId].title}`);
}

function retryCurrentLevel() {
  const levelId = selectedLevelId;
  closeOverlay('level-result', { restoreFocus: false });
  startLevel(levelId, { resume: false });
  sound.play('refill');
  announce(`重新开始第 ${levelOrdinal(levelId)} 关`);
}

function goNextLevel() {
  const nextId = nextLevelId(selectedLevelId);
  closeOverlay('level-result', { restoreFocus: false });
  if (!nextId) {
    openLevelSelect();
    return;
  }
  startLevel(nextId, { resume: false });
  sound.play('refill');
  announce(`进入第 ${levelOrdinal(nextId)} 关，${LEVEL_BY_ID[nextId].title}`);
}

function returnToClassicFromLevels() {
  if (overlayStack.includes('level-result')) closeOverlay('level-result', { restoreFocus: false });
  if (overlayStack.includes('levels')) closeOverlay('levels', { restoreFocus: false });
  switchMode('classic');
}

/* ------------------------------------------------------------------ */
/* 模式切换与重新开始                                                  */
/* ------------------------------------------------------------------ */
function resetRuntime() {
  clearTimeout(boardFxTimer);
  dom.boardWrap.classList.remove('is-shaking', 'is-full-clear', 'tier-1', 'tier-2', 'tier-3', 'tier-4');
  cancelEndingTransition();
  cancelDrag();
  selectedSlot = null;
  preview = null;
  locked = false;
  setInteractionLocked(false);
  suppressClickUntil = 0;
  cancelScoreTween();
  if (fx) fx.clearAll();
}

function switchMode(mode) {
  if (mode !== 'classic' && mode !== 'levels') return;
  if (overlayStack.length) return;
  if (endingPending) return;
  // 结算动画进行中不允许切换；已经结束时允许直接切走，开始另一模式的棋局
  if (locked && !current().gameOver) return;
  if (mode === activeMode) {
    if (mode === 'levels') {
      openLevelSelect();
      return;
    }
    if (current().gameOver) startNewGame(mode);
    return;
  }
  cancelDrag();
  selectedSlot = null;
  clearPreview();
  persist();
  activeMode = mode;
  save.activeMode = mode;
  if (mode === 'levels') {
    if (!engines.levels || engines.levels.status !== 'playing') engines.levels = new LevelEngine(selectedLevelId);
  } else if (engines[mode].gameOver) {
    engines[mode] = freshClassicEngine();
  }
  resetRuntime();
  renderAll();
  persist();
  sound.play('select');
  if (mode === 'levels') {
    announce('已切换到闯关模式');
    openLevelSelect();
  } else {
    announce('已切换到经典模式');
  }
}

function startNewGame(mode = activeMode) {
  if (overlayStack.length) return;
  if (endingPending) return;
  cancelDrag();
  selectedSlot = null;
  clearPreview();
  resetRuntime();
  if (mode === 'levels') {
    engines.levels = new LevelEngine(selectedLevelId);
    renderAll();
    persist();
    sound.play('refill');
    announce(`重新开始第 ${levelOrdinal(selectedLevelId)} 关`);
    return;
  }
  engines.classic = freshClassicEngine();
  renderAll();
  persist();
  sound.play('refill');
  announce('新的一局开始了');
}

/* ------------------------------------------------------------------ */
/* 弹层                                                                */
/* ------------------------------------------------------------------ */
function overlaySheet(name) {
  const el = overlayEls[name];
  return el ? el.querySelector('.sheet') : null;
}

function focusFirstInOverlay(name) {
  const sheet = overlaySheet(name);
  if (!sheet) return;
  const target = sheet.querySelector('[data-autofocus]') || sheet;
  window.setTimeout(() => {
    try {
      target.focus({ preventScroll: true });
    } catch {
      /* noop */
    }
  }, 60);
}

function openOverlay(name) {
  const el = overlayEls[name];
  if (!el || overlayStack.includes(name)) return;
  let meta = overlayMeta.get(name);
  if (!meta) {
    meta = { timer: 0, lastFocus: null };
    overlayMeta.set(name, meta);
  }
  clearTimeout(meta.timer);
  meta.lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  // 按叠加顺序递增层级：从结算面板打开的菜单/说明/确认框必须显示在它上层
  el.style.zIndex = String(1000 + overlayStack.length * 10);
  el.hidden = false;
  void el.offsetWidth;
  el.classList.add('is-open');
  overlayStack.push(name);
  document.body.style.overflow = 'hidden';
  invalidateBoardGeometry();
  focusFirstInOverlay(name);
  if (name === 'menu') updateMenuUi();
}

function closeOverlay(name, { restoreFocus = true } = {}) {
  const idx = overlayStack.lastIndexOf(name);
  if (idx < 0) return;
  overlayStack.splice(idx, 1);
  const el = overlayEls[name];
  el.classList.remove('is-open');
  if (name === 'gameover' || name === 'level-result') cancelEndingTransition();
  const meta = overlayMeta.get(name) || { timer: 0, lastFocus: null };
  clearTimeout(meta.timer);
  meta.timer = window.setTimeout(() => {
    el.hidden = true;
  }, isReduced() ? 20 : 250);
  overlayMeta.set(name, meta);
  if (name === 'howto') {
    save.prefs.seenHowTo = true;
    persist();
  }
  if (!overlayStack.length) document.body.style.overflow = '';
  invalidateBoardGeometry();
  if (restoreFocus) {
    let target = meta.lastFocus;
    if (!target || !document.contains(target) || target.offsetParent === null) target = dom.btnMenu;
    window.setTimeout(() => {
      if (overlayStack.length) {
        const top = overlayStack[overlayStack.length - 1];
        if (top === 'gameover' || top === 'level-result') focusFirstInOverlay(top);
        return;
      }
      try {
        target.focus({ preventScroll: true });
      } catch {
        /* noop */
      }
    }, 50);
  }
}

function closeTopOverlay() {
  const name = overlayStack[overlayStack.length - 1];
  if (!name) return;
  // v1.6：结束面板必须由“重新开始/菜单”处理，不能用 Esc/遮罩关掉回看棋盘
  if (name === 'gameover' || name === 'level-result') return;
  closeOverlay(name);
}

function trapFocus(e) {
  const name = overlayStack[overlayStack.length - 1];
  const el = overlayEls[name];
  if (!el) return;
  const sheet = el.querySelector('.sheet');
  const nodes = [...sheet.querySelectorAll('button, input, [href], [tabindex]:not([tabindex="-1"])')].filter(
    (n) => !n.disabled && n.offsetParent !== null,
  );
  if (!nodes.length) {
    e.preventDefault();
    sheet.focus();
    return;
  }
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (e.shiftKey) {
    if (document.activeElement === first || document.activeElement === sheet || !sheet.contains(document.activeElement)) {
      e.preventDefault();
      last.focus();
    }
  } else if (document.activeElement === last || !sheet.contains(document.activeElement)) {
    e.preventDefault();
    first.focus();
  }
}

function updateMenuUi() {
  dom.statBest.textContent = fmt(Math.max(save.stats.best, save.classic.best));
  dom.statGames.textContent = fmt(save.stats.games);
  dom.statCombo.textContent = fmt(save.stats.maxCombo);
  dom.statLines.textContent = fmt(save.stats.totalLines);
  syncPrefsUi();
}

function openMenu() {
  updateMenuUi();
  openOverlay('menu');
}

/* ------------------------------------------------------------------ */
/* Toast 与分享                                                        */
/* ------------------------------------------------------------------ */
function showToast(message, duration = 2100) {
  dom.toast.textContent = message;
  dom.toast.classList.add('is-show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => dom.toast.classList.remove('is-show'), duration);
}

async function copyText(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 降级到 execCommand */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

async function shareResult() {
  const eng = current();
  const modeLabel = '经典模式';
  const text = `我在《木息方块》${modeLabel}拿到了 ${fmt(eng.score)} 分，消除 ${fmt(eng.lines)} 条线，最高连击 ×${fmt(eng.maxCombo)}。来一起摆三块木头吧。`;
  if (navigator.share) {
    try {
      await navigator.share({ title: '木息方块', text });
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  const ok = await copyText(text);
  showToast(ok ? '成绩文案已复制，去分享吧' : '复制没成功，可以截图分享这局成绩');
}

/* ------------------------------------------------------------------ */
/* 事件绑定                                                            */
/* ------------------------------------------------------------------ */
function bindEvents() {
  // 第一次用户手势解锁声音
  window.addEventListener(
    'pointerdown',
    () => {
      if (!sound.ctx || sound.ctx.state !== 'running') {
        sound.setPrefs(audioPrefs());
        sound.unlock();
      }
    },
    { capture: true, passive: true },
  );
  window.addEventListener(
    'keydown',
    () => {
      if (!sound.ctx || sound.ctx.state !== 'running') {
        sound.setPrefs(audioPrefs());
        sound.unlock();
      }
    },
    { capture: true },
  );

  // 托盘
  traySlots.forEach((slot) => {
    slot.addEventListener('pointerdown', onSlotPointerDown);
    slot.addEventListener('click', onSlotClick);
    slot.addEventListener('contextmenu', (e) => e.preventDefault());
  });
  window.addEventListener('pointermove', onWindowPointerMove, { passive: false });
  window.addEventListener('pointerup', onWindowPointerUp, { passive: true });
  window.addEventListener('pointercancel', onWindowPointerCancel, { passive: true });
  window.addEventListener('blur', () => {
    if (drag) cancelDrag();
  });

  // 棋盘点选
  dom.board.addEventListener('pointermove', onBoardPointerMove);
  dom.board.addEventListener('pointerleave', onBoardPointerLeave);
  dom.board.addEventListener('click', onBoardClick);
  dom.board.addEventListener('contextmenu', (e) => e.preventDefault());

  // 顶栏
  dom.btnSound.addEventListener('click', () => {
    ensureAudio();
    if (save.prefs.muted || (!save.prefs.sfx && !save.prefs.ambience)) {
      save.prefs.muted = false;
      if (!save.prefs.sfx && !save.prefs.ambience) {
        save.prefs.sfx = true;
        save.prefs.ambience = true;
      }
    } else {
      save.prefs.muted = true;
    }
    applyPrefs();
    persist();
    if (!audioIconMuted()) {
      sound.unlock();
      sound.play('ui');
    }
    if (overlayStack.includes('menu')) updateMenuUi();
  });

  dom.btnMenu.addEventListener('click', () => {
    if (endingPending || (locked && !current().gameOver)) return;
    ensureAudio();
    sound.play('ui');
    openMenu();
  });

  // 模式切换
  dom.tabClassic.addEventListener('click', () => {
    ensureAudio();
    switchMode('classic');
  });
  dom.tabLevels.addEventListener('click', () => {
    ensureAudio();
    if (activeMode === 'levels') {
      if (overlayStack.length) return;
      if (locked && !current().gameOver) return;
      openLevelSelect();
    } else {
      switchMode('levels');
    }
  });

  // 闯关：选关、重试、下一关与返回经典
  dom.levelMap.addEventListener('click', (e) => {
    const card = e.target.closest('.level-card');
    if (!card) return;
    ensureAudio();
    chooseLevelFromMap(card.dataset.levelId);
  });
  dom.btnLevelsClassic.addEventListener('click', () => {
    ensureAudio();
    sound.play('ui');
    returnToClassicFromLevels();
  });
  dom.btnLevelNext.addEventListener('click', () => {
    ensureAudio();
    sound.play('select');
    goNextLevel();
  });
  dom.btnLevelRetry.addEventListener('click', () => {
    ensureAudio();
    retryCurrentLevel();
  });
  dom.btnLevelSelect.addEventListener('click', () => {
    ensureAudio();
    sound.play('ui');
    openLevelSelect();
  });
  dom.btnLevelResultClassic.addEventListener('click', () => {
    ensureAudio();
    sound.play('ui');
    returnToClassicFromLevels();
  });

  // 玩法说明
  dom.btnHowtoStart.addEventListener('click', () => {
    ensureAudio();
    sound.play('select');
    closeOverlay('howto');
  });
  dom.btnShowHowto.addEventListener('click', () => {
    ensureAudio();
    closeOverlay('menu', { restoreFocus: false });
    openOverlay('howto');
  });

  // 菜单开关
  dom.prefSfx.addEventListener('change', () => {
    save.prefs.sfx = dom.prefSfx.checked;
    if (save.prefs.sfx) {
      if (save.prefs.muted) save.prefs.muted = false;
      ensureAudio();
      sound.play('ui');
    }
    applyPrefs();
    persist();
    if (overlayStack.includes('menu')) updateMenuUi();
  });
  dom.prefAmbience.addEventListener('change', () => {
    save.prefs.ambience = dom.prefAmbience.checked;
    if (save.prefs.ambience) {
      if (save.prefs.muted) save.prefs.muted = false;
      ensureAudio();
    }
    applyPrefs();
    persist();
    if (overlayStack.includes('menu')) updateMenuUi();
  });
  dom.prefHaptics.addEventListener('change', () => {
    save.prefs.haptics = dom.prefHaptics.checked;
    applyPrefs();
    persist();
    if (dom.prefHaptics.checked) vibrate(10);
  });
  dom.prefMotion.addEventListener('change', () => {
    save.prefs.reduceMotion = dom.prefMotion.checked;
    applyPrefs();
    persist();
  });

  // 木色
  dom.toneGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.tone-swatch');
    if (!btn) return;
    const tone = btn.dataset.tone;
    if (!TONES.includes(tone) || save.prefs.tone === tone) return;
    ensureAudio();
    save.prefs.tone = tone;
    applyPrefs({ palette: true });
    persist();
    sound.play('ui');
  });

  // 重新开始
  dom.btnRestart.addEventListener('click', () => {
    ensureAudio();
    sound.play('ui');
    openOverlay('confirm');
  });
  dom.btnConfirmCancel.addEventListener('click', () => {
    sound.play('ui');
    closeOverlay('confirm');
  });
  dom.btnConfirmOk.addEventListener('click', () => {
    ensureAudio();
    sound.play('select');
    closeOverlay('confirm', { restoreFocus: false });
    closeOverlay('menu', { restoreFocus: false });
    if (overlayStack.includes('gameover')) closeOverlay('gameover', { restoreFocus: false });
    window.setTimeout(() => {
      if (!overlayStack.length) {
        startNewGame(activeMode);
        showToast('棋盘已清空，重新开始');
      }
    }, 10);
  });

  // 结算
  dom.btnAgain.addEventListener('click', () => {
    ensureAudio();
    sound.play('select');
    closeOverlay('gameover', { restoreFocus: false });
    window.setTimeout(() => {
      if (!overlayStack.length) startNewGame(activeMode);
    }, 10);
  });
  dom.btnShare.addEventListener('click', () => {
    ensureAudio();
    shareResult();
  });
  dom.btnResultMenu.addEventListener('click', () => {
    ensureAudio();
    sound.play('ui');
    openOverlay('menu');
  });

  // 背景与关闭按钮
  document.querySelectorAll('[data-close]').forEach((el) => {
    el.addEventListener('click', () => {
      const name = el.dataset.close;
      if (name === 'confirm') {
        sound.play('ui');
        closeOverlay('confirm');
      } else closeOverlay(name);
    });
  });

  // 全局键盘
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (overlayStack.length) {
        e.preventDefault();
        closeTopOverlay();
      } else if (drag) {
        cancelDrag();
      } else if (selectedSlot !== null) {
        deselect();
      }
      return;
    }
    if (e.key === 'Tab' && overlayStack.length) trapFocus(e);
  });

  // 尺寸变化时重新排布托盘与粒子画布
  window.addEventListener('resize', () => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      invalidateBoardGeometry();
      if (!drag) {
        renderTray({ relayout: true });
        if (selectedSlot !== null) updateSelectionUi();
      }
      if (fx) fx.resize();
    });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (drag) cancelDrag();
      persist();
    } else {
      invalidateBoardGeometry();
      if (fx) fx.resize();
    }
  });
  window.addEventListener('pagehide', persist);
  if (typeof reduceMedia.addEventListener === 'function') {
    reduceMedia.addEventListener('change', () => applyPrefs());
  }
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */
function init() {
  overlayEls.howto = dom.howto;
  overlayEls.menu = dom.menu;
  overlayEls.gameover = dom.gameover;
  overlayEls.levels = dom.levels;
  overlayEls['level-result'] = dom.levelResult;
  overlayEls.confirm = dom.confirm;

  buildBoard();
  initEngines();

  fx = new FxLayer({ layer: dom.fxLayer, canvas: dom.fxCanvas, textHost: dom.fxText });
  fx.setReduced(isReduced());

  applyPrefs();
  locked = false;
  selectedSlot = null;
  renderAll();
  persist();
  bindEvents();

  // 首帧布局稳定后再量一次尺寸并重排托盘
  requestAnimationFrame(() => {
    if (fx) fx.resize();
    if (!drag) {
      renderTray({ relayout: true });
      if (selectedSlot !== null) updateSelectionUi();
    }
  });

  // 空闲时预热音频，避免首次按住木块时才创建 AudioContext/噪声缓冲造成卡顿
  const prepareSound = () => sound.prepare();
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(prepareSound, { timeout: 900 });
  } else {
    window.setTimeout(prepareSound, 350);
  }

  if (!save.prefs.seenHowTo) {
    save.prefs.seenHowTo = true;
    persist();
    openOverlay('howto');
  }

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      invalidateBoardGeometry();
      if (!drag) {
        renderTray({ relayout: true });
        if (selectedSlot !== null) updateSelectionUi();
      }
      if (fx) fx.resize();
    }).catch(() => {});
  }

  // 只读调试接口，便于自动化验收与问题排查
  if (typeof window !== 'undefined') {
    window.__MUXI__ = {
      version: 1,
      audio: () => ({
        hasContext: Boolean(sound.ctx),
        state: sound.ctx ? sound.ctx.state : 'none',
        sfxOn: sound.sfxOn,
        ambienceOn: sound.ambienceOn,
        lastSfx: sound.lastSfx,
        lastSfxAt: sound.lastSfxAt,
      }),
      snapshot: () => ({
        activeMode,
        locked,
        ending: {
          kind: dom.body.dataset.endingKind || null,
          pending: endingPending,
          grace: Boolean(endingGrace),
          holding: Boolean(endingGrace?.holding),
          fadeMs: Number(dom.body.style.getPropertyValue('--ending-fade-ms').replace('ms', '')) || 0,
        },
        selectedSlot,
        classic: engines.classic.toJSON(),
        levels: {
          ...engines.levels.toJSON(),
          selected: selectedLevelId,
          records: Object.fromEntries(
            Object.entries(save.levels.records).map(([id, record]) => [id, { ...record }]),
          ),
          remainingMoves: engines.levels.remainingMoves,
          goalMet: engines.levels.goalMet,
          goalParts: engines.levels.goalParts(),
          gameOver: engines.levels.gameOver,
          outcome: levelOutcome ? { ...levelOutcome } : null,
        },
        prefs: { ...save.prefs },
        stats: { ...save.stats },
        overlayStack: [...overlayStack],
      }),
    };
  }
}

init();
