/**
 * 本地浏览器预览适配：仅在运行 `npm run dev` 后访问 /minigame-preview.html 时使用。
 * 微信小游戏构建不包含此文件；这里用 Pointer Events 和 localStorage 模拟平台接口。
 */
import { MiniGameApp } from './app.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const query = new URLSearchParams(location.search);
const simulateSafeArea = {
  top: Number(query.get('safeTop') || 0),
  bottom: Number(query.get('safeBottom') || 0),
};

let width = window.innerWidth;
let height = window.innerHeight;
let pixelRatio = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
const applySize = () => {
  width = window.innerWidth;
  height = window.innerHeight;
  pixelRatio = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
};
applySize();

const safeArea = {
  get top() {
    return simulateSafeArea.top;
  },
  get bottom() {
    return simulateSafeArea.bottom;
  },
  get left() {
    return 0;
  },
  get right() {
    return 0;
  },
};

const rafIds = new Map();
const platform = {
  wx: {
    setInnerAudioOption() {},
    createInnerAudioContext() {
      return {
        src: '',
        loop: false,
        volume: 1,
        play() {},
        pause() {},
        stop() {},
        seek() {},
        destroy() {},
        onError() {},
      };
    },
    shareAppMessage(payload) {
      if (navigator.share) navigator.share(payload).catch(() => {});
      else console.info('[预览] 分享', payload);
    },
  },
  canvas,
  ctx,
  storage: {
    getItem(key) {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key, value) {
      try {
        localStorage.setItem(key, value);
      } catch {
        /* noop */
      }
    },
    removeItem(key) {
      try {
        localStorage.removeItem(key);
      } catch {
        /* noop */
      }
    },
  },
  get width() {
    return width;
  },
  get height() {
    return height;
  },
  get pixelRatio() {
    return pixelRatio;
  },
  get safeArea() {
    return safeArea;
  },
  raf(cb) {
    const id = requestAnimationFrame(cb);
    rafIds.set(id, true);
    return id;
  },
  caf(id) {
    cancelAnimationFrame(id);
    rafIds.delete(id);
  },
  now: () => Date.now(),
  newSeed: () => (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0 || 1,
  onTouch(handler) {
    const active = new Map();
    const points = () =>
      [...active.entries()].map(([identifier, p]) => ({
        identifier,
        clientX: p.clientX,
        clientY: p.clientY,
      }));
    const point = (e) => ({ identifier: e.pointerId, clientX: e.clientX, clientY: e.clientY });
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const p = point(e);
      active.set(e.pointerId, p);
      handler.start({ touches: points(), changedTouches: [p] });
      e.preventDefault();
    });
    window.addEventListener('pointermove', (e) => {
      if (!active.has(e.pointerId)) return;
      const p = point(e);
      active.set(e.pointerId, p);
      handler.move({ touches: points(), changedTouches: [p] });
      e.preventDefault();
    });
    const end = (e, isCancel) => {
      if (!active.has(e.pointerId)) return;
      const p = point(e);
      active.delete(e.pointerId);
      const evt = { touches: points(), changedTouches: [p] };
      if (isCancel) handler.cancel(evt);
      else handler.end(evt);
    };
    window.addEventListener('pointerup', (e) => end(e, false));
    window.addEventListener('pointercancel', (e) => end(e, true));
    window.addEventListener('blur', () => active.clear());
  },
  onShow(fn) {
    platform._show = fn;
  },
  onHide(fn) {
    platform._hide = fn;
  },
  onResize(fn) {
    window.addEventListener('resize', () => {
      applySize();
      fn({ width, height, pixelRatio, safeArea });
    });
  },
  onAudioInterruptionBegin() {},
  onAudioInterruptionEnd() {},
  onBack(fn) {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') fn();
    });
  },
  haptic() {},
  setShareHandler(fn) {
    platform._shareHandler = fn;
  },
  share(payload) {
    platform.wx.shareAppMessage(payload);
  },
  captureShareImage(area, onDone) {
    try {
      const out = document.createElement('canvas');
      out.width = 500;
      out.height = Math.round((500 * area.h) / area.w);
      out.getContext('2d').drawImage(canvas, area.x, area.y, area.w, area.h, 0, 0, out.width, out.height);
      onDone(out.toDataURL('image/png'));
    } catch {
      onDone(null);
    }
  },
};

const app = new MiniGameApp(platform);
app.start();
window.__MUXI_PREVIEW__ = { app, platform };

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    platform._hide?.();
  } else {
    platform._show?.();
  }
});
