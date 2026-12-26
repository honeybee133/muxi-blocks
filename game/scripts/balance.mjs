#!/usr/bin/env node
/**
 * 平衡性模拟：让一个只看当前一步的贪心机器人用同一套规则引擎打 N 局，
 * 观察单局长度、得分、消线和连击分布。
 *
 * 用法：node scripts/balance.mjs [局数=200]
 */
import {
  GameEngine,
  SHAPE_BY_ID,
  DIFFICULTY_TIERS,
  difficultyTierForScore,
  chainTrayIsPlayable,
  trayOrderProfile,
} from '../src/core/engine.js';

const GAMES = Math.max(1, Number(process.argv[2]) || 200);

function allMoves(eng) {
  const moves = [];
  eng.pieces.forEach((id, idx) => {
    if (!id) return;
    for (const p of eng.allPlacements(id)) moves.push({ idx, row: p.row, col: p.col, shape: SHAPE_BY_ID[id] });
  });
  return moves;
}

/** 一步启发式：优先当前得分/消线/连击/后续可放性，并避免把棋盘塞得太满 */
function chooseMove(eng) {
  let best = null;
  let bestScore = -Infinity;
  for (const m of allMoves(eng)) {
    const copy = GameEngine.fromJSON(eng.toJSON());
    const res = copy.place(m.idx, m.row, m.col);
    if (!res) continue;
    const filled = copy.board.filter(Boolean).length;
    let remainingFit = 0;
    for (const id of copy.pieces) if (id && copy.hasPlacement(id)) remainingFit += 1;
    const value =
      res.gain * 1.2 + res.lines * 28 + res.comboAfter * 9 - filled * 0.9 + remainingFit * 4 + (res.trayRefilled ? 3 : 0);
    if (value > bestScore) {
      bestScore = value;
      best = { idx: m.idx, row: m.row, col: m.col };
    }
  }
  return best;
}

const runs = [];
const easyIds = new Set(['h3', 'v3', 'h4', 'v4', 'sq2']);
const awkwardIds = new Set([
  'l4-a', 'l4-b', 'l4-c', 'l4-d', 'l4-e', 'l4-f', 'l4-g', 'l4-h',
  't-up', 't-down', 't-left', 't-right', 's-h', 'z-h', 's-v', 'z-v',
]);
const tierStats = DIFFICULTY_TIERS.map((tier) => ({
  at: tier.at,
  name: tier.name,
  trays: 0,
  chainTrays: 0,
  chainImmediateDead: 0,
  chainSafeSlots: 0,
  chainWrongDeadMoves: 0,
  moves: 0,
  clears: 0,
  sweeps: 0,
  easy: 0,
  awkward: 0,
  large: 0,
  placed: 0,
}));
const reached = DIFFICULTY_TIERS.map(() => 0);
let invalidChainTrays = 0;
function recordTray(eng, tier) {
  const stat = tierStats[tier];
  stat.trays += 1;
  if (eng.lastTrayKind === 'chain') {
    stat.chainTrays += 1;
    if (!chainTrayIsPlayable(eng.board, eng.pieces)) invalidChainTrays += 1;
    const profile = trayOrderProfile(eng.board, eng.pieces);
    stat.chainImmediateDead += profile.immediateDead;
    stat.chainSafeSlots += profile.safeSlots;
    stat.chainWrongDeadMoves += profile.wrongDeadMoves;
  }
}
const buckets = [
  { label: '前 12 手', moves: 0, clears: 0 },
  { label: '12–23 手', moves: 0, clears: 0 },
  { label: '24 手后', moves: 0, clears: 0 },
];
for (let seed = 1; seed <= GAMES; seed += 1) {
  const eng = new GameEngine({ seed });
  let guard = 0;
  let fullClears = 0;
  let sweeps = 0;
  let rescues = 0;
  let rescueCells = 0;
  recordTray(eng, eng.difficultyTier);
  while (!eng.gameOver && guard < 2000) {
    guard += 1;
    const m = chooseMove(eng);
    if (!m) break;
    const before = eng.piecesPlaced;
    const res = eng.place(m.idx, m.row, m.col);
    if (!res) break;
    const stat = tierStats[res.difficultyTierBefore];
    stat.moves += 1;
    if (res.allClear) stat.clears += 1;
    if (res.swept > 0) stat.sweeps += 1;
    stat.placed += 1;
    if (easyIds.has(res.shapeId)) stat.easy += 1;
    else if (awkwardIds.has(res.shapeId)) stat.awkward += 1;
    else if (SHAPE_BY_ID[res.shapeId].area >= 5) stat.large += 1;
    const bucket = before < 12 ? buckets[0] : before < 24 ? buckets[1] : buckets[2];
    bucket.moves += 1;
    if (res.allClear) {
      fullClears += 1;
      bucket.clears += 1;
      if (res.swept > 0) sweeps += 1;
    }
    if (res.rescue) {
      rescues += 1;
      rescueCells += res.rescue.count;
    }
    if (res.trayRefilled) recordTray(eng, res.difficultyTierAfter);
  }
  const finalTier = difficultyTierForScore(eng.score);
  for (let i = 0; i <= finalTier; i += 1) reached[i] += 1;
  runs.push({
    seed,
    score: eng.score,
    pieces: eng.piecesPlaced,
    lines: eng.lines,
    maxCombo: eng.maxCombo,
    fullClears,
    sweeps,
    rescues,
    rescueCells,
    finalTier,
    unfinished: !eng.gameOver,
  });
}

const sorted = [...runs].sort((a, b) => a.score - b.score);
const quantile = (p) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
const avg = (key) => Math.round(runs.reduce((sum, r) => sum + r[key], 0) / runs.length);

console.log(`木息方块 · 贪心机器人 ${GAMES} 局模拟`);
console.log(`得分  最小 ${quantile(0).score} / P25 ${quantile(0.25).score} / 中位 ${quantile(0.5).score} / P75 ${quantile(0.75).score} / P90 ${quantile(0.9).score} / 最高 ${quantile(1).score}`);
console.log(`平均  得分 ${avg('score')} · 落子 ${avg('pieces')} 块 · 消线 ${avg('lines')} 条 · 最高连击 ${avg('maxCombo')}`);
const clearRate = (b) => (b.moves ? ((b.clears / b.moves) * 100).toFixed(1) : '0.0');
console.log(
  `清屏  平均 ${(runs.reduce((sum, r) => sum + r.fullClears, 0) / runs.length).toFixed(2)} 次/局 · 清屏率 ` +
    buckets.map((b) => `${b.label} ${clearRate(b)}%（${b.clears}/${b.moves}）`).join(' · '),
);
console.log(`最长一局  种子 ${quantile(1).seed}：${quantile(1).pieces} 块，${quantile(1).score} 分`);
console.log(
  `清风  清屏收尾 平均 ${(runs.reduce((sum, r) => sum + r.sweeps, 0) / GAMES).toFixed(2)} 次/局 · ` +
    `清风整理 平均 ${(runs.reduce((sum, r) => sum + r.rescues, 0) / GAMES).toFixed(2)} 次/局` +
    `（移走 ${(runs.reduce((sum, r) => sum + r.rescueCells, 0) / GAMES).toFixed(2)} 格/局）· ` +
    `有清屏的对局 ${runs.filter((r) => r.fullClears > 0).length}/${GAMES} · ` +
    `达 2000 步上限未结束 ${runs.filter((r) => r.unfinished).length}/${GAMES}`,
);
console.log(
  `难度到达  ${DIFFICULTY_TIERS.map((t, i) => `${i + 1}/6(≥${t.at}) ${reached[i]}/${GAMES}`).join(' · ')}`,
);
console.log(`连锁违规  预期整块消除序列校验失败 ${invalidChainTrays} 次`);
for (const [i, stat] of tierStats.entries()) {
  const pct = (n, d) => (d ? `${((n / d) * 100).toFixed(1)}%` : '0.0%');
  const avgChain = (n) => (stat.chainTrays ? (n / stat.chainTrays).toFixed(2) : '0.00');
  console.log(
    `档 ${i + 1}/6(≥${stat.at}) 补牌 ${stat.trays} · 连锁手牌 ${stat.chainTrays}(${pct(stat.chainTrays, stat.trays)}) · ` +
      `连锁均 immediateDead ${avgChain(stat.chainImmediateDead)} / safeSlots ${avgChain(stat.chainSafeSlots)} / wrongDeadMoves ${avgChain(stat.chainWrongDeadMoves)} · ` +
      `落子 ${stat.moves} · 清屏 ${stat.clears} · 收尾 ${stat.sweeps} · ` +
      `形状 简单/刁钻/大块 ${pct(stat.easy, stat.placed)}/${pct(stat.awkward, stat.placed)}/${pct(stat.large, stat.placed)}`,
  );
}
