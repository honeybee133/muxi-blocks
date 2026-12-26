/**
 * 小游戏对共享 ending-rules 的时序适配（不复制规则）：
 * - 无空间：1.5 秒观察窗后 3 秒渐暗；减少动态仍保留渐暗。
 * - 步数耗尽：约 0.58 秒短渐暗；减少动态快速结算。
 */
import { ENDING_FADE_MS, ENDING_PANEL_DELAY_MS } from '../../../game/src/core/ending-rules.js';

export const NO_SPACE_GRACE_MS = 1500;

export function endingTimingFor(kind, reducedMotion = false) {
  const normalized = kind === 'no-space' ? 'no-space' : 'moves';
  return {
    kind: normalized,
    graceMs: normalized === 'no-space' ? NO_SPACE_GRACE_MS : 0,
    fadeMs: normalized === 'moves' && reducedMotion ? 1 : (ENDING_FADE_MS[normalized] ?? ENDING_FADE_MS.moves),
    panelDelayMs: normalized === 'no-space'
      ? ENDING_PANEL_DELAY_MS['no-space']
      : reducedMotion ? 120 : ENDING_PANEL_DELAY_MS.moves,
  };
}
