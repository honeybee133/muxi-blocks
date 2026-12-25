/**
 * 木息方块 · 声音引擎
 *
 * 所有音效与自然声景都由 Web Audio API 实时合成，不依赖音频文件：
 *   - 落子：一记温润的木头敲击
 *   - 消除：木片碎裂声 + 五声音阶的木质马林巴连奏（连击越高，音高越亮）
 *   - 自然声景：极轻的风声底噪 + 稀疏的五声拨音
 * 所有操作都带容错：浏览器不支持或尚未解锁时静默跳过。
 */
const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28];

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.sfxBus = null;
    this.musicBus = null;
    this.noiseBuffer = null;
    this.windGain = null;
    this.windFilter = null;
    this.windSource = null;
    this.timer = null;
    this.nextNoteAt = 0;
    this.prefs = { muted: false, sfx: true, ambience: true };
    this._rand = 0x1234567;
    this._noiseScheduled = false;
    this.lastSfx = null;
    this.lastSfxAt = 0;
  }

  setPrefs(prefs = {}) {
    this.prefs = {
      muted: Boolean(prefs.muted),
      sfx: prefs.sfx !== false,
      ambience: prefs.ambience !== false,
    };
    this._applyGains();
  }

  get sfxOn() {
    return !this.prefs.muted && this.prefs.sfx;
  }

  get ambienceOn() {
    return !this.prefs.muted && this.prefs.ambience;
  }

  /**
   * 在页面空闲时预先创建 AudioContext（通常是 suspended）与总线、噪声缓冲，
   * 把重初始化的成本从第一次拿起/拖动移出主交互路径。
   * 真正出声仍需在用户手势里调用 unlock() → resume()。
   */
  prepare() {
    if (typeof window === 'undefined' || this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this._buildBuses();
      this._scheduleNoise();
    } catch {
      this.ctx = null;
    }
  }

  /** 必须在用户手势（pointerdown/click）里调用，用来创建或恢复 AudioContext。 */
  unlock() {
    if (typeof window === 'undefined') return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AC();
        this._buildBuses();
        this._scheduleNoise();
      } catch {
        this.ctx = null;
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.timer) {
      this.timer = setInterval(() => this._ambientTick(), 700);
    }
    this._applyGains();
    if (this.ambienceOn && this.nextNoteAt < this.ctx.currentTime) {
      this.nextNoteAt = this.ctx.currentTime + 0.9 + this._rnd() * 1.2;
    }
    return this.ctx;
  }

  _rnd() {
    // xorshift，仅用于环境音的音符与声像变化
    let x = this._rand;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this._rand = x >>> 0;
    return this._rand / 4294967296;
  }

  _buildBuses() {
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.95;
    this.master.connect(ctx.destination);
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 0.9;
    this.sfxBus.connect(this.master);
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0.9;
    this.musicBus.connect(this.master);
    this._applyGains();
  }

  /**
   * 白噪声缓冲与风声节点是首次拿起时最重的初始化工作；
   * 放到手势结束后的空闲时间生成，避免拖起/松手的第一下卡顿。
   */
  _scheduleNoise() {
    if (this._noiseScheduled || this.noiseBuffer || typeof window === 'undefined') return;
    this._noiseScheduled = true;
    const run = () => {
      this._noiseScheduled = false;
      if (!this.ctx || this.noiseBuffer) return;
      this._buildNoise();
    };
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run, { timeout: 1500 });
    } else {
      window.setTimeout(run, 600);
    }
  }

  _buildNoise() {
    const ctx = this.ctx;
    if (!ctx || this.noiseBuffer) return;
    // 1 秒白噪声循环（敲击与风声共用）；循环播放足够，且减半生成量
    const len = Math.floor(ctx.sampleRate);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buffer;

    // 风声：白噪声 → 低通 → 很低的增益
    try {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;
      filter.Q.value = 0.4;
      const gain = ctx.createGain();
      gain.gain.value = 0.0001;
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.musicBus);
      src.start();
      this.windSource = src;
      this.windFilter = filter;
      this.windGain = gain;
    } catch {
      /* 风声失败不影响音效 */
    }
    this._applyGains();
  }

  _applyGains() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const sfxTarget = this.sfxOn ? 1 : 0;
    const musicTarget = this.ambienceOn ? 0.9 : 0;
    try {
      this.sfxBus.gain.cancelScheduledValues(now);
      this.sfxBus.gain.setTargetAtTime(sfxTarget, now, 0.04);
      this.musicBus.gain.cancelScheduledValues(now);
      this.musicBus.gain.setTargetAtTime(musicTarget, now, 0.25);
      if (this.windGain) {
        this.windGain.gain.cancelScheduledValues(now);
        this.windGain.gain.setTargetAtTime(this.ambienceOn ? 0.018 : 0.0001, now, 0.6);
      }
    } catch {
      /* noop */
    }
  }

  _ambientTick() {
    if (!this.ctx || !this.ambienceOn) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    const now = this.ctx.currentTime;
    const r = this._rnd();
    if (this.windGain && this.windFilter) {
      try {
        this.windGain.gain.setTargetAtTime(0.014 + r * 0.011, now, 1.8);
        this.windFilter.frequency.setTargetAtTime(340 + this._rnd() * 220, now, 2.4);
      } catch {
        /* noop */
      }
    }
    if (now < this.nextNoteAt) return;
    this.nextNoteAt = now + 2.6 + this._rnd() * 4.4;
    const notes = [60, 62, 64, 67, 69, 72, 74, 76, 79, 84];
    const midi = notes[Math.floor(this._rnd() * notes.length)];
    const pan = (this._rnd() * 2 - 1) * 0.45;
    const f = this._midi(midi);
    this._tone({ freq: f, type: 'sine', duration: 2.6, vol: 0.042, attack: 0.025, bus: 'music', pan });
    this._tone({ freq: f * 2, type: 'sine', duration: 1.5, vol: 0.014, attack: 0.02, bus: 'music', pan });
    this._tone({ freq: f * 3.01, type: 'sine', duration: 0.7, vol: 0.006, attack: 0.01, bus: 'music', pan });
  }

  _midi(n) {
    return 440 * 2 ** ((n - 69) / 12);
  }

  _canPlay(bus) {
    if (!this.ctx) return false;
    if (bus === 'music') return this.ambienceOn;
    return this.sfxOn;
  }

  _out(bus) {
    return bus === 'music' ? this.musicBus : this.sfxBus;
  }

  _tone({ freq, endFreq = null, type = 'sine', when = 0, duration = 0.15, vol = 0.1, attack = 0.005, bus = 'sfx', pan = 0 }) {
    if (!this._canPlay(bus)) return;
    const ctx = this.ctx;
    try {
      const t = ctx.currentTime + when;
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, freq), t);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + duration);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(Math.max(0.0002, vol), t + Math.min(attack, duration * 0.5));
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      let node = osc;
      if (pan && typeof ctx.createStereoPanner === 'function') {
        const p = ctx.createStereoPanner();
        p.pan.value = pan;
        node.connect(p);
        node = p;
      }
      node.connect(gain);
      gain.connect(this._out(bus));
      osc.start(t);
      osc.stop(t + duration + 0.04);
    } catch {
      /* noop */
    }
  }

  _noise({ when = 0, duration = 0.08, vol = 0.08, type = 'bandpass', freq = 900, q = 1, bus = 'sfx', freqEnd = null }) {
    if (!this._canPlay(bus) || !this.noiseBuffer) return;
    const ctx = this.ctx;
    try {
      const t = ctx.currentTime + when;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.setValueAtTime(freq, t);
      if (freqEnd) filter.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + duration);
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(Math.max(0.0002, vol), t + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this._out(bus));
      src.start(t, Math.random() * 1.4);
      src.stop(t + duration + 0.03);
    } catch {
      /* noop */
    }
  }

  _woodTap(when = 0, pitch = 1, vol = 1, bus = 'sfx') {
    this._tone({ freq: 310 * pitch, endFreq: 180 * pitch, type: 'triangle', when, duration: 0.075, vol: 0.11 * vol, attack: 0.002, bus });
    this._noise({ when, duration: 0.045, vol: 0.075 * vol, type: 'bandpass', freq: 1500 * pitch, q: 0.9, bus });
    this._noise({ when, duration: 0.02, vol: 0.035 * vol, type: 'highpass', freq: 2600, q: 0.7, bus });
  }

  _playClear(lines, combo, fullClear = false) {
    if (!this.ctx || !this.sfxOn) return;
    const tier = fullClear ? 4 : Math.min(4, Math.max(1, lines));
    const comboHeat = combo >= 8 ? 2 : combo >= 5 ? 1 : 0;
    const boost = (0.88 + tier * 0.1) * (fullClear ? 1.06 : 1);

    // 1) 低沉落地冲击 + 木质底音，让消除有重量
    this._tone({ freq: 138 - tier * 5, endFreq: 48, type: 'sine', duration: 0.2 + tier * 0.045, vol: (0.15 + tier * 0.032) * boost, attack: 0.003 });
    this._tone({ freq: 186 - tier * 4, endFreq: 72, type: 'triangle', duration: 0.11, vol: 0.068 * boost, attack: 0.002 });
    if (tier >= 2) {
      this._tone({ freq: 104, endFreq: 40, type: 'sine', when: 0.018, duration: 0.3 + tier * 0.045, vol: (0.08 + tier * 0.02) * boost, attack: 0.004 });
    }
    if (tier >= 3) {
      // 3/4 线：再叠深低频冲击，让“大消除”有落地感
      this._tone({ freq: 90, endFreq: 34, type: 'sine', when: 0.01, duration: 0.42 + tier * 0.05, vol: 0.15 + tier * 0.025, attack: 0.005 });
    }

    // 2) 木片碎裂的宽频层次：短促敲裂 + 中频木屑散开 + 高频碎光 + 后半段余屑
    this._noise({ when: 0.004, duration: 0.05, vol: 0.075 * boost, type: 'bandpass', freq: 900 + tier * 180, q: 0.7 });
    this._noise({ when: 0.018, duration: 0.22 + tier * 0.042, vol: (0.07 + tier * 0.026) * boost, type: 'bandpass', freq: 1450 + tier * 210, q: 0.65, freqEnd: 480 });
    this._noise({ when: 0.03, duration: 0.12 + tier * 0.034, vol: (0.03 + tier * 0.011) * boost, type: 'highpass', freq: 4200, q: 0.7 });
    this._noise({ when: 0.1 + tier * 0.02, duration: 0.2 + tier * 0.03, vol: 0.032 + tier * 0.006, type: 'bandpass', freq: 2600 + tier * 220, q: 0.8, freqEnd: 1100 });

    // 3) 木质马林巴连奏：连击越高起音越高；加低八度托底与五声和音让音色更饱满
    const octaveLift = Math.min(12, Math.floor(Math.log2(Math.max(1, combo))) * 3);
    const baseMidi = 62 + octaveLift;
    const notes = Math.min(12, 3 + tier * 2);
    for (let i = 0; i < notes; i += 1) {
      const when = 0.008 + i * 0.05;
      const midi = baseMidi + PENTA[i % PENTA.length];
      const f = this._midi(midi);
      const falloff = Math.max(0.45, 1 - i * 0.044);
      this._woodTap(when, 1 + i * 0.045, falloff);
      this._tone({ freq: f, type: 'triangle', when, duration: 0.42 + tier * 0.03, vol: (0.062 + tier * 0.008) * falloff * boost, attack: 0.004 });
      this._tone({ freq: f * 2, type: 'sine', when: when + 0.004, duration: 0.28, vol: (0.024 + tier * 0.004) * falloff, attack: 0.003 });
      this._tone({ freq: f * 0.5, type: 'sine', when: when + 0.002, duration: 0.3, vol: (0.018 + tier * 0.003) * falloff, attack: 0.004 });
      if (tier >= 3 && i % 2 === 0) {
        this._tone({ freq: f * 4, type: 'sine', when: when + 0.002, duration: 0.22, vol: 0.014 + tier * 0.002, attack: 0.002 });
      }
      if (tier >= 2 && i % 3 === 0) {
        this._tone({ freq: this._midi(midi + 7), type: 'triangle', when: when + 0.012, duration: 0.34, vol: (0.017 + tier * 0.003) * falloff, attack: 0.003 });
      }
    }

    // 4) 闪光尾音与连击热度：2 线起上行风铃；高连击加一层空气亮片
    if (tier >= 2) {
      const sparkle = tier >= 4 ? [88, 91, 96, 100, 103] : tier === 3 ? [84, 88, 91, 96] : [84, 88];
      sparkle.forEach((midi, i) => {
        const when = 0.17 + i * 0.05;
        this._tone({ freq: this._midi(midi), type: 'sine', when, duration: 0.55, vol: 0.03 + tier * 0.004, attack: 0.003 });
        this._tone({ freq: this._midi(midi + 12), type: 'sine', when: when + 0.008, duration: 0.34, vol: 0.011 + tier * 0.0015, attack: 0.002 });
      });
    }
    if (comboHeat > 0) {
      this._noise({ when: 0.08, duration: 0.42, vol: 0.018 + comboHeat * 0.006, type: 'highpass', freq: 6200, q: 0.5 });
    }

    // 5) 收束和弦：4 线与清屏给更完整的奖章式和声
    if (tier >= 4) {
      const chord = fullClear ? [60, 64, 67, 72, 76, 79, 84] : [72, 76, 79, 84];
      chord.forEach((midi, i) => {
        this._tone({ freq: this._midi(midi), type: 'triangle', when: 0.34 + i * 0.012, duration: 1.05, vol: i < 4 ? 0.042 : 0.026, attack: 0.008 });
        this._tone({ freq: this._midi(midi + 12), type: 'sine', when: 0.42 + i * 0.014, duration: 0.8, vol: 0.011, attack: 0.006 });
      });
    }
    if (fullClear) {
      // 清屏：额外的高音风铃上行、低音钟与亮片，给足正反馈
      [84, 88, 91, 96, 100, 103, 108].forEach((midi, i) => {
        const when = 0.1 + i * 0.055;
        this._tone({ freq: this._midi(midi), type: 'sine', when, duration: 0.62, vol: 0.034 - i * 0.002, attack: 0.003 });
        this._tone({ freq: this._midi(midi + 12), type: 'sine', when: when + 0.01, duration: 0.36, vol: 0.013, attack: 0.002 });
      });
      this._tone({ freq: this._midi(48), type: 'sine', when: 0.02, duration: 1.25, vol: 0.075, attack: 0.02 });
      this._tone({ freq: this._midi(55), type: 'sine', when: 0.03, duration: 1.1, vol: 0.045, attack: 0.02 });
      this._noise({ when: 0.02, duration: 0.55, vol: 0.036, type: 'highpass', freq: 5200, q: 0.55 });
    }
  }

  _playCallout(level) {
    if (!this.ctx || !this.sfxOn) return;
    let notes;
    if (level === 'opening') notes = [72, 76, 79, 84, 88, 91, 96];
    else if (level === 'big') notes = [72, 76, 79, 84, 88, 91];
    else if (level === 'mid') notes = [72, 76, 79, 84, 88];
    else if (level === 'combo') notes = [69, 72, 76, 79];
    else notes = [72, 76, 79];
    notes.forEach((midi, i) => {
      const when = 0.08 + i * 0.075;
      const f = this._midi(midi);
      this._tone({ freq: f, type: 'triangle', when, duration: 0.55, vol: 0.085, attack: 0.004 });
      this._tone({ freq: f * 2, type: 'sine', when: when + 0.004, duration: 0.34, vol: 0.03, attack: 0.003 });
    });
    this._noise({ when: 0.06, duration: level === 'opening' ? 0.5 : 0.34, vol: level === 'opening' ? 0.034 : 0.022, type: 'highpass', freq: 5200, q: 0.6 });
    if (level === 'opening') {
      // “开门红”：高八度的小钟声和轻快双击，听起来像奖励而不是普通消线
      this._tone({ freq: this._midi(96), type: 'sine', when: 0.62, duration: 0.7, vol: 0.05, attack: 0.003 });
      this._tone({ freq: this._midi(100), type: 'sine', when: 0.74, duration: 0.55, vol: 0.035, attack: 0.003 });
    }
  }

  _playGameOver() {
    if (!this.ctx || !this.sfxOn) return;
    // 失败/终局音效：与画面渐暗联动——先一声低沉的木头落地，再接小调下行与低音收束
    this._tone({ freq: 172, endFreq: 52, type: 'sine', duration: 0.55, vol: 0.2, attack: 0.004 });
    this._noise({ when: 0.005, duration: 0.32, vol: 0.055, type: 'bandpass', freq: 950, q: 0.6, freqEnd: 260 });
    const melody = [72, 70, 67, 64, 62, 59, 57];
    melody.forEach((midi, i) => {
      const when = 0.06 + i * 0.16;
      const f = this._midi(midi);
      const vol = 0.085 - i * 0.006;
      this._tone({ freq: f, type: 'triangle', when, duration: 0.62, vol, attack: 0.006 });
      this._tone({ freq: f * 0.5, type: 'sine', when: when + 0.004, duration: 0.72, vol: vol * 0.55, attack: 0.008 });
      this._tone({ freq: f * 2, type: 'sine', when: when + 0.01, duration: 0.34, vol: vol * 0.2, attack: 0.004 });
      if (i % 2 === 0) this._woodTap(when, 0.7 + i * 0.015, 0.45);
    });
    // 低音小调收束（A 小调）加极轻的不协和，明确“终局”但不刺耳
    [45, 52, 57, 60].forEach((midi, i) => {
      this._tone({ freq: this._midi(midi), type: 'sine', when: 1.28 + i * 0.03, duration: 1.7, vol: 0.05, attack: 0.05 });
    });
    this._tone({ freq: this._midi(57), type: 'triangle', when: 1.3, duration: 1.3, vol: 0.055, attack: 0.03 });
    this._tone({ freq: this._midi(56), type: 'sine', when: 1.31, duration: 1.2, vol: 0.018, attack: 0.04 });
    this._noise({ when: 1.22, duration: 0.7, vol: 0.025, type: 'lowpass', freq: 420, q: 0.4, freqEnd: 160 });
  }

  /** 供主流程调用的统一入口 */
  play(name, ...args) {
    if (!this.ctx || !this.sfxOn) return;
    this.lastSfx = name;
    this.lastSfxArgs = args;
    this.lastSfxAt = typeof performance !== 'undefined' ? performance.now() : 0;
    try {
      switch (name) {
        case 'pick':
          this._woodTap(0, 1.18, 0.65);
          break;
        case 'select':
          this._tone({ freq: 620, endFreq: 700, type: 'sine', duration: 0.09, vol: 0.045, attack: 0.008 });
          this._woodTap(0, 1.3, 0.35);
          break;
        case 'drop':
          this._tone({ freq: 155, endFreq: 68, type: 'sine', duration: 0.13, vol: 0.22, attack: 0.003 });
          this._woodTap(0, 0.9, 0.95);
          break;
        case 'invalid':
          this._tone({ freq: 130, endFreq: 92, type: 'sine', duration: 0.11, vol: 0.11, attack: 0.004 });
          this._tone({ freq: 118, endFreq: 84, type: 'sine', when: 0.075, duration: 0.12, vol: 0.08, attack: 0.004 });
          break;
        case 'refill':
          [76, 79, 84].forEach((midi, i) => {
            this._tone({ freq: this._midi(midi), type: 'triangle', when: i * 0.07, duration: 0.36, vol: 0.05, attack: 0.006 });
          });
          break;
        case 'clear':
          this._playClear(args[0] ?? 1, args[1] ?? 1, Boolean(args[2]));
          break;
        case 'callout':
          this._playCallout(args[0] ?? 'small');
          break;
        case 'gameover':
          this._playGameOver();
          break;
        case 'ui':
          this._tone({ freq: 520, endFreq: 560, type: 'sine', duration: 0.055, vol: 0.035, attack: 0.004 });
          break;
        default:
          break;
      }
    } catch {
      /* 音效失败不阻断游戏 */
    }
  }
}
