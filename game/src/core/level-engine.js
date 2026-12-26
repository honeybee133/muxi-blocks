/**
 * 木息方块 · 闯关运行态
 *
 * 固定关卡不调用随机开局、随机补牌、清风整理、清风收尾或随机难度系数；
 * 只复用经典规则里的落子合法性、消线、计分与连击结算，并由本运行态持有
 * 固定盘面、固定手牌组与目标进度。
 */
import {
  BOARD_SIZE,
  CELL_COUNT,
  OPENING_BONUS,
  canPlace,
  countFilled,
  findPlacements,
  fullRowsAndCols,
  lineBonusFor,
} from './engine.js';
import { SHAPE_BY_ID } from './shapes.js';
import { hashSeed } from './rng.js';
import {
  LEVEL_BY_ID,
  LEVEL_STATE_VERSION,
  buildInitialBoard,
  goalPartsFor,
  starsFor,
} from './levels.js';

export { LEVEL_STATE_VERSION };

function resolveLevel(levelOrId) {
  if (typeof levelOrId === 'string') {
    const level = LEVEL_BY_ID[levelOrId];
    if (!level) throw new Error(`未知关卡: ${levelOrId}`);
    return level;
  }
  if (levelOrId && typeof levelOrId === 'object' && typeof levelOrId.id === 'string') return levelOrId;
  throw new Error('未知关卡');
}

function badSnapshot(reason) {
  throw new Error(`关卡存档格式不正确：${reason}`);
}

function isNonNegInt(value) {
  return Number.isInteger(value) && value >= 0;
}

export class LevelEngine {
  /**
   * @param {string|object} levelOrId 关卡 id，或用于测试的关卡定义对象
   * @param {{snapshot?: object}} options
   */
  constructor(levelOrId, options = {}) {
    this.level = resolveLevel(levelOrId);
    this.levelId = this.level.id;
    this.seed = hashSeed(`muxi-level:${this.levelId}`);
    if (options.snapshot) this._load(options.snapshot);
    else this._reset();
  }

  static fromJSON(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') badSnapshot('快照不是对象');
    const level = LEVEL_BY_ID[snapshot.levelId];
    if (!level) badSnapshot('未知关卡');
    return new LevelEngine(level, { snapshot });
  }

  _reset() {
    const initial = buildInitialBoard(this.level);
    this.board = initial.board;
    this.nextTileId = initial.nextTileId;
    this.pieces = [...this.level.trays[0]];
    this.trayIndex = 0;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.lines = 0;
    this.singleMax = 0;
    this.piecesPlaced = 0;
    this.moves = 0;
    this.openingClaimed = false;
    this.targetsCleared = [];
    this.status = 'playing';
    this.failReason = null;
    this.stars = 0;
  }

  _load(snapshot) {
    if (snapshot.version !== LEVEL_STATE_VERSION) badSnapshot('版本不兼容');
    if (snapshot.levelId !== this.levelId) badSnapshot('关卡不匹配');
    if (!Array.isArray(snapshot.board) || snapshot.board.length !== CELL_COUNT) badSnapshot('棋盘尺寸不正确');
    if (!snapshot.board.every((v) => isNonNegInt(v))) badSnapshot('棋盘含非法木块');
    if (!Array.isArray(snapshot.pieces) || snapshot.pieces.length !== 3) badSnapshot('手牌格式不正确');
    if (!Number.isInteger(snapshot.trayIndex) || snapshot.trayIndex < 0 || snapshot.trayIndex >= this.level.trays.length) {
      badSnapshot('手牌组序号不正确');
    }
    const expectedTray = this.level.trays[snapshot.trayIndex];
    snapshot.pieces.forEach((id, slot) => {
      if (id === null) return;
      if (typeof id !== 'string' || !SHAPE_BY_ID[id]) badSnapshot('含未知形状');
      if (id !== expectedTray[slot]) badSnapshot('手牌与固定手牌组不一致');
    });
    const ints = ['nextTileId', 'score', 'combo', 'maxCombo', 'lines', 'singleMax', 'piecesPlaced', 'moves', 'stars'];
    for (const key of ints) {
      if (!isNonNegInt(snapshot[key])) badSnapshot(`${key} 不正确`);
    }
    if (snapshot.nextTileId < 1) badSnapshot('nextTileId 不正确');
    if (snapshot.stars > 3) badSnapshot('stars 不正确');
    if (typeof snapshot.openingClaimed !== 'boolean') badSnapshot('openingClaimed 不正确');
    if (!['playing', 'won', 'failed'].includes(snapshot.status)) badSnapshot('status 不正确');
    if (snapshot.failReason !== null && snapshot.failReason !== 'moves' && snapshot.failReason !== 'deadlock') {
      badSnapshot('failReason 不正确');
    }
    if (!Array.isArray(snapshot.targetsCleared)) badSnapshot('targetsCleared 不正确');
    const allowedTargets = new Set(this.level.goal.cells || []);
    const seenTargets = new Set();
    for (const index of snapshot.targetsCleared) {
      if (!Number.isInteger(index) || !allowedTargets.has(index) || seenTargets.has(index)) {
        badSnapshot('targetsCleared 含非法标记格');
      }
      seenTargets.add(index);
    }

    this.board = [...snapshot.board];
    this.pieces = [...snapshot.pieces];
    this.trayIndex = snapshot.trayIndex;
    this.nextTileId = snapshot.nextTileId;
    this.score = snapshot.score;
    this.combo = snapshot.combo;
    this.maxCombo = snapshot.maxCombo;
    this.lines = snapshot.lines;
    this.singleMax = snapshot.singleMax;
    this.piecesPlaced = snapshot.piecesPlaced;
    this.moves = snapshot.moves;
    this.openingClaimed = snapshot.openingClaimed;
    this.targetsCleared = [...snapshot.targetsCleared].sort((a, b) => a - b);
    this.status = snapshot.status;
    this.failReason = snapshot.failReason;
    this.stars = snapshot.stars;
  }

  toJSON() {
    return {
      version: LEVEL_STATE_VERSION,
      levelId: this.levelId,
      board: [...this.board],
      pieces: [...this.pieces],
      trayIndex: this.trayIndex,
      nextTileId: this.nextTileId,
      score: this.score,
      combo: this.combo,
      maxCombo: this.maxCombo,
      lines: this.lines,
      singleMax: this.singleMax,
      piecesPlaced: this.piecesPlaced,
      moves: this.moves,
      openingClaimed: this.openingClaimed,
      targetsCleared: [...this.targetsCleared],
      status: this.status,
      failReason: this.failReason,
      stars: this.stars,
    };
  }

  get gameOver() {
    return this.status !== 'playing';
  }

  get won() {
    return this.status === 'won';
  }

  get failed() {
    return this.status === 'failed';
  }

  get remainingMoves() {
    return Math.max(0, this.level.maxMoves - this.moves);
  }

  get trayNo() {
    return this.trayIndex + 1;
  }

  goalParts() {
    return goalPartsFor(this.level.goal, {
      lines: this.lines,
      singleMax: this.singleMax,
      maxCombo: this.maxCombo,
      targetsCleared: this.targetsCleared,
      boardEmpty: countFilled(this.board) === 0,
    });
  }

  get goalMet() {
    const parts = this.goalParts();
    return parts.length > 0 && parts.every((part) => part.met);
  }

  isTargetCell(index) {
    const cells = this.level.goal.cells;
    return Array.isArray(cells) && cells.includes(index);
  }

  isActiveTarget(index) {
    return Boolean(this.board[index]) && this.isTargetCell(index) && !this.targetsCleared.includes(index);
  }

  hasPlacement(shapeId) {
    return findPlacements(this.board, SHAPE_BY_ID[shapeId]).length > 0;
  }

  allPlacements(shapeId) {
    return findPlacements(this.board, SHAPE_BY_ID[shapeId]);
  }

  hasAnyMove(pieceIds = this.pieces) {
    return pieceIds.some((id) => id && this.hasPlacement(id));
  }

  _canContinue() {
    const remaining = this.pieces.filter(Boolean);
    return remaining.length > 0 && remaining.some((id) => this.hasPlacement(id));
  }

  /**
   * 放下第 pieceIndex 块到 (row, col)。非法落子返回 null，不消耗手牌、不增加步数、不改变状态。
   * 成功时返回与经典引擎兼容的事件对象，并附带闯关目标/星级/胜负字段。
   */
  place(pieceIndex, row, col) {
    if (this.status !== 'playing') return null;
    if (!Number.isInteger(pieceIndex) || pieceIndex < 0 || pieceIndex >= 3) return null;
    const shapeId = this.pieces[pieceIndex];
    if (!shapeId) return null;
    const shape = SHAPE_BY_ID[shapeId];
    if (!shape) return null;
    if (!Number.isInteger(row) || !Number.isInteger(col)) return null;
    if (!canPlace(this.board, shape, row, col)) return null;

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

    const { rows, cols, cells: clearedIndexes } = fullRowsAndCols(this.board);
    const lines = rows.length + cols.length;
    const cleared = clearedIndexes.map((index) => ({
      index,
      row: Math.floor(index / BOARD_SIZE),
      col: index % BOARD_SIZE,
      tileId: this.board[index],
    }));
    for (const index of clearedIndexes) this.board[index] = 0;

    // 闯关模式没有清风收尾：消线后只清掉被填满的行/列，余块保持原样。
    const allClear = lines > 0 && countFilled(this.board) === 0;

    const newTargets = [];
    if (lines > 0) {
      for (const index of clearedIndexes) {
        if (!this.isTargetCell(index) || this.targetsCleared.includes(index)) continue;
        this.targetsCleared.push(index);
        newTargets.push(index);
      }
      if (newTargets.length) this.targetsCleared.sort((a, b) => a - b);
    }

    let comboAfter = 0;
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
      this.singleMax = Math.max(this.singleMax, lines);
      if (!this.openingClaimed) {
        this.openingClaimed = true;
        openingBonus = OPENING_BONUS;
      }
    }
    this.score += allClear ? CELL_COUNT : shape.area;
    this.score += bonus + openingBonus;
    this.combo = comboAfter;
    this.maxCombo = Math.max(this.maxCombo, comboAfter);
    this.piecesPlaced += 1;
    this.moves += 1;
    this.pieces[pieceIndex] = null;

    let trayRefilled = false;
    if (this.pieces.every((id) => id === null) && this.trayIndex + 1 < this.level.trays.length) {
      this.trayIndex += 1;
      this.pieces = [...this.level.trays[this.trayIndex]];
      trayRefilled = true;
    }

    // 优先判定通关：最后一步同时达到步数上限时不能误判失败。
    const goalMet = this.goalMet;
    if (goalMet) {
      this.status = 'won';
      this.failReason = null;
      this.stars = starsFor(this.level, this.moves);
    } else if (this.moves >= this.level.maxMoves) {
      this.status = 'failed';
      this.failReason = 'moves';
      this.stars = 0;
    } else if (!this._canContinue()) {
      this.status = 'failed';
      this.failReason = 'deadlock';
      this.stars = 0;
    }

    const won = this.status === 'won';
    const failed = this.status === 'failed';
    const base = allClear ? CELL_COUNT : shape.area;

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
      swept: 0,
      rescue: null,
      allClear,
      comboBefore,
      comboAfter,
      multiplier,
      base,
      lineBonus,
      bonus,
      openingBonus,
      openingClaimed: this.openingClaimed,
      gain: base + bonus + openingBonus,
      scoreBefore,
      scoreAfter: this.score,
      trayRefilled,
      trayNo: this.trayNo,
      trayIndex: this.trayIndex,
      piecesAfter: [...this.pieces],
      gameOver: won || failed,
      won,
      failed,
      status: this.status,
      failReason: this.failReason,
      goalMet,
      stars: this.stars,
      progress: this.goalParts(),
      targetsCleared: [...this.targetsCleared],
      newTargets,
      remainingMoves: this.remainingMoves,
    };
  }
}
