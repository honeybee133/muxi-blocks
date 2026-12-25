import {
  BOARD_SIZE,
  SHAPE_BY_ID,
  SNAP_TOLERANCE_CELLS,
  canPlace,
  findNearestPlacement,
  fullRowsAndCols,
} from '../core/engine.js';
import {
  cellAtPoint,
  computeConfirmLayout,
  computeHowtoLayout,
  computeMenuLayout,
  computeResultLayout,
  computeLayout,
  hitRect,
  howtoPageCount,
  pointInBoard,
  pieceBox,
} from './layout.js';
import { MiniAudio } from './audio.js';
import { MiniEffects } from './effects.js';
import { GameSession, STAGE_UP_MESSAGES } from './session.js';
import { clamp, formatNumber, tonePalette } from './tokens.js';
import { renderFrame } from './renderer.js';

const TOUCH_PICKUP_GAP_CELLS = 1.4;
const TONE_ORDER = ['honey', 'amber', 'cherry', 'plum', 'moss'];

function touchPoint(t) {
  return {
    x: Number(t.clientX ?? t.pageX ?? 0),
    y: Number(t.clientY ?? t.pageY ?? 0),
    id: t.identifier ?? 0,
  };
}

function findTouch(list, id) {
  if (!list) return null;
  for (const t of list) {
    if ((t.identifier ?? 0) === id) return touchPoint(t);
  }
  return null;
}

function fmt(n) {
  return String(Math.round(Number(n) || 0));
}

function calloutFor(result) {
  const { lines, comboAfter, openingBonus, allClear } = result;
  const tier = Math.min(4, Math.max(1, lines));
  const comboText = comboAfter > 1 ? ` · 连击 ×${comboAfter}` : '';
  if (allClear) {
    const bits = [result.swept > 0 ? '清风收尾 · 整屏 64 格' : '整屏 64 格'];
    if (openingBonus > 0) bits.push(`开门红 +${fmt(openingBonus)}`);
    if (comboAfter > 1) bits.push(`连击 ×${comboAfter}`);
    return { main: '清屏!', sub: bits.join(' · '), tone: 'hot', audio: 'big', tier: 4, fullClear: true };
  }
  if (openingBonus > 0) {
    return {
      main: '开门红!',
      sub: `${lines >= 2 ? `${lines} 线齐消 · ` : '首次消线 · '}额外 +${fmt(openingBonus)}`,
      tone: 'hot',
      audio: 'opening',
      tier: Math.max(2, tier),
      opening: true,
    };
  }
  if (lines >= 4) return { main: '完美!', sub: `${lines >= 5 ? `${lines} 线齐消` : '四线齐消'}${comboText}`, tone: 'hot', audio: 'big', tier: 4 };
  if (lines === 3) return { main: '惊艳!', sub: `三线齐消${comboText}`, tone: comboAfter >= 3 ? 'hot' : 'gold', audio: 'mid', tier: 3 };
  if (lines === 2) return { main: '漂亮!', sub: `双线消除${comboText}`, tone: comboAfter >= 4 ? 'hot' : 'gold', audio: 'mid', tier: 2 };
  if (comboAfter >= 3) {
    return {
      main: `连击 ×${comboAfter}`,
      sub: comboAfter >= 5 ? '手感正热' : '节奏来了',
      tone: comboAfter >= 5 ? 'hot' : 'silver',
      audio: 'combo',
      tier: comboAfter >= 5 ? 3 : 2,
    };
  }
  return null;
}

function quoteFor(result) {
  if (result.comboAfter >= 5 || (result.lines >= 3 && result.bonus >= 300)) return '「连击不是运气，是你一步一步摆出来的。」';
  if (result.scoreAfter >= 500) return '「留一点空，是给下一组木头的余地。」';
  return '「慢一点，反而摆得更远。」';
}

function desiredOrigin(shape, cellRow, cellCol) {
  return {
    row: clamp(cellRow - Math.floor((shape.h - 1) / 2), 0, BOARD_SIZE - shape.h),
    col: clamp(cellCol - Math.floor((shape.w - 1) / 2), 0, BOARD_SIZE - shape.w),
  };
}

/**
 * 小游戏界面控制器：输入、流程、动画、音效、弹层和渲染调度都在这里。
 * 规则和存档在 GameSession；Canvas 绘制在 renderer.js。
 */
export class MiniGameApp {
  constructor(platform, { audio } = {}) {
    this.platform = platform;
    this.ctx = platform.ctx;
    this.now = platform.now;
    this.audio = audio || new MiniAudio(platform.wx);
    this.session = new GameSession({
      storage: platform.storage,
      now: () => new Date(this.now()),
      randomSeed: platform.newSeed,
    });
    this.session.init();

    this.effects = new MiniEffects();
    this.selectedSlot = null;
    this.preview = null;
    this.drag = null;
    this.touchId = null;
    this.touchKind = null;
    this.touchConsumed = false;
    this.locked = false;
    this.ending = null;
    this.result = null;
    this.overlays = [];
    this.howtoPage = 0;
    this.modalAt = {};
    this.toast = null;
    this.hintFlash = null;
    this.trayEntranceAt = 0;
    this.scoreDisplay = this.session.current().score;
    this.scoreTween = null;
    this.pendingTone = null;
    this.rafId = null;
    this.hidden = false;
    this.activeModalAt = 0;

    this.layoutInfo = this._readLayoutInfo();
    this.layout = computeLayout(this.layoutInfo);
    this._applyPrefs();
    this._bindPlatform();

    if (!this.session.save.prefs.seenHowTo) {
      this.openHowto(0);
      this.session.markHowtoSeen();
    }
    this._invalidate();
  }

  _readLayoutInfo() {
    const p = this.platform;
    return { width: p.width, height: p.height, safeArea: p.safeArea, pixelRatio: p.pixelRatio };
  }

  _bindPlatform() {
    const p = this.platform;
    p.onTouch({
      start: (event) => this.onTouchStart(event),
      move: (event) => this.onTouchMove(event),
      end: (event) => this.onTouchEnd(event),
      cancel: (event) => this.onTouchCancel(event),
    });
    p.onHide(() => this.onHide());
    p.onShow(() => this.onShow());
    p.onResize((info) => this.onResize(info));
    if (typeof p.onAudioInterruptionBegin === 'function') {
      p.onAudioInterruptionBegin(() => this.audio.interrupt());
      p.onAudioInterruptionEnd(() => this.audio.resumeAfterInterruption());
    }
    if (typeof p.setShareHandler === 'function') {
      p.setShareHandler(() => this.sharePayloadForMenu());
    }
    if (typeof p.onBack === 'function') p.onBack(() => this.handleBack());
  }

  start() {
    this._invalidate();
  }

  destroy() {
    if (this.rafId !== null) this.platform.caf(this.rafId);
    this.rafId = null;
    this.audio.destroy?.();
  }

  // ------------------------------------------------------------------
  // 偏好与通用状态
  // ------------------------------------------------------------------
  get prefs() {
    return this.session.save.prefs;
  }

  _audioPrefs() {
    return { muted: this.prefs.muted, sfx: this.prefs.sfx, ambience: this.prefs.ambience };
  }

  _soundMuted() {
    return this.prefs.muted || (!this.prefs.sfx && !this.prefs.ambience);
  }

  _applyPrefs() {
    this.audio.setPrefs(this._audioPrefs());
    this.effects.setReduced(this.prefs.reduceMotion);
  }

  _ensureAudio() {
    this.audio.setPrefs(this._audioPrefs());
    this.audio.unlock();
  }

  _haptic(type = 'light') {
    if (!this.prefs.haptics) return;
    this.platform.haptic(type);
  }

  _showToast(text, duration = 1800) {
    this.toast = { text, start: this.now(), duration };
  }

  _flashHint(text, ms = 1800) {
    this.hintFlash = { text, until: this.now() + ms };
  }

  _invalidate() {
    this.dirty = true;
    if (this.rafId !== null || this.hidden) return;
    this.rafId = this.platform.raf(() => this._frame());
  }

  _frame() {
    this.rafId = null;
    if (this.hidden) return;
    const now = this.now();
    this._update(now);
    renderFrame(this.ctx, this.layout, this._buildView(now));
    if (this._needsAnimation(now)) this._invalidate();
  }

  _needsAnimation(now) {
    if (this.ending) return true;
    if (this.scoreTween) return true;
    if (this.pendingTone) return true;
    if (this.toast && now < this.toast.start + this.toast.duration + 30) return true;
    if (this.trayEntranceAt && now < this.trayEntranceAt + 360) return true;
    if (this.effects.hasActive(now)) return true;
    if (this.overlays.length) {
      const top = this.overlays[this.overlays.length - 1];
      const at = this.modalAt[top] || 0;
      if (now < at + 280) return true;
    }
    return false;
  }

  _update(now) {
    if (this.scoreTween) {
      const t = clamp((now - this.scoreTween.start) / this.scoreTween.duration, 0, 1);
      const e = 1 - Math.pow(1 - t, 3);
      this.scoreDisplay = Math.round(this.scoreTween.from + (this.scoreTween.to - this.scoreTween.from) * e);
      if (t >= 1) {
        this.scoreDisplay = this.scoreTween.to;
        this.scoreTween = null;
      }
    }
    if (this.ending && now >= this.ending.start + this.ending.duration) {
      const pending = this.ending.resultView;
      this.ending = null;
      this.result = pending;
      this.overlays.push('gameover');
      this.modalAt.gameover = now;
      this.activeModalAt = now;
    }
    if (this.pendingTone && now >= this.pendingTone.at) {
      this.session.setTone(this.pendingTone.tone);
      this.pendingTone = null;
    }
    if (this.toast && now >= this.toast.start + this.toast.duration) this.toast = null;
    if (this.hintFlash && now >= this.hintFlash.until) this.hintFlash = null;
    this.effects.prune(now);
  }

  _hintText(now) {
    const drag = this.drag;
    if (drag) {
      if (!drag.active) return '拖到棋盘上，松手吸附 · 点一下可选中';
      if (drag.target && drag.target.valid) {
        if (this.preview && this.preview.lines > 0) return `松手后消除 ${this.preview.lines} 条线`;
        return drag.target.assisted ? '已帮你对齐最近可放位置 · 拖远取消' : '松手吸附到高亮位置 · 拖远取消';
      }
      return '这里放不下 · 换个位置试试';
    }
    if (this.hintFlash && now < this.hintFlash.until) return this.hintFlash.text;
    if (this.selectedSlot !== null) {
      const id = this.session.current().pieces[this.selectedSlot];
      const shape = id ? SHAPE_BY_ID[id] : null;
      if (shape) return `已选中${shape.label}，点击棋盘放下`;
    }
    return '拖动木块到棋盘 · 木块不能旋转';
  }

  _buildView(now) {
    const eng = this.session.current();
    const endingProgress = this.ending
      ? clamp((now - this.ending.start) / this.ending.duration, 0, 1)
      : 0;
    const top = this.overlays[this.overlays.length - 1];
    return {
      now,
      pixelRatio: this.layoutInfo.pixelRatio || 1,
      palette: tonePalette(this.prefs.tone),
      tone: this.prefs.tone,
      prefs: this.prefs,
      stats: this.session.save.stats,
      mode: this.session.activeMode,
      today: this.session.today,
      board: eng.board,
      pieces: eng.pieces,
      score: eng.score,
      scoreDisplay: this.scoreDisplay,
      combo: eng.combo,
      best: this.session.bestFor(),
      soundMuted: this._soundMuted(),
      selectedSlot: this.selectedSlot,
      drag: this.drag,
      preview: this.preview,
      hint: this._hintText(now),
      toast: this.toast,
      trayEntranceAt: this.trayEntranceAt,
      effects: this.effects,
      overlays: this.overlays,
      ending: this.ending ? { progress: endingProgress } : null,
      result: this.result,
      howtoPage: this.howtoPage,
      activeModalAt: this.modalAt[top] || this.activeModalAt || now,
      hideGame: false,
    };
  }

  // ------------------------------------------------------------------
  // 生命周期
  // ------------------------------------------------------------------
  onHide() {
    this.hidden = true;
    if (this.rafId !== null) this.platform.caf(this.rafId);
    this.rafId = null;
    this._cancelDrag();
    this.touchId = null;
    this.touchKind = null;
    this.touchConsumed = false;
    this.session.persist();
    this.audio.pause();
  }

  onShow() {
    this.hidden = false;
    this.audio.resume();
    this.layoutInfo = this._readLayoutInfo();
    this.layout = computeLayout(this.layoutInfo);
    const changed = this.session.refreshDateIfNeeded();
    if (changed && this.session.activeMode === 'daily') {
      this._resetRuntime();
      this.overlays = [];
      this._showToast('新的一天 · 每日棋局已更新', 2100);
    }
    this._invalidate();
  }

  onResize(info) {
    if (info) this.layoutInfo = info;
    else this.layoutInfo = this._readLayoutInfo();
    this._cancelDrag();
    this.touchId = null;
    this.touchKind = null;
    this.touchConsumed = false;
    this.layout = computeLayout(this.layoutInfo);
    this._invalidate();
  }

  handleBack() {
    if (this.ending) return;
    if (this.overlays.length) {
      const top = this.overlays[this.overlays.length - 1];
      if (top === 'gameover') return;
      if (top === 'confirm') this._closeConfirm();
      else if (top === 'howto') this._finishHowto();
      else if (top === 'menu') this._closeMenu();
      return;
    }
    if (this.drag) {
      this._cancelDrag();
      this._invalidate();
      return;
    }
    if (this.selectedSlot !== null) {
      this.selectedSlot = null;
      this.preview = null;
      this.audio.play('ui');
      this._invalidate();
      return;
    }
    if (!this.locked) this.openMenu();
  }

  _resetRuntime() {
    this.effects.reset();
    this.selectedSlot = null;
    this.preview = null;
    this.drag = null;
    this.touchId = null;
    this.touchConsumed = true;
    this.locked = false;
    this.ending = null;
    this.result = null;
    this.pendingTone = null;
    this.scoreTween = null;
    this.scoreDisplay = this.session.current().score;
    this.hintFlash = null;
    this.toast = null;
    this.trayEntranceAt = 0;
  }

  // ------------------------------------------------------------------
  // 触摸输入
  // ------------------------------------------------------------------
  onTouchStart(event) {
    const list = event.changedTouches || event.touches;
    if (!list || !list.length || this.touchId !== null) return;
    const p = touchPoint(list[0]);
    this.touchId = p.id;
    this.touchConsumed = true;
    this.touchKind = null;
    this.audio.unlock();
    this.audio.setPrefs(this._audioPrefs());
    const now = this.now();
    if (this.ending) return;

    if (this.overlays.length) {
      this._handleModalTap(p.x, p.y);
      return;
    }

    if (hitRect(this.layout.soundBtn, p.x, p.y, 4)) {
      this._toggleMute();
      return;
    }
    if (hitRect(this.layout.menuBtn, p.x, p.y, 4)) {
      if (!this.locked) {
        this.audio.play('ui');
        this.openMenu();
      }
      return;
    }
    if (hitRect(this.layout.tabClassic, p.x, p.y, 2)) {
      this._switchMode('classic');
      return;
    }
    if (hitRect(this.layout.tabDaily, p.x, p.y, 2)) {
      this._switchMode('daily');
      return;
    }
    for (let i = 0; i < 3; i += 1) {
      if (hitRect(this.layout.slots[i], p.x, p.y, 2)) {
        if (this.locked || !this.session.current().pieces[i]) return;
        this.touchConsumed = false;
        this.touchKind = 'slot';
        this._startDrag(i, p.id, p.x, p.y, now);
        return;
      }
    }
    if (!this.locked && this.selectedSlot !== null && pointInBoard(this.layout, p.x, p.y)) {
      this.touchConsumed = false;
      this.touchKind = 'board';
      return;
    }
  }

  onTouchMove(event) {
    if (this.touchId === null || this.touchConsumed) return;
    const list = event.touches && event.touches.length ? event.touches : event.changedTouches;
    const p = findTouch(list, this.touchId);
    if (!p) return;
    const d = this.drag;
    if (!d) return;
    this._moveGhost(d, p.x, p.y);
    if (!d.active) {
      if (Math.hypot(p.x - d.startX, p.y - d.startY) >= 3) {
        d.active = true;
        if (this.selectedSlot !== null) this.selectedSlot = null;
        this.preview = null;
        this.audio.play('pick');
        this._flashHint('拖到棋盘上，松手吸附 · 拖远取消', 4000);
        this._haptic('light');
      }
    }
    if (d.active) this._updateDrag(d, p.x, p.y);
    this._invalidate();
  }

  onTouchEnd(event) {
    if (this.touchId === null) return;
    const list = event.changedTouches;
    const p = findTouch(list, this.touchId);
    if (!p) return;
    const id = this.touchId;
    this.touchId = null;
    if (this.touchConsumed) {
      this.touchConsumed = false;
      return;
    }
    if (this.touchKind === 'slot') {
      const d = this.drag;
      this.touchKind = null;
      if (!d) return;
      if (!d.active) {
        this.drag = null;
        this.preview = null;
        this._selectSlot(d.pieceIndex);
        this._invalidate();
        return;
      }
      this._moveGhost(d, p.x, p.y);
      this._updateDrag(d, p.x, p.y);
      this.drag = null;
      this.preview = null;
      if (d.target && d.target.valid) {
        this._commitPlace(d.pieceIndex, d.target.row, d.target.col);
      } else {
        this.audio.play('invalid');
        this._flashHint('这里放不下 · 换个位置试试', 1600);
        this._invalidate();
      }
      return;
    }
    if (this.touchKind === 'board') {
      this.touchKind = null;
      if (this.locked || this.selectedSlot === null) return;
      const shapeId = this.session.current().pieces[this.selectedSlot];
      const shape = shapeId ? SHAPE_BY_ID[shapeId] : null;
      if (!shape) {
        this.selectedSlot = null;
        return;
      }
      const cell = cellAtPoint(this.layout, p.x, p.y);
      const origin = desiredOrigin(shape, cell.row, cell.col);
      this.preview = null;
      if (!canPlace(this.session.current().board, shape, origin.row, origin.col)) {
        this.audio.play('invalid');
        this._haptic('light');
        this._flashHint('这里放不下，换个位置或换一块木头试试', 1700);
        this._invalidate();
        return;
      }
      this._commitPlace(this.selectedSlot, origin.row, origin.col);
    }
  }

  onTouchCancel(event) {
    if (this.touchId === null) return;
    if (event && event.changedTouches) {
      const p = findTouch(event.changedTouches, this.touchId);
      if (!p) return;
    }
    this.touchId = null;
    this.touchConsumed = false;
    this.touchKind = null;
    if (this.drag) {
      this._cancelDrag();
      this._invalidate();
    }
  }

  _cancelDrag() {
    this.drag = null;
    this.preview = null;
    this.hintFlash = null;
  }

  _startDrag(pieceIndex, id, x, y, now) {
    const shapeId = this.session.current().pieces[pieceIndex];
    const shape = SHAPE_BY_ID[shapeId];
    if (!shape) return;
    const box = pieceBox(this.layout, shape);
    const g = this.layout.grid;
    this.preview = null;
    this.drag = {
      id,
      pieceIndex,
      shapeId,
      shape,
      startX: x,
      startY: y,
      x,
      y,
      active: false,
      target: null,
      ghostW: box.w,
      ghostH: box.h,
      lift: g.pitch * TOUCH_PICKUP_GAP_CELLS,
      ghostX: x - box.w / 2,
      ghostY: y - g.pitch * TOUCH_PICKUP_GAP_CELLS - box.h,
      tileId: pieceIndex + 2,
      startedAt: now,
    };
    this._invalidate();
  }

  _moveGhost(d, x, y) {
    d.x = x;
    d.y = y;
    d.ghostX = x - d.ghostW / 2;
    d.ghostY = y - d.lift - d.ghostH;
  }

  _updateDrag(d, x, y) {
    const g = this.layout.grid;
    const rawCol = (d.ghostX - g.x) / g.pitch;
    const rawRow = (d.ghostY - g.y) / g.pitch;
    const baseRow = Math.round(rawRow);
    const baseCol = Math.round(rawCol);
    const snap = findNearestPlacement(
      this.session.current().board,
      d.shape,
      rawRow,
      rawCol,
      SNAP_TOLERANCE_CELLS,
    );
    if (!snap) {
      d.target = { row: baseRow, col: baseCol, valid: false, assisted: false };
      this.preview = null;
      return;
    }
    const assisted = snap.row !== baseRow || snap.col !== baseCol;
    const temp = this.session.current().board.slice();
    const cells = [];
    for (const [dr, dc] of d.shape.cells) {
      const idx = (snap.row + dr) * BOARD_SIZE + snap.col + dc;
      temp[idx] = -1;
      cells.push(idx);
    }
    const lines = fullRowsAndCols(temp);
    d.target = { row: snap.row, col: snap.col, valid: true, assisted };
    this.preview = {
      row: snap.row,
      col: snap.col,
      shapeId: d.shapeId,
      assisted,
      cells,
      lineCells: lines.cells,
      lines: lines.rows.length + lines.cols.length,
    };
  }

  _selectSlot(index) {
    if (this.locked || !this.session.current().pieces[index]) return;
    this.hintFlash = null;
    if (this.selectedSlot === index) {
      this.selectedSlot = null;
      this.audio.play('ui');
    } else {
      this.selectedSlot = index;
      this.audio.play('select');
    }
    this.preview = null;
  }

  _toggleMute() {
    this.session.toggleMute();
    this._applyPrefs();
    if (!this._soundMuted()) {
      this._ensureAudio();
      this.audio.play('ui');
    }
    this._invalidate();
  }

  _switchMode(mode) {
    if (mode === this.session.activeMode) return;
    if (this.locked && !this.session.current().gameOver) return;
    if (this.overlays.length || this.ending) return;
    this._ensureAudio();
    const changed = this.session.switchMode(mode);
    if (!changed) return;
    this._resetRuntime();
    this._showToast(mode === 'daily' ? `每日棋局 · ${this.session.today.short}` : '已切换到经典模式', 1600);
    this.audio.play('select');
    this._invalidate();
  }

  // ------------------------------------------------------------------
  // 落子与结算
  // ------------------------------------------------------------------
  _centerOfCells(cells) {
    const g = this.layout.grid;
    let x = 0;
    let y = 0;
    for (const c of cells) {
      const row = Math.floor(c.index / BOARD_SIZE);
      const col = c.index % BOARD_SIZE;
      x += g.x + col * g.pitch + g.cell / 2;
      y += g.y + row * g.pitch + g.cell / 2;
    }
    return { x: x / Math.max(1, cells.length), y: y / Math.max(1, cells.length) };
  }

  _commitPlace(pieceIndex, row, col) {
    if (this.locked || this.ending) return false;
    const eng = this.session.current();
    const shapeId = eng.pieces[pieceIndex];
    const shape = shapeId ? SHAPE_BY_ID[shapeId] : null;
    if (!shape || !canPlace(eng.board, shape, row, col)) {
      this.audio.play('invalid');
      this._invalidate();
      return false;
    }
    const now = this.now();
    const beforeScore = eng.score;
    this.selectedSlot = null;
    this.preview = null;
    this.drag = null;
    this.hintFlash = null;

    const result = this.session.place(pieceIndex, row, col);
    if (!result) return false;
    this.locked = true;
    this.scoreTween = { from: beforeScore, to: result.scoreAfter, start: now, duration: 380 };
    this.audio.play('drop');
    this._haptic('light');
    const palette = tonePalette(this.prefs.tone);
    const geo = this.layout.grid;
    const boardCenter = { x: (geo.x + geo.right) / 2, y: (geo.y + geo.bottom) / 2 };
    const pieceCenter = this._centerOfCells(result.placedCells);
    const tier = Math.min(4, result.lines);
    const fullClear = Boolean(result.allClear);
    const reduce = Boolean(this.prefs.reduceMotion);

    if (result.lines > 0) {
      const callout = calloutFor(result);
      this.audio.play('clear', result.lines, result.comboAfter, fullClear);
      if (callout) this.audio.play('callout', callout.audio);
      const clearedForFx = result.cleared.map((c) => ({ index: c.index, tileId: c.tileId }));
      this.effects.burstClear({
        cleared: clearedForFx,
        rows: result.rows,
        cols: result.cols,
        origin: pieceCenter,
        tier: fullClear ? 4 : tier,
        fullBoard: fullClear,
        palette,
        now,
      });
      this.effects.floatAt({
        x: pieceCenter.x,
        y: pieceCenter.y - geo.cell * 0.35,
        text: fullClear ? `整屏 +${fmt(result.base)}` : `+${fmt(result.base)}`,
        variant: 'base',
        delay: reduce ? 0 : 20,
        duration: 620,
        now,
      });
      if (result.bonus > 0) {
        this.effects.floatAt({
          x: boardCenter.x,
          y: geo.y + geo.h * (result.openingBonus > 0 ? 0.5 : 0.57),
          text: `+${fmt(result.bonus)}`,
          variant: 'bonus',
          delay: reduce ? 0 : 40,
          duration: 920 + tier * 40,
          now,
        });
      }
      if (result.openingBonus > 0) {
        this.effects.floatAt({
          x: boardCenter.x,
          y: geo.y + geo.h * (result.bonus > 0 ? 0.63 : 0.57),
          text: `开门红 +${fmt(result.openingBonus)}`,
          variant: 'opening',
          delay: reduce ? 0 : result.bonus > 0 ? 130 : 30,
          duration: 1250,
          now,
        });
      }
      if (callout) {
        this.effects.showCallout({
          main: callout.main,
          sub: callout.sub,
          tone: callout.tone,
          tier: callout.tier,
          opening: Boolean(callout.opening),
          duration: reduce ? 900 : callout.opening || tier >= 3 ? 1300 : 1150,
          now,
        });
      }
      if (!reduce) {
        const power = fullClear ? 4 : Math.min(4, tier + (result.comboAfter >= 8 ? 2 : result.comboAfter >= 5 ? 1 : 0));
        this._haptic(power >= 4 || fullClear ? 'long' : power >= 2 ? 'medium' : 'light');
      }
    } else {
      this.effects.floatAt({
        x: pieceCenter.x,
        y: pieceCenter.y - geo.cell * 0.6,
        text: `+${fmt(result.base)}`,
        variant: 'base',
        duration: 600,
        now,
      });
    }

    if (result.rescue && Array.isArray(result.rescue.cells)) {
      this.effects.clearTileFlash(result.rescue.cells, now);
    }
    if (result.trayRefilled) {
      this.trayEntranceAt = now;
      this.audio.play('refill');
    }

    if (fullClear) {
      const tone = this.session.nextClearTone(result);
      if (tone && tone !== this.prefs.tone) this.pendingTone = { at: now + 180, tone };
    }

    const rescueCells = result.rescue && Array.isArray(result.rescue.cells) ? result.rescue.cells : [];
    if (rescueCells.length) {
      this._showToast(`清风整理：移走 ${rescueCells.length} 格木块`, 1800);
    } else if (!result.gameOver && result.trayRefilled && result.stageAfter > result.stageBefore) {
      const msg = STAGE_UP_MESSAGES[result.stageAfter];
      if (msg) this._showToast(msg, 2200);
    }

    if (result.gameOver) {
      this.locked = true;
      this.ending = {
        start: now,
        duration: reduce ? 140 : 600,
        resultView: this._buildResultView(result),
      };
      this.audio.play('gameover');
      this._haptic('long');
    } else {
      this.locked = false;
    }
    this._invalidate();
    return true;
  }

  _buildResultView(result) {
    const eng = this.session.current();
    const mode = result.mode;
    const newBest = result.newBest;
    const bestNow = this.session.bestFor(mode);
    const prevBest = result.baseline;
    let sub;
    if (newBest) sub = prevBest > 0 ? `超过了之前的 ${fmt(prevBest)} 分` : '第一次记录，就由你来写下';
    else sub = `${mode === 'daily' ? '今日最佳' : '历史最佳'} ${fmt(bestNow)} 分`;
    return {
      eyebrow: mode === 'daily' ? `每日棋局 · ${this.session.today.short}` : '本局结束',
      title: newBest ? '这一局，摆出了新纪录' : '摆到这里，也很好了',
      score: result.scoreAfter,
      newBest,
      sub,
      lines: eng.lines,
      combo: eng.maxCombo,
      pieces: eng.piecesPlaced,
      quote: quoteFor(result),
      mode,
    };
  }

  // ------------------------------------------------------------------
  // 弹层
  // ------------------------------------------------------------------
  _pushOverlay(name) {
    if (!this.overlays.includes(name)) this.overlays.push(name);
    this.modalAt[name] = this.now();
    this.activeModalAt = this.modalAt[name];
  }

  _popOverlay(name) {
    this.overlays = this.overlays.filter((n) => n !== name);
    const top = this.overlays[this.overlays.length - 1];
    this.activeModalAt = top ? this.modalAt[top] || this.now() : this.now();
  }

  openMenu() {
    if (this.ending) return;
    const allowed = this.overlays.length === 0 || (this.overlays.length === 1 && this.overlays[0] === 'gameover');
    if (!allowed) return;
    this._pushOverlay('menu');
    this.audio.play('ui');
    this._invalidate();
  }

  _closeMenu() {
    this._popOverlay('menu');
    this.audio.play('ui');
    this._invalidate();
  }

  openHowto(page = 0) {
    this._popOverlay('menu');
    this.howtoPage = clamp(page, 0, howtoPageCount() - 1);
    this._pushOverlay('howto');
    this._invalidate();
  }

  _finishHowto() {
    this._popOverlay('howto');
    this.session.markHowtoSeen();
    this.audio.play('select');
    this._invalidate();
  }

  _openConfirm() {
    this._pushOverlay('confirm');
    this.audio.play('ui');
    this._invalidate();
  }

  _closeConfirm() {
    this._popOverlay('confirm');
    this.audio.play('ui');
    this._invalidate();
  }

  _confirmRestart() {
    this.overlays = this.overlays.filter((n) => n !== 'confirm' && n !== 'menu' && n !== 'gameover');
    this.audio.play('select');
    this._startNewGame(this.session.activeMode);
    this._showToast('棋盘已清空，重新开始', 1700);
    this._invalidate();
  }

  _startNewGame(mode) {
    const now = this.now();
    this.session.startNewGame(mode);
    this._resetRuntime();
    this.trayEntranceAt = now;
    this.scoreDisplay = this.session.current().score;
    this.audio.play('refill');
  }

  _again() {
    this.overlays = this.overlays.filter((n) => n !== 'gameover');
    this.audio.play('select');
    this._startNewGame(this.session.activeMode);
    this._invalidate();
  }

  _handleModalTap(x, y) {
    const top = this.overlays[this.overlays.length - 1];
    if (top === 'howto') this._handleHowtoTap(x, y);
    else if (top === 'menu') this._handleMenuTap(x, y);
    else if (top === 'confirm') this._handleConfirmTap(x, y);
    else if (top === 'gameover') this._handleResultTap(x, y);
  }

  _handleHowtoTap(x, y) {
    const l = computeHowtoLayout(this.layout, this.howtoPage);
    if (hitRect(l.close, x, y, 4) || hitRect(l.next, x, y, 2)) {
      if (hitRect(l.close, x, y, 4)) {
        this._finishHowto();
        return;
      }
      this.audio.play('ui');
      if (this.howtoPage >= howtoPageCount() - 1) {
        this._finishHowto();
      } else {
        this.howtoPage += 1;
        this.modalAt.howto = this.now();
        this._invalidate();
      }
      return;
    }
    if (l.prev && hitRect(l.prev, x, y, 2)) {
      this.howtoPage = Math.max(0, this.howtoPage - 1);
      this.modalAt.howto = this.now();
      this.audio.play('ui');
      this._invalidate();
      return;
    }
    if (!hitRect(l.sheet, x, y, 0)) this._finishHowto();
  }

  _handleMenuTap(x, y) {
    const l = computeMenuLayout(this.layout);
    if (!hitRect(l.sheet, x, y, 0)) {
      this._closeMenu();
      return;
    }
    if (hitRect(l.close, x, y, 4)) {
      this._closeMenu();
      return;
    }
    for (let i = 0; i < TONE_ORDER.length; i += 1) {
      if (hitRect(l.tones[i], x, y, 1)) {
        const tone = TONE_ORDER[i];
        if (tone !== this.prefs.tone) {
          this.session.setTone(tone);
          this._applyPrefs();
          this.audio.play('ui');
          this._invalidate();
        }
        return;
      }
    }
    const keys = ['sfx', 'ambience', 'haptics', 'reduceMotion'];
    for (let i = 0; i < 4; i += 1) {
      if (hitRect(l.toggles[i], x, y, 1)) {
        const key = keys[i];
        const next = !this.prefs[key];
        this.prefs[key] = next;
        if ((key === 'sfx' || key === 'ambience') && next) {
          if (this.prefs.muted) this.prefs.muted = false;
          this._ensureAudio();
          this.audio.play('ui');
        }
        this.session.persist();
        this._applyPrefs();
        if (key === 'haptics' && next) this._haptic('light');
        this._invalidate();
        return;
      }
    }
    if (hitRect(l.howto, x, y, 2)) {
      this.openHowto(0);
      return;
    }
    if (hitRect(l.restart, x, y, 2)) {
      this._openConfirm();
    }
  }

  _handleConfirmTap(x, y) {
    const l = computeConfirmLayout(this.layout);
    if (hitRect(l.cancel, x, y, 2) || !hitRect(l.sheet, x, y, 0)) {
      this._closeConfirm();
      return;
    }
    if (hitRect(l.ok, x, y, 2)) {
      this._confirmRestart();
    }
  }

  _handleResultTap(x, y) {
    const l = computeResultLayout(this.layout);
    if (hitRect(l.again, x, y, 3)) {
      this._again();
      return;
    }
    if (hitRect(l.menu, x, y, 3)) {
      this.audio.play('ui');
      this.openMenu();
      return;
    }
    if (hitRect(l.share, x, y, 6)) {
      this.audio.play('ui');
      this._shareResult();
    }
  }

  // ------------------------------------------------------------------
  // 分享
  // ------------------------------------------------------------------
  sharePayloadForMenu() {
    if (this.result) {
      return {
        title: `我在木息方块拿下 ${formatNumber(this.result.score)} 分，来摆一局`,
      };
    }
    return { title: '木息方块 · 把三块木头，放进慢时光' };
  }

  _shareResult() {
    const result = this.result;
    if (!result) return;
    const title =
      result.mode === 'daily'
        ? `我在木息方块的每日棋局拿下 ${formatNumber(result.score)} 分`
        : `我在木息方块拿下 ${formatNumber(result.score)} 分，来摆一局`;
    const payload = { title };
    const p = this.platform;
    if (typeof p.captureShareImage === 'function') {
      const ratio = this.layoutInfo.pixelRatio || 1;
      const canvasW = p.canvas.width;
      const canvasH = p.canvas.height;
      const cropW = canvasW;
      const cropH = Math.min(canvasH, Math.round(canvasW * 0.8));
      const cropY = Math.max(0, Math.min(canvasH - cropH, Math.round(this.layout.height * 0.5 * ratio - cropH / 2)));
      p.captureShareImage({ x: 0, y: cropY, w: cropW, h: cropH }, (path) => {
        if (path) payload.imageUrl = path;
        p.share(payload);
      });
      return;
    }
    p.share(payload);
  }
}
