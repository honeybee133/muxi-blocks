/** M0 的木色与墨色；数值取自网页版 GDD，先只上蜜蜡，其余留给 M3。 */
export const TONES = Object.freeze({
  honey: Object.freeze({
    hi: '#fff6cf',
    light: '#ffe294',
    mid: '#f4c158',
    dark: '#d79734',
    edge: '#a66622',
  }),
  amber: Object.freeze({ hi: '#ffe1b8', light: '#ffc484', mid: '#ef9d4d', dark: '#ca7029', edge: '#9a4f19' }),
  cherry: Object.freeze({ hi: '#ffd9d2', light: '#ffb0a8', mid: '#ef7a76', dark: '#c84d55', edge: '#94333d' }),
  plum: Object.freeze({ hi: '#ecd9ff', light: '#d3b1f2', mid: '#b17bdb', dark: '#8550b3', edge: '#5d3488' }),
  moss: Object.freeze({ hi: '#e6f5c2', light: '#c9e29b', mid: '#a0c76f', dark: '#73974b', edge: '#536f32' }),
  muted: Object.freeze({ hi: '#ece5d9', light: '#c9c0b3', mid: '#a69c8f', dark: '#83796d', edge: '#5e554d' }),
});

export const INK = Object.freeze({
  dark: '#3a2210',
  soft: '#6d4a2a',
  gold: '#ffe48d',
  goldDeep: '#e0a83a',
  cream: '#fff3d2',
  danger: '#8f2d1b',
  green: '#2f6f36',
  amber: '#8d5a10',
});

export const STATUS_COLORS = Object.freeze({
  pass: '#2f6f36',
  fail: '#b33a22',
  pending: '#8d5a10',
  info: '#6d4a2a',
  warn: '#9a5a12',
});
