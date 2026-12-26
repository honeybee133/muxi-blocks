/**
 * 开发期离线响度测量：在 Chromium OfflineAudioContext 中用 App 共享 SoundEngine 渲染
 * 同一段音效，经候选平台输出级后测量峰值 / 活跃段 RMS / 100ms 最大短时 RMS。
 * 只用于比较平台增益与限幅参数，不是 wx 真机输出测量。
 */
import http from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(root, '..');
const artifacts = join(root, 'artifacts');
mkdirSync(artifacts, { recursive: true });
const chromeCandidates = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);
const chromePath = chromeCandidates.find((candidate) => existsSync(candidate));
if (!chromePath) throw new Error('未找到 Chrome / Edge');

const pageHtml = '<!doctype html><html><head><meta charset="utf-8"><title>audio loudness probe</title></head><body></body></html>';
const server = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  if (url.pathname === '/game/src/ui/audio.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    response.end(readFileSync(join(repo, 'game', 'src', 'ui', 'audio.js')));
  } else {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(pageHtml);
  }
});

const configs = [
  { id: 'app-baseline', drive: 1, limiter: null },
  { id: 'v0.3.2-d8-t3-r20', drive: 8, limiter: { threshold: -3, knee: 6, ratio: 20, attack: 0.001, release: 0.12 } },
  { id: 'waveshaper-d4', shaperDrive: 4 },
  { id: 'waveshaper-d6', shaperDrive: 6 },
  { id: 'waveshaper-d8', shaperDrive: 8 },
  { id: 'waveshaper-d10', shaperDrive: 10 },
  { id: 'waveshaper-d12', shaperDrive: 12 },
];
const sounds = [
  ['ui', []],
  ['drop', []],
  ['refill', []],
  ['callout', ['opening']],
  ['clear', [1, 1, false]],
  ['clear', [4, 8, false]],
  ['clear', [2, 2, true]],
  ['gameover', []],
];

let browser;
try {
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const port = server.address().port;
  browser = await chromium.launch({ executablePath: chromePath, headless: true, args: ['--disable-gpu', '--no-first-run'] });
  const page = await browser.newPage();
  page.on('pageerror', (error) => console.error('[pageerror]', error.message));
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  const results = await page.evaluate(async ({ configs, sounds }) => {
    const { SoundEngine } = await import('/game/src/ui/audio.js');
    const SR = 44100;
    const duration = 3.4;
    const out = [];
    const db = (v) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
    for (const sound of sounds) {
      const [name, args] = sound;
      for (const cfg of configs) {
        const ctx = new OfflineAudioContext(1, Math.floor(SR * duration), SR);
        const engine = new SoundEngine();
        engine.ctx = ctx;
        engine.prefs = { muted: false, sfx: true, ambience: false };
        engine._buildBuses();
        engine._buildNoise();
        if (cfg.shaperDrive) {
          engine.master.disconnect();
          const shaper = ctx.createWaveShaper();
          const samples = 8193;
          const curve = new Float32Array(samples);
          for (let i = 0; i < samples; i += 1) {
            const x = (i / (samples - 1)) * 2 - 1;
            curve[i] = Math.tanh(cfg.shaperDrive * x);
          }
          shaper.curve = curve;
          shaper.oversample = '2x';
          engine.master.connect(shaper);
          shaper.connect(ctx.destination);
        } else if (cfg.drive !== 1 || cfg.limiter) {
          engine.master.disconnect();
          engine.master.gain.value = 0.95 * cfg.drive;
          let last = engine.master;
          if (cfg.limiter) {
            const lim = ctx.createDynamicsCompressor();
            lim.threshold.value = cfg.limiter.threshold;
            lim.knee.value = cfg.limiter.knee;
            lim.ratio.value = cfg.limiter.ratio;
            lim.attack.value = cfg.limiter.attack;
            lim.release.value = cfg.limiter.release;
            last.connect(lim);
            last = lim;
          }
          last.connect(ctx.destination);
        }
        const effectiveMaster = engine.master.gain.value;
        engine.play(name, ...args);
        const rendered = await ctx.startRendering();
        const data = rendered.getChannelData(0);
        let peak = 0;
        let first = data.length;
        let last = 0;
        for (let i = 0; i < data.length; i += 1) {
          const a = Math.abs(data[i]);
          if (a > peak) peak = a;
          if (a > 1e-5) {
            if (i < first) first = i;
            last = i;
          }
        }
        let sum = 0;
        const activeEnd = Math.max(first + 1, last + 1);
        for (let i = first; i < activeEnd; i += 1) sum += data[i] * data[i];
        const rms = Math.sqrt(sum / Math.max(1, activeEnd - first));
        const win = Math.floor(SR * 0.1);
        let bestWin = 0;
        let running = 0;
        for (let i = first; i < Math.min(activeEnd, first + win); i += 1) running += data[i] * data[i];
        bestWin = running;
        for (let i = first + win; i < activeEnd; i += 1) {
          running += data[i] * data[i] - data[i - win] * data[i - win];
          if (running > bestWin) bestWin = running;
        }
        const shortRms = Math.sqrt(Math.max(0, bestWin) / Math.min(win, activeEnd - first));
        out.push({
          sound: name + (args.length ? `:${args.join('/')}` : ''),
          config: cfg.id,
          peak,
          rms,
          shortRms,
          peakDb: db(peak),
          rmsDb: db(rms),
          shortRmsDb: db(shortRms),
          activeMs: ((activeEnd - first) / SR) * 1000,
          effectiveMaster,
        });
      }
    }
    return out;
  }, { configs, sounds });
  writeFileSync(join(artifacts, 'audio-loudness-probe.json'), JSON.stringify({ note: 'Chromium OfflineAudioContext 数字响度测量，不是 wx 真机输出', configs, results }, null, 2));
  console.log('[audio-loudness-probe] 峰值 / 100ms短时RMS(dBFS)');
  const header = ['音效', ...configs.map((c) => c.id)];
  console.log(header.join('\t'));
  for (const [name, args] of sounds) {
    const key = name + (args.length ? `:${args.join('/')}` : '');
    const row = [key];
    for (const cfg of configs) {
      const r = results.find((x) => x.sound === key && x.config === cfg.id);
      row.push(`${r.peakDb.toFixed(1)}/${r.shortRmsDb.toFixed(1)}`);
    }
    console.log(row.join('\t'));
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  await new Promise((resolveClose) => server.close(resolveClose));
}
