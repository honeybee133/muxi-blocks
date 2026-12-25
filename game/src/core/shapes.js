/**
 * 木息方块 · 形状库（v1.8）
 *
 * 可生成池共 30 种固定朝向：
 *   常规直条/方块/长方形 10 种：横/竖三连、横/竖四连、横/竖五连、2×2、3×3、2×3、3×2；
 *   拐角 4 种（l3-a..d）、L/J 8 种（l4-a..h）、T 形 4 种、S/Z 形 4 种。
 *
 * 不再生成 1 格/2 格积木，也不再生成 U/P/F/W/十字/长 L 等五格异形。
 * 这些形状只保留在 LEGACY_SHAPES / SHAPE_BY_ID 中，用于读取旧存档与测试夹具。
 *
 * cells 使用 [row, col] 坐标，已归一化到左上角 (0, 0)。
 * weight 是基础抽取权重，实际权重还会根据阶段与棋盘状态动态调整。
 */

function shape(id, label, cells, weight) {
  const minR = Math.min(...cells.map(([r]) => r));
  const minC = Math.min(...cells.map(([, c]) => c));
  const normalized = cells
    .map(([r, c]) => [r - minR, c - minC])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const h = Math.max(...normalized.map(([r]) => r)) + 1;
  const w = Math.max(...normalized.map(([, c]) => c)) + 1;
  return Object.freeze({
    id,
    label,
    cells: Object.freeze(normalized.map(([r, c]) => Object.freeze([r, c]))),
    w,
    h,
    area: normalized.length,
    weight,
  });
}

function line(id, label, count, horizontal, weight) {
  const cells = [];
  for (let i = 0; i < count; i += 1) cells.push(horizontal ? [0, i] : [i, 0]);
  return shape(id, label, cells, weight);
}

export const SHAPES = Object.freeze([
  // 常规直条（最小 3 格）
  line('h3', '横三', 3, true, 0.9),
  line('v3', '竖三', 3, false, 0.9),
  line('h4', '横四', 4, true, 0.62),
  line('v4', '竖四', 4, false, 0.62),
  line('h5', '横五', 5, true, 0.34),
  line('v5', '竖五', 5, false, 0.34),
  // 常规方块与长方形
  shape('sq2', '小方', [[0, 0], [0, 1], [1, 0], [1, 1]], 0.8),
  shape('sq3', '大方', [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [2, 0], [2, 1], [2, 2]], 0.2),
  shape('rect23', '横长方', [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2]], 0.36),
  shape('rect32', '竖长方', [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [2, 1]], 0.36),

  // 三格拐角（2×2 去掉一格）
  shape('l3-a', '小拐角', [[0, 0], [1, 0], [1, 1]], 0.66),
  shape('l3-b', '小拐角', [[0, 1], [1, 0], [1, 1]], 0.66),
  shape('l3-c', '小拐角', [[0, 0], [0, 1], [1, 0]], 0.66),
  shape('l3-d', '小拐角', [[0, 0], [0, 1], [1, 1]], 0.66),

  // 四格 L / J，八种朝向
  shape('l4-a', '长拐角', [[0, 0], [1, 0], [2, 0], [2, 1]], 0.56),
  shape('l4-b', '长拐角', [[0, 1], [1, 1], [2, 0], [2, 1]], 0.56),
  shape('l4-c', '长拐角', [[0, 0], [0, 1], [1, 0], [2, 0]], 0.56),
  shape('l4-d', '长拐角', [[0, 0], [0, 1], [1, 1], [2, 1]], 0.56),
  shape('l4-e', '长拐角', [[0, 0], [0, 1], [0, 2], [1, 0]], 0.56),
  shape('l4-f', '长拐角', [[0, 0], [0, 1], [0, 2], [1, 2]], 0.56),
  shape('l4-g', '长拐角', [[0, 0], [1, 0], [1, 1], [1, 2]], 0.56),
  shape('l4-h', '长拐角', [[0, 2], [1, 0], [1, 1], [1, 2]], 0.56),

  // T 形，四种朝向
  shape('t-up', 'T 形', [[0, 0], [0, 1], [0, 2], [1, 1]], 0.5),
  shape('t-down', 'T 形', [[0, 1], [1, 0], [1, 1], [1, 2]], 0.5),
  shape('t-right', 'T 形', [[0, 0], [1, 0], [1, 1], [2, 0]], 0.5),
  shape('t-left', 'T 形', [[0, 1], [1, 0], [1, 1], [2, 1]], 0.5),

  // S / Z 形，四种朝向
  shape('s-h', '蛇形', [[0, 0], [0, 1], [1, 1], [1, 2]], 0.46),
  shape('z-h', '蛇形', [[0, 1], [0, 2], [1, 0], [1, 1]], 0.46),
  shape('s-v', '蛇形', [[0, 1], [1, 0], [1, 1], [2, 0]], 0.46),
  shape('z-v', '蛇形', [[0, 0], [1, 0], [1, 1], [2, 1]], 0.46),
]);

/**
 * 旧存档/测试夹具兼容：1 格/2 格与五格异形（v1.6 的 U/P/F/W/十字/长 L）。
 * 不参与随机开局、初始手牌与补牌。
 */
export const LEGACY_SHAPES = Object.freeze([
  // 1 格/2 格（v1.6 已取消生成）
  shape('dot', '单格', [[0, 0]], 0),
  line('h2', '横二', 2, true, 0),
  line('v2', '竖二', 2, false, 0),
  // v1.6 五格新形状
  shape('u5', 'U 形', [[0, 0], [0, 2], [1, 0], [1, 1], [1, 2]], 0),
  shape('p5', 'P 形', [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0]], 0),
  shape('f5', 'F 形', [[0, 1], [0, 2], [1, 0], [1, 1], [2, 1]], 0),
  shape('w5', 'W 形', [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2]], 0),
  shape('x5', '十字', [[0, 1], [1, 0], [1, 1], [1, 2], [2, 1]], 0),
  shape('l5', '长 L', [[0, 0], [1, 0], [2, 0], [3, 0], [3, 1]], 0),
]);

export const SHAPE_BY_ID = Object.freeze(
  Object.fromEntries([...SHAPES, ...LEGACY_SHAPES].map((s) => [s.id, s])),
);

export const SHAPE_IDS = Object.freeze(SHAPES.map((s) => s.id));

export function getShape(id) {
  const s = SHAPE_BY_ID[id];
  if (!s) throw new Error(`未知方块形状: ${id}`);
  return s;
}
