/**
 * 小游戏平台适配层（M0）。
 * 上层只通过这里接触 wx；所有能力都做存在性检查，探针失败不阻断规则与落子。
 */
import { SoundEngine } from './sound-engine.js';

export const MAX_RENDER_DPR = 2;

function numberOr(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function errorText(error) {
  if (!error) return '未知错误';
  if (typeof error === 'string') return error;
  return error.errMsg || error.message || String(error);
}

function callSafely(fn, fallback) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

export function createStorageAdapter(wx) {
  return {
    getItem(key) {
      const value = wx.getStorageSync(key);
      return value === '' || value === undefined || value === null ? null : value;
    },
    setItem(key, value) {
      wx.setStorageSync(key, value);
    },
    removeItem(key) {
      if (typeof wx.removeStorageSync === 'function') wx.removeStorageSync(key);
    },
  };
}

export function probeStorageRoundTrip(storage) {
  const key = 'muxi.m0.storage-probe';
  const value = `m0-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  try {
    storage.setItem(key, value);
    const readBack = storage.getItem(key);
    storage.removeItem(key);
    return { ok: readBack === value, detail: readBack === value ? '读写删一致' : '读回内容不一致' };
  } catch (error) {
    return { ok: false, detail: errorText(error) };
  }
}

export function readEnvironment(wx) {
  let fallback = {};
  if (typeof wx.getSystemInfoSync === 'function') {
    fallback = callSafely(() => wx.getSystemInfoSync(), {}) || {};
  }
  const win = typeof wx.getWindowInfo === 'function' ? callSafely(() => wx.getWindowInfo(), null) || {} : {};
  const device = typeof wx.getDeviceInfo === 'function' ? callSafely(() => wx.getDeviceInfo(), null) || {} : {};
  const app = typeof wx.getAppBaseInfo === 'function' ? callSafely(() => wx.getAppBaseInfo(), null) || {} : {};

  const width = numberOr(win.windowWidth || win.screenWidth, numberOr(fallback.windowWidth || fallback.screenWidth, 375));
  const height = numberOr(win.windowHeight || win.screenHeight, numberOr(fallback.windowHeight || fallback.screenHeight, 667));
  const pixelRatio = numberOr(win.pixelRatio, numberOr(fallback.pixelRatio, 2));
  const safeArea = win.safeArea || fallback.safeArea || null;
  const rawSafeTop = numberOr(safeArea && safeArea.top, 0);
  const rawSafeBottom = safeArea && Number.isFinite(Number(safeArea.bottom)) ? Math.max(0, height - Number(safeArea.bottom)) : 0;

  return {
    width,
    height,
    pixelRatio,
    renderDpr: Math.min(pixelRatio, MAX_RENDER_DPR),
    scale: Math.min(pixelRatio, MAX_RENDER_DPR),
    safeTop: Math.min(rawSafeTop, Math.round(height * 0.12)),
    safeBottom: Math.min(rawSafeBottom, Math.round(height * 0.08)),
    statusBarHeight: numberOr(win.statusBarHeight || fallback.statusBarHeight, 0),
    model: device.model || fallback.model || '未知设备',
    brand: device.brand || fallback.brand || '',
    system: device.system || fallback.system || '未知系统',
    platform: device.platform || fallback.platform || 'unknown',
    wechatVersion: app.version || fallback.version || '',
    SDKVersion: app.SDKVersion || fallback.SDKVersion || '未知',
    envVersion: app.envVersion || fallback.envVersion || '',
  };
}

export class WxAudioProbe {
  constructor(wx) {
    this.wx = wx;
    this.available = typeof wx.createWebAudioContext === 'function';
    this.context = null;
    this.created = false;
    this.unlocked = false;
    this.lastResult = 'pending';
    this.lastError = '';
    this.interruptions = { begin: 0, end: 0 };
  }

  ensureContext() {
    if (!this.available) throw new Error('wx.createWebAudioContext 不可用');
    if (!this.context) {
      this.context = this.wx.createWebAudioContext();
      this.created = true;
      if (!this.context) throw new Error('createWebAudioContext 返回空');
    }
    return this.context;
  }

  state() {
    try {
      return this.context && this.context.state ? String(this.context.state) : '未创建';
    } catch {
      return '未知';
    }
  }

  unlock() {
    if (!this.available) return false;
    try {
      const ctx = this.ensureContext();
      this.unlocked = true;
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        const pending = ctx.resume();
        if (pending && typeof pending.catch === 'function') {
          pending.catch((error) => {
            this.lastError = errorText(error);
            this.lastResult = 'failed';
          });
        }
      }
      return true;
    } catch (error) {
      this.lastResult = 'failed';
      this.lastError = errorText(error);
      return false;
    }
  }

  suspend() {
    if (!this.context || typeof this.context.suspend !== 'function') return;
    try {
      const result = this.context.suspend();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // 音频挂起失败不影响存档与游戏。
    }
  }

  resume() {
    if (!this.context || typeof this.context.resume !== 'function') return;
    try {
      const result = this.context.resume();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // 恢复失败留给用户下一次触摸或 M0 记录。
    }
  }

  /** 必须在用户触摸回调内调用：解锁并播放一个 660Hz、约 0.18s 的短正弦音。 */
  playTestTone() {
    try {
      const ctx = this.ensureContext();
      this.unlocked = true;
      const resumeResult = ctx.state === 'suspended' && typeof ctx.resume === 'function' ? ctx.resume() : null;
      if (resumeResult && typeof resumeResult.catch === 'function') resumeResult.catch(() => {});
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      if (!osc || !gain) throw new Error('振荡器或增益节点创建失败');
      osc.type = 'sine';
      osc.frequency.value = 660;
      gain.gain.value = 0.12;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const startAt = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
      osc.start(startAt);
      osc.stop(startAt + 0.18);
      this.lastResult = 'called';
      this.lastError = '';
      return true;
    } catch (error) {
      this.lastResult = 'failed';
      this.lastError = errorText(error);
      return false;
    }
  }
}

export class WxHaptics {
  constructor(wx) {
    this.wx = wx;
    this.available = typeof wx.vibrateShort === 'function';
    this.lastResult = 'pending';
    this.lastError = '';
  }

  trigger(kind = 'light') {
    if (!this.available) {
      this.lastResult = 'unavailable';
      return false;
    }
    try {
      this.wx.vibrateShort({
        type: kind,
        success: () => {
          this.lastResult = 'called';
          this.lastError = '';
        },
        fail: (error) => {
          this.lastResult = 'failed';
          this.lastError = errorText(error);
        },
      });
      this.lastResult = 'called';
      this.lastError = '';
      return true;
    } catch (error) {
      this.lastResult = 'failed';
      this.lastError = errorText(error);
      return false;
    }
  }
}

export class WxShare {
  constructor(wx, payload) {
    this.wx = wx;
    this.payload = payload;
    this.available = typeof wx.shareAppMessage === 'function' && typeof wx.onShareAppMessage === 'function';
    this.registered = false;
    this.lastResult = 'pending';
    this.lastError = '';
  }

  register() {
    try {
      if (typeof this.wx.showShareMenu === 'function') {
        this.wx.showShareMenu({
          withShareTicket: false,
          menus: ['shareAppMessage'],
          fail: () => {},
        });
      }
      if (typeof this.wx.onShareAppMessage === 'function') {
        this.wx.onShareAppMessage(() => ({ ...this.payload }));
        this.registered = true;
      }
      return this.registered;
    } catch (error) {
      this.lastError = errorText(error);
      return false;
    }
  }

  trigger() {
    if (!this.available) {
      this.lastResult = 'unavailable';
      return false;
    }
    try {
      this.wx.shareAppMessage({ ...this.payload });
      this.lastResult = 'called';
      this.lastError = '';
      return true;
    } catch (error) {
      this.lastResult = 'failed';
      this.lastError = errorText(error);
      return false;
    }
  }
}

export function createWxRuntime(wx, canvas, ctx) {
  const env = readEnvironment(wx);
  const storage = createStorageAdapter(wx);
  const audio = new WxAudioProbe(wx);
  const sound = new SoundEngine(wx);
  const haptics = new WxHaptics(wx);
  const sharePayload = Object.freeze({
    title: '木息方块 · 8×8 木质消除，慢慢摆一局',
    query: '',
  });
  const share = new WxShare(wx, sharePayload);
  const lifecycle = { hide: 0, show: 0, memoryWarning: 0 };

  function refreshEnvironment() {
    Object.assign(env, readEnvironment(wx));
  }

  function loadFont(path) {
    if (typeof wx.loadFont !== 'function') return { ok: false, family: '', error: 'wx.loadFont 不可用' };
    try {
      const family = wx.loadFont(path);
      if (typeof family === 'string' && family.length > 0) return { ok: true, family, error: '' };
      return { ok: false, family: '', error: '返回空值' };
    } catch (error) {
      return { ok: false, family: '', error: errorText(error) };
    }
  }

  function createOffscreenSurface(logicalWidth, logicalHeight, scale) {
    const pixelWidth = Math.max(1, Math.ceil(logicalWidth * scale));
    const pixelHeight = Math.max(1, Math.ceil(logicalHeight * scale));
    let native = null;
    let provider = '';

    // 优先使用新版显式离屏接口；小游戏更通用的路径是首次 createCanvas 为主屏，
    // 后续 createCanvas 返回离屏画布（官方小游戏基础能力）。
    if (typeof wx.createOffscreenCanvas === 'function') {
      try {
        const candidate = wx.createOffscreenCanvas({ type: '2d', width: pixelWidth, height: pixelHeight });
        if (candidate && typeof candidate.getContext === 'function') {
          native = candidate;
          provider = 'createOffscreenCanvas';
        }
      } catch {
        native = null;
      }
    }
    if (!native && typeof wx.createCanvas === 'function') {
      try {
        const candidate = wx.createCanvas();
        if (candidate && candidate !== canvas && typeof candidate.getContext === 'function') {
          candidate.width = pixelWidth;
          candidate.height = pixelHeight;
          native = candidate;
          provider = 'createCanvas(offScreen)';
        }
      } catch {
        native = null;
      }
    }
    if (!native) return null;
    try {
      const offCtx = native.getContext('2d');
      if (!offCtx) return null;
      if (typeof offCtx.setTransform === 'function') offCtx.setTransform(scale, 0, 0, scale, 0, 0);
      return { canvas: native, ctx: offCtx, width: logicalWidth, height: logicalHeight, scale, provider };
    } catch {
      return null;
    }
  }

  function setClipboardData(text) {
    if (typeof wx.setClipboardData !== 'function') return Promise.resolve(false);
    return new Promise((resolve) => {
      try {
        wx.setClipboardData({
          data: text,
          success: () => resolve(true),
          fail: () => resolve(false),
        });
      } catch {
        resolve(false);
      }
    });
  }

  function normalizeTouches(list) {
    if (!list) return [];
    const out = [];
    for (let i = 0; i < list.length; i += 1) {
      const t = list[i];
      out.push({
        id: t.identifier,
        x: Number(t.clientX !== undefined ? t.clientX : t.pageX),
        y: Number(t.clientY !== undefined ? t.clientY : t.pageY),
      });
    }
    return out;
  }

  function bindTouch(handlers) {
    const subscribe = (name, kind, pickChanged) => {
      if (typeof wx[name] !== 'function') return;
      wx[name]((event) => {
        const list = pickChanged && event && event.changedTouches && event.changedTouches.length ? event.changedTouches : event && event.touches;
        const handler = handlers[kind];
        if (typeof handler === 'function') handler(normalizeTouches(list), normalizeTouches(event && event.changedTouches));
      });
    };
    subscribe('onTouchStart', 'start', true);
    subscribe('onTouchMove', 'move', false);
    subscribe('onTouchEnd', 'end', true);
    subscribe('onTouchCancel', 'cancel', true);
  }

  function bindLifecycle(handlers) {
    if (typeof wx.onHide === 'function') {
      wx.onHide(() => {
        lifecycle.hide += 1;
        audio.suspend();
        if (handlers && typeof handlers.hide === 'function') handlers.hide();
      });
    }
    if (typeof wx.onShow === 'function') {
      wx.onShow(() => {
        lifecycle.show += 1;
        audio.resume();
        if (handlers && typeof handlers.show === 'function') handlers.show();
      });
    }
    if (typeof wx.onAudioInterruptionBegin === 'function') {
      wx.onAudioInterruptionBegin(() => {
        audio.interruptions.begin += 1;
        audio.suspend();
        if (handlers && typeof handlers.audioInterrupt === 'function') handlers.audioInterrupt('begin');
      });
    }
    if (typeof wx.onAudioInterruptionEnd === 'function') {
      wx.onAudioInterruptionEnd(() => {
        audio.interruptions.end += 1;
        audio.resume();
        if (handlers && typeof handlers.audioInterrupt === 'function') handlers.audioInterrupt('end');
      });
    }
    if (typeof wx.onMemoryWarning === 'function') {
      wx.onMemoryWarning(() => {
        lifecycle.memoryWarning += 1;
        if (handlers && typeof handlers.memoryWarning === 'function') handlers.memoryWarning();
      });
    }
    if (typeof wx.onUnhandledRejection === 'function') {
      wx.onUnhandledRejection((event) => {
        console.error('[木息 M0] UnhandledRejection', event && (event.reason || event));
      });
    }
  }

  function onWindowResize(handler) {
    if (typeof wx.onWindowResize !== 'function') return;
    wx.onWindowResize(() => {
      refreshEnvironment();
      if (typeof handler === 'function') handler(env);
    });
  }

  return {
    wx,
    canvas,
    ctx,
    env,
    storage,
    audio,
    sound,
    haptics,
    share,
    lifecycle,
    refreshEnvironment,
    loadFont,
    createOffscreenSurface,
    setClipboardData,
    bindTouch,
    bindLifecycle,
    onWindowResize,
    probeStorage: () => probeStorageRoundTrip(storage),
    randomSeed() {
      try {
        if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
          const values = new Uint32Array(1);
          crypto.getRandomValues(values);
          if (values[0]) return values[0];
        }
      } catch {
        // 回退到时间 + 随机数；经典模式不要求跨设备确定。
      }
      return ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1;
    },
  };
}
