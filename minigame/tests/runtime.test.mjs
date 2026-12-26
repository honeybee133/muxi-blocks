import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createStorageAdapter,
  createWxRuntime,
  probeStorageRoundTrip,
  readEnvironment,
  WxAudioProbe,
  WxHaptics,
  WxShare,
} from '../src/platform/wx-runtime.js';

function memoryWx() {
  const data = new Map();
  const calls = { vibrate: [], share: [], clipboard: [] };
  const wx = {
    getWindowInfo: () => ({
      windowWidth: 393,
      windowHeight: 871,
      screenWidth: 393,
      screenHeight: 871,
      pixelRatio: 3.5,
      statusBarHeight: 36,
      safeArea: { top: 36, bottom: 855, left: 0, right: 393 },
    }),
    getDeviceInfo: () => ({ brand: 'HONOR', model: 'TEST-HONOR', system: 'Android 15', platform: 'android' }),
    getAppBaseInfo: () => ({ SDKVersion: '3.18.2', version: '8.0.80', envVersion: 'develop' }),
    getStorageSync: (key) => (data.has(key) ? data.get(key) : ''),
    setStorageSync: (key, value) => data.set(key, String(value)),
    removeStorageSync: (key) => data.delete(key),
    vibrateShort: (options) => {
      calls.vibrate.push(options.type);
      if (options.success) options.success();
    },
    onShareAppMessage: () => {},
    showShareMenu: () => {},
    shareAppMessage: (payload) => calls.share.push(payload),
    setClipboardData: (options) => {
      calls.clipboard.push(options.data);
      if (options.success) options.success();
    },
  };
  return { wx, data, calls };
}

test('环境读取：新版分层接口、安全区、DPR 上限 2', () => {
  const { wx } = memoryWx();
  const env = readEnvironment(wx);
  assert.equal(env.width, 393);
  assert.equal(env.height, 871);
  assert.equal(env.pixelRatio, 3.5);
  assert.equal(env.renderDpr, 2);
  assert.equal(env.model, 'TEST-HONOR');
  assert.equal(env.SDKVersion, '3.18.2');
  assert.equal(env.safeTop, 36);
  assert.equal(env.safeBottom, 16);
});

test('存储适配器兼容 store 需要的 getItem / setItem / removeItem，并报告往返一致', () => {
  const { wx, data } = memoryWx();
  const storage = createStorageAdapter(wx);
  assert.equal(storage.getItem('missing'), null);
  storage.setItem('a', '木息');
  assert.equal(storage.getItem('a'), '木息');
  storage.removeItem('a');
  assert.equal(storage.getItem('a'), null);
  const probe = probeStorageRoundTrip(storage);
  assert.equal(probe.ok, true);
  assert.equal(Array.from(data.keys()).length, 0, '探针不应遗留测试 key');
});

test('WebAudio 探针：无接口不崩溃；有接口时首次解锁、测试音、挂起与恢复可记录', () => {
  const absent = new WxAudioProbe({});
  assert.equal(absent.available, false);
  assert.equal(absent.unlock(), false);
  assert.equal(absent.playTestTone(), false);
  assert.equal(absent.lastResult, 'failed');

  const log = [];
  const freq = { value: 0 };
  const gainValue = { value: 0 };
  const fakeContext = {
    state: 'suspended',
    currentTime: 0,
    destination: {},
    resume() {
      this.state = 'running';
      log.push('resume');
      return Promise.resolve();
    },
    suspend() {
      this.state = 'suspended';
      log.push('suspend');
      return Promise.resolve();
    },
    createOscillator() {
      return {
        type: 'sine',
        frequency: freq,
        connect() {},
        start(t) { log.push(`start:${t}`); },
        stop(t) { log.push(`stop:${t.toFixed(2)}`); },
      };
    },
    createGain() {
      return { gain: gainValue, connect() {} };
    },
  };
  const audio = new WxAudioProbe({ createWebAudioContext: () => fakeContext });
  assert.equal(audio.unlock(), true);
  assert.equal(fakeContext.state, 'running');
  assert.equal(audio.playTestTone(), true);
  assert.equal(freq.value, 660);
  assert.ok(gainValue.value > 0);
  assert.ok(log.includes('start:0') && log.includes('stop:0.18'));
  audio.suspend();
  assert.equal(fakeContext.state, 'suspended');
  audio.resume();
  assert.equal(fakeContext.state, 'running');
});

test('触感与转发探针记录调用；接口缺失时静默降级', () => {
  const absentHaptic = new WxHaptics({});
  assert.equal(absentHaptic.trigger(), false);
  assert.equal(absentHaptic.lastResult, 'unavailable');
  const { wx, calls } = memoryWx();
  const haptics = new WxHaptics(wx);
  assert.equal(haptics.trigger('light'), true);
  assert.deepEqual(calls.vibrate, ['light']);
  assert.equal(haptics.lastResult, 'called');

  const share = new WxShare(wx, { title: '测试标题', query: '' });
  assert.equal(share.register(), true);
  assert.equal(share.trigger(), true);
  assert.equal(share.lastResult, 'called');
  assert.equal(calls.share[0].title, '测试标题');
  const absentShare = new WxShare({}, { title: 'x' });
  assert.equal(absentShare.trigger(), false);
  assert.equal(absentShare.lastResult, 'unavailable');
});

test('运行时完整装配：存储、剪贴板和可选 API 在无浏览器全局下可工作', async () => {
  const { wx, calls } = memoryWx();
  const runtime = createWxRuntime(wx, {}, {});
  assert.equal(runtime.storage.getItem('none'), null);
  assert.equal(runtime.probeStorage().ok, true);
  assert.equal(await runtime.setClipboardData('诊断报告'), true);
  assert.equal(calls.clipboard[0], '诊断报告');
  assert.equal(runtime.audio.available, false);
  assert.equal(runtime.haptics.available, true);
  assert.equal(runtime.share.register(), true);
  assert.ok(runtime.share.trigger());
});

test('离屏缓存回退：没有 createOffscreenCanvas 时，第二次 createCanvas 返回离屏画布', () => {
  const screenCanvas = { role: 'screen' };
  const transforms = [];
  const offCanvas = {
    role: 'offscreen',
    width: 0,
    height: 0,
    getContext(kind) {
      assert.equal(kind, '2d');
      return { setTransform: (...args) => transforms.push(args) };
    },
  };
  let calls = 0;
  const wx = {
    createCanvas() {
      calls += 1;
      return calls === 1 ? screenCanvas : offCanvas;
    },
  };
  // 真实流程中第一次 createCanvas 已在入口创建屏幕画布，离屏只能拿后续返回值。
  assert.equal(wx.createCanvas(), screenCanvas);
  const runtime = createWxRuntime(wx, screenCanvas, {});
  const surface = runtime.createOffscreenSurface(393, 871, 2);
  assert.ok(surface);
  assert.equal(surface.canvas, offCanvas);
  assert.equal(surface.provider, 'createCanvas(offScreen)');
  assert.equal(offCanvas.width, 786);
  assert.equal(offCanvas.height, 1742);
  assert.deepEqual(transforms, [[2, 0, 0, 2, 0, 0]]);
});

test('生命周期：隐藏/返回、音频中断与内存告警计数并回调；旧基础库缺接口不抛错', () => {
  let hide = null;
  let show = null;
  let interruptBegin = null;
  let interruptEnd = null;
  let memory = null;
  const wx = {
    onHide: (cb) => { hide = cb; },
    onShow: (cb) => { show = cb; },
    onAudioInterruptionBegin: (cb) => { interruptBegin = cb; },
    onAudioInterruptionEnd: (cb) => { interruptEnd = cb; },
    onMemoryWarning: (cb) => { memory = cb; },
  };
  const runtime = createWxRuntime(wx, {}, {});
  const calls = [];
  runtime.bindLifecycle({
    hide: () => calls.push('hide'),
    show: () => calls.push('show'),
    audioInterrupt: (phase) => calls.push(`interrupt:${phase}`),
    memoryWarning: () => calls.push('memory'),
  });
  hide();
  show();
  interruptBegin();
  interruptEnd();
  memory({ level: 10 });
  assert.deepEqual(calls, ['hide', 'show', 'interrupt:begin', 'interrupt:end', 'memory']);
  assert.deepEqual(runtime.lifecycle, { hide: 1, show: 1, memoryWarning: 1 });
  const legacy = createWxRuntime({}, {}, {});
  assert.doesNotThrow(() => legacy.bindLifecycle());
  assert.deepEqual(legacy.lifecycle, { hide: 0, show: 0, memoryWarning: 0 });
});
