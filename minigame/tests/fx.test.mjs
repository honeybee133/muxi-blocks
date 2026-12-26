import test from 'node:test';
import assert from 'node:assert/strict';
import { computeLayout } from '../src/game/layout.js';
import {
  FxTimeline,
  calloutForResult,
  lockDurationFor,
  nowMs,
} from '../src/game/fx.js';

const layout = computeLayout({ width: 393, height: 871, safeTop: 32, safeBottom: 16 });
const clearedLine = Array.from({ length: 8 }, (_, col) => ({ index: 3 * 8 + col, row: 3, col, tileId: 2 }));

function clearResult(overrides = {}) {
  const lines = overrides.lines ?? 1;
  return {
    lines,
    rows: Array.from({ length: Math.min(lines, 8) }, (_, i) => 3 + i),
    cols: [],
    cleared: clearedLine,
    placedCells: [{ index: 27, row: 3, col: 3 }],
    base: 4,
    bonus: lines > 0 ? (10 * lines * (lines + 1)) / 2 * (overrides.comboAfter ?? 1) : 0,
    openingBonus: 0,
    gain: 14,
    comboAfter: overrides.comboAfter ?? 1,
    comboBefore: 0,
    allClear: false,
    swept: 0,
    trayRefilled: false,
    gameOver: false,
    ...overrides,
  };
}

test('callout 分级与网页版口径一致：清屏 > 开门红 > 多线 > 单线三连 > 无提示', () => {
  const full = calloutForResult(clearResult({ lines: 2, allClear: true, swept: 3, openingBonus: 50, comboAfter: 2 }));
  assert.equal(full.main, '清屏!');
  assert.equal(full.audio, 'big');
  assert.equal(full.tier, 4);
  assert.match(full.sub, /清风收尾/);
  assert.match(full.sub, /开门红 \+50/);
  assert.match(full.sub, /连击 ×2/);

  const opening = calloutForResult(clearResult({ lines: 1, openingBonus: 50 }));
  assert.equal(opening.main, '开门红!');
  assert.equal(opening.audio, 'opening');
  assert.equal(opening.tier, 2);
  assert.equal(opening.opening, true);

  assert.equal(calloutForResult(clearResult({ lines: 4, comboAfter: 1 })).main, '完美!');
  assert.equal(calloutForResult(clearResult({ lines: 4 })).audio, 'big');
  assert.equal(calloutForResult(clearResult({ lines: 3 })).main, '惊艳!');
  assert.equal(calloutForResult(clearResult({ lines: 3 })).audio, 'mid');
  assert.equal(calloutForResult(clearResult({ lines: 2 })).main, '漂亮!');
  assert.equal(calloutForResult(clearResult({ lines: 2, comboAfter: 4 })).tone, 'hot');

  const combo = calloutForResult(clearResult({ lines: 1, comboAfter: 3 }));
  assert.equal(combo.main, '连击 ×3');
  assert.equal(combo.audio, 'combo');
  assert.equal(combo.tone, 'silver');
  assert.equal(calloutForResult(clearResult({ lines: 1, comboAfter: 5 })).tier, 3);
  assert.equal(calloutForResult(clearResult({ lines: 1, comboAfter: 2 })), null);
  assert.equal(calloutForResult(clearResult({ lines: 0, bonus: 0 })), null);
});

test('输入锁定时长分级且 reduced 时收短；无消线不锁', () => {
  assert.equal(lockDurationFor(clearResult({ lines: 0, bonus: 0 })), 0);
  assert.equal(lockDurationFor(clearResult({ lines: 1 })), 520);
  assert.equal(lockDurationFor(clearResult({ lines: 2 })), 620);
  assert.equal(lockDurationFor(clearResult({ lines: 3 })), 730);
  assert.equal(lockDurationFor(clearResult({ lines: 4 })), 840);
  assert.equal(lockDurationFor(clearResult({ lines: 1, allClear: true })), 1080);
  assert.equal(lockDurationFor(clearResult({ lines: 1 }), true), 140);
  assert.equal(lockDurationFor(clearResult({ lines: 4, allClear: true }), true), 140);
});

test('单线消除：创建闪线、粒子、飘分、环与屏震；锁在时长后解除且效果自动过期', () => {
  const fx = new FxTimeline({ seed: 7 });
  const started = 1000;
  const info = fx.startClear({ layout, result: clearResult({ lines: 1 }), at: started });
  assert.equal(info.tier, 1);
  assert.equal(info.lockUntil, started + 520);
  assert.equal(fx.isLocked(started + 10), true);
  assert.equal(fx.isLocked(started + 519), true);
  assert.equal(fx.isLocked(started + 520), false);
  assert.ok(fx.effects.some((e) => e.kind === 'flashLine' && e.axis === 'row' && e.index === 3));
  assert.ok(fx.effects.some((e) => e.kind === 'ring'));
  assert.ok(fx.effects.some((e) => e.kind === 'shake'));
  assert.ok(fx.effects.some((e) => e.kind === 'float' && e.style === 'base'));
  assert.ok(info.particles >= 12 && info.particles <= 160, `单线粒子数量异常：${info.particles}`);
  assert.equal(fx.effects.filter((e) => e.kind === 'particle').length, info.particles);
  const particle = fx.effects.find((e) => e.kind === 'particle');
  assert.ok(Number.isFinite(particle.x) && Number.isFinite(particle.y));
  assert.ok(particle.life > 0 && particle.gravity > 0 && particle.size > 0);
  assert.ok(fx.hasActive(started));
  assert.equal(fx.hasActive(started + 2000), false);
  fx.prune(started + 2000);
  assert.equal(fx.effects.length, 0);
});

test('多线 / 连击逐级增强：更多粒子、更大震动、提示大字与额外音效；清屏粒子封顶', () => {
  const fx = new FxTimeline({ seed: 11 });
  const one = fx.startClear({ layout, result: clearResult({ lines: 1 }), at: 0 });
  fx.clear();
  const four = fx.startClear({ layout, result: clearResult({ lines: 4, comboAfter: 4 }), at: 0 });
  fx.clear();
  const fullRes = clearResult({
    lines: 2,
    allClear: true,
    swept: 2,
    comboAfter: 4,
    cleared: Array.from({ length: 64 }, (_, index) => ({ index, row: Math.floor(index / 8), col: index % 8, tileId: 5 })),
  });
  const full = fx.startClear({ layout, result: fullRes, at: 0 });
  assert.ok(four.particles > one.particles);
  assert.equal(full.particles, 220, '清屏粒子应被 220 上限封顶');
  assert.ok(fx.effects.some((e) => e.kind === 'fullFlash'));
  assert.ok(fx.effects.some((e) => e.kind === 'callout' && e.main === '清屏!' && e.fullClear));
  assert.ok(fx.effects.filter((e) => e.kind === 'ring').length >= 2);
  const shake = fx.effects.find((e) => e.kind === 'shake');
  assert.ok(shake.power > 5);
});

test('开门红 / 漂亮 等提示浮字：额外分数与开门红独立飘字，callout 在棋盘上半区', () => {
  const fx = new FxTimeline({ seed: 3 });
  const res = clearResult({ lines: 2, openingBonus: 50, bonus: 60, gain: 114, base: 4 });
  fx.startClear({ layout, result: res, at: 0 });
  const floats = fx.effects.filter((e) => e.kind === 'float');
  assert.ok(floats.some((e) => e.style === 'base' && e.text === '+4'));
  assert.ok(floats.some((e) => e.style === 'bonus' && e.text === '+60'));
  assert.ok(floats.some((e) => e.style === 'opening' && e.text === '开门红 +50'));
  const callout = fx.effects.find((e) => e.kind === 'callout');
  assert.equal(callout.main, '开门红!');
  assert.equal(callout.audio, 'opening');
  assert.ok(callout.y > layout.grid.y && callout.y < layout.grid.y + layout.grid.size * 0.6);
  const base = floats.find((e) => e.style === 'base');
  assert.ok(base.x > layout.board.x && base.x < layout.board.x + layout.board.w);
});

test('无消线只飘基础分、不锁输入；reduced / lite 减少或关闭粒子与屏震', () => {
  const fx = new FxTimeline();
  fx.startPlace({ layout, result: { placedCells: [{ row: 2, col: 4 }], base: 5 }, at: 100 });
  assert.equal(fx.isLocked(100), false);
  assert.equal(fx.effects.length, 1);
  assert.equal(fx.effects[0].kind, 'float');
  assert.equal(fx.effects[0].text, '+5');
  assert.equal(fx.hasActive(100), true);
  assert.equal(fx.hasActive(100 + 700), false);

  const reduced = new FxTimeline({ reduced: true, seed: 5 });
  const infoR = reduced.startClear({ layout, result: clearResult({ lines: 4, comboAfter: 5 }), at: 0 });
  assert.equal(infoR.particles, 0);
  assert.equal(reduced.isLocked(139), true);
  assert.equal(reduced.isLocked(140), false);
  assert.equal(reduced.effects.some((e) => e.kind === 'shake' || e.kind === 'ring' || e.kind === 'particle'), false);
  assert.ok(reduced.effects.some((e) => e.kind === 'flashLine'));
  assert.ok(reduced.effects.some((e) => e.kind === 'callout'));

  const full = new FxTimeline({ seed: 5 });
  const fullInfo = full.startClear({ layout, result: clearResult({ lines: 4, comboAfter: 5 }), at: 0 });
  const lite = new FxTimeline({ quality: 'lite', seed: 5 });
  const liteInfo = lite.startClear({ layout, result: clearResult({ lines: 4, comboAfter: 5 }), at: 0 });
  assert.ok(liteInfo.particles > 0 && liteInfo.particles < fullInfo.particles);
});

test('屏震随时间衰减、确定性可复现；clear 立即收束', () => {
  const fx = new FxTimeline({ seed: 5 });
  const started = 100;
  fx.startClear({ layout, result: clearResult({ lines: 4 }), at: started });
  const early = fx.shakeOffset(started + 20);
  const late = fx.shakeOffset(started + 430);
  assert.ok(early && (Math.abs(early.x) > 0 || Math.abs(early.y) > 0));
  assert.ok(late && Math.hypot(late.x, late.y) < Math.hypot(early.x, early.y));
  assert.equal(fx.shakeOffset(started + 2000), null);

  const twin = new FxTimeline({ seed: 5 });
  twin.startClear({ layout, result: clearResult({ lines: 4 }), at: started });
  assert.deepEqual(twin.shakeOffset(started + 20), early);
  assert.equal(twin.effects.length, fx.effects.length);

  fx.clear();
  assert.equal(fx.effects.length, 0);
  assert.equal(fx.isLocked(started + 1), false);
  assert.equal(fx.hasActive(started + 1), false);
});

test('nowMs 在 Node 返回单调数值；configure 影响后续新演出', () => {
  assert.ok(Number.isFinite(nowMs()));
  const fx = new FxTimeline();
  fx.startClear({ layout, result: clearResult({ lines: 1 }), at: 0 });
  assert.ok(fx.effects.some((e) => e.kind === 'particle'));
  fx.clear();
  fx.configure({ reduced: true, quality: 'lite' });
  const info = fx.startClear({ layout, result: clearResult({ lines: 1 }), at: 0 });
  assert.equal(info.particles, 0);
});
