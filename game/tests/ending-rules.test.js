import { describe, it, expect } from 'vitest';
import { LevelEngine } from '../src/core/level-engine.js';
import { ENDING_FADE_MS, ENDING_PANEL_DELAY_MS, endingKindFor } from '../src/core/ending-rules.js';

function memoryLevel(patch = {}) {
  return {
    id: 'TEST-ENDING',
    chapter: 1,
    title: '终局测试',
    subtitle: '测试用',
    hint: '测试用',
    board: [
      '####....',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
    ],
    trays: [['h3', 'h3', 'h3']],
    goal: { lines: 1 },
    par: 1,
    maxMoves: 3,
    ...patch,
  };
}

describe('终局节奏规则', () => {
  it('无空间渐暗为 3000ms，且暗幕与结算等待使用同一时长', () => {
    expect(ENDING_FADE_MS['no-space']).toBe(3000);
    expect(ENDING_PANEL_DELAY_MS['no-space']).toBe(3000);
  });

  it('仍有合法落点、仅步数用完时使用短过渡', () => {
    const engine = new LevelEngine(memoryLevel({ maxMoves: 1 }));
    const result = engine.place(0, 1, 0);
    expect(result.failed).toBe(true);
    expect(result.failReason).toBe('moves');
    expect(engine.hasAnyMove()).toBe(true);
    expect(endingKindFor(engine, result)).toBe('moves');
    expect(ENDING_FADE_MS.moves).toBeLessThan(ENDING_FADE_MS['no-space']);
  });

  it('棋盘已无落点但步数尚未用完时，归为无空间', () => {
    const engine = new LevelEngine(
      memoryLevel({
        board: Array.from({ length: 8 }, (_, r) =>
          Array.from({ length: 8 }, (_, c) => ((r + c) % 2 === 1 ? '.' : '#')).join(''),
        ),
        trays: [['dot', 'sq2', 'v2']],
        goal: { lines: 1 },
        maxMoves: 5,
      }),
    );
    const result = engine.place(0, 0, 1);
    expect(result.failed).toBe(true);
    expect(result.failReason).toBe('deadlock');
    expect(engine.hasAnyMove()).toBe(false);
    expect(endingKindFor(engine, result)).toBe('no-space');
  });

  it('最后一批手牌全部用完、只是步数到限时，不冒充无空间渐暗', () => {
    const engine = new LevelEngine(memoryLevel({ maxMoves: 3 }));
    const a = engine.place(0, 1, 0);
    const b = engine.place(1, 2, 0);
    const result = engine.place(2, 3, 0);
    expect(a.failed).toBe(false);
    expect(b.failed).toBe(false);
    expect(result.failed).toBe(true);
    expect(result.failReason).toBe('moves');
    expect(result.piecesAfter.every((id) => id === null)).toBe(true);
    expect(endingKindFor(engine, result)).toBe('moves');
  });

  it('步数刚好用完且同时无路可走时，仍按玩家看到的无空间处理', () => {
    const engine = new LevelEngine(
      memoryLevel({
        board: Array.from({ length: 8 }, (_, r) =>
          Array.from({ length: 8 }, (_, c) => ((r + c) % 2 === 1 ? '.' : '#')).join(''),
        ),
        trays: [['dot', 'sq2', 'v2']],
        goal: { lines: 1 },
        maxMoves: 1,
      }),
    );
    const result = engine.place(0, 0, 1);
    expect(result.failed).toBe(true);
    expect(result.failReason).toBe('moves');
    expect(engine.hasAnyMove()).toBe(false);
    expect(endingKindFor(engine, result)).toBe('no-space');
  });

  it('通关、仍在进行中的落子不触发渐暗', () => {
    const won = new LevelEngine('1-1');
    const result = won.place(0, 0, 5);
    expect(result.won).toBe(true);
    expect(endingKindFor(won, result)).toBeNull();

    const playing = new LevelEngine(memoryLevel({ goal: { lines: 2 } }));
    const step = playing.place(0, 1, 0);
    expect(step.gameOver).toBe(false);
    expect(endingKindFor(playing, step)).toBeNull();
  });
});
