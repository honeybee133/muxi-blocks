import test from 'node:test';
import assert from 'node:assert/strict';
import { SHAPES } from '../../game/src/core/shapes.js';
import {
  DIAG_ACTION_IDS,
  cellBox,
  cellAtPoint,
  computeLayout,
  diagActionRects,
  gameOverLayout,
  levelResultLayout,
  levelSelectLayout,
  settingsLayout,
  confirmLayout,
  howtoLayout,
  pointInRect,
  shapeBoxInSlot,
  slotRects,
  tabRects,
  tapOrigin,
} from '../src/game/layout.js';

const VIEWPORTS = [
  { name: '小屏 320×568', width: 320, height: 568, safeTop: 20, safeBottom: 0 },
  { name: '主流 Android 360×800', width: 360, height: 800, safeTop: 28, safeBottom: 0 },
  { name: '荣耀常见 393×920', width: 393, height: 920, safeTop: 32, safeBottom: 16 },
  { name: '大屏 Android 412×915', width: 412, height: 915, safeTop: 30, safeBottom: 18 },
  { name: 'iPhone 430×932', width: 430, height: 932, safeTop: 47, safeBottom: 34 },
  { name: '宽屏 768×1024', width: 768, height: 1024, safeTop: 24, safeBottom: 20 },
];

test('常见竖屏尺寸：区块顺序、棋盘正方形与安全区约束', () => {
  for (const viewport of VIEWPORTS) {
    const layout = computeLayout(viewport);
    const { header, hud, board, tray, hint, nav } = layout;
    assert.ok(header.y >= viewport.safeTop, `${viewport.name}: 品牌不应进入安全区上方`);
    assert.ok(board.w === board.h, `${viewport.name}: 棋盘应为正方形`);
    assert.ok(board.x >= 0 && board.x + board.w <= viewport.width + 0.01, `${viewport.name}: 棋盘不应横向溢出`);
    assert.ok(board.w >= 160, `${viewport.name}: 棋盘不应退化成不可玩尺寸`);
    assert.ok(board.y >= hud.y + hud.h, `${viewport.name}: 棋盘不应压住计分卡`);
    assert.ok(tray.y >= board.y + board.h, `${viewport.name}: 托盘不应压住棋盘`);
    assert.ok(hint.y >= tray.y + tray.h, `${viewport.name}: 提示不应压住托盘`);
    assert.ok(nav.y >= hint.y + hint.h, `${viewport.name}: 页签不应压住提示`);
    assert.ok(nav.y + nav.h <= viewport.height - viewport.safeBottom + 0.01, `${viewport.name}: 页签不应进入底部安全区`);
  }
});

test('托盘三槽、只对非空槽构建拖动入口；所有 30 种形状都放得进槽内', () => {
  for (const viewport of VIEWPORTS) {
    const layout = computeLayout(viewport);
    const slots = slotRects(layout.tray);
    assert.equal(slots.length, 3);
    assert.equal(slots[0].x, layout.tray.x);
    assert.ok(Math.abs(slots[2].x + slots[2].w - (layout.tray.x + layout.tray.w)) < 0.01);
    for (const slot of slots) {
      assert.ok(slot.w > 40 && slot.h > 40, `${viewport.name}: 槽位触控目标过小`);
      for (const shape of SHAPES) {
        const box = shapeBoxInSlot(shape, slot);
        assert.ok(box.w <= slot.w + 0.01 && box.h <= slot.h + 0.01, `${viewport.name}/${shape.id}: 形状溢出槽位`);
        assert.ok(box.x >= slot.x - 0.01 && box.x + box.w <= slot.x + slot.w + 0.01);
        assert.ok(box.y >= slot.y - 0.01 && box.y + box.h <= slot.y + slot.h + 0.01);
      }
    }
  }
});

test('棋盘每格都在内框内，八个格心命中正确，边缘外四像素仍命中', () => {
  const layout = computeLayout(VIEWPORTS[2]);
  const { grid } = layout;
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const box = cellBox(layout, row, col);
      assert.ok(box.x >= grid.x - 0.01 && box.x + box.w <= grid.x + grid.size + 0.01);
      assert.ok(box.y >= grid.y - 0.01 && box.y + box.h <= grid.y + grid.size + 0.01);
      const inside = cellAtPoint(layout, box.x + box.w / 2, box.y + box.h / 2);
      assert.deepEqual({ row: inside.row, col: inside.col, inside: inside.inside }, { row, col, inside: true });
    }
  }
  const outside = cellAtPoint(layout, grid.x - 12, grid.y - 12);
  assert.equal(outside.inside, false);
  const edge = cellAtPoint(layout, grid.x + grid.size + 3, grid.y + grid.size + 3);
  assert.deepEqual({ row: edge.row, col: edge.col, inside: edge.inside }, { row: 7, col: 7, inside: true });
});

test('点选重心：居中放置、贴边夹回棋盘内，不越界', () => {
  const h3 = SHAPES.find((shape) => shape.id === 'h3');
  assert.deepEqual(tapOrigin(h3, 4, 4), { row: 4, col: 3 });
  assert.deepEqual(tapOrigin(h3, 0, 0), { row: 0, col: 0 });
  assert.deepEqual(tapOrigin(h3, 7, 7), { row: 7, col: 5 });
  const h5 = SHAPES.find((shape) => shape.id === 'h5');
  assert.deepEqual(tapOrigin(h5, 0, 0), { row: 0, col: 0 });
  assert.deepEqual(tapOrigin(h5, 7, 7), { row: 7, col: 3 });
  const v5 = SHAPES.find((shape) => shape.id === 'v5');
  assert.deepEqual(tapOrigin(v5, 0, 0), { row: 0, col: 0 });
  assert.deepEqual(tapOrigin(v5, 7, 7), { row: 3, col: 7 });
  const sq3 = SHAPES.find((shape) => shape.id === 'sq3');
  assert.deepEqual(tapOrigin(sq3, 4, 4), { row: 3, col: 3 });
});

test('页签、诊断动作区与结算卡都能完整命中且不越界', () => {
  for (const viewport of VIEWPORTS) {
    const layout = computeLayout(viewport);
    const tabs = tabRects(layout.nav);
    assert.deepEqual(tabs.map((tab) => tab.id), ['classic', 'levels', 'diag']);
    for (const tab of tabs) {
      assert.ok(pointInRect({ x: tab.x + tab.w / 2, y: tab.y + tab.h / 2 }, tab));
      assert.ok(tab.x >= 0 && tab.x + tab.w <= layout.width + 0.01);
    }
    const actions = diagActionRects(layout);
    assert.deepEqual(actions.map((item) => item.id), [...DIAG_ACTION_IDS]);
    for (const action of actions) {
      assert.ok(action.y >= layout.hud.y && action.y + action.h <= layout.nav.y);
      assert.ok(action.x >= 0 && action.x + action.w <= layout.width + 0.01);
      assert.ok(action.w >= 60, `${viewport.name}: 诊断按钮过窄`);
    }
    const { panel, button } = gameOverLayout(layout);
    assert.ok(panel.x >= 0 && panel.x + panel.w <= layout.width);
    assert.ok(panel.y >= 0 && panel.y + panel.h <= layout.height);
    assert.ok(button.x >= panel.x && button.x + button.w <= panel.x + panel.w);
    assert.ok(button.y >= panel.y && button.y + button.h <= panel.y + panel.h);
    assert.ok(button.h >= 44, '结算主按钮触控高度应不低于 44');
    const settings = settingsLayout(layout);
    assert.ok(settings.panel.x >= 0 && settings.panel.y >= 0 && settings.panel.x + settings.panel.w <= layout.width && settings.panel.y + settings.panel.h <= layout.height);
    assert.deepEqual(settings.rows.map((row) => row.id), ['sfx', 'ambience', 'haptics', 'reduceMotion', 'tone']);
    for (const row of settings.rows) assert.ok(row.y + row.h <= settings.restart.y);
    assert.ok(settings.help.x >= settings.restart.x + settings.restart.w && settings.help.x + settings.help.w <= settings.panel.x + settings.panel.w);
    assert.equal(settings.help.y, settings.restart.y);
    assert.equal(settings.help.h, settings.restart.h);
    const howto = howtoLayout(layout);
    assert.ok(howto.panel.x >= 0 && howto.panel.y >= 0 && howto.panel.x + howto.panel.w <= layout.width && howto.panel.y + howto.panel.h <= layout.height);
    assert.ok(howto.primary.y >= howto.panel.y + 240 && howto.primary.y + howto.primary.h <= howto.panel.y + howto.panel.h);
    assert.ok(howto.prev.y === howto.skip.y && howto.prev.x + howto.prev.w < howto.skip.x);
    assert.ok(settings.close.y + settings.close.h <= settings.panel.y + settings.panel.h);
    const confirm = confirmLayout(layout);
    assert.equal(confirm.confirm.y, confirm.cancel.y);
    assert.ok(confirm.confirm.x >= confirm.cancel.x + confirm.cancel.w);
    assert.ok(pointInRect({ x: layout.menuButton.x + layout.menuButton.w / 2, y: layout.menuButton.y + layout.menuButton.h / 2 }, layout.menuButton));
    assert.ok(layout.menuButton.x >= layout.header.x && layout.menuButton.x + layout.menuButton.w <= layout.header.x + layout.header.w);
    assert.ok(layout.helpButton.x >= layout.header.x && layout.helpButton.x + layout.helpButton.w < layout.menuButton.x);
    assert.equal(layout.helpButton.y, layout.menuButton.y);
    const LEVELS = Array.from({ length: 12 }, (_, i) => ({ id: `${Math.floor(i / 6) + 1}-${(i % 6) + 1}`, chapter: Math.floor(i / 6) + 1 }));
    const select = levelSelectLayout(layout, LEVELS);
    assert.equal(select.cards.length, 12);
    assert.deepEqual(select.cards.slice(0, 2).map((card) => card.id), ['1-1', '1-2']);
    assert.deepEqual(select.cards.slice(6, 8).map((card) => card.id), ['2-1', '2-2']);
    for (const card of select.cards) {
      assert.ok(card.x >= 0 && card.x + card.w <= layout.width && card.y + card.h <= layout.nav.y, `${viewport.name}: 选关卡片不得压住页签`);
      assert.ok(card.h >= 40);
    }
    for (const state of [{ won: true, hasNext: true }, { won: true, hasNext: false }, { won: false, hasNext: false }]) {
      const result = levelResultLayout(layout, state);
      assert.ok(result.panel.x >= 0 && result.panel.y >= 0 && result.panel.x + result.panel.w <= layout.width && result.panel.y + result.panel.h <= layout.height);
      for (const button of [result.primary, ...result.secondary]) {
        assert.ok(button.x >= result.panel.x && button.x + button.w <= result.panel.x + result.panel.w);
        assert.ok(button.y >= result.panel.y && button.y + button.h <= result.panel.y + result.panel.h);
      }
      assert.ok(result.primary.h >= 44);
    }
  }
});

test('棋盘高度受矮屏约束：320×568 时缩小而不是压住托盘和底部按钮', () => {
  const tall = computeLayout(VIEWPORTS[2]);
  const short = computeLayout(VIEWPORTS[0]);
  assert.ok(short.board.w < tall.board.w);
  assert.ok(short.tray.y > short.board.y + short.board.h);
  assert.ok(short.nav.y + short.nav.h <= 568 + 0.01);
});
