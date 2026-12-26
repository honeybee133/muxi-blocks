/**
 * 木息方块 · 规则引擎
 *
 * 纯逻辑、无 DOM、可序列化。核心规则为经典 8×8 方块消除玩法：
 *   - 8×8 棋盘，一次给出 3 块，不能旋转；
 *   - 三块全部放下后补满下一组；
 *   - 每放 1 格 +1 分；
 *   - 填满任意整行或整列即消除，同时消 n 条线的奖励为 10·n(n+1)/2；
 *   - 连续每一步都消线时，连击 +1，消线奖励乘以当前连击数；某一步未消线则连击归零；
 *   - 开局棋盘带随机预置方块场景，初始手牌按权重随机抽取；首次消线额外 +50；
 *   - 每局有一个随机开局系数；另按当前分数自动进入 6 档难度（0/1000/1600/2200/2800/3600）：
 *     形状权重、清线目标与清风收尾随档位收紧，档位只影响后台规则、不向玩家提示；
 *   - 生成 10 种常规矩形/直条 + 拐角/L/J/T/S/Z 共 30 种形状，不生成 1/2 格与五格异形；
 *     任意档位所有形状权重都大于 0；
 *   - 各档位按概率出现“连锁手牌”：三块按顺序链接，当前块必须整块消除才能解锁下一块；
 *   - 补牌强制保证存在“三块依次合法放下且至少消除一条线”的顺序，避免无解手牌；
 *   - 当前手牌与补牌都无法放置时游戏结束。
 */
import { SHAPES, SHAPE_BY_ID, getShape } from './shapes.js';
import { PRNG, hashSeed } from './rng.js';

export const BOARD_SIZE = 8;
export const CELL_COUNT = BOARD_SIZE * BOARD_SIZE;
export const STATE_VERSION = 1;
/** 首次消线的“开门红”奖励分（不计入连击倍率） */
export const OPENING_BONUS = 50;
/**
 * 清风收尾：消线后如果整盘只剩不超过这么多格木块，自动全部清掉并按清屏计算。
 * 让“清屏”不再要求玩家把最后零散木块也恰好凑成整行/整列，显著提高清屏出现概率。
 */
export const SWEEP_CLEAR_MAX = 7;
export const SWEEP_COOLDOWN_MOVES = 9;

/**
 * 分数难度档位（按本局当前分数自动提升，不向玩家显示档位提示）。
 * - 形状权重倍率始终大于 0：任意档位下 30 种启用形状都有概率出现；
 * - `chainChance`：每次生成手牌/补牌时尝试构造“连锁手牌”的概率（各档均大于 0，逐档提高）；
 * - `sweepMax/sweepCooldown`：清风收尾门槛随档位收紧。
 */
export const DIFFICULTY_TIERS = Object.freeze([
  Object.freeze({
    at: 0,
    name: '轻松',
    minMissing: 0,
    easyFactor: 1,
    awkwardFactor: 1,
    largeFactor: 1,
    sweepMax: SWEEP_CLEAR_MAX,
    sweepCooldown: SWEEP_COOLDOWN_MOVES,
    chainChance: 0.08,
  }),
  Object.freeze({
    at: 1000,
    name: '进阶',
    minMissing: 2,
    easyFactor: 0.88,
    awkwardFactor: 1.1,
    largeFactor: 1.05,
    sweepMax: 6,
    sweepCooldown: 10,
    chainChance: 0.12,
  }),
  Object.freeze({
    at: 1600,
    name: '挑战',
    minMissing: 3,
    easyFactor: 0.76,
    awkwardFactor: 1.2,
    largeFactor: 1.1,
    sweepMax: 5,
    sweepCooldown: 11,
    chainChance: 0.17,
  }),
  Object.freeze({
    at: 2200,
    name: '困难',
    minMissing: 4,
    easyFactor: 0.64,
    awkwardFactor: 1.3,
    largeFactor: 1.15,
    sweepMax: 4,
    sweepCooldown: 12,
    chainChance: 0.23,
  }),
  Object.freeze({
    at: 2800,
    name: '高压',
    minMissing: 5,
    easyFactor: 0.52,
    awkwardFactor: 1.4,
    largeFactor: 1.2,
    sweepMax: 3,
    sweepCooldown: 13,
    chainChance: 0.3,
  }),
  Object.freeze({
    at: 3600,
    name: '极限',
    minMissing: 6,
    easyFactor: 0.4,
    awkwardFactor: 1.5,
    largeFactor: 1.3,
    sweepMax: 3,
    sweepCooldown: 14,
    chainChance: 0.4,
  }),
]);

/** 按本局当前分数计算难度档位下标（0–5，异常分数回退到 0 档）。 */
export function difficultyTierForScore(score = 0) {
  const value = Number(score);
  const safe = Number.isFinite(value) ? value : 0;
  let tier = 0;
  for (let i = 0; i < DIFFICULTY_TIERS.length; i += 1) {
    if (safe >= DIFFICULTY_TIERS[i].at) tier = i;
  }
  return tier;
}

/** 某档位的清风收尾规则；档位参数越界时夹到有效范围。 */
export function sweepRuleForTier(tier = 0) {
  const value = Number.isInteger(tier) ? tier : Math.trunc(Number(tier) || 0);
  const index = Math.max(0, Math.min(DIFFICULTY_TIERS.length - 1, value));
  const cfg = DIFFICULTY_TIERS[index];
  return { max: cfg.sweepMax, cooldown: cfg.sweepCooldown };
}

/**
 * 每局随机难度/清屏系数范围（0=更宽松、1=更苛刻）。
 * 实际值在 _newGame 中按种子确定性抽取并写入快照，避免每局开局都一样简单。
 */
export const DIFFICULTY_MIN = 0.05;
export const DIFFICULTY_MAX = 0.55;

/**
 * 开局随机棋盘场景的形状池（保持 9 种常规矩形/直条，开局背景更简洁）。
 * 初始手牌与补牌由 SHAPES 的 30 种形状构造生成。
 */
const OPENING_SCENE_SHAPES = Object.freeze([
  ['h3', 0.55],
  ['v3', 0.55],
  ['h4', 0.4],
  ['v4', 0.4],
  ['h5', 0.2],
  ['v5', 0.2],
  ['sq2', 0.45],
  ['rect23', 0.2],
  ['rect32', 0.2],
]);

/**
 * v1.7 起所有形状从第一手起就可以随机出现，不再做形状解锁门槛（v1.8 沿用）。
 * 保留 shapeUnlockFactor 以兼容旧存档/测试接口（未列出的形状系数恒为 1）。
 */
const SHAPE_PROGRESSION = Object.freeze({});

/** 形状在指定累计落子数下的出现系数：0 未解锁，1 完全体。 */
export function shapeUnlockFactor(shapeId, piecesPlaced = 0) {
  const cfg = SHAPE_PROGRESSION[shapeId];
  if (!cfg) return 1;
  const [unlockAt, ramp] = cfg;
  return Math.max(0, Math.min(1, (piecesPlaced - unlockAt) / ramp));
}

/** 难度阶段（只用于提示与文档，核心规则不依赖阶段名） */
export const STAGES = Object.freeze([
  Object.freeze({ at: 0, name: '暖手' }),
  Object.freeze({ at: 6, name: '渐入佳境' }),
  Object.freeze({ at: 15, name: '得心应手' }),
  Object.freeze({ at: 24, name: '全面挑战' }),
]);

export function stageIndexFor(piecesPlaced = 0) {
  let idx = 0;
  for (let i = 0; i < STAGES.length; i += 1) {
    if (piecesPlaced >= STAGES[i].at) idx = i;
  }
  return idx;
}

/** 导出给测试与每日模式使用 */
export { SHAPES, SHAPE_BY_ID };

export function emptyBoard() {
  return new Array(CELL_COUNT).fill(0);
}

export function countFilled(board) {
  let n = 0;
  for (let i = 0; i < CELL_COUNT; i += 1) if (board[i]) n += 1;
  return n;
}

export function canPlace(board, shape, row, col) {
  if (row < 0 || col < 0 || row + shape.h > BOARD_SIZE || col + shape.w > BOARD_SIZE) return false;
  for (const [dr, dc] of shape.cells) {
    if (board[(row + dr) * BOARD_SIZE + (col + dc)]) return false;
  }
  return true;
}

/** 返回某形状在棋盘上的所有合法左上角 */
export function findPlacements(board, shape) {
  const result = [];
  for (let row = 0; row <= BOARD_SIZE - shape.h; row += 1) {
    for (let col = 0; col <= BOARD_SIZE - shape.w; col += 1) {
      if (canPlace(board, shape, row, col)) result.push({ row, col });
    }
  }
  return result;
}

/** 容错吸附半径：半个格子（每轴最多偏离 0.5 格），相当于正常的就近取整，不跨格找空位 */
export const SNAP_TOLERANCE_CELLS = 0.5;

/**
 * 在预期落点（可以是小数）附近寻找最近的合法左上角。
 * 候选格与原始预期位置的行/列偏移都不能超过 tolerance（默认半格）；预判格合法就吸附到它，
 * 压在已占用格/越界时不会跳到相邻空位。多个候选（只会在边界并列）取欧氏距离最近者，
 * 距离相同则按行、列升序。找不到返回 null，不修改棋盘，也不旋转形状。
 */
export function findNearestPlacement(board, shape, desiredRow, desiredCol, tolerance = SNAP_TOLERANCE_CELLS) {
  if (!Number.isFinite(desiredRow) || !Number.isFinite(desiredCol) || !shape) return null;
  if (!Number.isFinite(tolerance) || tolerance < 0) return null;
  const baseRow = Math.round(desiredRow) || 0;
  const baseCol = Math.round(desiredCol) || 0;
  if (
    Math.abs(baseRow - desiredRow) <= tolerance + 1e-9 &&
    Math.abs(baseCol - desiredCol) <= tolerance + 1e-9 &&
    canPlace(board, shape, baseRow, baseCol)
  ) {
    return { row: baseRow, col: baseCol, distance: Math.hypot(baseRow - desiredRow, baseCol - desiredCol) };
  }
  const reach = Math.ceil(tolerance);
  const minRow = Math.max(0, baseRow - reach);
  const maxRow = Math.min(BOARD_SIZE - shape.h, baseRow + reach);
  const minCol = Math.max(0, baseCol - reach);
  const maxCol = Math.min(BOARD_SIZE - shape.w, baseCol + reach);
  let best = null;
  for (let row = minRow; row <= maxRow; row += 1) {
    for (let col = minCol; col <= maxCol; col += 1) {
      if (row === baseRow && col === baseCol) continue;
      if (Math.abs(row - desiredRow) > tolerance + 1e-9 || Math.abs(col - desiredCol) > tolerance + 1e-9) continue;
      if (!canPlace(board, shape, row, col)) continue;
      const distance = Math.hypot(row - desiredRow, col - desiredCol);
      if (!best || distance < best.distance - 1e-9) best = { row, col, distance };
    }
  }
  return best;
}

/** 找出当前棋盘已填满的整行与整列 */
export function fullRowsAndCols(board) {
  const rows = [];
  const cols = [];
  const cells = new Set();
  for (let r = 0; r < BOARD_SIZE; r += 1) {
    let full = true;
    for (let c = 0; c < BOARD_SIZE; c += 1) {
      if (!board[r * BOARD_SIZE + c]) { full = false; break; }
    }
    if (full) {
      rows.push(r);
      for (let c = 0; c < BOARD_SIZE; c += 1) cells.add(r * BOARD_SIZE + c);
    }
  }
  for (let c = 0; c < BOARD_SIZE; c += 1) {
    let full = true;
    for (let r = 0; r < BOARD_SIZE; r += 1) {
      if (!board[r * BOARD_SIZE + c]) { full = false; break; }
    }
    if (full) {
      cols.push(c);
      for (let r = 0; r < BOARD_SIZE; r += 1) cells.add(r * BOARD_SIZE + c);
    }
  }
  return { rows, cols, cells: [...cells].sort((a, b) => a - b) };
}

/** 同时消 lines 条线的奖励：1→10, 2→30, 3→60, 4→100, 5→150, 6→210 */
export function lineBonusFor(lines) {
  if (lines <= 0) return 0;
  return (10 * lines * (lines + 1)) / 2;
}

const ROW_INDEXES = Object.freeze(
  Array.from({ length: BOARD_SIZE }, (_, r) =>
    Object.freeze(Array.from({ length: BOARD_SIZE }, (_, c) => r * BOARD_SIZE + c)),
  ),
);
const COL_INDEXES = Object.freeze(
  Array.from({ length: BOARD_SIZE }, (_, c) =>
    Object.freeze(Array.from({ length: BOARD_SIZE }, (_, r) => r * BOARD_SIZE + c)),
  ),
);

/** 放下这个形状后是否会恰好填满某一行/列（用于生成开局场景时避免预先出现完整线） */
function wouldCompleteLine(board, shape, row, col) {
  const added = new Set();
  for (const [dr, dc] of shape.cells) added.add((row + dr) * BOARD_SIZE + (col + dc));
  const fills = (line) => line.every((i) => board[i] || added.has(i));
  return ROW_INDEXES.some(fills) || COL_INDEXES.some(fills);
}

const ROW_MASKS = Object.freeze(
  ROW_INDEXES.map((line) => line.reduce((m, i) => m | (1n << BigInt(i)), 0n)),
);
const COL_MASKS = Object.freeze(
  COL_INDEXES.map((line) => line.reduce((m, i) => m | (1n << BigInt(i)), 0n)),
);
const LINE_MASKS = Object.freeze([...ROW_MASKS, ...COL_MASKS]);
const PLACEMENT_MASK_CACHE = new Map();

function boardBitmask(board) {
  let mask = 0n;
  for (let i = 0; i < CELL_COUNT; i += 1) {
    if (board[i]) mask |= 1n << BigInt(i);
  }
  return mask;
}

function placementMasksFor(shapeId) {
  let list = PLACEMENT_MASK_CACHE.get(shapeId);
  if (list) return list;
  const shape = getShape(shapeId);
  list = [];
  for (let row = 0; row <= BOARD_SIZE - shape.h; row += 1) {
    for (let col = 0; col <= BOARD_SIZE - shape.w; col += 1) {
      let mask = 0n;
      for (const [dr, dc] of shape.cells) {
        mask |= 1n << BigInt((row + dr) * BOARD_SIZE + col + dc);
      }
      list.push(mask);
    }
  }
  PLACEMENT_MASK_CACHE.set(shapeId, list);
  return list;
}

let PLACEMENT_MASKS_BY_CELL = null;

/** 只包含可生成常规形状：每个格子被哪些 (shapeId, placementMask) 覆盖 */
function activePlacementsByCell() {
  if (PLACEMENT_MASKS_BY_CELL) return PLACEMENT_MASKS_BY_CELL;
  PLACEMENT_MASKS_BY_CELL = Array.from({ length: CELL_COUNT }, () => []);
  for (const shape of SHAPES) {
    const list = placementMasksFor(shape.id);
    for (let k = 0; k < list.length; k += 1) {
      const pm = list[k];
      for (let cell = 0; cell < CELL_COUNT; cell += 1) {
        if (pm & (1n << BigInt(cell))) PLACEMENT_MASKS_BY_CELL[cell].push({ shapeId: shape.id, mask: pm });
      }
    }
  }
  return PLACEMENT_MASKS_BY_CELL;
}

function bitCount(mask) {
  let n = 0;
  let x = mask;
  while (x !== 0n) {
    x &= x - 1n;
    n += 1;
  }
  return n;
}

function firstSetBitIndex(mask) {
  for (let i = 0; i < CELL_COUNT; i += 1) {
    if (mask & (1n << BigInt(i))) return i;
  }
  return -1;
}

/** 当前已填充掩码里所有完整行/列的格子掩码 */
function lineClearMaskFor(filled) {
  let clearMask = 0n;
  for (let l = 0; l < LINE_MASKS.length; l += 1) {
    const line = LINE_MASKS[l];
    if ((filled & line) === line) clearMask |= line;
  }
  return clearMask;
}

/** 在占用掩码上加入一块，并同时清掉所有被填满的行/列；返回新掩码与本次消线掩码 */
function applyPieceOnMask(occ, pieceMask) {
  const filled = occ | pieceMask;
  const clearMask = lineClearMaskFor(filled);
  return { mask: clearMask === 0n ? filled : filled & ~clearMask, clearMask };
}

function placementMaskAt(shape, row, col) {
  let mask = 0n;
  for (const [dr, dc] of shape.cells) {
    mask |= 1n << BigInt((row + dr) * BOARD_SIZE + col + dc);
  }
  return mask;
}

/**
 * 落子是否会把该块“整块消除”：至少消一条线，且该块占用的每一格都在本次消线里。
 * 连锁手牌用这个严格条件判断“上一块消除才能放下下一块”。
 */
function placementClearsWholePiece(board, shape, row, col) {
  if (!canPlace(board, shape, row, col)) return false;
  const occ = boardBitmask(board);
  const pieceMask = placementMaskAt(shape, row, col);
  const clearMask = lineClearMaskFor(occ | pieceMask);
  return clearMask !== 0n && (pieceMask & ~clearMask) === 0n;
}

const EASY_TIER_SHAPE_IDS = new Set(['h3', 'v3', 'h4', 'v4', 'sq2']);

function isAwkwardTierShape(id) {
  return id.startsWith('l4-') || id.startsWith('t-') || id.startsWith('s-') || id.startsWith('z-');
}

function tierShapeKind(shape) {
  if (EASY_TIER_SHAPE_IDS.has(shape.id)) return 'easy';
  if (shape.area >= 5) return 'large';
  if (isAwkwardTierShape(shape.id)) return 'awkward';
  return 'neutral';
}

/**
 * 检查一组手牌是否存在一个摆放顺序可以把三块全部合法放下。
 * requireClear=true 时还要求该顺序中至少消掉一条线。
 * requireFullClear=true 时要求这一顺序最终把整个棋盘清空（清屏）。
 * 用 64 位掩码做落子/消线的模拟，并以预算限制搜索节点，避免补牌生成卡顿。
 */
function canPlaceSequence(
  occupancyMask,
  shapeIds,
  { requireClear = false, requireFullClear = false, budget = 500 } = {},
) {
  const n = shapeIds.length;
  const placements = shapeIds.map((id) => placementMasksFor(id));
  const used = new Array(n).fill(false);
  let budgetLeft = budget;
  const search = (occ, remaining, cleared) => {
    if (remaining === 0) {
      if (requireFullClear) return cleared && occ === 0n;
      return !requireClear || cleared;
    }
    if (budgetLeft <= 0) return false;
    budgetLeft -= 1;
    // 需要“消线”时先尝试立刻消线的落点，使成功路径能更快被找到
    const twoPass = requireClear && !cleared;
    const passCount = twoPass ? 2 : 1;
    for (let pass = 0; pass < passCount; pass += 1) {
      for (let i = 0; i < n; i += 1) {
        if (used[i]) continue;
        const list = placements[i];
        for (let k = 0; k < list.length; k += 1) {
          const pieceMask = list[k];
          if (occ & pieceMask) continue;
          const filled = occ | pieceMask;
          let clearMask = 0n;
          for (let l = 0; l < LINE_MASKS.length; l += 1) {
            const line = LINE_MASKS[l];
            if ((filled & line) === line) clearMask |= line;
          }
          const clears = clearMask !== 0n;
          if (twoPass && ((pass === 0) !== clears)) continue;
          used[i] = true;
          if (search(clears ? filled & ~clearMask : filled, remaining - 1, cleared || clears)) return true;
          used[i] = false;
        }
      }
    }
    return false;
  };
  return search(occupancyMask, n, false);
}

/** 测试/工具用：检查某个棋盘上这组手牌能否依次放下（可选要求过程中消线） */
export function trayIsPlayable(
  board,
  shapeIds,
  { requireClear = false, requireFullClear = false, budget = 5000 } = {},
) {
  return canPlaceSequence(boardBitmask(board), shapeIds, { requireClear, requireFullClear, budget });
}

/**
 * 校验一组有序手牌能否按给定顺序组成“连锁手牌”：
 * 每一步都必须合法放下、至少消一条线，并且该块全部格都被本次消线清除。
 */
export function chainTrayIsPlayable(board, shapeIds, { budget = 5000 } = {}) {
  const occ = boardBitmask(board);
  const n = shapeIds.length;
  let budgetLeft = budget;
  const search = (mask, index) => {
    if (index === n) return true;
    if (budgetLeft <= 0) return false;
    budgetLeft -= 1;
    const shape = getShape(shapeIds[index]);
    const placements = placementMasksFor(shape.id);
    for (let k = 0; k < placements.length; k += 1) {
      const pieceMask = placements[k];
      if (mask & pieceMask) continue;
      const filled = mask | pieceMask;
      const clearMask = lineClearMaskFor(filled);
      if (clearMask === 0n) continue;
      if ((pieceMask & ~clearMask) !== 0n) continue;
      if (search(filled & ~clearMask, index + 1)) return true;
    }
    return false;
  };
  return search(occ, 0);
}

export function dailySeedFor(dateKey) {
  return hashSeed(`muxi-daily:${dateKey}`);
}

export class GameEngine {
  /**
   * @param {{seed?: number, mode?: 'classic'|'daily'}} options
   * @param {object|null} snapshot 从 toJSON() 得到的快照
   */
  constructor(options = {}) {
    if (options.snapshot) {
      this._load(options.snapshot);
      return;
    }
    this._newGame(options.seed ?? (Date.now() >>> 0), options.mode ?? 'classic');
  }

  static fromJSON(snapshot) {
    return new GameEngine({ snapshot });
  }

  _newGame(seed, mode) {
    this.seed = seed >>> 0;
    this.mode = mode;
    this.rng = new PRNG(this.seed);
    this.board = emptyBoard();
    this.pieces = [];
    this.trayNo = 1;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.lines = 0;
    this.piecesPlaced = 0;
    this.moves = 0;
    this.gameOver = false;
    this.nextTileId = 1;
    this.openingClaimed = false;
    this.lastSweepAt = -999;
    this._pendingRescue = null;
    this._pendingChain = false;
    this.chain = null;
    // 每局随机难度/清屏系数：不再保证每局开局都轻松，后续权重也会受它影响。
    this.difficulty = Math.round((DIFFICULTY_MIN + this.rng.next() * (DIFFICULTY_MAX - DIFFICULTY_MIN)) * 1000) / 1000;
    // 开局随机预置方块场景，再随机抽初始手牌。
    this.board = this._seedOpeningBoard();
    this.pieces = this._generateTray();
    this.chain = this._pendingChain ? { active: 0 } : null;
    this._pendingChain = false;
    this._normalizeChain();
    this._pendingRescue = null;
  }

  _load(snapshot) {
    if (!snapshot || snapshot.version !== STATE_VERSION) {
      throw new Error('存档版本不兼容');
    }
    if (!Array.isArray(snapshot.board) || snapshot.board.length !== CELL_COUNT) {
      throw new Error('存档棋盘尺寸不正确');
    }
    if (!Array.isArray(snapshot.pieces) || snapshot.pieces.length !== 3) {
      throw new Error('存档手牌格式不正确');
    }
    for (const id of snapshot.pieces) {
      if (id !== null && !SHAPE_BY_ID[id]) throw new Error(`存档中有未知方块: ${id}`);
    }
    this.seed = (snapshot.seed ?? 1) >>> 0;
    this.mode = snapshot.mode === 'daily' ? 'daily' : 'classic';
    this.rng = PRNG.fromState(snapshot.rngState ?? this.seed);
    this.board = snapshot.board.map((v) => (Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0));
    this.pieces = [...snapshot.pieces];
    this.trayNo = snapshot.trayNo ?? 1;
    this.score = snapshot.score ?? 0;
    this.combo = snapshot.combo ?? 0;
    this.maxCombo = snapshot.maxCombo ?? 0;
    this.lines = snapshot.lines ?? 0;
    this.piecesPlaced = snapshot.piecesPlaced ?? 0;
    this.moves = snapshot.moves ?? 0;
    this.gameOver = Boolean(snapshot.gameOver);
    this.nextTileId = snapshot.nextTileId ?? 1;
    this.openingClaimed = Boolean(snapshot.openingClaimed);
    this.lastSweepAt = Number.isFinite(snapshot.lastSweepAt) ? snapshot.lastSweepAt : -999;
    this._pendingRescue = null;
    this._pendingChain = false;
    this.chain =
      snapshot.chain &&
      Number.isInteger(snapshot.chain.active) &&
      snapshot.chain.active >= 0 &&
      snapshot.chain.active <= 2
        ? { active: snapshot.chain.active }
        : null;
    this.difficulty = Number.isFinite(snapshot.difficulty)
      ? Math.max(0, Math.min(1, snapshot.difficulty))
      : 0.3;
    this._normalizeChain();
  }

  toJSON() {
    return {
      version: STATE_VERSION,
      seed: this.seed,
      mode: this.mode,
      rngState: this.rng.state,
      board: [...this.board],
      pieces: [...this.pieces],
      trayNo: this.trayNo,
      score: this.score,
      combo: this.combo,
      maxCombo: this.maxCombo,
      lines: this.lines,
      piecesPlaced: this.piecesPlaced,
      moves: this.moves,
      gameOver: this.gameOver,
      nextTileId: this.nextTileId,
      openingClaimed: this.openingClaimed,
      lastSweepAt: this.lastSweepAt,
      difficulty: this.difficulty,
      chain: this.chain ? { active: this.chain.active } : null,
    };
  }

  /** 按当前分数自动计算的难度档位下标（0–5）；不写入快照，由 score 推导。 */
  get difficultyTier() {
    return difficultyTierForScore(this.score);
  }

  /** 当前连锁手牌中，某个槽位是否被锁住（只能操作 active 槽）。 */
  isChainLocked(pieceIndex) {
    return Boolean(this.chain && pieceIndex !== this.chain.active);
  }

  /**
   * 连锁手牌的落子限制原因：
   * - 'locked'：不是当前解锁槽；
   * - 'must-clear'：落点合法但无法把当前块整块消除；
   * - null：可以落子（非连锁手牌或满足连锁条件）。
   * 非法落点（越界/占用）返回 null，仍由原有 canPlace/place 处理。
   */
  chainBlockReason(pieceIndex, row, col) {
    if (!this.chain) return null;
    if (pieceIndex !== this.chain.active) return 'locked';
    const shapeId = this.pieces[pieceIndex];
    if (!shapeId) return null;
    const shape = getShape(shapeId);
    if (!canPlace(this.board, shape, row, col)) return null;
    return placementClearsWholePiece(this.board, shape, row, col) ? null : 'must-clear';
  }

  /** 连锁状态下活动块若已无任何“整块消除”的落点，自动解开剩余锁链，避免死局。 */
  _normalizeChain() {
    if (!this.chain) return;
    const active = this.chain.active;
    if (
      !Number.isInteger(active) ||
      active < 0 ||
      active >= this.pieces.length ||
      !this.pieces[active]
    ) {
      this.chain = null;
      return;
    }
    for (let i = 0; i < active; i += 1) {
      if (this.pieces[i]) {
        this.chain = null;
        return;
      }
    }
    const shape = getShape(this.pieces[active]);
    const occ = boardBitmask(this.board);
    const placements = placementMasksFor(shape.id);
    let feasible = false;
    for (let k = 0; k < placements.length; k += 1) {
      const pieceMask = placements[k];
      if (occ & pieceMask) continue;
      const clearMask = lineClearMaskFor(occ | pieceMask);
      if (clearMask !== 0n && (pieceMask & ~clearMask) === 0n) {
        feasible = true;
        break;
      }
    }
    if (!feasible) this.chain = null;
  }

  /** 当前棋盘是否至少还有一个格子可按此形状放下 */
  hasPlacement(shapeId) {
    return findPlacements(this.board, getShape(shapeId)).length > 0;
  }

  allPlacements(shapeId) {
    return findPlacements(this.board, getShape(shapeId));
  }

  /** 当前剩余手牌中是否有任意一块可放 */
  hasAnyMove(pieceIds = this.pieces) {
    return pieceIds.some((id) => id && this.hasPlacement(id));
  }

  _pickWeighted(weights) {
    let total = 0;
    for (const w of weights) total += w;
    let roll = this.rng.next() * total;
    for (let i = 0; i < weights.length; i += 1) {
      roll -= weights[i];
      if (roll <= 0) return i;
    }
    return weights.length - 1;
  }

  /**
   * 按 w 加权选出首个候选，其余候选随机打乱作为回溯顺序。
   * 在每个档位下所有候选权重都 >0，只改变首选概率，不排除任何形状。
   */
  _weightedFirstOrder(items) {
    if (!items.length) return [];
    if (items.length === 1) return items.slice();
    let total = 0;
    for (const item of items) total += item.w > 0 ? item.w : 0;
    if (total <= 0) {
      const shuffled = items.slice();
      for (let i = shuffled.length - 1; i > 0; i -= 1) {
        const j = this.rng.int(i + 1);
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      return shuffled;
    }
    let roll = this.rng.next() * total;
    let firstIndex = items.length - 1;
    for (let i = 0; i < items.length; i += 1) {
      roll -= items[i].w > 0 ? items[i].w : 0;
      if (roll <= 0) {
        firstIndex = i;
        break;
      }
    }
    const order = [items[firstIndex]];
    const rest = [];
    for (let i = 0; i < items.length; i += 1) {
      if (i !== firstIndex) rest.push(items[i]);
    }
    for (let i = rest.length - 1; i > 0; i -= 1) {
      const j = this.rng.int(i + 1);
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    order.push(...rest);
    return order;
  }

  _pickOpeningSceneShape() {
    let total = 0;
    for (const [, weight] of OPENING_SCENE_SHAPES) total += weight;
    let roll = this.rng.next() * total;
    for (const [id, weight] of OPENING_SCENE_SHAPES) {
      roll -= weight;
      if (roll <= 0) return getShape(id);
    }
    return getShape(OPENING_SCENE_SHAPES[0][0]);
  }

  /**
   * 在空棋盘上随机摆放 2–4 组常规矩形木块，形成每局不同的起始场景。
   * 约束：不预先形成完整行/列（避免开局就有待消线），占格上限约 7–10 格。
   */
  _seedOpeningBoard() {
    const board = emptyBoard();
    // v1.6 降低开局负担：只放 2–4 组、最多约 7–10 格，给玩家留出成长与消线空间。
    // 低难度更少更疏；高难度稍多但仍保持可周旋的开放棋盘。
    const clusters = 2 + Math.round(this.difficulty * 2) + this.rng.int(2);
    const maxCells = Math.round(7 + this.difficulty * 6);
    let placed = 0;
    let filled = 0;
    let attempts = 0;
    while (placed < clusters && attempts < 64) {
      attempts += 1;
      const shape = this._pickOpeningSceneShape();
      if (filled + shape.area > maxCells) continue;
      const options = findPlacements(board, shape).filter(
        ({ row, col }) => !wouldCompleteLine(board, shape, row, col),
      );
      if (!options.length) continue;
      const pick = options[this.rng.int(options.length)];
      const tileId = this.nextTileId;
      this.nextTileId += 1;
      for (const [dr, dc] of shape.cells) {
        board[(pick.row + dr) * BOARD_SIZE + pick.col + dc] = tileId;
      }
      filled += shape.area;
      placed += 1;
    }
    if (placed === 0) {
      const r = this.rng.int(BOARD_SIZE);
      const c = this.rng.int(BOARD_SIZE);
      board[r * BOARD_SIZE + c] = this.nextTileId;
      this.nextTileId += 1;
    }
    return board;
  }

  _shapeWeights(occupancy, piecesPlaced = this.piecesPlaced, tier = this.difficultyTier) {
    const pressure = Math.max(0, Math.min(1, (occupancy - 0.36) / 0.64));
    // v1.8：形状池为 30 种（常规 10 + 拐角/L/J/T/S/Z 20）；随机难度系数范围为 0.05–0.55。
    // 权重用于补齐槽位与旧接口；构造式补牌仍以可消线为第一优先。
    const difficulty = Number.isFinite(this.difficulty)
      ? Math.max(0, Math.min(1, this.difficulty))
      : 0.3;
    const easeWindow = 16 - difficulty * 6;
    const easeStrength = 0.85 + (1 - difficulty) * 0.45;
    const ease = Math.max(0, 1 - piecesPlaced / easeWindow) * easeStrength;
    const hardenStart = 18 + (1 - difficulty) * 6;
    const harden = Math.max(
      0,
      Math.min(
        1,
        ((piecesPlaced - hardenStart) / Math.max(10, 56 - hardenStart)) * (0.55 + difficulty * 0.45),
      ),
    );
    const tierIndex = Math.max(
      0,
      Math.min(DIFFICULTY_TIERS.length - 1, Number.isFinite(tier) ? Math.trunc(tier) : 0),
    );
    const tierCfg = DIFFICULTY_TIERS[tierIndex];
    return SHAPES.map((s) => {
      const unlock = shapeUnlockFactor(s.id, piecesPlaced);
      if (unlock <= 0) return 0;
      let w = s.weight * unlock;
      if (ease > 0) {
        if (s.area === 3) w *= 1 + 0.9 * ease;
        else if (s.area === 4) w *= 1 + 0.15 * ease;
        else if (s.area >= 5) w *= 1 - 0.45 * ease;
      }
      if (harden > 0) {
        // 后期仍增加 3 格形状的相对可用性，让棋盘上总有较容易放置的块
        if (s.area === 3) w *= 1 + 0.25 * harden;
        else if (s.area === 4) {
          const awkward4 = s.w > 1 && s.h > 1 && s.id !== 'sq2';
          w *= awkward4 ? 1 + 0.06 * harden : 1 + 0.1 * harden;
        } else if (s.area >= 5) w *= 1 + 0.1 * harden;
        if (s.w >= 4 || s.h >= 4) w *= 1 - 0.14 * harden;
      }
      if (pressure > 0) {
        if (s.area >= 8) w *= 1 - 0.65 * pressure;
        else if (s.area === 7) w *= 1 - 0.55 * pressure;
        else if (s.area === 6) w *= 1 - 0.4 * pressure;
        else if (s.area === 5) w *= 1 - 0.2 * pressure;
        else if (s.area === 3) w *= 1 + 0.22 * pressure;
        if (s.w >= 4 || s.h >= 4) w *= 1 - 0.25 * pressure;
      }
      if (tierIndex > 0) {
        const kind = tierShapeKind(s);
        if (kind === 'easy') w *= tierCfg.easyFactor;
        else if (kind === 'awkward') w *= tierCfg.awkwardFactor;
        else if (kind === 'large') w *= tierCfg.largeFactor;
      }
      return Math.max(w, 0.0001);
    });
  }

  _drawOneShape(weights, avoidId = null) {
    for (let tries = 0; tries < 4; tries += 1) {
      const id = SHAPES[this._pickWeighted(weights)].id;
      if (id !== avoidId) return id;
    }
    return SHAPES[this._pickWeighted(weights)].id;
  }

  _drawTray(occupancy) {
    const weights = this._shapeWeights(occupancy, this.piecesPlaced);
    const picks = [];
    for (let i = 0; i < 3; i += 1) {
      picks.push(this._drawOneShape(weights, picks[picks.length - 1] ?? null));
    }
    return picks;
  }

  /**
   * 生成下一组 3 块。
   * v1.6 可解性保证：
   *   1. 优先挑选“存在某个顺序，把三块依次合法放下且过程中至少消掉一条线”的手牌；
   *   2. 找不到时，至少保证三块能依次合法放下（不会刚补牌就因随机组合直接死局）；
   *   3. 极端情况下退回到“至少一块当前可放”的兜底。
   */
  _constructPlayableTray(occupiedMask) {
    const occupancy = countFilled(this.board) / CELL_COUNT;
    const weights = this._shapeWeights(occupancy, this.piecesPlaced);
    const candidates = [];
    for (let i = 0; i < SHAPES.length; i += 1) {
      if (weights[i] > 0) candidates.push({ id: SHAPES[i].id, w: weights[i] });
    }
    for (let attempt = 0; attempt < 36; attempt += 1) {
      let mask = occupiedMask;
      const picked = [];
      let ok = true;
      for (let slot = 0; slot < 3; slot += 1) {
        const options = [];
        for (const item of candidates) {
          const list = placementMasksFor(item.id);
          const legal = [];
          for (let k = 0; k < list.length; k += 1) {
            if (!(mask & list[k])) legal.push(list[k]);
          }
          if (legal.length) options.push({ ...item, legal });
        }
        if (!options.length) {
          ok = false;
          break;
        }
        let total = 0;
        for (const opt of options) total += opt.w;
        let roll = this.rng.next() * total;
        let chosen = options[options.length - 1];
        for (const opt of options) {
          roll -= opt.w;
          if (roll <= 0) {
            chosen = opt;
            break;
          }
        }
        // 优先选择能立刻消线的落点（模拟），让构建出的手牌更容易获得正反馈
        const clearing = [];
        for (const pm of chosen.legal) {
          const filled = mask | pm;
          let clearMask = 0n;
          for (let l = 0; l < LINE_MASKS.length; l += 1) {
            const line = LINE_MASKS[l];
            if ((filled & line) === line) clearMask |= line;
          }
          if (clearMask !== 0n) clearing.push({ filled, clearMask });
        }
        if (clearing.length) {
          const pick = clearing[this.rng.int(clearing.length)];
          mask = pick.filled & ~pick.clearMask;
        } else {
          mask |= chosen.legal[this.rng.int(chosen.legal.length)];
        }
        picked.push(chosen.id);
      }
      if (ok) return picked;
    }
    return null;
  }

  /** 在已消线后的掩码上继续补随机可放形状，供可消除构造收尾 */
  _appendPlaceableShapes(mask, needed, activeChoices) {
    const extras = [];
    let occ = mask;
    for (let slot = 0; slot < needed; slot += 1) {
      const options = [];
      for (const item of activeChoices) {
        const legal = [];
        const list = placementMasksFor(item.id);
        for (let k = 0; k < list.length; k += 1) {
          if (!(occ & list[k])) legal.push(list[k]);
        }
        if (legal.length) options.push({ id: item.id, w: item.w, legal });
      }
      if (!options.length) return null;
      let total = 0;
      for (const opt of options) total += opt.w;
      let roll = this.rng.next() * total;
      let chosen = options[options.length - 1];
      for (const opt of options) {
        roll -= opt.w;
        if (roll <= 0) {
          chosen = opt;
          break;
        }
      }
      const pm = chosen.legal[this.rng.int(chosen.legal.length)];
      occ = applyPieceOnMask(occ, pm).mask;
      extras.push(chosen.id);
    }
    return extras;
  }

  /**
   * 构造连锁手牌：寻找有序三块，使得每一步都合法、至少消一条线，
   * 且本次落下的这块全部格都被本次消线清除（整块消除）。
   * 全部 30 种启用形状的权重都 >0，只影响选择概率；失败则回退普通可消线手牌。
   */
  _constructChainTray(occupiedMask, tier = this.difficultyTier) {
    const tierIndex = Math.max(
      0,
      Math.min(DIFFICULTY_TIERS.length - 1, Number.isFinite(tier) ? Math.trunc(tier) : 0),
    );
    const occupancy = countFilled(this.board) / CELL_COUNT;
    const weights = this._shapeWeights(occupancy, this.piecesPlaced, tierIndex);
    const active = [];
    for (let i = 0; i < SHAPES.length; i += 1) {
      if (weights[i] > 0) active.push({ id: SHAPES[i].id, w: weights[i] });
    }
    if (!active.length) return null;
    let budget = 480;
    const picked = [];
    const search = (mask) => {
      if (picked.length === 3) return true;
      if (budget <= 0) return false;
      budget -= 1;
      const moves = [];
      const seen = new Set();
      for (const item of active) {
        const placements = placementMasksFor(item.id);
        for (let k = 0; k < placements.length; k += 1) {
          const pieceMask = placements[k];
          if (mask & pieceMask) continue;
          const filled = mask | pieceMask;
          const clearMask = lineClearMaskFor(filled);
          if (clearMask === 0n) continue;
          if ((pieceMask & ~clearMask) !== 0n) continue;
          const next = filled & ~clearMask;
          const key = `${item.id}:${next}`;
          if (seen.has(key)) continue;
          seen.add(key);
          moves.push({ id: item.id, next, w: item.w });
        }
      }
      if (!moves.length) return false;
      const ordered = this._weightedFirstOrder(moves);
      for (const move of ordered) {
        picked.push(move.id);
        if (search(move.next)) return true;
        picked.pop();
        if (budget <= 0) break;
      }
      return false;
    };
    return search(occupiedMask) ? picked.slice() : null;
  }

  /**
   * 构造兜底：直接以“填满并消除某条行/列”为目标搜索最多三块已启用形状。
   * 每次只尝试覆盖目标线上某个空格，显著收窄分支；成功时返回实际可消线的 3 块。
   */
  _constructClearableTray(occupiedMask, tier = this.difficultyTier) {
    const tierIndex = Math.max(
      0,
      Math.min(DIFFICULTY_TIERS.length - 1, Number.isFinite(tier) ? Math.trunc(tier) : 0),
    );
    const tierCfg = DIFFICULTY_TIERS[tierIndex];
    const occupancy = countFilled(this.board) / CELL_COUNT;
    const weights = this._shapeWeights(occupancy, this.piecesPlaced, tierIndex);
    const active = [];
    for (let i = 0; i < SHAPES.length; i += 1) {
      if (weights[i] > 0) active.push({ id: SHAPES[i].id, w: weights[i] });
    }
    if (!active.length) return null;
    const weightById = new Map(active.map((item) => [item.id, item.w]));
    const byCell = activePlacementsByCell();
    const targets = [];
    for (let l = 0; l < LINE_MASKS.length; l += 1) {
      const lm = LINE_MASKS[l];
      const missing = bitCount(lm & ~occupiedMask);
      if (missing > 0) targets.push({ lm, missing });
    }
    targets.sort((a, b) => a.missing - b.missing);
    // 高档位优先尝试缺口更大的目标线，失败后再回退到其余线，保证仍然可消线。
    const orderedTargets =
      tierIndex > 0
        ? [
            ...targets.filter((t) => t.missing >= tierCfg.minMissing),
            ...targets.filter((t) => t.missing < tierCfg.minMissing),
          ]
        : targets;
    for (const { lm } of orderedTargets) {
      let budget = 260;
      const picked = [];
      const search = (occ) => {
        if (budget <= 0) return null;
        budget -= 1;
        const missing = lm & ~occ;
        const cell = firstSetBitIndex(missing);
        if (cell < 0) return null;
        const candidates = byCell[cell];
        if (!candidates.length) return null;
        // 档位 0 保留原有随机起点顺序；更高档位用加权首选 + 其余随机打乱。
        const orderedCandidates =
          tierIndex > 0
            ? this._weightedFirstOrder(
                candidates.map((c) => ({
                  shapeId: c.shapeId,
                  mask: c.mask,
                  w: weightById.get(c.shapeId) ?? 0.0001,
                })),
              )
            : null;
        const offset = tierIndex > 0 ? 0 : this.rng.int(candidates.length);
        for (let step = 0; step < candidates.length; step += 1) {
          const c = tierIndex > 0 ? orderedCandidates[step] : candidates[(offset + step) % candidates.length];
          if (occ & c.mask) continue;
          const next = applyPieceOnMask(occ, c.mask);
          const usedCount = picked.length + 1;
          if ((next.clearMask & lm) !== 0n) {
            const extras = this._appendPlaceableShapes(next.mask, 3 - usedCount, active);
            if (extras) return [...picked, c.shapeId, ...extras];
          } else if (usedCount < 3) {
            picked.push(c.shapeId);
            const found = search(next.mask);
            if (found) return found;
            picked.pop();
          }
        }
        return null;
      };
      const found = search(occupiedMask);
      if (found) return found;
    }
    return null;
  }

  /**
   * 清风整理：当前棋盘已找不到任何三块可消线组合时，移走少量挡路木块
   * 直到能构造出可消线手牌；优先只移 1 格，再尝试 2 格，最后兜底清空一整条最空的行/列。
   * 返回可用于的新手牌，并把被移走的木块记录到 _pendingRescue 供界面提示。
   */
  _rescueBoardForTray(occupiedMask, tier = this.difficultyTier) {
    const occupied = [];
    for (let i = 0; i < CELL_COUNT; i += 1) {
      if (this.board[i]) occupied.push(i);
    }
    if (!occupied.length) return null;
    const maskWithout = (indexes) => {
      let mask = occupiedMask;
      for (const index of indexes) mask &= ~(1n << BigInt(index));
      return mask;
    };
    const commit = (indexes, tray) => {
      const cells = indexes.map((index) => ({
        index,
        row: Math.floor(index / BOARD_SIZE),
        col: index % BOARD_SIZE,
        tileId: this.board[index],
      }));
      for (const cell of cells) this.board[cell.index] = 0;
      this._pendingRescue = { cells, count: cells.length };
      return tray;
    };
    // 打乱候选格，保留随机性
    const shuffled = [...occupied];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = this.rng.int(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    // 1) 每次只移 1 格，试前 8 个候选
    for (let k = 0; k < Math.min(8, shuffled.length); k += 1) {
      const idx = [shuffled[k]];
      const tray = this._constructClearableTray(maskWithout(idx), tier);
      if (tray) return commit(idx, tray);
    }
    // 2) 移 2 格，试 12 组随机组合
    for (let t = 0; t < 12; t += 1) {
      const a = shuffled[this.rng.int(shuffled.length)];
      const b = shuffled[this.rng.int(shuffled.length)];
      if (a === b) continue;
      const idx = [a, b];
      const tray = this._constructClearableTray(maskWithout(idx), tier);
      if (tray) return commit(idx, tray);
    }
    // 3) 兜底：按占用从少到多清空一整条行/列后重试
    const lines = [];
    for (let l = 0; l < LINE_MASKS.length; l += 1) {
      const lm = LINE_MASKS[l];
      const idx = [];
      for (let i = 0; i < CELL_COUNT; i += 1) {
        if ((lm & (1n << BigInt(i))) && this.board[i]) idx.push(i);
      }
      if (idx.length) lines.push({ idx, count: idx.length });
    }
    lines.sort((a, b) => a.count - b.count);
    for (const line of lines) {
      const tray = this._constructClearableTray(maskWithout(line.idx), tier);
      if (tray) return commit(line.idx, tray);
    }
    // 最后兜底：全部移走（极端盘面），在空盘上一定能构造出可消线的已启用积木
    const allIdx = [...occupied];
    const finalTray = this._constructClearableTray(0n, tier);
    if (finalTray) return commit(allIdx, finalTray);
    return null;
  }

  _generateTray() {
    const tier = this.difficultyTier;
    const occupancy = countFilled(this.board) / CELL_COUNT;
    const occupiedMask = boardBitmask(this.board);
    this._pendingChain = false;
    // 各档位都按概率尝试连锁手牌；构造失败则照常走普通可消线补牌。
    const tierCfg = DIFFICULTY_TIERS[tier];
    if (tierCfg.chainChance > 0 && this.rng.next() < tierCfg.chainChance) {
      const chainTray = this._constructChainTray(occupiedMask, tier);
      if (chainTray) {
        this._pendingChain = true;
        return chainTray;
      }
    }
    // v1.7：构造式生成——直接按目标线选一组必定能消掉至少一行/列的常规积木
    const constructedClear = this._constructClearableTray(occupiedMask, tier);
    if (constructedClear) return constructedClear;
    // 当前棋盘找不到任何可消线三连时，清风整理移走少量挡路木块后重新构造
    const rescued = this._rescueBoardForTray(occupiedMask, tier);
    if (rescued) return rescued;
    let partialCandidate = null;
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const candidate = this._drawTray(occupancy);
      if (candidate[0] === candidate[1] && candidate[1] === candidate[2]) continue;
      if (!candidate.some((id) => this.hasPlacement(id))) continue;
      if (!partialCandidate) partialCandidate = candidate;
      if (canPlaceSequence(occupiedMask, candidate, { requireClear: true, budget: 300 })) return candidate;
    }
    const constructed = this._constructPlayableTray(occupiedMask);
    if (constructed) return constructed;
    if (partialCandidate) return partialCandidate;
    const weights = this._shapeWeights(occupancy, this.piecesPlaced).map((w, i) => (this.hasPlacement(SHAPES[i].id) ? w : 0));
    const hasPlaceable = weights.some((w) => w > 0);
    const tray = this._drawTray(occupancy);
    if (hasPlaceable) {
      const rescueId = SHAPES[this._pickWeighted(weights)].id;
      const slot = this.rng.int(3);
      tray[slot] = rescueId;
    }
    return tray;
  }

  /**
   * 尝试放下第 pieceIndex 块到 (row, col)。
   * 成功时直接推进引擎状态并返回详细事件；非法落子返回 null 且不改变状态。
   */
  place(pieceIndex, row, col) {
    if (this.gameOver) return null;
    const shapeId = this.pieces[pieceIndex];
    if (!shapeId) return null;
    const shape = getShape(shapeId);
    if (!Number.isInteger(row) || !Number.isInteger(col)) return null;
    if (!canPlace(this.board, shape, row, col)) return null;
    if (this.chain) {
      if (pieceIndex !== this.chain.active) return null;
      if (!placementClearsWholePiece(this.board, shape, row, col)) return null;
    }

    const tierBefore = this.difficultyTier;
    const sweepRule = sweepRuleForTier(tierBefore);
    const chainWasActive = Boolean(this.chain);
    const scoreBefore = this.score;
    const comboBefore = this.combo;
    const tileId = this.nextTileId;
    this.nextTileId += 1;

    const placedCells = [];
    for (const [dr, dc] of shape.cells) {
      const r = row + dr;
      const c = col + dc;
      const index = r * BOARD_SIZE + c;
      this.board[index] = tileId;
      placedCells.push({ index, row: r, col: c });
    }

    const { rows, cols, cells: clearedCells } = fullRowsAndCols(this.board);
    const lines = rows.length + cols.length;
    const cleared = clearedCells.map((index) => ({
      index,
      row: Math.floor(index / BOARD_SIZE),
      col: index % BOARD_SIZE,
      tileId: this.board[index],
    }));
    for (const index of clearedCells) this.board[index] = 0;
    let swept = 0;
    if (lines > 0) {
      const residual = [];
      for (let i = 0; i < CELL_COUNT; i += 1) {
        if (this.board[i]) residual.push(i);
      }
      if (
        residual.length > 0 &&
        residual.length <= sweepRule.max &&
        this.moves + 1 - this.lastSweepAt >= sweepRule.cooldown
      ) {
        for (const index of residual) {
          cleared.push({
            index,
            row: Math.floor(index / BOARD_SIZE),
            col: index % BOARD_SIZE,
            tileId: this.board[index],
          });
          this.board[index] = 0;
          swept += 1;
        }
        this.lastSweepAt = this.moves + 1;
      }
    }
    const allClear = lines > 0 && this.board.every((v) => v === 0);

    let comboAfter;
    let lineBonus = 0;
    let multiplier = 0;
    let bonus = 0;
    let openingBonus = 0;
    if (lines > 0) {
      comboAfter = comboBefore + 1;
      lineBonus = lineBonusFor(lines);
      multiplier = comboAfter;
      bonus = lineBonus * multiplier;
      this.lines += lines;
      if (!this.openingClaimed) {
        this.openingClaimed = true;
        openingBonus = OPENING_BONUS;
      }
    } else {
      comboAfter = 0;
    }

    // 清屏：整块 8×8 全空时，基础分按整屏 64 格计（其余落子仍按本次方块格数）
    const base = allClear ? CELL_COUNT : shape.area;
    const gain = base + bonus + openingBonus;
    this.score += gain;
    this.combo = comboAfter;
    this.maxCombo = Math.max(this.maxCombo, comboAfter);
    this.piecesPlaced += 1;
    this.moves += 1;
    this.pieces[pieceIndex] = null;
    if (chainWasActive) {
      const next = pieceIndex + 1;
      this.chain = next < this.pieces.length && this.pieces[next] ? { active: next } : null;
      this._normalizeChain();
    }

    let trayRefilled = false;
    let rescue = null;
    if (this.pieces.every((id) => id === null)) {
      this._pendingRescue = null;
      this.chain = null;
      this.pieces = this._generateTray();
      rescue = this._pendingRescue ? { ...this._pendingRescue } : null;
      this._pendingRescue = null;
      this.chain = this._pendingChain ? { active: 0 } : null;
      this._pendingChain = false;
      this._normalizeChain();
      this.trayNo += 1;
      trayRefilled = true;
    }

    const remaining = this.pieces.filter(Boolean);
    this.gameOver = remaining.length === 0 || !remaining.some((id) => this.hasPlacement(id));

    return {
      ok: true,
      pieceIndex,
      shapeId,
      row,
      col,
      placedCells,
      tileId,
      rows,
      cols,
      lines,
      cleared,
      swept,
      rescue,
      allClear,
      comboBefore,
      comboAfter,
      multiplier,
      base,
      lineBonus,
      bonus,
      openingBonus,
      openingClaimed: this.openingClaimed,
      gain,
      scoreBefore,
      scoreAfter: this.score,
      difficultyTierBefore: tierBefore,
      difficultyTierAfter: this.difficultyTier,
      chainAfter: this.chain ? { active: this.chain.active } : null,
      trayRefilled,
      trayNo: this.trayNo,
      piecesAfter: [...this.pieces],
      gameOver: this.gameOver,
    };
  }
}
