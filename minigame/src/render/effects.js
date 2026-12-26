/**
 * 视觉演出渲染器（M2）：只读 FxTimeline 的效果数据与控制器传入的当前帧时间，
 * 在 Canvas 2D 上直接绘制，不使用 DOM / CSS / filter / shadowBlur。
 */
import { clamp } from '../game/layout.js';
import { fitText, roundedRectPath } from './draw.js';

const TONE_FILL = Object.freeze({ hot: '#ffe279', gold: '#ffeaa6', silver: '#f7eedb' });

function ageOf(effect, at) {
  return at - effect.at - (effect.delay || 0);
}

/**
 * 在棋盘、托盘、提示与页签之后、结算遮罩之前调用。
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} app M0App 控制器（取 layout / fx / frameNow / fontStack）
 */
export function drawFx(ctx, app) {
  const fx = app.fx;
  if (!fx || fx.effects.length === 0) return;
  const at = app.frameNow;
  const layout = app.layout;
  const { grid, board } = layout;
  const pitch = grid.pitch;
  const effects = fx.effects;

  // 1) 底层闪光：整盘 / 整行整列，先于粒子与文字
  for (const effect of effects) {
    const age = ageOf(effect, at);
    if (age < 0 || age >= effect.life) continue;
    const p = age / effect.life;
    if (effect.kind === 'fullFlash') {
      const a = effect.intensity * (1 - p) ** 1.45;
      ctx.save();
      ctx.globalAlpha = a;
      roundedRectPath(ctx, grid.x, grid.y, grid.size, grid.size, board.w * 0.032);
      ctx.fillStyle = '#ffe8a8';
      ctx.fill();
      ctx.globalAlpha = Math.min(1, a * 1.45);
      ctx.strokeStyle = '#fff8dc';
      ctx.lineWidth = 4.5 * (1 - p) + 1;
      ctx.stroke();
      ctx.restore();
    }
  }
  for (const effect of effects) {
    const age = ageOf(effect, at);
    if (age < 0 || age >= effect.life || effect.kind !== 'flashLine') continue;
    const p = age / effect.life;
    const flash = Math.sin(Math.min(1, p * 1.6) * Math.PI * 0.5);
    const a = effect.intensity * (1 - p) ** 1.35 * (p < 0.12 ? p / 0.12 : 1);
    const rect = effect.axis === 'row'
      ? { x: grid.x, y: grid.y + effect.index * pitch, w: grid.size, h: pitch }
      : { x: grid.x + effect.index * pitch, y: grid.y, w: pitch, h: grid.size };
    const r = pitch * 0.14;
    ctx.save();
    ctx.globalAlpha = clamp(a * (0.7 + flash * 0.3), 0, 1);
    roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, r);
    ctx.fillStyle = '#ffe8a0';
    ctx.fill();
    ctx.globalAlpha = clamp(a * 1.75, 0, 1);
    ctx.strokeStyle = '#fff8dc';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();
  }

  // 2) 冲击环：裁在棋盘格内扩散，不让大圆穿越托盘与按钮
  ctx.save();
  roundedRectPath(ctx, grid.x, grid.y, grid.size, grid.size, pitch * 0.16);
  ctx.clip();
  for (const effect of effects) {
    const age = ageOf(effect, at);
    if (age < 0 || age >= effect.life || effect.kind !== 'ring') continue;
    const p = age / effect.life;
    const eased = 1 - (1 - p) ** 2.2;
    const radius = effect.r0 + (effect.r1 - effect.r0) * eased;
    ctx.save();
    ctx.globalAlpha = clamp(effect.alpha * (1 - p) ** 1.45, 0, 1);
    ctx.strokeStyle = effect.color;
    ctx.lineWidth = Math.max(0.8, effect.lineWidth * (1 - p * 0.55));
    ctx.beginPath();
    ctx.arc(effect.x, effect.y, Math.max(0.1, radius), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  // 3) 木屑 / 火花：抛物运动 + 旋转 / 拖尾
  for (const effect of effects) {
    if (effect.kind !== 'particle') continue;
    const age = ageOf(effect, at);
    if (age < 0 || age >= effect.life) continue;
    const t = age / effect.life;
    const seconds = age / 1000;
    const x = effect.x + effect.vx * seconds;
    const y = effect.y + effect.vy * seconds + 0.5 * effect.gravity * seconds * seconds;
    const alpha = clamp(effect.alpha * (1 - t) ** 1.25, 0, 1);
    if (effect.shape === 'spark') {
      // 短拖尾 + 光点，不调用昂贵的 shadowBlur
      const px = effect.x + effect.vx * Math.max(0, seconds - 0.028);
      const py = effect.y + effect.vy * Math.max(0, seconds - 0.028)
        + 0.5 * effect.gravity * Math.max(0, seconds - 0.028) ** 2;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = effect.color;
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(0.8, effect.size * 1.85);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.fillStyle = '#fff8dd';
      ctx.beginPath();
      ctx.arc(x, y, Math.max(0.4, effect.size * (1 - t * 0.5)), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      const scale = 1 - 0.26 * t;
      const w = Math.max(1, effect.size * scale);
      const h = Math.max(1, w * effect.aspect);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(effect.rotation + effect.spin * seconds);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = effect.color;
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.fillStyle = 'rgba(255,249,220,0.45)';
      ctx.fillRect(-w / 2 + w * 0.12, -h / 2 + h * 0.1, w * 0.72, Math.max(0.6, h * 0.18));
      ctx.restore();
    }
  }

  // 4) 飘分文字
  const stack = app.fontStack;
  for (const effect of effects) {
    if (effect.kind !== 'float') continue;
    const age = ageOf(effect, at);
    if (age < 0 || age >= effect.life) continue;
    const p = age / effect.life;
    const ease = 1 - (1 - p) ** 2.1;
    const x = effect.x;
    const y = effect.y - effect.rise * ease;
    const fade = p > 0.7 ? Math.max(0, (1 - p) / 0.3) : 1;
    const pop = p < 0.18 ? 0.72 + 0.28 * Math.min(1, p / 0.18) : 1;
    const alpha = clamp(fade * Math.min(1, age / 45 + 0.2), 0, 1);
    if (alpha <= 0) continue;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(effect.style === 'bonus' ? pop * 1.02 : pop, effect.style === 'bonus' ? pop * 1.02 : pop);
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.font = `${effect.weight || '700'} ${effect.size}px ${stack}`;
    if (effect.style === 'base') {
      ctx.fillStyle = 'rgba(72,35,7,0.9)';
      ctx.fillText(effect.text, 0, Math.max(1.4, effect.size * 0.085));
      ctx.fillStyle = '#ffe58c';
      ctx.fillText(effect.text, 0, 0);
    } else if (effect.style === 'opening') {
      ctx.strokeStyle = 'rgba(88,42,10,0.95)';
      ctx.lineWidth = Math.max(3, effect.size * 0.16);
      ctx.strokeText(effect.text, 0, 0);
      ctx.fillStyle = '#fff2c4';
      ctx.fillText(effect.text, 0, 0);
    } else {
      ctx.strokeStyle = 'rgba(87,39,8,0.95)';
      ctx.lineWidth = Math.max(3.5, effect.size * 0.14);
      ctx.strokeText(effect.text, 0, 0);
      ctx.fillStyle = '#ffd35f';
      ctx.fillText(effect.text, 0, 0);
      ctx.fillStyle = 'rgba(255,248,211,0.72)';
      ctx.fillText(effect.text, -effect.size * 0.025, -effect.size * 0.035);
    }
    ctx.restore();
  }

  // 5) 大字 Callout（开门红 / 漂亮 / 惊艳 / 完美 / 清屏 / 连击）
  for (const effect of effects) {
    if (effect.kind !== 'callout') continue;
    const age = ageOf(effect, at);
    if (age < 0 || age >= effect.life) continue;
    const p = age / effect.life;
    const inP = clamp(p / 0.16, 0, 1);
    const pop = 1 - (1 - inP) ** 3;
    const outP = clamp((p - 0.7) / 0.3, 0, 1);
    const alpha = clamp(Math.min(1, p / 0.05), 0, 1) * (1 - outP * outP);
    const scale = 0.78 + 0.22 * pop + (effect.fullClear ? 0.035 * Math.sin(p * Math.PI * 3) * (1 - p) : 0);
    const baseMain = effect.fullClear ? 0.155 : effect.tier >= 3 ? 0.115 : effect.tier >= 2 ? 0.104 : 0.092;
    const mainSize = clamp(Math.round(board.w * baseMain), 22, 50);
    const subSize = clamp(Math.round(mainSize * 0.31), 11, 15);
    const color = TONE_FILL[effect.tone] || TONE_FILL.gold;
    ctx.save();
    ctx.translate(effect.x, effect.y - (1 - pop) * mainSize * 0.4);
    ctx.scale(scale, scale);
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.font = `700 ${mainSize}px ${stack}`;
    ctx.strokeStyle = 'rgba(55,25,6,0.93)';
    ctx.lineWidth = Math.max(4.5, mainSize * 0.15);
    ctx.strokeText(effect.main, 0, 0);
    ctx.fillStyle = color;
    ctx.fillText(effect.main, 0, 0);
    if (effect.sub) {
      ctx.font = `700 ${subSize}px ${stack}`;
      const subText = fitText(ctx, effect.sub, board.w * 0.88, { size: subSize, weight: '700', stack });
      ctx.strokeStyle = 'rgba(55,26,8,0.9)';
      ctx.lineWidth = Math.max(2.8, subSize * 0.25);
      ctx.strokeText(subText, 0, mainSize * 0.79);
      ctx.fillStyle = '#fff0c8';
      ctx.fillText(subText, 0, mainSize * 0.79);
    }
    ctx.restore();
  }
}
