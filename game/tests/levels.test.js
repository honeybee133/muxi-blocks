import { describe, it, expect } from 'vitest';
import {
  LEVELS,
  LEVEL_BY_ID,
  LEVEL_SOLUTIONS,
  LEVEL_COUNT,
  validateLevels,
  goalSummary,
  goalShortSummary,
  formatGoalProgress,
  starsFor,
  buildInitialBoard,
} from '../src/core/levels.js';
import { LevelEngine, LEVEL_STATE_VERSION } from '../src/core/level-engine.js';
import { fullRowsAndCols, countFilled } from '../src/core/engine.js';

function playSolution(levelId) {
  const level = LEVEL_BY_ID[levelId];
  const engine = new LevelEngine(levelId);
  const solution = LEVEL_SOLUTIONS[levelId];
  let last = null;
  const results = [];
  for (const [slot, shapeId, row, col] of solution) {
    expect(engine.pieces[slot], `${levelId} 参考解槽位上的形状`).toBe(shapeId);
    last = engine.place(slot, row, col);
    expect(last, `${levelId} 参考解应能落子 ${shapeId}@${row},${col}`).not.toBeNull();
    results.push(last);
  }
  return { level, engine, last, results };
}

function memoryLevel(patch = {}) {
  return {
    id: 'T-1',
    chapter: 1,
    title: '测试关',
    subtitle: '测试副标题',
    hint: '测试提示',
    board: [
      '#####...',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
    ],
    trays: [['h3', 'v3', 'sq2']],
    goal: { lines: 1 },
    par: 1,
    maxMoves: 3,
    ...patch,
  };
}

describe('闯关关卡数据', () => {
  it('首版 2 章 × 6 关，结构固定且全部通过静态校验', () => {
    expect(LEVEL_COUNT).toBe(12);
    expect(LEVELS).toHaveLength(12);
    expect(validateLevels()).toEqual([]);
    expect(new Set(LEVELS.map((l) => l.id)).size).toBe(12);
    expect(LEVELS.filter((l) => l.chapter === 1)).toHaveLength(6);
    expect(LEVELS.filter((l) => l.chapter === 2)).toHaveLength(6);
    for (const level of LEVELS) {
      for (const key of ['id', 'chapter', 'title', 'subtitle', 'board', 'trays', 'goal', 'par', 'maxMoves', 'hint']) {
        expect(level, `${level.id} 缺字段 ${key}`).toHaveProperty(key);
      }
      expect(level.maxMoves).toBe(level.par + 2);
      expect(LEVEL_SOLUTIONS[level.id]).toHaveLength(level.par);
      const initial = buildInitialBoard(level);
      const fills = fullRowsAndCols(initial.board);
      expect(fills.rows.length + fills.cols.length, `${level.id} 初始盘面不应有完整线`).toBe(0);
      for (const tray of level.trays) expect(tray).toHaveLength(3);
      for (const index of level.goal.cells || []) {
        expect(level.board[Math.floor(index / 8)][index % 8], `${level.id} 标记格 ${index}`).toBe('*');
        expect(initial.board[index], `${level.id} 标记格 ${index} 应有预置木块`).toBeGreaterThan(0);
      }
    }
  });

  it('静态校验能发现坏盘面、坏形状、坏标记与坏目标', () => {
    const bad = memoryLevel({
      id: '9-9',
      board: [
        '########',
        '........',
        '........',
        '........',
        '........',
        '........',
        '........',
        '........',
      ],
      trays: [['h3', 'nope', 'sq2']],
      goal: { cells: [5], lines: 0 },
    });
    const errors = validateLevels([bad]);
    expect(errors.some((e) => e.includes('初始已满'))).toBe(true);
    expect(errors.some((e) => e.includes('未知形状'))).toBe(true);
    expect(errors.some((e) => e.includes('标记格'))).toBe(true);
    expect(errors.some((e) => e.includes('lines'))).toBe(true);
  });

  it('目标文案与进度文案可组合展示', () => {
    const level = LEVEL_BY_ID['2-2'];
    expect(goalSummary(level.goal)).toBe('清除 4 个标记格 · 达成 3 连击');
    expect(goalShortSummary(level.goal)).toBe('清除 4 枚叶印 · 3 连击');
    const engine = new LevelEngine(level.id);
    expect(formatGoalProgress(engine.goalParts())).toBe('叶印 0/4 · 连击 0/3');
    expect(goalSummary(LEVEL_BY_ID['2-5'].goal)).toBe('单步消除 3 条线 · 累计消除 4 条线');
    expect(goalShortSummary(LEVEL_BY_ID['2-5'].goal)).toBe('单步 3 线 · 消除 4 线');
  });

  it('星级：par 内 3 星，超过 par 但未超过 maxMoves 为 2 星', () => {
    const level = LEVEL_BY_ID['1-1'];
    expect(starsFor(level, 1)).toBe(3);
    expect(starsFor(level, 2)).toBe(2);
    expect(starsFor(level, 3)).toBe(2);
    expect(starsFor(level, 4)).toBe(1);
    expect(starsFor(level, 0)).toBe(0);
  });
});

describe('闯关运行态 LevelEngine', () => {
  it('12 关参考解全部合法、按步数完成、满足目标并获 3 星', () => {
    for (const level of LEVELS) {
      const { engine, last, results } = playSolution(level.id);
      expect(last, `${level.id} 最后一步`).not.toBeNull();
      expect(last.won, `${level.id} 应通关`).toBe(true);
      expect(last.failed, `${level.id} 不应失败`).toBe(false);
      expect(engine.status, `${level.id} 状态`).toBe('won');
      expect(engine.goalMet, `${level.id} 目标`).toBe(true);
      expect(engine.moves, `${level.id} 步数`).toBe(level.par);
      expect(engine.stars, `${level.id} 星级`).toBe(3);
      expect(engine.remainingMoves, `${level.id} 剩余步数`).toBe(level.maxMoves - level.par);
      expect(engine.board.every((v) => v === 0) || !level.goal.clearBoard).toBe(true);
      expect(results.length).toBe(level.par);
    }
  });

  it('固定盘面与手牌按 trays 顺序补牌，不随机、不触发清风收尾', () => {
    const engine = new LevelEngine('1-3');
    expect(engine.board.filter(Boolean)).toHaveLength(15);
    expect(engine.pieces).toEqual(['h3', 'h3', 'h3']);
    engine.place(0, 0, 5);
    engine.place(1, 2, 5);
    const final = engine.place(2, 4, 5);
    expect(final.lines).toBe(1);
    expect(final.won).toBe(true);
    expect(engine.pieces).toEqual(['h3', 'sq2', 'l3-a']);
    expect(final.piecesAfter).toEqual(['h3', 'sq2', 'l3-a']);
    expect(final.trayRefilled).toBe(true);
    expect(final.trayNo).toBe(2);
    expect(final.trayIndex).toBe(1);
  });

  it('非法落子返回 null，不消耗手牌、不增加步数、不判失败', () => {
    const engine = new LevelEngine('1-1');
    const before = engine.toJSON();
    expect(engine.place(0, 0, 0)).toBeNull(); // 压到已有木块
    expect(engine.place(0, 7, 7)).toBeNull(); // 越界
    expect(engine.place(0, -1, 0)).toBeNull();
    expect(engine.place(0, 1.5, 0)).toBeNull();
    expect(engine.place(9, 1, 0)).toBeNull();
    expect(engine.toJSON()).toEqual(before);
    const fresh = new LevelEngine('1-3');
    fresh.place(0, 0, 5);
    expect(fresh.place(0, 0, 5)).toBeNull(); // 槽位已空
    expect(fresh.moves).toBe(1);
    expect(fresh.status).toBe('playing');
  });

  it('最后一步同时达到步数上限与目标时优先通关', () => {
    const engine = new LevelEngine('1-1');
    expect(engine.place(2, 1, 0)).not.toBeNull(); // sq2，不消线
    expect(engine.place(1, 1, 5)).not.toBeNull(); // v3，不消线
    expect(engine.moves).toBe(2);
    expect(engine.status).toBe('playing');
    const last = engine.place(0, 0, 5); // h3，补满第一行
    expect(last.lines).toBe(1);
    expect(last.won).toBe(true);
    expect(last.failed).toBe(false);
    expect(last.goalMet).toBe(true);
    expect(last.gameOver).toBe(true);
    expect(engine.moves).toBe(engine.level.maxMoves);
    expect(engine.status).toBe('won');
    expect(engine.stars).toBe(2); // 超过 par(1) 但未超过 maxMoves(3)
    expect(engine.failReason).toBeNull();
  });

  it('达到步数上限仍未达成目标则失败，手牌留空也不再补牌', () => {
    const engine = new LevelEngine('1-1');
    expect(engine.place(2, 1, 0)).not.toBeNull(); // sq2
    expect(engine.place(1, 1, 2)).not.toBeNull(); // v3
    const last = engine.place(0, 4, 0); // h3，三步都不消线
    expect(last.lines).toBe(0);
    expect(last.won).toBe(false);
    expect(last.failed).toBe(true);
    expect(last.failReason).toBe('moves');
    expect(engine.status).toBe('failed');
    expect(engine.stars).toBe(0);
    expect(engine.remainingMoves).toBe(0);
    expect(engine.place(0, 0, 5)).toBeNull();
  });

  it('剩余手牌全部无处可放时判定死局失败', () => {
    // 棋盘填满交错格，只在第一行留出 4 个连续空位：横三放下后其余形状全无落点。
    const rows = Array.from({ length: 8 }, (_, r) =>
      Array.from({ length: 8 }, (_, c) => {
        const empty = (r + c) % 2 === 1 || (r === 0 && (c === 0 || c === 2));
        return empty ? '.' : '#';
      }).join(''),
    );
    const engine = new LevelEngine(
      memoryLevel({
        board: rows,
        trays: [['h3', 'v3', 'sq2']],
        goal: { lines: 1 },
        par: 1,
        maxMoves: 3,
      }),
    );
    expect(engine.hasPlacement('h3')).toBe(true);
    expect(engine.hasPlacement('v3')).toBe(false);
    expect(engine.hasPlacement('sq2')).toBe(false);
    const result = engine.place(0, 0, 0);
    expect(result).not.toBeNull();
    expect(result.lines).toBe(0);
    expect(result.failed).toBe(true);
    expect(result.failReason).toBe('deadlock');
    expect(engine.moves).toBe(1);
    expect(engine.remainingMoves).toBe(2);
  });

  it('标记格只通过消线计入进度，且不会重复计数', () => {
    const engine = new LevelEngine('1-5');
    // 先放小方到空白区域，不消线：不能收集任何标记格
    const quiet = engine.place(2, 4, 0);
    expect(quiet.lines).toBe(0);
    expect(quiet.targetsCleared).toEqual([]);
    expect(engine.goalParts().find((p) => p.key === 'cells').current).toBe(0);

    const first = engine.place(0, 0, 5);
    expect(first.lines).toBe(1);
    expect(first.targetsCleared).toEqual([2]);
    expect(first.newTargets).toEqual([2]);
    expect(first.won).toBe(false);

    const second = engine.place(1, 2, 5);
    expect(second.lines).toBe(1);
    expect(second.targetsCleared).toEqual([2, 18]);
    expect(second.won).toBe(true);
    expect(second.stars).toBe(2); // 走了 3 步，超过 par(2)、未超过 maxMoves(4)
    expect(new Set(second.targetsCleared).size).toBe(2);
  });

  it('连击条件只看最高连击，未消线会重置当前连击', () => {
    const engine = new LevelEngine('1-4');
    const first = engine.place(0, 0, 5);
    expect(first.comboAfter).toBe(1);
    const quiet = engine.place(2, 5, 0); // 小拐角放在下方，不消线
    expect(quiet.comboAfter).toBe(0);
    expect(engine.combo).toBe(0);
    expect(engine.maxCombo).toBe(1);
    expect(quiet.won).toBe(false);
  });

  it('闯关模式不触发清风收尾：消线后余块不会被自动清除', () => {
    const engine = new LevelEngine(
      memoryLevel({
        board: [
          '#####...',
          '........',
          '##......',
          '........',
          '........',
          '........',
          '........',
          '........',
        ],
        goal: { lines: 2 },
        par: 2,
        maxMoves: 4,
      }),
    );
    const result = engine.place(0, 0, 5);
    expect(result.lines).toBe(1);
    expect(result.swept).toBe(0);
    expect(result.allClear).toBe(false);
    expect(countFilled(engine.board)).toBe(2);
    expect(engine.status).toBe('playing');
  });

  it('固定手牌耗尽且未达成目标时失败', () => {
    const engine = new LevelEngine(
      memoryLevel({
        board: Array(8).fill('........'),
        trays: [['sq2', 'sq2', 'sq2']],
        goal: { clearBoard: true },
        par: 1,
        maxMoves: 3,
      }),
    );
    engine.place(0, 0, 0);
    engine.place(1, 0, 2);
    const last = engine.place(2, 0, 4);
    expect(last.won).toBe(false);
    expect(last.failed).toBe(true);
    expect(last.failReason).toBe('moves');
    expect(engine.pieces).toEqual([null, null, null]);
  });

  it('快照往返保持状态并可继续走到通关', () => {
    const engine = new LevelEngine('1-1');
    engine.place(2, 1, 0);
    const snapshot = engine.toJSON();
    expect(snapshot.version).toBe(LEVEL_STATE_VERSION);
    const restored = LevelEngine.fromJSON(JSON.parse(JSON.stringify(snapshot)));
    expect(restored.toJSON()).toEqual(snapshot);
    expect(restored.place(1, 1, 5)).not.toBeNull();
    const last = restored.place(0, 0, 5);
    expect(last.won).toBe(true);
    expect(restored.status).toBe('won');
  });

  it('损坏或不匹配的快照会被拒绝', () => {
    const engine = new LevelEngine('1-1');
    const base = engine.toJSON();
    expect(() => LevelEngine.fromJSON(null)).toThrow();
    expect(() => LevelEngine.fromJSON({ ...base, version: 99 })).toThrow();
    expect(() => LevelEngine.fromJSON({ ...base, levelId: '不存在' })).toThrow();
    expect(() => LevelEngine.fromJSON({ ...base, board: base.board.slice(1) })).toThrow();
    expect(() => LevelEngine.fromJSON({ ...base, pieces: ['h3', 'v3'] })).toThrow();
    expect(() => LevelEngine.fromJSON({ ...base, pieces: ['h3', 'v3', 'nope'] })).toThrow();
    expect(() => LevelEngine.fromJSON({ ...base, pieces: ['sq2', 'v3', 'h3'] })).toThrow();
    expect(() => LevelEngine.fromJSON({ ...base, trayIndex: 9 })).toThrow();
    expect(() => LevelEngine.fromJSON({ ...base, moves: -1 })).toThrow();
    expect(() => LevelEngine.fromJSON({ ...base, status: 'weird' })).toThrow();
    expect(() => LevelEngine.fromJSON({ ...base, targetsCleared: [999] })).toThrow();
    expect(() => LevelEngine.fromJSON({ ...base, stars: 9 })).toThrow();
  });
});
