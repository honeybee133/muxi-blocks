/**
 * M0 的两个 Canvas 场景：最小可玩闭环与真机兼容性探针。
 * 这里只负责把控制器状态画出来；规则、输入与探针采集都在 game/ 与 platform/。
 */
import { SHAPE_BY_ID } from '../../../game/src/core/engine.js';
import {
  CHAPTER_TITLES,
  LEVELS,
  LEVEL_COUNT,
  formatGoalProgress,
  goalShortSummary,
} from '../../../game/src/core/levels.js';
import {
  cellBox,
  clamp,
  confirmLayout,
  diagActionRects,
  gameOverLayout,
  howtoLayout,
  levelResultLayout,
  levelSelectLayout,
  settingsLayout,
  shapeBoxInSlot,
  slotRects,
  tabRects,
} from '../game/layout.js';
import {
  drawPill,
  drawText,
  drawWoodCell,
  fillRoundRect,
  fitText,
  measureText,
  paintBackdrop,
  roundedRectPath,
  strokeRoundRect,
} from './draw.js';
import { INK, STATUS_COLORS, TONES } from './theme.js';
import { drawFx } from './effects.js';

const ACTION_LABELS = Object.freeze({
  audio: '测声音',
  haptics: '测震动',
  share: '测转发',
  copy: '复制报告',
});

const WOOD_TONE_LABELS = Object.freeze({
  honey: '蜜蜡', amber: '琥珀', cherry: '樱桃', plum: '紫檀', moss: '青苔',
});

function tonePalette(app) {
  const tone = app.save && app.save.prefs && app.save.prefs.tone;
  return TONES[tone] || TONES.honey;
}

export function renderApp(app) {
  const { ctx, layout, env } = app;
  ctx.setTransform(app.renderScale, 0, 0, app.renderScale, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';

  let backdropDrawn = false;
  if (app.backdrop) {
    try {
      ctx.drawImage(app.backdrop.canvas, 0, 0, layout.width, layout.height);
      backdropDrawn = true;
    } catch (error) {
      app.onBackdropFailure(error);
    }
  }
  if (!backdropDrawn) paintBackdrop(ctx, env.width, env.height);

  if (app.screen === 'diag') drawDiagnostics(app);
  else drawPlay(app);
  drawEndingVeil(app);
}

/** 终局渐暗：走向无空间时保留 3 秒看清最后盘面；不使用位移，减少动态下仍保留。 */
function drawEndingVeil(app) {
  const ending = app.ending;
  if (!ending || ending.phase !== 'fade') return;
  const progress = clamp((app.frameNow - ending.fadeStart) / Math.max(1, ending.fadeMs), 0, 1);
  if (progress <= 0) return;
  const { ctx, layout } = app;
  const cx = layout.width * 0.5;
  const cy = layout.height * 0.34;
  const radius = Math.max(layout.width, layout.height) * 0.86;
  const veil = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  veil.addColorStop(0, `rgba(45,25,9,${0.6 * progress})`);
  veil.addColorStop(0.72, `rgba(20,10,4,${0.9 * progress})`);
  veil.addColorStop(1, `rgba(9,4,1,${0.96 * progress})`);
  ctx.save();
  ctx.fillStyle = veil;
  ctx.fillRect(0, 0, layout.width, layout.height);
  ctx.restore();
}

function drawBrand(ctx, app) {
  const { layout } = app;
  const h = layout.header;
  const stack = app.fontStack;
  drawText(ctx, '木息方块', h.x, h.y + h.h / 2 + 1, { size: 24, weight: '700', color: INK.dark, stack });
  const titleW = measureText(ctx, '木息方块', { size: 24, weight: '700', stack });
  const badgeW = 42;
  const badgeX = h.x + titleW + 9;
  const badgeY = h.y + h.h / 2 - 10;
  drawPill(ctx, badgeX, badgeY, badgeW, 20, 'rgba(70,38,15,0.78)');
  drawText(ctx, 'v1.9', badgeX + badgeW / 2, badgeY + 10.5, { size: 10.5, weight: '700', color: '#ffe7a8', align: 'center', stack });
}

function drawPlay(app) {
  const { ctx, layout, engine, fontStack } = app;
  drawBrand(ctx, app);
  drawMenuButton(app);
  drawHelpButton(app);
  if (app.screen === 'levels' && app.levelView === 'select') {
    drawLevelSelect(app);
    drawTabs(app);
    if (app.overlay) drawOverlay(app);
    return;
  }
  if (app.screen === 'levels') drawLevelHud(app);
  else drawHud(app);
  drawBoard(app);
  drawTray(app);
  drawHint(app);
  drawTabs(app);
  drawGhost(app);
  drawFx(ctx, app);
  if (app.overlay) drawOverlay(app);
}

function drawMenuButton(app) {
  const { ctx, layout, fontStack } = app;
  const b = layout.menuButton;
  fillRoundRect(ctx, b.x, b.y + 1, b.w, b.h, 15, 'rgba(60,30,9,0.22)');
  fillRoundRect(ctx, b.x, b.y, b.w, b.h, 15, 'rgba(255,239,199,0.46)');
  strokeRoundRect(ctx, b.x, b.y, b.w, b.h, 15, 'rgba(112,68,28,0.58)', 1);
  drawText(ctx, '设置', b.x + b.w / 2, b.y + b.h / 2 + 1, { size: 13, weight: '700', color: INK.dark, align: 'center', stack: fontStack });
}

function drawHelpButton(app) {
  const { ctx, layout, fontStack } = app;
  const b = layout.helpButton;
  fillRoundRect(ctx, b.x, b.y + 1, b.w, b.h, 15, 'rgba(60,30,9,0.2)');
  fillRoundRect(ctx, b.x, b.y, b.w, b.h, 15, 'rgba(255,239,199,0.36)');
  strokeRoundRect(ctx, b.x, b.y, b.w, b.h, 15, 'rgba(112,68,28,0.48)', 1);
  drawText(ctx, '说明', b.x + b.w / 2, b.y + b.h / 2 + 1, { size: 13, weight: '700', color: INK.dark, align: 'center', stack: fontStack });
}

function drawHud(app) {
  const { ctx, layout, engine, save, fontStack } = app;
  const hud = layout.hud;
  const gap = 8;
  const scoreW = Math.round((hud.w - gap) * 0.6);
  const comboW = hud.w - gap - scoreW;
  const scoreCard = { x: hud.x, y: hud.y, w: scoreW, h: hud.h };
  const comboCard = { x: hud.x + scoreW + gap, y: hud.y, w: comboW, h: hud.h };

  for (const card of [scoreCard, comboCard]) {
    fillRoundRect(ctx, card.x, card.y + 2, card.w, card.h, 14, 'rgba(48,24,7,0.3)');
    const grad = ctx.createLinearGradient(card.x, card.y, card.x + card.w * 0.3, card.y + card.h);
    grad.addColorStop(0, '#5f391f');
    grad.addColorStop(0.55, '#4b2915');
    grad.addColorStop(1, '#3a1f10');
    fillRoundRect(ctx, card.x, card.y, card.w, card.h, 14, grad);
    strokeRoundRect(ctx, card.x, card.y, card.w, card.h, 14, 'rgba(151,99,50,0.64)', 1);
  }

  const rowTop = scoreCard.y + Math.max(16, scoreCard.h * 0.25);
  drawText(ctx, '得分', scoreCard.x + 14, rowTop, { size: 12, weight: '700', color: 'rgba(255,228,141,0.82)', stack: fontStack });
  drawText(
    ctx,
    `最佳 ${save.classic.best}`,
    scoreCard.x + scoreCard.w - 14,
    rowTop,
    { size: 11, weight: '400', color: 'rgba(255,228,141,0.66)', align: 'right', stack: fontStack },
  );
  const bigSize = clamp(Math.round(scoreCard.h * 0.42), 23, 33);
  const valueY = scoreCard.y + scoreCard.h * 0.66;
  drawText(ctx, String(engine.score), scoreCard.x + 14, valueY + 1, { size: bigSize, weight: '700', color: '#8a5520', stack: fontStack });
  drawText(ctx, String(engine.score), scoreCard.x + 14, valueY, { size: bigSize, weight: '700', color: '#ffe48d', stack: fontStack });

  if (engine.combo > 0) {
    strokeRoundRect(ctx, comboCard.x, comboCard.y, comboCard.w, comboCard.h, 14, 'rgba(255,214,112,0.86)', 1.5);
  }
  drawText(ctx, '连击', comboCard.x + 14, rowTop, { size: 12, weight: '700', color: 'rgba(255,228,141,0.82)', stack: fontStack });
  drawText(
    ctx,
    `奖励 ×${Math.max(1, engine.combo)}`,
    comboCard.x + comboCard.w - 12,
    rowTop,
    { size: 10.5, weight: '400', color: 'rgba(255,228,141,0.66)', align: 'right', stack: fontStack },
  );
  const comboColor = engine.combo > 0 ? '#ffd35f' : 'rgba(255,228,141,0.42)';
  drawText(ctx, String(engine.combo), comboCard.x + 14, valueY, { size: bigSize, weight: '700', color: comboColor, stack: fontStack });
  if (engine.combo >= 3) {
    drawText(ctx, '热', comboCard.x + comboCard.w - 16, valueY, { size: 12, weight: '700', color: '#ffb04d', align: 'right', stack: fontStack });
  }
}

/** 闯关 HUD：关卡序号 / 剩余步数、目标实时进度、得分与连击。 */
function drawLevelHud(app) {
  const { ctx, layout, engine, fontStack } = app;
  const hud = layout.hud;
  const gap = 8;
  const scoreW = Math.round((hud.w - gap) * 0.58);
  const goalW = hud.w - gap - scoreW;
  const cards = [
    { x: hud.x, y: hud.y, w: scoreW, h: hud.h },
    { x: hud.x + scoreW + gap, y: hud.y, w: goalW, h: hud.h },
  ];
  for (const card of cards) {
    fillRoundRect(ctx, card.x, card.y + 2, card.w, card.h, 14, 'rgba(48,24,7,0.3)');
    const grad = ctx.createLinearGradient(card.x, card.y, card.x + card.w * 0.3, card.y + card.h);
    grad.addColorStop(0, '#5f391f'); grad.addColorStop(0.55, '#4b2915'); grad.addColorStop(1, '#3a1f10');
    fillRoundRect(ctx, card.x, card.y, card.w, card.h, 14, grad);
    strokeRoundRect(ctx, card.x, card.y, card.w, card.h, 14, 'rgba(151,99,50,0.64)', 1);
  }
  const ordinal = LEVELS.findIndex((level) => level.id === engine.levelId) + 1;
  const remaining = Math.max(0, engine.level.maxMoves - engine.moves);
  drawText(ctx, `第 ${ordinal}/${LEVEL_COUNT} 关 · 剩余步数`, cards[0].x + 12, cards[0].y + 18, { size: 11.5, weight: '700', color: 'rgba(255,228,141,0.82)', stack: fontStack });
  drawText(ctx, String(remaining), cards[0].x + 12, cards[0].y + cards[0].h - 13, { size: 28, weight: '700', color: '#ffe48d', stack: fontStack });
  drawText(ctx, `得分 ${engine.score}`, cards[0].x + cards[0].w - 12, cards[0].y + cards[0].h - 17, { size: 12, weight: '600', color: '#ffe6a8', align: 'right', stack: fontStack });

  drawText(ctx, engine.level.title, cards[1].x + 12, cards[1].y + 17, { size: 11.5, weight: '700', color: 'rgba(255,228,141,0.82)', stack: fontStack });
  const parts = engine.goalParts();
  const progress = parts.map((part) => {
    if (part.key === 'lines') return `消线 ${part.current}/${part.target}`;
    if (part.key === 'single') return `单步 ${part.current}/${part.target} 线`;
    if (part.key === 'combo') return `连击 ${part.current}/${part.target}`;
    if (part.key === 'clearBoard') return `清盘 ${part.met ? '✓' : '0/1'}`;
    if (part.key === 'cells') return `叶印 ${part.current}/${part.target}`;
    return `${part.current}/${part.target}`;
  }).join(' · ');
  drawText(ctx, fitText(ctx, progress, cards[1].w - 20, { size: 13, weight: '700', stack: fontStack }), cards[1].x + 10, cards[1].y + cards[1].h - 17, { size: 13, weight: '700', color: parts.every((part) => part.met) ? '#b8ff9a' : '#ffe48d', stack: fontStack });
}

function drawBoard(app) {
  const { ctx, layout, engine } = app;
  const b = layout.board;
  const g = layout.grid;
  const radius = b.w * 0.064;
  const inset = Math.max(2, b.w * 0.012);
  ctx.save();
  if (app.fx) {
    const offset = app.fx.shakeOffset(app.frameNow);
    if (offset && (offset.x || offset.y)) ctx.translate(offset.x, offset.y);
  }

  fillRoundRect(ctx, b.x, b.y + 4, b.w, b.h, radius, 'rgba(54,27,8,0.36)');
  const frame = ctx.createLinearGradient(b.x, b.y, b.x + b.w, b.y + b.h);
  frame.addColorStop(0, '#eab97d');
  frame.addColorStop(0.38, '#d39a5a');
  frame.addColorStop(0.74, '#bb7d42');
  frame.addColorStop(1, '#a86b36');
  fillRoundRect(ctx, b.x, b.y, b.w, b.h, radius, frame);
  strokeRoundRect(ctx, b.x, b.y, b.w, b.h, radius, 'rgba(113,66,28,0.86)', 1.3);
  strokeRoundRect(ctx, b.x + inset, b.y + inset, b.w - inset * 2, b.h - inset * 2, radius - inset * 0.4, 'rgba(255,235,190,0.36)', 1);

  const bedRadius = Math.max(4, b.w * 0.032);
  fillRoundRect(ctx, g.x - 2, g.y - 2, g.size + 4, g.size + 4, bedRadius, '#492813');
  ctx.save();
  roundedRectPath(ctx, g.x, g.y, g.size, g.size, bedRadius - 2);
  ctx.clip();
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const box = cellBox(layout, row, col);
      fillRoundRect(ctx, box.x, box.y, box.w, box.h, box.w * 0.16, (row + col) % 2 === 0 ? '#39200f' : '#3e2412');
    }
  }
  ctx.restore();

  // 已有木块
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const tileId = engine.board[row * 8 + col];
      if (!tileId) continue;
      const box = cellBox(layout, row, col);
      drawWoodCell(ctx, box.x, box.y, box.w, box.h, box.w * 0.18, tonePalette(app), tileId + row + col, 1);
    }
  }
  // 闯关标记格：仍在盘上的目标木块角落盖一枚叶印；被消掉后不再显示。
  if (typeof engine.isTargetCell === 'function') {
    for (let index = 0; index < 64; index += 1) {
      if (!engine.board[index] || !engine.isTargetCell(index)) continue;
      const row = Math.floor(index / 8);
      const col = index % 8;
      const box = cellBox(layout, row, col);
      const r = Math.max(5, box.w * 0.17);
      const cx = box.x + box.w - r * 0.78;
      const cy = box.y + r * 0.78;
      ctx.save();
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = '#3f250d';
      ctx.beginPath();
      ctx.arc(cx, cy, r + 1.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffe58c';
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#6a3d12';
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(1.2, r * 0.33), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  drawPreview(app);
  ctx.restore();
}

function drawPreview(app) {
  const { ctx, layout, preview } = app;
  if (!preview) return;
  for (const index of preview.lineCells) {
    const box = cellBox(layout, Math.floor(index / 8), index % 8);
    fillRoundRect(ctx, box.x, box.y, box.w, box.h, box.w * 0.18, 'rgba(255,207,92,0.26)');
    strokeRoundRect(ctx, box.x, box.y, box.w, box.h, box.w * 0.18, '#ffe18a', 1.6);
  }
  for (const index of preview.cells) {
    const box = cellBox(layout, Math.floor(index / 8), index % 8);
    fillRoundRect(ctx, box.x, box.y, box.w, box.h, box.w * 0.18, 'rgba(255,246,207,0.38)');
    strokeRoundRect(ctx, box.x, box.y, box.w, box.h, box.w * 0.18, '#fff7d4', 1.2);
  }
}

function drawTray(app) {
  const { ctx, layout, engine } = app;
  const slots = slotRects(layout.tray);
  for (const slot of slots) {
    const selected = app.selectedSlot === slot.index;
    const radius = Math.min(18, slot.h * 0.24);
    if (selected) {
      ctx.save();
      ctx.shadowColor = 'rgba(255,211,105,0.7)';
      ctx.shadowBlur = 14;
      fillRoundRect(ctx, slot.x, slot.y, slot.w, slot.h, radius, 'rgba(255,222,152,0.34)');
      ctx.restore();
    } else {
      fillRoundRect(ctx, slot.x, slot.y, slot.w, slot.h, radius, 'rgba(79,43,16,0.22)');
    }
    strokeRoundRect(
      ctx,
      slot.x,
      slot.y,
      slot.w,
      slot.h,
      radius,
      selected ? '#ffe08a' : 'rgba(255,234,188,0.38)',
      selected ? 2 : 1,
    );

    const shapeId = engine.pieces[slot.index];
    if (!shapeId) continue;
    const shape = SHAPE_BY_ID[shapeId];
    const box = shapeBoxInSlot(shape, slot);
    const isDragging = app.drag && app.drag.slot === slot.index && app.drag.active;
    const lift = selected ? -Math.max(2, slot.h * 0.035) : 0;
    const alpha = isDragging ? 0.24 : 1;
    for (const [dr, dc] of shape.cells) {
      const x = box.x + dc * (box.cell + box.gap);
      const y = box.y + dr * (box.cell + box.gap) + lift;
    drawWoodCell(ctx, x, y, box.cell, box.cell, box.cell * 0.22, tonePalette(app), dr * 3 + dc, alpha);
    }
  }
}

function drawHint(app) {
  const { ctx, layout, fontStack } = app;
  const hint = app.hintModel();
  const size = 12.5;
  const text = fitText(ctx, hint.text, layout.hint.w, { size, weight: hint.weight, stack: fontStack });
  drawText(ctx, text, layout.width / 2, layout.hint.y + layout.hint.h / 2, {
    size,
    weight: hint.weight,
    color: hint.color,
    align: 'center',
    stack: fontStack,
  });
}

function drawTabs(app) {
  const { ctx, layout, fontStack } = app;
  const tabs = tabRects(layout.nav);
  const labels = { classic: '经典', levels: '闯关', diag: '探针' };
  for (const tab of tabs) {
    const active = (tab.id === 'classic' && app.screen === 'play')
      || (tab.id === 'levels' && app.screen === 'levels')
      || (tab.id === 'diag' && app.screen === 'diag');
    if (active) {
      const grad = ctx.createLinearGradient(tab.x, tab.y, tab.x, tab.y + tab.h);
      grad.addColorStop(0, '#ffe39a');
      grad.addColorStop(1, '#dca245');
      fillRoundRect(ctx, tab.x, tab.y + 1.5, tab.w, tab.h, tab.h / 2, 'rgba(49,25,8,0.22)');
      fillRoundRect(ctx, tab.x, tab.y, tab.w, tab.h, tab.h / 2, grad);
      strokeRoundRect(ctx, tab.x, tab.y, tab.w, tab.h, tab.h / 2, 'rgba(255,245,204,0.56)', 1);
    } else {
      fillRoundRect(ctx, tab.x, tab.y, tab.w, tab.h, tab.h / 2, 'rgba(74,40,15,0.20)');
      strokeRoundRect(ctx, tab.x, tab.y, tab.w, tab.h, tab.h / 2, 'rgba(255,235,190,0.34)', 1);
    }
    drawText(ctx, labels[tab.id], tab.x + tab.w / 2, tab.y + tab.h / 2 + 0.5, {
      size: 14,
      weight: '700',
      color: active ? INK.dark : '#5c3b1e',
      align: 'center',
      stack: fontStack,
    });
  }
}

function drawGhost(app) {
  const { ctx, drag, layout } = app;
  if (!drag) return;
  const shape = SHAPE_BY_ID[drag.shapeId];
  const pitch = layout.grid.pitch;
  const gap = clamp(pitch * 0.075, 1.4, 3.2);
  // 按下即出现幽灵块；超过阈值正式拖动后才判定无效并显示落点预览。
  const valid = !drag.active || Boolean(drag.target);
    const palette = valid ? tonePalette(app) : TONES.muted;
  const cell = pitch - gap;
  for (const [dr, dc] of shape.cells) {
    const x = drag.ghostLeft + dc * pitch + gap / 2;
    const y = drag.ghostTop + dr * pitch + gap / 2;
    drawWoodCell(ctx, x, y, cell, cell, cell * 0.18, palette, dr + dc, valid ? 0.97 : 0.72);
    if (!valid) {
      roundedRectPath(ctx, x, y, cell, cell, cell * 0.18);
      ctx.strokeStyle = 'rgba(150,45,25,0.72)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }
}

function drawLevelSelect(app) {
  const { ctx, layout, save, fontStack } = app;
  const map = levelSelectLayout(layout, LEVELS);
  const records = (save.levels && save.levels.records) || {};
  const selected = (save.levels && save.levels.selected) || '1-1';
  drawText(ctx, '闯关 · 选择关卡', layout.header.x, layout.header.y + layout.header.h + 9, { size: 18, weight: '700', color: INK.dark, stack: fontStack });
  drawText(ctx, '固定盘面 · 参考步数为三星', layout.width - layout.margin, layout.header.y + layout.header.h + 9, { size: 10.5, weight: '600', color: INK.soft, align: 'right', stack: fontStack });
  for (const chapter of map.chapters) {
    const total = chapter.cards.reduce((sum, card) => sum + ((records[card.id] && records[card.id].stars) || 0), 0);
    const title = CHAPTER_TITLES[chapter.chapter] || `第 ${chapter.chapter} 章`;
    drawText(ctx, title, chapter.header.x, chapter.header.y + 13, { size: 12.5, weight: '700', color: '#5d3718', stack: fontStack });
    drawText(ctx, `★ ${total}/18`, chapter.header.x + chapter.header.w, chapter.header.y + 13, { size: 11.5, weight: '700', color: '#8a531c', align: 'right', stack: fontStack });
    for (const card of chapter.cards) {
      const level = LEVELS.find((item) => item.id === card.id);
      const record = records[card.id];
      const active = card.id === selected;
      const cleared = Boolean(record && record.cleared);
      const fill = active ? '#ffe39a' : cleared ? 'rgba(255,232,168,0.55)' : 'rgba(255,226,170,0.28)';
      fillRoundRect(ctx, card.x, card.y + 1.5, card.w, card.h, 12, 'rgba(55,28,9,0.22)');
      fillRoundRect(ctx, card.x, card.y, card.w, card.h, 12, fill);
      strokeRoundRect(ctx, card.x, card.y, card.w, card.h, 12, active ? '#7a4517' : 'rgba(255,240,200,0.5)', active ? 1.8 : 1);
      drawText(ctx, `${level.id}  ${level.title}`, card.x + 9, card.y + 15, { size: 12.5, weight: '700', color: active ? INK.dark : '#fff0c5', stack: fontStack });
      const stars = record ? record.stars : 0;
      drawText(ctx, `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`, card.x + card.w - 8, card.y + 15, { size: 10.5, weight: '700', color: active ? '#7b4514' : cleared ? '#ffe28d' : 'rgba(255,235,190,0.5)', align: 'right', stack: fontStack });
      const goalText = fitText(ctx, goalShortSummary(level.goal), card.w - 18, { size: 10.5, weight: '600', stack: fontStack });
      drawText(ctx, goalText, card.x + 9, card.y + 33, { size: 10.5, weight: '600', color: active ? '#5b371a' : 'rgba(255,235,190,0.8)', stack: fontStack });
    }
  }
}

function drawLevelStars(ctx, cx, y, won, stars, fontStack) {
  const filled = won ? stars : 0;
  const text = `${'★'.repeat(filled)}${'☆'.repeat(3 - filled)}`;
  drawText(ctx, text, cx + 1.5, y + 1.5, { size: 31, weight: '700', color: 'rgba(24,10,2,0.45)', align: 'center', stack: fontStack });
  drawText(ctx, text, cx, y, { size: 31, weight: '700', color: won ? '#ffd45f' : 'rgba(255,224,160,0.32)', align: 'center', stack: fontStack });
}

function drawLevelResult(app) {
  const { ctx, layout, overlay, fontStack } = app;
  const level = LEVELS.find((item) => item.id === overlay.levelId) || LEVELS[0];
  const { panel, primary, secondary } = levelResultLayout(layout, { won: overlay.won, hasNext: overlay.hasNext });
  ctx.fillStyle = 'rgba(27,13,5,0.66)';
  ctx.fillRect(0, 0, layout.width, layout.height);
  fillRoundRect(ctx, panel.x, panel.y + 5, panel.w, panel.h, 24, 'rgba(18,8,3,0.44)');
  const grad = ctx.createLinearGradient(panel.x, panel.y, panel.x + panel.w, panel.y + panel.h);
  grad.addColorStop(0, '#5e381f'); grad.addColorStop(0.55, '#492815'); grad.addColorStop(1, '#351b0d');
  fillRoundRect(ctx, panel.x, panel.y, panel.w, panel.h, 24, grad);
  strokeRoundRect(ctx, panel.x, panel.y, panel.w, panel.h, 24, 'rgba(197,139,78,0.72)', 1.4);
  const cx = panel.x + panel.w / 2;
  const ordinal = LEVELS.findIndex((item) => item.id === level.id) + 1;
  drawText(ctx, `第 ${ordinal}/${LEVEL_COUNT} 关 · 第 ${level.chapter} 章`, cx, panel.y + 30, { size: 12.5, weight: '700', color: 'rgba(255,223,143,0.82)', align: 'center', stack: fontStack });
  const title = overlay.won ? `${level.title} · 通关` : overlay.failReason === 'deadlock' ? '没有可放的位置了' : '步数用完了';
  drawText(ctx, fitText(ctx, title, panel.w - 40, { size: 20, weight: '700', stack: fontStack }), cx, panel.y + 58, { size: 20, weight: '700', color: '#fff0c7', align: 'center', stack: fontStack });
  drawLevelStars(ctx, cx, panel.y + 101, overlay.won, overlay.stars, fontStack);
  if (overlay.won && (overlay.firstClear || overlay.newBest)) {
    drawText(ctx, overlay.firstClear ? '首次通关' : '星级新纪录', cx, panel.y + 127, { size: 11.5, weight: '700', color: overlay.firstClear ? '#b8ff9a' : '#ffe48d', align: 'center', stack: fontStack });
  }
  drawText(ctx, '本关得分', cx, panel.y + 144, { size: 11, weight: '600', color: 'rgba(255,228,148,0.68)', align: 'center', stack: fontStack });
  drawText(ctx, String(overlay.score), cx, panel.y + 169, { size: 32, weight: '700', color: '#ffe48d', align: 'center', stack: fontStack });
  const sub = overlay.won
    ? `用 ${overlay.moves} 步完成 · 参考 ${overlay.par} 步 · 上限 ${overlay.maxMoves} 步`
    : `目标：${formatGoalProgress(level && app.engine && app.engine.goalParts ? app.engine.goalParts() : [])} · 已用 ${overlay.moves}/${overlay.maxMoves} 步`;
  drawText(ctx, fitText(ctx, sub, panel.w - 36, { size: 12, weight: '600', stack: fontStack }), cx, panel.y + 196, { size: 12, weight: '600', color: 'rgba(255,232,166,0.9)', align: 'center', stack: fontStack });
  const quote = overlay.won ? (overlay.stars === 3 ? `三星通关，和参考解一样利落。${level.hint}` : `参考 ${level.par} 步内完成可拿 3 星。${level.hint}`) : `本关提示：${level.hint}`;
  drawText(ctx, fitText(ctx, quote, panel.w - 36, { size: 11.5, weight: '500', stack: fontStack }), cx, panel.y + 218, { size: 11.5, weight: '500', color: 'rgba(255,232,166,0.72)', align: 'center', stack: fontStack });
  const labels = { next: '下一关', retry: overlay.won ? '重玩本关' : '再试一次', select: '选择关卡', classic: '返回经典' };
  const gradP = ctx.createLinearGradient(primary.x, primary.y, primary.x, primary.y + primary.h);
  gradP.addColorStop(0, '#ffe39a'); gradP.addColorStop(1, '#dca245');
  fillRoundRect(ctx, primary.x, primary.y + 2, primary.w, primary.h, 15, 'rgba(20,9,3,0.32)');
  fillRoundRect(ctx, primary.x, primary.y, primary.w, primary.h, 15, gradP);
  strokeRoundRect(ctx, primary.x, primary.y, primary.w, primary.h, 15, 'rgba(255,247,210,0.64)', 1);
  drawText(ctx, labels[primary.id], primary.x + primary.w / 2, primary.y + primary.h / 2 + 1, { size: 16, weight: '700', color: INK.dark, align: 'center', stack: fontStack });
  for (const button of secondary) {
    fillRoundRect(ctx, button.x, button.y, button.w, button.h, 11, 'rgba(255,226,164,0.14)');
    strokeRoundRect(ctx, button.x, button.y, button.w, button.h, 11, 'rgba(255,226,164,0.45)', 1);
    drawText(ctx, labels[button.id], button.x + button.w / 2, button.y + button.h / 2 + 1, { size: 12.5, weight: '700', color: '#ffe4a3', align: 'center', stack: fontStack });
  }
}

const HOWTO_PAGES = Object.freeze([
  {
    title: '拖动或点选，放下木块',
    lines: ['按住托盘里的木块，拖到棋盘上的空位松手。', '也可以先轻点木块选中，再点棋盘落子。'],
    note: '放不下不会消耗木牌；拖远或在盘外松手可取消。',
  },
  {
    title: '填满一行或一列，就消除',
    lines: ['填满一整行或一整列，木块会消除并得分。', '一次消多条线、连续消除，都有额外加分。'],
    note: '瞄准木色相近的木牌，不必着急，慢慢来。',
  },
  {
    title: '经典刷高分，闯关拿三星',
    lines: ['经典：尽量消除，刷新自己的最高分。', '闯关：完成关卡目标，用更少步数拿三星。'],
    note: '纯离线单人游戏；进度只存本机，设置可换木色。',
  },
]);

function drawHowTo(app) {
  const { ctx, layout, overlay, fontStack } = app;
  const { panel, primary, prev, skip } = howtoLayout(layout);
  const page = Math.max(0, Math.min(2, overlay.page || 0));
  const info = HOWTO_PAGES[page];
  const palette = tonePalette(app);
  ctx.fillStyle = 'rgba(24,11,4,0.7)';
  ctx.fillRect(0, 0, layout.width, layout.height);
  fillRoundRect(ctx, panel.x, panel.y + 5, panel.w, panel.h, 24, 'rgba(18,8,3,0.42)');
  const grad = ctx.createLinearGradient(panel.x, panel.y, panel.x + panel.w, panel.y + panel.h);
  grad.addColorStop(0, '#603b22'); grad.addColorStop(0.55, '#4a2916'); grad.addColorStop(1, '#341b0d');
  fillRoundRect(ctx, panel.x, panel.y, panel.w, panel.h, 24, grad);
  strokeRoundRect(ctx, panel.x, panel.y, panel.w, panel.h, 24, 'rgba(197,139,78,0.75)', 1.4);
  const cx = panel.x + panel.w / 2;
  drawText(ctx, `${overlay.first ? '初次上手' : '玩法说明'} · ${page + 1}/3`, cx, panel.y + 23, { size: 10.5, weight: '700', color: 'rgba(255,223,143,0.72)', align: 'center', stack: fontStack });
  drawText(ctx, fitText(ctx, info.title, panel.w - 44, { size: 20, weight: '700', stack: fontStack }), cx, panel.y + 49, { size: 20, weight: '700', color: '#fff0c7', align: 'center', stack: fontStack });

  const box = { x: panel.x + 24, y: panel.y + 72, w: panel.w - 48, h: 92 };
  fillRoundRect(ctx, box.x, box.y, box.w, box.h, 16, 'rgba(24,11,4,0.30)');
  strokeRoundRect(ctx, box.x, box.y, box.w, box.h, 16, 'rgba(255,222,150,0.18)', 1);
  if (page === 0) {
    const cs = 28;
    const ty = box.y + 22;
    for (let i = 0; i < 3; i += 1) drawWoodCell(ctx, box.x + 18 + i * 31, ty, cs, cs, 6, palette, i + 1, 1);
    drawText(ctx, '→', box.x + box.w * 0.52, box.y + 38, { size: 22, weight: '700', color: '#ffe48d', align: 'center', stack: fontStack });
    for (let i = 0; i < 3; i += 1) {
      const sx = box.x + box.w - 18 - (3 - i) * 31;
      fillRoundRect(ctx, sx, ty, cs, cs, 6, i === 0 ? 'rgba(255,226,142,0.26)' : 'rgba(38,19,8,0.28)');
      strokeRoundRect(ctx, sx, ty, cs, cs, 6, '#ffe18a', 1.2);
      if (i === 0) drawWoodCell(ctx, sx + 2, ty + 2, cs - 4, cs - 4, 5, palette, 4, 0.72);
    }
    drawText(ctx, '拖动 / 点选 · 空位高亮', box.x + box.w / 2, box.y + 73, { size: 11.5, weight: '600', color: 'rgba(255,232,166,0.8)', align: 'center', stack: fontStack });
  } else if (page === 1) {
    const cs = Math.min(28, (box.w - 54) / 8);
    const startX = box.x + (box.w - cs * 8 - 7 * 3) / 2;
    const ty = box.y + 18;
    for (let i = 0; i < 8; i += 1) {
      const sx = startX + i * (cs + 3);
      if (i < 5) drawWoodCell(ctx, sx, ty, cs, cs, 6, palette, i + 1, 1);
      else {
        fillRoundRect(ctx, sx, ty, cs, cs, 6, 'rgba(255,220,112,0.28)');
        strokeRoundRect(ctx, sx, ty, cs, cs, 6, '#ffe18a', 1.3);
        if (i === 5) drawWoodCell(ctx, sx + 2, ty + 2, cs - 4, cs - 4, 5, palette, 8, 0.64);
      }
    }
    drawText(ctx, '整行填满 → 消除得分', box.x + box.w / 2, box.y + 72, { size: 12, weight: '700', color: '#ffe48d', align: 'center', stack: fontStack });
  } else {
    drawText(ctx, '★ ★ ★', box.x + box.w / 2, box.y + 33, { size: 34, weight: '700', color: '#ffd45f', align: 'center', stack: fontStack });
    drawText(ctx, '单步多消  ·  连击  ·  关卡目标', box.x + box.w / 2, box.y + 72, { size: 12, weight: '700', color: '#ffe48d', align: 'center', stack: fontStack });
  }
  const narrow = panel.w < 310;
  const bodySize = narrow ? 10.5 : 13;
  const noteSize = narrow ? 10 : 11.5;
  drawText(ctx, fitText(ctx, info.lines[0], panel.w - 44, { size: bodySize, weight: '600', stack: fontStack }), cx, panel.y + 190, { size: bodySize, weight: '600', color: '#ffe8b0', align: 'center', stack: fontStack });
  drawText(ctx, fitText(ctx, info.lines[1], panel.w - 44, { size: bodySize, weight: '600', stack: fontStack }), cx, panel.y + 214, { size: bodySize, weight: '600', color: '#ffe8b0', align: 'center', stack: fontStack });
  drawText(ctx, fitText(ctx, info.note, panel.w - 44, { size: noteSize, weight: '500', stack: fontStack }), cx, panel.y + 244, { size: noteSize, weight: '500', color: 'rgba(255,228,148,0.66)', align: 'center', stack: fontStack });
  const dotsY = primary.y - 54;
  for (let i = 0; i < 3; i += 1) {
    const dx = cx + (i - 1) * 16;
    fillRoundRect(ctx, dx - (i === page ? 6 : 3.5), dotsY - (i === page ? 6 : 3.5), i === page ? 12 : 7, i === page ? 12 : 7, i === page ? 6 : 3.5, i === page ? '#ffe48d' : 'rgba(255,226,164,0.32)');
  }
  if (page > 0) {
    fillRoundRect(ctx, prev.x, prev.y, prev.w, prev.h, 11, 'rgba(255,226,164,0.10)');
    strokeRoundRect(ctx, prev.x, prev.y, prev.w, prev.h, 11, 'rgba(255,226,164,0.36)', 1);
    drawText(ctx, '上一步', prev.x + prev.w / 2, prev.y + prev.h / 2 + 1, { size: 13, weight: '600', color: '#ffe4a3', align: 'center', stack: fontStack });
  }
  fillRoundRect(ctx, skip.x, skip.y, skip.w, skip.h, 11, 'rgba(255,226,164,0.10)');
  strokeRoundRect(ctx, skip.x, skip.y, skip.w, skip.h, 11, 'rgba(255,226,164,0.36)', 1);
  drawText(ctx, page >= 2 ? '关闭' : '跳过', skip.x + skip.w / 2, skip.y + skip.h / 2 + 1, { size: 13, weight: '600', color: '#ffe4a3', align: 'center', stack: fontStack });
  const bg = ctx.createLinearGradient(primary.x, primary.y, primary.x, primary.y + primary.h);
  bg.addColorStop(0, '#ffe39a'); bg.addColorStop(1, '#dca245');
  fillRoundRect(ctx, primary.x, primary.y + 2, primary.w, primary.h, 15, 'rgba(20,9,3,0.32)');
  fillRoundRect(ctx, primary.x, primary.y, primary.w, primary.h, 15, bg);
  strokeRoundRect(ctx, primary.x, primary.y, primary.w, primary.h, 15, 'rgba(255,247,210,0.64)', 1);
  drawText(ctx, page < 2 ? '下一步' : overlay.first ? '开始摆放' : '知道了', primary.x + primary.w / 2, primary.y + primary.h / 2 + 1, { size: 16, weight: '700', color: INK.dark, align: 'center', stack: fontStack });
}

function drawOverlay(app) {
  if (!app.overlay) return;
  if (app.overlay.type === 'settings') drawSettings(app);
  else if (app.overlay.type === 'howto') drawHowTo(app);
  else if (app.overlay.type === 'confirmRestart') drawConfirmRestart(app);
  else if (app.overlay.type === 'levelResult') drawLevelResult(app);
  else drawGameOver(app);
}

function drawGameOver(app) {
  const { ctx, layout, overlay, fontStack } = app;
  const { panel, button, settingsButton } = gameOverLayout(layout);
  ctx.fillStyle = 'rgba(27,13,5,0.64)';
  ctx.fillRect(0, 0, layout.width, layout.height);

  fillRoundRect(ctx, panel.x, panel.y + 5, panel.w, panel.h, 26, 'rgba(18,8,3,0.45)');
  const grad = ctx.createLinearGradient(panel.x, panel.y, panel.x + panel.w, panel.y + panel.h);
  grad.addColorStop(0, '#5e381f');
  grad.addColorStop(0.55, '#492815');
  grad.addColorStop(1, '#351b0d');
  fillRoundRect(ctx, panel.x, panel.y, panel.w, panel.h, 26, grad);
  strokeRoundRect(ctx, panel.x, panel.y, panel.w, panel.h, 26, 'rgba(197,139,78,0.72)', 1.4);
  strokeRoundRect(ctx, panel.x + 5, panel.y + 5, panel.w - 10, panel.h - 10, 22, 'rgba(255,230,176,0.12)', 1);

  const cx = panel.x + panel.w / 2;
  drawText(ctx, '本局结束', cx, panel.y + 32, { size: 13, weight: '700', color: 'rgba(255,223,143,0.82)', align: 'center', stack: fontStack });
  const headline = overlay.newBest ? '这一局，摆出了新纪录' : '摆到这里，也很好了';
  drawText(ctx, fitText(ctx, headline, panel.w - 42, { size: 21, weight: '700', stack: fontStack }), cx, panel.y + 62, {
    size: 21,
    weight: '700',
    color: '#fff0c7',
    align: 'center',
    stack: fontStack,
  });
  drawText(ctx, String(overlay.score), cx, panel.y + 113, { size: 46, weight: '700', color: '#8a5520', align: 'center', stack: fontStack });
  drawText(ctx, String(overlay.score), cx, panel.y + 110, { size: 46, weight: '700', color: '#ffe48d', align: 'center', stack: fontStack });
  const sub = overlay.newBest ? `超过了之前的 ${overlay.prevBest} 分` : `历史最佳 ${overlay.best} 分`;
  drawText(ctx, fitText(ctx, sub, panel.w - 44, { size: 12.5, weight: '400', stack: fontStack }), cx, panel.y + 148, {
    size: 12.5,
    weight: '400',
    color: 'rgba(255,228,148,0.76)',
    align: 'center',
    stack: fontStack,
  });
  const stats = ['经典', `消除 ${overlay.lines || 0} 条线`, `最高连击 ${overlay.maxCombo || 0}`, `落子 ${overlay.moves || 0} 手`].join(' · ');
  drawText(ctx, fitText(ctx, stats, panel.w - 44, { size: 12.5, weight: '600', stack: fontStack }), cx, panel.y + 170, {
    size: 12.5,
    weight: '600',
    color: 'rgba(255,232,166,0.92)',
    align: 'center',
    stack: fontStack,
  });
  fillRoundRect(ctx, settingsButton.x, settingsButton.y + 1, settingsButton.w, settingsButton.h, 13, 'rgba(20,9,3,0.24)');
  fillRoundRect(ctx, settingsButton.x, settingsButton.y, settingsButton.w, settingsButton.h, 13, 'rgba(255,226,164,0.16)');
  strokeRoundRect(ctx, settingsButton.x, settingsButton.y, settingsButton.w, settingsButton.h, 13, 'rgba(255,226,164,0.55)', 1);
  drawText(ctx, '设置', settingsButton.x + settingsButton.w / 2, settingsButton.y + settingsButton.h / 2 + 1, {
    size: 14,
    weight: '700',
    color: '#ffe4a3',
    align: 'center',
    stack: fontStack,
  });

  const btnGrad = ctx.createLinearGradient(button.x, button.y, button.x, button.y + button.h);
  btnGrad.addColorStop(0, '#ffe6a3');
  btnGrad.addColorStop(1, '#dea344');
  fillRoundRect(ctx, button.x, button.y + 2, button.w, button.h, 15, 'rgba(20,9,3,0.32)');
  fillRoundRect(ctx, button.x, button.y, button.w, button.h, 15, btnGrad);
  strokeRoundRect(ctx, button.x, button.y, button.w, button.h, 15, 'rgba(255,247,210,0.64)', 1);
  drawText(ctx, '再走一局', button.x + button.w / 2, button.y + button.h / 2 + 1, {
    size: 16,
    weight: '700',
    color: INK.dark,
    align: 'center',
    stack: fontStack,
  });
}

function drawSettings(app) {
  const { ctx, layout, save, fontStack } = app;
  const { panel, rows, restart, help, close } = settingsLayout(layout);
  ctx.fillStyle = 'rgba(27,13,5,0.68)';
  ctx.fillRect(0, 0, layout.width, layout.height);
  fillRoundRect(ctx, panel.x, panel.y + 5, panel.w, panel.h, 24, 'rgba(18,8,3,0.4)');
  const grad = ctx.createLinearGradient(panel.x, panel.y, panel.x + panel.w, panel.y + panel.h);
  grad.addColorStop(0, '#5e381f');
  grad.addColorStop(0.55, '#492815');
  grad.addColorStop(1, '#351b0d');
  fillRoundRect(ctx, panel.x, panel.y, panel.w, panel.h, 24, grad);
  strokeRoundRect(ctx, panel.x, panel.y, panel.w, panel.h, 24, 'rgba(197,139,78,0.72)', 1.4);
  const cx = panel.x + panel.w / 2;
  drawText(ctx, '设置', cx, panel.y + 34, { size: 21, weight: '700', color: '#fff0c7', align: 'center', stack: fontStack });
  drawText(ctx, '偏好会保存在本机 · 即时生效', cx, panel.y + 53, { size: 10.5, weight: '500', color: 'rgba(255,228,148,0.62)', align: 'center', stack: fontStack });
  const labels = { sfx: '音效', ambience: '自然声景', haptics: '触感反馈', reduceMotion: '减少动态效果', tone: '木色' };
  for (const row of rows) {
    if (row.id === 'tone') {
      fillRoundRect(ctx, row.x, row.y, row.w, row.h, 12, 'rgba(25,12,4,0.28)');
      drawText(ctx, labels.tone, row.x + 14, row.y + row.h / 2 + 1, { size: 14, weight: '600', color: '#ffe7af', stack: fontStack });
      const palette = tonePalette(app);
      const sw = 26;
      const sx = row.x + row.w - sw - 10;
      const sy = row.y + (row.h - sw) / 2;
      fillRoundRect(ctx, sx, sy, sw, sw, 8, palette.mid);
      strokeRoundRect(ctx, sx, sy, sw, sw, 8, palette.edge, 1);
      fillRoundRect(ctx, sx + 4, sy + 4, sw - 8, 7, 3, palette.hi);
      drawText(ctx, `${WOOD_TONE_LABELS[save.prefs.tone] || '蜜蜡'} ›`, sx - 8, row.y + row.h / 2 + 1, { size: 12.5, weight: '700', color: '#ffe4a3', align: 'right', stack: fontStack });
      continue;
    }
    const on = save.prefs[row.id] !== false;
    fillRoundRect(ctx, row.x, row.y, row.w, row.h, 12, 'rgba(25,12,4,0.28)');
    drawText(ctx, labels[row.id], row.x + 14, row.y + row.h / 2 + 1, { size: 14, weight: '600', color: '#ffe7af', stack: fontStack });
    const tw = 48;
    const tx = row.x + row.w - tw - 8;
    const ty = row.y + (row.h - 26) / 2;
    fillRoundRect(ctx, tx, ty, tw, 26, 13, on ? '#e3a33e' : 'rgba(255,235,190,0.18)');
    strokeRoundRect(ctx, tx, ty, tw, 26, 13, on ? 'rgba(255,240,190,0.72)' : 'rgba(255,235,190,0.28)', 1);
    fillRoundRect(ctx, on ? tx + tw - 23 : tx + 3, ty + 3, 20, 20, 10, on ? '#fff4cf' : '#dfc391');
    drawText(ctx, on ? '开' : '关', tx - 8, row.y + row.h / 2 + 1, { size: 11, weight: '600', color: on ? '#ffe9a8' : 'rgba(255,228,148,0.48)', align: 'right', stack: fontStack });
  }
  const canRestart = app.screen === 'play' || (app.screen === 'levels' && app.levelView === 'play');
  if (canRestart) {
    fillRoundRect(ctx, restart.x, restart.y, restart.w, restart.h, 11, 'rgba(255,222,160,0.10)');
    strokeRoundRect(ctx, restart.x, restart.y, restart.w, restart.h, 11, 'rgba(255,226,164,0.34)', 1);
    drawText(ctx, '重新开始本局', restart.x + restart.w / 2, restart.y + restart.h / 2 + 1, { size: 13, weight: '600', color: '#ffe4a3', align: 'center', stack: fontStack });
  }
  fillRoundRect(ctx, help.x, help.y, help.w, help.h, 11, 'rgba(255,222,160,0.10)');
  strokeRoundRect(ctx, help.x, help.y, help.w, help.h, 11, 'rgba(255,226,164,0.34)', 1);
  drawText(ctx, '玩法说明', help.x + help.w / 2, help.y + help.h / 2 + 1, { size: 13, weight: '600', color: '#ffe4a3', align: 'center', stack: fontStack });
  const cg = ctx.createLinearGradient(close.x, close.y, close.x, close.y + close.h);
  cg.addColorStop(0, '#ffe39a'); cg.addColorStop(1, '#dca245');
  fillRoundRect(ctx, close.x, close.y + 2, close.w, close.h, 14, 'rgba(20,9,3,0.3)');
  fillRoundRect(ctx, close.x, close.y, close.w, close.h, 14, cg);
  drawText(ctx, '完成', close.x + close.w / 2, close.y + close.h / 2 + 1, { size: 16, weight: '700', color: INK.dark, align: 'center', stack: fontStack });
}

function drawConfirmRestart(app) {
  const { ctx, layout, fontStack } = app;
  const { panel, cancel, confirm } = confirmLayout(layout);
  ctx.fillStyle = 'rgba(21,10,4,0.62)';
  ctx.fillRect(0, 0, layout.width, layout.height);
  fillRoundRect(ctx, panel.x, panel.y + 5, panel.w, panel.h, 22, 'rgba(18,8,3,0.42)');
  fillRoundRect(ctx, panel.x, panel.y, panel.w, panel.h, 22, '#4b2a16');
  strokeRoundRect(ctx, panel.x, panel.y, panel.w, panel.h, 22, 'rgba(197,139,78,0.72)', 1.4);
  const cx = panel.x + panel.w / 2;
  drawText(ctx, '重新开始这一局？', cx, panel.y + 48, { size: 19, weight: '700', color: '#fff0c7', align: 'center', stack: fontStack });
  drawText(ctx, '当前棋盘与分数会清空', cx, panel.y + 80, { size: 13, weight: '500', color: '#ffe0a1', align: 'center', stack: fontStack });
  drawText(ctx, '最高分不会受影响', cx, panel.y + 102, { size: 12, weight: '500', color: 'rgba(255,228,148,0.7)', align: 'center', stack: fontStack });
  fillRoundRect(ctx, cancel.x, cancel.y, cancel.w, cancel.h, 13, 'rgba(255,230,180,0.12)');
  strokeRoundRect(ctx, cancel.x, cancel.y, cancel.w, cancel.h, 13, 'rgba(255,226,164,0.4)', 1);
  drawText(ctx, '再想想', cancel.x + cancel.w / 2, cancel.y + cancel.h / 2 + 1, { size: 15, weight: '700', color: '#ffe4a3', align: 'center', stack: fontStack });
  const cg = ctx.createLinearGradient(confirm.x, confirm.y, confirm.x, confirm.y + confirm.h);
  cg.addColorStop(0, '#ffe39a'); cg.addColorStop(1, '#dca245');
  fillRoundRect(ctx, confirm.x, confirm.y, confirm.w, confirm.h, 13, cg);
  drawText(ctx, '重新开始', confirm.x + confirm.w / 2, confirm.y + confirm.h / 2 + 1, { size: 15, weight: '700', color: INK.dark, align: 'center', stack: fontStack });
}

function drawDiagnostics(app) {
  const { ctx, layout, fontStack } = app;
  drawBrand(ctx, app);

  const x = layout.hud.x;
  const w = layout.hud.w;
  const top = layout.header.y + layout.header.h + 12;
  drawText(ctx, '兼容性探针', x, top + 10, { size: 19, weight: '700', color: INK.dark, stack: fontStack });
  drawText(ctx, 'v1.9 · 同步最新规则', x + w, top + 11, { size: 11, weight: '600', color: INK.soft, align: 'right', stack: fontStack });

  const envLines = app.diagEnvLines();
  const envOpts = { size: 11.3, weight: '400', stack: fontStack };
  drawText(ctx, fitText(ctx, envLines[0], w, envOpts), x, top + 33, { ...envOpts, color: INK.soft });
  drawText(ctx, fitText(ctx, envLines[1], w, envOpts), x, top + 49, { ...envOpts, color: INK.soft });

  const actions = diagActionRects(layout);
  const rows = app.diagRows();
  const listTop = top + 64;
  const listBottom = actions[0].y - 10;
  const rowH = Math.max(21, Math.min(40, (listBottom - listTop) / rows.length));
  const compact = rowH < 28;
  const labelOpts = { size: compact ? 11.5 : 13, weight: '600', stack: fontStack };
  const valueOpts = { size: compact ? 10.5 : 11.5, weight: '500', stack: fontStack };
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const ry = listTop + i * rowH;
    const h = Math.max(18, rowH - 3);
    const cy = ry + h / 2;
    fillRoundRect(ctx, x, ry, w, h, Math.min(9, h * 0.36), 'rgba(255,246,222,0.30)');
    strokeRoundRect(ctx, x, ry, w, h, Math.min(9, h * 0.36), 'rgba(255,245,220,0.25)', 0.8);
    const color = STATUS_COLORS[row.status] || INK.soft;
    ctx.beginPath();
    ctx.arc(x + 13, cy + 0.5, compact ? 3.3 : 3.8, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    drawText(ctx, row.label, x + 24, cy + 0.5, { ...labelOpts, color: INK.dark });
    const labelW = measureText(ctx, row.label, labelOpts);
    const valueMax = Math.max(40, w - 24 - labelW - 22);
    const value = fitText(ctx, row.value, valueMax, valueOpts);
    drawText(ctx, value, x + w - 10, cy + 0.5, { ...valueOpts, color, align: 'right' });
  }

  const now = Date.now();
  for (const rect of actions) {
    const flash = app.diagFlash && app.diagFlash.id === rect.id && now < app.diagFlash.until;
    const grad = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
    if (flash) {
      grad.addColorStop(0, '#ffe39a');
      grad.addColorStop(1, '#dca245');
    } else {
      grad.addColorStop(0, '#684022');
      grad.addColorStop(1, '#472713');
    }
    fillRoundRect(ctx, rect.x, rect.y + 2, rect.w, rect.h, 12, 'rgba(45,23,8,0.26)');
    fillRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, 12, grad);
    strokeRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, 12, flash ? 'rgba(255,247,212,0.72)' : 'rgba(255,224,152,0.34)', 1);
    const text = app.diagFlash && app.diagFlash.id === rect.id && now < app.diagFlash.until && app.diagFlash.label
      ? app.diagFlash.label
      : ACTION_LABELS[rect.id];
    const opt = { size: 12.5, weight: '700', stack: fontStack };
    drawText(ctx, fitText(ctx, text, rect.w - 8, opt), rect.x + rect.w / 2, rect.y + rect.h / 2 + 0.5, {
      ...opt,
      color: flash ? INK.dark : '#ffe6a6',
      align: 'center',
    });
  }

  if (app.toast && now < app.toast.until) {
    const opt = { size: 12, weight: '600', stack: fontStack };
    const text = fitText(ctx, app.toast.text, w - 32, opt);
    const tw = measureText(ctx, text, opt) + 30;
    const tx = (layout.width - tw) / 2;
    const ty = actions[0].y - 30;
    fillRoundRect(ctx, tx, ty, tw, 24, 12, 'rgba(42,22,8,0.88)');
    drawText(ctx, text, layout.width / 2, ty + 12.5, { ...opt, color: '#ffe9ad', align: 'center' });
  }

  drawTabs(app);
}
