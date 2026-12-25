/**
 * 可序列化的确定性随机数发生器（mulberry32）。
 * 用状态快照即可在刷新页面后继续同一局，也为每日棋局提供固定种子。
 */
export class PRNG {
  constructor(seed = 0x9e3779b9) {
    this.state = (seed >>> 0) || 0x9e3779b9;
  }

  static fromState(state) {
    const rng = new PRNG(0x9e3779b9);
    rng.state = (state >>> 0) || 0x9e3779b9;
    return rng;
  }

  /** 返回 [0, 1) */
  next() {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** 返回 [0, n) 的整数 */
  int(n) {
    return Math.floor(this.next() * n);
  }
}

/** 将任意字符串散列为 uint32（FNV-1a），用于每日棋局种子。 */
export function hashSeed(text) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  // 再搅动一次，避免相邻日期得到相近状态
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}
