import { describe, it, expect } from 'vitest';
import {
  GameEngine,
  BOARD_SIZE,
  CELL_COUNT,
  SHAPES,
  SHAPE_BY_ID,
  emptyBoard,
  canPlace,
  findPlacements,
  findNearestPlacement,
  SNAP_TOLERANCE_CELLS,
  DIFFICULTY_MIN,
  DIFFICULTY_MAX,
  trayIsPlayable,
  fullRowsAndCols,
  lineBonusFor,
  dailySeedFor,
  OPENING_BONUS,
  SWEEP_CLEAR_MAX,
  SWEEP_COOLDOWN_MOVES,
  DIFFICULTY_TIERS,
  difficultyTierForScore,
  sweepRuleForTier,
  chainTrayIsPlayable,
  trayOrderProfile,
  STAGES,
  shapeUnlockFactor,
  stageIndexFor,
} from '../src/core/engine.js';
import { getShape, LEGACY_SHAPES } from '../src/core/shapes.js';

/** 用字符画构造棋盘：'#' 为已填，'.' 为空 */
function boardFromRows(rows) {
  const board = emptyBoard();
  for (let r = 0; r < BOARD_SIZE; r += 1) {
    for (let c = 0; c < BOARD_SIZE; c += 1) {
      if (rows[r][c] === '#') board[r * BOARD_SIZE + c] = 900 + r * 8 + c;
    }
  }
  return board;
}

/** 棋盘格留空（32 个互不相邻的空格），其余填满：没有完整行列，只有 1×1 能放 */
function checkerboardHolesBoard() {
  const board = new Array(CELL_COUNT).fill(0);
  for (let r = 0; r < BOARD_SIZE; r += 1) {
    for (let c = 0; c < BOARD_SIZE; c += 1) {
      if ((r + c) % 2 === 1) board[r * BOARD_SIZE + c] = 500 + r * 8 + c;
    }
  }
  return board;
}

function engineWith({
  board,
  pieces,
  score = 0,
  combo = 0,
  maxCombo = 0,
  mode = 'classic',
  openingClaimed = true,
  moves = 0,
  lastSweepAt = -999,
  piecesPlaced = 0,
}) {
  const base = new GameEngine({ seed: 12345, mode });
  const snapshot = base.toJSON();
  if (board) snapshot.board = board;
  if (pieces) snapshot.pieces = pieces;
  snapshot.score = score;
  snapshot.combo = combo;
  snapshot.maxCombo = maxCombo;
  snapshot.openingClaimed = openingClaimed;
  snapshot.moves = moves;
  snapshot.lastSweepAt = lastSweepAt;
  snapshot.piecesPlaced = piecesPlaced;
  return GameEngine.fromJSON(snapshot);
}

/** 加入 8 个不消线余块（2×4 矩形），使普通消线不触发 v1.7 的清风收尾（≤7 格） */
function withResidual8(board) {
  const next = [...board];
  let id = 950;
  for (const [r, c] of [[5, 4], [5, 5], [5, 6], [5, 7], [6, 4], [6, 5], [6, 6], [6, 7]]) {
    if (!next[r * BOARD_SIZE + c]) next[r * BOARD_SIZE + c] = id++;
  }
  return next;
}

function boardMaskOf(board) {
  let mask = 0n;
  for (let i = 0; i < board.length; i += 1) {
    if (board[i]) mask |= 1n << BigInt(i);
  }
  return mask;
}

/** 三条各差 3 格（列 5–7）的待消行，可供三块 h3 依次整块消除 */
function chainBoard(rows = [0, 2, 4]) {
  const board = emptyBoard();
  for (const r of rows) {
    for (let c = 0; c < 5; c += 1) board[r * BOARD_SIZE + c] = 700 + r * 8 + c;
  }
  return board;
}

/** 紧凑自然连锁夹具：左上 3×3 空区 + 其余每行每列一个空位，无完整行列 */
function naturalChainBoard() {
  const board = emptyBoard();
  let id = 100;
  for (let r = 0; r < BOARD_SIZE; r += 1) {
    for (let c = 0; c < BOARD_SIZE; c += 1) {
      if (r < 3 && c < 3) continue;
      if (r === c && r >= 3) continue;
      board[r * BOARD_SIZE + c] = id;
      id += 1;
    }
  }
  return board;
}

describe('形状库', () => {
  it('可生成 30 种固定朝向积木：常规 10 种 + 拐角/L/J/T/S/Z 20 种；1/2 格与五格异形仅作兼容', () => {
    const regular = ['h3', 'v3', 'h4', 'v4', 'h5', 'v5', 'sq2', 'sq3', 'rect23', 'rect32'];
    const requested = [
      'l3-a', 'l3-b', 'l3-c', 'l3-d',
      'l4-a', 'l4-b', 'l4-c', 'l4-d', 'l4-e', 'l4-f', 'l4-g', 'l4-h',
      't-up', 't-down', 't-right', 't-left',
      's-h', 'z-h', 's-v', 'z-v',
    ];
    expect(SHAPES).toHaveLength(30);
    expect(SHAPES.every((s) => s.area >= 3)).toBe(true);
    const ids = new Set(SHAPES.map((s) => s.id));
    expect(ids.size).toBe(30);
    expect([...ids].sort()).toEqual([...regular, ...requested].sort());
    for (const s of SHAPES) {
      if (regular.includes(s.id)) {
        // 10 个常规形状都是实心矩形（行数×列数 = 面积）
        expect(s.w * s.h).toBe(s.area);
        const cells = new Set(s.cells.map((c) => c.join(',')));
        for (let r = 0; r < s.h; r += 1) {
          for (let c = 0; c < s.w; c += 1) expect(cells.has(`${r},${c}`)).toBe(true);
        }
      } else {
        // 拐角（4）、L/J（8）、T（4）、S/Z（4）均为带缺角的 3/4 格形状
        expect(requested).toContain(s.id);
        expect([3, 4]).toContain(s.area);
        expect(s.w * s.h).toBeGreaterThan(s.area);
        expect(s.cells.length).toBe(s.area);
      }
    }
    expect(requested.filter((id) => id.startsWith('l3-'))).toHaveLength(4);
    expect(requested.filter((id) => id.startsWith('l4-'))).toHaveLength(8);
    expect(requested.filter((id) => id.startsWith('t-'))).toHaveLength(4);
    expect(requested.filter((id) => /^[sz]-/.test(id))).toHaveLength(4);
    expect(SHAPES.find((s) => s.id === 'l3-a').weight).toBeCloseTo(0.66, 6);
    expect(SHAPES.find((s) => s.id === 'l4-a').weight).toBeCloseTo(0.56, 6);
    expect(SHAPES.find((s) => s.id === 't-up').weight).toBeCloseTo(0.5, 6);
    expect(SHAPES.find((s) => s.id === 's-h').weight).toBeCloseTo(0.46, 6);
    const canonical = new Set(
      SHAPES.map((s) => `${s.w}x${s.h}:${s.cells.map((c) => c.join(',')).join(';')}`),
    );
    expect(canonical.size).toBe(30);
    const legacyIds = LEGACY_SHAPES.map((s) => s.id).sort();
    expect(legacyIds).toEqual(['dot', 'f5', 'h2', 'l5', 'p5', 'u5', 'v2', 'w5', 'x5']);
    for (const id of legacyIds) {
      expect(ids.has(id)).toBe(false);
      expect(SHAPE_BY_ID[id]).toBeTruthy();
    }
    for (const id of ['dot', 'h2', 'v2', 'u5', 'p5', 'f5', 'w5', 'x5', 'l5']) {
      expect(SHAPE_BY_ID[id]).toBeTruthy();
      expect(ids.has(id)).toBe(false);
    }
    expect(SHAPE_BY_ID.dot.area).toBe(1);
    expect(SHAPE_BY_ID.h2.area).toBe(2);
    expect(SHAPE_BY_ID['l3-a'].area).toBe(3);
    expect(SHAPE_BY_ID['l4-a'].area).toBe(4);
    expect(SHAPE_BY_ID['t-up'].area).toBe(4);
    expect(SHAPE_BY_ID['s-h'].area).toBe(4);
    expect(SHAPE_BY_ID.u5.area).toBe(5);
  });

  it('每个形状的坐标已归一化、尺寸正确且四连通', () => {
    for (const s of SHAPES) {
      expect(s.area).toBe(s.cells.length);
      expect(Math.min(...s.cells.map((c) => c[0]))).toBe(0);
      expect(Math.min(...s.cells.map((c) => c[1]))).toBe(0);
      expect(Math.max(...s.cells.map((c) => c[0]))).toBe(s.h - 1);
      expect(Math.max(...s.cells.map((c) => c[1]))).toBe(s.w - 1);
      const keys = new Set(s.cells.map((c) => c.join(',')));
      const start = s.cells[0];
      const seen = new Set([start.join(',')]);
      const queue = [start];
      while (queue.length) {
        const [r, c] = queue.shift();
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const k = `${r + dr},${c + dc}`;
          if (keys.has(k) && !seen.has(k)) {
            seen.add(k);
            queue.push([r + dr, c + dc]);
          }
        }
      }
      expect(seen.size).toBe(s.area);
    }
  });

  it('getShape 对未知 id 抛错', () => {
    expect(() => getShape('nope')).toThrow();
  });
});

describe('基础规则函数', () => {
  it('lineBonusFor 与 10·n(n+1)/2 一致', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(lineBonusFor)).toEqual([0, 10, 30, 60, 100, 150, 210]);
  });

  it('canPlace 检查边界与重叠', () => {
    const board = emptyBoard();
    const h3 = getShape('h3');
    expect(canPlace(board, h3, 0, 5)).toBe(true);
    expect(canPlace(board, h3, 0, 6)).toBe(false);
    expect(canPlace(board, h3, 8, 0)).toBe(false);
    board[0] = 7;
    expect(canPlace(board, h3, 0, 0)).toBe(false);
    expect(canPlace(board, h3, 1, 0)).toBe(true);
  });

  it('findPlacements 在空棋盘上给出 (8-w+1)(8-h+1) 个位置', () => {
    for (const s of SHAPES) {
      expect(findPlacements(emptyBoard(), s)).toHaveLength((9 - s.w) * (9 - s.h));
    }
  });

  it('fullRowsAndCols 同时识别行和列', () => {
    const board = emptyBoard();
    for (let c = 0; c < 8; c += 1) board[3 * 8 + c] = 1;
    for (let r = 0; r < 8; r += 1) board[r * 8 + 5] = 1;
    const { rows, cols, cells } = fullRowsAndCols(board);
    expect(rows).toEqual([3]);
    expect(cols).toEqual([5]);
    expect(cells).toHaveLength(15);
  });
});

describe('落子与得分', () => {
  it('空棋盘放下 2×2：基础分 4、不消线、连击为 0', () => {
    const e = new GameEngine({ seed: 7 });
    const snap = e.toJSON();
    snap.board = emptyBoard();
    snap.pieces = ['sq2', 'dot', 'dot'];
    snap.nextTileId = 1;
    const g = GameEngine.fromJSON(snap);
    const res = g.place(0, 0, 0);
    expect(res).not.toBeNull();
    expect(res.base).toBe(4);
    expect(res.lines).toBe(0);
    expect(res.bonus).toBe(0);
    expect(res.gain).toBe(4);
    expect(res.comboAfter).toBe(0);
    expect(g.score).toBe(4);
    expect(g.board.slice(0, 2)).toEqual([1, 1]);
    expect(g.board[8]).toBe(1);
    expect(g.board[9]).toBe(1);
    expect(g.pieces).toEqual([null, 'dot', 'dot']);
    expect(res.trayRefilled).toBe(false);
    expect(g.gameOver).toBe(false);
  });

  it('非法落子返回 null 且不改变任何状态', () => {
    const e = new GameEngine({ seed: 7 });
    const snap = e.toJSON();
    snap.pieces = ['h5', null, 'dot'];
    const g = GameEngine.fromJSON(snap);
    g.board[2] = 42;
    const before = JSON.stringify(g.toJSON());
    expect(g.place(0, 0, 4)).toBeNull(); // 越界
    expect(g.place(0, 0, 0)).toBeNull(); // 被占用
    expect(g.place(1, 0, 0)).toBeNull(); // 槽位为空
    expect(g.place(2, 8, 0)).toBeNull(); // 越界
    expect(g.place(4, 0, 0)).toBeNull(); // 不存在的槽位
    expect(JSON.stringify(g.toJSON())).toBe(before);
  });

  it('单线消除：+2 基础分 + 10×1 奖励，连击变为 1', () => {
    const board = withResidual8(boardFromRows([
      '..######',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
    ]));
    const g = engineWith({ board, pieces: ['h2', 'dot', 'dot'] });
    const res = g.place(0, 0, 0);
    expect(res.lines).toBe(1);
    expect(res.allClear).toBe(false);
    expect(res.rows).toEqual([0]);
    expect(res.cols).toEqual([]);
    expect(res.base).toBe(2);
    expect(res.lineBonus).toBe(10);
    expect(res.multiplier).toBe(1);
    expect(res.bonus).toBe(10);
    expect(res.gain).toBe(12);
    expect(res.comboAfter).toBe(1);
    expect(g.score).toBe(12);
    expect(g.combo).toBe(1);
    expect(g.lines).toBe(1);
    expect(res.cleared).toHaveLength(8);
    expect(g.board.slice(0, 8).every((v) => v === 0)).toBe(true);
  });

  it('十字双线：一行加一列，奖励 30 并清空 15 格', () => {
    const board = emptyBoard();
    // 行 0 与列 0 除交点 (0,0) 外全部填满
    for (let c = 1; c < 8; c += 1) board[c] = 800 + c;
    for (let r = 1; r < 8; r += 1) board[r * 8] = 800 + r * 8;
    const g = engineWith({ board: withResidual8(board), pieces: ['dot', 'dot', 'dot'] });
    const res = g.place(0, 0, 0);
    expect(res.lines).toBe(2);
    expect(res.allClear).toBe(false);
    expect(res.rows).toEqual([0]);
    expect(res.cols).toEqual([0]);
    expect(res.lineBonus).toBe(30);
    expect(res.bonus).toBe(30);
    expect(res.gain).toBe(31);
    expect(res.comboAfter).toBe(1);
    expect(res.cleared).toHaveLength(15);
    expect(g.board.filter(Boolean)).toHaveLength(8);
  });

  it('一次消四线：2 行 + 2 列，奖励 100', () => {
    const board = emptyBoard();
    // 行 0、1 的列 2..7
    for (let c = 2; c < 8; c += 1) {
      board[0 * 8 + c] = 100 + c;
      board[1 * 8 + c] = 100 + 8 + c;
    }
    // 列 0、1 的行 2..7
    for (let r = 2; r < 8; r += 1) {
      board[r * 8 + 0] = 300 + r * 8;
      board[r * 8 + 1] = 301 + r * 8;
    }
    const g = engineWith({ board: withResidual8(board), pieces: ['sq2', 'dot', 'dot'] });
    const res = g.place(0, 0, 0);
    expect(res.rows).toEqual([0, 1]);
    expect(res.cols).toEqual([0, 1]);
    expect(res.lines).toBe(4);
    expect(res.allClear).toBe(false);
    expect(res.base).toBe(4);
    expect(res.lineBonus).toBe(100);
    expect(res.multiplier).toBe(1);
    expect(res.bonus).toBe(100);
    expect(res.gain).toBe(104);
    expect(res.cleared).toHaveLength(28);
    expect(g.board.filter(Boolean)).toHaveLength(8);
    expect(g.score).toBe(104);
  });

  it('连击只在连续消线时增长，未消线立即归零；奖励乘以连击数', () => {
    const board = emptyBoard();
    // 行 0 与行 1 各留出前两格（互不影响），行 0/1 的其余格填满
    for (let c = 2; c < 8; c += 1) {
      board[0 * 8 + c] = 700 + c;
      board[1 * 8 + c] = 700 + 8 + c;
    }
    const g = engineWith({ board: withResidual8(board), pieces: ['h2', 'h2', 'v2'] });

    const first = g.place(0, 0, 0);
    expect(first.lines).toBe(1);
    expect(first.comboAfter).toBe(1);
    expect(first.gain).toBe(12);

    const second = g.place(1, 1, 0);
    expect(second.lines).toBe(1);
    expect(second.comboBefore).toBe(1);
    expect(second.comboAfter).toBe(2);
    expect(second.multiplier).toBe(2);
    expect(second.lineBonus).toBe(10);
    expect(second.bonus).toBe(20);
    expect(second.gain).toBe(22);
    expect(g.score).toBe(34);
    expect(g.maxCombo).toBe(2);

    const third = g.place(2, 3, 0);
    expect(third.lines).toBe(0);
    expect(third.comboAfter).toBe(0);
    expect(third.bonus).toBe(0);
    expect(third.gain).toBe(2);
    expect(g.score).toBe(36);
    expect(g.combo).toBe(0);
    expect(g.maxCombo).toBe(2);
  });

  it('已有连击时消多线：双线奖励 30 乘以新的连击数', () => {
    const board = emptyBoard();
    for (let c = 1; c < 8; c += 1) board[c] = 800 + c;
    for (let r = 1; r < 8; r += 1) board[r * 8] = 800 + r * 8;
    const g = engineWith({ board: withResidual8(board), pieces: ['dot', 'dot', 'dot'], combo: 4, maxCombo: 4, score: 500 });
    const res = g.place(0, 0, 0);
    expect(res.lines).toBe(2);
    expect(res.comboAfter).toBe(5);
    expect(res.multiplier).toBe(5);
    expect(res.bonus).toBe(150);
    expect(res.gain).toBe(151);
    expect(g.score).toBe(651);
    expect(g.maxCombo).toBe(5);
  });

  it('三格全部用完后自动补满下一组', () => {
    const e = new GameEngine({ seed: 2024 });
    const snap = e.toJSON();
    snap.pieces = ['dot', 'dot', 'dot'];
    const g = GameEngine.fromJSON(snap);
    const first = g.place(0, 0, 0);
    expect(first.trayRefilled).toBe(false);
    const second = g.place(1, 0, 1);
    expect(second.trayRefilled).toBe(false);
    const third = g.place(2, 0, 2);
    expect(third.trayRefilled).toBe(true);
    expect(third.trayNo).toBe(2);
    expect(g.pieces.every(Boolean)).toBe(true);
    expect(g.pieces).toHaveLength(3);
    expect(g.hasAnyMove()).toBe(true);
  });

  it('剩余手牌全都放不下时立即结束，不等三块用完', () => {
    // 棋盘格空格：只有 1×1 能放，任何 2 格块都放不下
    const g = engineWith({
      board: checkerboardHolesBoard(),
      pieces: ['dot', 'dot', 'v2'],
    });
    const first = g.place(0, 0, 0); // 填 (0,0)，不消线
    expect(first.gameOver).toBe(false);
    const second = g.place(1, 1, 1); // 填 (1,1)，剩竖二无处可放
    expect(second.gameOver).toBe(true);
    expect(g.gameOver).toBe(true);
    expect(g.pieces).toEqual([null, null, 'v2']);
    expect(g.place(2, 4, 4)).toBeNull();
  });

  it('落子前已无路可走（引擎被判定结束时）拒绝继续落子', () => {
    const g = engineWith({ board: checkerboardHolesBoard(), pieces: ['v2', 'v2', 'v2'] });
    g.gameOver = true;
    expect(g.place(0, 0, 0)).toBeNull();
  });
});

describe('开局奖励与渐进难度', () => {
  it('开局随机生成预填棋盘场景、随机手牌与每局难度系数，且不预置完整行列', () => {
    const regularIds = new Set(SHAPES.map((s) => s.id));
    const seenHands = new Set();
    const difficulties = [];
    let prefilled = 0;
    let nonLineHands = 0;
    let lineOnlyHands = 0;
    for (let seed = 1; seed <= 120; seed += 1) {
      const g = new GameEngine({ seed });
      const filled = g.board.filter(Boolean).length;
      expect(filled, `seed ${seed} 开局应有预置木块`).toBeGreaterThanOrEqual(2);
      expect(filled).toBeLessThanOrEqual(12);
      const { rows, cols } = fullRowsAndCols(g.board);
      expect(rows, `seed ${seed} 不应预置完整行`).toEqual([]);
      expect(cols, `seed ${seed} 不应预置完整列`).toEqual([]);
      expect(g.pieces).toHaveLength(3);
      for (const id of g.pieces) {
        expect(SHAPE_BY_ID[id]).toBeTruthy();
        expect(regularIds.has(id), `seed ${seed} 手牌应为常规形状，不应出现 ${id}`).toBe(true);
        expect(SHAPE_BY_ID[id].area).toBeGreaterThanOrEqual(3);
      }
      expect(g.hasAnyMove(), `seed ${seed} 初始手牌至少一块能放`).toBe(true);
      expect(g.difficulty).toBeGreaterThanOrEqual(DIFFICULTY_MIN);
      expect(g.difficulty).toBeLessThanOrEqual(DIFFICULTY_MAX);
      expect(g.score).toBe(0);
      expect(g.openingClaimed).toBe(false);
      difficulties.push(g.difficulty);
      prefilled += 1;
      seenHands.add(g.pieces.join(','));
      const hasNonLine = g.pieces.some((id) => {
        const s = SHAPE_BY_ID[id];
        return !(s.h === 1 || s.w === 1);
      });
      if (hasNonLine) nonLineHands += 1;
      else lineOnlyHands += 1;
    }
    expect(prefilled).toBe(120);
    expect(DIFFICULTY_MIN).toBe(0.05);
    expect(DIFFICULTY_MAX).toBe(0.55);
    expect(Math.max(...difficulties) - Math.min(...difficulties)).toBeGreaterThan(0.3);
    expect(seenHands.size).toBeGreaterThan(10);
    expect(nonLineHands).toBeGreaterThan(10);
    expect(lineOnlyHands + nonLineHands).toBe(120);

    const a = new GameEngine({ seed: 31415 });
    const b = new GameEngine({ seed: 31415 });
    expect(a.board).toEqual(b.board);
    expect(a.pieces).toEqual(b.pieces);
    expect(a.difficulty).toBe(b.difficulty);
    expect(a.toJSON()).toEqual(b.toJSON());
  });

  it('随机难度系数影响开局预置密度；旧快照默认 0.3', () => {
    const low = [];
    const high = [];
    for (let seed = 1; seed <= 160; seed += 1) {
      const g = new GameEngine({ seed });
      if (g.difficulty < 0.2) low.push(g);
      else if (g.difficulty > 0.4) high.push(g);
    }
    expect(low.length).toBeGreaterThan(8);
    expect(high.length).toBeGreaterThan(8);
    const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
    expect(avg(low.map((g) => g.board.filter(Boolean).length))).toBeLessThan(
      avg(high.map((g) => g.board.filter(Boolean).length)),
    );
    const g = new GameEngine({ seed: 99 });
    const restored = GameEngine.fromJSON(JSON.parse(JSON.stringify(g.toJSON())));
    expect(restored.difficulty).toBe(g.difficulty);
    expect(restored.board).toEqual(g.board);
    const legacy = g.toJSON();
    delete legacy.difficulty;
    expect(GameEngine.fromJSON(legacy).difficulty).toBe(0.3);
  });

  it('开门红只在第一次消线时奖励一次，连击与后续消线正常叠加', () => {
    const board = emptyBoard();
    for (let c = 2; c < 8; c += 1) {
      board[0 * 8 + c] = 900 + c;
      board[1 * 8 + c] = 900 + 8 + c;
    }
    const g = engineWith({ board: withResidual8(board), pieces: ['h2', 'h2', 'dot'], openingClaimed: false });
    const first = g.place(0, 0, 0);
    expect(first.lines).toBe(1);
    expect(first.openingBonus).toBe(50);
    expect(first.comboAfter).toBe(1);
    expect(first.gain).toBe(2 + 10 + 50);
    expect(first.scoreAfter).toBe(62);

    // 中途存档再恢复：开门红已领，不会重复发放
    const restored = GameEngine.fromJSON(JSON.parse(JSON.stringify(g.toJSON())));
    expect(restored.openingClaimed).toBe(true);
    const second = restored.place(1, 1, 0);
    expect(second.lines).toBe(1);
    expect(second.openingBonus).toBe(0);
    expect(second.comboAfter).toBe(2);
    expect(second.bonus).toBe(10 * 2);
    expect(second.gain).toBe(2 + 20);
    expect(restored.score).toBe(84);
    expect(restored.openingClaimed).toBe(true);
  });

  it('v1.8 不做形状解锁门槛：全部 30 种形状从第一手起都可随机出现', () => {
    for (const s of SHAPES) {
      expect(shapeUnlockFactor(s.id, 0)).toBe(1);
      expect(shapeUnlockFactor(s.id, 24)).toBe(1);
    }
    expect(shapeUnlockFactor('dot', 0)).toBe(1); // 旧接口对未列出的历史形状也返回 1
    expect(shapeUnlockFactor('l4-a', 0)).toBe(1);
    expect(shapeUnlockFactor('u5', 0)).toBe(1);
  });

  it('所有补牌只从 30 种启用形状中生成，不出现 1/2 格与五格异形', () => {
    const activeIds = new Set(SHAPES.map((s) => s.id));
    const g = new GameEngine({ seed: 2025 });
    const seen = new Set();
    for (const placed of [0, 6, 40]) {
      g.board = emptyBoard();
      g.piecesPlaced = placed;
      for (let i = 0; i < 120; i += 1) {
        const tray = g._generateTray();
        expect(tray).toHaveLength(3);
        for (const id of tray) {
          expect(activeIds.has(id), `placed=${placed} 不应生成 ${id}`).toBe(true);
          seen.add(id);
        }
      }
    }
    expect(seen.size).toBe(30);
    for (const id of ['l3-a', 'l3-b', 'l3-c', 'l3-d', 'l4-a', 'l4-h', 't-up', 't-left', 's-h', 'z-v']) {
      expect(seen.has(id), `应能生成 ${id}`).toBe(true);
    }
    for (const id of ['dot', 'h2', 'v2', 'u5', 'p5', 'f5', 'w5', 'x5', 'l5']) {
      expect(seen.has(id)).toBe(false);
    }
  });

  it('补牌不再固定发放直线组合，也不再生成 1 格/2 格积木', () => {
    const g = new GameEngine({ seed: 777 });
    g.difficulty = 0.3;
    g.board = emptyBoard();
    g.piecesPlaced = 3;
    let nonLine = 0;
    let lineOnly = 0;
    for (let i = 0; i < 80; i += 1) {
      const tray = g._generateTray();
      expect(tray).toHaveLength(3);
      for (const id of tray) expect(SHAPE_BY_ID[id].area).toBeGreaterThanOrEqual(3);
      const hasNonLine = tray.some((id) => {
        const s = SHAPE_BY_ID[id];
        return !(s.h === 1 || s.w === 1);
      });
      if (hasNonLine) nonLine += 1;
      else lineOnly += 1;
    }
    expect(nonLine).toBeGreaterThan(0);
    expect(lineOnly).toBeGreaterThan(0);
  });

  it('随机补牌保证三块能按某个顺序全部合法放下并至少消除一条线', () => {
    for (let seed = 1; seed <= 24; seed += 1) {
      const g = new GameEngine({ seed });
      expect(
        trayIsPlayable(g.board, g.pieces, { requireClear: true, budget: 1500 }),
        `seed ${seed} 初始手牌应可消线`,
      ).toBe(true);
      for (const placed of [6, 18, 36]) {
        g.board = emptyBoard();
        g.piecesPlaced = placed;
        for (let i = 0; i < 4; i += 1) {
          const tray = g._generateTray();
          expect(
            trayIsPlayable(g.board, tray, { requireClear: true, budget: 1500 }),
            `seed ${seed} placed=${placed} 补牌应可消线`,
          ).toBe(true);
        }
      }
    }
  });

  it('启用形状权重在前期偏三格/四格、后期提高大块占比（构造生成仍以可消线为优先）', () => {
    const g = new GameEngine({ seed: 1 });
    g.difficulty = 0.3;
    const shares = (placed) => {
      const weights = g._shapeWeights(0, placed);
      const total = weights.reduce((a, b) => a + b, 0);
      let three = 0;
      let big = 0;
      SHAPES.forEach((s, i) => {
        if (s.area === 3) three += weights[i];
        if (s.area >= 5) big += weights[i];
      });
      return { three: three / total, big: big / total };
    };
    const early = shares(3);
    const late = shares(80);
    expect(late.three).toBeLessThan(early.three);
    expect(late.three).toBeGreaterThan(0.1);
    expect(late.big).toBeGreaterThan(early.big);
    expect(early.big).toBeGreaterThan(0);
  });

  it('难度阶段阈值正确递增', () => {
    expect(STAGES.map((s) => s.at)).toEqual([0, 6, 15, 24]);
    expect(stageIndexFor(0)).toBe(0);
    expect(stageIndexFor(5)).toBe(0);
    expect(stageIndexFor(6)).toBe(1);
    expect(stageIndexFor(14)).toBe(1);
    expect(stageIndexFor(15)).toBe(2);
    expect(stageIndexFor(23)).toBe(2);
    expect(stageIndexFor(24)).toBe(3);
    expect(stageIndexFor(999)).toBe(3);
  });
});

describe('分数自动难度与连锁手牌', () => {
  it('6 个分数阈值、连锁概率递增且各档清风收尾规则正确', () => {
    expect(DIFFICULTY_TIERS.map((t) => t.at)).toEqual([0, 1000, 1600, 2200, 2800, 3600]);
    const cases = [
      [-1, 0],
      [0, 0],
      [999, 0],
      [1000, 1],
      [1599, 1],
      [1600, 2],
      [2199, 2],
      [2200, 3],
      [2799, 3],
      [2800, 4],
      [3599, 4],
      [3600, 5],
      [99999, 5],
    ];
    for (const [score, tier] of cases) {
      expect(difficultyTierForScore(score), `score=${score}`).toBe(tier);
    }
    expect(difficultyTierForScore(NaN)).toBe(0);
    expect(difficultyTierForScore('bad')).toBe(0);
    expect(DIFFICULTY_TIERS.map((t) => t.chainChance)).toEqual([0.08, 0.12, 0.17, 0.23, 0.3, 0.4]);
    for (let i = 0; i < DIFFICULTY_TIERS.length; i += 1) {
      expect(DIFFICULTY_TIERS[i].chainChance).toBeGreaterThan(0);
      if (i > 0) expect(DIFFICULTY_TIERS[i].chainChance).toBeGreaterThan(DIFFICULTY_TIERS[i - 1].chainChance);
    }
    expect([0, 1, 2, 3, 4, 5].map((tier) => sweepRuleForTier(tier))).toEqual([
      { max: 7, cooldown: 9 },
      { max: 6, cooldown: 10 },
      { max: 5, cooldown: 11 },
      { max: 4, cooldown: 12 },
      { max: 3, cooldown: 13 },
      { max: 3, cooldown: 14 },
    ]);
    expect(sweepRuleForTier(-3)).toEqual({ max: 7, cooldown: 9 });
    expect(sweepRuleForTier(99)).toEqual({ max: 3, cooldown: 14 });
  });

  it('档位越高简单形权重占比越低、刁钻形与大块占比越高，且所有形状权重都 >0', () => {
    const g = engineWith({ board: emptyBoard(), pieces: ['h3', 'h3', 'h3'] });
    g.piecesPlaced = 30;
    const easyIds = new Set(['h3', 'v3', 'h4', 'v4', 'sq2']);
    const awkwardIds = new Set([
      'l4-a', 'l4-b', 'l4-c', 'l4-d', 'l4-e', 'l4-f', 'l4-g', 'l4-h',
      't-up', 't-down', 't-left', 't-right', 's-h', 'z-h', 's-v', 'z-v',
    ]);
    const shares = [];
    for (let tier = 0; tier < DIFFICULTY_TIERS.length; tier += 1) {
      g.score = DIFFICULTY_TIERS[tier].at;
      expect(g.difficultyTier).toBe(tier);
      const weights = g._shapeWeights(0, 30);
      expect(weights).toHaveLength(SHAPES.length);
      expect(weights.every((w) => w > 0)).toBe(true);
      const total = weights.reduce((a, b) => a + b, 0);
      let easy = 0;
      let awkward = 0;
      let large = 0;
      SHAPES.forEach((s, i) => {
        if (easyIds.has(s.id)) easy += weights[i];
        else if (awkwardIds.has(s.id)) awkward += weights[i];
        else if (s.area >= 5) large += weights[i];
      });
      shares.push({ easy: easy / total, awkward: awkward / total, large: large / total });
    }
    for (let i = 1; i < shares.length; i += 1) {
      expect(shares[i].easy).toBeLessThan(shares[i - 1].easy);
      expect(shares[i].awkward).toBeGreaterThan(shares[i - 1].awkward);
      expect(shares[i].large).toBeGreaterThan(shares[i - 1].large);
    }
  });

  it('每个档位的补牌仍只生成 30 种启用形状，且固定种子抽样都能覆盖全部 30 种', () => {
    const activeIds = new Set(SHAPES.map((s) => s.id));
    const g = engineWith({ board: emptyBoard(), pieces: ['h3', 'h3', 'h3'] });
    g.piecesPlaced = 30;
    for (let tier = 0; tier < DIFFICULTY_TIERS.length; tier += 1) {
      g.score = DIFFICULTY_TIERS[tier].at;
      g.board = emptyBoard();
      g.rng = new GameEngine({ seed: 2024 }).rng;
      const seen = new Set();
      for (let i = 0; i < 250; i += 1) {
        const tray = g._generateTray();
        expect(tray).toHaveLength(3);
        expect(g.lastTrayKind).toBe('normal'); // 空盘不存在可整块消除的连锁起点
        for (const id of tray) {
          expect(activeIds.has(id), `tier=${tier} 不应生成 ${id}`).toBe(true);
          seen.add(id);
        }
      }
      expect(seen.size, `tier=${tier} 应覆盖全部启用形状`).toBe(30);
    }
  });

  it('六个档位下的普通补牌都保持可消线，连锁补牌满足整块消除顺序', () => {
    const board = withResidual8(chainBoard());
    let chainGenerated = 0;
    for (let tier = 0; tier < DIFFICULTY_TIERS.length; tier += 1) {
      for (let seed = 1; seed <= 8; seed += 1) {
        const g = new GameEngine({ seed });
        g.board = [...board];
        g.score = DIFFICULTY_TIERS[tier].at;
        g.piecesPlaced = 20;
        for (let round = 0; round < 5; round += 1) {
          const tray = g._generateTray();
          expect(tray).toHaveLength(3);
          if (g.lastTrayKind === 'chain') {
            chainGenerated += 1;
            expect(chainTrayIsPlayable(g.board, tray), `tier=${tier} seed=${seed} 连锁序列应可整块消除`).toBe(true);
          }
          expect(
            trayIsPlayable(g.board, tray, { requireClear: true, budget: 2000 }),
            `tier=${tier} seed=${seed} 补牌应至少可消一条线`,
          ).toBe(true);
        }
      }
    }
    expect(chainGenerated).toBeGreaterThan(0);
  });

  it('高档位清风收尾收紧：5 格余块不再自动清屏，3 格余块按新冷却判定', () => {
    const board5 = boardFromRows([
      '..######',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
      '#####...',
    ]);
    const low = engineWith({ board: board5, pieces: ['h2', 'dot', 'dot'], score: 0 });
    const lowRes = low.place(0, 0, 0);
    expect(lowRes.lines).toBe(1);
    expect(lowRes.swept).toBe(5);
    expect(lowRes.allClear).toBe(true);
    const high = engineWith({ board: board5, pieces: ['h2', 'dot', 'dot'], score: 3000 });
    const highRes = high.place(0, 0, 0);
    expect(highRes.lines).toBe(1);
    expect(highRes.swept).toBe(0);
    expect(highRes.allClear).toBe(false);
    expect(highRes.difficultyTierBefore).toBe(4);
    expect(high.board.filter(Boolean)).toHaveLength(5);

    const board3 = boardFromRows([
      '..######',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
      '###.....',
    ]);
    const notYet = engineWith({
      board: board3,
      pieces: ['h2', 'dot', 'dot'],
      score: 3000,
      moves: 11,
      lastSweepAt: 0,
    });
    expect(notYet.place(0, 0, 0).swept).toBe(0); // 12 步 < 档位冷却 13
    const due = engineWith({
      board: board3,
      pieces: ['h2', 'dot', 'dot'],
      score: 3000,
      moves: 12,
      lastSweepAt: 0,
    });
    const dueRes = due.place(0, 0, 0);
    expect(dueRes.swept).toBe(3); // 13 步满足冷却
    expect(dueRes.allClear).toBe(true);
  });

  it('连锁手牌构造：三步都必须整块消除，残留格子的消线不算连锁', () => {
    const g = engineWith({ board: chainBoard(), pieces: ['h3', 'h3', 'h3'] });
    const tray = g._constructChainTray(boardMaskOf(g.board), 0);
    expect(tray).toEqual(['h3', 'h3', 'h3']);
    expect(chainTrayIsPlayable(g.board, tray)).toBe(true);
    expect(chainTrayIsPlayable(chainBoard(), ['h3', 'l4-e', 'h3'])).toBe(false);
    const partialBoard = emptyBoard();
    for (let c = 0; c < 5; c += 1) partialBoard[c] = 700 + c;
    expect(chainTrayIsPlayable(partialBoard, ['l4-e'])).toBe(false);
    expect(chainTrayIsPlayable(partialBoard, ['h3'])).toBe(true);
  });

  it('自然连锁发牌：顺序敏感度评估与真实死局夹具', () => {
    const tightBoard = naturalChainBoard();
    const profile = trayOrderProfile(tightBoard, ['h3', 'h4', 's-v']);
    expect(profile).toEqual({
      totalSlots: 3,
      safeSlots: 1,
      totalFirstMoves: 5,
      completableFirstMoves: 3,
      wrongDeadMoves: 2,
      immediateDead: 2,
    });
    const g = engineWith({ board: tightBoard, pieces: ['h3', 'h4', 's-v'], openingClaimed: true });
    // 三块都没有锁：s-v 是错误选择，但可以正常放下，不返回 null、不弹出任何连锁拦截
    const wrong = g.place(2, 0, 0);
    expect(wrong).not.toBeNull();
    expect(wrong.lines).toBe(0);
    expect(wrong.scoreAfter).toBe(4);
    expect(wrong.gameOver).toBe(true);
    expect(g.gameOver).toBe(true);
    expect(g.pieces).toEqual(['h3', 'h4', null]);

    // 正确选择 h3 补满一行后，空间打开，游戏继续
    const good = engineWith({ board: tightBoard, pieces: ['h3', 'h4', 's-v'], openingClaimed: true });
    const r0 = good.place(0, 0, 0);
    expect(r0.lines).toBe(1);
    expect(r0.scoreAfter).toBe(13);
    expect(r0.gameOver).toBe(false);
    expect(good.hasPlacement('h4')).toBe(true);
    const r1 = good.place(1, 0, 2);
    expect(r1).not.toBeNull();
    expect(r1.gameOver).toBe(false);
    expect(good.hasPlacement('s-v')).toBe(true);

    // 生成器在多候选盘面上会优先选择顺序更敏感的候选（immediateDead > 0）
    const busyBoard = emptyBoard();
    let tile = 100;
    for (const r of [0, 2, 4]) {
      for (let c = 0; c < 5; c += 1) busyBoard[r * BOARD_SIZE + c] = tile;
      tile += 5;
    }
    for (const r of [1, 3, 5, 6, 7]) {
      for (let c = 0; c < 8; c += 1) {
        if ((1 * 13 + r * 7 + c * 5) % 11 < 4) {
          busyBoard[r * BOARD_SIZE + c] = tile;
          tile += 1;
        }
      }
    }
    const gen = new GameEngine({ seed: 1 });
    gen.board = busyBoard;
    const generated = gen._constructChainTray(boardMaskOf(busyBoard), gen.difficultyTier);
    expect(generated).not.toBeNull();
    expect(chainTrayIsPlayable(busyBoard, generated)).toBe(true);
    expect(trayOrderProfile(busyBoard, generated).immediateDead).toBeGreaterThan(0);
  });

  it('连锁状态不再持久化：三块自由落子，旧快照 chain 字段被忽略', () => {
    const base = engineWith({ board: chainBoard(), pieces: ['h3', 'h3', 'h3'] });
    const snapshot = base.toJSON();
    expect(snapshot).not.toHaveProperty('chain');
    const legacy = { ...snapshot, chain: { active: 1 } };
    const loaded = GameEngine.fromJSON(legacy);
    expect(loaded.lastTrayKind).toBe('normal');
    expect(loaded.place(1, 1, 0)).not.toBeNull(); // 旧 active=1 不再限制只能放第 2 块
    expect(loaded.pieces[0]).toBe('h3');
    expect(loaded.pieces[1]).toBeNull();
  });

  it('跨档在加分后立即影响下一次补牌，结果携带前后档位；旧快照自动按分数进入档位', () => {
    const board = withResidual8(emptyBoard());
    for (let c = 0; c < 5; c += 1) board[c] = 700 + c;
    const g = engineWith({
      board,
      pieces: ['h3', null, null],
      score: 990,
      openingClaimed: true,
    });
    expect(g.difficultyTier).toBe(0);
    const res = g.place(0, 0, 5);
    expect(res.lines).toBe(1);
    expect(res.swept).toBe(0);
    expect(res.scoreAfter).toBe(1003);
    expect(res.difficultyTierBefore).toBe(0);
    expect(res.difficultyTierAfter).toBe(1);
    expect(res.trayRefilled).toBe(true);
    expect(g.difficultyTier).toBe(1);
    expect(['normal', 'chain']).toContain(res.trayKind);
    expect(res.trayKind).toBe(g.lastTrayKind);
    expect(g.pieces.filter(Boolean)).toHaveLength(3);
    expect(trayIsPlayable(g.board, g.pieces, { requireClear: true, budget: 2000 })).toBe(true);
    const restored = GameEngine.fromJSON(JSON.parse(JSON.stringify(g.toJSON())));
    expect(restored.difficultyTier).toBe(1);
    expect(restored.score).toBe(1003);

    const snap = { ...g.toJSON(), score: 2500, chain: { active: 2 } };
    const old = GameEngine.fromJSON(snap);
    expect(old.difficultyTier).toBe(3);
    expect(old).not.toHaveProperty('chain');
  });

  it('一步跨越多档时只落到最终档位', () => {
    const board = emptyBoard();
    for (let c = 2; c < 8; c += 1) {
      board[0 * 8 + c] = 100 + c;
      board[1 * 8 + c] = 100 + 8 + c;
    }
    for (let r = 2; r < 8; r += 1) {
      board[r * 8] = 300 + r * 8;
      board[r * 8 + 1] = 301 + r * 8;
    }
    const g = engineWith({
      board: withResidual8(board),
      pieces: ['sq2', 'dot', 'dot'],
      score: 950,
      combo: 10,
      maxCombo: 10,
      openingClaimed: true,
    });
    const res = g.place(0, 0, 0);
    expect(res.lines).toBe(4);
    expect(res.comboAfter).toBe(11);
    expect(res.gain).toBe(4 + 100 * 11);
    expect(res.scoreAfter).toBe(2054);
    expect(res.difficultyTierBefore).toBe(0);
    expect(res.difficultyTierAfter).toBe(2);
    expect(g.difficultyTier).toBe(2);
  });
});

describe('v1.7 清风收尾与清风整理', () => {
  it('消线后全盘只剩 ≤7 格时触发清风收尾，按清屏计 64 分', () => {
    expect(SWEEP_CLEAR_MAX).toBe(7);
    expect(SWEEP_COOLDOWN_MOVES).toBe(9);
    const board = boardFromRows([
      '..######',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
      '#..#...#',
    ]);
    // row7 共 3 个余块；列上不满 8 格
    const g = engineWith({ board, pieces: ['h2', 'dot', 'dot'] });
    const res = g.place(0, 0, 0);
    expect(res.lines).toBe(1);
    expect(res.allClear).toBe(true);
    expect(res.swept).toBe(3);
    expect(res.base).toBe(64);
    expect(res.lineBonus).toBe(10);
    expect(res.gain).toBe(74);
    expect(res.cleared).toHaveLength(11);
    expect(res.cleared.map((c) => c.index).sort((a, b) => a - b)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 56, 59, 63,
    ]);
    expect(g.board.every((v) => v === 0)).toBe(true);
    expect(g.lastSweepAt).toBe(1);
  });

  it('消线后余块为 8 格时不触发收尾，保持普通消除', () => {
    const board = withResidual8(
      boardFromRows([
        '..######',
        '........',
        '........',
        '........',
        '........',
        '........',
        '........',
        '........',
      ]),
    );
    const g = engineWith({ board, pieces: ['h2', 'dot', 'dot'] });
    const res = g.place(0, 0, 0);
    expect(res.lines).toBe(1);
    expect(res.allClear).toBe(false);
    expect(res.swept).toBe(0);
    expect(res.base).toBe(2);
    expect(res.cleared).toHaveLength(8);
    expect(g.board.filter(Boolean)).toHaveLength(8);
  });

  it('清风收尾有 9 步冷却：冷却未到时保留余块，过了冷却后再次消线才收尾', () => {
    const board = boardFromRows([
      '..######',
      '..######',
      '........',
      '........',
      '........',
      '........',
      '........',
      '#..#...#',
    ]);
    const g = engineWith({ board, pieces: ['h2', 'h2', 'dot'] });
    g.lastSweepAt = 0;
    g.moves = 0;
    const first = g.place(0, 0, 0);
    expect(first.lines).toBe(1);
    expect(first.allClear).toBe(false);
    expect(first.swept).toBe(0);
    expect(g.board.filter(Boolean)).toHaveLength(9); // row1 cols2-7（6）+ 3 个余块

    g.moves = 8; // moves+1-lastSweepAt = 9，冷却结束
    const second = g.place(1, 1, 0);
    expect(second.lines).toBe(1);
    expect(second.allClear).toBe(true);
    expect(second.swept).toBe(3);
    expect(second.base).toBe(64);
    expect(g.board.every((v) => v === 0)).toBe(true);
    expect(g.lastSweepAt).toBe(9);
  });

  it('lastSweepAt 随快照保存，旧快照缺失时默认可立即收尾', () => {
    const g = new GameEngine({ seed: 555 });
    g.lastSweepAt = 7;
    const restored = GameEngine.fromJSON(JSON.parse(JSON.stringify(g.toJSON())));
    expect(restored.lastSweepAt).toBe(7);
    const legacy = g.toJSON();
    delete legacy.lastSweepAt;
    expect(GameEngine.fromJSON(legacy).lastSweepAt).toBe(-999);
  });

  it('清风整理：无法构造可消线手牌时移走少量木块，并返回可消线的已启用手牌', () => {
    const board = withResidual8(
      boardFromRows([
        '..######',
        '........',
        '........',
        '........',
        '........',
        '........',
        '........',
        '........',
      ]),
    );
    const g = engineWith({ board, pieces: ['h3', 'h4', 'sq2'] });
    const original = g._constructClearableTray.bind(g);
    let calls = 0;
    g._constructClearableTray = (mask) => {
      if (calls === 0) {
        calls += 1;
        return null; // 模拟当前盘面已无法直接构造可消线手牌
      }
      return original(mask);
    };
    const before = g.board.filter(Boolean).length;
    const tray = g._generateTray();
    expect(g._pendingRescue).toBeTruthy();
    expect(g._pendingRescue.count).toBeGreaterThanOrEqual(1);
    expect(g._pendingRescue.count).toBeLessThanOrEqual(SWEEP_CLEAR_MAX + 1);
    expect(g.board.filter(Boolean)).toHaveLength(before - g._pendingRescue.count);
    expect(tray).toHaveLength(3);
    for (const id of tray) expect(SHAPES.some((s) => s.id === id)).toBe(true);
    expect(trayIsPlayable(g.board, tray, { requireClear: true, budget: 1500 })).toBe(true);
  });

  it('落子后补牌触发清风整理时，place 结果携带被移走木块信息', () => {
    const g = engineWith({ board: emptyBoard(), pieces: [null, null, 'h2'] });
    const removed = { cells: [{ index: 63, row: 7, col: 7, tileId: 5 }], count: 1 };
    g._generateTray = function fakeGenerateTray() {
      this._pendingRescue = removed;
      return ['h3', 'v3', 'sq2'];
    };
    const res = g.place(2, 0, 0);
    expect(res).not.toBeNull();
    expect(res.trayRefilled).toBe(true);
    expect(res.rescue).toEqual(removed);
    expect(res.piecesAfter).toEqual(['h3', 'v3', 'sq2']);
    expect(g._pendingRescue).toBeNull();
    expect(res.gameOver).toBe(false);
  });
});

describe('半格吸附与清屏计分', () => {
  it('预期位置合法时按半格就近吸附', () => {
    const board = emptyBoard();
    const got = findNearestPlacement(board, getShape('h2'), 3.2, 1.7);
    expect(got).not.toBeNull();
    expect(got.row).toBe(3);
    expect(got.col).toBe(2);
    expect(got.distance).toBeCloseTo(Math.hypot(0.2, 0.3), 6);
    expect(SNAP_TOLERANCE_CELLS).toBe(0.5);
  });

  it('压到已占用木块时返回无解，不会跳到相邻空位', () => {
    const board = emptyBoard();
    board[2 * 8 + 1] = 1;
    board[2 * 8 + 2] = 2;
    board[2 * 8 + 3] = 3;
    const before = [...board];
    expect(findNearestPlacement(board, getShape('sq2'), 2, 1)).toBeNull();
    expect(findNearestPlacement(board, getShape('sq2'), 2.2, 1.4)).toBeNull();
    expect(board).toEqual(before);
  });

  it('只有半格范围内才允许吸附，超出半格不吸附', () => {
    const openBoard = emptyBoard();
    const blockedBoard = emptyBoard();
    blockedBoard[0 * 8 + 1] = 1;
    const dot = getShape('dot');
    expect(findNearestPlacement(openBoard, getShape('sq2'), -0.2, 0.4)).toMatchObject({ row: 0, col: 0 });
    expect(findNearestPlacement(openBoard, getShape('sq2'), -1.2, 0.4)).toBeNull();
    // 预判格 (0,1) 被占时，只有恰好半格外的 (0,0) 可以作为边界替代
    expect(findNearestPlacement(blockedBoard, dot, 0, 0.5)).toMatchObject({ row: 0, col: 0, distance: 0.5 });
    expect(findNearestPlacement(blockedBoard, dot, 0, 0.51)).toBeNull();
  });

  it('预判格合法时不会被等距候选抢走', () => {
    const board = emptyBoard();
    expect(findNearestPlacement(board, getShape('dot'), 0, 0.5)).toMatchObject({ row: 0, col: 1 });
  });

  it('只有传入更大容差时才会跨格寻找最近合法位置', () => {
    const board = emptyBoard();
    board[2 * 8 + 1] = 1;
    board[2 * 8 + 2] = 2;
    board[2 * 8 + 3] = 3;
    const shape = getShape('sq2');
    expect(findNearestPlacement(board, shape, 2, 1)).toBeNull();
    const wide = findNearestPlacement(board, shape, 2, 1, 2);
    expect(wide).toMatchObject({ row: 3, col: 1 });
    expect(wide.distance).toBeCloseTo(1, 6);
    expect(canPlace(board, shape, wide.row, wide.col)).toBe(true);
  });

  it('非法坐标或远离棋盘时返回 null，不无限跳远', () => {
    const board = emptyBoard();
    expect(findNearestPlacement(board, getShape('sq2'), 10, 10)).toBeNull();
    expect(findNearestPlacement(board, getShape('dot'), -3, -3)).toBeNull();
    expect(findNearestPlacement(board, getShape('sq3'), -4, 2)).toBeNull();
    expect(findNearestPlacement(board, getShape('sq2'), NaN, 1)).toBeNull();
    expect(findNearestPlacement(board, getShape('sq2'), 1, 1, -1)).toBeNull();
  });

  it('清屏时基础分按整屏 64 格计算，并叠加线奖励', () => {
    const board = emptyBoard();
    for (let c = 1; c < 8; c += 1) board[c] = 800 + c;
    for (let r = 1; r < 8; r += 1) board[r * 8] = 800 + r * 8;
    const g = engineWith({ board, pieces: ['dot', 'dot', 'dot'] });
    const res = g.place(0, 0, 0);
    expect(res.lines).toBe(2);
    expect(res.allClear).toBe(true);
    expect(res.base).toBe(CELL_COUNT);
    expect(res.lineBonus).toBe(30);
    expect(res.gain).toBe(CELL_COUNT + 30);
    expect(res.cleared).toHaveLength(15);
    expect(g.board.every((v) => v === 0)).toBe(true);
  });
});

describe('随机性、公平性与持久化', () => {
  it('相同种子的初始手牌和后续补牌完全一致', () => {
    const a = new GameEngine({ seed: 987654321 });
    const b = new GameEngine({ seed: 987654321 });
    expect(a.pieces).toEqual(b.pieces);
    a.place(0, 0, 0);
    b.place(0, 0, 0);
    a.place(0, 0, 1);
    b.place(0, 0, 1);
    // 第三块不一定放在 (0,2) 可放，找同一位置
    for (let idx = 0; idx < 3; idx += 1) {
      if (!a.pieces[idx]) continue;
      const shapes = a.allPlacements(a.pieces[idx]);
      expect(shapes.length).toBeGreaterThan(0);
      const p = shapes[0];
      const ra = a.place(idx, p.row, p.col);
      const rb = b.place(idx, p.row, p.col);
      expect(ra.trayRefilled).toBe(rb.trayRefilled);
      expect(a.pieces).toEqual(b.pieces);
      expect(a.toJSON()).toEqual(b.toJSON());
      break;
    }
  });

  it('每日种子由日期稳定决定且不同日期不同', () => {
    expect(dailySeedFor('2026-12-24')).toBe(dailySeedFor('2026-12-24'));
    expect(dailySeedFor('2026-12-24')).not.toBe(dailySeedFor('2026-12-25'));
    expect(Number.isInteger(dailySeedFor('2026-01-01'))).toBe(true);
  });

  it('toJSON 往返后状态完全一致，并能继续做出同样的走法', () => {
    const g = new GameEngine({ seed: 424242 });
    // 随机走 12 步
    for (let step = 0; step < 12; step += 1) {
      let placed = false;
      for (let idx = 0; idx < 3 && !placed; idx += 1) {
        if (!g.pieces[idx]) continue;
        const spots = g.allPlacements(g.pieces[idx]);
        if (spots.length) {
          const p = spots[(step * 7) % spots.length];
          g.place(idx, p.row, p.col);
          placed = true;
        }
      }
      if (!placed) break;
    }
    const snapshot = JSON.parse(JSON.stringify(g.toJSON()));
    const restored = GameEngine.fromJSON(snapshot);
    expect(restored.toJSON()).toEqual(g.toJSON());

    // 继续用同样的策略走 24 步，两边应保持同步
    const pickMove = (engine, step) => {
      for (let idx = 0; idx < 3; idx += 1) {
        if (!engine.pieces[idx]) continue;
        const spots = engine.allPlacements(engine.pieces[idx]);
        if (spots.length) {
          const p = spots[spots.length - 1 - (step % spots.length)];
          return { idx, row: p.row, col: p.col };
        }
      }
      return null;
    };
    for (let step = 0; step < 24; step += 1) {
      const move = pickMove(g, step);
      if (!move) break;
      const ra = g.place(move.idx, move.row, move.col);
      const rb = restored.place(move.idx, move.row, move.col);
      expect(ra?.ok).toBe(true);
      expect(rb).toEqual(ra);
      expect(restored.toJSON()).toEqual(g.toJSON());
    }
  });

  it('损坏或版本不符的存档会被拒绝', () => {
    expect(() => GameEngine.fromJSON({ version: 99 })).toThrow();
    expect(() => GameEngine.fromJSON({ version: 1, board: [], pieces: [null, null, null] })).toThrow();
    const e = new GameEngine({ seed: 1 });
    const bad = e.toJSON();
    bad.pieces = ['unknown', null, null];
    expect(() => GameEngine.fromJSON(bad)).toThrow();
  });

  it('模糊测试：多局随机落子过程中，补牌后永远至少有一块能放（除非结束）', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const g = new GameEngine({ seed });
      let guard = 0;
      while (!g.gameOver && guard < 500) {
        guard += 1;
        // 偶尔优先消线，增加局面压力
        const moves = [];
        for (let idx = 0; idx < 3; idx += 1) {
          if (!g.pieces[idx]) continue;
          for (const p of g.allPlacements(g.pieces[idx])) moves.push({ idx, ...p });
        }
        expect(moves.length).toBeGreaterThan(0);
        // 以固定模式选一步，保证测试可重复
        const move = moves[(seed * 31 + guard * 17) % moves.length];
        const res = g.place(move.idx, move.row, move.col);
        expect(res).not.toBeNull();
        if (!res.trayRefilled && !res.gameOver) {
          expect(g.hasAnyMove()).toBe(true);
        }
        if (res.trayRefilled && !res.gameOver) {
          expect(g.pieces.filter(Boolean)).toHaveLength(3);
          expect(g.hasAnyMove()).toBe(true);
        }
        // 棋盘格子数不可能超过 64
        expect(g.board.filter(Boolean).length).toBeLessThanOrEqual(64);
      }
      expect(guard).toBeLessThan(500);
    }
  });
});
