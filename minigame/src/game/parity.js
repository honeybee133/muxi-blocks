/**
 * 共享内核运行态对拍：用固定种子、固定贪心策略走真实对局，再序列化 / 恢复比对摘要。
 * 同一段代码在 Node 测试和小游戏探针里运行；摘要在 Node 端冻结成 fixture。
 * 它覆盖当前共享内核的 BigInt 掩码构造、落子、消线、补牌、快照往返与清风收尾。
 */
import {
  GameEngine,
  SHAPE_BY_ID,
  fullRowsAndCols,
} from '../../../game/src/core/engine.js';
import { hashSeed } from '../../../game/src/core/rng.js';
import { LEVELS, LEVEL_SOLUTIONS } from '../../../game/src/core/levels.js';
import { LevelEngine } from '../../../game/src/core/level-engine.js';

export const PARITY_SEED = 20261226;
export const PARITY_TARGET_MOVES = 120;

function nowMs() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now();
  return Date.now();
}

function jsonClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function snapshotDigest(snapshot) {
  return hashSeed(JSON.stringify(snapshot));
}

/**
 * 一步贪心：优先立即消线最多的摆法；并列时选择更靠左上、槽位更小的摆法。
 * 只用于产生可复现的长局，不代表玩家策略或平衡性。
 */
export function pickGreedyMove(engine) {
  let best = null;
  for (let slot = 0; slot < engine.pieces.length; slot += 1) {
    const shapeId = engine.pieces[slot];
    if (!shapeId) continue;
    const shape = SHAPE_BY_ID[shapeId];
    for (const { row, col } of engine.allPlacements(shapeId)) {
      const temp = engine.board.slice();
      for (const [dr, dc] of shape.cells) temp[(row + dr) * 8 + (col + dc)] = 1;
      const { rows, cols } = fullRowsAndCols(temp);
      const lines = rows.length + cols.length;
      const key = lines * 1_000_000 - (row * 8 + col) * 100 - slot;
      if (!best || key > best.key) best = { slot, row, col, key };
    }
  }
  return best ? { slot: best.slot, row: best.row, col: best.col } : null;
}

function playClassic(seed, mode) {
  const engine = new GameEngine({ seed, mode });
  const initial = engine.toJSON();
  const stats = {
    seed,
    mode,
    initialDifficulty: engine.difficulty,
    initialPieces: [...engine.pieces],
    initialDigest: snapshotDigest(initial),
    steps: 0,
    score: 0,
    lines: 0,
    maxCombo: 0,
    refills: 0,
    rescues: 0,
    sweeps: 0,
    allClears: 0,
    gameOver: false,
    restoredMatches: false,
    finalDigest: 0,
    elapsedMs: 0,
  };

  while (stats.steps < PARITY_TARGET_MOVES && !engine.gameOver) {
    const move = pickGreedyMove(engine);
    if (!move) break;
    const result = engine.place(move.slot, move.row, move.col);
    if (!result) throw new Error(`贪心对拍出现非法落子: ${JSON.stringify(move)}`);
    stats.steps += 1;
    if (result.lines > 0) stats.lines += result.lines;
    if (result.trayRefilled) stats.refills += 1;
    if (result.rescue) stats.rescues += 1;
    if (result.swept) stats.sweeps += 1;
    if (result.allClear) stats.allClears += 1;
  }

  stats.score = engine.score;
  stats.maxCombo = engine.maxCombo;
  stats.gameOver = engine.gameOver;
  stats.finalDigest = snapshotDigest(engine.toJSON());

  const restored = GameEngine.fromJSON(jsonClone(engine.toJSON()));
  stats.restoredMatches =
    snapshotDigest(restored.toJSON()) === stats.finalDigest &&
    restored.score === engine.score &&
    restored.moves === engine.moves;
  return stats;
}

/** 运行经典对拍：固定种子最多 120 手，覆盖消线 / 补牌 / 收尾（若达到）与快照往返。 */
export function runParityProbe() {
  const startedAt = nowMs();
  const classic = playClassic(PARITY_SEED, 'classic');
  const elapsedMs = Math.max(0, Math.round((nowMs() - startedAt) * 10) / 10);
  return { classic, elapsedMs };
}

const PARITY_KEYS = [
  'seed',
  'mode',
  'initialDifficulty',
  'initialPieces',
  'initialDigest',
  'steps',
  'score',
  'lines',
  'maxCombo',
  'refills',
  'rescues',
  'sweeps',
  'allClears',
  'gameOver',
  'restoredMatches',
  'finalDigest',
];

/** 与 Node 端冻结的 fixture 比较，忽略耗时这种设备相关值。 */
export function parityMatches(result, fixture) {
  if (!result || !fixture) return false;
  for (const key of PARITY_KEYS) {
    const actual = result.classic && result.classic[key];
    const expected = fixture.classic && fixture.classic[key];
    if (Array.isArray(expected)) {
      if (!Array.isArray(actual) || actual.length !== expected.length) return false;
      for (let i = 0; i < expected.length; i += 1) if (actual[i] !== expected[i]) return false;
    } else if (actual !== expected) {
      return false;
    }
  }
  return true;
}

/** 闯关数据与引擎的轻量回归：只跑参考解，不参与小游戏首屏展示。 */
export function runLevelProbe() {
  const results = [];
  for (const level of LEVELS) {
    const engine = new LevelEngine(level.id);
    const solution = LEVEL_SOLUTIONS[level.id];
    let valid = Array.isArray(solution) && solution.length > 0;
    if (valid) {
      for (const [slot, shapeId, row, col] of solution) {
        if (engine.pieces[slot] !== shapeId) {
          valid = false;
          break;
        }
        const placed = engine.place(slot, row, col);
        if (!placed) {
          valid = false;
          break;
        }
      }
    }
    results.push({
      id: level.id,
      won: valid && engine.status === 'won',
      stars: valid ? engine.stars : 0,
      moves: engine.moves,
    });
  }
  return results;
}
