import { SHAPE_BY_ID } from '../core/engine.js';
import { FONT, UI, clamp, formatNumber, tonePalette } from './tokens.js';
import {
  centerOf,
  computeConfirmLayout,
  computeHowtoLayout,
  computeMenuLayout,
  computeResultLayout,
  hitRect,
  howtoPage,
  howtoPageCount,
  pieceBox,
} from './layout.js';

const TONE_ORDER = ['honey', 'amber', 'cherry', 'plum', 'moss'];

function rr(ctx, x, y, w, h, r) {
  const n = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + n, y);
  ctx.arcTo(x + w, y, x + w, y + h, n);
  ctx.arcTo(x + w, y + h, x, y + h, n);
  ctx.arcTo(x, y + h, x, y, n);
  ctx.arcTo(x, y, x + w, y, n);
  ctx.closePath();
}

function fillRR(ctx, x, y, w, h, r, fill) {
  rr(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function strokeRR(ctx, x, y, w, h, r, stroke, width = 1, dash = null) {
  rr(ctx, x, y, w, h, r);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  if (dash) ctx.setLineDash(dash);
  ctx.stroke();
  if (dash) ctx.setLineDash([]);
}

function label(ctx, text, x, y, { size = 12, weight = 600, color = UI.ink, align = 'left', baseline = 'middle', alpha = 1 } = {}) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillStyle = color;
  ctx.fillText(String(text), x, y);
  ctx.restore();
}

/** 中文按字符折行；返回行数组，不修改状态 */
export function wrapText(ctx, text, maxWidth, font) {
  ctx.save();
  ctx.font = font;
  const lines = [];
  let line = '';
  for (const ch of String(text)) {
    if (ch === '\n') {
      lines.push(line);
      line = '';
      continue;
    }
    const next = line + ch;
    const isClosingPunct = '，。；：！？、）》」』】'.includes(ch);
    if (line && ctx.measureText(next).width > maxWidth && !isClosingPunct) {
      lines.push(line);
      line = ch;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  ctx.restore();
  return lines;
}

function fitText(ctx, text, maxWidth) {
  const raw = String(text);
  if (ctx.measureText(raw).width <= maxWidth) return raw;
  let out = raw;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) out = out.slice(0, -1);
  return `${out}…`;
}

function easeOutCubic(p) {
  return 1 - Math.pow(1 - clamp(p, 0, 1), 3);
}

export function drawTile(ctx, x, y, w, h, palette, { id = 1, alpha = 1, scale = 1, shrink = 1, ghost = false, invalid = false } = {}) {
  const n = Math.max(0, Math.min(1, shrink));
  const cw = w * n;
  const ch = h * n;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const dx = cx - cw / 2;
  const dy = cy - ch / 2;
  ctx.save();
  ctx.globalAlpha *= alpha;
  if (scale !== 1) {
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.translate(-cx, -cy);
  }
  const radius = Math.max(3, Math.min(cw, ch) * 0.24);
  if (ghost) {
    ctx.save();
    ctx.shadowColor = 'rgba(35,16,3,0.45)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 6;
    fillRR(ctx, dx, dy + 1.5, cw, ch, radius, invalid ? '#8c3b2d' : palette.edge);
    ctx.restore();
  } else {
    // 普通棋盘块不使用昂贵的实时阴影，用偏移色块保留厚度
    fillRR(ctx, dx, dy + 1.8, cw, ch, radius, 'rgba(35,17,4,0.22)');
    fillRR(ctx, dx, dy + 1, cw, ch, radius, palette.edge);
  }

  const body = ctx.createLinearGradient(dx, dy, dx, dy + ch);
  if (invalid) {
    body.addColorStop(0, '#f0a08f');
    body.addColorStop(1, '#a44a3a');
  } else {
    body.addColorStop(0, palette.hi);
    body.addColorStop(0.3, palette.light);
    body.addColorStop(0.78, palette.base);
    body.addColorStop(1, palette.deep);
  }
  fillRR(ctx, dx + 0.5, dy + 0.5, cw - 1, ch - 2, radius, body);

  // 不同落子批次略微错开明暗，保留同色木头的整体感
  const variation = ((Math.abs(Number(id) || 1) * 37) % 7) / 7 - 0.43;
  ctx.save();
  rr(ctx, dx + 0.5, dy + 0.5, cw - 1, ch - 2, radius);
  ctx.clip();
  ctx.fillStyle = variation >= 0 ? 'rgba(255,248,220,0.16)' : 'rgba(70,34,8,0.13)';
  ctx.globalAlpha *= Math.abs(variation) * 1.25;
  ctx.fillRect(dx, dy, cw, ch);

  ctx.globalAlpha *= 0.55;
  ctx.strokeStyle = palette.gloss;
  ctx.lineWidth = Math.max(0.7, cw * 0.035);
  ctx.lineCap = 'round';
  const gy = dy + ch * 0.2;
  ctx.beginPath();
  ctx.moveTo(dx + cw * 0.2, gy);
  ctx.lineTo(dx + cw * 0.8, gy);
  ctx.stroke();
  if (ch > 22) {
    ctx.globalAlpha *= 0.5;
    ctx.strokeStyle = palette.grain;
    ctx.lineWidth = 1;
    const seed = (Math.abs(Number(id) || 1) * 13) % 7;
    ctx.beginPath();
    ctx.moveTo(dx + cw * 0.16, dy + ch * (0.48 + seed * 0.018));
    ctx.quadraticCurveTo(dx + cw * 0.46, dy + ch * 0.43, dx + cw * 0.84, dy + ch * 0.5);
    ctx.stroke();
  }
  ctx.restore();

  strokeRR(ctx, dx + 0.75, dy + 0.75, cw - 1.5, ch - 2.5, Math.max(2, radius - 0.5), 'rgba(95,50,13,0.42)', 1);
  strokeRR(ctx, dx + 1.4, dy + 1.4, cw - 2.8, ch - 4, Math.max(2, radius - 1.2), 'rgba(255,247,220,0.28)', 0.8);
  ctx.restore();
}

function drawSpark(ctx, x, y, r, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x + r * 0.2, y - r * 0.2, x + r, y);
  ctx.quadraticCurveTo(x + r * 0.2, y + r * 0.2, x, y + r);
  ctx.quadraticCurveTo(x - r * 0.2, y + r * 0.2, x - r, y);
  ctx.quadraticCurveTo(x - r * 0.2, y - r * 0.2, x, y - r);
  ctx.fill();
  ctx.restore();
}

function leafPath(ctx, x, y, len, angle, fill, alpha = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(len * 0.2, -len * 0.38, len * 0.7, -len * 0.34, len, 0);
  ctx.bezierCurveTo(len * 0.7, len * 0.3, len * 0.2, len * 0.34, 0, 0);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,244,208,0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(len * 0.08, 0);
  ctx.lineTo(len * 0.88, 0);
  ctx.stroke();
  ctx.restore();
}

function drawBackground(ctx, layout) {
  const { width: w, height: h } = layout;
  const bg = ctx.createLinearGradient(0, 0, w * 0.35, h);
  bg.addColorStop(0, '#d49d60');
  bg.addColorStop(0.5, '#c38a4c');
  bg.addColorStop(1, '#ad7338');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const glow = ctx.createRadialGradient(w * 0.5, h * 0.05, 10, w * 0.5, h * 0.05, w * 0.8);
  glow.addColorStop(0, 'rgba(255,231,178,0.5)');
  glow.addColorStop(0.5, 'rgba(255,221,157,0.14)');
  glow.addColorStop(1, 'rgba(255,221,157,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // 桌面木纹：少量低对比长曲线，保持背景安静
  ctx.save();
  ctx.lineWidth = 1;
  for (let i = 0; i < 9; i += 1) {
    const y = (i + 0.5) * (h / 9);
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(94,52,22,0.1)' : 'rgba(255,237,199,0.09)';
    ctx.beginPath();
    ctx.moveTo(-20, y);
    ctx.bezierCurveTo(w * 0.25, y - 15 - i * 2, w * 0.65, y + 18, w + 20, y - 6);
    ctx.stroke();
  }
  ctx.restore();

  // 角落叶影
  ctx.save();
  leafPath(ctx, -10, layout.safeTop + 14, Math.min(120, w * 0.36), 0.35, '#708848', 0.22);
  leafPath(ctx, -6, layout.safeTop + 22, Math.min(94, w * 0.28), 0.85, '#708848', 0.17);
  leafPath(ctx, w + 12, layout.safeTop + 4, Math.min(112, w * 0.33), Math.PI - 0.25, '#6b8144', 0.2);
  leafPath(ctx, w + 8, layout.safeTop + 18, Math.min(80, w * 0.24), Math.PI - 0.75, '#6b8144', 0.14);
  ctx.restore();

  ctx.save();
  ctx.fillStyle = 'rgba(255,235,187,0.09)';
  ctx.beginPath();
  ctx.arc(w * 0.14, layout.safeTop + 90, 34, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(w * 0.86, layout.safeTop + 126, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBrandMark(ctx, x, y, size, palette) {
  ctx.save();
  ctx.shadowColor = 'rgba(63,32,8,0.32)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 3;
  fillRR(ctx, x, y, size, size, size * 0.28, palette.base);
  ctx.restore();
  const g = ctx.createLinearGradient(x, y, x + size, y + size);
  g.addColorStop(0, palette.hi);
  g.addColorStop(0.5, palette.base);
  g.addColorStop(1, palette.deep);
  fillRR(ctx, x, y, size, size, size * 0.28, g);
  strokeRR(ctx, x + 1.5, y + 1.5, size - 3, size - 3, size * 0.24, 'rgba(255,244,211,0.58)', 1.2);
  ctx.save();
  ctx.strokeStyle = '#6e4118';
  ctx.lineWidth = Math.max(1.5, size * 0.06);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x + size * 0.5, y + size * 0.75);
  ctx.lineTo(x + size * 0.5, y + size * 0.46);
  ctx.stroke();
  leafPath(ctx, x + size * 0.5, y + size * 0.55, size * 0.28, -0.5, '#849f4e');
  leafPath(ctx, x + size * 0.5, y + size * 0.66, size * 0.23, Math.PI + 0.48, '#6f8b3e');
  ctx.restore();
}

function drawIconButton(ctx, r, active = false) {
  const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
  g.addColorStop(0, 'rgba(255,246,222,0.46)');
  g.addColorStop(1, 'rgba(255,231,188,0.15)');
  fillRR(ctx, r.x, r.y, r.w, r.h, r.w * 0.32, g);
  strokeRR(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, r.w * 0.32, 'rgba(86,47,14,0.3)', 1);
  if (active) {
    strokeRR(ctx, r.x - 1.5, r.y - 1.5, r.w + 3, r.h + 3, r.w * 0.36, 'rgba(255,224,154,0.62)', 1.4);
  }
}

function drawSpeakerIcon(ctx, r, muted) {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  ctx.save();
  ctx.fillStyle = UI.ink;
  ctx.strokeStyle = UI.ink;
  ctx.lineWidth = 1.7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 7, cy - 2.5);
  ctx.lineTo(cx - 3.5, cy - 2.5);
  ctx.lineTo(cx + 1, cy - 6);
  ctx.lineTo(cx + 1, cy + 6);
  ctx.lineTo(cx - 3.5, cy + 2.5);
  ctx.lineTo(cx - 7, cy + 2.5);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  if (muted) {
    ctx.moveTo(cx + 4.5, cy - 3);
    ctx.lineTo(cx + 9, cy + 3);
    ctx.moveTo(cx + 9, cy - 3);
    ctx.lineTo(cx + 4.5, cy + 3);
  } else {
    ctx.arc(cx + 2, cy, 4.2, -0.8, 0.8);
    ctx.moveTo(cx + 3.5, cy - 7);
    ctx.arc(cx + 2.5, cy, 8, -0.75, 0.75);
  }
  ctx.stroke();
  ctx.restore();
}

function drawMenuIcon(ctx, r) {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  ctx.save();
  ctx.strokeStyle = UI.ink;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 7, cy - 4.5);
  ctx.lineTo(cx + 7, cy - 4.5);
  ctx.moveTo(cx - 7, cy);
  ctx.lineTo(cx + 7, cy);
  ctx.moveTo(cx - 7, cy + 4.5);
  ctx.lineTo(cx + 3, cy + 4.5);
  ctx.stroke();
  ctx.restore();
}

function drawTopbar(ctx, layout, view) {
  const bar = layout.topbar;
  const markSize = layout.compact ? 30 : 34;
  const markY = bar.y + (bar.h - markSize) / 2;
  drawBrandMark(ctx, bar.x, markY, markSize, view.palette);
  const nameX = bar.x + markSize + 8;
  label(ctx, '木息', nameX, bar.y + bar.h * 0.42, { size: layout.compact ? 20 : 22, weight: 900, color: '#3a2110' });
  label(ctx, '慢消木块 · MUXI', nameX + 1, bar.y + bar.h * 0.76, {
    size: layout.compact ? 8 : 9,
    weight: 700,
    color: '#65401d',
    alpha: 0.95,
  });
  drawIconButton(ctx, layout.soundBtn);
  drawSpeakerIcon(ctx, layout.soundBtn, view.soundMuted);
  drawIconButton(ctx, layout.menuBtn);
  drawMenuIcon(ctx, layout.menuBtn);
}

function drawCrown(ctx, x, y, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y + 6);
  ctx.lineTo(x - 1.5, y - 3.5);
  ctx.lineTo(x + 4, y + 0.5);
  ctx.lineTo(x + 8, y - 5);
  ctx.lineTo(x + 12, y + 0.5);
  ctx.lineTo(x + 17.5, y - 3.5);
  ctx.lineTo(x + 16, y + 6);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(x, y + 7.2, 16, 1.6);
  ctx.restore();
}

function drawHudCard(ctx, r, { labelText, labelIcon, chip, value, valueSize, palette, glow = false }) {
  ctx.save();
  if (glow) {
    ctx.shadowColor = 'rgba(255,196,93,0.28)';
    ctx.shadowBlur = 12;
  }
  ctx.shadowColor = 'rgba(48,25,6,0.3)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 4;
  const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
  g.addColorStop(0, UI.hudTop);
  g.addColorStop(0.55, UI.hudMid);
  g.addColorStop(1, UI.hudBottom);
  fillRR(ctx, r.x, r.y, r.w, r.h, 16, g);
  ctx.restore();
  strokeRR(ctx, r.x + 0.75, r.y + 0.75, r.w - 1.5, r.h - 1.5, 16, UI.hudBorder, 1.6);
  strokeRR(ctx, r.x + 4, r.y + 4, r.w - 8, r.h - 8, 12, 'rgba(255,216,152,0.15)', 1);

  const headY = r.y + (r.h < 70 ? 15 : 17);
  let textX = r.x + 11;
  if (labelIcon === 'crown') {
    drawCrown(ctx, textX, headY - 5, '#f6c65f');
    textX += 21;
  }
  label(ctx, labelText, textX, headY, { size: 10, weight: 700, color: '#e4c28d' });
  if (chip) {
    ctx.save();
    ctx.font = `600 9.5px ${FONT}`;
    const cw = Math.min(r.w * 0.48, ctx.measureText(chip).width + 14);
    const cx = r.x + r.w - 9 - cw;
    fillRR(ctx, cx, headY - 8, cw, 16, 8, 'rgba(20,9,2,0.34)');
    ctx.fillStyle = '#e6c690';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, chip, cw - 8), cx + cw / 2, headY + 0.5);
    ctx.restore();
  }
  label(ctx, value, r.x + r.w / 2, r.y + r.h * 0.68, {
    size: valueSize,
    weight: 700,
    color: '#ffe6a8',
    align: 'center',
  });
}

function drawModeRow(ctx, layout, view) {
  const row = layout.modeRow;
  const tabs = layout.tabClassic;
  fillRR(ctx, row.x, row.y, tabs.w * 2, row.h, row.h * 0.34, 'rgba(74,40,13,0.24)');
  strokeRR(ctx, row.x, row.y, tabs.w * 2, row.h, row.h * 0.34, 'rgba(80,43,13,0.25)', 1);
  const active = view.mode === 'daily' ? 'daily' : 'classic';
  for (const mode of ['classic', 'daily']) {
    const r = mode === 'classic' ? layout.tabClassic : layout.tabDaily;
    const on = active === mode;
    if (on) {
      const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
      g.addColorStop(0, '#fff4d9');
      g.addColorStop(1, '#f5dfb4');
      ctx.save();
      ctx.shadowColor = 'rgba(55,28,6,0.2)';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 1.5;
      fillRR(ctx, r.x + 3, r.y + 3, r.w - 6, r.h - 6, r.h * 0.28, g);
      ctx.restore();
    }
    label(ctx, mode === 'classic' ? '经典' : '每日', centerOf(r).x, centerOf(r).y + 0.5, {
      size: layout.compact ? 11.5 : 12.5,
      weight: 700,
      color: on ? '#4a2b10' : '#5a3718',
      align: 'center',
      alpha: on ? 1 : 0.82,
    });
  }
  const note = view.mode === 'daily' ? `每日棋局 · ${view.today.short}` : '今天也慢慢来';
  const nr = layout.modeNote;
  ctx.save();
  ctx.font = `600 ${layout.compact ? 10 : 10.5}px ${FONT}`;
  label(ctx, fitText(ctx, note, nr.w), nr.x + nr.w, centerOf(nr).y + 0.5, {
    size: layout.compact ? 10 : 10.5,
    weight: 600,
    color: '#5e3b1b',
    align: 'right',
    alpha: 0.9,
  });
  ctx.restore();
}

function drawBoardStatic(ctx, layout) {
  const frame = layout.frame;
  ctx.save();
  ctx.shadowColor = 'rgba(53,28,8,0.38)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 8;
  fillRR(ctx, frame.x, frame.y, frame.w, frame.h, frame.w * 0.052, '#b77a40');
  ctx.restore();
  const g = ctx.createLinearGradient(frame.x, frame.y, frame.x + frame.w * 0.4, frame.y + frame.h);
  g.addColorStop(0, '#e6b478');
  g.addColorStop(0.42, '#cf9657');
  g.addColorStop(0.78, '#bb7d42');
  g.addColorStop(1, '#ad6e37');
  fillRR(ctx, frame.x, frame.y, frame.w, frame.h, frame.w * 0.052, g);
  strokeRR(ctx, frame.x + 0.75, frame.y + 0.75, frame.w - 1.5, frame.h - 1.5, frame.w * 0.052, '#8f5725', 1.5);
  strokeRR(ctx, frame.x + 3, frame.y + 3, frame.w - 6, frame.h - 6, frame.w * 0.045, 'rgba(255,240,208,0.36)', 1);

  // 边框木纹
  ctx.save();
  rr(ctx, frame.x + 2, frame.y + 2, frame.w - 4, frame.h - 4, frame.w * 0.045);
  ctx.clip();
  ctx.lineWidth = 1;
  for (let i = 0; i < 14; i += 1) {
    const x = frame.x + ((i * 37) % 100) / 100 * frame.w;
    const y = frame.y + ((i * 61) % 100) / 100 * frame.h;
    ctx.strokeStyle = i % 2 ? 'rgba(96,53,19,0.12)' : 'rgba(255,245,220,0.12)';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + 26, y + 4, x + 54, y - 2);
    ctx.stroke();
  }
  ctx.restore();

  const well = layout.well;
  ctx.save();
  ctx.shadowColor = 'rgba(20,9,2,0.45)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 2;
  fillRR(ctx, well.x - 1, well.y - 1, well.w + 2, well.h + 2, well.w * 0.036, '#74451f');
  ctx.restore();
  strokeRR(ctx, well.x - 2, well.y - 2, well.w + 4, well.h + 4, well.w * 0.04, 'rgba(50,25,9,0.65)', 1.4);
  strokeRR(ctx, well.x - 3.5, well.y - 3.5, well.w + 7, well.h + 7, well.w * 0.045, 'rgba(255,223,170,0.18)', 1);

  // 四角木榫
  const pegR = Math.max(2.2, frame.w * 0.012);
  for (const [px, py] of [
    [frame.x + 4.5, frame.y + 4.5],
    [frame.x + frame.w - 4.5, frame.y + 4.5],
    [frame.x + 4.5, frame.y + frame.h - 4.5],
    [frame.x + frame.w - 4.5, frame.y + frame.h - 4.5],
  ]) {
    ctx.fillStyle = '#d7a366';
    ctx.beginPath();
    ctx.arc(px, py, pegR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(84,44,12,0.55)';
    ctx.beginPath();
    ctx.arc(px + 0.6, py + 0.7, pegR * 0.45, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBoardContent(ctx, layout, view) {
  const g = layout.grid;
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const x = g.x + col * g.pitch;
      const y = g.y + row * g.pitch;
      fillRR(ctx, x, y, g.cell, g.cell, Math.max(3, g.cell * 0.18), (row + col) % 2 ? 'rgba(46,25,9,0.34)' : 'rgba(40,20,6,0.38)');
      strokeRR(ctx, x + 0.5, y + 0.5, g.cell - 1, g.cell - 1, Math.max(3, g.cell * 0.18), 'rgba(29,13,3,0.22)', 1);
    }
  }

  for (let i = 0; i < 64; i += 1) {
    const tile = view.board[i];
    if (!tile) continue;
    const row = Math.floor(i / 8);
    const col = i % 8;
    drawTile(ctx, g.x + col * g.pitch, g.y + row * g.pitch, g.cell, g.cell, view.palette, { id: tile });
  }

  if (view.preview) {
    const p = view.preview;
    const shape = SHAPE_BY_ID[p.shapeId];
    if (shape) {
      for (const [dr, dc] of shape.cells) {
        const x = g.x + (p.col + dc) * g.pitch;
        const y = g.y + (p.row + dr) * g.pitch;
        fillRR(ctx, x + 1.5, y + 1.5, g.cell - 3, g.cell - 3, g.cell * 0.2, p.assisted ? 'rgba(255,236,170,0.32)' : 'rgba(255,226,148,0.25)');
        strokeRR(ctx, x + 2, y + 2, g.cell - 4, g.cell - 4, g.cell * 0.2, 'rgba(255,246,208,0.92)', 1.5, p.assisted ? [4, 3] : null);
      }
    }
    for (const idx of p.lineCells || []) {
      const row = Math.floor(idx / 8);
      const col = idx % 8;
      const x = g.x + col * g.pitch;
      const y = g.y + row * g.pitch;
      fillRR(ctx, x + 1, y + 1, g.cell - 2, g.cell - 2, g.cell * 0.16, 'rgba(255,236,160,0.14)');
      strokeRR(ctx, x + 1.5, y + 1.5, g.cell - 3, g.cell - 3, g.cell * 0.18, 'rgba(255,242,184,0.85)', 1.6, [5, 3]);
    }
  }

  if (view.effects) view.effects.drawBoardEffects(ctx, layout, view.now);
}

function drawGhost(ctx, layout, view) {
  const d = view.drag;
  if (!d) return;
  const shape = SHAPE_BY_ID[d.shapeId];
  if (!shape) return;
  const g = layout.grid;
  const invalid = Boolean(d.target && d.target.valid === false);
  for (const [dr, dc] of shape.cells) {
    drawTile(ctx, d.ghostX + dc * g.pitch, d.ghostY + dr * g.pitch, g.cell, g.cell, view.palette, {
      id: d.tileId || 1,
      ghost: true,
      alpha: 0.97,
      scale: d.active ? 1.02 : 0.98,
      invalid,
    });
  }
}

function pieceMiniCell(slot, shape, compact) {
  const maxW = slot.w - (compact ? 14 : 18);
  const maxH = slot.h - (compact ? 12 : 15);
  const gap = 2.5;
  return Math.max(
    7,
    Math.min(
      compact ? 20 : 22,
      (maxW - gap * (shape.w - 1)) / shape.w,
      (maxH - gap * (shape.h - 1)) / shape.h,
    ),
  );
}

function drawTray(ctx, layout, view) {
  const compact = layout.compact;
  for (let i = 0; i < 3; i += 1) {
    const r = layout.slots[i];
    const pieceId = view.pieces[i];
    const selected = view.selectedSlot === i;
    const dragging = view.drag && view.drag.pieceIndex === i;
    const has = Boolean(pieceId);
    if (has) {
      const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
      g.addColorStop(0, selected ? 'rgba(255,243,210,0.52)' : 'rgba(255,238,204,0.3)');
      g.addColorStop(1, selected ? 'rgba(120,67,22,0.08)' : 'rgba(103,57,17,0.08)');
      fillRR(ctx, r.x, r.y, r.w, r.h, 16, g);
      strokeRR(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 16, selected ? 'rgba(255,231,168,0.95)' : 'rgba(93,51,15,0.2)', selected ? 2 : 1);
      if (selected) {
        strokeRR(ctx, r.x - 2, r.y - 2, r.w + 4, r.h + 4, 18, 'rgba(255,213,120,0.42)', 2);
      }
    } else {
      fillRR(ctx, r.x, r.y, r.w, r.h, 16, 'rgba(82,44,12,0.07)');
      strokeRR(ctx, r.x + 0.75, r.y + 0.75, r.w - 1.5, r.h - 1.5, 16, 'rgba(84,45,13,0.27)', 1, [4, 4]);
      ctx.save();
      ctx.translate(centerOf(r).x, centerOf(r).y);
      ctx.rotate(0.2);
      fillRR(ctx, -7.5, -7.5, 15, 15, 4.5, 'rgba(86,47,14,0.11)');
      ctx.restore();
    }
    if (!has || dragging) continue;
    const shape = SHAPE_BY_ID[pieceId];
    if (!shape) continue;
    const mini = pieceMiniCell(r, shape, compact);
    const gap = 2.5;
    const w = shape.w * mini + (shape.w - 1) * gap;
    const h = shape.h * mini + (shape.h - 1) * gap;
    let x = centerOf(r).x - w / 2;
    let y = centerOf(r).y - h / 2;
    let alpha = 1;
    let scale = 1;
    if (view.trayEntranceAt) {
      const p = clamp((view.now - view.trayEntranceAt - i * 42) / 210, 0, 1);
      const e = easeOutCubic(p);
      alpha = p;
      scale = 0.86 + e * 0.14;
      y += (1 - e) * 10;
    }
    if (selected) {
      y -= 2;
      const pulse = 1 + Math.sin(view.now / 180) * 0.015;
      scale *= pulse;
    }
    for (const [dr, dc] of shape.cells) {
      drawTile(ctx, x + dc * (mini + gap), y + dr * (mini + gap), mini, mini, view.palette, {
        id: i + 3,
        alpha,
        scale,
      });
    }
  }
}

function drawHintAndToast(ctx, layout, view) {
  const hr = layout.hint;
  const y = centerOf(hr).y;
  ctx.save();
  ctx.font = `600 ${layout.compact ? 10.5 : 11.5}px ${FONT}`;
  const hintW = ctx.measureText(String(view.hint)).width;
  ctx.restore();
  const hintTextX = hr.x + hr.w / 2 + 4;
  ctx.save();
  ctx.fillStyle = '#657f37';
  ctx.beginPath();
  ctx.arc(hintTextX - hintW / 2 - 8, y, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  label(ctx, view.hint, hintTextX, y + 0.5, {
    size: layout.compact ? 10.5 : 11.5,
    weight: 600,
    color: '#64401f',
    align: 'center',
  });

  const toast = view.toast;
  if (toast) {
    const t = (view.now - toast.start) / toast.duration;
    if (t >= 0 && t < 1) {
      const alpha = t < 0.12 ? t / 0.12 : t > 0.82 ? (1 - t) / 0.18 : 1;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `600 12px ${FONT}`;
      const tw = Math.min(layout.width - 32, ctx.measureText(toast.text).width + 30);
      const bx = (layout.width - tw) / 2;
      const by = layout.frame.y + layout.frame.h - 44;
      ctx.shadowColor = 'rgba(28,13,2,0.28)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 3;
      fillRR(ctx, bx, by, tw, 32, 16, 'rgba(48,26,9,0.9)');
      ctx.shadowColor = 'transparent';
      label(ctx, toast.text, layout.width / 2, by + 16.5, {
        size: 12,
        weight: 600,
        color: '#fff1d2',
        align: 'center',
      });
      ctx.restore();
    }
  }
}

function drawBackdrop(ctx, layout, alpha = 0.58) {
  ctx.save();
  ctx.fillStyle = `rgba(26,13,3,${alpha})`;
  ctx.fillRect(0, 0, layout.width, layout.height);
  ctx.restore();
}

function drawSheetPaper(ctx, sheet, radius = 24) {
  ctx.save();
  ctx.shadowColor = 'rgba(25,11,2,0.42)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 10;
  const g = ctx.createLinearGradient(0, sheet.y, 0, sheet.y + sheet.h);
  g.addColorStop(0, '#fff8e9');
  g.addColorStop(0.65, '#fbefd8');
  g.addColorStop(1, '#f3e0c1');
  fillRR(ctx, sheet.x, sheet.y, sheet.w, sheet.h, radius, g);
  ctx.restore();
  strokeRR(ctx, sheet.x + 0.75, sheet.y + 0.75, sheet.w - 1.5, sheet.h - 1.5, radius, 'rgba(255,252,240,0.75)', 1.4);
  fillRR(ctx, sheet.x + sheet.w / 2 - 18, sheet.y + 7, 36, 4, 2, 'rgba(126,84,42,0.28)');
}

function withSheetAnim(ctx, sheet, at, now, drawFn) {
  const p = easeOutCubic(clamp((now - at) / 220, 0, 1));
  ctx.save();
  ctx.globalAlpha = p;
  ctx.translate(0, (1 - p) * 18);
  drawFn();
  ctx.restore();
}

function drawCloseIcon(ctx, r) {
  const c = centerOf(r);
  fillRR(ctx, r.x, r.y, r.w, r.h, 11, 'rgba(118,72,28,0.1)');
  ctx.save();
  ctx.strokeStyle = '#5b391b';
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(c.x - 5, c.y - 5);
  ctx.lineTo(c.x + 5, c.y + 5);
  ctx.moveTo(c.x + 5, c.y - 5);
  ctx.lineTo(c.x - 5, c.y + 5);
  ctx.stroke();
  ctx.restore();
}

function drawPrimaryButton(ctx, r, text, { compact = false, small = false } = {}) {
  ctx.save();
  ctx.shadowColor = 'rgba(51,34,8,0.3)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 3;
  const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
  g.addColorStop(0, '#8fa653');
  g.addColorStop(0.5, '#6f8b3e');
  g.addColorStop(1, '#586f2f');
  fillRR(ctx, r.x, r.y, r.w, r.h, Math.min(14, r.h * 0.34), g);
  ctx.restore();
  strokeRR(ctx, r.x + 0.75, r.y + 0.75, r.w - 1.5, r.h - 1.5, Math.min(14, r.h * 0.34), 'rgba(255,247,214,0.35)', 1);
  label(ctx, text, centerOf(r).x, centerOf(r).y + 0.5, {
    size: small ? 13 : compact ? 14 : 15,
    weight: 800,
    color: '#fff8e4',
    align: 'center',
  });
}

function drawSoftButton(ctx, r, text, { compact = false, danger = false } = {}) {
  fillRR(ctx, r.x, r.y, r.w, r.h, Math.min(14, r.h * 0.34), danger ? 'rgba(169,76,52,0.13)' : 'rgba(118,72,28,0.1)');
  strokeRR(ctx, r.x + 0.75, r.y + 0.75, r.w - 1.5, r.h - 1.5, Math.min(14, r.h * 0.34), danger ? 'rgba(169,76,52,0.28)' : 'rgba(118,72,28,0.24)', 1);
  label(ctx, text, centerOf(r).x, centerOf(r).y + 0.5, {
    size: compact ? 14 : 15,
    weight: 700,
    color: danger ? '#8c3d2a' : '#4d2f15',
    align: 'center',
  });
}

function drawHowto(ctx, layout, view) {
  const pageIndex = view.howtoPage;
  const page = howtoPage(pageIndex);
  const l = computeHowtoLayout(layout, pageIndex);
  const sheet = l.sheet;
  const at = view.activeModalAt || view.now;
  withSheetAnim(ctx, sheet, at, view.now, () => {
    drawSheetPaper(ctx, sheet);
    label(ctx, 'HOW TO PLAY', sheet.x + 18, sheet.y + 22, { size: 9, weight: 700, color: '#987044' });
    ctx.save();
    ctx.font = `800 ${layout.compact ? 19 : 21}px ${FONT}`;
    const titleText = fitText(ctx, page.title, sheet.w - 36);
    ctx.restore();
    label(ctx, titleText, sheet.x + 18, sheet.y + 46, { size: layout.compact ? 19 : 21, weight: 800, color: '#3a2110' });
    drawCloseIcon(ctx, l.close);

    const body = l.body;
    const font = `600 ${layout.compact ? 12.5 : 13.5}px ${FONT}`;
    const lineH = layout.compact ? 20 : 22;
    let y = body.y + 2;
    for (const para of page.lines) {
      const lines = wrapText(ctx, para, body.w - 14, font);
      ctx.save();
      ctx.fillStyle = '#8a6b3f';
      ctx.beginPath();
      ctx.arc(body.x + 4, y + lineH * 0.42, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      for (const line of lines) {
        label(ctx, line, body.x + 14, y + lineH / 2, { size: layout.compact ? 12.5 : 13.5, weight: 600, color: '#4a2d13' });
        y += lineH;
      }
      y += 8;
    }

    // 页码圆点
    const total = howtoPageCount();
    const dotsY = l.next.y - 13;
    const totalW = total * 12 - 6;
    for (let i = 0; i < total; i += 1) {
      ctx.fillStyle = i === pageIndex ? '#6f8b3e' : 'rgba(111,139,62,0.24)';
      ctx.beginPath();
      ctx.arc(sheet.x + sheet.w / 2 - totalW / 2 + 3 + i * 12, dotsY, i === pageIndex ? 3.5 : 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    if (l.prev) drawSoftButton(ctx, l.prev, '上一步', { compact: layout.compact });
    drawPrimaryButton(ctx, l.next, pageIndex >= total - 1 ? '开始摆放' : '下一页', { compact: layout.compact });
  });
}

function drawSwitch(ctx, x, y, on) {
  const w = 38;
  const h = 22;
  fillRR(ctx, x, y, w, h, h / 2, on ? '#7c9a48' : 'rgba(112,73,36,0.28)');
  strokeRR(ctx, x + 0.5, y + 0.5, w - 1, h - 1, h / 2, on ? 'rgba(65,91,37,0.55)' : 'rgba(91,55,24,0.18)', 1);
  const kx = on ? x + w - 11 : x + 11;
  const g = ctx.createLinearGradient(0, y + 2, 0, y + h - 2);
  g.addColorStop(0, '#fffdf5');
  g.addColorStop(1, '#f1debd');
  ctx.save();
  ctx.shadowColor = 'rgba(44,24,6,0.28)';
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 1.5;
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(kx, y + h / 2, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawMenu(ctx, layout, view) {
  const l = computeMenuLayout(layout);
  const sheet = l.sheet;
  const p = view.prefs;
  withSheetAnim(ctx, sheet, view.activeModalAt || view.now, view.now, () => {
    drawSheetPaper(ctx, sheet);
    label(ctx, 'TAKE A BREATH', sheet.x + 18, sheet.y + 22, { size: 9, weight: 700, color: '#987044' });
    label(ctx, '歇一歇', sheet.x + 18, sheet.y + 46, { size: layout.compact ? 23 : 25, weight: 900, color: '#3a2110' });
    drawCloseIcon(ctx, l.close);
    label(ctx, '棋局会自动存在这台设备上，离开再回来也能接着摆。', sheet.x + 18, l.descY, {
      size: layout.compact ? 10.5 : 11.5,
      weight: 600,
      color: '#705232',
    });

    const stats = view.stats;
    const statData = [
      ['最高分', formatNumber(Math.max(stats.best, view.best))],
      ['已完成局数', formatNumber(stats.games)],
      ['最高连击', formatNumber(stats.maxCombo)],
      ['累计消线', formatNumber(stats.totalLines)],
    ];
    fillRR(ctx, l.stats[0].x, l.stats[0].y, l.stats[0].w * 4, l.stats[0].h, 12, 'rgba(120,75,31,0.075)');
    for (let i = 0; i < 4; i += 1) {
      const r = l.stats[i];
      if (i > 0) {
        ctx.strokeStyle = 'rgba(118,75,31,0.13)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(r.x, r.y + 9);
        ctx.lineTo(r.x, r.y + r.h - 9);
        ctx.stroke();
      }
      label(ctx, statData[i][0], centerOf(r).x, r.y + r.h * 0.32, { size: 9.5, weight: 600, color: '#8a6640', align: 'center' });
      label(ctx, statData[i][1], centerOf(r).x, r.y + r.h * 0.68, { size: layout.compact ? 16 : 17, weight: 800, color: '#3e2610', align: 'center' });
    }

    label(ctx, '挑一种木色', l.tones[0].x, l.toneTitleY, { size: 11, weight: 700, color: '#6f4a26' });
    for (let i = 0; i < 5; i += 1) {
      const name = TONE_ORDER[i];
      const palette = tonePalette(name);
      const r = l.tones[i];
      const on = p.tone === name;
      fillRR(ctx, r.x, r.y, r.w, r.h, 11, on ? 'rgba(255,241,210,0.95)' : 'rgba(118,72,28,0.055)');
      strokeRR(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 11, on ? '#d79a45' : 'rgba(118,72,28,0.16)', on ? 1.6 : 1);
      ctx.fillStyle = palette.base;
      ctx.beginPath();
      ctx.arc(centerOf(r).x, r.y + r.h * 0.36, layout.compact ? 7.5 : 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(83,45,12,0.25)';
      ctx.lineWidth = 1;
      ctx.stroke();
      label(ctx, TONE_ORDER[i] === 'honey' ? '蜜蜡' : name === 'amber' ? '琥珀' : name === 'cherry' ? '樱桃' : name === 'plum' ? '紫檀' : '青苔', centerOf(r).x, r.y + r.h * 0.77, {
        size: layout.compact ? 9.5 : 10.5,
        weight: on ? 700 : 600,
        color: on ? '#4c2e12' : '#6d4a2a',
        align: 'center',
      });
    }

    const toggleNames = ['sfx', 'ambience', 'haptics', 'reduceMotion'];
    const toggleLabels = ['音效', '自然声景', '触感反馈', '减少动态效果'];
    for (let i = 0; i < 4; i += 1) {
      const r = l.toggles[i];
      label(ctx, toggleLabels[i], r.x + 4, centerOf(r).y + 0.5, { size: layout.compact ? 12.5 : 13, weight: 600, color: '#4d3117' });
      drawSwitch(ctx, r.x + r.w - 42, centerOf(r).y - 11, Boolean(p[toggleNames[i]]));
      if (i < 3) {
        ctx.strokeStyle = 'rgba(118,75,31,0.1)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(r.x + 4, r.y + r.h);
        ctx.lineTo(r.x + r.w - 4, r.y + r.h);
        ctx.stroke();
      }
    }
    drawSoftButton(ctx, l.howto, '玩法说明', { compact: layout.compact });
    drawSoftButton(ctx, l.restart, '重新开始', { compact: layout.compact });
    label(ctx, '木息方块 v1.8.0 · 无广告 · 无内购 · 离线可玩', sheet.x + sheet.w / 2, l.footerY, {
      size: 9,
      weight: 600,
      color: '#9a7a55',
      align: 'center',
    });
  });
}

function drawGameover(ctx, layout, view) {
  const l = computeResultLayout(layout);
  const sheet = l.sheet;
  const result = view.result;
  if (!result) return;
  withSheetAnim(ctx, sheet, view.activeModalAt || view.now, view.now, () => {
    drawSheetPaper(ctx, sheet);
    // 奖章
    const cy = l.medalY;
    const cx = sheet.x + sheet.w / 2;
    const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, 38);
    glow.addColorStop(0, result.newBest ? 'rgba(255,202,93,0.4)' : 'rgba(255,213,133,0.22)');
    glow.addColorStop(1, 'rgba(255,213,133,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(cx - 40, cy - 40, 80, 80);
    const mg = ctx.createLinearGradient(cx - 27, cy - 27, cx + 27, cy + 27);
    mg.addColorStop(0, '#ffe7a8');
    mg.addColorStop(0.55, '#f2bd54');
    mg.addColorStop(1, '#cf8a33');
    ctx.fillStyle = mg;
    ctx.beginPath();
    ctx.arc(cx, cy, 27, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff3cf';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.save();
    ctx.strokeStyle = '#6e4118';
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 10, cy + 10);
    ctx.lineTo(cx - 10, cy - 2);
    ctx.moveTo(cx, cy + 7);
    ctx.lineTo(cx, cy - 11);
    ctx.moveTo(cx + 10, cy + 10);
    ctx.lineTo(cx + 10, cy);
    ctx.stroke();
    ctx.restore();
    leafPath(ctx, cx - 10, cy - 2, 10, -0.6, '#6f8b3e');
    leafPath(ctx, cx + 10, cy, 8, Math.PI + 0.6, '#94b05c');

    label(ctx, result.eyebrow, cx, l.eyebrowY, { size: 10, weight: 700, color: '#987044', align: 'center' });
    label(ctx, result.title, cx, l.titleY, { size: layout.compact ? 21 : 23, weight: 800, color: '#3a2110', align: 'center' });
    label(ctx, formatNumber(result.score), cx - (result.newBest ? 22 : 0), l.scoreY, { size: layout.compact ? 44 : 50, weight: 800, color: '#3a2110', align: 'center' });
    ctx.save();
    ctx.font = `700 ${layout.compact ? 44 : 50}px ${FONT}`;
    const scoreW = ctx.measureText(formatNumber(result.score)).width;
    ctx.font = `700 13px ${FONT}`;
    const unitW = ctx.measureText('分').width;
    ctx.restore();
    const scoreShift = result.newBest ? 22 : 0;
    label(ctx, '分', cx - scoreShift + scoreW / 2 + 5, l.scoreY + 8, { size: 13, weight: 700, color: '#73502d' });
    if (result.newBest) {
      const bx = cx - scoreShift + scoreW / 2 + 8;
      fillRR(ctx, bx, l.scoreY - 27, 48, 20, 10, '#e2a33f');
      label(ctx, '新纪录', bx + 24, l.scoreY - 16.5, { size: 10, weight: 700, color: '#fff8e8', align: 'center' });
    }
    label(ctx, result.sub, cx, l.subY, { size: 12, weight: 600, color: '#74522f', align: 'center' });

    // 三项数据
    const statY = l.statsY;
    fillRR(ctx, l.innerX, statY, l.innerW, 40, 12, 'rgba(119,73,28,0.075)');
    const stats = [
      [formatNumber(result.lines), '消除线数'],
      [formatNumber(result.combo), '最高连击'],
      [formatNumber(result.pieces), '放下木块'],
    ];
    for (let i = 0; i < 3; i += 1) {
      const cx2 = l.innerX + (l.innerW / 3) * (i + 0.5);
      if (i > 0) {
        ctx.strokeStyle = 'rgba(118,75,31,0.14)';
        ctx.beginPath();
        ctx.moveTo(l.innerX + (l.innerW / 3) * i, statY + 9);
        ctx.lineTo(l.innerX + (l.innerW / 3) * i, statY + 31);
        ctx.stroke();
      }
      label(ctx, stats[i][0], cx2, statY + 14, { size: 15, weight: 800, color: '#40270f', align: 'center' });
      label(ctx, stats[i][1], cx2, statY + 29, { size: 9, weight: 600, color: '#8a6640', align: 'center' });
    }
    label(ctx, result.quote, cx, l.quoteY, { size: layout.compact ? 11 : 12, weight: 600, color: '#83623e', align: 'center' });

    drawPrimaryButton(ctx, l.again, '重新开始', { compact: layout.compact });
    drawSoftButton(ctx, l.menu, '菜单', { compact: layout.compact });
    // 分享按钮
    const sr = l.share;
    const sc = centerOf(sr);
    ctx.save();
    ctx.strokeStyle = '#7c5a35';
    ctx.fillStyle = '#7c5a35';
    ctx.lineWidth = 1.3;
    for (const [px, py] of [
      [sc.x - 53, sc.y],
      [sc.x - 44, sc.y - 5],
      [sc.x - 44, sc.y + 5],
    ]) {
      ctx.beginPath();
      ctx.arc(px, py, 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.moveTo(sc.x - 51, sc.y - 1);
    ctx.lineTo(sc.x - 46, sc.y - 4);
    ctx.moveTo(sc.x - 51, sc.y + 1);
    ctx.lineTo(sc.x - 46, sc.y + 4);
    ctx.stroke();
    ctx.restore();
    label(ctx, '分享成绩', sc.x + 8, sc.y + 0.5, { size: 11.5, weight: 600, color: '#7c5a35', align: 'center' });
  });
}

function drawConfirm(ctx, layout, view) {
  const l = computeConfirmLayout(layout);
  const s = l.sheet;
  withSheetAnim(ctx, s, view.activeModalAt || view.now, view.now, () => {
    drawSheetPaper(ctx, s, 20);
    label(ctx, '重新开始这一局？', s.x + s.w / 2, s.y + 42, { size: 19, weight: 800, color: '#3a2110', align: 'center' });
    const lines = wrapText(ctx, '当前棋盘和分数会被清空，已经保存的最高分不受影响。', s.w - 36, `600 12px ${FONT}`);
    let y = s.y + 66;
    for (const line of lines) {
      label(ctx, line, s.x + s.w / 2, y, { size: 12, weight: 600, color: '#755332', align: 'center' });
      y += 18;
    }
    drawSoftButton(ctx, l.cancel, '再想想', { compact: layout.compact });
    drawSoftButton(ctx, l.ok, '重新开始', { compact: layout.compact, danger: true });
  });
}

function drawModal(ctx, name, layout, view) {
  if (name === 'howto') drawHowto(ctx, layout, view);
  else if (name === 'menu') drawMenu(ctx, layout, view);
  else if (name === 'gameover') drawGameover(ctx, layout, view);
  else if (name === 'confirm') drawConfirm(ctx, layout, view);
}

export function renderFrame(ctx, layout, view) {
  const { width, height } = layout;
  ctx.save();
  const pr = view.pixelRatio || 1;
  ctx.setTransform(pr, 0, 0, pr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  drawBackground(ctx, layout);

  if (view.ending) {
    // 结束过渡：画面渐暗，暗到位后才弹出中央结算卡
    drawBackdrop(ctx, layout, 0.68 * clamp(view.ending.progress, 0, 1));
  }

  if (!view.hideGame) {
    drawTopbar(ctx, layout, view);
    drawHudCard(ctx, layout.scoreCard, {
      labelText: '得分',
      labelIcon: 'crown',
      chip: `最佳 ${formatNumber(view.best)}`,
      value: formatNumber(view.scoreDisplay),
      valueSize: layout.compact ? 25 : 29,
      palette: view.palette,
    });
    drawHudCard(ctx, layout.comboCard, {
      labelText: '连击',
      chip: `× ${Math.max(1, view.combo)}`,
      value: formatNumber(view.combo),
      valueSize: layout.compact ? 25 : 29,
      palette: view.palette,
      glow: view.combo > 0,
    });
    drawModeRow(ctx, layout, view);

    const shake = view.effects ? view.effects.shakeOffset(view.now) : { x: 0, y: 0 };
    ctx.save();
    ctx.translate(shake.x, shake.y);
    drawBoardStatic(ctx, layout);
    drawBoardContent(ctx, layout, view);
    ctx.restore();

    drawTray(ctx, layout, view);
    drawGhost(ctx, layout, view);
    drawHintAndToast(ctx, layout, view);
    if (view.effects) view.effects.drawForeground(ctx, layout, view.now);
  }

  if (view.overlays.length) {
    for (const name of view.overlays) {
      // 每叠一层弹层都重新压暗下层，避免菜单/确认框下面的内容透出来抢注意力
      drawBackdrop(ctx, layout, name === 'gameover' ? 0.68 : 0.56);
      drawModal(ctx, name, layout, view);
    }
  }
  ctx.restore();
}

export { hitRect, pieceBox };
