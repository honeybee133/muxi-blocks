import test from 'node:test';
import assert from 'node:assert/strict';
import { SoundEngine as AppSoundEngine } from '../../game/src/ui/audio.js';
import {
  PLATFORM_DRIVE,
  PLATFORM_FALLBACK_DRIVE,
  PLATFORM_SHAPER_SAMPLES,
  SoundEngine,
  platformShaperCurve,
} from '../src/platform/sound-engine.js';

function fakeAudioContext({ withPanner = true, withShaper = true } = {}) {
  const ctx = {
    state: 'suspended',
    currentTime: 0,
    sampleRate: 128,
    resumeCalls: 0,
    suspendCalls: 0,
    nodes: { gains: [], oscillators: [], sources: [], filters: [], panners: [], buffers: [], shapers: [] },
    log: [],
    destination: { id: 'destination' },
  };
  let seq = 0;
  function param(node, name, initial = 0) {
    const p = {
      value: initial,
      events: [],
      setValueAtTime(value, time) {
        this.value = value;
        this.events.push(['set', value, time]);
        ctx.log.push(['param', node.id, name, 'set', value, time]);
        return this;
      },
      linearRampToValueAtTime(value, time) {
        this.value = value;
        this.events.push(['linear', value, time]);
        ctx.log.push(['param', node.id, name, 'linear', value, time]);
        return this;
      },
      exponentialRampToValueAtTime(value, time) {
        this.value = value;
        this.events.push(['exp', value, time]);
        ctx.log.push(['param', node.id, name, 'exp', value, time]);
        return this;
      },
      setTargetAtTime(value, time, constant) {
        this.value = value;
        this.events.push(['target', value, time, constant]);
        ctx.log.push(['param', node.id, name, 'target', value, time, constant]);
        return this;
      },
      cancelScheduledValues(time) {
        this.events.push(['cancel', time]);
        ctx.log.push(['param', node.id, name, 'cancel', time]);
      },
    };
    return p;
  }
  function makeNode(kind, bucket = `${kind}s`) {
    const node = {
      id: `${kind}#${++seq}`,
      kind,
      connected: [],
      connect(target) {
        if (!target || !target.id) throw new Error('无效音频连接');
        this.connected.push(target.id);
        ctx.log.push(['connect', this.id, target.id]);
        return target;
      },
      disconnect() {
        this.connected.length = 0;
        ctx.log.push(['disconnect', this.id]);
      },
    };
    if (ctx.nodes[bucket]) ctx.nodes[bucket].push(node);
    ctx.log.push(['node', node.id]);
    return node;
  }
  ctx.resume = () => {
    ctx.state = 'running';
    ctx.resumeCalls += 1;
    ctx.log.push(['resume']);
    return Promise.resolve();
  };
  ctx.suspend = () => {
    ctx.state = 'suspended';
    ctx.suspendCalls += 1;
    ctx.log.push(['suspend']);
    return Promise.resolve();
  };
  ctx.createGain = () => {
    const node = makeNode('gain');
    node.gain = param(node, 'gain');
    return node;
  };
  ctx.createOscillator = () => {
    const node = makeNode('oscillator', 'oscillators');
    node.type = 'sine';
    node.frequency = param(node, 'frequency');
    node.started = [];
    node.stopped = [];
    node.start = (time) => {
      node.started.push(time);
      ctx.log.push(['osc:start', node.id, time]);
    };
    node.stop = (time) => {
      node.stopped.push(time);
      ctx.log.push(['osc:stop', node.id, time]);
    };
    return node;
  };
  ctx.createBuffer = (channels, length, rate) => {
    const data = new Float32Array(length);
    const buffer = { channels, length, rate, getChannelData: () => data };
    ctx.nodes.buffers.push(buffer);
    ctx.log.push(['buffer', length, rate]);
    return buffer;
  };
  ctx.createBufferSource = () => {
    const node = makeNode('source', 'sources');
    node.buffer = null;
    node.loop = false;
    node.start = (time, offset) => ctx.log.push(['noise:start', node.id, time, offset]);
    node.stop = (time) => ctx.log.push(['noise:stop', node.id, time]);
    return node;
  };
  ctx.createBiquadFilter = () => {
    const node = makeNode('filter', 'filters');
    node.type = 'lowpass';
    node.frequency = param(node, 'frequency');
    node.Q = param(node, 'Q');
    return node;
  };
  if (withShaper) {
    ctx.createWaveShaper = () => {
      const node = makeNode('shaper', 'shapers');
      node.curve = null;
      node.oversample = 'none';
      return node;
    };
  }
  if (withPanner) {
    ctx.createStereoPanner = () => {
      const node = makeNode('panner', 'panners');
      node.pan = param(node, 'pan');
      return node;
    };
  }
  return ctx;
}

function deterministicMathRandom(seed, fn) {
  const original = Math.random;
  let state = seed >>> 0 || 1;
  Math.random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  try {
    return fn();
  } finally {
    Math.random = original;
  }
}

/** Play 引擎与 App / APK 使用的原始 SoundEngine，在相同初始图与随机序列下各建一份。 */
function createPair({ ambience = true, withPanner = true } = {}) {
  const appCtx = fakeAudioContext({ withPanner });
  const app = new AppSoundEngine();
  app.ctx = appCtx;
  app._buildBuses();
  app._buildNoise();
  app.setPrefs({ muted: false, sfx: true, ambience });

  const miniCtx = fakeAudioContext({ withPanner });
  const mini = new SoundEngine({ createWebAudioContext: () => miniCtx }, { compensation: false });
  mini.ctx = miniCtx;
  mini.unlocked = true;
  mini.paused = false;
  mini._buildBuses();
  mini._buildNoise();
  mini.setPrefs({ muted: false, sfx: true, ambience });
  appCtx.log.length = 0;
  miniCtx.log.length = 0;
  return { app, mini, appCtx, miniCtx };
}

function compareSound(name, args = [], options = {}) {
  const pair = createPair(options);
  pair.appCtx.currentTime = options.at ?? 2.5;
  pair.miniCtx.currentTime = pair.appCtx.currentTime;
  pair.appCtx.log.length = 0;
  pair.miniCtx.log.length = 0;
  deterministicMathRandom(options.seed ?? 77, () => pair.app.play(name, ...args));
  const appLog = JSON.parse(JSON.stringify(pair.appCtx.log));
  pair.appCtx.log.length = 0;
  pair.miniCtx.log.length = 0;
  deterministicMathRandom(options.seed ?? 77, () => {
    assert.equal(pair.mini.play(name, ...args), true);
  });
  const miniLog = JSON.parse(JSON.stringify(pair.miniCtx.log));
  assert.deepEqual(miniLog, appLog, `${name}(${args.join(',')}) 的音频节点 / 参数 / 时序应与 App 完全一致`);
  assert.equal(pair.mini.lastSfx, name);
  assert.deepEqual(pair.mini.lastSfxArgs, args);
  assert.equal(JSON.stringify(pair.mini.lastSfxArgs), JSON.stringify(pair.app.lastSfxArgs));
  return { pair, appLog, miniLog };
}

test('共享合成层完全沿用 App；微信端独立输出级用静态 tanh WaveShaper 补偿，不改源音效与总线', () => {
  const ctx = fakeAudioContext();
  const engine = new SoundEngine({ createWebAudioContext: () => ctx }, { compensation: false });
  engine.prepare();
  assert.equal(engine.master.gain.value, 0.95);
  assert.equal(engine.sfxBus.gain.value, 1, 'App 的 _applyGains 会把开启的音效总线目标设为 1');
  assert.equal(engine.musicBus.gain.value, 0.9);
  assert.equal(engine.compressor, undefined, '共享引擎没有自定义压缩器');
  assert.equal(engine.platformShaper, null);
  assert.equal(typeof engine._ambientTick, 'function');
  assert.equal(engine.prefs.ambience, true, '默认开启与 App 相同的自然声景');
  assert.ok(Object.getPrototypeOf(SoundEngine) === AppSoundEngine);
  assert.equal(engine.platformMode, 'shared-only');
  assert.equal(engine.platformLimiter, null);

  const compCtx = fakeAudioContext();
  const compensated = new SoundEngine({ createWebAudioContext: () => compCtx });
  compensated.prepare();
  assert.equal(compensated.platformMode, 'shaper');
  const shaper = compensated.platformShaper;
  assert.ok(shaper);
  assert.equal(shaper.oversample, '2x');
  assert.equal(shaper.curve.length, PLATFORM_SHAPER_SAMPLES);
  assert.equal(compensated.compressor, undefined, '不再安装压缩器');
  assert.equal(compensated.platformLimiter, null);
  const curve = platformShaperCurve(PLATFORM_DRIVE);
  assert.ok(curve[0] < -0.999 && curve[curve.length - 1] > 0.999, '曲线两端饱和到 ±1');
  assert.equal(curve[Math.floor(curve.length / 2)], 0, '零点无偏置');
  for (const [x, tolerance] of [[0.01, 0.002], [0.1, 0.14], [0.25, 0.04], [0.8, 0.001]]) {
    const i = Math.round(((x + 1) / 2) * (curve.length - 1));
    const point = (i / (curve.length - 1)) * 2 - 1;
    assert.ok(Math.abs(curve[i] - Math.tanh(PLATFORM_DRIVE * point)) < 1e-6, `曲线点 ${x} 应为 tanh(d×x)`);
    assert.ok(curve[i] <= 1 && curve[i] >= -1, '硬上限 ±1，不会无限放大');
    assert.ok(Math.abs(curve[i] - Math.min(1, PLATFORM_DRIVE * x)) <= tolerance, `曲线点 ${x} 接近小信号增益 / 饱和上限`);
  }
  assert.equal(compensated.master.gain.value, 0.95, '共享 master 保持 App 原增益，不改上游');
  assert.equal(compensated.platformOutputGain, 0.95 * PLATFORM_DRIVE);
  assert.equal(compensated.platformDrive, PLATFORM_DRIVE);
  assert.deepEqual(compensated.master.connected, [shaper.id], 'master 只接到独立波形整形器');
  assert.deepEqual(shaper.connected, ['destination'], '整形器接系统 destination，避免重复出声');
  assert.equal(compensated.sfxBus.connected[0], compensated.master.id, '共享音效总线拓扑不变');
  assert.equal(compensated.musicBus.connected[0], compensated.master.id, '共享音乐总线拓扑不变');
  assert.equal(compensated.sfxBus.gain.value, 1, '共享音效目标增益仍为 App 的 1');
  assert.equal(compensated.musicBus.gain.value, 0.9, '共享音乐增益仍为 App 的 .9');
  assert.equal(compCtx.nodes.shapers.length, 1);
});

test('平台输出降级：无 WaveShaper / 创建失败时直连并加保守增益，不重复连接 destination', () => {
  const noShaperCtx = fakeAudioContext({ withShaper: false });
  const direct = new SoundEngine({ createWebAudioContext: () => noShaperCtx });
  direct.prepare();
  assert.equal(direct.platformMode, 'direct');
  assert.equal(direct.platformShaper, null);
  assert.equal(direct.master.gain.value, 0.95 * PLATFORM_FALLBACK_DRIVE);
  assert.deepEqual(direct.master.connected, ['destination']);
  assert.equal(noShaperCtx.nodes.shapers.length, 0);
  assert.equal(direct.play('drop'), false, '未解锁仍不播放');
  const okCtx = fakeAudioContext();
  okCtx.createWaveShaper = () => { throw new Error('基础库波形整形器不可用'); };
  const fallback = new SoundEngine({ createWebAudioContext: () => okCtx });
  fallback.prepare();
  assert.equal(fallback.platformMode, 'direct');
  assert.equal(fallback.platformShaper, null);
  assert.equal(fallback.master.gain.value, 0.95 * PLATFORM_FALLBACK_DRIVE);
  assert.deepEqual(fallback.master.connected, ['destination']);
});

test('核心音效 parity：9 类事件 / 全部 callout 级别 / 清屏与不同线数的合成事件序列与 App 一致', () => {
  const cases = [
    ['pick', []],
    ['select', []],
    ['drop', []],
    ['invalid', []],
    ['refill', []],
    ['ui', []],
    ['gameover', []],
    ['clear', [1, 1, false]],
    ['clear', [2, 3, false]],
    ['clear', [3, 5, false]],
    ['clear', [4, 8, false]],
    ['clear', [1, 1, true]],
    ['callout', ['opening']],
    ['callout', ['big']],
    ['callout', ['mid']],
    ['callout', ['combo']],
    ['callout', ['small']],
  ];
  for (const [name, args] of cases) {
    const { appLog, miniLog } = compareSound(name, args);
    assert.ok(appLog.length > 5, `${name} 应实际创建并调度节点`);
    assert.deepEqual(miniLog, appLog);
  }
  const opening = compareSound('callout', ['opening']);
  const events = opening.miniLog;
  assert.ok(events.some((event) => event[0] === 'osc:start'));
  assert.ok(events.some((event) => event[0] === 'noise:start'));
  assert.equal(events.some((event) => event[0] === 'param' && event[3] === 'target'), false, '核心音效不应有额外压缩 / 总线补偿动作');
});

test('自然声景 parity：默认 ambience 开启时风声 / 低通滤波 / 稀疏五声音符的声像与 App 完全一致', () => {
  const pair = createPair({ ambience: true });
  pair.appCtx.currentTime = 10;
  pair.miniCtx.currentTime = 10;
  pair.appCtx.log.length = 0;
  pair.miniCtx.log.length = 0;
  deterministicMathRandom(1234, () => pair.app._ambientTick());
  const appLog = JSON.parse(JSON.stringify(pair.appCtx.log));
  pair.appCtx.log.length = 0;
  pair.miniCtx.log.length = 0;
  deterministicMathRandom(1234, () => pair.mini._ambientTick());
  const miniLog = JSON.parse(JSON.stringify(pair.miniCtx.log));
  assert.deepEqual(miniLog, appLog);
  assert.ok(miniLog.some((event) => event[0] === 'node' && event[1].startsWith('oscillator#')));
  assert.ok(miniLog.some((event) => event[0] === 'node' && event[1].startsWith('panner#')), '自然音符应带与 App 相同的声像');
  assert.ok(pair.appCtx.nodes.panners.length > 0);
  assert.equal(pair.miniCtx.nodes.panners.length, pair.appCtx.nodes.panners.length);
  assert.equal(pair.mini.windSource.buffer.length, 128);
});

test('关闭自然声景或仅关闭音效：与 App 的 prefs 语义一致；静音时全部目标为 0', () => {
  const noAmbience = createPair({ ambience: false });
  noAmbience.appCtx.currentTime = 10;
  noAmbience.miniCtx.currentTime = 10;
  noAmbience.appCtx.log.length = 0;
  noAmbience.miniCtx.log.length = 0;
  noAmbience.app._ambientTick();
  noAmbience.mini._ambientTick();
  assert.deepEqual(noAmbience.miniCtx.log, noAmbience.appCtx.log);
  assert.equal(noAmbience.miniCtx.log.length, 0, 'ambience 关闭时自然声景不应调度任何音符');
  assert.equal(noAmbience.mini.play('drop'), true, '关闭自然声景不应关闭音效');

  const sfxOff = createPair({ ambience: true });
  sfxOff.mini.setPrefs({ muted: false, sfx: false, ambience: true });
  assert.equal(sfxOff.mini.play('drop'), false);
  sfxOff.miniCtx.log.length = 0;
  sfxOff.miniCtx.currentTime = 10;
  sfxOff.mini._ambientTick();
  assert.ok(sfxOff.miniCtx.log.some((event) => event[0] === 'osc:start'), '仅关音效时自然声景仍应可播');
  sfxOff.app.setPrefs({ muted: false, sfx: false, ambience: true });
  assert.equal(sfxOff.app.play('drop'), undefined);
  sfxOff.appCtx.log.length = 0;
  sfxOff.appCtx.currentTime = 10;
  sfxOff.app._ambientTick();
  assert.deepEqual(sfxOff.miniCtx.log, sfxOff.appCtx.log);

  const muted = createPair();
  muted.mini.setPrefs({ muted: true, sfx: true, ambience: true });
  assert.equal(muted.mini.sfxOn, false);
  assert.equal(muted.mini.ambienceOn, false);
  assert.equal(muted.mini.play('drop'), false);
  assert.equal(muted.mini.sfxBus.gain.value, 0);
  assert.equal(muted.mini.musicBus.gain.value, 0);
  assert.equal(muted.mini.windGain.gain.value, 0.0001);
});

test('适配生命周期：不支持 / 创建失败 / 未解锁 / 前后台挂起恢复都不抛错，解锁后风声与自然音符计时器启动', () => {
  const missing = new SoundEngine({});
  assert.equal(missing.available, false);
  assert.equal(missing.prepare(), null);
  assert.equal(missing.unlock(), null);
  assert.equal(missing.play('drop'), false);
  assert.equal(missing.lastSfx, null);

  const broken = new SoundEngine({ createWebAudioContext() { throw new Error('模拟创建失败'); } });
  assert.equal(broken.prepare(), null);
  assert.equal(broken.unlock(), null);
  assert.match(broken.lastError, /模拟创建失败/);
  assert.equal(broken.play('drop'), false);

  const ctx = fakeAudioContext();
  const engine = new SoundEngine({ createWebAudioContext: () => ctx });
  assert.equal(engine.prepare(), ctx);
  assert.equal(ctx.state, 'suspended');
  assert.equal(engine.play('drop'), false, '预建但未解锁不能播放');
  assert.equal(engine.timer, null, '预建上下文尚不应启动自然声景计时器');
  assert.equal(engine.unlock(), ctx);
  assert.equal(ctx.state, 'running');
  assert.equal(engine.unlocked, true);
  assert.ok(engine.timer, '首次手势解锁后启动自然声景计时器');
  assert.ok(engine.noiseBuffer, '解锁时保证噪声缓冲 + 风声已就绪');
  assert.ok(engine.windSource);
  assert.equal(engine.windGain.gain.value, 0.018);
  assert.equal(engine.musicBus.gain.value, 0.9);
  assert.equal(engine.sfxBus.gain.value, 1);
  assert.equal(engine.play('drop'), true);
  engine.suspend();
  assert.equal(engine.paused, true);
  assert.equal(engine.timer, null);
  assert.equal(ctx.state, 'suspended');
  assert.equal(engine.play('ui'), false, '切后台后不应再排音');
  const before = ctx.log.length;
  ctx.currentTime = 20;
  engine._ambientTick();
  assert.equal(ctx.log.length, before, '后台挂起时自然声景 tick 应为空操作');
  engine.resume();
  assert.equal(engine.paused, false);
  assert.equal(ctx.state, 'running');
  assert.ok(engine.timer, '回前台恢复自然声景计时器');
  assert.equal(engine.play('drop'), true);
  engine.suspend();
  assert.equal(engine.play('not-a-sound'), false);
  assert.equal(engine.lastSfx, 'drop', '未知事件不应改写最近事件');
});

test('无 StereoPanner 的基础库：自然声景仍沿用 App 的降级路径（略过 pan，不抛错）', () => {
  const pair = createPair({ ambience: true, withPanner: false });
  assert.equal(pair.miniCtx.createStereoPanner, undefined);
  pair.appCtx.currentTime = 10;
  pair.miniCtx.currentTime = 10;
  pair.appCtx.log.length = 0;
  pair.miniCtx.log.length = 0;
  deterministicMathRandom(88, () => pair.app._ambientTick());
  const appLog = JSON.parse(JSON.stringify(pair.appCtx.log));
  pair.appCtx.log.length = 0;
  pair.miniCtx.log.length = 0;
  deterministicMathRandom(88, () => pair.mini._ambientTick());
  assert.deepEqual(JSON.parse(JSON.stringify(pair.miniCtx.log)), appLog);
  assert.equal(pair.miniCtx.nodes.panners.length, 0);
});
