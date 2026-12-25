import { TONES } from '../store.js';

/** 与 H5 一致的木色色板，Canvas 端不需要读取 CSS 变量 */
export const TONE_PALETTES = Object.freeze({
  honey: {
    hi: '#fff6cf',
    light: '#ffe294',
    base: '#f4c158',
    deep: '#d79734',
    edge: '#a66622',
    shadow: '#7c4818',
    gloss: 'rgba(255, 250, 224, 0.82)',
    grain: 'rgba(116, 64, 14, 0.16)',
    spark: '#fff1bd',
    spark2: '#ffc95c',
    dot: '#f4c158',
  },
  amber: {
    hi: '#ffe1b8',
    light: '#ffc484',
    base: '#ef9d4d',
    deep: '#ca7029',
    edge: '#9a4f19',
    shadow: '#71360f',
    gloss: 'rgba(255, 242, 218, 0.8)',
    grain: 'rgba(112, 48, 8, 0.16)',
    spark: '#ffe8c4',
    spark2: '#ffab54',
    dot: '#ef9d4d',
  },
  cherry: {
    hi: '#ffd9d2',
    light: '#ffb0a8',
    base: '#ef7a76',
    deep: '#c84d55',
    edge: '#94333d',
    shadow: '#6d222b',
    gloss: 'rgba(255, 240, 235, 0.8)',
    grain: 'rgba(118, 32, 36, 0.14)',
    spark: '#ffe2d7',
    spark2: '#ff9a92',
    dot: '#ef7a76',
  },
  plum: {
    hi: '#ecd9ff',
    light: '#d3b1f2',
    base: '#b17bdb',
    deep: '#8550b3',
    edge: '#5d3488',
    shadow: '#41235f',
    gloss: 'rgba(246, 236, 255, 0.78)',
    grain: 'rgba(58, 28, 92, 0.15)',
    spark: '#f0ddff',
    spark2: '#c795f3',
    dot: '#b17bdb',
  },
  moss: {
    hi: '#e6f5c2',
    light: '#c9e29b',
    base: '#a0c76f',
    deep: '#73974b',
    edge: '#536f32',
    shadow: '#3a5021',
    gloss: 'rgba(246, 255, 231, 0.78)',
    grain: 'rgba(46, 66, 22, 0.15)',
    spark: '#eef9cf',
    spark2: '#b5d67e',
    dot: '#a0c76f',
  },
});

export const TONE_LABELS = Object.freeze({
  honey: '蜜蜡',
  amber: '琥珀',
  cherry: '樱桃',
  plum: '紫檀',
  moss: '青苔',
});

export const FONT = '"PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';

export const UI = Object.freeze({
  ink: '#3a2210',
  inkSoft: '#6d4a2a',
  paper: '#fff6e3',
  cream: '#ffe6a8',
  mutedCream: '#e4c28d',
  boardFrame: '#cf9657',
  boardWell: '#74451f',
  hudTop: '#5b351e',
  hudMid: '#4a2916',
  hudBottom: '#3a1f10',
  hudBorder: '#7e4f26',
  accent: '#6f8b3e',
  accentLight: '#94b05c',
  danger: '#a94c34',
});

export function tonePalette(name) {
  return TONE_PALETTES[name] || TONE_PALETTES.honey;
}

export function formatNumber(value) {
  const n = Math.round(Number(value) || 0);
  return String(n);
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
