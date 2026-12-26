import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PARITY_TARGET_MOVES, parityMatches, runLevelProbe, runParityProbe } from '../src/game/parity.js';

const fixture = JSON.parse(readFileSync(new URL('../src/game/parity-fixture.json', import.meta.url), 'utf8'));

test('共享内核在 Node 端复现冻结基线：经典走真实多步并完成快照往返', () => {
  const result = runParityProbe();
  assert.equal(parityMatches(result, fixture), true);
  assert.equal(result.classic.restoredMatches, true);
  assert.ok(result.classic.steps > 20, '对拍不能只有开局摘要');
  assert.ok(result.classic.steps <= PARITY_TARGET_MOVES);
  assert.ok(result.classic.lines > 0, '对拍应覆盖消线');
  assert.ok(result.classic.refills > 0, '对拍应覆盖补牌');
});

test('基线比较是严格的：篡改任一摘要字段都会失败', () => {
  const result = runParityProbe();
  const mutated = { ...result, classic: { ...result.classic, score: result.classic.score + 1 } };
  assert.equal(parityMatches(mutated, fixture), false);
  const mutatedPieces = { ...result, classic: { ...result.classic, initialPieces: [...result.classic.initialPieces, 'h3'] } };
  assert.equal(parityMatches(mutatedPieces, fixture), false);
});

test('全部 12 关参考解共享内核可通关，且均为 3 星基线', () => {
  const levelResults = runLevelProbe();
  assert.equal(levelResults.length, 12);
  for (const item of levelResults) {
    assert.equal(item.won, true, `${item.id} 未通关`);
    assert.equal(item.stars, 3, `${item.id} 星级不应与冻结参考解不同`);
    assert.ok(item.moves > 0);
  }
});
