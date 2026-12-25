const ONE_SHOTS = [
  'pick',
  'select',
  'invalid',
  'drop',
  'refill',
  'clear_small',
  'clear_big',
  'callout',
  'gameover',
  'ui',
];

/**
 * 音效适配：播放打包好的本地短音频，不依赖小游戏 Web Audio 的兼容性。
 * 所有创建与播放错误都吞掉，静音、切后台和音频中断会停止播放。
 */
export class MiniAudio {
  constructor(wx, { base = 'assets/audio/' } = {}) {
    this.wx = wx;
    this.base = base;
    this.prefs = { muted: false, sfx: true, ambience: true };
    this.unlocked = false;
    this.hidden = false;
    this.interrupted = false;
    this.contexts = new Map();
    this.ambience = null;
    this.ambiencePlaying = false;
    try {
      if (typeof wx.setInnerAudioOption === 'function') {
        wx.setInnerAudioOption({ obeyMuteSwitch: false, mixWithOther: false });
      }
    } catch {
      /* noop */
    }
  }

  setPrefs(prefs = {}) {
    this.prefs = {
      muted: Boolean(prefs.muted),
      sfx: prefs.sfx !== false,
      ambience: prefs.ambience !== false,
    };
    this._syncAmbience();
  }

  get sfxOn() {
    return this.unlocked && !this.hidden && !this.interrupted && !this.prefs.muted && this.prefs.sfx;
  }

  get ambienceOn() {
    return (
      this.unlocked && !this.hidden && !this.interrupted && !this.prefs.muted && this.prefs.ambience
    );
  }

  _context(name, loop = false) {
    const cached = this.contexts.get(name);
    if (cached) return cached;
    let ctx;
    try {
      ctx = this.wx.createInnerAudioContext();
      ctx.src = `${this.base}${name}.wav`;
      ctx.loop = loop;
      ctx.autoplay = false;
      ctx.volume = loop ? 0.24 : 0.72;
      if (typeof ctx.onError === 'function') ctx.onError(() => {});
    } catch {
      return null;
    }
    this.contexts.set(name, ctx);
    return ctx;
  }

  unlock() {
    this.unlocked = true;
    this._syncAmbience();
  }

  pause() {
    this.hidden = true;
    this._stopAmbience();
  }

  resume() {
    this.hidden = false;
    this._syncAmbience();
  }

  interrupt() {
    this.interrupted = true;
    this._syncAmbience();
  }

  resumeAfterInterruption() {
    this.interrupted = false;
    this._syncAmbience();
  }

  _syncAmbience() {
    if (this.ambienceOn) this._startAmbience();
    else this._stopAmbience();
  }

  _startAmbience() {
    if (!this.unlocked || this.hidden || this.interrupted || this.prefs.muted || !this.prefs.ambience) return;
    if (this.ambiencePlaying) return;
    if (!this.ambience) this.ambience = this._context('ambience', true);
    if (!this.ambience) return;
    try {
      this.ambience.volume = 0.24;
      this.ambience.play();
      this.ambiencePlaying = true;
    } catch {
      this.ambiencePlaying = false;
    }
  }

  _stopAmbience() {
    if (!this.ambience || !this.ambiencePlaying) return;
    try {
      this.ambience.pause();
    } catch {
      /* noop */
    }
    this.ambiencePlaying = false;
  }

  play(name, ...args) {
    if (!this.sfxOn) return;
    let file = name;
    if (name === 'clear') {
      const lines = args[0] || 1;
      const fullClear = Boolean(args[2]);
      file = lines >= 4 || fullClear ? 'clear_big' : 'clear_small';
    } else if (name === 'callout') {
      file = args[0] === 'big' ? 'clear_big' : 'callout';
    } else if (name === 'gameover' && args[0] === 'win') {
      file = 'clear_big';
    }
    if (!ONE_SHOTS.includes(file)) return;
    const ctx = this._context(file);
    if (!ctx) return;
    try {
      ctx.stop();
      ctx.play();
    } catch {
      /* noop */
    }
  }

  destroy() {
    this._stopAmbience();
    for (const ctx of this.contexts.values()) {
      try {
        ctx.stop();
        ctx.destroy();
      } catch {
        /* noop */
      }
    }
    this.contexts.clear();
    this.ambience = null;
    this.ambiencePlaying = false;
  }
}
