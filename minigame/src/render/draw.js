/**
 * Canvas 2D 绘制基元。只用小游戏 Canvas 2D 常见能力：路径、渐变、文本、globalAlpha；
 * 不依赖 DOM、CSS、filter 或浏览器专有接口。
 */
import { INK, TONES } from './theme.js';

export function roundedRectPath(ctx, x, y, w, h, radius) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function fillRoundRect(ctx, x, y, w, h, radius, fill) {
  roundedRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

export function strokeRoundRect(ctx, x, y, w, h, radius, stroke, lineWidth = 1) {
  roundedRectPath(ctx, x, y, w, h, radius);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

/**
 * 文本绘制：统一设置字体、颜色、对齐与基线。调用方负责在需要时恢复 ctx 状态。
 * @param {CanvasRenderingContext2D} ctx
 */
export function drawText(ctx, text, x, y, options = {}) {
  const {
    size = 14,
    weight = '400',
    color = INK.dark,
    align = 'left',
    baseline = 'middle',
    stack = 'sans-serif',
  } = options;
  ctx.font = `${weight} ${size}px ${stack}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(String(text), x, y);
}

export function measureText(ctx, text, options = {}) {
  const { size = 14, weight = '400', stack = 'sans-serif' } = options;
  ctx.font = `${weight} ${size}px ${stack}`;
  return ctx.measureText(String(text)).width;
}

/** 超宽文本截断为单行省略号，避免诊断信息/提示撑出屏幕。 */
export function fitText(ctx, text, maxWidth, options = {}) {
  const source = String(text);
  if (measureText(ctx, source, options) <= maxWidth) return source;
  let left = 0;
  let right = source.length;
  while (left < right) {
    const mid = Math.ceil((left + right) / 2);
    if (measureText(ctx, `${source.slice(0, mid)}…`, options) <= maxWidth) left = mid;
    else right = mid - 1;
  }
  return left > 0 ? `${source.slice(0, left)}…` : '';
}

/** 一块有高光、木纹和阴影的圆角木块。 */
export function drawWoodCell(ctx, x, y, w, h, radius, palette = TONES.honey, variation = 0, alpha = 1) {
  const prevAlpha = ctx.globalAlpha;
  ctx.globalAlpha = prevAlpha * alpha;
  const r = Math.max(1, Math.min(radius, w / 2 - 0.5, h / 2 - 0.5));

  // 外投影：预计算的实色偏移，避免逐帧 shadowBlur。
  fillRoundRect(ctx, x, y + Math.max(1, w * 0.07), w, h, r, 'rgba(42,21,7,0.28)');

  const grad = ctx.createLinearGradient(x, y, x + w * 0.25, y + h);
  grad.addColorStop(0, palette.hi);
  grad.addColorStop(0.26, palette.light);
  grad.addColorStop(0.62, palette.mid);
  grad.addColorStop(1, palette.dark);
  fillRoundRect(ctx, x, y, w, h, r, grad);

  ctx.save();
  roundedRectPath(ctx, x, y, w, h, r);
  ctx.clip();

  // 顶部受光 + 左缘反光
  const gloss = ctx.createLinearGradient(x, y, x, y + h * 0.52);
  gloss.addColorStop(0, 'rgba(255,255,255,0.38)');
  gloss.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gloss;
  ctx.fillRect(x + 1, y + 1, Math.max(0, w - 2), h * 0.5);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fillRect(x + 1, y + 1, Math.max(1, w * 0.045), Math.max(0, h - 2));

  // 两束极淡的竖向木纹；不同木块略微换位
  const weave = ((variation % 5) + 5) % 5;
  ctx.strokeStyle = 'rgba(112,58,14,0.13)';
  ctx.lineWidth = Math.max(1, w * 0.018);
  for (let i = 0; i < 2; i += 1) {
    const gx = x + w * (0.3 + 0.12 * ((weave + i * 2) % 4) + i * 0.2);
    ctx.beginPath();
    ctx.moveTo(gx, y + h * 0.08);
    ctx.quadraticCurveTo(gx + w * 0.035, y + h * 0.5, gx - w * 0.02, y + h * 0.92);
    ctx.stroke();
  }
  ctx.restore();

  // 深色描边 + 上缘淡高光
  strokeRoundRect(ctx, x, y, w, h, r, palette.edge, Math.max(0.8, w * 0.035));
  ctx.beginPath();
  ctx.moveTo(x + r, y + 1.2);
  ctx.lineTo(x + w - r, y + 1.2);
  ctx.strokeStyle = 'rgba(255,250,224,0.48)';
  ctx.lineWidth = Math.max(0.7, w * 0.025);
  ctx.stroke();
  ctx.globalAlpha = prevAlpha;
}

/** 手绘叶片：用于静态牌桌的四角，避免引入图片资源。 */
export function drawLeaf(ctx, x, y, length, angle, fill) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(length * 0.42, -length * 0.33, length, 0);
  ctx.quadraticCurveTo(length * 0.54, length * 0.25, 0, 0);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

/**
 * 牌桌背景。仅用于静态缓存或离屏不可用时的回退，不在每帧叠加模糊滤镜。
 */
export function paintBackdrop(ctx, width, height) {
  const base = ctx.createLinearGradient(0, 0, width * 0.8, height);
  base.addColorStop(0, '#dcae71');
  base.addColorStop(0.38, '#cd985b');
  base.addColorStop(0.74, '#c0874d');
  base.addColorStop(1, '#b3773e');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);

  // 左上柔光
  const glow = ctx.createRadialGradient(width * 0.14, height * 0.03, 0, width * 0.14, height * 0.03, Math.max(width, height) * 0.7);
  glow.addColorStop(0, 'rgba(255,235,196,0.48)');
  glow.addColorStop(0.42, 'rgba(255,224,165,0.15)');
  glow.addColorStop(1, 'rgba(255,224,165,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // 宽木板上的淡木纹
  ctx.save();
  for (let i = 0; i < 14; i += 1) {
    const y = ((i + 0.5) / 14) * height;
    ctx.beginPath();
    ctx.moveTo(-12, y);
    ctx.bezierCurveTo(width * 0.28, y - 9 - (i % 3) * 5, width * 0.62, y + 12 - (i % 4) * 4, width + 12, y - 4);
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(96,52,18,0.055)' : 'rgba(255,235,196,0.055)';
    ctx.lineWidth = i % 2 === 0 ? 1.3 : 1;
    ctx.stroke();
  }
  ctx.restore();

  // 左上、右上的低饱和枝叶
  ctx.save();
  drawLeaf(ctx, width * 0.02, height * 0.03, width * 0.21, -0.25, 'rgba(77,102,45,0.19)');
  drawLeaf(ctx, width * 0.035, height * 0.055, width * 0.17, 0.46, 'rgba(77,102,45,0.14)');
  drawLeaf(ctx, width * 0.01, height * 0.08, width * 0.18, -0.72, 'rgba(77,102,45,0.11)');
  drawLeaf(ctx, width * 0.99, height * 0.015, width * 0.2, 3.38, 'rgba(77,102,45,0.16)');
  drawLeaf(ctx, width * 0.97, height * 0.047, width * 0.15, 2.72, 'rgba(77,102,45,0.11)');
  ctx.restore();

  // 底部柔和压暗，让托盘与页签有落点
  const foot = ctx.createLinearGradient(0, height * 0.78, 0, height);
  foot.addColorStop(0, 'rgba(89,46,14,0)');
  foot.addColorStop(1, 'rgba(89,46,14,0.18)');
  ctx.fillStyle = foot;
  ctx.fillRect(0, height * 0.78, width, height * 0.22);
}

export function drawPill(ctx, x, y, w, h, fill, stroke = null, lineWidth = 1) {
  fillRoundRect(ctx, x, y, w, h, h / 2, fill);
  if (stroke) strokeRoundRect(ctx, x, y, w, h, h / 2, stroke, lineWidth);
}
