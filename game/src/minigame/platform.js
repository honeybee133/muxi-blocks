/**
 * 微信小游戏平台适配层。
 * 游戏逻辑和渲染只认这一层提供的接口；所有 wx 调用集中在文件内。
 */
export function createWxPlatform(wx) {
  if (!wx) throw new Error('缺少微信小游戏运行环境 wx');

  const readWindowInfo = () => {
    if (typeof wx.getWindowInfo === 'function') return wx.getWindowInfo();
    return wx.getSystemInfoSync();
  };

  const info = readWindowInfo();
  const canvas = wx.createCanvas();
  const ctx = canvas.getContext('2d');
  let width = info.windowWidth;
  let height = info.windowHeight;
  let pixelRatio = Math.min(2, Math.max(1, info.pixelRatio || 1));

  const applyCanvasSize = () => {
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  };
  applyCanvasSize();

  const storage = {
    getItem(key) {
      try {
        const value = wx.getStorageSync(key);
        return value === '' || value === undefined || value === null ? null : value;
      } catch {
        return null;
      }
    },
    setItem(key, value) {
      try {
        wx.setStorageSync(key, value);
      } catch {
        /* 存储满或不可用时保持游戏可玩 */
      }
    },
    removeItem(key) {
      try {
        wx.removeStorageSync(key);
      } catch {
        /* noop */
      }
    },
  };

  const safeAreaInsets = (source) => {
    const safe = source.safeArea;
    if (!safe) return { top: 0, bottom: 0, left: 0, right: 0 };
    return {
      top: Math.max(0, safe.top || 0),
      bottom: Math.max(0, (source.windowHeight || height) - (safe.bottom ?? source.windowHeight ?? height)),
      left: Math.max(0, safe.left || 0),
      right: Math.max(0, (source.windowWidth || width) - (safe.right ?? source.windowWidth ?? width)),
    };
  };

  let touchHandler = null;
  wx.onTouchStart((event) => touchHandler && touchHandler.start(event));
  wx.onTouchMove((event) => touchHandler && touchHandler.move(event));
  wx.onTouchEnd((event) => touchHandler && touchHandler.end(event));
  wx.onTouchCancel((event) => touchHandler && touchHandler.cancel(event));

  const hooks = { show: [], hide: [], resize: [], audioBegin: [], audioEnd: [] };
  const backHooks = [];
  wx.onShow(() => hooks.show.forEach((fn) => fn()));
  wx.onHide(() => hooks.hide.forEach((fn) => fn()));
  if (typeof wx.onWindowResize === 'function') {
    wx.onWindowResize((res) => {
      const next = readWindowInfo();
      width = (res && res.windowWidth) || next.windowWidth;
      height = (res && res.windowHeight) || next.windowHeight;
      pixelRatio = Math.min(2, Math.max(1, next.pixelRatio || pixelRatio));
      applyCanvasSize();
      const layoutInfo = {
        width,
        height,
        pixelRatio,
        safeArea: safeAreaInsets({ ...next, windowWidth: width, windowHeight: height }),
      };
      hooks.resize.forEach((fn) => fn(layoutInfo));
    });
  }
  if (typeof wx.onAudioInterruptionBegin === 'function') {
    wx.onAudioInterruptionBegin(() => hooks.audioBegin.forEach((fn) => fn()));
  }
  if (typeof wx.onAudioInterruptionEnd === 'function') {
    wx.onAudioInterruptionEnd(() => hooks.audioEnd.forEach((fn) => fn()));
  }
  if (typeof wx.onKeyDown === 'function') {
    wx.onKeyDown((res) => {
      if (res && (res.keyCode === 4 || res.key === 'Escape' || res.code === 'Escape')) {
        backHooks.forEach((fn) => fn());
      }
    });
  }

  const raf =
    typeof requestAnimationFrame === 'function'
      ? (cb) => requestAnimationFrame(cb)
      : typeof canvas.requestAnimationFrame === 'function'
        ? (cb) => canvas.requestAnimationFrame(cb)
        : (cb) => setTimeout(() => cb(Date.now()), 16);
  const caf =
    typeof cancelAnimationFrame === 'function'
      ? (id) => cancelAnimationFrame(id)
      : typeof canvas.cancelAnimationFrame === 'function'
        ? (id) => canvas.cancelAnimationFrame(id)
        : (id) => clearTimeout(id);

  if (typeof wx.showShareMenu === 'function') {
    try {
      wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    } catch {
      /* 分享菜单不可用不影响游戏 */
    }
  }
  let shareHandler = null;
  if (typeof wx.onShareAppMessage === 'function') {
    wx.onShareAppMessage(() => (shareHandler ? shareHandler() : { title: '木息方块 · 慢慢摆，也很好' }));
  }

  return {
    wx,
    canvas,
    ctx,
    storage,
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
      const current = readWindowInfo();
      return safeAreaInsets({ ...current, windowWidth: width, windowHeight: height });
    },
    raf,
    caf,
    now: () => Date.now(),
    newSeed: () => ((Date.now() & 0xffffffff) ^ Math.floor(Math.random() * 0x100000000)) >>> 0 || 1,
    onTouch(handler) {
      touchHandler = handler;
    },
    onShow(fn) {
      hooks.show.push(fn);
    },
    onHide(fn) {
      hooks.hide.push(fn);
    },
    onResize(fn) {
      hooks.resize.push(fn);
    },
    onAudioInterruptionBegin(fn) {
      hooks.audioBegin.push(fn);
    },
    onAudioInterruptionEnd(fn) {
      hooks.audioEnd.push(fn);
    },
    onBack(fn) {
      backHooks.push(fn);
    },
    haptic(type = 'light') {
      try {
        if (type === 'long' && typeof wx.vibrateLong === 'function') wx.vibrateLong({});
        else if (typeof wx.vibrateShort === 'function') wx.vibrateShort({ type });
      } catch {
        /* 触感反馈失败静默跳过 */
      }
    },
    setShareHandler(fn) {
      shareHandler = fn;
    },
    share(payload) {
      try {
        if (typeof wx.shareAppMessage === 'function') wx.shareAppMessage(payload);
        else if (typeof wx.showToast === 'function') wx.showToast({ title: '当前环境暂不支持分享', icon: 'none' });
      } catch {
        /* 分享失败不影响游戏 */
      }
    },
    captureShareImage(area, onDone) {
      try {
        if (typeof wx.canvasToTempFilePath !== 'function') {
          onDone(null);
          return;
        }
        const x = Math.max(0, Math.round(area.x));
        const y = Math.max(0, Math.round(area.y));
        const w = Math.max(1, Math.round(area.w));
        const h = Math.max(1, Math.round(area.h));
        wx.canvasToTempFilePath({
          canvas,
          x,
          y,
          width: w,
          height: h,
          destWidth: Math.min(500, w),
          destHeight: Math.max(1, Math.round((Math.min(500, w) * h) / w)),
          fileType: 'png',
          success: (res) => onDone(res.tempFilePath || null),
          fail: () => onDone(null),
        });
      } catch {
        onDone(null);
      }
    },
  };
}
