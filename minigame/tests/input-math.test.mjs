import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyBoard, SHAPE_BY_ID } from '../../game/src/core/engine.js';
import { computeLayout } from '../src/game/layout.js';
import {
  DRAG_THRESHOLD_PX,
  TOUCH_PICKUP_GAP_CELLS,
  computeTapTarget,
  computeTouchDrag,
} from '../src/game/input-math.js';

const layout = computeLayout({ width: 393, height: 920, safeTop: 32, safeBottom: 16 });
const pitch = layout.grid.pitch;

function fingerForTopLeft(shape, row, col) {
  return {
    x: layout.grid.x + (col + shape.w / 2) * pitch,
    y: layout.grid.y + (row + shape.h + TOUCH_PICKUP_GAP_CELLS) * pitch,
  };
}

test('触屏拿起：幽灵块水平居中、底边距手指 1.4 行距，并吸附到预期格', () => {
  assert.equal(TOUCH_PICKUP_GAP_CELLS, 1.4);
  assert.equal(DRAG_THRESHOLD_PX, 3);
  const shape = SHAPE_BY_ID.h3;
  const board = emptyBoard();
  const finger = fingerForTopLeft(shape, 2, 3);
  const drag = computeTouchDrag(layout, board, shape, finger.x, finger.y);
  assert.ok(Math.abs(drag.ghostLeft + (shape.w * pitch) / 2 - finger.x) < 1e-9);
  assert.ok(Math.abs(finger.y - (drag.ghostTop + shape.h * pitch) - 1.4 * pitch) < 1e-9);
  assert.deepEqual(drag.target, { row: 2, col: 3 });
  assert.ok(Math.abs(drag.desiredRow - 2) < 1e-9);
  assert.ok(Math.abs(drag.desiredCol - 3) < 1e-9);
});

test('半格容错：偏半格内仍取最近整格；超过半格回退到相邻合法格', () => {
  const shape = SHAPE_BY_ID.h3;
  const board = emptyBoard();
  const finger = fingerForTopLeft(shape, 2, 3);
  const left = computeTouchDrag(layout, board, shape, finger.x - 0.4 * pitch, finger.y - 0.4 * pitch);
  assert.deepEqual(left.target, { row: 2, col: 3 });
  const right = computeTouchDrag(layout, board, shape, finger.x + 0.6 * pitch, finger.y + 0.6 * pitch);
  assert.deepEqual(right.target, { row: 3, col: 4 });
});

test('压到已有木块且半格内无合法位置：不自动跳到相邻空位，返回无目标', () => {
  const shape = SHAPE_BY_ID.h3;
  const board = emptyBoard();
  const occupied = SHAPE_BY_ID.sq2;
  for (const [dr, dc] of occupied.cells) board[(2 + dr) * 8 + dc] = 1;
  // desiredRow=2.4 时，预判整格 2 被占用；向下整格 3 距离 0.6 > 0.5，应无候选，而不是跳位。
  const finger2 = fingerForTopLeft(shape, 2.4, 0);
  const drag2 = computeTouchDrag(layout, board, shape, finger2.x, finger2.y);
  assert.ok(drag2.desiredRow > 2.35 && drag2.desiredRow < 2.45);
  assert.equal(drag2.target, null);
  // 把期望位置继续向下带到 2.7，最近整格变为 3；此时仍被占用，同样不应找别的空位。
  const finger3 = fingerForTopLeft(shape, 2.7, 0);
  const drag3 = computeTouchDrag(layout, board, shape, finger3.x, finger3.y);
  assert.equal(drag3.target, null);
});

test('点棋盘：按点击格重心换算，边缘贴边；棋盘外返回 null', () => {
  const sq2 = SHAPE_BY_ID.sq2;
  const cellCenter = (row, col) => ({
    x: layout.grid.x + (col + 0.5) * pitch,
    y: layout.grid.y + (row + 0.5) * pitch,
  });
  const center = cellCenter(4, 4);
  assert.deepEqual(computeTapTarget(layout, center.x, center.y, sq2), { row: 4, col: 4 });
  const corner = cellCenter(0, 0);
  assert.deepEqual(computeTapTarget(layout, corner.x, corner.y, sq2), { row: 0, col: 0 });
  const edge = cellCenter(7, 7);
  assert.deepEqual(computeTapTarget(layout, edge.x, edge.y, sq2), { row: 6, col: 6 });
  assert.equal(computeTapTarget(layout, layout.grid.x - 20, layout.grid.y - 20, sq2), null);
  const h5 = SHAPE_BY_ID.h5;
  const midEdge = cellCenter(6, 7);
  assert.deepEqual(computeTapTarget(layout, midEdge.x, midEdge.y, h5), { row: 6, col: 3 });
});
