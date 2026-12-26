/**
 * M2 第一阶段：经典可玩页 + 真机探针 + Canvas 消除演出（M1 会话 / 存档 / 核心音效继续复用）。
 * 这是正式的“控制器 — 平台适配器 — Canvas 呈现”边界样张：
 *   - 规则只调用共享 GameEngine，不在界面重算分数；
 *   - wx 只经 runtime 进入；
 *   - 落子后立即提交状态，再请求重绘；没有 DOM 依赖。
 */
import {
  SHAPE_BY_ID,
  fullRowsAndCols,
} from '../../../game/src/core/engine.js';
import { LevelEngine } from '../../../game/src/core/level-engine.js';
import {
  DEFAULT_LEVEL_ID,
  LEVELS,
  LEVEL_COUNT,
  LEVEL_BY_ID,
  formatGoalProgress,
} from '../../../game/src/core/levels.js';
import {
  computeTouchDrag,
  computeTapTarget,
  DRAG_THRESHOLD_PX,
} from './input-math.js';
import {
  computeLayout,
  confirmLayout,
  diagActionRects,
  gameOverLayout,
  howtoLayout,
  levelResultLayout,
  levelSelectLayout,
  pointInRect,
  settingsLayout,
  slotRects,
  tabRects,
} from './layout.js';
import parityFixture from './parity-fixture.json';
import { parityMatches, runLevelProbe, runParityProbe } from './parity.js';
import { GameSession } from './session.js';
import { TONES as WOOD_TONES } from '../../../game/src/store.js';
import { endingKindFor } from '../../../game/src/core/ending-rules.js';
import { NO_SPACE_GRACE_MS, endingTimingFor } from './ending-timing.js';
import { FxTimeline, calloutForResult, nowMs } from './fx.js';
import { renderApp } from '../render/screens.js';
import { paintBackdrop } from '../render/draw.js';

function errorText(error) {
  if (!error) return '未知错误';
  if (typeof error === 'string') return error;
  return error.message || String(error);
}

function findTouch(touches, id) {
  if (!Array.isArray(touches)) return null;
  for (const touch of touches) if (touch.id === id) return touch;
  return null;
}

function roundNumber(value, digits = 2) {
  const base = 10 ** digits;
  return Math.round(value * base) / base;
}

export { NO_SPACE_GRACE_MS } from './ending-timing.js';

export class M0App {
  constructor(runtime) {
    this.runtime = runtime;
    this.ctx = runtime.ctx;
    this.canvas = runtime.canvas;
    this.env = runtime.env;
    this.layout = null;
    this.renderScale = 1;
    this.backdrop = null;
    this.offscreenMode = 'fallback';
    this.offscreenProvider = '';
    this.offscreenError = '';
    this.started = false;
    this.renderPending = false;
    this.renderErrors = [];

    this.screen = 'play';
    this.levelView = 'select';
    this.session = null;
    this.save = null;
    this.engine = null;
    this.selectedSlot = null;
    this.drag = null;
    this.preview = null;
    this.activeTouch = null;
    this.overlay = null;
    this.feedback = null;
    this.toast = null;
    this.diagFlash = null;
    this.fx = new FxTimeline();
    this.frameNow = nowMs();
    this.pendingOverlay = null;
    this.ending = null;
    this.endingSeq = 0;
    this.reducedMotion = false;

    this.fontFamily = '';
    this.fontStack = 'sans-serif';
    this.fontProbe = { ok: false, family: '', error: '尚未加载' };
    this.parity = null;
    this.parityOk = false;
    this.levelProbe = [];
    this.storageProbe = { ok: false, detail: '待检测' };
    this.startedAt = Date.now();
  }

  start() {
    this.startedAt = Date.now();
    this.applyViewport();
    this.loadFonts();
    this.loadGame();
    this.runtime.share.register();
    this.bindLifecycle();
    this.runStartupProbes();
    this.runtime.bindTouch({
      start: (touches) => this.onTouchStart(touches),
      move: (touches) => this.onTouchMove(touches),
      end: (touches) => this.onTouchEnd(touches),
      cancel: (touches) => this.onTouchCancel(touches),
    });
    this.started = true;
    if (this.save && this.save.prefs.seenHowTo !== true) {
      this.overlay = { type: 'howto', page: 0, first: true, returnTo: null };
    }
    this.requestRender();
    // 首屏绘制后空闲预建音频上下文；真正出声仍等首次触摸解锁（M1 核心音效）。
    if (typeof setTimeout === 'function') {
      setTimeout(() => {
        if (this.started && this.runtime.sound) this.runtime.sound.prepare();
      }, 400);
    }
  }

  /* ----------------------------- 启动与探针 ----------------------------- */

  applyViewport() {
    this.runtime.refreshEnvironment();
    const env = this.env;
    const targetWidth = Math.max(1, Math.round(env.width * env.renderDpr));
    const targetHeight = Math.max(1, Math.round(env.height * env.renderDpr));
    this.canvas.width = targetWidth;
    this.canvas.height = targetHeight;
    this.renderScale = targetWidth / env.width;
    this.layout = computeLayout({
      width: env.width,
      height: env.height,
      safeTop: env.safeTop,
      safeBottom: env.safeBottom,
    });

    this.backdrop = null;
    this.offscreenError = '';
    this.offscreenProvider = '';
    const surface = this.runtime.createOffscreenSurface(env.width, env.height, this.renderScale);
    if (surface) {
      try {
        paintBackdrop(surface.ctx, env.width, env.height);
        this.backdrop = surface;
        this.offscreenMode = 'ok';
        this.offscreenProvider = surface.provider || '';
      } catch (error) {
        this.offscreenMode = 'fallback';
        this.offscreenError = errorText(error);
      }
    } else {
      this.offscreenMode = 'fallback';
      this.offscreenError = 'createOffscreenCanvas 不可用或返回空';
    }
  }

  loadFonts() {
    const candidates = ['assets/fonts/fredoka-700.woff2', 'assets/fonts/fredoka-600.woff2'];
    let lastError = '';
    for (const path of candidates) {
      const probe = this.runtime.loadFont(path);
      if (probe.ok) {
        this.fontProbe = { ...probe, path };
        this.fontFamily = probe.family;
        this.fontStack = `${probe.family}, sans-serif`;
        return;
      }
      lastError = probe.error;
    }
    this.fontStack = 'sans-serif';
    this.fontFamily = '';
    this.fontProbe = { ok: false, family: '', error: lastError || '加载失败' };
  }

  loadGame() {
    this.session = new GameSession({
      storage: this.runtime.storage,
      randomSeed: () => this.runtime.randomSeed(),
      onEvent: (event) => this.onSessionEvent(event),
    }).init();
    this.save = this.session.save;
    this.engine = this.session.getEngine(this.session.activeMode);
    this.levelView = 'select';
    const levelSave = this.save.levels || {};
    const savedLevel = levelSave.current;
    if (savedLevel && typeof savedLevel.levelId === 'string' && LEVEL_BY_ID[savedLevel.levelId]) {
      try {
        const levelEngine = LevelEngine.fromJSON(savedLevel);
        if (levelEngine.status === 'playing') {
          this.engine = levelEngine;
          this.screen = 'levels';
          this.levelView = 'play';
          levelSave.selected = levelEngine.levelId;
        }
      } catch {
        // 损坏关卡快照：下次打开选关时从固定初始状态开始。
      }
    }
    this.overlay = null;
    this.pendingOverlay = null;
    this.reducedMotion = this.save.prefs.reduceMotion === true;
    if (this.fx) {
      this.fx.clear();
      this.fx.configure({ reduced: this.reducedMotion, quality: 'full' });
    }
    if (this.runtime.sound) {
      this.runtime.sound.setPrefs({
        muted: this.save.prefs.muted === true,
        sfx: this.save.prefs.sfx !== false,
        ambience: this.save.prefs.ambience !== false,
      });
    }
  }

  runStartupProbes() {
    this.storageProbe = this.runtime.probeStorage();
    this.parity = runParityProbe();
    this.parityOk = parityMatches(this.parity, parityFixture);
    this.levelProbe = runLevelProbe();
  }

  bindLifecycle() {
    this.runtime.bindLifecycle({
      hide: () => {
        this.cancelActiveTouch();
        this.persist();
        if (this.runtime.sound) this.runtime.sound.suspend();
        this.finishFx();
        this.requestRender();
      },
      show: () => {
        this.feedback = null;
        if (this.runtime.sound) this.runtime.sound.resume();
        if (this.session) this.session.onShow();
        this.requestRender();
      },
      audioInterrupt: (phase) => {
        // 探针适配器负责它自己的上下文；核心音效总线跟随系统音频中断挂起 / 恢复。
        if (this.runtime.sound) {
          if (phase === 'begin') this.runtime.sound.suspend();
          else if (phase === 'end') this.runtime.sound.resume();
        }
        this.requestRender();
      },
      memoryWarning: () => {
        // 内存告警只释放离屏静态缓存，改直绘背景；棋盘 / 关卡 / 设置状态全部保留。
        this.backdrop = null;
        this.offscreenMode = 'fallback';
        this.offscreenProvider = '';
        this.offscreenError = '内存告警后释放静态缓存';
        this.backdropReleases = (this.backdropReleases || 0) + 1;
        this.requestRender();
      },
    });
    this.runtime.onWindowResize(() => {
      this.cancelActiveTouch();
      // 观察窗 / 渐暗已经是终局流程：尺寸变化只重建布局，不提前弹结算。
      if (!this.ending) this.finishFx();
      this.applyViewport();
      this.requestRender();
    });
  }

  onBackdropFailure(error) {
    this.offscreenMode = 'fallback';
    this.offscreenError = errorText(error);
    this.backdrop = null;
  }

  requestRender() {
    if (!this.started || this.renderPending) return;
    this.renderPending = true;
    requestAnimationFrame(() => this.onAnimationFrame());
  }

  /** 单帧渲染入口：演出活动时持续排下一帧；静止后恢复按需重绘，不空转耗电。 */
  onAnimationFrame() {
    this.renderPending = false;
    if (!this.started) return;
    const at = nowMs();
    this.frameNow = at;
    if (this.fx) this.fx.prune(at);
    if (this.ending && this.ending.phase === 'wait-fx' && this.fx && !this.fx.hasActive(at)) {
      if (this.ending.kind === 'no-space') this.beginNoSpaceGrace(at);
      else this.beginEndingFade(at);
    }
    if (this.pendingOverlay && this.fx && !this.fx.hasActive(at)) {
      this.overlay = this.pendingOverlay;
      this.pendingOverlay = null;
    }
    try {
      renderApp(this);
    } catch (error) {
      const message = errorText(error);
      this.renderErrors.push(message);
      console.error('[木息] Canvas 绘制失败', error);
    }
    const fading = Boolean(this.ending && this.ending.phase === 'fade');
    if (this.started && ((this.fx && this.fx.hasActive(nowMs())) || fading)) this.requestRender();
  }

  /** 消除结算 / 终局观察与渐暗期间锁输入；观察窗内的托盘查看由 onTouchStart 单独放行。 */
  isInputLocked(at = nowMs()) {
    if (this.ending) return true;
    if (this.pendingOverlay) return true;
    return Boolean(this.fx && this.fx.isLocked(at));
  }

  finishFx() {
    if (this.fx) this.fx.clear();
    if (this.ending) {
      const overlay = this.ending.overlay;
      this.cancelEnding();
      this.overlay = overlay;
    }
    if (this.pendingOverlay) {
      this.overlay = this.pendingOverlay;
      this.pendingOverlay = null;
    }
  }

  /* ----------------------------- 终局节奏 ----------------------------- */

  cancelEnding() {
    if (!this.ending) return;
    if (this.ending.timer) clearTimeout(this.ending.timer);
    this.endingSeq += 1;
    this.ending = null;
  }

  /** 提交终局后先等本步演出结束，再按共享 ending-rules 进入观察窗或渐暗。 */
  startEnding(kind, overlayPayload) {
    this.cancelEnding();
    const phase = this.fx && this.fx.hasActive(nowMs()) ? 'wait-fx' : null;
    const timing = endingTimingFor(kind, this.reducedMotion);
    this.ending = {
      kind: timing.kind,
      timing,
      overlay: overlayPayload,
      phase: phase || 'pending',
      token: this.endingSeq,
      timer: null,
      holding: false,
      holdTouchId: null,
      deadline: 0,
    };
    if (!phase) {
      if (this.ending.kind === 'no-space') this.beginNoSpaceGrace(nowMs());
      else this.beginEndingFade(nowMs());
    }
    this.requestRender();
  }

  beginNoSpaceGrace(at) {
    const ending = this.ending;
    if (!ending) return;
    ending.phase = 'grace';
    ending.deadline = at + NO_SPACE_GRACE_MS;
    ending.holding = false;
    ending.holdTouchId = null;
    ending.token = this.endingSeq;
    ending.timer = setTimeout(() => {
      const current = this.ending;
      if (!current || current.token !== ending.token || current.phase !== 'grace') return;
      if (!current.holding) this.beginEndingFade(nowMs());
    }, NO_SPACE_GRACE_MS);
    this.selectedSlot = null;
    this.drag = null;
    this.preview = null;
    this.activeTouch = null;
    this.requestRender();
  }

  holdNoSpaceGrace(touchId) {
    const ending = this.ending;
    if (!ending || ending.phase !== 'grace') return;
    ending.holding = true;
    ending.holdTouchId = touchId;
    if (ending.timer) {
      clearTimeout(ending.timer);
      ending.timer = null;
    }
  }

  releaseNoSpaceGrace(touchId, dragged) {
    const ending = this.ending;
    if (!ending || ending.phase !== 'grace' || ending.holdTouchId !== touchId) return;
    ending.holding = false;
    ending.holdTouchId = null;
    const now = nowMs();
    if (dragged || ending.deadline - now <= 0) {
      this.beginEndingFade(now);
      return;
    }
    const remaining = Math.max(0, ending.deadline - now);
    ending.timer = setTimeout(() => {
      const current = this.ending;
      if (!current || current.token !== ending.token || current.phase !== 'grace') return;
      if (!current.holding) this.beginEndingFade(nowMs());
    }, remaining);
    this.requestRender();
  }

  releaseGraceFromCancel(dragged) {
    const ending = this.ending;
    const active = this.activeTouch;
    if (!ending || ending.phase !== 'grace' || !active || ending.holdTouchId !== active.id) return;
    this.releaseNoSpaceGrace(active.id, dragged);
  }

  beginEndingFade(at) {
    const ending = this.ending;
    if (!ending) return;
    if (ending.timer) {
      clearTimeout(ending.timer);
      ending.timer = null;
    }
    ending.phase = 'fade';
    ending.fadeStart = at;
    ending.fadeMs = ending.timing.fadeMs;
    const delayMs = ending.timing.panelDelayMs;
    ending.panelAt = at + delayMs;
    const token = ending.token;
    ending.timer = setTimeout(() => this.finishEnding(token), delayMs);
    this.selectedSlot = null;
    this.drag = null;
    this.preview = null;
    this.activeTouch = null;
    this.feedback = null;
    if (this.runtime.sound) this.runtime.sound.play('gameover');
    this.triggerHaptic('medium');
    this.requestRender();
  }

  finishEnding(token) {
    const ending = this.ending;
    if (!ending || ending.token !== token || ending.phase !== 'fade') return;
    this.cancelEnding();
    this.overlay = ending.overlay;
    this.pendingOverlay = null;
    this.activeTouch = null;
    this.requestRender();
  }

  /* ----------------------------- 模式与设置 ----------------------------- */

  applySettings() {
    const prefs = this.save.prefs;
    this.reducedMotion = prefs.reduceMotion === true;
    if (this.fx) this.fx.configure({ reduced: this.reducedMotion, quality: 'full' });
    if (this.runtime.sound) {
      this.runtime.sound.setPrefs({
        muted: prefs.muted === true,
        sfx: prefs.sfx !== false,
        ambience: prefs.ambience !== false,
      });
    }
  }

  triggerHaptic(kind = 'light') {
    if (!this.save || this.save.prefs.haptics === false) return;
    this.runtime.haptics.trigger(kind);
  }

  handleTab(id) {
    if (id === 'diag') {
      this.switchScreen('diag');
      return;
    }
    if (id === 'levels') {
      this.openLevelSelect();
      return;
    }
    if (id === 'classic') this.enterClassic();
  }

  levelOrdinal(levelId) {
    return LEVELS.findIndex((level) => level.id === levelId) + 1;
  }

  nextLevelId(levelId) {
    const index = LEVELS.findIndex((level) => level.id === levelId);
    return index >= 0 && index + 1 < LEVELS.length ? LEVELS[index + 1].id : null;
  }

  /** 回到经典：恢复会话持有的经典引擎；闯关进度已在每次落子时保存。 */
  enterClassic() {
    this.cancelActiveTouch();
    this.finishFx();
    this.screen = 'play';
    this.levelView = 'select';
    this.engine = this.session.getEngine('classic');
    this.save = this.session.save;
    this.overlay = null;
    this.pendingOverlay = null;
    this.selectedSlot = null;
    this.drag = null;
    this.preview = null;
    this.feedback = null;
    if (this.runtime.sound) this.runtime.sound.play('ui');
    this.requestRender();
  }

  /** 进入闯关的选关视图（两章 12 关，显示最佳星级）。 */
  openLevelSelect() {
    this.cancelActiveTouch();
    this.finishFx();
    this.screen = 'levels';
    this.levelView = 'select';
    this.overlay = null;
    this.pendingOverlay = null;
    this.selectedSlot = null;
    this.drag = null;
    this.preview = null;
    this.feedback = null;
    this.save = this.session.save;
    if (this.runtime.sound) this.runtime.sound.play('ui');
    this.requestRender();
  }

  /** 开始或恢复一关：只有同一关进行中的快照会续玩，已完成或其它关从固定初始状态开始。 */
  startLevel(levelId, { resume = true } = {}) {
    const level = LEVEL_BY_ID[levelId];
    if (!level) return false;
    let eng = null;
    const current = this.save.levels && this.save.levels.current;
    if (resume && current && current.levelId === levelId) {
      try {
        const restored = LevelEngine.fromJSON(current);
        if (restored.status === 'playing') eng = restored;
      } catch {
        eng = null;
      }
    }
    if (!eng) eng = new LevelEngine(levelId);
    this.cancelActiveTouch();
    this.finishFx();
    this.engine = eng;
    this.screen = 'levels';
    this.levelView = 'play';
    this.save.levels.selected = levelId;
    this.save.levels.current = eng.toJSON();
    this.overlay = null;
    this.pendingOverlay = null;
    this.selectedSlot = null;
    this.drag = null;
    this.preview = null;
    this.feedback = null;
    this.persist();
    if (this.runtime.sound) this.runtime.sound.play('ui');
    this.requestRender();
    return true;
  }

  openSettings() {
    const returnTo = this.overlay && this.overlay.type === 'gameover' ? this.overlay : null;
    this.cancelActiveTouch();
    this.overlay = { type: 'settings', returnTo };
    if (this.runtime.sound) this.runtime.sound.play('ui');
    this.requestRender();
  }

  toggleSetting(id) {
    if (id === 'tone') {
      const prefs = this.save.prefs;
      const index = WOOD_TONES.indexOf(prefs.tone);
      prefs.tone = WOOD_TONES[(index + 1) % WOOD_TONES.length];
      this.persist();
      if (this.runtime.sound) this.runtime.sound.play('ui');
      this.triggerHaptic('light');
      this.requestRender();
      return;
    }
    if (!['sfx', 'ambience', 'haptics', 'reduceMotion'].includes(id)) return;
    const prefs = this.save.prefs;
    const next = prefs[id] === false;
    prefs[id] = next;
    if ((id === 'sfx' || id === 'ambience') && next) prefs.muted = false;
    this.persist();
    this.applySettings();
    if (id === 'haptics' && next) this.triggerHaptic('light');
    if (this.runtime.sound && (id === 'sfx' || id === 'ambience' || id === 'reduceMotion')) this.runtime.sound.play('ui');
    this.requestRender();
  }

  requestRestart() {
    this.overlay = { type: 'confirmRestart', previous: this.overlay };
    if (this.runtime.sound) this.runtime.sound.play('ui');
    this.requestRender();
  }

  cancelRestart() {
    const previous = this.overlay && this.overlay.previous;
    this.overlay = previous || null;
    if (this.runtime.sound) this.runtime.sound.play('ui');
    this.requestRender();
  }

  openHowTo() {
    const returnTo = this.overlay && this.overlay.type === 'settings' ? this.overlay : null;
    this.cancelActiveTouch();
    this.overlay = { type: 'howto', page: 0, first: false, returnTo };
    if (this.runtime.sound) this.runtime.sound.play('ui');
    this.requestRender();
  }

  nextHowTo() {
    const overlay = this.overlay;
    if (!overlay || overlay.type !== 'howto') return;
    if (overlay.page >= 2) {
      this.finishHowTo();
      return;
    }
    overlay.page += 1;
    if (this.runtime.sound) this.runtime.sound.play('ui');
    this.requestRender();
  }

  prevHowTo() {
    const overlay = this.overlay;
    if (!overlay || overlay.type !== 'howto' || overlay.page <= 0) return;
    overlay.page -= 1;
    if (this.runtime.sound) this.runtime.sound.play('ui');
    this.requestRender();
  }

  finishHowTo() {
    const overlay = this.overlay;
    if (!overlay || overlay.type !== 'howto') return;
    this.save.prefs.seenHowTo = true;
    this.persist();
    this.overlay = overlay.returnTo || null;
    this.activeTouch = null;
    if (this.runtime.sound) this.runtime.sound.play('ui');
    this.requestRender();
  }

  handleOverlayTap(point) {
    const overlay = this.overlay;
    if (!overlay) return;
    if (overlay.type === 'settings') {
      const layout = settingsLayout(this.layout);
      const row = layout.rows.find((item) => pointInRect(point, item));
      if (row) {
        this.toggleSetting(row.id);
        return;
      }
      const canRestart = this.screen === 'play' || (this.screen === 'levels' && this.levelView === 'play');
      if (canRestart && pointInRect(point, layout.restart)) {
        this.requestRestart();
        return;
      }
      if (pointInRect(point, layout.help)) {
        this.openHowTo();
        return;
      }
      if (pointInRect(point, layout.close)) {
        this.overlay = overlay.returnTo || null;
        if (this.runtime.sound) this.runtime.sound.play('ui');
        this.requestRender();
      }
      return;
    }
    if (overlay.type === 'howto') {
      const layout = howtoLayout(this.layout);
      if (pointInRect(point, layout.primary)) {
        this.nextHowTo();
      } else if (overlay.page > 0 && pointInRect(point, layout.prev)) {
        this.prevHowTo();
      } else if (pointInRect(point, layout.skip)) {
        this.finishHowTo();
      }
      return;
    }
    if (overlay.type === 'confirmRestart') {
      const layout = confirmLayout(this.layout);
      if (pointInRect(point, layout.confirm)) {
        this.overlay = null;
        this.newGame(true);
      } else if (pointInRect(point, layout.cancel)) {
        this.cancelRestart();
      }
      return;
    }
    if (overlay.type === 'levelResult') {
      const layout = levelResultLayout(this.layout, { won: overlay.won, hasNext: overlay.hasNext });
      let action = null;
      if (pointInRect(point, layout.primary)) action = layout.primary.id;
      for (const button of layout.secondary) if (pointInRect(point, button)) action = button.id;
      if (action === 'next') this.startLevel(this.nextLevelId(overlay.levelId));
      else if (action === 'retry') this.startLevel(overlay.levelId, { resume: false });
      else if (action === 'select') this.openLevelSelect();
      else if (action === 'classic') this.enterClassic();
      return;
    }
    const layout = gameOverLayout(this.layout);
    if (pointInRect(point, layout.button)) {
      this.newGame(true);
    } else if (pointInRect(point, layout.settingsButton)) {
      this.openSettings();
    }
  }

  /* ----------------------------- 游戏提交 ----------------------------- */

  persist() {
    return this.session ? this.session.persist() : false;
  }

  /**
   * 规则会话只发语义事件；音效策略在这一层消费注入的 sound 适配器。
   * 落子 / 消线 / 提示大字（开场红、连击、多线、清屏）/ 补牌 / 结束 都在规则事件后触发。
   */
  onSessionEvent(event) {
    const sound = this.runtime.sound;
    if (!sound || !event) return;
    if (event.type === 'place') {
      const result = event.result;
      sound.play('drop');
      if (result.lines > 0) {
        sound.play('clear', result.lines, result.comboAfter, result.allClear);
        const callout = calloutForResult(result);
        if (callout) sound.play('callout', callout.audio);
      }
      if (result.trayRefilled) sound.play('refill');
    } else if (event.type === 'mode' || event.type === 'rollover') {
      sound.play('ui');
    }
  }

  newGame(persist = true) {
    if (this.screen === 'levels' && this.levelView === 'play' && this.engine && this.engine.levelId) {
      this.startLevel(this.engine.levelId, { resume: false });
      return;
    }
    const mode = 'classic';
    const engine = this.session.newGame(mode, { persist: false });
    if (!engine) return;
    this.engine = engine;
    this.save = this.session.save;
    this.overlay = null;
    this.pendingOverlay = null;
    this.cancelEnding();
    if (this.fx) this.fx.clear();
    this.selectedSlot = null;
    this.drag = null;
    this.preview = null;
    this.activeTouch = null;
    this.setFeedback('新的一局 · 慢慢来', 'normal', 950);
    if (this.runtime.sound) this.runtime.sound.play('ui');
    if (persist) this.persist();
  }

  commitPlacement(slot, row, col) {
    if (this.screen === 'levels') return this.commitLevelPlacement(slot, row, col);
    if (!this.engine || this.overlay || this.engine.gameOver) return false;
    if (!Number.isInteger(slot) || slot < 0 || slot > 2) return false;
    const outcome = this.session.place(slot, row, col);
    if (!outcome) {
      this.setFeedback('这里放不下，换个位置试试', 'error', 1250);
      if (this.runtime.sound) this.runtime.sound.play('invalid');
      return false;
    }
    const result = outcome.result;

    this.selectedSlot = null;
    this.preview = null;
    this.drag = null;

    let message;
    let tone = 'normal';
    let duration = 820;
    if (result.allClear) {
      message = result.swept > 0
        ? `清风收尾 · 整屏 +${result.gain} 分`
        : `清屏！整屏 +${result.gain} 分`;
      tone = 'gold';
      duration = 1400;
    } else if (result.lines > 0) {
      message = `消除 ${result.lines} 条线 · +${result.gain} 分`;
      tone = 'gold';
      duration = 1150;
    } else {
      message = `+${result.gain} 分`;
    }
    if (result.rescue) message += ` · 清风整理 ${result.rescue.count} 格`;
    this.setFeedback(message, tone, duration);
    this.triggerHaptic('light');

    const at = nowMs();
    this.frameNow = at;
    if (result.lines > 0) {
      this.fx.startClear({ layout: this.layout, result, at });
    } else {
      this.fx.startPlace({ layout: this.layout, result, at });
    }

    if (result.gameOver) {
      const payload = {
        type: 'gameover',
        mode: 'classic',
        score: result.scoreAfter,
        newBest: outcome.newBest,
        prevBest: outcome.baseline,
        best: outcome.best,
        lines: this.engine.lines,
        maxCombo: this.engine.maxCombo,
        piecesPlaced: this.engine.piecesPlaced,
        moves: this.engine.moves,
      };
      const kind = endingKindFor(this.engine, result);
      // 最后一步先让演出收束；无空间 / 步数终局按共享 ending-rules 走观察窗或渐暗。
      if (kind) this.startEnding(kind, payload);
      else this.pendingOverlay = payload;
      this.overlay = null;
    } else {
      this.overlay = null;
      this.pendingOverlay = null;
    }
    this.requestRender();
    return true;
  }

  /**
   * 闯关落子：规则只调用共享 LevelEngine.place；演出 / 音效复用已有管线。
   * 通关或失败时先让本步演出结束再弹关卡结算，进度按当前共享 store 的 levels 字段保存。
   */
  commitLevelPlacement(slot, row, col) {
    if (this.overlay || !this.engine || !this.engine.levelId || this.engine.status !== 'playing') return false;
    if (!Number.isInteger(slot) || slot < 0 || slot > 2) return false;
    const result = this.engine.place(slot, row, col);
    if (!result) {
      this.setFeedback('这里放不下，换个位置试试', 'error', 1250);
      if (this.runtime.sound) this.runtime.sound.play('invalid');
      return false;
    }
    const level = this.engine.level;
    this.selectedSlot = null;
    this.preview = null;
    this.drag = null;
    let message;
    let tone = 'normal';
    let duration = 820;
    if (result.allClear) {
      message = `清屏！整屏 +${result.gain} 分`;
      tone = 'gold';
      duration = 1300;
    } else if (result.lines > 0) {
      message = `消除 ${result.lines} 条线 · +${result.gain} 分`;
      tone = 'gold';
      duration = 1100;
    } else {
      message = `+${result.gain} 分`;
    }
    this.setFeedback(message, tone, duration);
    this.triggerHaptic('light');
    if (this.runtime.sound) {
      this.runtime.sound.play('drop');
      if (result.lines > 0) {
        this.runtime.sound.play('clear', result.lines, result.comboAfter, result.allClear);
        const callout = calloutForResult(result);
        if (callout) this.runtime.sound.play('callout', callout.audio);
      }
      if (result.trayRefilled && !result.gameOver) this.runtime.sound.play('refill');
    }
    const at = nowMs();
    this.frameNow = at;
    if (result.lines > 0) this.fx.startClear({ layout: this.layout, result, at });
    else this.fx.startPlace({ layout: this.layout, result, at });

    if (result.gameOver) {
      const won = Boolean(result.won);
      const prev = this.save.levels.records[level.id] || { stars: 0, cleared: false };
      const firstClear = won && !prev.cleared;
      const newBest = won && (result.stars || 0) > (prev.stars || 0);
      if (won) {
        this.save.levels.records[level.id] = {
          stars: Math.max(prev.stars || 0, result.stars || 0),
          cleared: true,
        };
      }
      this.save.levels.current = null;
      this.save.levels.selected = level.id;
      this.persist();
      if (won && this.runtime.sound) this.runtime.sound.play('callout', 'big');
      const payload = {
        type: 'levelResult',
        levelId: level.id,
        won,
        stars: won ? (result.stars || 0) : 0,
        failReason: result.failReason || null,
        firstClear,
        newBest,
        moves: this.engine.moves,
        maxMoves: level.maxMoves,
        par: level.par,
        score: this.engine.score,
        maxCombo: this.engine.maxCombo,
        lines: this.engine.lines,
        hasNext: Boolean(this.nextLevelId(level.id)),
        hint: level.hint,
      };
      if (won) {
        this.pendingOverlay = payload;
      } else {
        const kind = endingKindFor(this.engine, result) || 'moves';
        this.pendingOverlay = null;
        this.startEnding(kind, payload);
      }
      this.overlay = null;
    } else {
      this.save.levels.current = this.engine.toJSON();
      this.persist();
      this.overlay = null;
      this.pendingOverlay = null;
    }
    this.requestRender();
    return true;
  }

  setFeedback(text, tone = 'normal', ms = 1000) {
    const until = Date.now() + ms;
    this.feedback = { text, tone, until };
    if (typeof setTimeout === 'function') {
      setTimeout(() => {
        if (this.feedback && this.feedback.until <= Date.now()) {
          this.feedback = null;
          this.requestRender();
        }
      }, ms + 30);
    }
  }

  hintModel() {
    const now = Date.now();
    if (this.ending) {
      if (this.ending.phase === 'grace') {
        return {
          text: this.drag && this.drag.active
            ? '没有空位了 · 松开后结束'
            : '没有空位了 · 可拿起剩余木块查看，松手后结束',
          color: '#6a3a08',
          weight: '700',
        };
      }
      if (this.ending.phase === 'fade') {
        return {
          text: this.ending.kind === 'no-space' ? '本局结束 · 慢慢看清最后的盘面' : '本局结束 · 正在结算',
          color: '#6d4a2a',
          weight: '600',
        };
      }
    }
    // 正在拖动时，落点是否合法 / 能否消线优先于上一步残留的得分飘字。
    if (this.drag && this.drag.active) {
      if (this.drag.target) {
        const lines = this.preview ? this.preview.lines : 0;
        return lines > 0
          ? { text: `松手消除 ${lines} 条线`, color: '#6a3a08', weight: '700' }
          : { text: '松手放下 · 拖远取消', color: '#6d4a2a', weight: '600' };
      }
      return { text: '这里放不下 · 松手退回', color: '#8f2d1b', weight: '700' };
    }
    if (this.feedback && now < this.feedback.until) {
      const colors = { normal: '#6d4a2a', gold: '#6a3a08', error: '#8f2d1b' };
      return {
        text: this.feedback.text,
        color: colors[this.feedback.tone] || colors.normal,
        weight: this.feedback.tone === 'normal' ? '600' : '700',
      };
    }
    if (this.selectedSlot !== null) {
      return { text: '已选中 · 点棋盘放下，再点木块取消', color: '#6a3a08', weight: '600' };
    }
    if (this.screen === 'levels' && this.levelView === 'play' && this.engine && this.engine.goalParts) {
      return {
        text: `目标：${formatGoalProgress(this.engine.goalParts())} · 剩余 ${Math.max(0, this.engine.level.maxMoves - this.engine.moves)} 步`,
        color: '#6d4a2a',
        weight: '600',
      };
    }
    return { text: '拖木块到棋盘 · 轻点木块也能选中', color: '#6d4a2a', weight: '600' };
  }

  /* ----------------------------- 输入状态机 ----------------------------- */

  cancelActiveTouch() {
    const dragged = Boolean(this.drag && this.drag.active);
    this.releaseGraceFromCancel(dragged);
    this.activeTouch = null;
    this.drag = null;
    this.preview = null;
  }

  updateDragGeometry(x, y) {
    const drag = this.drag;
    if (!drag) return;
    const shape = SHAPE_BY_ID[drag.shapeId];
    const info = computeTouchDrag(this.layout, this.engine.board, shape, x, y);
    drag.x = x;
    drag.y = y;
    drag.ghostLeft = info.ghostLeft;
    drag.ghostTop = info.ghostTop;
    if (!drag.active) {
      drag.target = null;
      this.preview = null;
      return;
    }
    drag.target = info.target;
    if (!info.target) {
      this.preview = null;
      return;
    }
    const { row, col } = info.target;
    const temp = this.engine.board.slice();
    const cells = [];
    for (const [dr, dc] of shape.cells) {
      const index = (row + dr) * 8 + (col + dc);
      temp[index] = -1;
      cells.push(index);
    }
    const { rows, cols, cells: lineCells } = fullRowsAndCols(temp);
    this.preview = {
      row,
      col,
      shapeId: shape.id,
      cells,
      lineCells,
      lines: rows.length + cols.length,
    };
  }

  onTouchStart(touches) {
    if (!touches || touches.length === 0) return;
    // 任意触摸都尝试解锁核心音效；探针 WebAudio 仅在点「测声音」时单独创建，避免双上下文常驻。
    if (this.runtime.sound) this.runtime.sound.unlock();
    if (this.activeTouch) return;
    const source = touches[0];
    if (!Number.isFinite(source.x) || !Number.isFinite(source.y)) return;
    const ending = this.ending;
    let graceSlot = null;
    if (ending) {
      if (ending.phase !== 'grace') return;
      const gracePoint = { x: source.x, y: source.y };
      graceSlot = slotRects(this.layout.tray).find((rect) => pointInRect(gracePoint, rect) && this.engine.pieces[rect.index]);
      if (!graceSlot) return;
    } else if (this.isInputLocked()) {
      return;
    }
    const active = {
      id: source.id,
      startX: source.x,
      startY: source.y,
      x: source.x,
      y: source.y,
      kind: 'none',
    };
    this.activeTouch = active;

    if (graceSlot) {
      // 观察窗仅开放剩余托盘木块拿起查看；棋盘 / 设置 / 页签仍锁住。
      this.holdNoSpaceGrace(source.id);
      active.kind = 'tray';
      active.slot = graceSlot.index;
      const shape = SHAPE_BY_ID[this.engine.pieces[graceSlot.index]];
      this.drag = {
        slot: graceSlot.index,
        shapeId: shape.id,
        active: false,
        x: source.x,
        y: source.y,
        ghostLeft: 0,
        ghostTop: 0,
        target: null,
      };
      this.updateDragGeometry(source.x, source.y);
      this.requestRender();
      return;
    }

    if (this.overlay) {
      active.kind = 'overlay';
      return;
    }
    if (this.screen === 'diag') {
      const point = { x: source.x, y: source.y };
      const tab = tabRects(this.layout.nav).find((rect) => pointInRect(point, rect));
      if (tab) {
        active.kind = 'tab';
        active.target = tab.id;
        return;
      }
      const action = diagActionRects(this.layout).find((rect) => pointInRect(point, rect));
      if (action) {
        active.kind = 'diag-action';
        active.action = action.id;
      }
      return;
    }

    const point = { x: source.x, y: source.y };
    if ((this.screen === 'play' || this.screen === 'levels') && pointInRect(point, this.layout.menuButton)) {
      active.kind = 'menu';
      return;
    }
    if ((this.screen === 'play' || this.screen === 'levels') && pointInRect(point, this.layout.helpButton)) {
      active.kind = 'help';
      return;
    }
    const tab = tabRects(this.layout.nav).find((rect) => pointInRect(point, rect));
    if (tab) {
      active.kind = 'tab';
      active.target = tab.id;
      return;
    }
    if (this.screen === 'levels' && this.levelView === 'select') {
      const card = levelSelectLayout(this.layout, LEVELS).cards.find((item) => pointInRect(point, item));
      if (card) {
        active.kind = 'level-card';
        active.target = card.id;
      }
      return;
    }
    const slots = slotRects(this.layout.tray);
    const slot = slots.find((rect) => pointInRect(point, rect));
    if (slot && this.engine.pieces[slot.index]) {
      active.kind = 'tray';
      active.slot = slot.index;
      const shape = SHAPE_BY_ID[this.engine.pieces[slot.index]];
      this.drag = {
        slot: slot.index,
        shapeId: shape.id,
        active: false,
        x: source.x,
        y: source.y,
        ghostLeft: 0,
        ghostTop: 0,
        target: null,
      };
      this.updateDragGeometry(source.x, source.y);
      this.requestRender();
      return;
    }
    active.kind = 'board';
  }

  onTouchMove(touches) {
    const active = this.activeTouch;
    if (!active) return;
    const touch = findTouch(touches, active.id);
    if (!touch) return;
    active.x = touch.x;
    active.y = touch.y;
    if (active.kind !== 'tray' || !this.drag) return;
    const drag = this.drag;
    if (!drag.active) {
      const distance = Math.hypot(touch.x - active.startX, touch.y - active.startY);
      if (distance > DRAG_THRESHOLD_PX) {
        drag.active = true;
        this.selectedSlot = null;
        if (this.runtime.sound) this.runtime.sound.play('pick');
      }
    }
    this.updateDragGeometry(touch.x, touch.y);
    this.requestRender();
  }

  onTouchEnd(touches) {
    const active = this.activeTouch;
    if (!active) return;
    const found = findTouch(touches, active.id);
    if (touches && touches.length > 0 && !found) return; // 结束的是另一根手指，不打断当前触摸
    const point = found ? { x: found.x, y: found.y } : { x: active.x, y: active.y };
    this.activeTouch = null;

    if (active.kind === 'overlay') {
      if (this.overlay) this.handleOverlayTap(point);
      this.requestRender();
      return;
    }
    if (active.kind === 'menu') {
      if ((this.screen === 'play' || this.screen === 'levels') && !this.overlay && pointInRect(point, this.layout.menuButton)) this.openSettings();
      this.requestRender();
      return;
    }
    if (active.kind === 'help') {
      if ((this.screen === 'play' || this.screen === 'levels') && !this.overlay && pointInRect(point, this.layout.helpButton)) this.openHowTo();
      this.requestRender();
      return;
    }
    if (active.kind === 'level-card') {
      const card = levelSelectLayout(this.layout, LEVELS).cards.find((item) => item.id === active.target);
      if (card && pointInRect(point, card)) this.startLevel(active.target);
      this.requestRender();
      return;
    }
    if (active.kind === 'tab') {
      const tab = tabRects(this.layout.nav).find((rect) => rect.id === active.target);
      if (tab && pointInRect(point, tab)) this.handleTab(active.target);
      this.requestRender();
      return;
    }
    if (active.kind === 'diag-action') {
      const rect = diagActionRects(this.layout).find((item) => item.id === active.action);
      if (rect && pointInRect(point, rect)) this.handleDiagAction(active.action);
      this.requestRender();
      return;
    }
    if (active.kind === 'tray') {
      const drag = this.drag;
      const dragged = Boolean(drag && drag.active);
      this.activeTouch = null;
      let placed = false;
      if (drag && drag.active) {
        // 用松手时的最后坐标重算一次目标：不依赖上一帧 move，也不等下一次渲染。
        this.updateDragGeometry(point.x, point.y);
        const target = drag.target;
        this.drag = null;
        if (target) {
          placed = this.commitPlacement(drag.slot, target.row, target.col);
          if (!placed) {
            // 理论上 computeTouchDrag 只返回合法目标；出现异常时保持不落子、不吞牌。
            this.preview = null;
          }
        } else {
          this.preview = null;
          this.setFeedback('这里放不下 · 换个位置试试', 'error', 1200);
          if (this.runtime.sound) this.runtime.sound.play('invalid');
        }
      } else {
        this.drag = null;
        this.preview = null;
        const slot = slotRects(this.layout.tray).find((item) => item.index === active.slot);
        if (slot && pointInRect(point, slot) && this.engine.pieces[active.slot]) {
          this.selectedSlot = this.selectedSlot === active.slot ? null : active.slot;
          this.setFeedback(this.selectedSlot === null ? '已取消选中' : '已选中 · 点棋盘放下', 'normal', 850);
          if (this.runtime.sound) this.runtime.sound.play(this.selectedSlot === null ? 'ui' : 'select');
        }
      }
      if (this.ending && this.ending.phase === 'grace') this.releaseNoSpaceGrace(active.id, dragged);
      this.requestRender();
      return;
    }
    if (active.kind === 'board') {
      if (this.selectedSlot !== null) {
        const shapeId = this.engine.pieces[this.selectedSlot];
        if (!shapeId) {
          this.selectedSlot = null;
        } else {
          const shape = SHAPE_BY_ID[shapeId];
          const target = computeTapTarget(this.layout, point.x, point.y, shape);
          if (target) this.commitPlacement(this.selectedSlot, target.row, target.col);
        }
      }
      this.requestRender();
    }
  }

  onTouchCancel(touches) {
    const active = this.activeTouch;
    if (!active) return;
    if (touches && touches.length > 0 && !findTouch(touches, active.id)) return;
    this.cancelActiveTouch();
    this.requestRender();
  }

  switchScreen(screen) {
    if (screen !== 'play' && screen !== 'diag') return;
    if (this.screen === screen) return;
    this.cancelActiveTouch();
    this.finishFx();
    this.feedback = null;
    this.toast = null;
    this.screen = screen;
    if (this.screen === 'play') this.persist();
    this.requestRender();
  }

  /* ----------------------------- 诊断与人工探针 ----------------------------- */

  flashDiag(id, label, ms = 1500) {
    this.diagFlash = { id, label, until: Date.now() + ms };
    if (typeof setTimeout === 'function') setTimeout(() => this.requestRender(), ms + 30);
  }

  handleDiagAction(id) {
    if (id === 'audio') {
      const ok = this.runtime.audio.playTestTone();
      if (ok) {
        this.flashDiag('audio', '已触发');
      } else {
        this.flashDiag('audio', '失败', 1800);
        this.toast = { text: `音频失败：${this.runtime.audio.lastError || '不可用'}`, until: Date.now() + 2000 };
      }
    } else if (id === 'haptics') {
      const ok = this.runtime.haptics.trigger('medium');
      if (ok) {
        this.flashDiag('haptics', '已触发');
      } else {
        this.flashDiag('haptics', '失败', 1800);
        this.toast = { text: this.runtime.haptics.available ? '触感调用失败' : '当前环境不支持 vibrateShort', until: Date.now() + 2000 };
      }
    } else if (id === 'share') {
      const ok = this.runtime.share.trigger();
      if (ok) {
        this.flashDiag('share', '已调起');
      } else {
        this.flashDiag('share', '失败', 1800);
        this.toast = { text: '当前环境不支持转发', until: Date.now() + 2000 };
      }
    } else if (id === 'copy') {
      const report = this.diagReport();
      try {
        console.log(report);
      } catch {
        // 控制台不可用不影响复制。
      }
      this.runtime.setClipboardData(report).then((ok) => {
        this.flashDiag('copy', ok ? '已复制' : '复制失败', 1500);
        this.toast = { text: ok ? '诊断报告已复制' : '复制不可用 · 请直接截图本页发给开发者', until: Date.now() + 1800 };
        this.requestRender();
      });
    }
    this.requestRender();
  }

  diagEnvLines() {
    const env = this.env;
    const identity = [env.brand && env.brand !== env.model ? env.brand : '', env.model].filter(Boolean).join(' ');
    const line1 = [identity || '未知设备', env.system, env.wechatVersion ? `微信 ${env.wechatVersion}` : '']
      .filter(Boolean)
      .join(' · ');
    const line2 = [
      `基础库 ${env.SDKVersion}`,
      `${roundNumber(env.width)}×${roundNumber(env.height)}`,
      `DPR ${roundNumber(env.pixelRatio)}→${roundNumber(this.renderScale)}`,
      env.envVersion ? `版本 ${env.envVersion}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    return [line1, line2];
  }

  diagRows() {
    const rows = [];
    const classic = this.parity && this.parity.classic;
    const elapsed = this.parity ? Math.round(this.parity.elapsedMs) : 0;
    const classicOk = Boolean(this.parityOk && classic);
    rows.push({
      label: '规则 · 经典',
      value: classicOk ? `${classic.steps}手 · ${classic.score}分 · ${elapsed}ms` : '摘要不一致',
      status: classicOk ? 'pass' : 'fail',
    });
    const restoredOk = Boolean(this.parityOk && classic && classic.restoredMatches);
    rows.push({
      label: '快照往返',
      value: restoredOk ? '序列化恢复一致' : '状态不一致',
      status: restoredOk ? 'pass' : 'fail',
    });
    const bigIntOk = typeof BigInt === 'function' && classicOk;
    rows.push({
      label: 'BigInt',
      value: bigIntOk ? '64 位掩码可用' : '不可用或对拍失败',
      status: bigIntOk ? 'pass' : 'fail',
    });

    const canvasOk = Boolean(this.ctx);
    rows.push({
      label: 'Canvas / 离屏',
      value: canvasOk && this.backdrop ? '2D · 离屏缓存就绪' : canvasOk ? '2D · 已回退直绘' : '2D 上下文缺失',
      status: canvasOk && this.backdrop ? 'pass' : canvasOk ? 'warn' : 'fail',
    });
    rows.push({
      label: '本地存储',
      value: this.storageProbe.ok ? '读写删一致' : `失败 · ${this.storageProbe.detail}`,
      status: this.storageProbe.ok ? 'pass' : 'fail',
    });
    rows.push({
      label: 'Fredoka 字体',
      value: this.fontProbe.ok ? `${this.fontProbe.family} 已加载` : '未加载 · 系统字体回退',
      status: this.fontProbe.ok ? 'pass' : 'warn',
    });

    const audio = this.runtime.audio;
    let audioValue;
    let audioStatus;
    if (!audio.available) {
      audioValue = 'wx.createWebAudioContext 不可用';
      audioStatus = 'fail';
    } else if (audio.lastResult === 'called') {
      audioValue = `已触发 · 请听短音（${audio.state()}）`;
      audioStatus = 'pending';
    } else if (audio.lastResult === 'failed') {
      audioValue = `失败 · ${audio.lastError || '未知错误'}`;
      audioStatus = 'fail';
    } else {
      audioValue = '待测 · 点下方「测声音」';
      audioStatus = 'pending';
    }
    rows.push({ label: 'WebAudio', value: audioValue, status: audioStatus });

    const haptics = this.runtime.haptics;
    let hapticsValue;
    let hapticsStatus;
    if (!haptics.available) {
      hapticsValue = '不支持 vibrateShort';
      hapticsStatus = 'fail';
    } else if (haptics.lastResult === 'called') {
      hapticsValue = '已触发 · 请感受短震';
      hapticsStatus = 'pending';
    } else if (haptics.lastResult === 'failed') {
      hapticsValue = `失败 · ${haptics.lastError || '未知错误'}`;
      hapticsStatus = 'fail';
    } else {
      hapticsValue = '待测 · 点下方「测震动」';
      hapticsStatus = 'pending';
    }
    rows.push({ label: '触感反馈', value: hapticsValue, status: hapticsStatus });

    const share = this.runtime.share;
    let shareValue;
    let shareStatus;
    if (!share.available) {
      shareValue = '不支持转发接口';
      shareStatus = 'fail';
    } else if (share.lastResult === 'called') {
      shareValue = '已调起 · 请确认转发面板';
      shareStatus = 'pending';
    } else if (share.lastResult === 'failed') {
      shareValue = `失败 · ${share.lastError || '未知错误'}`;
      shareStatus = 'fail';
    } else {
      shareValue = '待测 · 点下方「测转发」';
      shareStatus = 'pending';
    }
    rows.push({ label: '分享转发', value: shareValue, status: shareStatus });

    const life = this.runtime.lifecycle;
    const interrupts = audio.interruptions;
    rows.push({
      label: '前后台 / 中断',
      value: `后台${life.hide} 返回${life.show} 中断${interrupts.begin}/${interrupts.end} 内存${life.memoryWarning || 0}`,
      status: life.hide > 0 && life.show > 0 ? 'pass' : 'info',
    });

    const levelPassed = this.levelProbe.filter((item) => item.won).length;
    const totalLevels = this.levelProbe.length || 12;
    rows.push({
      label: '闯关内核',
      value: levelPassed === totalLevels ? `${levelPassed}/${totalLevels} 参考解通过` : `${levelPassed}/${totalLevels} 通过`,
      status: levelPassed === totalLevels ? 'pass' : 'fail',
    });
    return rows;
  }

  diagReport() {
    const env = this.env;
    const classic = this.parity && this.parity.classic;
    const audio = this.runtime.audio;
    const haptics = this.runtime.haptics;
    const share = this.runtime.share;
    const life = this.runtime.lifecycle;
    const interrupts = audio.interruptions;
    const lines = [
      '木息方块 · 微信小游戏 M0 诊断报告',
      `生成时间: ${new Date().toISOString()}`,
      `设备: ${this.diagEnvLines()[0]}`,
      `环境: ${this.diagEnvLines()[1]}`,
      `屏幕: ${Math.round(env.width)}×${Math.round(env.height)} 逻辑像素，物理像素比 ${env.pixelRatio}，渲染比 ${roundNumber(this.renderScale)}，安全区上 ${env.safeTop}/下 ${env.safeBottom}`,
      '',
      '[自动探针]',
      `共享内核对拍: ${this.parityOk ? '通过' : '未通过'}（与 Node 冻结基线比较）`,
      `经典: ${classic ? `${classic.steps} 手 / ${classic.score} 分 / ${classic.lines} 线 / 清风整理 ${classic.rescues} 次 / 收尾 ${classic.sweeps} 次 / 结束=${classic.gameOver}` : '无结果'}`,
      `快照往返: ${classic && classic.restoredMatches ? '一致' : '不一致'}`,
      `对拍耗时: ${this.parity ? roundNumber(this.parity.elapsedMs, 1) : 0} ms`,
      `BigInt 64 位掩码: ${typeof BigInt === 'function' ? '可用' : '不可用'}`,
      `Canvas 2D: ${this.ctx ? '可用' : '缺失'}；离屏静态缓存: ${this.offscreenMode === 'ok' ? `可用（${this.offscreenProvider}）` : `回退直绘（${this.offscreenError || '无错误信息'}）`}`,
      `本地存储: ${this.storageProbe.ok ? '读写删一致' : `失败（${this.storageProbe.detail}）`}`,
      `Fredoka: ${this.fontProbe.ok ? `已加载 ${this.fontProbe.family}` : `未加载（${this.fontProbe.error || '无返回值'}），使用系统字体`}`,
      `闯关内核参考解: ${this.levelProbe.filter((item) => item.won).length}/${this.levelProbe.length}`,
      '',
      '[人工确认项：以下仅表示已尝试调用，不代表已听到/感到/看到]',
      `WebAudio: result=${audio.lastResult} state=${audio.state()} available=${audio.available} error=${audio.lastError || '无'}`,
      `触感: result=${haptics.lastResult} available=${haptics.available} error=${haptics.lastError || '无'}`,
      `转发: result=${share.lastResult} available=${share.available} registered=${share.registered} error=${share.lastError || '无'}`,
      '',
      '[生命周期]',
      `后台 ${life.hide} 次 / 返回 ${life.show} 次；音频中断开始 ${interrupts.begin} 次 / 结束 ${interrupts.end} 次；内存告警 ${life.memoryWarning || 0} 次（释放静态缓存 ${this.backdropReleases || 0} 次）`,
      `渲染异常: ${this.renderErrors.length ? this.renderErrors.slice(-2).join(' | ') : '无'}`,
      '',
      '说明: 本报告仅用于 M0 真机兼容性走查，不含账号、AppSecret 或设备唯一标识。',
    ];
    return lines.join('\n');
  }
}
