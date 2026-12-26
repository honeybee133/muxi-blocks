/**
 * 触摸拖放几何：把手指位置换算为幽灵块位置与吸附目标。
 * 规则（半格容错、压到占用格不跳位）完全交给共享 core 的 findNearestPlacement。
 */
import { findNearestPlacement } from '../../../game/src/core/engine.js';
import { tapOrigin } from './layout.js';

/** 触屏拿起时，整块木头的底边与手指保持 1.4 个棋盘行距。 */
export const TOUCH_PICKUP_GAP_CELLS = 1.4;
/** 触摸移动超过 3 逻辑像素才从“轻点候选”进入正式拖动。 */
export const DRAG_THRESHOLD_PX = 3;

/**
 * @param {object} layout computeLayout 的结果
 * @param {number[]} board 当前棋盘
 * @param {object} shape 形状对象
 * @param {number} fingerX 手指逻辑 x
 * @param {number} fingerY 手指逻辑 y
 */
export function computeTouchDrag(layout, board, shape, fingerX, fingerY) {
  const pitch = layout.grid.pitch;
  const ghostW = shape.w * pitch;
  const ghostH = shape.h * pitch;
  const ghostLeft = fingerX - ghostW / 2;
  const ghostTop = fingerY - TOUCH_PICKUP_GAP_CELLS * pitch - ghostH;
  const desiredCol = (ghostLeft - layout.grid.x) / pitch;
  const desiredRow = (ghostTop - layout.grid.y) / pitch;
  const target = findNearestPlacement(board, shape, desiredRow, desiredCol);
  return {
    ghostLeft,
    ghostTop,
    ghostW,
    ghostH,
    desiredRow,
    desiredCol,
    target: target ? { row: target.row, col: target.col } : null,
  };
}

/** 纯几何的选中后点棋盘：返回引擎可接受的整格左上角（可能不合法）。 */
export function computeTapTarget(layout, x, y, shape) {
  const hit = cellAt(layout, x, y);
  if (!hit.inside) return null;
  return tapOrigin(shape, hit.row, hit.col);
}

function cellAt(layout, x, y) {
  const { grid } = layout;
  const right = grid.x + grid.size;
  const bottom = grid.y + grid.size;
  const inside = x >= grid.x - 4 && x <= right + 4 && y >= grid.y - 4 && y <= bottom + 4;
  const col = Math.max(0, Math.min(7, Math.floor((x - grid.x) / grid.pitch)));
  const row = Math.max(0, Math.min(7, Math.floor((y - grid.y) / grid.pitch)));
  return { row, col, inside };
}
