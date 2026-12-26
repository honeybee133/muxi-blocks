/**
 * 消除视觉演出时间线（M2）：纯数据 + 确定性随机，不接触 Canvas / wx / DOM。
 *
 * 规则引擎在 place() 时已同步完成消线并落盘；这里只消费返回事件，生成
 * 一次可回放的演出（碎片、闪线、冲击环、飘分、Callout 与轻量屏震）。
 * 渲染层按时间绘制，切后台或重开时可直接 clear() 收束，不反向修改规则。
 */
import { cellCenter, clamp } from './layout.js';

export function nowMs() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now();
  return Date.now();
}

/** 与网页版同一套文案 / 分级口径的提示层判定；返回 null 表示这一手不弹大字。 */
export function calloutForResult(result) {
  if (!result || !(result.lines > 0)) return null;
  const lines = result.lines;
  const comboAfter = result.comboAfter || 0;
  const openingBonus = result.openingBonus || 0;
  const tier = clamp(lines, 1, 4);
  const comboText = comboAfter > 1 ? ` · 连击 ×${comboAfter}` : '';

  if (result.allClear) {
    const bits = [result.swept > 0 ? '清风收尾 · 整屏 64 格' : '整屏 64 格'];
    if (openingBonus > 0) bits.push(`开门红 +${openingBonus}`);
    if (comboAfter > 1) bits.push(`连击 ×${comboAfter}`);
    return { main: '清屏!', sub: bits.join(' · '), tone: 'hot', audio: 'big', tier: 4, fullClear: true };
  }
  if (openingBonus > 0) {
    return {
      main: '开门红!',
      sub: `${lines >= 2 ? `${lines} 线齐消 · ` : '首次消线 · '}额外 +${openingBonus}`,
      tone: 'hot',
      audio: 'opening',
      tier: Math.max(2, tier),
      opening: true,
    };
  }
  if (lines >= 4) {
    return {
      main: '完美!',
      sub: `${lines >= 5 ? `${lines} 线齐消` : '四线齐消'}${comboText}`,
      tone: 'hot',
      audio: 'big',
      tier: 4,
    };
  }
  if (lines === 3) {
    return { main: '惊艳!', sub: `三线齐消${comboText}`, tone: comboAfter >= 3 ? 'hot' : 'gold', audio: 'mid', tier: 3 };
  }
  if (lines === 2) {
    return { main: '漂亮!', sub: `双线消除${comboText}`, tone: comboAfter >= 4 ? 'hot' : 'gold', audio: 'mid', tier: 2 };
  }
  if (comboAfter >= 3) {
    return {
      main: `连击 ×${comboAfter}`,
      sub: comboAfter >= 5 ? '手感正热' : '节奏来了',
      tone: comboAfter >= 5 ? 'hot' : 'silver',
      audio: 'combo',
      tier: comboAfter >= 5 ? 3 : 2,
    };
  }
  return null;
}

/** 清屏 / 多线 / 连击的输入锁定与粒子时长（毫秒）；reduced 下只保留短促亮线与飘分。 */
export function lockDurationFor(result, reduced = false) {
  if (!result || !(result.lines > 0)) return 0;
  if (reduced) return 140;
  if (result.allClear) return 1080;
  const tier = clamp(result.lines, 1, 4);
  if (tier === 1) return 520;
  if (tier === 2) return 620;
  if (tier === 3) return 730;
  return 840;
}

const SHARD_COLORS = ['#ffe7a1', '#ffd56e', '#f4c158', '#e4a33b', '#fff1b8'];
const SPARK_COLORS = ['#fff6cf', '#ffe08a', '#ffc85a'];

function centerOfCells(layout, cells) {
  if (!Array.isArray(cells) || cells.length === 0) return null;
  let x = 0;
  let y = 0;
  let count = 0;
  for (const cell of cells) {
    const row = Number.isInteger(cell.row) ? cell.row : Math.floor(cell.index / 8);
    const col = Number.isInteger(cell.col) ? cell.col : cell.index % 8;
    const point = cellCenter(layout, row, col);
    x += point.x;
    y += point.y;
    count += 1;
  }
  return count ? { x: x / count, y: y / count } : null;
}

export class FxTimeline {
  constructor({ reduced = false, quality = 'full', seed = 0x51f15e } = {}) {
    this.reduced = Boolean(reduced);
    this.quality = quality === 'lite' ? 'lite' : 'full';
    this.seed = seed >>> 0 || 1;
    this.effects = [];
    this.lockUntil = 0;
    this._id = 0;
    this._rand = seed >>> 0 || 1;
  }

  /** 设置改变时更新；不追溯修改场上已有演出。 */
  configure({ reduced, quality } = {}) {
    if (typeof reduced === 'boolean') this.reduced = reduced;
    if (quality === 'full' || quality === 'lite') this.quality = quality;
  }

  _rnd() {
    this._rand = (Math.imul(this._rand, 1664525) + 1013904223) >>> 0;
    return this._rand / 4294967296;
  }

  _push(effect) {
    this._id += 1;
    this.effects.push({ id: `fx-${this._id}`, ...effect });
  }

  clear() {
    this.effects.length = 0;
    this.lockUntil = 0;
  }

  isLocked(at = nowMs()) {
    return at < this.lockUntil;
  }

  hasActive(at = nowMs()) {
    if (at < this.lockUntil) return true;
    for (const effect of this.effects) {
      if (at < effect.at + (effect.delay || 0) + effect.life) return true;
    }
    return false;
  }

  prune(at = nowMs()) {
    if (this.effects.length === 0) return;
    this.effects = this.effects.filter((effect) => at < effect.at + (effect.delay || 0) + effect.life);
  }

  /** 无消线落子：只从落点飘出本步基础分，不锁输入。 */
  startPlace({ layout, result, at = nowMs() }) {
    const pitch = layout.grid.pitch;
    const boardCenter = { x: layout.board.x + layout.board.w / 2, y: layout.board.y + layout.board.h / 2 };
    const center = centerOfCells(layout, result.placedCells) || boardCenter;
    this._push({
      kind: 'float',
      at,
      delay: 0,
      life: 560,
      x: center.x,
      y: center.y - pitch * 0.2,
      rise: pitch * 1.25,
      text: `+${result.base}`,
      style: 'base',
      size: pitch * 0.44,
      weight: '700',
    });
    this.prune(at);
  }

  /**
   * 消线演出：输入锁定 + 闪线 / 冲击环 / 木屑 / 飘分 / Callout / 屏震。
   * @returns {{ lockUntil: number, tier: number, power: number, particles: number }}
   */
  startClear({ layout, result, at = nowMs() }) {
    const reduced = this.reduced;
    const lite = reduced || this.quality === 'lite';
    const full = Boolean(result.allClear);
    const lines = clamp(result.lines || 1, 1, 4);
    const tier = full ? 4 : lines;
    const comboAfter = result.comboAfter || 0;
    const comboHeat = comboAfter >= 8 ? 2 : comboAfter >= 5 ? 1 : 0;
    const power = full ? 4 : Math.min(4, tier + comboHeat);
    const pitch = layout.grid.pitch;
    const { board, grid } = layout;
    const boardCenter = { x: board.x + board.w / 2, y: board.y + board.h / 2 };
    const boardTop = grid.y;
    const boardHeight = grid.size;
    const placedCenter = centerOfCells(layout, result.placedCells) || boardCenter;
    const cleared = Array.isArray(result.cleared) ? result.cleared : [];
    const lockDur = lockDurationFor(result, reduced);
    const lockUntil = at + lockDur;
    this.lockUntil = Math.max(this.lockUntil, lockUntil);

    // 1) 整行 / 整列亮线：和消线坐标同一帧出现，盖在空格槽上方
    const lineLife = reduced ? 170 : 330 + tier * 22;
    for (const row of result.rows || []) {
      this._push({ kind: 'flashLine', axis: 'row', index: row, at, delay: 0, life: lineLife, intensity: reduced ? 0.26 : 0.42 + tier * 0.035 });
    }
    for (const col of result.cols || []) {
      this._push({ kind: 'flashLine', axis: 'col', index: col, at, delay: 0, life: lineLife, intensity: reduced ? 0.26 : 0.42 + tier * 0.035 });
    }
    if (full) {
      this._push({ kind: 'fullFlash', at, delay: 0, life: reduced ? 260 : 470, intensity: reduced ? 0.2 : 0.38 });
    }

    // 2) 冲击环：从落点扩散；多线 / 清屏再叠一圈以棋盘中心扩散
    if (!reduced) {
      this._push({
        kind: 'ring',
        at,
        delay: 0,
        life: full ? 680 : 430,
        x: placedCenter.x,
        y: placedCenter.y,
        r0: pitch * 0.55,
        r1: full ? board.w * 0.86 : pitch * (2.3 + tier * 0.62),
        lineWidth: full ? 5.5 : 2.6 + tier * 0.5,
        color: full ? '#fff4c4' : '#ffe08a',
        alpha: 0.78,
      });
      if (power >= 3 || full) {
        this._push({
          kind: 'ring',
          at,
          delay: 70,
          life: full ? 760 : 540,
          x: boardCenter.x,
          y: boardCenter.y,
          r0: pitch * 0.8,
          r1: board.w * (full ? 0.98 : 0.72),
          lineWidth: 3.2 + power * 0.5,
          color: '#ffc85a',
          alpha: 0.55,
        });
      }
    }

    // 3) 木屑 / 火花：按消除格向外飞散，受重力回落；有严格数量上限
    let particles = 0;
    if (!reduced && cleared.length > 0) {
      const cap = full ? 220 : 160;
      const shardBase = full ? 3 : power >= 3 ? 3 : 2;
      const sparkBase = full ? 2 : power >= 2 ? 2 : 1;
      const liteFactor = this.quality === 'lite' ? 0.55 : 1;
      for (let c = 0; c < cleared.length && particles < cap; c += 1) {
        const cell = cleared[c];
        const row = Number.isInteger(cell.row) ? cell.row : Math.floor(cell.index / 8);
        const col = Number.isInteger(cell.col) ? cell.col : cell.index % 8;
        const point = cellCenter(layout, row, col);
        // 从冲击点向外的方向，加一点随机偏转
        let dx = point.x - placedCenter.x;
        let dy = point.y - placedCenter.y;
        const len = Math.hypot(dx, dy) || 1;
        dx /= len;
        dy /= len;

        const shards = Math.round(shardBase * liteFactor);
        for (let i = 0; i < shards && particles < cap; i += 1) {
          const spread = (this._rnd() - 0.5) * 2.7;
          const cs = Math.cos(spread);
          const sn = Math.sin(spread);
          const vxDir = dx * cs - dy * sn;
          const vyDir = dx * sn + dy * cs;
          const speed = pitch * (2.5 + this._rnd() * 4.6) * (0.82 + power * 0.1);
          this._push({
            kind: 'particle',
            shape: 'shard',
            at,
            delay: this._rnd() * 42,
            life: 390 + this._rnd() * 300 + power * 26,
            x: point.x + (this._rnd() - 0.5) * pitch * 0.38,
            y: point.y + (this._rnd() - 0.5) * pitch * 0.3,
            vx: vxDir * speed + (this._rnd() - 0.5) * pitch * 1.2,
            vy: vyDir * speed - pitch * (1.7 + this._rnd() * 1.8),
            gravity: pitch * (11 + this._rnd() * 3),
            size: pitch * (0.13 + this._rnd() * 0.19) * (full ? 1.08 : 1),
            aspect: 0.55 + this._rnd() * 0.95,
            rotation: this._rnd() * Math.PI * 2,
            spin: (this._rnd() - 0.5) * 16,
            color: SHARD_COLORS[Math.floor(this._rnd() * SHARD_COLORS.length)],
            alpha: 0.95,
          });
          particles += 1;
        }

        const sparks = Math.round(sparkBase * liteFactor);
        for (let i = 0; i < sparks && particles < cap; i += 1) {
          const spread = (this._rnd() - 0.5) * 2.9;
          const cs = Math.cos(spread);
          const sn = Math.sin(spread);
          const vxDir = dx * cs - dy * sn;
          const vyDir = dx * sn + dy * cs;
          const speed = pitch * (4.5 + this._rnd() * 5.8) * (0.85 + power * 0.08);
          this._push({
            kind: 'particle',
            shape: 'spark',
            at,
            delay: 20 + this._rnd() * 90,
            life: 260 + this._rnd() * 280,
            x: point.x + (this._rnd() - 0.5) * pitch * 0.4,
            y: point.y + (this._rnd() - 0.5) * pitch * 0.35,
            vx: vxDir * speed + (this._rnd() - 0.5) * pitch * 1.6,
            vy: vyDir * speed - pitch * (1.2 + this._rnd() * 2.4),
            gravity: pitch * 4.2,
            size: pitch * (0.055 + this._rnd() * 0.065),
            color: SPARK_COLORS[Math.floor(this._rnd() * SPARK_COLORS.length)],
            alpha: 0.95,
          });
          particles += 1;
        }
      }
    }

    // 4) 飘分：基础分贴近落点；奖励 / 开门红在中部；清屏大字最后由 renderer 居中绘制
    this._push({
      kind: 'float',
      at,
      delay: 0,
      life: 640,
      x: placedCenter.x,
      y: placedCenter.y - pitch * 0.15,
      rise: pitch * (1.2 + power * 0.08),
      text: full ? `整屏 +${result.base}` : `+${result.base}`,
      style: 'base',
      size: pitch * (full ? 0.48 : 0.42),
      weight: '700',
    });
    if (result.bonus > 0) {
      this._push({
        kind: 'float',
        at,
        delay: reduced ? 0 : 46,
        life: reduced ? 720 : 860 + power * 22,
        x: boardCenter.x,
        y: boardTop + boardHeight * (result.openingBonus > 0 ? 0.68 : 0.63),
        rise: pitch * (1.35 + power * 0.1),
        text: `+${result.bonus}`,
        style: 'bonus',
        size: pitch * (0.68 + power * 0.055),
        weight: '700',
      });
    }
    if (result.openingBonus > 0) {
      this._push({
        kind: 'float',
        at,
        delay: reduced ? 0 : result.bonus > 0 ? 140 : 36,
        life: reduced ? 760 : 930,
        x: boardCenter.x,
        y: boardTop + boardHeight * (result.bonus > 0 ? 0.78 : 0.7),
        rise: pitch * 0.95,
        text: `开门红 +${result.openingBonus}`,
        style: 'opening',
        size: pitch * (0.42 + Math.min(2, tier) * 0.035),
        weight: '700',
      });
    }

    // 5) 提示大字（同时驱动 callout 提示音，由 App 在 onSessionEvent 中触发）
    const callout = calloutForResult(result);
    if (callout) {
      const longBurst = callout.opening || tier >= 3;
      this._push({
        kind: 'callout',
        at,
        delay: reduced ? 0 : 30,
        life: reduced ? 620 : longBurst ? 1040 : 940,
        x: boardCenter.x,
        y: boardTop + boardHeight * (callout.fullClear ? 0.35 : 0.37),
        main: callout.main,
        sub: callout.sub,
        tone: callout.tone,
        audio: callout.audio,
        tier: callout.tier ?? tier,
        fullClear: Boolean(callout.fullClear),
        opening: Boolean(callout.opening),
      });
    }

    // 6) 屏震：只在棋盘容器内生效（renderer 平移棋盘，不移动整屏按钮）
    if (!reduced) {
      this._push({
        kind: 'shake',
        at,
        delay: 0,
        life: full ? 720 : 230 + tier * 55,
        power: full ? 7.4 : Math.min(6.4, 1.3 + power * 0.95),
        freq: full ? 9.2 : 7.2 + power * 0.65,
      });
    }

    this.prune(at);
    return { lockUntil, tier, power, particles };
  }

  /** 屏震偏移：指数式衰减的二维简谐位移，单位逻辑像素。 */
  shakeOffset(at = nowMs()) {
    let result = null;
    for (const effect of this.effects) {
      if (effect.kind !== 'shake') continue;
      const age = at - effect.at - (effect.delay || 0);
      if (age < 0 || age >= effect.life) continue;
      const p = age / effect.life;
      const amp = effect.power * (1 - p) ** 1.6;
      const phase = (age / 1000) * effect.freq * Math.PI * 2;
      result = { x: Math.sin(phase) * amp, y: Math.cos(phase * 1.37) * amp * 0.72 };
    }
    return result;
  }
}
