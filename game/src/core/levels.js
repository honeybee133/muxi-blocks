/**
 * 木息方块 · 闯关关卡数据
 *
 * 首版 2 章 × 6 关 = 12 关。所有关卡都是固定盘面、固定手牌组、固定步数上限的短局解谜：
 *   - board：8 行字符串；`#` 为已有木块，`.` 为空，`*` 为已有且需要被消除的标记格；
 *   - trays：有序手牌组，每组 3 个形状 id；三块用完才补下一组；
 *   - goal：组合目标（lines / single / combo / clearBoard / cells）。
 * 本模块只负责数据、静态校验与目标/星级计算；落子运行态在 level-engine.js。
 */
import { SHAPES, SHAPE_BY_ID } from './shapes.js';

export const LEVEL_STATE_VERSION = 1;
export const LEVEL_COUNT = 12;
export const DEFAULT_LEVEL_ID = '1-1';
export const CHAPTER_TITLES = Object.freeze({
  1: '第一章 · 初识木息',
  2: '第二章 · 渐入佳境',
});

function freezeGoal(goal) {
  const frozen = { ...goal };
  if (Array.isArray(goal.cells)) frozen.cells = Object.freeze([...goal.cells]);
  return Object.freeze(frozen);
}

function freezeLevel(level) {
  return Object.freeze({
    ...level,
    board: Object.freeze([...level.board]),
    trays: Object.freeze(level.trays.map((tray) => Object.freeze([...tray]))),
    goal: freezeGoal(level.goal),
  });
}

export const LEVELS = Object.freeze(
  [
    {
      id: '1-1',
      chapter: 1,
      title: '第一声裂响',
      subtitle: '把第一行补满，听木头裂开的声音',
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
      hint: '把横三放到第一行右侧。',
    },
    {
      id: '1-2',
      chapter: 1,
      title: '并肩成行',
      subtitle: '一次落子，同时填满一行和一列',
      board: [
        '..######',
        '........',
        '#.......',
        '#.......',
        '#.......',
        '#.......',
        '#.......',
        '#.......',
      ],
      trays: [['sq2', 'l3-a', 'v3']],
      goal: { single: 2 },
      par: 1,
      maxMoves: 3,
      hint: '小方放在左上角，正好补齐第一行和第一列。',
    },
    {
      id: '1-3',
      chapter: 1,
      title: '三线归匣',
      subtitle: '连续三次单线消除，别让连击断掉',
      board: [
        '#####...',
        '........',
        '#####...',
        '........',
        '#####...',
        '........',
        '........',
        '........',
      ],
      trays: [
        ['h3', 'h3', 'h3'],
        ['h3', 'sq2', 'l3-a'],
      ],
      goal: { lines: 3 },
      par: 3,
      maxMoves: 5,
      hint: '三块横三分别补满第 1、3、5 行。',
    },
    {
      id: '1-4',
      chapter: 1,
      title: '一气两消',
      subtitle: '两块横三，连续消掉两行',
      board: [
        '#####...',
        '........',
        '#####...',
        '........',
        '........',
        '........',
        '........',
        '........',
      ],
      trays: [
        ['h3', 'h3', 'l3-a'],
        ['h3', 'sq2', 'l3-a'],
      ],
      goal: { combo: 2 },
      par: 2,
      maxMoves: 4,
      hint: '先补第 1 行，再补第 3 行。',
    },
    {
      id: '1-5',
      chapter: 1,
      title: '双叶印记',
      subtitle: '标记格只有被消线带走才算清除',
      board: [
        '##*##...',
        '........',
        '##*##...',
        '........',
        '........',
        '........',
        '........',
        '........',
      ],
      trays: [
        ['h3', 'h3', 'sq2'],
        ['h3', 'h3', 'l3-a'],
      ],
      goal: { cells: [2, 18] },
      par: 2,
      maxMoves: 4,
      hint: '消掉第 1、3 行，把两枚叶印一起收下。',
    },
    {
      id: '1-6',
      chapter: 1,
      title: '合木归盒',
      subtitle: '两块横长方，各自清掉两行',
      board: [
        '#####...',
        '#####...',
        '........',
        '........',
        '#####...',
        '#####...',
        '........',
        '........',
      ],
      trays: [
        ['rect23', 'rect23', 'l3-a'],
        ['h3', 'sq2', 'l3-a'],
      ],
      goal: { clearBoard: true },
      par: 2,
      maxMoves: 4,
      hint: '先清上面两行，再清下面两行。',
    },
    {
      id: '2-1',
      chapter: 2,
      title: '四行入卷',
      subtitle: '四块横三，逐行清空四行',
      board: [
        '#####...',
        '........',
        '#####...',
        '........',
        '#####...',
        '........',
        '#####...',
        '........',
      ],
      trays: [
        ['h3', 'h3', 'h3'],
        ['h3', 'l3-a', 'sq2'],
      ],
      goal: { lines: 4 },
      par: 4,
      maxMoves: 6,
      hint: '从第 1 行开始，每次补满一行右侧。',
    },
    {
      id: '2-2',
      chapter: 2,
      title: '四叶连心',
      subtitle: '连续四步消线，沿途收齐四枚叶印',
      board: [
        '##*##...',
        '........',
        '##*##...',
        '........',
        '##*##...',
        '........',
        '##*##...',
        '........',
      ],
      trays: [
        ['h3', 'h3', 'h3'],
        ['h3', 'sq2', 'l3-a'],
      ],
      goal: { cells: [2, 18, 34, 50], combo: 3 },
      par: 4,
      maxMoves: 6,
      hint: '每一步都补满一行，连击和叶印一起涨。',
    },
    {
      id: '2-3',
      chapter: 2,
      title: '折角成桥',
      subtitle: '先用横三清行，再用长拐角收尾',
      board: [
        '#.......',
        '#.......',
        '#.......',
        '#.......',
        '#.......',
        '#####...',
        '........',
        '..######',
      ],
      trays: [
        ['h3', 'l4-a', 'sq2'],
        ['h3', 'l4-a', 'sq2'],
      ],
      goal: { clearBoard: true },
      par: 2,
      maxMoves: 4,
      hint: '第 6 行放横三，再用长拐角补齐左侧竖列和最后一行。',
    },
    {
      id: '2-4',
      chapter: 2,
      title: '一气四消',
      subtitle: '横三和横四交替，保持四步连击',
      board: [
        '#####...',
        '........',
        '####....',
        '........',
        '#####...',
        '........',
        '####....',
        '........',
      ],
      trays: [
        ['h3', 'h4', 'h3'],
        ['h4', 'h3', 'sq2'],
      ],
      goal: { combo: 4 },
      par: 4,
      maxMoves: 6,
      hint: '先补第 1 行，再用横四补第 3 行，依此类推。',
    },
    {
      id: '2-5',
      chapter: 2,
      title: '三线合鸣',
      subtitle: '小拐角一次消三线，再用横三收尾',
      board: [
        '.#......',
        '..######',
        '##......',
        '##.#####',
        '##......',
        '##......',
        '##......',
        '##......',
      ],
      trays: [
        ['l3-a', 'h3', 'sq2'],
        ['h3', 'l3-a', 'sq2'],
      ],
      goal: { single: 3, lines: 4 },
      par: 2,
      maxMoves: 4,
      hint: '小拐角放在左上角，同时补齐第 2 行和第 1、2 列。',
    },
    {
      id: '2-6',
      chapter: 2,
      title: '林深见鹿',
      subtitle: '用蛇形、横三和横四连消三次并清空棋盘',
      board: [
        '..######',
        '#..#####',
        '........',
        '........',
        '#####...',
        '........',
        '####....',
        '........',
      ],
      trays: [
        ['s-h', 'h3', 'h4'],
        ['sq2', 'l3-a', 'h3'],
      ],
      goal: { clearBoard: true, combo: 3 },
      par: 3,
      maxMoves: 5,
      hint: '先把蛇形放在左上角，再依次清掉下方两行。',
    },
  ].map(freezeLevel),
);

export const LEVEL_BY_ID = Object.freeze(Object.fromEntries(LEVELS.map((level) => [level.id, level])));
export const LEVEL_IDS = Object.freeze(LEVELS.map((level) => level.id));

/** 每关参考解：[槽位, 形状 id, 行, 列] 依次操作。par 等于参考解步数。 */
export const LEVEL_SOLUTIONS = Object.freeze({
  '1-1': Object.freeze([[0, 'h3', 0, 5]]),
  '1-2': Object.freeze([[0, 'sq2', 0, 0]]),
  '1-3': Object.freeze([
    [0, 'h3', 0, 5],
    [1, 'h3', 2, 5],
    [2, 'h3', 4, 5],
  ]),
  '1-4': Object.freeze([
    [0, 'h3', 0, 5],
    [1, 'h3', 2, 5],
  ]),
  '1-5': Object.freeze([
    [0, 'h3', 0, 5],
    [1, 'h3', 2, 5],
  ]),
  '1-6': Object.freeze([
    [0, 'rect23', 0, 5],
    [1, 'rect23', 4, 5],
  ]),
  '2-1': Object.freeze([
    [0, 'h3', 0, 5],
    [1, 'h3', 2, 5],
    [2, 'h3', 4, 5],
    [0, 'h3', 6, 5],
  ]),
  '2-2': Object.freeze([
    [0, 'h3', 0, 5],
    [1, 'h3', 2, 5],
    [2, 'h3', 4, 5],
    [0, 'h3', 6, 5],
  ]),
  '2-3': Object.freeze([
    [0, 'h3', 5, 5],
    [1, 'l4-a', 5, 0],
  ]),
  '2-4': Object.freeze([
    [0, 'h3', 0, 5],
    [1, 'h4', 2, 4],
    [2, 'h3', 4, 5],
    [0, 'h4', 6, 4],
  ]),
  '2-5': Object.freeze([
    [0, 'l3-a', 0, 0],
    [1, 'h3', 3, 0],
  ]),
  '2-6': Object.freeze([
    [0, 's-h', 0, 0],
    [1, 'h3', 4, 5],
    [2, 'h4', 6, 4],
  ]),
});

const ACTIVE_SHAPE_IDS = new Set(SHAPES.map((shape) => shape.id));
const GOAL_KEYS = new Set(['lines', 'single', 'combo', 'clearBoard', 'cells']);

export function getLevel(levelId) {
  return LEVEL_BY_ID[levelId] || null;
}

export function boardRowsToCells(rows) {
  return rows.flatMap((row) => [...row].map((ch) => (ch === '.' ? 0 : 1)));
}

/**
 * 把关卡字符串盘面转成运行态棋盘：预置木块按四连通分组分配 tileId（只影响视觉分组），
 * 同时返回下一个可用 tileId。`*` 与 `#` 一样都是已有木块。
 */
export function buildInitialBoard(level) {
  const rows = level.board;
  const marks = rows.map((row) => [...row].map((ch) => ch !== '.'));
  const board = new Array(64).fill(0);
  let nextId = 1;
  const queue = [];
  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const start = r * 8 + c;
      if (!marks[r][c] || board[start]) continue;
      board[start] = nextId;
      queue.length = 0;
      queue.push([r, c]);
      for (let head = 0; head < queue.length; head += 1) {
        const [cr, cc] = queue[head];
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nr = cr + dr;
          const nc = cc + dc;
          if (nr < 0 || nr >= 8 || nc < 0 || nc >= 8) continue;
          const ni = nr * 8 + nc;
          if (!marks[nr][nc] || board[ni]) continue;
          board[ni] = nextId;
          queue.push([nr, nc]);
        }
      }
      nextId += 1;
    }
  }
  return { board, nextTileId: nextId };
}

function hasInitialFullLine(rows) {
  const filled = rows.map((row) => [...row].map((ch) => ch !== '.'));
  for (let r = 0; r < 8; r += 1) {
    if (filled[r].every(Boolean)) return `第 ${r + 1} 行初始已满`;
  }
  for (let c = 0; c < 8; c += 1) {
    if (filled.every((row) => row[c])) return `第 ${c + 1} 列初始已满`;
  }
  return null;
}

/** 静态校验单关，返回错误字符串数组；空数组表示合法。 */
export function validateLevel(level) {
  const errors = [];
  const tag = level && level.id ? level.id : '(无 id)';
  const err = (message) => errors.push(`${tag}: ${message}`);
  if (!level || typeof level !== 'object') {
    return ['关卡必须是对象'];
  }
  if (typeof level.id !== 'string' || !/^\d+-\d+$/.test(level.id)) err('id 应形如 1-1');
  if (!Number.isInteger(level.chapter) || level.chapter < 1) err('chapter 必须为正整数');
  if (typeof level.title !== 'string' || !level.title.trim()) err('缺少 title');
  if (typeof level.subtitle !== 'string' || !level.subtitle.trim()) err('缺少 subtitle');
  if (typeof level.hint !== 'string' || !level.hint.trim()) err('缺少 hint');
  if (!Number.isInteger(level.par) || level.par < 1) err('par 必须为正整数');
  if (!Number.isInteger(level.maxMoves) || level.maxMoves < 1) err('maxMoves 必须为正整数');
  if (Number.isInteger(level.par) && Number.isInteger(level.maxMoves) && level.maxMoves !== level.par + 2) {
    err('maxMoves 必须等于 par + 2');
  }

  if (!Array.isArray(level.board) || level.board.length !== 8) {
    err('board 必须为 8 行');
  } else if (level.board.some((row) => typeof row !== 'string' || row.length !== 8 || /[^#.*]/.test(row))) {
    err('board 每行必须为 8 个字符，仅含 # . *');
  } else {
    const full = hasInitialFullLine(level.board);
    if (full) err(full);
  }

  if (!Array.isArray(level.trays) || !level.trays.length) {
    err('trays 必须为非空数组');
  } else {
    level.trays.forEach((tray, i) => {
      if (!Array.isArray(tray) || tray.length !== 3) {
        err(`第 ${i + 1} 组手牌必须恰好 3 块`);
        return;
      }
      for (const id of tray) {
        if (typeof id !== 'string' || !SHAPE_BY_ID[id]) err(`第 ${i + 1} 组含未知形状 ${String(id)}`);
        else if (!ACTIVE_SHAPE_IDS.has(id)) err(`第 ${i + 1} 组形状 ${id} 不在当前启用池`);
      }
    });
    if (Number.isInteger(level.maxMoves) && level.maxMoves > level.trays.length * 3) {
      err('手牌总数不足以支撑 maxMoves');
    }
  }

  if (!level.goal || typeof level.goal !== 'object' || Array.isArray(level.goal)) {
    err('goal 必须为对象');
  } else {
    const keys = Object.keys(level.goal).filter((key) => level.goal[key] !== undefined);
    if (!keys.length) err('goal 至少需要一个条件');
    for (const key of keys) {
      if (!GOAL_KEYS.has(key)) err(`未知目标条件 ${key}`);
    }
    for (const key of ['lines', 'single', 'combo']) {
      if (level.goal[key] !== undefined && (!Number.isInteger(level.goal[key]) || level.goal[key] < 1)) {
        err(`${key} 必须为正整数`);
      }
    }
    if (level.goal.clearBoard !== undefined && level.goal.clearBoard !== true) {
      err('clearBoard 只能为 true 或不填');
    }
    let goalCells = null;
    if (level.goal.cells !== undefined) {
      if (!Array.isArray(level.goal.cells) || !level.goal.cells.length) {
        err('cells 必须为非空索引数组');
      } else if (level.goal.cells.some((i) => !Number.isInteger(i) || i < 0 || i > 63)) {
        err('cells 含越界索引');
      } else if (new Set(level.goal.cells).size !== level.goal.cells.length) {
        err('cells 含重复索引');
      } else {
        goalCells = new Set(level.goal.cells);
      }
    }
    if (Array.isArray(level.board) && level.board.length === 8 && level.board.every((r) => typeof r === 'string' && r.length === 8)) {
      const marked = new Set();
      for (let r = 0; r < 8; r += 1) {
        for (let c = 0; c < 8; c += 1) {
          if (level.board[r][c] === '*') marked.add(r * 8 + c);
        }
      }
      if (goalCells) {
        for (const i of goalCells) {
          const ch = level.board[Math.floor(i / 8)][i % 8];
          if (ch !== '*') err(`标记格 ${i} 必须落在初始已有木块上且用 * 标出`);
        }
        for (const i of marked) {
          if (!goalCells.has(i)) err(`盘面标记格 ${i} 未列入 goal.cells`);
        }
      } else if (marked.size) {
        err('盘面存在 * 标记格但 goal.cells 未声明');
      }
    }
  }
  return errors;
}

export function validateLevels(levels = LEVELS) {
  if (!Array.isArray(levels) || !levels.length) return ['关卡列表为空'];
  const errors = [];
  const seen = new Set();
  for (const level of levels) {
    if (level && seen.has(level.id)) errors.push(`${level.id}: id 重复`);
    if (level) seen.add(level.id);
    errors.push(...validateLevel(level));
  }
  return errors;
}

function counted(progress, key, target) {
  const raw = Number(progress?.[key] ?? 0);
  return Math.max(0, Math.min(target, Number.isFinite(raw) ? raw : 0));
}

/**
 * 把组合目标展开为带进度的条件数组。
 * progress 需要提供 lines / singleMax / maxCombo / targetsCleared / boardEmpty。
 */
export function goalPartsFor(goal, progress = {}) {
  const parts = [];
  const cleared = Array.isArray(progress.targetsCleared) ? progress.targetsCleared : [];
  for (const key of Object.keys(goal || {})) {
    if (goal[key] === undefined) continue;
    if (key === 'lines') {
      const target = goal.lines;
      const current = counted(progress, 'lines', target);
      parts.push({
        key,
        label: `累计消除 ${target} 条线`,
        current,
        target,
        met: (progress.lines ?? 0) >= target,
        unit: '线',
      });
    } else if (key === 'single') {
      const target = goal.single;
      const current = counted(progress, 'singleMax', target);
      parts.push({
        key,
        label: `单步消除 ${target} 条线`,
        current,
        target,
        met: (progress.singleMax ?? 0) >= target,
        unit: '线',
      });
    } else if (key === 'combo') {
      const target = goal.combo;
      const current = counted(progress, 'maxCombo', target);
      parts.push({
        key,
        label: `达成 ${target} 连击`,
        current,
        target,
        met: (progress.maxCombo ?? 0) >= target,
        unit: '连击',
      });
    } else if (key === 'clearBoard') {
      const met = Boolean(progress.boardEmpty);
      parts.push({
        key,
        label: '清空整盘',
        current: met ? 1 : 0,
        target: 1,
        met,
        unit: '项',
      });
    } else if (key === 'cells') {
      const cells = Array.isArray(goal.cells) ? goal.cells : [];
      const target = cells.length;
      const clearedSet = new Set(cleared);
      const current = cells.reduce((n, index) => n + (clearedSet.has(index) ? 1 : 0), 0);
      parts.push({
        key,
        label: `清除 ${target} 个标记格`,
        current,
        target,
        met: target > 0 && current >= target,
        unit: '格',
      });
    }
  }
  return parts;
}

export function goalMetFor(goal, progress) {
  const parts = goalPartsFor(goal, progress);
  return parts.length > 0 && parts.every((part) => part.met);
}

/** 模式说明里使用的简短目标文案，例如「累计消除 3 条线」。 */
export function goalSummary(goal) {
  return goalPartsFor(goal, {}).map((part) => part.label).join(' · ');
}

/** 模式栏窄条使用的紧凑目标文案，保留关键词并尽量单行显示。 */
export function goalShortSummary(goal) {
  const parts = [];
  for (const key of Object.keys(goal || {})) {
    if (goal[key] === undefined) continue;
    if (key === 'lines') parts.push(`消除 ${goal.lines} 线`);
    else if (key === 'single') parts.push(`单步 ${goal.single} 线`);
    else if (key === 'combo') parts.push(`${goal.combo} 连击`);
    else if (key === 'clearBoard') parts.push('清空整盘');
    else if (key === 'cells') parts.push(`清除 ${goal.cells.length} 枚叶印`);
  }
  return parts.join(' · ');
}

/** 底部提示与无障碍说明使用的实时进度文案。 */
export function formatGoalProgress(parts) {
  return parts
    .map((part) => {
      if (part.key === 'cells') return `叶印 ${part.current}/${part.target}`;
      if (part.key === 'clearBoard') return `清盘 ${part.met ? '已完成' : '未完成'}`;
      if (part.key === 'lines') return `消线 ${part.current}/${part.target}`;
      if (part.key === 'single') return `单步 ${part.current}/${part.target} 线`;
      if (part.key === 'combo') return `连击 ${part.current}/${part.target}`;
      return `${part.current}/${part.target}`;
    })
    .join(' · ');
}

/**
 * 星级：在 par 内完成为 3 星；超过 par 但未超过 maxMoves 为 2 星；
 * 超过 maxMoves 仍达成目标则保留 1 星（正常失败判定下不会出现，留给未来更宽松的关卡）。
 */
export function starsFor(level, moves) {
  if (!Number.isFinite(moves) || moves <= 0) return 0;
  if (moves <= level.par) return 3;
  if (moves <= level.maxMoves) return 2;
  return 1;
}

/* 模块加载即校验，防止坏数据进入构建产物。 */
const LEVEL_DATA_ERRORS = validateLevels(LEVELS);
if (LEVEL_DATA_ERRORS.length) {
  throw new Error(`关卡数据校验失败：\n${LEVEL_DATA_ERRORS.join('\n')}`);
}
