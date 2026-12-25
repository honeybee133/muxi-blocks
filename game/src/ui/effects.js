/**
 * 木息方块 · 粒子与飘字层
 *
 * 木屑、木刺、星火、金色花瓣、光带、放射光束与冲击环都画在一张覆盖棋盘的小画布上。
 * 消线数量越多（tier 1–4），粒子数量、光带厚度、冲击环层数、放射光束与持续时间逐级提升；
 * 连击达到 5 / 8 时还会额外增幅一级视觉强度。
 * 只在有粒子存在时运行 requestAnimationFrame，空闲时零开销。
 */
function rr(ctx, x, y, w, h, r) {
  const radius = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

const CAP = 380;

export class FxLayer {
  constructor({ layer, canvas, textHost }) {
    this.layer = layer;
    this.canvas = canvas;
    this.textHost = textHost;
    this.ctx = canvas.getContext('2d');
    this.w = 0;
    this.h = 0;
    this.dpr = 1;
    this.layerLeft = 0;
    this.layerTop = 0;
    this.particles = [];
    this.running = false;
    this.lastTs = 0;
    this.reduced = false;
    this.chips = ['#ffe294', '#f4c158', '#d79734', '#a66622', '#fff6cf'];
    this.sparks = ['#fff1bd', '#ffc95c', '#fff7df'];
    this.petals = ['#ffd76a', '#ffb347', '#fff2c4', '#e88b3a'];
    this._tick = this._tick.bind(this);
    this._onResize = () => this.resize();
    this._onScroll = () => this.syncLayout();
    this.updatePalette();
    this.resize();
    if (typeof ResizeObserver !== 'undefined') {
      try {
        this.ro = new ResizeObserver(this._onResize);
        this.ro.observe(layer);
      } catch {
        this.ro = null;
      }
    }
    window.addEventListener('resize', this._onResize);
    window.addEventListener('scroll', this._onScroll, { passive: true });
  }

  updatePalette() {
    try {
      const s = getComputedStyle(document.documentElement);
      const get = (name, fallback) => (s.getPropertyValue(name) || '').trim() || fallback;
      this.chips = ['--tile-hi', '--tile-light', '--tile', '--tile-deep', '--tile-edge'].map((n) => get(n, '#f4c158'));
      this.sparks = ['--spark', '--spark-2', '#fff7df'].map((n) => get(n, '#ffd57a'));
      this.petals = [this.sparks[0], '#ffb347', this.chips[0], '#ff8f3a'];
    } catch {
      /* noop */
    }
  }

  setReduced(reduced) {
    this.reduced = Boolean(reduced);
  }

  resize() {
    const rect = this.layer.getBoundingClientRect();
    this.layerLeft = rect.left;
    this.layerTop = rect.top;
    // 1.5 倍已足够清晰；比 2 倍少约 44% 填充像素，明显减轻释放/消线时的栅格压力
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const w = Math.max(0, rect.width);
    const h = Math.max(0, rect.height);
    if (!w || !h) return;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = Math.max(1, Math.round(h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** 缓存画布所在层的视口位置；只在尺寸/滚动/显隐变化时更新，爆发时不再读布局 */
  syncLayout() {
    const rect = this.layer.getBoundingClientRect();
    this.layerLeft = rect.left;
    this.layerTop = rect.top;
  }

  _toLayer(x, y) {
    return { x: x - this.layerLeft, y: y - this.layerTop };
  }

  _ensureLoop() {
    if (this.running) return;
    this.running = true;
    this.lastTs = 0;
    requestAnimationFrame(this._tick);
  }

  _push(p) {
    if (this.particles.length >= CAP) return false;
    this.particles.push(p);
    return true;
  }

  /**
   * 消线爆发。坐标均为视口坐标，内部转换为画布坐标。
   * @param {{
   *   crumbs: {x:number,y:number}[], rows: {y:number,left:number,right:number}[],
   *   cols: {x:number,top:number,bottom:number}[], cell: number,
   *   origin?: {x:number,y:number}|null, boardCenter?: {x:number,y:number}|null,
   *   tier?: number, combo?: number
   * }} opts
   */
  burstClear(opts) {
    if (this.reduced) return;
    const {
      crumbs = [],
      rows = [],
      cols = [],
      cell = 36,
      origin = null,
      boardCenter = null,
      tier = 1,
      combo = 1,
      fullBoard = false,
    } = opts || {};
    if (!this.w || !this.h) this.resize();
    if (this.particles.length >= CAP) return;

    const lineTier = Math.max(1, Math.min(4, Math.round(tier) || 1));
    const comboHeat = combo >= 8 ? 2 : combo >= 5 ? 1 : 0;
    // power 用于控制画面强度（连击达到 5 / 8 时额外升一级，最高 4）
    const power = Math.min(4, fullBoard ? 4 : lineTier + comboHeat);
    // 只在爆发开始时量一次偏移；此前每生成一个粒子都读取 getBoundingClientRect，
    // 一次 4 线/清屏会触发两三百次同步布局读取，是释放瞬间卡顿的主因之一。
    // 层偏移由 resize/scroll/主流程失效时同步（见 syncLayout），爆发过程零布局读取
    const toLayer = (x, y) => ({ x: x - this.layerLeft, y: y - this.layerTop });
    const spawn = () => (crumbs.length ? crumbs[Math.floor(Math.random() * crumbs.length)] : origin || boardCenter || { x: 0, y: 0 });

    // 1) 全盘放射光束（3 线及以上；4 线或高连击更密更久）
    if (power >= 3 && (boardCenter || origin)) {
      const c = toLayer((boardCenter || origin).x, (boardCenter || origin).y);
      this._push({
        kind: 'rays',
        x: c.x,
        y: c.y,
        age: 0,
        life: power >= 4 ? 0.76 : 0.58,
        count: power >= 4 ? (fullBoard ? 28 : 24) : 18,
        rot: Math.random() * Math.PI * 2,
        inner: cell * 0.28,
        outer: cell * (power >= 4 ? (fullBoard ? 10.2 : 9.2) : 7.4),
      });
    }

    // 2) 行/列光带：越高级越厚、越久、带白色束芯
    const thick = cell * (0.58 + power * 0.2);
    const beamLife = 0.19 + power * 0.055;
    for (const row of rows) {
      const a = toLayer(row.left, row.y);
      const b = toLayer(row.right, row.y);
      this._push({ kind: 'beam', horizontal: true, x: (a.x + b.x) / 2, y: a.y, len: Math.abs(b.x - a.x), thick, age: 0, life: beamLife, power });
    }
    for (const col of cols) {
      const a = toLayer(col.x, col.top);
      const b = toLayer(col.x, col.bottom);
      this._push({ kind: 'beam', horizontal: false, x: a.x, y: (a.y + b.y) / 2, len: Math.abs(a.y - b.y), thick, age: 0, life: beamLife, power });
    }

    // 3) 多层冲击环（1 线 1 层，2/3/4 线逐级增加；位置为落点中心）
    if (origin) {
      const c = toLayer(origin.x, origin.y);
      const rings = 1 + (power >= 2 ? 1 : 0) + (power >= 3 ? 1 : 0) + (power >= 4 ? 1 : 0);
      for (let i = 0; i < rings; i += 1) {
        this._push({
          kind: 'ring',
          x: c.x,
          y: c.y,
          age: 0,
          delay: i * 0.055,
          life: 0.3 + power * 0.035 + i * 0.045,
          r0: cell * (0.32 + i * 0.16),
          r1: cell * (2.25 + power * 0.42 + i * 0.95),
          power,
        });
      }
    }

    // 4) 木屑：每格 2→5 片，随线数增加；连击再添一点密度（降低总数以减少主线程压力）
    const chipFactor = [1.6, 2.2, 2.8, 3.4][lineTier - 1] + (comboHeat ? 0.25 : 0);
    const chipTarget = fullBoard
      ? 112
      : Math.min(CAP, Math.ceil(crumbs.length * chipFactor) + 8 + lineTier * 3);
    const perCrumb = crumbs.length ? Math.max(1, Math.ceil(chipTarget / crumbs.length)) : 0;
    let crumbIndex = 0;
    for (const crumb of crumbs) {
      const c = toLayer(crumb.x, crumb.y);
      // 清屏时按格子到中心的距离错峰起爆，形成整面由中心向外炸开的波
      const waveDelay = fullBoard
        ? Math.hypot(Math.floor(crumbIndex / 8) - 3.5, (crumbIndex % 8) - 3.5) * 0.017
        : 0;
      crumbIndex += 1;
      for (let i = 0; i < perCrumb; i += 1) {
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.15;
        const speed = cell * (3.2 + Math.random() * 6.4) * (1 + (power - 1) * 0.1);
        const size = cell * (0.1 + Math.random() * 0.14) * (1 + (lineTier - 1) * 0.05);
        if (!this._push({
          kind: 'chip',
          x: c.x + (Math.random() - 0.5) * cell * 0.55,
          y: c.y + (Math.random() - 0.5) * cell * 0.55,
          vx: Math.cos(angle) * speed + (Math.random() - 0.5) * cell * 2.2,
          vy: Math.sin(angle) * speed - cell * (1.1 + Math.random() * 2.4),
          gravity: cell * (27 + Math.random() * 13),
          drag: 0.55,
          size: Math.max(2.6, size),
          rot: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 15,
          age: 0,
          delay: waveDelay,
          life: 0.5 + Math.random() * 0.42 + (lineTier - 1) * 0.035 + waveDelay,
          color: this.chips[Math.floor(Math.random() * this.chips.length)],
        })) break;
      }
    }

    // 5) 长木刺（2 线起出现；清屏也从整面格子炸出）
    if (lineTier >= 2 || fullBoard) {
      const shardCount = fullBoard ? 34 : Math.min(40, 6 + lineTier * 8 + comboHeat * 6);
      for (let i = 0; i < shardCount; i += 1) {
        const src = spawn();
        const c = toLayer(src.x, src.y);
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.5;
        const speed = cell * (4.6 + Math.random() * 6.5) * (1 + (power - 2) * 0.1);
        const delay = fullBoard ? Math.random() * 0.1 : 0;
        if (!this._push({
          kind: 'shard',
          x: c.x,
          y: c.y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - cell * 1.5,
          gravity: cell * (32 + Math.random() * 12),
          drag: 0.45,
          size: Math.max(2.6, cell * (0.075 + Math.random() * 0.07)),
          rot: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 20,
          age: 0,
          delay,
          life: 0.56 + Math.random() * 0.35 + delay,
          color: this.chips[Math.floor(Math.random() * this.chips.length)],
        })) break;
      }
    }

    // 6) 星火
    const sparkCount = fullBoard
      ? 108
      : Math.min(160, (rows.length + cols.length) * (8 + 6 * lineTier) + 8 * lineTier + comboHeat * 8);
    for (let i = 0; i < sparkCount; i += 1) {
      const src = spawn();
      const c = toLayer(src.x, src.y);
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.7;
      const speed = cell * (4.2 + Math.random() * 7.2) * (1 + (lineTier - 1) * 0.08);
      if (!this._push({
        kind: 'spark',
        x: c.x,
        y: c.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - cell * 1.6,
        gravity: cell * (8 + Math.random() * 8),
        drag: 0.35,
        size: Math.max(2, cell * (0.055 + Math.random() * 0.075) * (1 + (lineTier - 1) * 0.09)),
        age: 0,
        life: 0.34 + Math.random() * 0.42 + (lineTier - 1) * 0.035,
        color: this.sparks[Math.floor(Math.random() * this.sparks.length)],
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 9,
      })) break;
    }

    // 7) 飘散金瓣：4 线或高连击时的“大场面”收尾，留得更久
    if (power >= 4) {
      const petalCount = fullBoard ? 24 : 22;
      for (let i = 0; i < petalCount; i += 1) {
        const src = spawn();
        const c = toLayer(src.x, src.y);
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.9;
        const speed = cell * (4.5 + Math.random() * 6.8);
        const delay = fullBoard ? Math.random() * 0.1 : 0;
        if (!this._push({
          kind: 'petal',
          x: c.x,
          y: c.y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - cell * 2.2,
          gravity: cell * (8 + Math.random() * 5),
          drag: 0.85,
          size: Math.max(3, cell * (0.085 + Math.random() * 0.1)),
          rot: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 9,
          age: 0,
          delay,
          life: 1.05 + Math.random() * 0.55 + delay,
          color: this.petals[Math.floor(Math.random() * this.petals.length)],
        })) break;
      }
    }

    this._ensureLoop();
  }

  _tick(ts) {
    if (!this.running) return;
    let dt = 0.016;
    if (this.lastTs) {
      const since = ts - this.lastTs;
      // 高刷屏（120/144Hz）限制在约 60–72fps：粒子层不必每个屏幕帧都重绘。
      if (since < 11) {
        requestAnimationFrame(this._tick);
        return;
      }
      dt = Math.min(0.036, Math.max(0.001, since / 1000));
    }
    this.lastTs = ts;
    const ctx = this.ctx;
    if (!ctx) return;
    const dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, this.w, this.h);

    for (const p of this.particles) {
      p.age += dt;
      if (p.age >= p.life) continue;
      if (p.kind === 'chip' || p.kind === 'shard' || p.kind === 'petal' || p.kind === 'spark') {
        if (p.delay && p.age < p.delay) continue;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += p.gravity * dt;
        p.vx *= 1 - (p.drag ?? 0.5) * dt;
        p.vy *= 1 - (p.drag ?? 0.5) * dt * 0.35;
        p.rot += p.vr * dt;
      }
    }

    // ---------- 发光层：光束、光带、冲击环、星火 ----------
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.particles) {
      if (p.age >= p.life) continue;
      if (p.kind === 'rays') {
        const t = p.age / p.life;
        const fade = Math.max(0, 1 - t * t);
        const grow = 1 - (1 - t) ** 3;
        const grad = ctx.createRadialGradient(p.x, p.y, p.inner, p.x, p.y, p.outer * (0.46 + 0.54 * grow));
        grad.addColorStop(0, `rgba(255, 244, 204, ${0.82 * fade})`);
        grad.addColorStop(0.32, `rgba(255, 215, 125, ${0.5 * fade})`);
        grad.addColorStop(0.7, `rgba(255, 179, 70, ${0.2 * fade})`);
        grad.addColorStop(1, 'rgba(255, 160, 50, 0)');
        ctx.save();
        ctx.translate(p.x, p.y);
        const rot = p.rot + t * 0.42;
        const outer = p.outer * (0.5 + 0.5 * grow);
        ctx.fillStyle = grad;
        for (let i = 0; i < p.count; i += 1) {
          const angle = rot + (i / p.count) * Math.PI * 2;
          const half = (Math.PI / p.count) * (0.5 + ((i * 11) % 7) * 0.075);
          const len = outer * (0.62 + ((i * 17) % 9) * 0.045);
          ctx.beginPath();
          ctx.moveTo(Math.cos(angle) * p.inner, Math.sin(angle) * p.inner);
          ctx.lineTo(Math.cos(angle - half) * len, Math.sin(angle - half) * len);
          ctx.lineTo(Math.cos(angle + half) * len, Math.sin(angle + half) * len);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      } else if (p.kind === 'beam') {
        const t = p.age / p.life;
        const fade = Math.max(0, 1 - t);
        const len = p.len + p.thick * 0.45;
        const h = p.thick * (0.55 + 0.62 * t);
        ctx.save();
        ctx.translate(p.x, p.y);
        if (!p.horizontal) ctx.rotate(Math.PI / 2);
        const half = h / 2;
        const grad = ctx.createLinearGradient(0, -half, 0, half);
        grad.addColorStop(0, 'rgba(255, 205, 105, 0)');
        grad.addColorStop(0.34, `rgba(255, 216, 128, ${0.34 * fade})`);
        grad.addColorStop(0.5, `rgba(255, 247, 214, ${0.92 * fade})`);
        grad.addColorStop(0.66, `rgba(255, 216, 128, ${0.34 * fade})`);
        grad.addColorStop(1, 'rgba(255, 205, 105, 0)');
        ctx.fillStyle = grad;
        rr(ctx, -len / 2, -half, len, h, half);
        ctx.fill();
        if (p.power >= 2) {
          ctx.fillStyle = `rgba(255, 252, 235, ${0.72 * fade})`;
          rr(ctx, -len * 0.48, -Math.max(1.2, h * 0.11), len * 0.96, Math.max(2.4, h * 0.22), 2);
          ctx.fill();
        }
        ctx.restore();
      } else if (p.kind === 'ring') {
        if (p.age < p.delay) continue;
        const lt = (p.age - p.delay) / (p.life - p.delay);
        const fade = Math.max(0, 1 - lt);
        const ease = 1 - (1 - lt) ** 3;
        const r = p.r0 + (p.r1 - p.r0) * ease;
        ctx.save();
        ctx.strokeStyle = `rgba(255, 231, 168, ${0.8 * fade})`;
        ctx.lineWidth = Math.max(1.2, (3.2 + p.power * 1.5) * fade);
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.stroke();
        if (p.power >= 3) {
          ctx.strokeStyle = `rgba(255, 250, 230, ${0.5 * fade})`;
          ctx.lineWidth = Math.max(1, 2.2 * fade);
          ctx.beginPath();
          ctx.arc(p.x, p.y, Math.max(0, r - 5), 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      } else if (p.kind === 'spark') {
        const t = p.age / p.life;
        const alpha = Math.min(1, (1 - t) * 1.5);
        const s = p.size * (1 - t * 0.3);
        const cos = Math.cos(p.rot);
        const sin = Math.sin(p.rot);
        // 每粒子直接 setTransform，省去 save/translate/rotate/restore；
        // 本分支在所有光束/光带/冲击环之后，外层 restore 会还原矩阵与混合模式。
        ctx.setTransform(dpr * cos, dpr * sin, -dpr * sin, dpr * cos, dpr * p.x, dpr * p.y);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(0, -s * 1.75);
        ctx.quadraticCurveTo(s * 0.32, -s * 0.32, s * 1.75, 0);
        ctx.quadraticCurveTo(s * 0.32, s * 0.32, 0, s * 1.75);
        ctx.quadraticCurveTo(-s * 0.32, s * 0.32, -s * 1.75, 0);
        ctx.quadraticCurveTo(-s * 0.32, -s * 0.32, 0, -s * 1.75);
        ctx.fill();
      }
    }
    ctx.restore();

    // ---------- 实体层：木屑、木刺、金瓣 ----------
    // 与星火相同：直接 setTransform 一次性完成旋转/平移/缩放，不再逐粒子 save/restore。
    for (const p of this.particles) {
      if (p.age >= p.life) continue;
      if (p.delay && p.age < p.delay) continue;
      const t = p.age / p.life;
      const alpha = Math.max(0, Math.min(1, t / 0.05) * Math.min(1, (1 - t) / 0.32));
      if (alpha <= 0) continue;
      if (p.kind === 'chip') {
        const cos = Math.cos(p.rot);
        const sin = Math.sin(p.rot);
        const s = p.size;
        ctx.setTransform(dpr * cos, dpr * sin, -dpr * sin, dpr * cos, dpr * p.x, dpr * p.y);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        rr(ctx, -s / 2, -s / 2, s, s, s * 0.22);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 250, 228, 0.3)';
        ctx.fillRect(-s / 2 + 0.8, -s / 2 + 0.8, Math.max(1, s - 1.6), Math.max(1, s * 0.22));
        ctx.fillStyle = 'rgba(71, 36, 8, 0.2)';
        ctx.fillRect(-s / 2, s / 2 - Math.max(1, s * 0.24), s, Math.max(1, s * 0.24));
      } else if (p.kind === 'shard') {
        const cos = Math.cos(p.rot);
        const sin = Math.sin(p.rot);
        const s = p.size;
        ctx.setTransform(dpr * cos, dpr * sin, -dpr * sin, dpr * cos, dpr * p.x, dpr * p.y);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        rr(ctx, -s * 1.6, -s * 0.45, s * 3.2, s * 0.9, s * 0.28);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 250, 228, 0.32)';
        rr(ctx, -s * 1.25, -s * 0.3, s * 2.4, Math.max(1, s * 0.2), s * 0.1);
        ctx.fill();
      } else if (p.kind === 'petal') {
        const rot = p.rot;
        const sy = 0.55 + 0.25 * Math.sin(rot * 1.7);
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        ctx.setTransform(dpr * cos, dpr * sin, -dpr * sin * sy, dpr * cos * sy, dpr * p.x, dpr * p.y);
        ctx.globalAlpha = alpha * 0.94;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size * 1.55, p.size * 0.78, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 250, 225, 0.35)';
        ctx.beginPath();
        ctx.ellipse(-p.size * 0.3, -p.size * 0.2, p.size * 0.8, p.size * 0.28, -0.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const particles = this.particles;
    let write = 0;
    for (let i = 0; i < particles.length; i += 1) {
      if (particles[i].age < particles[i].life) particles[write++] = particles[i];
    }
    particles.length = write;
    if (write > 0) {
      requestAnimationFrame(this._tick);
    } else {
      this.particles = [];
      this.running = false;
      ctx.clearRect(0, 0, this.w, this.h);
    }
  }

  /**
   * 在视口坐标 (x,y) 处生成一条向上飘散的得分文字。
   */
  floatAt({ x, y, text, variant = '', delay = 0, duration = 900, offsetX = 0, offsetY = 0 }) {
    const p = this._toLayer(x, y);
    const el = document.createElement('div');
    el.className = `fx-float ${variant}`.trim();
    el.textContent = text;
    el.style.left = `${p.x + offsetX}px`;
    el.style.top = `${p.y + offsetY}px`;
    el.style.animationDuration = `${duration}ms`;
    if (delay > 0) el.style.animationDelay = `${delay}ms`;
    this.textHost.appendChild(el);
    window.setTimeout(() => el.remove(), duration + delay + 120);
  }

  /** 中央大字提示（如「惊艳!」+「三线齐消」）；tier 逐级放大，opening 用于「开门红」 */
  callout({ main, sub = '', tone = 'is-gold', duration = 1150, tier = 1, opening = false }) {
    const el = document.createElement('div');
    const t = Math.max(1, Math.min(4, Math.round(tier) || 1));
    el.className = `callout ${tone} tier-${t}${opening ? ' is-opening' : ''}`.trim();
    const mainEl = document.createElement('span');
    mainEl.className = 'callout-main';
    mainEl.textContent = main;
    el.appendChild(mainEl);
    if (sub) {
      const subEl = document.createElement('span');
      subEl.className = 'callout-sub';
      subEl.textContent = sub;
      el.appendChild(subEl);
    }
    if (!this.reduced) el.style.animationDuration = `${duration}ms`;
    this.textHost.appendChild(el);
    window.setTimeout(() => el.remove(), duration + 160);
    return el;
  }

  clearAll() {
    this.particles = [];
    this.running = false;
    if (this.ctx) this.ctx.clearRect(0, 0, this.w, this.h);
    if (this.textHost) this.textHost.replaceChildren();
  }

  destroy() {
    this.clearAll();
    if (this.ro) this.ro.disconnect();
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('scroll', this._onScroll);
  }
}
