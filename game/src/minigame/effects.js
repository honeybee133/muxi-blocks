import { FONT } from './tokens.js';

function roundRect(ctx, x, y, w, h, r) {
  const n = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + n, y);
  ctx.arcTo(x + w, y, x + w, y + h, n);
  ctx.arcTo(x + w, y + h, x, y + h, n);
  ctx.arcTo(x, y + h, x, y, n);
  ctx.arcTo(x, y, x + w, y, n);
  ctx.closePath();
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Canvas 粒子/飘字/消线演出。所有动画都按时间戳计算，不依赖 DOM 与定时器。
 */
export class MiniEffects {
  constructor() {
    this.reduced = false;
    this.clearing = [];
    this.bands = [];
    this.particles = [];
    this.floats = [];
    this.callout = null;
    this.shake = null;
    this.flashes = [];
  }

  setReduced(value) {
    this.reduced = Boolean(value);
    if (this.reduced) {
      this.particles = [];
      if (this.callout) this.callout.duration = Math.min(this.callout.duration, 900);
    }
  }

  reset() {
    this.clearing = [];
    this.bands = [];
    this.particles = [];
    this.floats = [];
    this.callout = null;
    this.shake = null;
    this.flashes = [];
  }

  burstClear({ cleared, rows, cols, origin, tier = 1, fullBoard = false, palette, now }) {
    const cells = cleared.map((c) => ({
      index: c.index,
      row: Math.floor(c.index / 8),
      col: c.index % 8,
      tileId: c.tileId || 0,
    }));
    this.clearing = [{ cells, start: now, duration: this.reduced ? 30 : 150 + Math.min(4, tier) * 14 }];
    this.shake = this.reduced ? null : { start: now, end: now + (fullBoard ? 620 : 420), power: fullBoard ? 6 : 2 + Math.min(4, tier) * 0.8 };
    this.flashes = cells.map((c) => ({ row: c.row, col: c.col, start: now + 90, duration: 240 }));
    for (const row of rows) this.bands.push({ kind: 'row', index: row, start: now, duration: 360 });
    for (const col of cols) this.bands.push({ kind: 'col', index: col, start: now, duration: 360 });

    if (this.reduced) return;
    const count = fullBoard ? 78 : Math.min(70, cells.length * 2 + 8);
    for (let i = 0; i < count; i += 1) {
      const cell = cells[i % Math.max(1, cells.length)];
      const angle = Math.random() * Math.PI * 2;
      const speed = (fullBoard ? 90 : 55) + Math.random() * (fullBoard ? 250 : 170);
      const colors = [palette.light, palette.base, palette.deep, palette.hi, palette.edge];
      this.particles.push({
        x: origin.x + (Math.random() - 0.5) * 30,
        y: origin.y + (Math.random() - 0.5) * 30,
        vx: Math.cos(angle) * speed + (cell.col - 3.5) * 4,
        vy: Math.sin(angle) * speed - 95 - Math.random() * 80,
        size: 3 + Math.random() * (fullBoard ? 7 : 5),
        color: colors[i % colors.length],
        start: now + Math.random() * 70,
        life: 520 + Math.random() * 520,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 12,
        round: i % 3 === 0,
      });
    }
    if (this.particles.length > 150) this.particles.splice(0, this.particles.length - 150);
  }

  floatAt({ x, y, text, variant = 'base', delay = 0, duration = 700, now }) {
    this.floats.push({ x, y, text, variant, start: now + delay, duration });
  }

  showCallout({ main, sub, tone = 'gold', tier = 1, opening = false, duration = 1150, now }) {
    this.callout = { main, sub, tone, tier, opening, start: now, duration };
  }

  clearTileFlash(cells, now) {
    const byIndex = new Map(cells.map((c) => [c.index, c]));
    for (const c of cells) {
      const cell = byIndex.get(c.index);
      if (!cell) continue;
      this.flashes.push({ row: cell.row, col: cell.col, start: now, duration: 300 });
    }
  }

  shakeOffset(now) {
    if (!this.shake || this.reduced || now >= this.shake.end) return { x: 0, y: 0 };
    const t = Math.max(0, now - this.shake.start);
    const life = Math.max(1, this.shake.end - this.shake.start);
    const decay = 1 - t / life;
    return {
      x: Math.sin(t * 0.095) * this.shake.power * decay,
      y: Math.cos(t * 0.072) * this.shake.power * 0.55 * decay,
    };
  }

  hasActive(now) {
    if (this.shake && now < this.shake.end) return true;
    if (this.callout && now < this.callout.start + this.callout.duration) return true;
    if (this.clearing.some((c) => now < c.start + c.duration)) return true;
    if (this.bands.some((b) => now < b.start + b.duration)) return true;
    if (this.floats.some((f) => now < f.start + f.duration)) return true;
    if (this.flashes.some((f) => now < f.start + f.duration)) return true;
    return this.particles.length > 0 && this.particles.some((p) => now < p.start + p.life);
  }

  prune(now) {
    this.particles = this.particles.filter((p) => now < p.start + p.life);
    this.floats = this.floats.filter((f) => now < f.start + f.duration);
    this.clearing = this.clearing.filter((c) => now < c.start + c.duration);
    this.bands = this.bands.filter((b) => now < b.start + b.duration);
    this.flashes = this.flashes.filter((f) => now < f.start + f.duration);
    if (this.callout && now >= this.callout.start + this.callout.duration) this.callout = null;
    if (this.shake && now >= this.shake.end) this.shake = null;
  }

  /** 棋盘格上的消线高亮、残影和飞屑；在棋盘方块之后调用 */
  drawBoardEffects(ctx, layout, now) {
    const g = layout.grid;
    const cellAt = (row, col) => ({
      x: g.x + col * g.pitch,
      y: g.y + row * g.pitch,
      cx: g.x + col * g.pitch + g.cell / 2,
      cy: g.y + row * g.pitch + g.cell / 2,
    });

    for (const c of this.clearing) {
      const p = Math.min(1, (now - c.start) / c.duration);
      if (p >= 1 || p < 0) continue;
      for (const cell of c.cells) {
        const r = cellAt(cell.row, cell.col);
        const ease = 1 - Math.pow(1 - p, 2);
        ctx.save();
        ctx.globalAlpha = 0.85 * (1 - ease);
        ctx.fillStyle = '#fff3cc';
        roundRect(ctx, r.x + 2, r.y + 2, g.cell - 4, g.cell - 4, g.cell * 0.18);
        ctx.fill();
        ctx.strokeStyle = '#ffe6a6';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }
    }

    for (const b of this.bands) {
      const p = Math.min(1, (now - b.start) / b.duration);
      if (p < 0 || p >= 1) continue;
      ctx.save();
      ctx.globalAlpha = 0.34 * (1 - p);
      ctx.fillStyle = '#ffe7a6';
      if (b.kind === 'row') {
        const r = cellAt(b.index, 0);
        roundRect(ctx, g.x - 2, r.y, g.w + 4, g.cell, g.cell * 0.3);
        ctx.fill();
      } else {
        const r = cellAt(0, b.index);
        roundRect(ctx, r.x, g.y - 2, g.cell, g.h + 4, g.cell * 0.3);
        ctx.fill();
      }
      ctx.restore();
    }

    for (const f of this.flashes) {
      const p = (now - f.start) / f.duration;
      if (p < 0 || p >= 1) continue;
      const r = cellAt(f.row, f.col);
      ctx.save();
      ctx.globalAlpha = Math.sin(p * Math.PI) * 0.22;
      ctx.fillStyle = '#fff1c4';
      roundRect(ctx, r.x + 2, r.y + 2, g.cell - 4, g.cell - 4, g.cell * 0.2);
      ctx.fill();
      ctx.restore();
    }
  }

  /** 粒子、飘字和中央提示；在托盘之后、弹层之前调用 */
  drawForeground(ctx, layout, now) {
    for (const p of this.particles) {
      const age = (now - p.start) / p.life;
      if (age < 0 || age >= 1) continue;
      const t = age * p.life;
      const x = p.x + p.vx * (t / 1000);
      const y = p.y + p.vy * (t / 1000) + 380 * (t / 1000) * (t / 1000);
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - age * age);
      ctx.translate(x, y);
      ctx.rotate(p.rot + p.vr * (t / 1000));
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        roundRect(ctx, -p.size / 2, -p.size / 3, p.size, p.size * 0.66, 1.5);
        ctx.fill();
      }
      ctx.restore();
    }

    for (const f of this.floats) {
      const p = (now - f.start) / f.duration;
      if (p < 0 || p >= 1) continue;
      const ease = 1 - Math.pow(1 - p, 2);
      const rise = this.reduced ? 10 : 44 * ease;
      ctx.save();
      ctx.globalAlpha = p < 0.72 ? 1 : (1 - p) / 0.28;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${f.variant === 'bonus' ? 22 : 17}px ${FONT}`;
      ctx.lineWidth = 4;
      ctx.strokeStyle = f.variant === 'bonus' ? 'rgba(122,69,20,0.6)' : 'rgba(42,22,7,0.45)';
      ctx.strokeText(f.text, f.x, f.y - rise);
      ctx.fillStyle = f.variant === 'opening' ? '#8a4c17' : f.variant === 'bonus' ? '#fff2b5' : '#fff8df';
      ctx.fillText(f.text, f.x, f.y - rise);
      ctx.restore();
    }

    if (this.callout) {
      const c = this.callout;
      const p = (now - c.start) / c.duration;
      if (p >= 0 && p < 1) {
        const inP = Math.min(1, p / 0.16);
        const outP = p < 0.8 ? 1 : Math.max(0, (1 - p) / 0.2);
        const pop = 1 + (1 - inP) * 0.34;
        const alpha = Math.min(inP, outP);
        const g = layout.grid;
        const cx = (g.x + g.right) / 2;
        const cy = (g.y + g.bottom) / 2;
        const hot = c.tone === 'hot';
        const big = c.tier >= 3 || c.opening;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(cx, cy);
        ctx.scale(pop, pop);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(44,21,4,0.55)';
        ctx.shadowBlur = 12;
        ctx.shadowOffsetY = 4;
        ctx.font = `900 ${big ? 42 : 35}px ${FONT}`;
        ctx.lineWidth = 7;
        ctx.strokeStyle = hot ? 'rgba(128,63,14,0.78)' : 'rgba(48,27,9,0.62)';
        ctx.strokeText(c.main, 0, -8);
        ctx.fillStyle = hot ? '#ffe08a' : c.tone === 'silver' ? '#fff6df' : '#ffd267';
        ctx.fillText(c.main, 0, -8);
        if (c.sub) {
          ctx.shadowBlur = 5;
          ctx.font = `700 ${Math.min(15, Math.max(11, layout.board * 0.036))}px ${FONT}`;
          ctx.lineWidth = 4;
          ctx.strokeStyle = 'rgba(44,22,5,0.62)';
          ctx.strokeText(c.sub, 0, 30);
          ctx.fillStyle = '#fff2cf';
          ctx.fillText(c.sub, 0, 30);
        }
        ctx.restore();
      }
    }
  }
}
