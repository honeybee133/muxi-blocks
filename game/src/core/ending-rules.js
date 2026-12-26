/**
 * 终局节奏规则。
 *
 * “无空间可下”和“步数用完但仍有落点”不是同一种结束：前者需要慢速渐暗，
 * 让玩家看清最后盘面；后者保留原有的短过渡。原因只由终局后的引擎状态判断，
 * 不依赖调用方猜测，也不改变引擎里的 failReason。
 */

/** 暗幕从透明渐变到完全不透明的时长（毫秒）。 */
export const ENDING_FADE_MS = Object.freeze({
  'no-space': 3000,
  moves: 580,
});

/** 从开始渐暗到允许弹出结算面板的等待时长（毫秒）。 */
export const ENDING_PANEL_DELAY_MS = Object.freeze({
  'no-space': 3000,
  moves: 600,
});

/**
 * 返回终局原因：'no-space' | 'moves'；通关或尚未结束返回 null。
 *
 * 以落子、消线和补牌全部完成后的实际手牌为准。步数刚好用完且已经没有落点时，
 * 即使引擎优先记为 'moves'，这里仍按玩家看到的“没有空间”归为 'no-space'。
 */
export function endingKindFor(engine, result) {
  if (!result) return null;
  if (result.won) return null;
  const failed = Boolean(result.failed);
  const classicEnded = Boolean(result.gameOver && !failed);
  if (!failed && !classicEnded) return null;
  const remaining = engine.pieces.filter(Boolean);
  // 闯关把最后一批手牌都放完了，只是步数也刚好用完：没有“剩余方块无空间”可看，
  // 仍按步数结束处理。手里还有牌却全都放不下，才是这里的无空间。
  if (!remaining.length) return failed ? 'moves' : 'no-space';
  return engine.hasAnyMove(remaining) ? 'moves' : 'no-space';
}
