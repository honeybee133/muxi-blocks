import test from 'node:test';
import assert from 'node:assert/strict';
import { ENDING_FADE_MS, ENDING_PANEL_DELAY_MS, endingKindFor } from '../../game/src/core/ending-rules.js';
import { NO_SPACE_GRACE_MS, endingTimingFor } from '../src/game/ending-timing.js';

test('同步共享终局节奏：无空间观察窗 1.5 秒 + 3 秒渐暗 / 结算；减少动态不缩短看清盘面的 3 秒', () => {
  assert.equal(NO_SPACE_GRACE_MS, 1500);
  for (const reduced of [false, true]) {
    const t = endingTimingFor('no-space', reduced);
    assert.deepEqual(t, { kind: 'no-space', graceMs: 1500, fadeMs: ENDING_FADE_MS['no-space'], panelDelayMs: ENDING_PANEL_DELAY_MS['no-space'] });
    assert.equal(t.fadeMs, 3000);
    assert.equal(t.panelDelayMs, 3000);
  }
});

test('步数终局：正常约 0.58 秒渐暗 / 600ms 结算；减少动态短过渡 120ms 并即时暗幕', () => {
  assert.deepEqual(endingTimingFor('moves', false), { kind: 'moves', graceMs: 0, fadeMs: 580, panelDelayMs: 600 });
  assert.deepEqual(endingTimingFor('moves', true), { kind: 'moves', graceMs: 0, fadeMs: 1, panelDelayMs: 120 });
});

test('终局原因只由共享 endingKindFor 决定：通关为 null、无落点/步数映射正确', () => {
  const remainingBlocked = { pieces: ['h3'], hasAnyMove: () => false };
  assert.equal(endingKindFor(remainingBlocked, { gameOver: true, failed: false }), 'no-space');
  assert.equal(endingKindFor(remainingBlocked, { gameOver: true, failed: true }), 'no-space');
  const remainingMovable = { pieces: ['h3'], hasAnyMove: () => true };
  assert.equal(endingKindFor(remainingMovable, { gameOver: true, failed: true }), 'moves');
  assert.equal(endingKindFor({ pieces: [], hasAnyMove: () => false }, { gameOver: true, failed: true }), 'moves');
  assert.equal(endingKindFor(remainingBlocked, { won: true, gameOver: true }), null);
  assert.equal(endingKindFor(remainingBlocked, { gameOver: false }), null);
});
