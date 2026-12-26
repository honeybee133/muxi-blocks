/**
 * 微信小游戏音频适配层（M2 音频对齐）。
 *
 * 直接继承 App / APK 内同一份 `game/src/ui/audio.js` 的 SoundEngine：
 * 音高、音色、配方、音量、主/音效/音乐总线、声像、风声与五声自然声景全部同源，
 * 本文件只负责把它们接到 `wx.createWebAudioContext()` 与前后台生命周期。
 * 不再复制或重写 App 的合成配方，避免再次出现两套音效漂移。
 */
import { SoundEngine as AppSoundEngine } from '../../../game/src/ui/audio.js';

const SFX_NAMES = new Set(['pick', 'select', 'drop', 'invalid', 'refill', 'clear', 'callout', 'gameover', 'ui']);

/**
 * 微信端独立的输出补偿（不进入共享 App SoundEngine）：
 * 0.3.2 用 master×8 → DynamicsCompressor 限幅，真机仍偏小；OfflineAudioContext 复核发现
 * Chromium 的压缩器对短瞬态（ui / drop）在起始段有额外压低，反而没有放大，且行为依赖上下文。
 * 0.3.3 改为静态 WaveShaper 软削波：共享 master(.95) 之后直接接
 *   y = tanh(8 × x)（x 为 master 输出；小信号增益约 ×8，最大绝对值 ≤ 1）
 * 完全确定、无起始压限 / release 行为；不改共享 master 增益、音效配方或包络。
 * 无 WaveShaper 或重接失败时回退为保守直连 master×4 = 3.8。
 */
export const PLATFORM_SHAPER_DRIVE = 8;
export const PLATFORM_DRIVE = PLATFORM_SHAPER_DRIVE;
export const PLATFORM_FALLBACK_DRIVE = 4;
export const PLATFORM_SHAPER_SAMPLES = 8193;

/** 对称 tanh 曲线：±1 输入平滑收束到 ±tanh(drive)，小信号保持平台增益。 */
export function platformShaperCurve(drive = PLATFORM_SHAPER_DRIVE, samples = PLATFORM_SHAPER_SAMPLES) {
  const count = Math.max(3, Math.floor(samples));
  const curve = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const x = (i / (count - 1)) * 2 - 1;
    curve[i] = Math.tanh(drive * x);
  }
  return curve;
}

function errorText(error) {
  return (error && (error.message || String(error))) || '音频异常';
}

export class SoundEngine extends AppSoundEngine {
  constructor(wx, { compensation = true, drive = PLATFORM_DRIVE } = {}) {
    super();
    this.wx = wx || {};
    this.available = typeof this.wx.createWebAudioContext === 'function';
    this.unlocked = false;
    this.paused = false;
    this.lastError = '';
    this._noiseTimer = null;
    this.platformCompensation = compensation !== false;
    this.platformDrive = Number.isFinite(drive) && drive > 0 ? drive : PLATFORM_DRIVE;
    this.platformLimiter = null;
    this.platformShaper = null;
    this.platformMode = this.platformCompensation ? 'pending' : 'shared-only';
    this.platformOutputGain = 0.95;
  }

  /**
   * 先调用共享 App 的 _buildBuses()（音效 / 音乐 / 风声总线完全同源），
   * 再仅在微信端把 master 改接到独立输出补偿级；compensation:false 用于 parity 测试。
   */
  _buildBuses() {
    super._buildBuses();
    if (!this.platformCompensation) {
      this.platformLimiter = null;
      this.platformShaper = null;
      this.platformMode = 'shared-only';
      this.platformOutputGain = this.master.gain.value;
      return;
    }
    this._installPlatformOutput();
  }

  _installPlatformOutput() {
    const ctx = this.ctx;
    const baseGain = Number.isFinite(this.master.gain.value) && this.master.gain.value > 0
      ? this.master.gain.value
      : 0.95;
    this.platformLimiter = null;
    this.platformShaper = null;
    this.platformMode = 'direct';
    let shaper = null;
    if (typeof ctx.createWaveShaper === 'function') {
      try {
        shaper = ctx.createWaveShaper();
        shaper.curve = platformShaperCurve(this.platformDrive);
        try {
          shaper.oversample = '2x';
        } catch {
          // 某些基础库 oversample 不可写时保持默认。
        }
      } catch {
        shaper = null;
      }
    }
    let disconnected = false;
    if (shaper) {
      try {
        if (typeof this.master.disconnect !== 'function') throw new Error('缺少 disconnect');
        this.master.disconnect();
        disconnected = true;
        // 不再改共享 master 增益；小信号 ×drive 由静态曲线的初始斜率提供。
        this.master.gain.value = baseGain;
        this.master.connect(shaper);
        shaper.connect(ctx.destination);
        this.platformShaper = shaper;
        this.platformMode = 'shaper';
        this.platformOutputGain = baseGain * this.platformDrive;
        return;
      } catch {
        this.platformShaper = null;
        this.platformMode = 'direct';
        if (disconnected) {
          try {
            this.master.connect(ctx.destination);
          } catch {
            // 下一行仍会给出增益；若连接也失败则保持静默降级。
          }
        }
      }
    }
    // 无 WaveShaper / 重接失败：保守平台增益，不破坏共享合成，不让峰值无上限硬削。
    this.master.gain.value = baseGain * PLATFORM_FALLBACK_DRIVE;
    this.platformOutputGain = baseGain * PLATFORM_FALLBACK_DRIVE;
  }

  /** 空闲时预建上下文与总线（通常为 suspended），首次手势只负责 resume。 */
  prepare() {
    if (this.ctx || !this.available) return this.ctx;
    try {
      const ctx = this.wx.createWebAudioContext();
      if (!ctx) throw new Error('createWebAudioContext 返回空');
      this.ctx = ctx;
      this._buildBuses();
      this._scheduleNoise();
      this.lastError = '';
      return this.ctx;
    } catch (error) {
      this.ctx = null;
      this.lastError = errorText(error);
      return null;
    }
  }

  /** 不依赖 window.requestIdleCallback；空闲 600ms 后建 1 秒噪声缓冲与风声。 */
  _scheduleNoise() {
    if (this._noiseScheduled || this.noiseBuffer) return;
    this._noiseScheduled = true;
    this._noiseTimer = setTimeout(() => {
      this._noiseScheduled = false;
      this._noiseTimer = null;
      if (!this.ctx || this.noiseBuffer) return;
      try {
        this._buildNoise();
      } catch (error) {
        this.lastError = errorText(error);
      }
    }, 600);
    if (this._noiseTimer && typeof this._noiseTimer.unref === 'function') this._noiseTimer.unref();
  }

  _startAmbientTimer() {
    if (this.timer || typeof setInterval !== 'function') return;
    this.timer = setInterval(() => {
      if (this.paused) return;
      try {
        this._ambientTick();
      } catch (error) {
        this.lastError = errorText(error);
      }
    }, 700);
    if (this.timer && typeof this.timer.unref === 'function') this.timer.unref();
  }

  /** 必须在用户手势回调内调用，用来创建 / 恢复上下文并启动风声、稀疏自然音符。 */
  unlock() {
    try {
      const ctx = this.ctx || this.prepare();
      if (!ctx) return null;
      this.unlocked = true;
      this.paused = false;
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        const pending = ctx.resume();
        if (pending && typeof pending.catch === 'function') {
          pending.catch((error) => {
            this.lastError = errorText(error);
          });
        }
      }
      // 首次手势前若空闲噪声尚未完成，立刻补建，避免第一声缺少木击噪声 / 风声。
      if (!this.noiseBuffer) {
        try {
          this._buildNoise();
          if (this._noiseTimer && typeof clearTimeout === 'function') clearTimeout(this._noiseTimer);
          this._noiseTimer = null;
          this._noiseScheduled = false;
        } catch (error) {
          this.lastError = errorText(error);
        }
      }
      this._startAmbientTimer();
      this._applyGains();
      if (this.ambienceOn && this.nextNoteAt < ctx.currentTime) {
        this.nextNoteAt = ctx.currentTime + 0.9 + this._rnd() * 1.2;
      }
      return ctx;
    } catch (error) {
      this.lastError = errorText(error);
      return null;
    }
  }

  /** 切后台 / 音频中断：挂起上下文并停掉 700ms 自然声景计时器；回前台由 resume 再启动。 */
  suspend() {
    this.paused = true;
    if (this.timer && typeof clearInterval === 'function') {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this._noiseTimer && typeof clearTimeout === 'function') {
      clearTimeout(this._noiseTimer);
      this._noiseTimer = null;
      this._noiseScheduled = false;
    }
    if (!this.ctx || typeof this.ctx.suspend !== 'function') return;
    try {
      const pending = this.ctx.suspend();
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch {
      // 忽略挂起失败
    }
  }

  resume() {
    if (!this.ctx || !this.unlocked) return;
    this.paused = false;
    try {
      if (typeof this.ctx.resume === 'function') {
        const pending = this.ctx.resume();
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      }
      this._startAmbientTimer();
      this._applyGains();
    } catch (error) {
      this.lastError = errorText(error);
    }
  }

  /** 在共享 App 的 `_ambientTick()` 外只加小游戏前后台保护；风声 / 音符配方完全沿用。 */
  _ambientTick() {
    if (!this.unlocked || this.paused) return;
    super._ambientTick();
  }

  _canPlay(bus = 'sfx') {
    if (!this.unlocked || this.paused) return false;
    return super._canPlay(bus);
  }

  /** 统一音效入口：仍由共享 App 的 play() 合成，适配层负责状态门槛与容错。 */
  play(name, ...args) {
    if (!this._canPlay('sfx') || !SFX_NAMES.has(name)) return false;
    this.lastError = '';
    try {
      super.play(name, ...args);
      return true;
    } catch (error) {
      this.lastError = errorText(error);
      return false;
    }
  }
}
