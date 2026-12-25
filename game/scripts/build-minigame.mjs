import { build } from 'esbuild';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const outDir = join(root, 'dist-minigame');
const audioDir = join(outDir, 'assets', 'audio');
const minify = !process.argv.includes('--no-minify');

mkdirSync(audioDir, { recursive: true });

/* ------------------------------------------------------------------ */
/* 本地短音频：由小程序构建时生成，播放不依赖 Web Audio 兼容层          */
/* ------------------------------------------------------------------ */
const SAMPLE_RATE = 16000;

function createBuffer(seconds) {
  return new Float32Array(Math.round(SAMPLE_RATE * seconds));
}

function addTone(buf, start, duration, freq, amp, { decay = 7, harmonics = [1, 0.24, 0.08], slide = 0 } = {}) {
  const from = Math.round(start * SAMPLE_RATE);
  const count = Math.round(duration * SAMPLE_RATE);
  for (let i = 0; i < count && from + i < buf.length; i += 1) {
    const t = i / SAMPLE_RATE;
    const p = i / count;
    const env = Math.exp(-t * decay) * Math.min(1, t * 900) * Math.min(1, (1 - p) * 10);
    const f = freq * (1 + slide * p);
    let v = 0;
    for (let h = 0; h < harmonics.length; h += 1) {
      v += Math.sin(2 * Math.PI * f * (h + 1) * t) * harmonics[h];
    }
    buf[from + i] += v * env * amp;
  }
}

function addNoise(buf, start, duration, amp, { decay = 22, lowpass = 0.35 } = {}) {
  let seed = 0x9e3779b9 ^ Math.round(start * 100000);
  const rand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return ((seed >>> 0) / 4294967296) * 2 - 1;
  };
  const from = Math.round(start * SAMPLE_RATE);
  const count = Math.round(duration * SAMPLE_RATE);
  let last = 0;
  for (let i = 0; i < count && from + i < buf.length; i += 1) {
    const t = i / SAMPLE_RATE;
    const env = Math.exp(-t * decay) * Math.min(1, (1 - i / count) * 12);
    last += (rand() - last) * lowpass;
    buf[from + i] += last * env * amp;
  }
}

function normalize(buf, peak = 0.86) {
  let max = 0;
  for (let i = 0; i < buf.length; i += 1) max = Math.max(max, Math.abs(buf[i]));
  if (max <= 0.0001) return buf;
  const k = peak / max;
  for (let i = 0; i < buf.length; i += 1) buf[i] *= k;
  return buf;
}

function writeWav(path, buf) {
  normalize(buf);
  const dataBytes = buf.length * 2;
  const out = Buffer.alloc(44 + dataBytes);
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + dataBytes, 4);
  out.write('WAVE', 8);
  out.write('fmt ', 12);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(SAMPLE_RATE, 24);
  out.writeUInt32LE(SAMPLE_RATE * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < buf.length; i += 1) {
    const s = Math.max(-1, Math.min(1, buf[i]));
    out.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  writeFileSync(path, out);
  return out.length;
}

function makeSfx(duration, fn) {
  const buf = createBuffer(duration);
  fn(buf);
  return buf;
}

function generateAudio() {
  const clips = {
    ui: makeSfx(0.1, (b) => {
      addTone(b, 0, 0.09, 620, 0.26, { decay: 28, harmonics: [1, 0.12] });
    }),
    pick: makeSfx(0.14, (b) => {
      addTone(b, 0, 0.12, 380, 0.3, { decay: 22, harmonics: [1, 0.3, 0.08] });
      addNoise(b, 0, 0.03, 0.18, { decay: 55 });
    }),
    select: makeSfx(0.2, (b) => {
      addTone(b, 0, 0.16, 523, 0.28, { decay: 18, harmonics: [1, 0.2] });
      addTone(b, 0.055, 0.14, 659, 0.24, { decay: 18, harmonics: [1, 0.16] });
    }),
    invalid: makeSfx(0.26, (b) => {
      addTone(b, 0, 0.11, 190, 0.36, { decay: 10, harmonics: [1, 0.25, 0.08], slide: -0.1 });
      addTone(b, 0.11, 0.12, 150, 0.3, { decay: 11, harmonics: [1, 0.2], slide: -0.08 });
    }),
    drop: makeSfx(0.22, (b) => {
      addTone(b, 0, 0.2, 172, 0.62, { decay: 26, harmonics: [1, 0.46, 0.2, 0.08], slide: -0.06 });
      addNoise(b, 0, 0.055, 0.32, { decay: 46, lowpass: 0.3 });
      addTone(b, 0.012, 0.08, 420, 0.1, { decay: 38, harmonics: [1, 0.2] });
    }),
    refill: makeSfx(0.38, (b) => {
      [523.25, 659.25, 783.99].forEach((f, i) => addTone(b, i * 0.075, 0.22, f, 0.25, { decay: 13, harmonics: [1, 0.2, 0.05] }));
    }),
    clear_small: makeSfx(0.52, (b) => {
      addNoise(b, 0, 0.16, 0.3, { decay: 24, lowpass: 0.2 });
      [523.25, 587.33, 659.25, 783.99].forEach((f, i) => addTone(b, i * 0.045, 0.36, f, 0.24, { decay: 8, harmonics: [1, 0.3, 0.06] }));
    }),
    clear_big: makeSfx(0.9, (b) => {
      addNoise(b, 0, 0.25, 0.34, { decay: 15, lowpass: 0.2 });
      addTone(b, 0, 0.35, 130.81, 0.3, { decay: 13, harmonics: [1, 0.3] });
      [392, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) => addTone(b, i * 0.06, 0.62, f, 0.22, { decay: 6, harmonics: [1, 0.28, 0.07] }));
    }),
    callout: makeSfx(0.55, (b) => {
      [783.99, 1046.5, 1318.5].forEach((f, i) => addTone(b, i * 0.07, 0.38, f, 0.2, { decay: 9, harmonics: [1, 0.16] }));
    }),
    gameover: makeSfx(0.95, (b) => {
      [392, 329.63, 261.63].forEach((f, i) => addTone(b, i * 0.17, 0.55, f, 0.3, { decay: 5.5, harmonics: [1, 0.22, 0.06] }));
      addNoise(b, 0, 0.5, 0.12, { decay: 6, lowpass: 0.15 });
    }),
  };

  // 4 秒自然声景：轻风底噪加稀疏的五声拨音，循环播放
  const ambience = createBuffer(4);
  let seed = 0x1234567;
  const rand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return ((seed >>> 0) / 4294967296) * 2 - 1;
  };
  let lp = 0;
  for (let i = 0; i < ambience.length; i += 1) {
    const t = i / SAMPLE_RATE;
    lp += (rand() - lp) * 0.035;
    const wind = lp * (0.7 + 0.3 * Math.sin(t * 0.9)) * 0.35;
    const pad = Math.sin(2 * Math.PI * 130.81 * t) * 0.025 + Math.sin(2 * Math.PI * 196 * t) * 0.014;
    const edge = Math.min(1, t / 0.25, (4 - t) / 0.25);
    ambience[i] = (wind + pad) * edge;
  }
  [0.35, 1.55, 2.7, 3.35].forEach((start, i) => {
    addTone(ambience, start, 0.55, [523.25, 659.25, 587.33, 783.99][i], 0.08, { decay: 6, harmonics: [1, 0.14] });
  });
  clips.ambience = ambience;

  let bytes = 0;
  for (const [name, buf] of Object.entries(clips)) {
    bytes += writeWav(join(audioDir, `${name}.wav`), buf);
  }
  return bytes;
}

/* ------------------------------------------------------------------ */
/* 打包                                                                */
/* ------------------------------------------------------------------ */
rmSync(outDir, { recursive: true, force: true });
mkdirSync(audioDir, { recursive: true });

const audioBytes = generateAudio();
const result = await build({
  entryPoints: [join(root, 'src/minigame/main.js')],
  bundle: true,
  format: 'iife',
  target: ['es2020'],
  outfile: join(outDir, 'game.js'),
  minify,
  legalComments: 'none',
  logLevel: 'warning',
  metafile: true,
});

const gameJson = readFileSync(join(root, 'minigame/game.json'), 'utf8');
writeFileSync(join(outDir, 'game.json'), gameJson);
const project = JSON.parse(readFileSync(join(root, 'minigame/project.config.json'), 'utf8'));
if (process.env.WECHAT_MINIGAME_APPID) project.appid = process.env.WECHAT_MINIGAME_APPID;
if (process.env.WECHAT_MINIGAME_LIB_VERSION) project.libVersion = process.env.WECHAT_MINIGAME_LIB_VERSION;
writeFileSync(join(outDir, 'project.config.json'), `${JSON.stringify(project, null, 2)}\n`);

const jsBytes = statSync(join(outDir, 'game.js')).size;
const total = jsBytes + audioBytes + Buffer.byteLength(gameJson);
console.log(`[minigame] game.js ${(jsBytes / 1024).toFixed(1)} KB · audio ${(audioBytes / 1024).toFixed(1)} KB · total ${(total / 1024).toFixed(1)} KB`);
console.log(`[minigame] output: ${outDir}`);
if (total > 4 * 1024 * 1024) {
  console.error('[minigame] 主包超过 4MB，请压缩资源');
  process.exitCode = 1;
}
if (!existsSync(join(outDir, 'game.js'))) throw new Error('构建失败');
void result;
