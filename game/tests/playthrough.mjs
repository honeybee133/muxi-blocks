/**
 * 真实浏览器整局试玩：让启发式机器人通过点击完整打完一局（含补牌、连击、结算）。
 * 运行：npm run test:playthrough（会先构建 dist）
 */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { GameEngine, SHAPE_BY_ID } from '../src/core/engine.js';
import { SAVE_KEY } from '../src/store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

function startServer() {
  const server = http.createServer((req, res) => {
    const rel = (req.url || '/').split('?')[0] === '/' ? 'index.html' : decodeURIComponent(req.url).replace(/^\/+/, '');
    const file = path.join(DIST, rel);
    if (!file.startsWith(DIST) || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}/` })));
}

function chooseMove(eng) {
  let best = null;
  let bestValue = -Infinity;
  for (let idx = 0; idx < 3; idx += 1) {
    const id = eng.pieces[idx];
    if (!id) continue;
    if (eng.isChainLocked(idx)) continue;
    for (const p of eng.allPlacements(id)) {
      if (eng.chainBlockReason(idx, p.row, p.col)) continue;
      const copy = GameEngine.fromJSON(eng.toJSON());
      const res = copy.place(idx, p.row, p.col);
      if (!res) continue;
      const filled = copy.board.filter(Boolean).length;
      let remainingFit = 0;
      for (const rid of copy.pieces) if (rid && copy.hasPlacement(rid)) remainingFit += 1;
      const value = res.gain * 1.2 + res.lines * 28 + res.comboAfter * 9 - filled * 0.9 + remainingFit * 4 + (res.trayRefilled ? 3 : 0);
      if (value > bestValue) {
        bestValue = value;
        best = { idx, row: p.row, col: p.col };
      }
    }
  }
  return best;
}

const { server, base } = await startServer();
const exe = process.env.PW_EXE || undefined;
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});

// 新难度/连锁规则下选取 seed 31：158 步、1652 分，途中进入第 3 档并出现连锁手牌，最终正常结算
const firstEngine = new GameEngine({ seed: 31 });
const save = {
  version: 1,
  prefs: { muted: true, sfx: true, ambience: true, haptics: true, reduceMotion: false, tone: 'honey', seenHowTo: true },
  stats: { best: 0, games: 0, maxCombo: 0, totalLines: 0, totalPieces: 0 },
  classic: { best: 0, baseline: 0, engine: firstEngine.toJSON() },
  daily: { date: '', best: 0, baseline: 0, engine: null },
  activeMode: 'classic',
};
await page.addInitScript(({ key, data }) => {
  if (!sessionStorage.getItem('__playthrough_seed')) {
    localStorage.setItem(key, JSON.stringify(data));
    sessionStorage.setItem('__playthrough_seed', '1');
  }
}, { key: SAVE_KEY, data: save });
await page.goto(base, { waitUntil: 'networkidle' });
await page.waitForTimeout(450);

const snapshot = () => page.evaluate(() => window.__MUXI__.snapshot());
const centerOf = (selector, index) =>
  page.evaluate(([sel, idx]) => {
    const r = document.querySelectorAll(sel)[idx].getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, [selector, index]);

let snap = await snapshot();
let engine = GameEngine.fromJSON(snap.classic);
let moves = 0;
const started = Date.now();

while (!engine.gameOver && moves < 400) {
  const move = chooseMove(engine);
  assert.ok(move, '未结束的对局应该总有合法落子');
  const shape = SHAPE_BY_ID[engine.pieces[move.idx]];
  // 点选模式：点击“居中后左上角正好落在 (row, col)”的那一格
  const pressRow = move.row + Math.floor((shape.h - 1) / 2);
  const pressCol = move.col + Math.floor((shape.w - 1) / 2);
  let p = await centerOf('.tray-slot', move.idx);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(45);
  p = await centerOf('.cell', pressRow * 8 + pressCol);
  await page.mouse.click(p.x, p.y);
  await page.waitForFunction(
    () => {
      const s = window.__MUXI__.snapshot();
      return !s.locked || s.overlayStack.includes('gameover');
    },
    null,
    { timeout: 6000 },
  );
  moves += 1;
  snap = await snapshot();
  engine = GameEngine.fromJSON(snap.classic);
  if (moves % 20 === 0) console.log(`  第 ${moves} 步：${engine.score} 分 · 已消 ${engine.lines} 条线 · 当前连击 ${engine.combo}`);
  if (snap.overlayStack.includes('gameover')) break;
}

await page.waitForFunction(() => window.__MUXI__.snapshot().overlayStack.includes('gameover'), null, { timeout: 6000 });
await page.waitForSelector('#gameover.is-open');
assert.equal(engine.gameOver, true);
assert.equal(await page.textContent('#result-score'), String(engine.score));
assert.ok(moves > 10, '完整一局应有足够多的落子');
assert.deepEqual(errors, []);

const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SAVE_KEY);
assert.equal(stored.classic.best, engine.score);
assert.equal(stored.stats.games, 1);
assert.equal(stored.classic.engine.gameOver, true);

console.log(`整局试玩通过：${moves} 步，${engine.score} 分，消 ${engine.lines} 条线，最高连击 ${engine.maxCombo}，用时 ${Math.round((Date.now() - started) / 1000)} 秒。`);

await browser.close();
server.close();
