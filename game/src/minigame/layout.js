import { clamp } from './tokens.js';

const rect = (x, y, w, h) => ({ x, y, w, h });

export function insetRect(r, dx, dy = dx) {
  return rect(r.x + dx, r.y + dy, Math.max(0, r.w - dx * 2), Math.max(0, r.h - dy * 2));
}

export function hitRect(r, x, y, pad = 0) {
  return Boolean(r) && x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;
}

export function centerOf(r) {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/**
 * 整屏布局（逻辑像素）。所有绘制与触摸命中共用这份数据。
 * safeArea 使用内缩量：{ top, bottom, left, right }。
 */
export function computeLayout({ width, height, safeArea = {} }) {
  const screenW = Math.max(260, Math.round(width));
  const screenH = Math.max(420, Math.round(height));
  const safeTop = Math.max(0, Number(safeArea.top) || 0);
  const safeBottom = Math.max(0, Number(safeArea.bottom) || 0);
  const compact = screenH < 680 || screenW < 350;

  const pad = compact ? 6 : 10;
  const gap = compact ? 6 : 8;
  const topbarH = compact ? 34 : 38;
  const hudH = compact ? 62 : 72;
  const modeH = compact ? 30 : 34;
  const hintH = compact ? 14 : 18;
  const trayH = clamp(Math.round(Math.min(screenW - 28, 436) * 0.25), compact ? 72 : 82, 98);
  const framePad = clamp(Math.round(Math.min(screenW - 28, 436) * 0.024), 7, 10);
  const outerW = Math.min(screenW - 28, 436);

  const fixed = topbarH + hudH + modeH + trayH + hintH + gap * 5;
  const availH = screenH - safeTop - safeBottom - pad * 2;
  const board = Math.max(196, Math.min(outerW, availH - fixed));
  const contentH = fixed + board;
  const top = safeTop + pad + Math.max(0, (availH - contentH) / 2);
  const x = Math.round((screenW - board) / 2);

  const topbar = rect(x, top, board, topbarH);
  const iconH = compact ? 32 : 36;
  const menuBtn = rect(topbar.x + board - iconH, topbar.y + (topbarH - iconH) / 2, iconH, iconH);
  const soundBtn = rect(menuBtn.x - 7 - iconH, menuBtn.y, iconH, iconH);

  const hud = rect(x, topbar.y + topbarH + gap, board, hudH);
  const cardGap = 8;
  const cardW = (board - cardGap) / 2;
  const scoreCard = rect(hud.x, hud.y, cardW, hudH);
  const comboCard = rect(hud.x + cardW + cardGap, hud.y, cardW, hudH);

  const modeRow = rect(x, hud.y + hudH + gap, board, modeH);
  const tabsW = Math.min(176, Math.max(148, board * 0.56));
  const tabClassic = rect(modeRow.x, modeRow.y, tabsW / 2, modeH);
  const tabDaily = rect(modeRow.x + tabsW / 2, modeRow.y, tabsW / 2, modeH);
  const modeNote = rect(modeRow.x + tabsW + 8, modeRow.y, board - tabsW - 8, modeH);

  const frame = rect(x, modeRow.y + modeH + gap, board, board);
  const wellPad = framePad + 3;
  const well = insetRect(frame, wellPad);
  const gridGap = 2;
  const cell = (well.w - gridGap * 7) / 8;
  const pitch = cell + gridGap;
  const grid = {
    x: well.x,
    y: well.y,
    w: well.w,
    h: well.h,
    cell,
    gap: gridGap,
    pitch,
    right: well.x + well.w,
    bottom: well.y + well.h,
  };

  const tray = rect(x, frame.y + board + gap, board, trayH);
  const slotGap = compact ? 6 : 8;
  const slotW = (board - slotGap * 2) / 3;
  const slots = [0, 1, 2].map((i) => rect(tray.x + i * (slotW + slotGap), tray.y, slotW, trayH));
  const hint = rect(x, tray.y + trayH + 4, board, hintH);

  return {
    width: screenW,
    height: screenH,
    safeTop,
    safeBottom,
    compact,
    x,
    contentW: board,
    board,
    framePad,
    topbar,
    soundBtn,
    menuBtn,
    hud,
    scoreCard,
    comboCard,
    modeRow,
    tabClassic,
    tabDaily,
    modeNote,
    frame,
    well,
    grid,
    tray,
    slots,
    hint,
  };
}

/** 棋盘格子左上角（gx/gy 为格子索引，可越界用于拖放高亮） */
export function cellRect(layout, row, col) {
  const g = layout.grid;
  return rect(g.x + col * g.pitch, g.y + row * g.pitch, g.cell, g.cell);
}

/** 画布中心点映射到最近棋盘格，越界钳制到 0..7，与 H5 的 cellAtPoint 一致 */
export function cellAtPoint(layout, x, y) {
  const g = layout.grid;
  return {
    row: clamp(Math.round((y - g.y - g.cell / 2) / g.pitch), 0, 7),
    col: clamp(Math.round((x - g.x - g.cell / 2) / g.pitch), 0, 7),
  };
}

export function pointInBoard(layout, x, y) {
  const g = layout.grid;
  return x >= g.x - 4 && x <= g.right + 4 && y >= g.y - 4 && y <= g.bottom + 4;
}

/** 某块木头在棋盘上的外接尺寸 */
export function pieceBox(layout, shape) {
  const g = layout.grid;
  return {
    w: shape.w * g.cell + (shape.w - 1) * g.gap,
    h: shape.h * g.cell + (shape.h - 1) * g.gap,
  };
}

function centeredSheet(layout, wantedW, wantedH) {
  const margin = layout.compact ? 8 : 12;
  const w = Math.min(layout.width - margin * 2, wantedW);
  const h = Math.min(layout.height - layout.safeTop - layout.safeBottom - 10, wantedH);
  return rect((layout.width - w) / 2, layout.safeTop + (layout.height - layout.safeTop - layout.safeBottom - h) / 2, w, h);
}

export function computeMenuLayout(layout) {
  const compact = layout.compact;
  const sheet = centeredSheet(layout, 382, compact ? 426 : 462);
  const x = sheet.x + 16;
  const w = sheet.w - 32;
  const close = rect(sheet.x + sheet.w - 42, sheet.y + 9, 32, 32);
  const descY = sheet.y + (compact ? 56 : 64);
  const statsY = sheet.y + (compact ? 72 : 82);
  const statW = w / 4;
  const stats = [0, 1, 2, 3].map((i) => rect(x + i * statW, statsY, statW, compact ? 42 : 46));
  const toneTitleY = statsY + (compact ? 52 : 56);
  const toneY = toneTitleY + (compact ? 17 : 20);
  const toneH = compact ? 36 : 42;
  const toneGap = 6;
  const toneW = (w - toneGap * 4) / 5;
  const tones = [0, 1, 2, 3, 4].map((i) => rect(x + i * (toneW + toneGap), toneY, toneW, toneH));
  const toggleY = toneY + toneH + (compact ? 6 : 8);
  const toggleH = compact ? 30 : 34;
  const toggles = [0, 1, 2, 3].map((i) => rect(x, toggleY + i * toggleH, w, toggleH));
  const actionsY = toggleY + toggleH * 4 + 8;
  const actionH = compact ? 36 : 40;
  const actionGap = 8;
  const actionW = (w - actionGap) / 2;
  const howto = rect(x, actionsY, actionW, actionH);
  const restart = rect(x + actionW + actionGap, actionsY, actionW, actionH);
  return {
    sheet,
    close,
    descY,
    stats,
    toneTitleY,
    toneY,
    tones,
    toggles,
    toggleY,
    toggleH,
    howto,
    restart,
    footerY: sheet.y + sheet.h - 14,
  };
}

const HOWTO_PAGES = [
  {
    title: '拖一块木头到棋盘',
    lines: [
      '按住木块，它会抬到手指上方约 1.4 格；松手只吸附到最近格子，容错范围是半个格子。',
      '压到已有木块或附近放不下，木头会回到托盘。一次给三块，不能旋转；也可以先点木块，再点棋盘落子。',
    ],
  },
  {
    title: '填满整行或整列，木头就碎了',
    lines: [
      '同时填满的行和列会一起消除，木屑会替你庆祝。',
      '消线后若整盘只剩不超过 7 格木块，会触发「清风收尾」直接清空并按清屏计算（冷却 9 步）。',
    ],
  },
  {
    title: '每一步都消线，连击就会涨',
    lines: [
      '连击越高，消线奖励翻得越快；哪一步没消线，连击就回到 0。',
      '放下一格 +1；同时消 1 / 2 / 3 / 4 条线奖励 10 / 30 / 60 / 100，再乘当前连击。',
      '首次消线「开门红」额外 +50。整盘清空按 64 格基础分计算，并随机更换木色。',
    ],
  },
  {
    title: '形状更丰富，也保证能消线',
    lines: [
      '开局随机铺上 2–4 组木块（约 6–10 格），难度系数和手牌也随机。',
      '30 种积木：横竖直条、2×2、3×3、2×3、3×2，以及拐角、L/J、T、S/Z；不发单格和两格。',
      '每次补牌都保证存在一种摆法能消掉至少一行/列；找不到时，会先「清风整理」移走少量挡路木块再发牌。',
    ],
  },
];

export function howtoPageCount() {
  return HOWTO_PAGES.length;
}

export function howtoPage(index) {
  return HOWTO_PAGES[clamp(index, 0, HOWTO_PAGES.length - 1)];
}

export function computeHowtoLayout(layout, pageIndex = 0) {
  const sheet = centeredSheet(layout, 394, layout.compact ? 482 : 512);
  const close = rect(sheet.x + sheet.w - 42, sheet.y + 9, 32, 32);
  const btnY = sheet.y + sheet.h - (layout.compact ? 48 : 54);
  const btnH = layout.compact ? 36 : 40;
  const gap = 8;
  const padX = 16;
  const innerW = sheet.w - padX * 2;
  const hasPrev = pageIndex > 0;
  const prevW = hasPrev ? Math.min(92, innerW * 0.3) : 0;
  const nextW = innerW - prevW - (hasPrev ? gap : 0);
  const next = rect(sheet.x + padX + (hasPrev ? prevW + gap : 0), btnY, nextW, btnH);
  const prev = hasPrev ? rect(sheet.x + padX, btnY, prevW, btnH) : null;
  const body = rect(sheet.x + padX, sheet.y + (layout.compact ? 70 : 78), innerW, btnY - (sheet.y + 70) - 8);
  return { sheet, close, next, prev, body };
}

export function computeMenuSheetLayout(layout) {
  return computeMenuLayout(layout);
}

export function computeResultLayout(layout) {
  const compact = layout.compact;
  const sheet = centeredSheet(layout, 356, compact ? 392 : 426);
  const padX = 20;
  const innerX = sheet.x + padX;
  const innerW = sheet.w - padX * 2;
  const btnH = compact ? 40 : 44;
  const shareH = compact ? 30 : 32;
  const actionsY = sheet.y + sheet.h - (btnH * 2 + 8 + 8 + shareH + 8);
  const again = rect(innerX, actionsY, innerW, btnH);
  const menu = rect(innerX, again.y + btnH + 8, innerW, btnH);
  const share = rect(sheet.x + (sheet.w - 150) / 2, menu.y + menu.h + 8, 150, shareH);
  const statsY = actionsY - (compact ? 46 : 52);
  return {
    sheet,
    innerX,
    innerW,
    statsY,
    again,
    menu,
    share,
    medalY: sheet.y + (compact ? 42 : 46),
    eyebrowY: sheet.y + (compact ? 78 : 82),
    titleY: sheet.y + (compact ? 98 : 104),
    scoreY: sheet.y + (compact ? 140 : 150),
    subY: sheet.y + (compact ? 170 : 181),
    quoteY: statsY - (compact ? 20 : 22),
  };
}

export function computeConfirmLayout(layout) {
  const sheet = centeredSheet(layout, 318, 184);
  const padX = 18;
  const innerW = sheet.w - padX * 2;
  const gap = 10;
  const btnW = (innerW - gap) / 2;
  const btnY = sheet.y + sheet.h - 58;
  return {
    sheet,
    cancel: rect(sheet.x + padX, btnY, btnW, 40),
    ok: rect(sheet.x + padX + btnW + gap, btnY, btnW, 40),
  };
}
