/*
 * 仅用于无头 Chromium 的 wx 最小替身，把鼠标转换为单指触摸。
 * 它不是微信运行时，不参与 dist 打包，也不能用于真机兼容性结论。
 */
(() => {
  const canvas = document.getElementById('stage');
  const callbacks = { start: [], move: [], end: [], cancel: [] };
  const showCallbacks = [];
  const hideCallbacks = [];
const interruptionBegin = [];
const memoryWarning = [];
  const interruptionEnd = [];
  const resizeCallbacks = [];
  const logs = [];
  let shareHandler = null;
  let activePointer = null;
  let canvasCalls = 0;

  const storageKey = 'muxi.m0.browser-shim.storage';
  function readStore() {
    try {
      return JSON.parse(window.localStorage.getItem(storageKey) || '{}');
    } catch {
      return {};
    }
  }
  function writeStore(store) {
    window.localStorage.setItem(storageKey, JSON.stringify(store));
  }

  function touchPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      identifier: event.pointerId,
      clientX: event.clientX - rect.left,
      clientY: event.clientY - rect.top,
    };
  }
  function emitTouch(kind, event) {
    const touch = touchPoint(event);
    const payload = {
      touches: kind === 'end' || kind === 'cancel' ? [] : [touch],
      changedTouches: [touch],
    };
    for (const callback of callbacks[kind]) callback(payload);
  }
  canvas.addEventListener('pointerdown', (event) => {
    if (activePointer !== null) return;
    activePointer = event.pointerId;
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // 无头浏览器某些版本不支持捕获，窗口监听仍能收到后续事件。
    }
    emitTouch('start', event);
  });
  window.addEventListener('pointermove', (event) => {
    if (event.pointerId !== activePointer) return;
    emitTouch('move', event);
  });
  window.addEventListener('pointerup', (event) => {
    if (event.pointerId !== activePointer) return;
    activePointer = null;
    logs.push({ type: 'pointerup', x: event.clientX, y: event.clientY });
    emitTouch('end', event);
  });
  window.addEventListener('pointercancel', (event) => {
    if (event.pointerId !== activePointer) return;
    activePointer = null;
    emitTouch('cancel', event);
  });
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  const audioState = { contexts: [] };
  function fakeAudioParam(initial = 0) {
    return {
      value: initial,
      setValueAtTime(value) { this.value = value; return this; },
      linearRampToValueAtTime(value) { this.value = value; return this; },
      exponentialRampToValueAtTime(value) { this.value = value; return this; },
      setTargetAtTime(value) { this.value = value; return this; },
      cancelScheduledValues() { return this; },
    };
  }
  function createFakeAudioContext() {
    const context = {
      state: 'suspended',
      currentTime: 0,
      sampleRate: 256,
      destination: {},
      log: [],
      nodes: { oscillators: 0, sources: 0, compressors: 0, shapers: 0 },
      resume() {
        this.state = 'running';
        this.log.push('resume');
        return Promise.resolve();
      },
      suspend() {
        this.state = 'suspended';
        this.log.push('suspend');
        return Promise.resolve();
      },
      createOscillator() {
        context.nodes.oscillators += 1;
        const osc = {
          type: 'sine',
          frequency: fakeAudioParam(0),
          connect() {},
          start(at) { context.log.push(`start:${at}`); },
          stop(at) { context.log.push(`stop:${at}`); },
        };
        return osc;
      },
      createGain() {
        return { gain: fakeAudioParam(0), connect() {}, disconnect() {} };
      },
      createDynamicsCompressor() {
        context.nodes.compressors += 1;
        return {
          threshold: fakeAudioParam(-24),
          knee: fakeAudioParam(30),
          ratio: fakeAudioParam(12),
          attack: fakeAudioParam(0.003),
          release: fakeAudioParam(0.25),
          reduction: 0,
          connect() {},
          disconnect() {},
        };
      },
      createWaveShaper() {
        context.nodes.shapers += 1;
        return {
          curve: null,
          oversample: 'none',
          connect() {},
          disconnect() {},
        };
      },
      createBuffer(channels, length, sampleRate) {
        const data = new Float32Array(length);
        return { channels, length, sampleRate, getChannelData: () => data };
      },
      createBufferSource() {
        context.nodes.sources += 1;
        return {
          buffer: null,
          loop: false,
          connect() {},
          start(at) { context.log.push(`noise-start:${at}`); },
          stop(at) { context.log.push(`noise-stop:${at}`); },
        };
      },
      createBiquadFilter() {
        return {
          type: 'lowpass',
          frequency: fakeAudioParam(0),
          Q: fakeAudioParam(0),
          connect() {},
        };
      },
      createStereoPanner() {
        return {
          pan: fakeAudioParam(0),
          connect() {},
        };
      },
    };
    audioState.contexts.push(context);
    return context;
  }

  window.wx = {
    createCanvas() {
      canvasCalls += 1;
      if (canvasCalls === 1) return canvas;
      // 小游戏约定：主屏只取首次 createCanvas，后续调用返回离屏画布。
      return document.createElement('canvas');
    },
    getWindowInfo() {
      return {
        windowWidth: window.innerWidth,
        windowHeight: window.innerHeight,
        screenWidth: window.innerWidth,
        screenHeight: window.innerHeight,
        pixelRatio: window.devicePixelRatio || 1,
        statusBarHeight: 32,
        safeArea: { top: 32, bottom: window.innerHeight - 16, left: 0, right: window.innerWidth },
      };
    },
    getDeviceInfo() {
      return { brand: 'HONOR', model: '浏览器替身（非真机）', system: 'Android 15 · Chromium 替身', platform: 'android' };
    },
    getAppBaseInfo() {
      return { SDKVersion: 'browser-shim', version: 'dev-shim', envVersion: 'develop' };
    },
    getSystemInfoSync() {
      return this.getWindowInfo();
    },
    getStorageSync(key) {
      const store = readStore();
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : '';
    },
    setStorageSync(key, value) {
      const store = readStore();
      store[key] = String(value);
      writeStore(store);
    },
    removeStorageSync(key) {
      const store = readStore();
      delete store[key];
      writeStore(store);
    },
    loadFont() {
      return null;
    },
    loadFontLegacy() {
      return null;
    },
    createWebAudioContext: createFakeAudioContext,
    vibrateShort(options) {
      logs.push({ type: 'vibrate', kind: options.type });
      if (options.success) options.success();
    },
    setClipboardData(options) {
      window.__m0Clipboard = options.data;
      logs.push({ type: 'clipboard', length: options.data.length });
      if (options.success) options.success();
    },
    onShareAppMessage(handler) {
      shareHandler = handler;
    },
    showShareMenu() {},
    shareAppMessage(payload) {
      logs.push({ type: 'share', payload });
      if (shareHandler) shareHandler();
    },
    onTouchStart(callback) { callbacks.start.push(callback); },
    onTouchMove(callback) { callbacks.move.push(callback); },
    onTouchEnd(callback) { callbacks.end.push(callback); },
    onTouchCancel(callback) { callbacks.cancel.push(callback); },
    onShow(callback) { showCallbacks.push(callback); },
    onHide(callback) { hideCallbacks.push(callback); },
    onMemoryWarning(callback) { memoryWarning.push(callback); },
    onAudioInterruptionBegin(callback) { interruptionBegin.push(callback); },
    onAudioInterruptionEnd(callback) { interruptionEnd.push(callback); },
    onUnhandledRejection() {},
    onWindowResize(callback) {
      window.addEventListener('resize', () => callback({ windowWidth: window.innerWidth, windowHeight: window.innerHeight }));
      resizeCallbacks.push(callback);
    },
  };

  window.__m0Shim = {
    logs,
    audioState,
    emit(name) {
      if (name === 'hide') hideCallbacks.forEach((callback) => callback());
      else if (name === 'show') showCallbacks.forEach((callback) => callback());
      else if (name === 'interrupt-begin') interruptionBegin.forEach((callback) => callback());
      else if (name === 'interrupt-end') interruptionEnd.forEach((callback) => callback());
      else if (name === 'memory-warning') memoryWarning.forEach((callback) => callback({ level: 5 }));
      else if (name === 'resize') window.dispatchEvent(new Event('resize'));
    },
  };
})();
