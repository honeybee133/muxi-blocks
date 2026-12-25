/**
 * 生成 docs/screenshots 下的展示截图（真实浏览器渲染 + 真实交互）。
 * 运行：npm run shots（如无 Playwright 自带浏览器可执行文件，可用 PW_EXE 指定）。
 */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAVE_KEY } from '../src/store.js';
import { SHAPE_BY_ID, GameEngine } from '../src/core/engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.resolve(ROOT, '..', 'docs', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });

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

/* ------------------------------ 测试数据 ------------------------------ */
function boardOf(cells, startId = 100) {
  const board = Array(64).fill(0);
  let id = startId;
  for (const [r, c] of cells) board[r * 8 + c] = id++;
  return board;
}

function engineWith(over = {}) {
  return {
    version: 1,
    seed: 42,
    mode: 'classic',
    rngState: 42,
    board: Array(64).fill(0),
    pieces: ['h3', 'sq2', 'h4'],
    trayNo: 3,
    score: 0,
    combo: 0,
    maxCombo: 0,
    lines: 0,
    piecesPlaced: 0,
    moves: 0,
    gameOver: false,
    nextTileId: 600,
    openingClaimed: true,
    ...over,
  };
}

function saveWith(over = {}) {
  return {
    version: 1,
    prefs: { muted: true, sfx: true, ambience: true, haptics: true, reduceMotion: false, tone: 'honey', seenHowTo: true, ...(over.prefs || {}) },
    stats: { best: 3562, games: 12, maxCombo: 9, totalLines: 64, totalPieces: 150, ...(over.stats || {}) },
    classic: { best: 3562, baseline: 3562, engine: null, ...(over.classic || {}) },
    daily: { date: '', best: 0, baseline: 0, engine: null, ...(over.daily || {}) },
    activeMode: over.activeMode || 'classic',
  };
}

const heroEngine = () =>
  engineWith({
    board: boardOf([
      [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [0, 7],
      [1, 0], [1, 1], [1, 4], [1, 5], [1, 6], [1, 7],
      [2, 0], [2, 1], [2, 2], [2, 5], [2, 6], [2, 7],
      [3, 0], [3, 3], [3, 4], [3, 6], [3, 7],
      [4, 0], [4, 1], [4, 4], [4, 5], [4, 7],
      [5, 1], [5, 2], [5, 5], [5, 6],
      [6, 6], [6, 7], [7, 7],
    ], 100),
    pieces: ['l4-a', 't-up', 's-h'],
    trayNo: 3,
    score: 1240,
    combo: 3,
    maxCombo: 6,
    lines: 11,
    piecesPlaced: 20,
    moves: 20,
  });

/* ------------------------------ 浏览器辅助 ------------------------------ */
const { server, base } = await startServer();
const browser = await chromium.launch({ executablePath: process.env.PW_EXE || undefined, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const errors = [];

async function open({ save = null, viewport = { width: 390, height: 844 }, touch = false } = {}) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    hasTouch: touch,
    isMobile: touch,
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  if (save) {
    await page.addInitScript(({ key, data }) => {
      if (!sessionStorage.getItem('__shot_seeded')) {
        localStorage.setItem(key, JSON.stringify(data));
        sessionStorage.setItem('__shot_seeded', '1');
      }
    }, { key: SAVE_KEY, data: save });
  }
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForTimeout(550);
  return { context, page };
}

async function centerOf(page, selector, index = 0) {
  return page.evaluate(([sel, idx]) => {
    const r = document.querySelectorAll(sel)[idx].getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, [selector, index]);
}

async function geometry(page, slotIndex) {
  return page.evaluate((idx) => {
    const cells = [...document.querySelectorAll('.cell')];
    const a = cells[0].getBoundingClientRect();
    const b = cells[1].getBoundingClientRect();
    const c = cells[8].getBoundingClientRect();
    const p = document.querySelectorAll('.tray-slot')[idx].querySelector('.piece').getBoundingClientRect();
    return { gl: a.left, gt: a.top, px: b.left - a.left, py: c.top - a.top, cell: a.width, cellH: a.height, gap: b.left - a.left - a.width, piece: { x: p.x, y: p.y, w: p.width, h: p.height } };
  }, slotIndex);
}

function dragPoints(shape, g, row, col, lift = 0, anchor = 'center', fracX = 0, fracY = 0) {
  const gw = shape.w * g.cell + (shape.w - 1) * g.gap;
  const gh = shape.h * g.cell + (shape.h - 1) * g.gap;
  return {
    start: { x: g.piece.x + g.piece.w / 2, y: g.piece.y + g.piece.h / 2 },
    end: {
      x: g.gl + (col + fracX) * g.px + gw / 2,
      y: g.gt + (row + fracY) * g.py + (anchor === 'bottom' ? gh : gh / 2) + lift,
    },
  };
}

async function mouseDragTo(page, slotIndex, shapeId, row, col, { fracX = 0, fracY = 0 } = {}) {
  const shape = SHAPE_BY_ID[shapeId];
  const g = await geometry(page, slotIndex);
  const pts = dragPoints(shape, g, row, col, 0, 'center', fracX, fracY);
  await page.mouse.move(pts.start.x, pts.start.y);
  await page.mouse.down();
  await page.waitForSelector('.drag-ghost', { timeout: 800 });
  await page.mouse.move(pts.start.x + 10, pts.start.y - 12, { steps: 4 });
  await page.mouse.move(pts.end.x, pts.end.y, { steps: 14 });
  await page.waitForTimeout(160);
}

async function tapPlace(page, slotIndex, cellIndex) {
  const a = await centerOf(page, '.tray-slot', slotIndex);
  await page.mouse.click(a.x, a.y);
  await page.waitForTimeout(80);
  const b = await centerOf(page, '.cell', cellIndex);
  await page.mouse.click(b.x, b.y);
}

async function waitUnlocked(page, timeout = 4000) {
  await page.waitForFunction(
    () => {
      const s = window.__MUXI__?.snapshot();
      return Boolean(s) && (!s.locked || s.overlayStack.includes('gameover'));
    },
    null,
    { timeout },
  );
}

async function shot(page, name) {
  const file = path.join(OUT, name);
  await page.screenshot({ path: file });
  console.log('  saved', name);
}

/* ------------------------------ 场景 01 / 08 / 09：主界面 ------------------------------ */
console.log('主界面与响应式');
{
  const heroSave = saveWith({ classic: { best: 3562, baseline: 3562, engine: heroEngine() } });
  let { context, page } = await open({ save: heroSave });
  await shot(page, '01-gameplay.png');
  await context.close();

  ({ context, page } = await open({ save: heroSave, viewport: { width: 1440, height: 900 } }));
  await shot(page, '08-desktop.png');
  await context.close();

  ({ context, page } = await open({ save: heroSave, viewport: { width: 320, height: 568 } }));
  await shot(page, '09-mobile-small.png');
  await context.close();
}

/* ------------------------------ 场景 02：首次教学 ------------------------------ */
console.log('玩法说明');
{
  const { context, page } = await open();
  await page.waitForTimeout(300);
  await shot(page, '02-tutorial.png');
  await context.close();
}

/* ------------------------------ 场景 03 / 04：拖动预览与连击消除 ------------------------------ */
console.log('消线演出');
{
  const cells = [];
  for (let c = 2; c < 8; c += 1) cells.push([0, c], [1, c]);
  cells.push([5, 4], [5, 5], [5, 6], [5, 7], [6, 4], [6, 5], [6, 6], [6, 7]);
  const engine = engineWith({
    board: boardOf(cells, 100),
    pieces: ['sq2', 'h3', 'v3'],
    score: 200,
    combo: 4,
    maxCombo: 4,
    lines: 4,
    piecesPlaced: 4,
    moves: 4,
    trayNo: 2,
    nextTileId: 500,
  });
  const save = saveWith({ classic: { best: 800, baseline: 800, engine }, stats: { best: 800, games: 3, maxCombo: 9, totalLines: 22, totalPieces: 80 } });
  const { context, page } = await open({ save });
  await mouseDragTo(page, 0, 'sq2', 0, 0);
  await shot(page, '03-drag-preview.png');
  await page.mouse.up();
  await page.waitForFunction(
    () => {
      const el = document.querySelector('.fx-float.is-bonus');
      return el && parseFloat(getComputedStyle(el).opacity) > 0.35;
    },
    null,
    { timeout: 4000 },
  );
  await shot(page, '04-combo-clear.png');
  await context.close();
}

/* ------------------------------ 场景 05：新纪录结算 ------------------------------ */
console.log('结算');
{
  const cells = [];
  for (let r = 0; r < 8; r += 1) for (let c = 0; c < 8; c += 1) if ((r + c) % 2 === 1) cells.push([r, c]);
  const dead = engineWith({
    board: boardOf(cells, 100),
    pieces: ['dot', 'dot', 'v2'],
    score: 1200,
    combo: 0,
    maxCombo: 4,
    lines: 8,
    piecesPlaced: 30,
    moves: 30,
    trayNo: 9,
    nextTileId: 900,
  });
  const save = saveWith({
    prefs: { muted: true, seenHowTo: true, tone: 'honey' },
    stats: { best: 1000, games: 3, maxCombo: 5, totalLines: 10, totalPieces: 20 },
    classic: { best: 1000, baseline: 1000, engine: dead },
  });
  const { context, page } = await open({ save });
  await tapPlace(page, 0, 0);
  await page.waitForTimeout(420);
  await tapPlace(page, 1, 9);
  await page.waitForFunction(() => window.__MUXI__.snapshot().overlayStack.includes('gameover'), null, { timeout: 4000 });
  await page.waitForSelector('#gameover.is-open');
  await page.waitForTimeout(650);
  await shot(page, '05-new-record.png');
  await context.close();
}

/* ------------------------------ 场景 06：菜单与木色 ------------------------------ */
console.log('菜单与木色');
{
  const save = saveWith({
    prefs: { muted: true, seenHowTo: true, tone: 'cherry' },
    classic: { best: 3562, baseline: 3562, engine: heroEngine() },
  });
  const { context, page } = await open({ save });
  await page.click('#btn-menu');
  await page.waitForSelector('#menu.is-open');
  await page.waitForTimeout(450);
  await shot(page, '06-menu-tones.png');
  await context.close();
}

/* ------------------------------ 场景 07：触屏拖动 ------------------------------ */
console.log('触屏拖动');
{
  const board = boardOf([[4, 0], [4, 1], [4, 6], [4, 7], [5, 0], [5, 5], [5, 6], [6, 2], [6, 6], [7, 7]], 100);
  const engine = engineWith({ board, pieces: ['h3', 'sq2', 'rect32'], score: 42, combo: 0, maxCombo: 2, lines: 3, piecesPlaced: 14, moves: 14, trayNo: 6, nextTileId: 300 });
  const save = saveWith({ classic: { best: 3562, baseline: 3562, engine }, stats: { best: 3562, games: 12, maxCombo: 9, totalLines: 64, totalPieces: 150 } });
  const { context, page } = await open({ save, touch: true });
  const shape = SHAPE_BY_ID.h3;
  const g = await geometry(page, 0);
  const pts = dragPoints(shape, g, 2, 1, 1.4 * g.py, 'bottom');
  const cdp = await context.newCDPSession(page);
  const tp = (p) => [{ x: Math.round(p.x), y: Math.round(p.y), id: 1, radiusX: 6, radiusY: 6, force: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(pts.start) });
  for (let i = 1; i <= 16; i += 1) {
    const t = i / 16;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: tp({ x: pts.start.x + (pts.end.x - pts.start.x) * t, y: pts.start.y + (pts.end.y - pts.start.y) * t }),
    });
    await page.waitForTimeout(14);
  }
  await page.waitForTimeout(180);
  await shot(page, '07-touch-drag.png');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await context.close();
}

/* ------------------------------ 场景 10：暖手礼 + 开门红 ------------------------------ */
console.log('开门红');
{
  const cells = [];
  for (let c = 2; c < 8; c += 1) cells.push([0, c], [1, c]);
  const engine = engineWith({
    board: boardOf(cells, 100),
    pieces: ['sq2', 'h3', 'v3'],
    score: 0,
    combo: 0,
    maxCombo: 0,
    lines: 0,
    piecesPlaced: 4,
    moves: 4,
    trayNo: 2,
    openingClaimed: false,
    nextTileId: 500,
  });
  const save = saveWith({
    prefs: { muted: true, seenHowTo: true, tone: 'honey' },
    stats: { best: 0, games: 0, maxCombo: 0, totalLines: 0, totalPieces: 0 },
    classic: { best: 0, baseline: 0, engine },
  });
  const { context, page } = await open({ save });
  let p = await centerOf(page, '.tray-slot', 0);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(80);
  p = await centerOf(page, '.cell', 0);
  await page.mouse.click(p.x, p.y);
  await page.waitForFunction(
    () => {
      const el = document.querySelector('.fx-float.is-opening');
      return el && parseFloat(getComputedStyle(el).opacity) > 0.4;
    },
    null,
    { timeout: 2000 },
  );
  await page.waitForTimeout(40);
  await shot(page, '10-opening-bonus.png');
  await context.close();
}

/* ------------------------------ 场景 17：随机开局棋盘与手牌 ------------------------------ */
console.log('随机开局');
{
  const sample = new GameEngine({ seed: 2026 }).toJSON();
  const save = saveWith({
    prefs: { muted: true, seenHowTo: true, tone: 'honey' },
    stats: { best: 0, games: 0, maxCombo: 0, totalLines: 0, totalPieces: 0 },
    classic: { best: 0, baseline: 0, engine: sample },
  });
  const { context, page } = await open({ save });
  await shot(page, '17-random-opening.png');
  await context.close();
}

/* ------------------------------ 场景 18：v1.8 更丰富的形状（拐角/L/J/S/Z） ------------------------------ */
console.log('形状更丰富');
{
  const save = saveWith({
    prefs: { muted: true, seenHowTo: true, tone: 'honey' },
    stats: { best: 1500, games: 2, maxCombo: 4, totalLines: 18, totalPieces: 40 },
    classic: {
      best: 1500,
      baseline: 1500,
      engine: engineWith({
        board: boardOf([
          [1, 1], [1, 2], [2, 1],
          [1, 5], [1, 6], [1, 7], [2, 6],
          [4, 1], [4, 2], [5, 2], [5, 3],
          [4, 6], [5, 5], [5, 6], [6, 5],
        ], 120),
        pieces: ['l3-a', 'l4-e', 'z-h'],
        score: 486,
        combo: 1,
        maxCombo: 3,
        lines: 12,
        piecesPlaced: 24,
        moves: 24,
        trayNo: 8,
        nextTileId: 200,
      }),
    },
  });
  const { context, page } = await open({ save });
  await shot(page, '18-shape-variety.png');
  await context.close();
}

/* ------------------------------ 场景 11–14：1–4 线逐级演出 ------------------------------ */
// v1.7：消线后剩 ≤7 格会触发清风收尾按清屏处理；先铺 8 个不参与消线的余块，
// 让 1–4 线的普通分级演出保持可展示（清屏有独立场景 10）。
const residualCells = [[5, 4], [5, 5], [5, 6], [5, 7], [6, 4], [6, 5], [6, 6], [6, 7]];
const tierCases = [
  {
    file: '11-clear-1-line.png',
    pieceId: 'l3-a',
    tier: 1,
    cells: [[2, 0], [3, 0], [4, 0], [5, 0], [6, 0], [7, 0], ...residualCells],
  },
  {
    file: '12-clear-2-lines.png',
    pieceId: 'sq2',
    tier: 2,
    cells: [
      [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [0, 7],
      [1, 2], [1, 3], [1, 4], [1, 5], [1, 6], [1, 7],
      ...residualCells,
    ],
  },
  {
    file: '13-clear-3-lines.png',
    pieceId: 'v3',
    tier: 3,
    cells: [...[0, 1, 2].flatMap((r) => [1, 2, 3, 4, 5, 6, 7].map((c) => [r, c])), ...residualCells],
  },
  {
    file: '14-clear-4-lines.png',
    pieceId: 'sq2',
    tier: 4,
    cells: [
      ...[0, 1].flatMap((r) => [2, 3, 4, 5, 6, 7].map((c) => [r, c])),
      ...[2, 3, 4, 5, 6, 7].flatMap((r) => [[r, 0], [r, 1]]),
      ...residualCells,
    ],
  },
];
console.log('分级消除');
for (const item of tierCases) {
  const save = saveWith({
    prefs: { muted: true, seenHowTo: true, tone: 'honey' },
    classic: {
      best: 1500,
      baseline: 1500,
      engine: engineWith({
        board: boardOf(item.cells, 100),
        pieces: [item.pieceId, 'h3', 'sq3'],
        trayNo: 4,
        score: 420,
        lines: 12,
        maxCombo: 4,
        piecesPlaced: 18,
        moves: 18,
        nextTileId: 500,
      }),
    },
  });
  const { context, page } = await open({ save });
  let p = await centerOf(page, '.tray-slot', 0);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(70);
  p = await centerOf(page, '.cell', 0);
  await page.mouse.click(p.x, p.y);
  if (item.tier >= 2) {
    await page.waitForSelector(`.callout.tier-${item.tier}`, { timeout: 2000 });
  } else {
    await page.waitForFunction(() => !document.querySelector('.cell[data-index="0"] .tile'), null, { timeout: 1500 });
  }
  await page.waitForTimeout(item.tier >= 4 ? 150 : 100);
  await shot(page, item.file);
  await context.close();
}

/* ------------------------------ 场景 15–16：半格吸附与占用判定 ------------------------------ */
console.log('半格吸附');
{
  const cells = [[0, 0], [0, 7], [2, 1], [2, 2], [2, 3], [2, 7], [5, 0], [5, 5], [6, 2], [6, 6], [7, 7]];
  const engine = engineWith({
    board: boardOf(cells, 100),
    pieces: ['sq2', 'h3', 'rect23'],
    trayNo: 2,
    score: 420,
    lines: 7,
    maxCombo: 2,
    piecesPlaced: 9,
    moves: 9,
    nextTileId: 700,
  });
  const save = saveWith({
    prefs: { muted: true, seenHowTo: true, tone: 'honey' },
    classic: { best: 1500, baseline: 1500, engine },
  });
  const { context, page } = await open({ save });
  // 15：合法位置 (3,1) 偏 0.32 / 0.28 格，仍在半格内，吸附到 (3,1)
  await mouseDragTo(page, 0, 'sq2', 3, 1, { fracX: 0.32, fracY: 0.28 });
  await shot(page, '15-half-cell-snap.png');
  await page.mouse.up();
  await page.waitForTimeout(120);
  await context.close();
}

console.log('半格吸附：压到占用格不跳位');
{
  const cells = [[0, 0], [0, 7], [2, 1], [2, 2], [2, 3], [2, 7], [5, 0], [5, 5], [6, 2], [6, 6], [7, 7]];
  const engine = engineWith({
    board: boardOf(cells, 100),
    pieces: ['sq2', 'h3', 'rect23'],
    trayNo: 2,
    score: 420,
    lines: 7,
    maxCombo: 2,
    piecesPlaced: 9,
    moves: 9,
    nextTileId: 700,
  });
  const save = saveWith({
    prefs: { muted: true, seenHowTo: true, tone: 'honey' },
    classic: { best: 1500, baseline: 1500, engine },
  });
  const { context, page } = await open({ save });
  // 16：指向已被占用的 (2,1)，半格规则下不跳到相邻空位；幽灵变暗提示“这里放不下”
  await mouseDragTo(page, 0, 'sq2', 2, 1);
  await shot(page, '16-half-cell-blocked.png');
  await context.close();
}

await browser.close();
server.close();

if (errors.length) {
  console.error('页面报错：', errors);
  process.exit(1);
}
console.log('截图已输出到', OUT);
