/**
 * 纯布局与命中几何：不依赖 wx、Canvas 或 DOM，可在 Node 中直接测试。
 * 所有坐标均为小游戏逻辑像素（与触摸事件的 clientX/clientY 同一坐标系）。
 */

export const GRID_SIZE = 8;
export const DIAG_ACTION_IDS = Object.freeze(['audio', 'haptics', 'share', 'copy']);
export const NAV_TABS = Object.freeze(['classic', 'levels', 'diag']);
export const SETTINGS_IDS = Object.freeze(['sfx', 'ambience', 'haptics', 'reduceMotion']);
export const SETTINGS_ROW_IDS = Object.freeze([...SETTINGS_IDS, 'tone']);

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * 竖屏主界面：品牌 → 计分 → 棋盘 → 托盘 → 提示 → 底部页签。
 * 棋盘同时受宽度和剩余高度约束；底部页签尽量贴近安全区底部。
 */
export function computeLayout({ width, height, safeTop = 0, safeBottom = 0 }) {
  const margin = clamp(Math.round(width * 0.042), 12, 20);
  const contentW = width - margin * 2;

  const header = { x: margin, y: safeTop + 8, w: contentW, h: 34 };
  const menuButton = { x: header.x + contentW - 62, y: header.y + 2, w: 62, h: 30 };
  const helpButton = { x: menuButton.x - 64, y: menuButton.y, w: 58, h: 30 };
  const hudY = header.y + header.h + 8;
  const hudH = Math.round(clamp(height * 0.084, 58, 76));
  const hud = { x: margin, y: hudY, w: contentW, h: hudH };

  const trayH = Math.round(clamp(height * 0.122, 72, 106));
  const hintH = 28;
  const navH = 42;
  const hudToBoard = 12;
  const boardToTray = 10;
  const trayToHint = 4;
  const hintToNav = 4;
  const navToBottom = 6;

  const available =
    height -
    safeBottom -
    (hudY + hudH) -
    hudToBoard -
    trayH -
    boardToTray -
    hintH -
    trayToHint -
    hintToNav -
    navH -
    navToBottom;

  const boardSize = Math.max(160, Math.floor(Math.min(contentW, 420, available)));
  const boardX = Math.round((width - boardSize) / 2);
  const boardY = hudY + hudH + hudToBoard;
  const board = { x: boardX, y: boardY, w: boardSize, h: boardSize };

  const pad = Math.max(5, Math.round(boardSize * 0.034));
  const gridSize = boardSize - pad * 2;
  const grid = { x: boardX + pad, y: boardY + pad, size: gridSize, pitch: gridSize / GRID_SIZE };

  const tray = { x: boardX, y: boardY + boardSize + boardToTray, w: boardSize, h: trayH };
  const hint = { x: margin, y: tray.y + trayH + trayToHint, w: contentW, h: hintH };
  const naturalNavY = hint.y + hintH + hintToNav;
  const bottomNavY = height - safeBottom - navH - navToBottom;
  const nav = { x: margin, y: Math.max(naturalNavY, bottomNavY), w: contentW, h: navH };

  return {
    width,
    height,
    margin,
    safeTop,
    safeBottom,
    header,
    menuButton,
    helpButton,
    hud,
    board,
    grid,
    tray,
    hint,
    nav,
  };
}

export function tabRects(nav) {
  const gap = 8;
  const width = (nav.w - gap * (NAV_TABS.length - 1)) / NAV_TABS.length;
  return NAV_TABS.map((id, index) => ({
    id,
    x: nav.x + index * (width + gap),
    y: nav.y,
    w: width,
    h: nav.h,
  }));
}

export function slotRects(tray) {
  const gap = Math.max(6, Math.round(tray.h * 0.085));
  const width = (tray.w - gap * 2) / 3;
  return [0, 1, 2].map((index) => ({
    index,
    x: tray.x + index * (width + gap),
    y: tray.y,
    w: width,
    h: tray.h,
  }));
}

/** 形状在托盘槽内的尺寸与居中位置。 */
export function shapeBoxInSlot(shape, slot) {
  const padX = Math.max(8, slot.w * 0.11);
  const padY = Math.max(7, slot.h * 0.12);
  const cell = Math.max(2, Math.min((slot.w - padX * 2) / shape.w, (slot.h - padY * 2) / shape.h));
  const gap = Math.max(1, cell * 0.07);
  const w = shape.w * cell + (shape.w - 1) * gap;
  const h = shape.h * cell + (shape.h - 1) * gap;
  return {
    x: slot.x + (slot.w - w) / 2,
    y: slot.y + (slot.h - h) / 2,
    w,
    h,
    cell,
    gap,
  };
}

/** 棋盘单个格子的可见木块区域（四周留出格槽缝）。 */
export function cellBox(layout, row, col) {
  const pitch = layout.grid.pitch;
  const gap = clamp(pitch * 0.075, 1.4, 3.2);
  return {
    x: layout.grid.x + col * pitch + gap / 2,
    y: layout.grid.y + row * pitch + gap / 2,
    w: pitch - gap,
    h: pitch - gap,
  };
}

export function cellCenter(layout, row, col) {
  return {
    x: layout.grid.x + (col + 0.5) * layout.grid.pitch,
    y: layout.grid.y + (row + 0.5) * layout.grid.pitch,
  };
}

export function pointInRect(point, rect) {
  return point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y && point.y <= rect.y + rect.h;
}

/** 棋盘触摸位置 → 最近的格（边缘外 4 逻辑像素仍算棋盘内）。 */
export function cellAtPoint(layout, x, y) {
  const { grid } = layout;
  const right = grid.x + grid.size;
  const bottom = grid.y + grid.size;
  const inside = x >= grid.x - 4 && x <= right + 4 && y >= grid.y - 4 && y <= bottom + 4;
  const col = clamp(Math.floor((x - grid.x) / grid.pitch), 0, GRID_SIZE - 1);
  const row = clamp(Math.floor((y - grid.y) / grid.pitch), 0, GRID_SIZE - 1);
  return { row, col, inside };
}

/**
 * 点选模式的重心落点：以点击格为重心，贴边时夹回棋盘内；
 * 不合法时不在这里改投相邻位置，由调用方明确拒绝。
 */
export function tapOrigin(shape, row, col) {
  return {
    row: clamp(row - Math.floor((shape.h - 1) / 2), 0, GRID_SIZE - shape.h),
    col: clamp(col - Math.floor((shape.w - 1) / 2), 0, GRID_SIZE - shape.w),
  };
}

/** 诊断页动作区：四个等宽按钮，位于页签上方。 */
export function diagActionRects(layout) {
  const x = layout.hud.x;
  const totalW = layout.hud.w;
  const gap = Math.max(4, Math.round(totalW * 0.016));
  const width = (totalW - gap * (DIAG_ACTION_IDS.length - 1)) / DIAG_ACTION_IDS.length;
  const h = 38;
  const y = layout.nav.y - 10 - h;
  return DIAG_ACTION_IDS.map((id, index) => ({
    id,
    x: x + index * (width + gap),
    y,
    w: width,
    h,
  }));
}

/** 结束遮罩正中的结算卡与唯一主按钮。 */
export function gameOverLayout(layout) {
  const w = Math.min(layout.width - 40, 336);
  const h = Math.min(360, Math.max(300, layout.height * 0.42));
  const panel = { x: (layout.width - w) / 2, y: (layout.height - h) / 2, w, h };
  const button = { x: panel.x + 26, y: panel.y + panel.h - 68, w: panel.w - 52, h: 46 };
  const settingsButton = { x: panel.x + panel.w / 2 - 78, y: button.y - 42, w: 156, h: 36 };
  return { panel, button, settingsButton };
}

/** 设置菜单：4 个可点击开关行 + 重新开始 + 完成。 */
export function settingsLayout(layout) {
  const w = Math.min(layout.width - 32, 344);
  const h = Math.min(layout.height - 44, 430);
  const panel = { x: (layout.width - w) / 2, y: (layout.height - h) / 2, w, h };
  const rowStart = panel.y + 66;
  const rowStep = 46;
  const rows = SETTINGS_ROW_IDS.map((id, index) => ({
    id,
    x: panel.x + 18,
    y: rowStart + index * rowStep,
    w: panel.w - 36,
    h: 40,
  }));
  const close = { x: panel.x + 24, y: panel.y + panel.h - 62, w: panel.w - 48, h: 44 };
  const bw = (panel.w - 48 - 8) / 2;
  const restart = { x: panel.x + 24, y: close.y - 48, w: bw, h: 36 };
  const help = { x: restart.x + bw + 8, y: restart.y, w: bw, h: 36 };
  return { panel, rows, restart, help, close };
}

/** 首次教学 / 玩法说明卡：三页，上一步、跳过 / 关闭、主按钮。 */
export function howtoLayout(layout) {
  const w = Math.min(layout.width - 32, 344);
  const h = Math.min(layout.height - 44, 470);
  const panel = { x: (layout.width - w) / 2, y: (layout.height - h) / 2, w, h };
  const primary = { x: panel.x + 24, y: panel.y + panel.h - 68, w: panel.w - 48, h: 46 };
  const prev = { x: panel.x + 24, y: primary.y - 40, w: 100, h: 34 };
  const skip = { x: panel.x + panel.w - 24 - 100, y: prev.y, w: 100, h: 34 };
  return { panel, primary, prev, skip };
}

/** 重新开始二次确认。 */
export function confirmLayout(layout) {
  const w = Math.min(layout.width - 44, 322);
  const h = 212;
  const panel = { x: (layout.width - w) / 2, y: (layout.height - h) / 2, w, h };
  const gap = 10;
  const bw = (panel.w - 40 - gap) / 2;
  const cancel = { x: panel.x + 20, y: panel.y + panel.h - 62, w: bw, h: 44 };
  const confirm = { x: cancel.x + bw + gap, y: cancel.y, w: bw, h: 44 };
  return { panel, cancel, confirm };
}

/** 闯关选关：两章各 6 关，2 列 × 3 行；返回每关卡片命中区。 */
export function levelSelectLayout(layout, levels = []) {
  const w = Math.min(layout.width - 24, 390);
  const x = (layout.width - w) / 2;
  const top = layout.header.y + layout.header.h + 26;
  const gap = 8;
  const cardW = (w - gap) / 2;
  const cardH = 46;
  const rowGap = 6;
  const chapters = [];
  const chaptersList = [...new Set(levels.map((level) => level.chapter))];
  let y = top;
  for (const chapter of chaptersList) {
    const items = levels.filter((level) => level.chapter === chapter);
    const header = { x, y, w, h: 20 };
    const cards = [];
    let cy = y + 24;
    for (let row = 0; row * 2 < items.length; row += 1) {
      for (let col = 0; col < 2; col += 1) {
        const level = items[row * 2 + col];
        if (!level) continue;
        cards.push({ id: level.id, x: x + col * (cardW + gap), y: cy, w: cardW, h: cardH });
      }
      cy += cardH + rowGap;
    }
    chapters.push({ chapter, header, cards });
    y = cy + 4;
  }
  return { x, y: top, w, chapters, cards: chapters.flatMap((item) => item.cards), height: y - top };
}

/** 闯关结算：星级、得分、主按钮（下一关/重试）+ 次按钮（重玩、选关、返回经典）。 */
export function levelResultLayout(layout, { won = false, hasNext = false } = {}) {
  const w = Math.min(layout.width - 32, 340);
  const h = Math.min(layout.height - 44, 364);
  const panel = { x: (layout.width - w) / 2, y: (layout.height - h) / 2, w, h };
  const primaryId = won && hasNext ? 'next' : won ? 'retry' : 'retry';
  const primary = { id: primaryId, x: panel.x + 24, y: panel.y + panel.h - 64, w: panel.w - 48, h: 46 };
  const ids = won && hasNext ? ['retry', 'select', 'classic'] : won ? ['retry', 'classic'] : ['select', 'classic'];
  const gap = 6;
  const bw = (panel.w - 48 - gap * (ids.length - 1)) / ids.length;
  const secondary = ids.map((id, index) => ({
    id,
    x: panel.x + 24 + index * (bw + gap),
    y: primary.y - 46,
    w: bw,
    h: 38,
  }));
  return { panel, primary, secondary };
}
