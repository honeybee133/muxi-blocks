/**
 * 木息方块 · 端到端验收
 *
 * 运行：先 `npm run build`，再 `npm run test:e2e`
 * 若环境没有 Playwright 自带浏览器，可用 PW_EXE 指定 Chromium/headless_shell 路径。
 */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { SHAPES, SHAPE_BY_ID, OPENING_BONUS, CELL_COUNT, DIFFICULTY_MIN, DIFFICULTY_MAX } from '../src/core/engine.js';
import { SAVE_KEY, TONES } from '../src/store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

/* ----------------------------- 静态服务器 ----------------------------- */
function startServer() {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const file = path.join(DIST, rel);
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    const ext = path.extname(file);
    const type = ext === '.html' ? 'text/html; charset=utf-8' : ext === '.js' ? 'text/javascript' : 'application/octet-stream';
    res.writeHead(200, { 'content-type': type });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, base: `http://127.0.0.1:${port}/` });
    });
  });
}

/* ----------------------------- 测试数据 ----------------------------- */
function saveWith(over = {}) {
  return {
    version: 1,
    prefs: { muted: true, sfx: true, ambience: true, haptics: true, reduceMotion: false, tone: 'honey', seenHowTo: true, ...(over.prefs || {}) },
    stats: { best: 0, games: 0, maxCombo: 0, totalLines: 0, totalPieces: 0, ...(over.stats || {}) },
    classic: { best: 0, engine: null, ...(over.classic || {}) },
    activeMode: 'classic',
    ...Object.fromEntries(Object.entries(over).filter(([k]) => !['prefs', 'stats', 'classic'].includes(k))),
  };
}

function engineWith(over = {}) {
  return {
    version: 1,
    seed: 7,
    mode: 'classic',
    rngState: 7,
    board: Array(64).fill(0),
    pieces: ['h2', 'sq2', 'dot'],
    trayNo: 1,
    score: 0,
    combo: 0,
    maxCombo: 0,
    lines: 0,
    piecesPlaced: 0,
    moves: 0,
    gameOver: false,
    nextTileId: 10,
    openingClaimed: true,
    ...over,
  };
}

function boardOf(cells, startId = 100) {
  const board = Array(64).fill(0);
  let id = startId;
  for (const [r, c] of cells) board[r * 8 + c] = id++;
  return board;
}

function checkerboardBoard() {
  const cells = [];
  for (let r = 0; r < 8; r += 1) for (let c = 0; c < 8; c += 1) if ((r + c) % 2 === 1) cells.push([r, c]);
  return boardOf(cells, 100);
}

function assertNoFullLine(board, label = '') {
  for (let r = 0; r < 8; r += 1) {
    let full = true;
    for (let c = 0; c < 8; c += 1) if (!board[r * 8 + c]) full = false;
    assert.equal(full, false, `${label} 不应有完整第 ${r} 行`);
  }
  for (let c = 0; c < 8; c += 1) {
    let full = true;
    for (let r = 0; r < 8; r += 1) if (!board[r * 8 + c]) full = false;
    assert.equal(full, false, `${label} 不应有完整第 ${c} 列`);
  }
}

/** 在随机开局棋盘上，为指定槽位的当前手牌找第一个合法落点点击格（以形状重心点击） */
function findPlacementForPiece(snap, mode, slotIndex = 0) {
  const shapeId = snap[mode].pieces[slotIndex];
  if (!shapeId) return null;
  const shape = SHAPE_BY_ID[shapeId];
  const board = snap[mode].board;
  for (let r = 0; r <= 8 - shape.h; r += 1) {
    for (let c = 0; c <= 8 - shape.w; c += 1) {
      const ok = shape.cells.every(([dr, dc]) => !board[(r + dr) * 8 + c + dc]);
      if (ok) {
        return {
          row: r,
          col: c,
          cell: (r + Math.floor((shape.h - 1) / 2)) * 8 + c + Math.floor((shape.w - 1) / 2),
        };
      }
    }
  }
  return null;
}

/* ----------------------------- 浏览器辅助 ----------------------------- */
const EXE = process.env.PW_EXE || undefined;
const browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
let BASE = '';

const contextDefaults = { locale: 'zh-CN', timezoneId: 'Asia/Shanghai', deviceScaleFactor: 2 };

async function openPage(save = null, opts = {}) {
  const context = await browser.newContext({
    ...contextDefaults,
    viewport: opts.viewport || { width: 390, height: 844 },
    hasTouch: Boolean(opts.hasTouch),
    isMobile: Boolean(opts.mobile),
    reducedMotion: opts.reducedMotion || 'no-preference',
  });
  const page = await context.newPage();
  const errors = [];
  const requests = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  page.on('request', (req) => requests.push(req.url()));
  if (save) {
    await page.addInitScript(
      ({ key, data }) => {
        if (!sessionStorage.getItem('__muxi_e2e_seeded')) {
          localStorage.setItem(key, JSON.stringify(data));
          sessionStorage.setItem('__muxi_e2e_seeded', '1');
        }
      },
      { key: SAVE_KEY, data: save },
    );
  }
  // 无头环境没有可用的系统分享面板；统一走“复制成绩”分支，避免 navigator.share 永远不返回。
  await page.addInitScript(() => {
    try {
      Object.defineProperty(Navigator.prototype, 'share', { value: undefined, configurable: true });
    } catch {
      /* noop */
    }
  });
  await page.goto(opts.url || BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(420);
  return { context, page, errors, requests };
}

const snapshot = (page) => page.evaluate(() => window.__MUXI__.snapshot());

async function waitUnlocked(page, timeout = 4500) {
  await page.waitForFunction(
    () => {
      const s = window.__MUXI__?.snapshot();
      return (
        Boolean(s) &&
        (!s.locked ||
          s.overlayStack.includes('gameover') ||
          s.overlayStack.includes('level-result') ||
          s.classic.gameOver ||
          (s.levels && s.levels.status !== 'playing'))
      );
    },
    null,
    { timeout },
  );
}

async function waitOverlay(page, name, timeout = name === 'gameover' ? 8000 : 3000) {
  await page.waitForFunction((n) => window.__MUXI__.snapshot().overlayStack.includes(n), name, { timeout });
  await page.waitForSelector(`#${name}.is-open`, { timeout });
  await page.waitForTimeout(optsDelay(name));
}
function optsDelay(name) {
  return name === 'gameover' || name === 'confirm' ? 0 : 0;
}

async function waitOverlayGone(page, name, timeout = 3000) {
  await page.waitForFunction((n) => !window.__MUXI__.snapshot().overlayStack.includes(n), name, { timeout });
  await page.waitForSelector(`#${name}`, { state: 'hidden', timeout });
}

async function geometry(page, slotIndex) {
  return page.evaluate((idx) => {
    const cells = [...document.querySelectorAll('.cell')];
    const a = cells[0].getBoundingClientRect();
    const b = cells[1].getBoundingClientRect();
    const c = cells[8].getBoundingClientRect();
    const piece = document.querySelectorAll('.tray-slot')[idx]?.querySelector('.piece');
    const p = piece ? piece.getBoundingClientRect() : null;
    return {
      gl: a.left,
      gt: a.top,
      px: b.left - a.left,
      py: c.top - a.top,
      cell: a.width,
      cellH: a.height,
      gap: b.left - a.left - a.width,
      piece: p ? { x: p.x, y: p.y, w: p.width, h: p.height } : null,
    };
  }, slotIndex);
}

function dragPoints(shape, g, row, col, lift = 0, anchor = 'center', fracX = 0, fracY = 0) {
  const gw = shape.w * g.cell + (shape.w - 1) * g.gap;
  const gh = shape.h * g.cell + (shape.h - 1) * g.gap;
  return {
    start: { x: g.piece.x + g.piece.w / 2, y: g.piece.y + g.piece.h / 2 },
    end: {
      x: g.gl + (col + fracX) * g.px + gw / 2,
      // 鼠标：指针在木块中心；触屏：指针在木块底边下方 lift 处（底边居中）
      y: g.gt + (row + fracY) * g.py + (anchor === 'bottom' ? gh : gh / 2) + lift,
    },
  };
}

async function mouseDragTo(page, slotIndex, row, col, { fracX = 0, fracY = 0 } = {}) {
  const snap = await snapshot(page);
  const shapeId = snap[snap.activeMode].pieces[slotIndex];
  const shape = SHAPE_BY_ID[shapeId];
  const g = await geometry(page, slotIndex);
  const pts = dragPoints(shape, g, row, col, 0, 'center', fracX, fracY);
  await page.mouse.move(pts.start.x, pts.start.y);
  await page.mouse.down();
  await page.waitForSelector('.drag-ghost', { timeout: 800 });
  await page.mouse.move(pts.start.x + 10, pts.start.y - 12, { steps: 4 });
  await page.mouse.move(pts.end.x, pts.end.y, { steps: 14 });
  await page.waitForTimeout(120);
  return { ...pts, g, shape };
}

async function mousePlace(page, slotIndex, row, col) {
  await mouseDragTo(page, slotIndex, row, col);
  await page.mouse.up();
}

async function centerOf(page, selector, index = 0) {
  return page.evaluate(
    ([sel, idx]) => {
      const r = document.querySelectorAll(sel)[idx].getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    [selector, index],
  );
}

async function tapPlace(page, slotIndex, cellIndex, { touch = false } = {}) {
  const p1 = await centerOf(page, '.tray-slot', slotIndex);
  if (touch) await page.touchscreen.tap(p1.x, p1.y);
  else await page.mouse.click(p1.x, p1.y);
  await page.waitForTimeout(90);
  const p2 = await centerOf(page, '.cell', cellIndex);
  if (touch) await page.touchscreen.tap(p2.x, p2.y);
  else await page.mouse.click(p2.x, p2.y);
}

/* ----------------------------- 测试调度 ----------------------------- */
const results = [];
async function test(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name} (${Date.now() - started}ms)`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.log(`  ✗ ${name}\n    ${String(err && err.stack ? err.stack : err).split('\n').slice(0, 5).join('\n    ')}`);
  }
}

/* ========================================================================== */
/* 1. 首次启动与玩法说明                                                       */
/* ========================================================================== */
async function testFirstRun() {
  const { context, page, errors } = await openPage(null);
  await waitOverlay(page, 'howto');
  const s0 = await snapshot(page);
  assert.deepEqual(s0.overlayStack, ['howto']);
  assert.equal(await page.isVisible('#btn-howto-start'), true);
  assert.equal(await page.locator('.cell').count(), 64);
  await page.click('#btn-howto-start');
  await waitOverlayGone(page, 'howto');
  const s1 = await snapshot(page);
  assert.equal(s1.prefs.seenHowTo, true);
  assert.equal(s1.classic.pieces.length, 3);
  assert.equal(Object.hasOwn(s1, 'daily'), false, '快照不应再包含每日模式');
  assert.equal(await page.locator('#tab-daily').count(), 0);
  assert.equal(await page.locator('.mode-tab').count(), 2, '只保留经典和闯关两个模式入口');
  const activeIds = new Set(SHAPES.map((s) => s.id));
  assert.ok(s1.classic.board.filter(Boolean).length >= 2, '新开局应在 8×8 棋盘预置随机木块场景');
  assert.ok(s1.classic.board.filter(Boolean).length <= 12, 'v1.6 开局应更疏，不再是高密度预置');
  assertNoFullLine(s1.classic.board, '经典新开局');
  assert.ok(s1.classic.difficulty >= DIFFICULTY_MIN && s1.classic.difficulty <= DIFFICULTY_MAX, '每局应有随机难度系数');
  for (const id of s1.classic.pieces) {
    assert.ok(SHAPE_BY_ID[id]);
    assert.ok(activeIds.has(id), `新局手牌应来自 30 种启用形状，不应出现 ${id}`);
    assert.ok(SHAPE_BY_ID[id].area >= 3, '新局手牌不应再包含单格/两格积木');
  }
  assert.ok(findPlacementForPiece(s1, 'classic', 0) || findPlacementForPiece(s1, 'classic', 1) || findPlacementForPiece(s1, 'classic', 2));
  const storedFresh = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SAVE_KEY);
  assert.equal(Object.hasOwn(storedFresh, 'daily'), false);
  assert.equal(s1.classic.score, 0);
  assert.equal(await page.textContent('#score'), '0');
  assert.equal(await page.locator('.tray-slot.has-piece').count(), 3);
  // 刷新后不再弹出教学，并保留设置
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(350);
  assert.deepEqual((await snapshot(page)).overlayStack, []);
  await page.click('#btn-menu');
  await waitOverlay(page, 'menu');
  await page.keyboard.press('Escape');
  await waitOverlayGone(page, 'menu');
  assert.deepEqual(errors, []);
  await context.close();
}

/* ========================================================================== */
/* 2. 拖动、点选、非法落子、补牌与断点续玩                                     */
/* ========================================================================== */
async function testCoreInteraction() {
  const save = saveWith({ classic: { engine: engineWith({ pieces: ['h2', 'sq2', 'dot'] }) } });
  const { context, page, errors } = await openPage(save);
  // 拖动 h2 到第 3 行第 2 列
  const drag = await mouseDragTo(page, 0, 3, 2);
  const ghostFollow = await page.evaluate(() => {
    const el = document.querySelector('.drag-ghost');
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const ghostW = drag.shape.w * drag.g.cell + (drag.shape.w - 1) * drag.g.gap;
  const ghostH = drag.shape.h * drag.g.cell + (drag.shape.h - 1) * drag.g.gap;
  assert.ok(Math.abs(ghostFollow.x + ghostFollow.w / 2 - drag.end.x) <= 1, '鼠标拖动时幽灵块中心应紧跟指针');
  assert.ok(Math.abs(ghostFollow.y + ghostFollow.h / 2 - drag.end.y) <= 1, '鼠标拖动时幽灵块不应有纵向偏移');
  assert.ok(Math.abs(ghostFollow.w - ghostW) <= 1 && Math.abs(ghostFollow.h - ghostH) <= 1, '幽灵块尺寸应刚好贴合棋盘格');
  const dragState = await page.evaluate(() => ({
    ghost: Boolean(document.querySelector('.drag-ghost')),
    ghostInvalid: document.querySelector('.drag-ghost')?.classList.contains('is-invalid') ?? null,
    preview: [...document.querySelectorAll('.cell.preview')].map((c) => Number(c.dataset.index)),
    hint: document.querySelector('#hint-text').textContent,
  }));
  assert.equal(dragState.ghost, true);
  assert.equal(dragState.ghostInvalid, false);
  assert.deepEqual(dragState.preview.sort((a, b) => a - b), [26, 27]);
  assert.match(dragState.hint, /松手/);
  await page.mouse.up();
  await waitUnlocked(page);
  let s = await snapshot(page);
  assert.equal(s.classic.score, 2);
  assert.deepEqual(s.classic.board.map((v, i) => (v ? i : -1)).filter((i) => i >= 0), [26, 27]);
  assert.deepEqual(s.classic.pieces, [null, 'sq2', 'dot']);
  assert.equal(await page.locator('.tray-slot').nth(0).isDisabled(), true);
  assert.equal(await page.locator('.tray-slot').nth(1).isDisabled(), false);

  // 点选 sq2：悬停预览，再点击第 1 行第 1 列
  let p = await centerOf(page, '.tray-slot', 1);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(90);
  assert.equal(await page.locator('.tray-slot').nth(1).evaluate((el) => el.classList.contains('is-selected')), true);
  p = await centerOf(page, '.cell', 9);
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(80);
  const hoverPreview = await page.locator('.cell.preview').count();
  assert.equal(hoverPreview, 4);
  await page.mouse.click(p.x, p.y);
  await waitUnlocked(page);
  s = await snapshot(page);
  assert.equal(s.classic.score, 6);
  const occupied = s.classic.board.map((v, i) => (v ? i : -1)).filter((i) => i >= 0).sort((a, b) => a - b);
  assert.deepEqual(occupied, [9, 10, 17, 18, 26, 27]);
  assert.deepEqual(s.classic.pieces, [null, null, 'dot']);

  // 把 dot 拖到已占用格：半格吸附不会跳到相邻空位，应标为不可放并回弹
  await mouseDragTo(page, 2, 1, 1);
  const blockedDrag = await page.evaluate(() => ({
    ghostInvalid: document.querySelector('.drag-ghost')?.classList.contains('is-invalid') ?? null,
    preview: [...document.querySelectorAll('.cell.preview')].map((c) => Number(c.dataset.index)),
    assisted: document.querySelectorAll('.cell.preview.is-assisted').length,
    hint: document.querySelector('#hint-text').textContent,
  }));
  assert.equal(blockedDrag.ghostInvalid, true, '压在已占用格上应判为不可放，不自动跳位');
  assert.deepEqual(blockedDrag.preview, [], '不可放时不应出现落点预览');
  assert.equal(blockedDrag.assisted, 0);
  assert.match(blockedDrag.hint, /这里放不下/);
  await page.mouse.up();
  await page.waitForTimeout(380);
  s = await snapshot(page);
  assert.equal(s.classic.score, 6, '无效拖动不应得分');
  assert.deepEqual(s.classic.pieces, [null, null, 'dot'], '无效拖动不消耗手牌');
  assert.equal(s.classic.board.filter(Boolean).length, 6);
  assert.equal(await page.locator('.drag-ghost').count(), 0, '无效松手后幽灵块应回收');

  // 半格内偏差仍吸附：dot 放到 (0,1)，偏移 0.32 / 0.28 格
  await mouseDragTo(page, 2, 0, 1, { fracX: 0.32, fracY: 0.28 });
  const nearDrag = await page.evaluate(() => ({
    ghostInvalid: document.querySelector('.drag-ghost')?.classList.contains('is-invalid') ?? null,
    preview: [...document.querySelectorAll('.cell.preview')].map((c) => Number(c.dataset.index)),
    assisted: document.querySelectorAll('.cell.preview.is-assisted').length,
    hint: document.querySelector('#hint-text').textContent,
  }));
  assert.equal(nearDrag.ghostInvalid, false);
  assert.deepEqual(nearDrag.preview, [1], '半格内偏差应吸附到预判格 (0,1)');
  assert.equal(nearDrag.assisted, 0, '正常就近吸附不需要“跨格辅助”高亮');
  assert.match(nearDrag.hint, /松手吸附/);
  await page.mouse.up();
  await waitUnlocked(page);
  s = await snapshot(page);
  assert.equal(s.classic.score, 7);
  assert.deepEqual(
    s.classic.board.map((v, i) => (v ? i : -1)).filter((i) => i >= 0).sort((a, b) => a - b),
    [1, 9, 10, 17, 18, 26, 27],
  );
  assert.equal(s.classic.trayNo, 2);
  assert.equal(s.classic.pieces.every(Boolean), true);
  assert.equal(s.classic.pieces.length, 3);
  assert.equal(await page.locator('.tray-slot.has-piece').count(), 3);

  // 刷新后续玩：棋盘、分数、手牌、种子状态都应恢复
  const beforeReload = { ...s.classic };
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(350);
  const s2 = await snapshot(page);
  assert.deepEqual(s2.classic, beforeReload);
  assert.deepEqual(s2.overlayStack, []);
  assert.equal(await page.textContent('#score'), '7');
  assert.equal(await page.locator('.cell .tile').count(), 7);
  assert.deepEqual(errors, []);
  await context.close();
}

/* ========================================================================== */
/* 3. 多线消除、连击倍率、连击中断与三块补牌                                   */
/* ========================================================================== */
async function testScoringAndCombo() {
  const cells = [];
  for (let c = 2; c < 8; c += 1) cells.push([0, c], [1, c]);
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
  const save = saveWith({ classic: { best: 800, engine }, stats: { best: 800, games: 3, maxCombo: 9, totalLines: 22, totalPieces: 80 } });
  const { context, page, errors } = await openPage(save);
  await mousePlace(page, 0, 0, 0);
  // 出现大字提示
  const callout = await page.waitForSelector('.callout', { timeout: 2000 });
  const calloutText = await callout.textContent();
  assert.match(calloutText, /清屏/);
  assert.match(calloutText, /整屏 64 格/);
  assert.match(calloutText, /连击 ×5/);
  assert.equal(await page.locator('.cell.line-preview').count(), 0);
  await waitUnlocked(page);
  await page.waitForFunction(() => document.querySelector('#score').textContent === '414', null, { timeout: 2000 });
  let s = await snapshot(page);
  assert.equal(s.classic.score, 414); // 200 + 整屏 64 + 30×5 连击
  assert.equal(s.classic.combo, 5);
  assert.equal(s.classic.maxCombo, 5);
  assert.equal(s.classic.lines, 6);
  assert.equal(s.classic.board.every((v) => v === 0), true);
  assert.deepEqual(s.classic.pieces, [null, 'h3', 'v3']);
  assert.ok(TONES.includes(s.prefs.tone) && s.prefs.tone !== 'honey', '清屏后应随机换成另一种木色');
  assert.equal(await page.getAttribute('html', 'data-tone'), s.prefs.tone);
  assert.equal(await page.locator('#combo-card.is-active').count(), 1);
  assert.equal(await page.locator('#combo-card.is-hot').count(), 1);
  await page.screenshot({ path: '/tmp/muxi-e2e-combo.png' });

  // 清屏按整屏 64 格计基础分，并验证最高分不变、后续不消线只加基础分
  assert.equal(await page.textContent('#best'), '800');

  // 下一步不消线：连击归零，分数只加基础分 3
  await tapPlace(page, 1, 34); // (4,2)
  await waitUnlocked(page);
  s = await snapshot(page);
  assert.equal(s.classic.score, 417);
  assert.equal(s.classic.combo, 0);
  assert.equal(s.classic.maxCombo, 5);
  await page.waitForFunction(() => document.querySelector('#score').textContent === '417', null, { timeout: 1500 });
  assert.equal(await page.locator('#combo-card.is-active').count(), 0);
  assert.equal(await page.textContent('#combo'), '0');

  // 第三块 v3 放在第 5..7 行第 0 列：三块用完后补牌
  await tapPlace(page, 2, 56); // (7,0) -> 居中后落在 (5,0)
  await waitUnlocked(page);
  s = await snapshot(page);
  assert.equal(s.classic.score, 420);
  assert.equal(s.classic.trayNo, 3);
  assert.equal(s.classic.pieces.every(Boolean), true);
  await page.waitForFunction(() => document.querySelector('#score').textContent === '420', null, { timeout: 1500 });
  assert.deepEqual(errors, []);
  await context.close();
}

/* ========================================================================== */
/* 4. 结算、新纪录、分享、查看棋盘与重新开始                                   */
/* ========================================================================== */
async function testGameOverFlows() {
  const dead = () => engineWith({
    board: checkerboardBoard(),
    pieces: ['dot', 'dot', 'v2'],
    score: 2380,
    combo: 0,
    maxCombo: 7,
    lines: 20,
    piecesPlaced: 70,
    moves: 70,
    trayNo: 30,
    nextTileId: 900,
  });
  // --- 4a 未破纪录 ---
  let save = saveWith({
    prefs: { muted: false, seenHowTo: true },
    classic: { best: 3000, engine: dead() },
    stats: { best: 3000, games: 12, maxCombo: 9, totalLines: 64, totalPieces: 150 },
  });
  let { context, page, errors } = await openPage(save);
  await tapPlace(page, 0, 0);
  await waitUnlocked(page);
  let s = await snapshot(page);
  assert.equal(s.classic.score, 2381);
  await tapPlace(page, 1, 9);
  // 无空间可下：先开放 1.5 秒观察窗，没有拿起木块才自动进入 3 秒渐暗。
  await page.waitForFunction(() => window.__MUXI__.snapshot().ending.grace, null, { timeout: 1500 });
  let graceState = await snapshot(page);
  assert.equal(graceState.ending.pending, true);
  assert.equal(graceState.ending.holding, false);
  assert.equal(await page.evaluate(() => document.body.classList.contains('is-ending')), false);
  await page.waitForTimeout(1000);
  assert.equal(await page.evaluate(() => document.body.classList.contains('is-ending')), false, '1.5 秒观察窗内不应提前变暗');
  await page.waitForFunction(() => document.body.classList.contains('is-ending'), null, { timeout: 3000 });
  const endingPhase = await page.evaluate(() => {
    const overlay = document.querySelector('#gameover');
    const veil = document.querySelector('.gameover-veil');
    return {
      overlayOpen: overlay.classList.contains('is-open'),
      overlayHidden: overlay.hidden,
      veilTransition: getComputedStyle(veil).transitionDuration,
      veilOpacity: Number(getComputedStyle(veil).opacity),
      audio: window.__MUXI__.audio(),
    };
  });
  assert.equal(endingPhase.overlayOpen, false, '渐暗阶段不应立刻弹出结算');
  assert.equal(endingPhase.overlayHidden, true);
  assert.ok(/3s|3000ms/.test(endingPhase.veilTransition), '无空间结束的暗幕应持续 3 秒');
  assert.ok(endingPhase.veilOpacity < 1, '暗幕应在渐入而非瞬间全黑');
  assert.equal(endingPhase.audio.lastSfx, 'gameover', '结束时应播放失败音效');
  assert.equal((await snapshot(page)).ending.kind, 'no-space');
  assert.equal((await snapshot(page)).ending.pending, true);
  // 渐暗 2.5 秒时仍应留着最后盘面，不能提前把结算盖上来。
  await page.waitForTimeout(2500);
  const midEnding = await page.evaluate(() => {
    const veil = document.querySelector('.gameover-veil');
    return {
      open: document.querySelector('#gameover').classList.contains('is-open'),
      hidden: document.querySelector('#gameover').hidden,
      opacity: Number(getComputedStyle(veil).opacity),
      ending: document.body.classList.contains('is-ending'),
    };
  });
  assert.equal(midEnding.open, false, '渐暗未完成时不应提前弹出结算');
  assert.equal(midEnding.hidden, true);
  assert.equal(midEnding.ending, true);
  assert.ok(midEnding.opacity > 0 && midEnding.opacity < 1, '渐暗中段应能看到逐渐变暗的最后盘面');
  await waitOverlay(page, 'gameover');
  assert.equal((await snapshot(page)).ending.pending, false);
  assert.equal(await page.isVisible('#btn-again'), true, '渐暗后应显示重新开始按钮');
  assert.equal(await page.isVisible('#btn-result-menu'), true, '渐暗后应显示菜单按钮');
  s = await snapshot(page);
  assert.equal(s.classic.score, 2382);
  assert.equal(s.classic.gameOver, true);
  assert.equal(s.locked, true);
  // 结算写入统计、最高分与局数
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SAVE_KEY);
  assert.equal(stored.classic.best, 3000);
  assert.equal(stored.stats.games, 13);
  assert.equal(stored.stats.totalLines, 84);
  assert.equal(stored.stats.totalPieces, 222);
  assert.equal(stored.stats.best, 3000);
  assert.equal(await page.isVisible('#new-best'), false);
  assert.match(await page.textContent('#result-title'), /摆到这里/);
  assert.equal(await page.textContent('#result-score'), '2382');
  assert.equal(await page.textContent('#result-sub'), '历史最佳 3000 分');
  assert.equal(await page.textContent('#result-lines'), '20');
  assert.equal(await page.textContent('#result-combo'), '7');
  assert.equal(await page.textContent('#result-pieces'), '72');

  // 分享（无 navigator.share 时复制到剪贴板并提示）
  await page.click('#btn-share');
  await page.waitForFunction(() => document.querySelector('#toast').classList.contains('is-show'), null, { timeout: 2000 });
  assert.match(await page.textContent('#toast'), /复制|截图/);
  await page.waitForTimeout(250);

  // v1.6：居中结束面板不可关闭/不可回看棋盘；遮罩点击与 Esc 都无效
  const centerLayout = await page.evaluate(() => {
    const r = (sel) => document.querySelector(sel).getBoundingClientRect();
    const sheet = r('#gameover .sheet');
    const again = r('#btn-again');
    const menu = r('#btn-result-menu');
    return {
      vw: window.innerWidth,
      vh: window.innerHeight,
      sheetCx: sheet.left + sheet.width / 2,
      sheetCy: sheet.top + sheet.height / 2,
      againVisible: again.width > 0 && again.height > 0 && again.left >= 0 && again.right <= window.innerWidth && again.top >= 0 && again.bottom <= window.innerHeight,
      menuVisible: menu.width > 0 && menu.height > 0 && menu.left >= 0 && menu.right <= window.innerWidth && menu.top >= 0 && menu.bottom <= window.innerHeight,
      shareVisible: r('#btn-share').height > 0,
      noViewBoard: document.querySelector('#btn-view-board') === null,
    };
  });
  assert.equal(centerLayout.noViewBoard, true, '结束面板不应再有“看看棋盘”');
  assert.equal(centerLayout.againVisible, true, '“重新开始”应完整显示在视口内');
  assert.equal(centerLayout.menuVisible, true, '“菜单”应完整显示在视口内');
  assert.ok(Math.abs(centerLayout.sheetCx - centerLayout.vw / 2) < 2, '结束面板应水平居中');
  assert.ok(Math.abs(centerLayout.sheetCy - centerLayout.vh / 2) < 90, '结束面板应在屏幕正中弹出');
  assert.equal(centerLayout.shareVisible, true);
  await page.locator('#gameover .overlay-backdrop').dispatchEvent('click');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => document.querySelector('#gameover').classList.contains('is-open')), true, '点击遮罩/Esc 不应关闭结束面板');
  assert.equal(await page.evaluate(() => document.body.classList.contains('is-ending')), true);
  s = await snapshot(page);
  assert.deepEqual(s.overlayStack, ['gameover']);
  assert.equal(s.classic.gameOver, true);
  assert.equal(s.locked, true);
  // 从结束面板打开菜单：游戏结束面板保留在底层，菜单在其上方
  await page.click('#btn-result-menu');
  await waitOverlay(page, 'menu');
  const layers = await page.evaluate(() => ({
    stack: window.__MUXI__.snapshot().overlayStack,
    menuZ: Number(getComputedStyle(document.querySelector('#menu')).zIndex),
    overZ: Number(getComputedStyle(document.querySelector('#gameover')).zIndex),
    overOpen: document.querySelector('#gameover').classList.contains('is-open'),
    ending: document.body.classList.contains('is-ending'),
  }));
  assert.deepEqual(layers.stack, ['gameover', 'menu']);
  assert.ok(layers.menuZ > layers.overZ, '菜单应压在结束面板上层');
  assert.equal(layers.overOpen, true);
  assert.equal(layers.ending, true);
  await page.keyboard.press('Escape');
  await waitOverlayGone(page, 'menu');
  await page.waitForTimeout(80);
  s = await snapshot(page);
  assert.deepEqual(s.overlayStack, ['gameover'], '关闭菜单后应回到结束面板');
  assert.equal(await page.isVisible('#gameover .sheet'), true);
  assert.equal(await page.isVisible('#btn-again'), true);
  // 从叠加菜单走确认：取消保留原局；确认后关闭所有弹层并真正开始新局
  await page.click('#btn-result-menu');
  await waitOverlay(page, 'menu');
  await page.click('#btn-restart');
  await waitOverlay(page, 'confirm');
  await page.click('#btn-confirm-cancel');
  await waitOverlayGone(page, 'confirm');
  assert.deepEqual((await snapshot(page)).overlayStack, ['gameover', 'menu']);
  await page.click('#btn-restart');
  await waitOverlay(page, 'confirm');
  await page.click('#btn-confirm-ok');
  await waitOverlayGone(page, 'menu');
  await waitOverlayGone(page, 'gameover');
  await page.waitForTimeout(220);
  s = await snapshot(page);
  assert.deepEqual(s.overlayStack, []);
  assert.equal(s.classic.gameOver, false);
  assert.equal(s.classic.score, 0);
  assert.ok(s.classic.board.filter(Boolean).length >= 2, '重新开始应生成随机预置棋盘');
  assert.ok(s.classic.board.filter(Boolean).length <= 12);
  assertNoFullLine(s.classic.board, '重新开始的新局');
  assert.ok(s.classic.difficulty >= DIFFICULTY_MIN && s.classic.difficulty <= DIFFICULTY_MAX);
  assert.equal(s.classic.pieces.every(Boolean), true);
  assert.ok(s.classic.pieces.every((id) => SHAPE_BY_ID[id].area >= 3), '重开手牌不含 1/2 格积木');
  assert.equal(await page.evaluate(() => document.body.classList.contains('is-ending')), false);
  assert.equal(s.locked, false);
  assert.equal(await page.textContent('#score'), '0');
  const storedAfterRestart = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SAVE_KEY);
  assert.equal(storedAfterRestart.stats.games, 13, '重新开始不应重复计局');
  assert.equal(storedAfterRestart.classic.best, 3000);
  assert.equal(await page.textContent('#best'), '3000');
  assert.deepEqual(errors, []);
  await context.close();

  // --- 4b 破纪录 + 居中“重新开始”按钮 ---
  save = saveWith({
    classic: { best: 1000, engine: { ...dead(), score: 1200 } },
    stats: { best: 1000, games: 3, maxCombo: 5, totalLines: 10, totalPieces: 20 },
  });
  ({ context, page, errors } = await openPage(save));
  await tapPlace(page, 0, 0);
  await waitUnlocked(page);
  await tapPlace(page, 1, 9);
  await waitOverlay(page, 'gameover');
  assert.equal(await page.isVisible('#new-best'), true);
  assert.match(await page.textContent('#result-title'), /新纪录/);
  assert.equal(await page.textContent('#result-score'), '1202');
  assert.equal(await page.textContent('#result-sub'), '超过了之前的 1000 分');
  let storedB = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SAVE_KEY);
  assert.equal(storedB.classic.best, 1202);
  assert.equal(storedB.stats.best, 1202);
  assert.equal(storedB.stats.games, 4);
  await page.screenshot({ path: '/tmp/muxi-e2e-newrecord.png' });
  await page.click('#btn-again');
  await waitOverlayGone(page, 'gameover');
  await page.waitForTimeout(260);
  s = await snapshot(page);
  assert.deepEqual(s.overlayStack, []);
  assert.equal(s.classic.gameOver, false);
  assert.equal(s.classic.score, 0);
  assert.ok(s.classic.board.filter(Boolean).length >= 2);
  assert.ok(s.classic.board.filter(Boolean).length <= 12);
  assertNoFullLine(s.classic.board, '再来一局的新局');
  assert.equal(s.classic.pieces.every(Boolean), true);
  assert.ok(s.classic.pieces.every((id) => SHAPE_BY_ID[id].area >= 3));
  assert.ok(s.classic.difficulty >= DIFFICULTY_MIN && s.classic.difficulty <= DIFFICULTY_MAX);
  assert.equal(s.locked, false);
  assert.equal(await page.textContent('#best'), '1202');
  storedB = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SAVE_KEY);
  assert.equal(storedB.stats.games, 4);
  assert.equal(storedB.classic.best, 1202);
  // 刷新后是一局全新的棋，不重复弹结算
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(350);
  s = await snapshot(page);
  assert.deepEqual(s.overlayStack, []);
  assert.equal(s.locked, false);
  assert.equal(s.classic.gameOver, false);
  assert.equal(s.classic.score, 0);
  assert.deepEqual(errors, []);
  await context.close();

}

/* ========================================================================== */
/* 5. 每日下线：旧存档迁移、只剩经典与闯关两个入口                               */
/* ========================================================================== */
async function testDailyRemoved() {
  const classicBoard = boardOf([[4, 4], [4, 5]], 50);
  const classicEngine = engineWith({ board: classicBoard, pieces: ['v3', 'sq2', 'dot'], score: 2, nextTileId: 60 });
  const legacy = saveWith({
    activeMode: 'daily',
    classic: { best: 120, engine: classicEngine },
  });
  // 模拟旧版本留下的 activeMode/每日存档；载入时应自动回经典并丢弃每日字段。
  legacy.daily = {
    date: '2020-01-01',
    best: 999,
    baseline: 0,
    engine: engineWith({ mode: 'daily', score: 888, board: boardOf([[0, 0]], 70) }),
  };
  const { context, page, errors } = await openPage(legacy);
  const s = await snapshot(page);
  assert.equal(s.activeMode, 'classic');
  assert.equal(Object.hasOwn(s, 'daily'), false);
  assert.equal(Object.hasOwn(s, 'today'), false);
  assert.equal(s.classic.score, 2);
  assert.deepEqual(s.classic.board, classicBoard);
  assert.equal(await page.locator('#tab-daily').count(), 0);
  assert.deepEqual(await page.locator('.mode-tab').allTextContents().then((a) => a.map((x) => x.trim().replace(/\s+/g, ''))), ['经典', '闯关']);
  assert.equal(await page.locator('.mode-tab').count(), 2);
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SAVE_KEY);
  assert.equal(Object.hasOwn(stored, 'daily'), false);
  assert.equal(stored.activeMode, 'classic');
  assert.equal(stored.classic.engine.score, 2);
  await page.click('#tab-levels');
  await waitOverlay(page, 'levels');
  assert.equal((await snapshot(page)).activeMode, 'levels');
  await page.click('#btn-levels-classic');
  await waitOverlayGone(page, 'levels');
  assert.equal((await snapshot(page)).activeMode, 'classic');
  assert.deepEqual(errors, []);
  await context.close();
}

/* ========================================================================== */
/* 6. 菜单、木色、设置持久化与减少动态效果                                     */
/* ========================================================================== */
async function testSettingsAndPersistence() {
  const save = saveWith({
    prefs: { muted: false, sfx: true, ambience: true, haptics: true, reduceMotion: false, tone: 'honey', seenHowTo: true },
    classic: { best: 50, engine: engineWith({ pieces: ['dot', 'dot', 'dot'] }) },
    stats: { best: 50, games: 2, maxCombo: 3, totalLines: 5, totalPieces: 12 },
  });
  const { context, page, errors } = await openPage(save);
  await page.click('#btn-menu');
  await waitOverlay(page, 'menu');
  assert.equal(await page.textContent('#stat-best'), '50');
  assert.equal(await page.textContent('#stat-games'), '2');
  assert.equal(await page.textContent('#stat-combo'), '3');
  assert.equal(await page.textContent('#stat-lines'), '5');

  // 换木色
  await page.click('.tone-swatch[data-tone="plum"]');
  await page.waitForTimeout(120);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.tone), 'plum');
  assert.equal(await page.locator('.tone-swatch[data-tone="plum"]').getAttribute('aria-checked'), 'true');
  assert.equal(await page.locator('.tone-swatch.is-active').count(), 1);

  // 减少动态效果
  await page.locator('label.switch-row', { has: page.locator('#pref-motion') }).click();
  await page.waitForTimeout(100);
  assert.equal(await page.isChecked('#pref-motion'), true);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.motion), 'reduced');

  // 关闭音效
  await page.locator('label.switch-row', { has: page.locator('#pref-sfx') }).click();
  await page.waitForTimeout(100);
  assert.equal(await page.isChecked('#pref-sfx'), false);

  let stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SAVE_KEY);
  assert.equal(stored.prefs.tone, 'plum');
  assert.equal(stored.prefs.reduceMotion, true);
  assert.equal(stored.prefs.sfx, false);
  assert.equal(stored.prefs.seenHowTo, true);

  // 重开确认框：取消不清空
  await page.click('#btn-restart');
  await waitOverlay(page, 'confirm');
  await page.click('#btn-confirm-cancel');
  await waitOverlayGone(page, 'confirm');
  assert.equal((await snapshot(page)).classic.pieces.length, 3);

  // 关闭菜单并刷新：设置仍然生效
  await page.locator('#menu .icon-btn[data-close="menu"]').click();
  await waitOverlayGone(page, 'menu');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(350);
  let s = await snapshot(page);
  assert.equal(s.prefs.tone, 'plum');
  assert.equal(s.prefs.reduceMotion, true);
  assert.equal(s.prefs.sfx, false);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.tone), 'plum');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.motion), 'reduced');

  // 减少动态模式下依然能正常落子与消线
  await tapPlace(page, 0, 56);
  await waitUnlocked(page);
  s = await snapshot(page);
  assert.equal(s.classic.score, 1);
  assert.equal(await page.textContent('#score'), '1');

  // 静音按钮：打开/关闭
  await page.click('#btn-sound');
  await page.waitForTimeout(80);
  assert.equal(await page.locator('#btn-sound.is-muted').count(), 1);
  s = await snapshot(page);
  assert.equal(s.prefs.muted, true);
  await page.click('#btn-sound');
  await page.waitForTimeout(80);
  s = await snapshot(page);
  assert.equal(s.prefs.muted, false);
  assert.equal(await page.locator('#btn-sound.is-muted').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
}

/* ========================================================================== */
/* 7. 真实触屏：拖放、点选、不触发页面滚动                                     */
/* ========================================================================== */
async function testTouch() {
  const save = saveWith({ classic: { engine: engineWith({ pieces: ['h3', 'sq2', 'dot'] }) } });
  const { context, page, errors } = await openPage(save, { hasTouch: true, mobile: true, viewport: { width: 390, height: 844 } });
  const snap = await snapshot(page);
  const shape = SHAPE_BY_ID[snap.classic.pieces[0]];
  const g = await geometry(page, 0);
  const pickupLift = 1.4 * g.py;
  const pts = dragPoints(shape, g, 2, 1, pickupLift, 'bottom');
  const cdp = await context.newCDPSession(page);
  const tp = (p) => [{ x: Math.round(p.x), y: Math.round(p.y), id: 1, radiusX: 6, radiusY: 6, force: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(pts.start) });
  // 按下的一瞬间：幽灵块已经出现在手指上方 1.4 个棋盘行距处（不需要先移动）
  await page.waitForSelector('.drag-ghost', { timeout: 800 });
  const picked = await page.evaluate(() => {
    const el = document.querySelector('.drag-ghost');
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  assert.ok(Math.abs(picked.x + picked.w / 2 - pts.start.x) <= 1.5, '按下时幽灵块应水平居中于手指');
  assert.ok(Math.abs(picked.y + picked.h - (pts.start.y - pickupLift)) <= 1.5, '按下时幽灵块底边应立刻在手指上方 1.4 格');
  for (let i = 1; i <= 16; i += 1) {
    const t = i / 16;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: tp({ x: pts.start.x + (pts.end.x - pts.start.x) * t, y: pts.start.y + (pts.end.y - pts.start.y) * t }),
    });
    await page.waitForTimeout(14);
  }
  await page.waitForTimeout(150);
  const during = await page.evaluate(() => ({
    ghost: (() => {
      const el = document.querySelector('.drag-ghost');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    })(),
    preview: [...document.querySelectorAll('.cell.preview')].map((c) => Number(c.dataset.index)),
    scrollY: window.scrollY,
  }));
  assert.ok(during.ghost, '拖动时应出现幽灵块');
  assert.deepEqual(during.preview.sort((a, b) => a - b), [17, 18, 19]);
  assert.equal(during.scrollY, 0);
  const ghostW = shape.w * g.cell + (shape.w - 1) * g.gap;
  const ghostH = shape.h * g.cell + (shape.h - 1) * g.gap;
  assert.ok(Math.abs(during.ghost.x + during.ghost.w / 2 - pts.end.x) <= 1.5, '幽灵块应始终水平居中于手指');
  assert.ok(Math.abs(during.ghost.y + during.ghost.h - (pts.end.y - pickupLift)) <= 1.5, '幽灵块底边应始终保持在手指上方 1.4 格');
  assert.ok(Math.abs(during.ghost.w - ghostW) <= 1.5 && Math.abs(during.ghost.h - ghostH) <= 1.5, '幽灵块尺寸应贴合棋盘格');
  await page.screenshot({ path: '/tmp/muxi-e2e-touch-drag.png' });
  // 松手前最后位置故意偏离格线约 1/3 格：仍应吸附到最近的目标格
  const releasePoint = { x: pts.end.x + g.px * 0.32, y: pts.end.y + g.py * 0.28 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(releasePoint) });
  await page.waitForTimeout(90);
  const snapState = await page.evaluate(() => {
    const el = document.querySelector('.drag-ghost');
    const r = el.getBoundingClientRect();
    return {
      ghost: { x: r.x, y: r.y, w: r.width, h: r.height },
      preview: [...document.querySelectorAll('.cell.preview')].map((c) => Number(c.dataset.index)),
    };
  });
  assert.deepEqual(snapState.preview.sort((a, b) => a - b), [17, 18, 19], '未对齐格线时也应自动吸附到最近格子');
  assert.ok(Math.abs(snapState.ghost.x + snapState.ghost.w / 2 - releasePoint.x) <= 1.5);
  assert.ok(Math.abs(snapState.ghost.y + snapState.ghost.h - (releasePoint.y - pickupLift)) <= 1.5);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await waitUnlocked(page);
  // 拖动结束后立即轻点下一块：新 pointerdown 应解除防误触窗口，点选不能被吞
  const quickPoint = await centerOf(page, '.tray-slot', 1);
  await page.touchscreen.tap(quickPoint.x, quickPoint.y);
  await page.waitForTimeout(100);
  assert.equal(
    await page.locator('.tray-slot').nth(1).evaluate((el) => el.classList.contains('is-selected')),
    true,
    '拖动后立即轻点下一块应进入选中',
  );
  assert.equal(await page.locator('.drag-ghost').count(), 0, '轻点选中不应留下幽灵块');
  let s = await snapshot(page);
  assert.equal(s.classic.score, 3);
  assert.deepEqual(s.classic.board.map((v, i) => (v ? i : -1)).filter((i) => i >= 0), [17, 18, 19]);
  assert.deepEqual(s.classic.pieces, [null, 'sq2', 'dot']);
  const beforeInvalid = s;

  const shape2 = SHAPE_BY_ID[s.classic.pieces[1]];
  const g2 = await geometry(page, 1);
  const touchDrag = async (pts, steps = 14) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(pts.start) });
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: tp({ x: pts.start.x + (pts.end.x - pts.start.x) * t, y: pts.start.y + (pts.end.y - pts.start.y) * t }),
      });
      await page.waitForTimeout(14);
    }
    await page.waitForTimeout(120);
  };
  const touchEnd = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

  // 真正无效：拖到棋盘上方足够远的位置 → 回到托盘，不改变棋局
  await touchDrag(dragPoints(shape2, g2, -3, 1, 1.4 * g2.py, 'bottom'));
  const farDrag = await page.evaluate(() => {
    const el = document.querySelector('.drag-ghost');
    return {
      exists: Boolean(el),
      invalid: el ? el.classList.contains('is-invalid') : false,
      preview: document.querySelectorAll('.cell.preview').length,
    };
  });
  assert.equal(farDrag.exists, true);
  assert.equal(farDrag.invalid, true, '半格内没有合法落点时应显示不可放');
  assert.equal(farDrag.preview, 0);
  await touchEnd();
  await page.waitForTimeout(380);
  assert.equal(await page.locator('.drag-ghost').count(), 0, '无效松手后幽灵块应回收到托盘');
  s = await snapshot(page);
  assert.equal(s.classic.score, beforeInvalid.classic.score);
  assert.deepEqual(s.classic.board, beforeInvalid.classic.board);
  assert.deepEqual(s.classic.pieces, beforeInvalid.classic.pieces);
  assert.equal(await page.locator('.tray-slot').nth(1).evaluate((el) => el.classList.contains('is-dragging')), false);

  // 压到已有木块：sq2 指向与 h3 重叠的 (2,1) 时必须判为不可放，不能自动跳到 (3,1)
  await touchDrag(dragPoints(shape2, g2, 2, 1, 1.4 * g2.py, 'bottom'));
  const blockedDrag = await page.evaluate(() => {
    const el = document.querySelector('.drag-ghost');
    return {
      exists: Boolean(el),
      invalid: el ? el.classList.contains('is-invalid') : false,
      preview: [...document.querySelectorAll('.cell.preview')].map((c) => Number(c.dataset.index)),
      hint: document.querySelector('#hint-text').textContent,
    };
  });
  assert.equal(blockedDrag.exists, true);
  assert.equal(blockedDrag.invalid, true, '压到已有木块上不应自动改判为相邻空位');
  assert.deepEqual(blockedDrag.preview, [], '重叠位置不应出现落点预览');
  assert.match(blockedDrag.hint, /这里放不下/);
  await touchEnd();
  await page.waitForTimeout(380);
  assert.equal(await page.locator('.drag-ghost').count(), 0, '无效松手后幽灵块应回收');
  s = await snapshot(page);
  assert.equal(s.classic.score, beforeInvalid.classic.score);
  assert.deepEqual(s.classic.board, beforeInvalid.classic.board);
  assert.deepEqual(s.classic.pieces, beforeInvalid.classic.pieces);

  // 半格内的偏差仍可吸附：sq2 指向合法位置 (3,1)，偏移 0.32 / 0.28 格
  await touchDrag(dragPoints(shape2, g2, 3, 1, 1.4 * g2.py, 'bottom', 0.32, 0.28));
  const nearDrag = await page.evaluate(() => {
    const el = document.querySelector('.drag-ghost');
    return {
      exists: Boolean(el),
      invalid: el ? el.classList.contains('is-invalid') : false,
      preview: [...document.querySelectorAll('.cell.preview')].map((c) => Number(c.dataset.index)),
      assisted: document.querySelectorAll('.cell.preview.is-assisted').length,
      hint: document.querySelector('#hint-text').textContent,
    };
  });
  assert.equal(nearDrag.exists, true);
  assert.equal(nearDrag.invalid, false, '半格内指向合法位置应可吸附');
  assert.deepEqual(nearDrag.preview.sort((a, b) => a - b), [25, 26, 33, 34], '半格内偏差应吸附到预判格 (3,1)');
  assert.equal(nearDrag.assisted, 0, '正常半格吸附不显示跨格辅助高亮');
  assert.match(nearDrag.hint, /松手吸附/);
  await touchEnd();
  await waitUnlocked(page);
  s = await snapshot(page);
  assert.equal(s.classic.score, 7);
  assert.deepEqual(
    s.classic.board.map((v, i) => (v ? i : -1)).filter((i) => i >= 0).sort((a, b) => a - b),
    [17, 18, 19, 25, 26, 33, 34],
  );
  assert.equal(s.classic.lines, 0);
  assert.deepEqual(s.classic.pieces, [null, null, 'dot']);

  // 触屏点选：点 dot 再点 (4,4)
  const p1 = await centerOf(page, '.tray-slot', 2);
  await page.touchscreen.tap(p1.x, p1.y);
  await page.waitForTimeout(160);
  assert.equal(await page.locator('.tray-slot').nth(2).evaluate((el) => el.classList.contains('is-selected')), true);
  assert.equal(await page.locator('.drag-ghost').count(), 0, '轻点选中后临时幽灵块应移除');
  const p2 = await centerOf(page, '.cell', 36);
  await page.touchscreen.tap(p2.x, p2.y);
  await waitUnlocked(page);
  s = await snapshot(page);
  assert.equal(s.classic.score, 8);
  const occupied = s.classic.board.map((v, i) => (v ? i : -1)).filter((i) => i >= 0).sort((a, b) => a - b);
  assert.deepEqual(occupied, [17, 18, 19, 25, 26, 33, 34, 36]);
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  assert.deepEqual(errors, []);
  await context.close();
}

/* ========================================================================== */
/* 7b. 首消清屏 + 开门红与渐进难度                                               */
/* ========================================================================== */
async function testOpeningAndProgression() {
  const cells = [];
  for (let c = 2; c < 8; c += 1) cells.push([0, c], [1, c]);
  const save = saveWith({
    prefs: { muted: true, seenHowTo: true, tone: 'honey' },
    classic: {
      best: 0,
      baseline: 0,
      engine: engineWith({
        board: boardOf(cells, 100),
        pieces: ['sq2', 'h3', 'dot'],
        score: 0,
        combo: 0,
        maxCombo: 0,
        lines: 0,
        piecesPlaced: 4,
        moves: 4,
        trayNo: 2,
        openingClaimed: false,
        nextTileId: 500,
      }),
    },
  });
  const { context, page, errors } = await openPage(save);
  let s = await snapshot(page);
  assert.equal(s.classic.openingClaimed, false);
  assert.equal(await page.textContent('#mode-note'), `首消奖励 +${OPENING_BONUS}`);

  // 首消清屏并拿开门红：夹具棋盘上 2 行待消 + sq2，一步清空整盘
  let p = await centerOf(page, '.tray-slot', 0);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(80);
  p = await centerOf(page, '.cell', 0);
  // 在页面内测量：从棋盘 click 到目标格木块消失（与分级消除测试相同，排除 Playwright IPC 抖动）
  await page.evaluate(() => {
    window.__openingClearT0 = 0;
    window.__openingClearMs = null;
    document.querySelector('#board').addEventListener(
      'click',
      () => {
        window.__openingClearT0 = performance.now();
        const settle = () => {
          if (!document.querySelector('.cell[data-index="0"] .tile')) {
            window.__openingClearMs = performance.now() - window.__openingClearT0;
          } else {
            requestAnimationFrame(settle);
          }
        };
        requestAnimationFrame(settle);
      },
      { capture: true, once: true },
    );
  });
  await page.mouse.click(p.x, p.y);
  await page.waitForSelector('.callout', { timeout: 1500 });
  assert.equal(await page.locator('.board-wrap.is-full-clear').count(), 1, '首消清屏应触发整面清空特效类');
  await waitUnlocked(page);
  const elapsed = await page.evaluate(() => window.__openingClearMs);
  assert.ok(Number.isFinite(elapsed), '首消应立即完成（未测到清格完成时刻）');
  assert.ok(elapsed < 450, `首消应立即完成，实际页内 ${elapsed}ms`);
  const calloutText = await page.textContent('.callout');
  const openingFloat = await page.locator('.fx-float.is-opening').count();
  assert.match(calloutText, /清屏/);
  assert.match(calloutText, /整屏 64 格/);
  assert.match(calloutText, new RegExp(`开门红 \\+${OPENING_BONUS}`));
  assert.ok(openingFloat >= 1, '首消应出现“开门红 +50”飘字');
  assert.equal(await page.locator('.callout.tier-4').count(), 1);
  await page.waitForTimeout(220);
  s = await snapshot(page);
  const expected = CELL_COUNT + 30 + OPENING_BONUS; // 整屏 64 + 2 线奖励 30 + 开门红 50
  assert.equal(s.classic.score, expected);
  assert.equal(s.classic.combo, 1);
  assert.equal(s.classic.lines, 2);
  assert.equal(s.classic.openingClaimed, true);
  assert.equal(s.classic.board.every((v) => !v), true);
  assert.ok(TONES.includes(s.prefs.tone) && s.prefs.tone !== 'honey', '清屏后应随机换成另一种木色');
  assert.equal(await page.getAttribute('html', 'data-tone'), s.prefs.tone);
  const clearTone = s.prefs.tone;
  assert.equal(await page.textContent('#best'), String(expected));
  assert.match(await page.textContent('#mode-note'), /没有倒计时/);

  // 刷新后开门红不会重复发放
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(350);
  s = await snapshot(page);
  assert.equal(s.classic.openingClaimed, true);
  assert.equal(s.classic.score, expected);
  assert.equal(s.prefs.tone, clearTone, '换色应随偏好持久化');
  assert.match(await page.textContent('#mode-note'), /没有倒计时/);
  assert.deepEqual(errors, []);
  await context.close();

  // 难度阶段提升时的上手提示：第 6 手起进入“渐入佳境”
  const stageSave = saveWith({
    classic: {
      engine: engineWith({
        pieces: ['dot', 'dot', 'dot'],
        piecesPlaced: 3,
        moves: 3,
        trayNo: 2,
        score: 220,
        lines: 4,
        combo: 0,
        maxCombo: 2,
        openingClaimed: true,
      }),
    },
    stats: { best: 220, games: 1, maxCombo: 2, totalLines: 4, totalPieces: 3 },
  });
  const second = await openPage(stageSave);
  await tapPlace(second.page, 0, 0);
  await waitUnlocked(second.page);
  await tapPlace(second.page, 1, 1);
  await waitUnlocked(second.page);
  await tapPlace(second.page, 2, 2);
  await second.page.waitForSelector('#toast.is-show', { timeout: 2000 });
  assert.match(await second.page.textContent('#toast'), /渐入佳境/);
  await waitUnlocked(second.page);
  const s2 = await snapshot(second.page);
  assert.equal(s2.classic.piecesPlaced, 6);
  assert.equal(s2.classic.trayNo, 3);
  assert.deepEqual(second.errors, []);
  await second.context.close();
}

/* ========================================================================== */
/* 7c. 即时消除与 1–4 线逐级演出                                                */
/* ========================================================================== */
async function testInstantTieredClear() {
  const rowsBoard = (rows, fromCol = 1, toCol = 7) => {
    const list = [];
    for (const r of rows) for (let c = fromCol; c <= toCol; c += 1) list.push([r, c]);
    return boardOf(list, 100);
  };
  const fourLineCells = [];
  for (let c = 2; c < 8; c += 1) fourLineCells.push([0, c], [1, c]);
  for (let r = 2; r < 8; r += 1) fourLineCells.push([r, 0], [r, 1]);
  // 留 8 个不参与消线的余块，避免普通 1–4 线消线被 v1.7「清风收尾」（剩 ≤7 格）转成清屏
  const residualCells = [[5, 4], [5, 5], [5, 6], [5, 7], [6, 4], [6, 5], [6, 6], [6, 7]];
  const cases = [
    {
      name: '1 线',
      tier: 1,
      // v1.8：改用三格拐角 l3-a 消掉整列，验证新形状可实际落子/消线；
      // 8 个余块 + l3-a 伸出的 (1,1) 余 9 格，避开清风收尾，专测单线低连击的降噪路径
      board: boardOf([[2, 0], [3, 0], [4, 0], [5, 0], [6, 0], [7, 0], ...residualCells], 100),
      pieceId: 'l3-a',
      score: 3 + 10,
      callout: null,
      calloutTier: null,
      leftover: 9,
    },
    {
      name: '2 线',
      tier: 2,
      board: boardOf([...Array.from({ length: 2 * 6 }, (_, i) => [Math.floor(i / 6), 2 + (i % 6)]), ...residualCells], 100),
      pieceId: 'sq2',
      score: 4 + 30,
      callout: /漂亮/,
      calloutTier: 2,
      leftover: 8,
    },
    {
      name: '3 线',
      tier: 3,
      board: boardOf([...Array.from({ length: 3 * 7 }, (_, i) => [Math.floor(i / 7), 1 + (i % 7)]), ...residualCells], 100),
      pieceId: 'v3',
      score: 3 + 60,
      callout: /惊艳/,
      calloutTier: 3,
      leftover: 8,
    },
    {
      name: '4 线',
      tier: 4,
      board: boardOf([...fourLineCells, ...residualCells], 100),
      pieceId: 'sq2',
      score: 4 + 100,
      callout: /完美/,
      calloutTier: 4,
      leftover: 8,
    },
    {
      name: '清屏',
      tier: 2,
      wrapTier: 4,
      fullClear: true,
      board: rowsBoard([0, 1], 2, 7),
      pieceId: 'sq2',
      score: CELL_COUNT + 30,
      callout: /清屏/,
      calloutTier: 4,
      leftover: 0,
    },
  ];
  for (const item of cases) {
    const save = saveWith({
      classic: {
        engine: engineWith({
          board: item.board,
          pieces: [item.pieceId, 'dot', 'dot'],
          openingClaimed: true,
          trayNo: 2,
          piecesPlaced: 6,
          moves: 6,
        }),
      },
    });
    const { context, page, errors } = await openPage(save);
    let p = await centerOf(page, '.tray-slot', 0);
    await page.mouse.click(p.x, p.y);
    await page.waitForTimeout(70);
    p = await centerOf(page, '.cell', 0);
    // 页面内计时：从棋盘 click 事件开始，到目标格木块从 DOM 中消失为止，
    // 不包含 Playwright 输入派发和轮询开销（旧实现约 490ms 后才清）。
    await page.evaluate(() => {
      window.__clearT0 = 0;
      window.__clearMs = null;
      document.querySelector('#board').addEventListener(
        'click',
        () => {
          window.__clearT0 = performance.now();
          const settle = () => {
            if (!document.querySelector('.cell[data-index="0"] .tile')) {
              window.__clearMs = performance.now() - window.__clearT0;
            } else {
              requestAnimationFrame(settle);
            }
          };
          requestAnimationFrame(settle);
        },
        { capture: true, once: true },
      );
    });
    await page.mouse.click(p.x, p.y);
    await page.waitForFunction(() => window.__clearMs !== null, null, { timeout: 1500 });
    const emptyMs = await page.evaluate(() => window.__clearMs);
    await waitUnlocked(page);
    const info = await page.evaluate(() => {
      const callout = document.querySelector('.callout');
      const canvas = document.querySelector('#fx-canvas');
      const ctx = canvas.getContext('2d');
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let pixels = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i]) pixels += 1;
      return {
        calloutText: callout ? callout.textContent : '',
        calloutClass: callout ? callout.className : '',
        wrapClass: document.querySelector('.board-wrap').className,
        bonusFloat: Boolean(document.querySelector('.fx-float.is-bonus')),
        openingFloat: Boolean(document.querySelector('.fx-float.is-opening')),
        pixels,
      };
    });
    assert.ok(emptyMs < 500, `${item.name} 消除落地不应有前摇延迟（实际 ${emptyMs}ms）`);
    assert.equal(info.openingFloat, false);
    assert.equal(info.bonusFloat, true);
    assert.ok(info.pixels > 500, `${item.name} 应绘制出可见粒子/光效（像素 ${info.pixels}）`);
    const wrapTier = item.wrapTier ?? item.tier;
    assert.ok(info.wrapClass.includes(`tier-${wrapTier}`), `${item.name} 应挂上 tier-${wrapTier} 棋盘光效`);
    assert.equal(
      info.wrapClass.includes('is-full-clear'),
      Boolean(item.fullClear),
      `${item.name} 是否应触发整面清屏特效`,
    );
    if (item.callout) {
      assert.match(info.calloutText, item.callout);
      assert.ok(info.calloutClass.includes(`tier-${item.calloutTier}`), `${item.name} 大字应使用 tier-${item.calloutTier}`);
    } else {
      assert.equal(info.calloutText, '', '单线低连击不弹大字的降噪设计保持不变');
    }
    await page.waitForTimeout(380);
    const s = await snapshot(page);
    assert.equal(s.classic.score, item.score, `${item.name} 得分`);
    assert.equal(s.classic.lines, item.tier, `${item.name} 消线数`);
    assert.equal(s.classic.combo, 1, `${item.name} 连击`);
    assert.equal(s.classic.board.filter(Boolean).length, item.leftover, `${item.name} 应清空对应测试格`);
    if (item.fullClear) {
      assert.ok(TONES.includes(s.prefs.tone) && s.prefs.tone !== 'honey', '清屏后应随机换成另一种木色');
    } else {
      assert.equal(s.prefs.tone, 'honey', '普通消线不应改动木色');
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
}

/* ========================================================================== */
/* 7b. 清风收尾（提高清屏）与清风整理（避免无法消除的手牌）                       */
/* ========================================================================== */
async function testSweepAndRescue() {
  // --- 清风收尾：消线后只剩 3 格，自动清空并按清屏计 64 分 ---
  const residual3 = [[7, 0], [7, 3], [7, 7]];
  const sweepCells = [];
  for (let c = 2; c < 8; c += 1) sweepCells.push([0, c], [1, c]);
  sweepCells.push(...residual3);
  let save = saveWith({
    prefs: { muted: true, seenHowTo: true, tone: 'honey' },
    stats: { best: 0, games: 0, maxCombo: 0, totalLines: 0, totalPieces: 0 },
    classic: {
      best: 0,
      baseline: 0,
      engine: engineWith({
        board: boardOf(sweepCells, 100),
        pieces: ['sq2', 'h3', 'dot'],
        score: 0,
        combo: 0,
        maxCombo: 0,
        lines: 0,
        piecesPlaced: 4,
        moves: 4,
        trayNo: 2,
        openingClaimed: true,
        nextTileId: 500,
      }),
    },
  });
  let opened = await openPage(save);
  let { context, page, errors } = opened;
  await tapPlace(page, 0, 0);
  await page.waitForSelector('.callout', { timeout: 2000 });
  const sweepCallout = await page.textContent('.callout');
  assert.match(sweepCallout, /清屏/, '≤7 格余块应由清风收尾触发清屏大字');
  assert.match(sweepCallout, /清风收尾/, '清屏副标题应标明清风收尾');
  assert.match(sweepCallout, /整屏 64 格/);
  assert.equal(await page.locator('.board-wrap.is-full-clear').count(), 1, '清风收尾应触发整面清屏特效');
  await waitUnlocked(page);
  await page.waitForTimeout(380);
  let s = await snapshot(page);
  assert.equal(s.classic.score, CELL_COUNT + 30, '清屏基础 64 + 2 线奖励 30');
  assert.equal(s.classic.lines, 2);
  assert.equal(s.classic.board.filter(Boolean).length, 0, '清风收尾后棋盘应清空');
  assert.equal(s.classic.lastSweepAt, 5, '记录清屏收尾发生步数（夹具 moves=4，本次后为第 5 步）');
  assert.ok(TONES.includes(s.prefs.tone) && s.prefs.tone !== 'honey', '清风收尾清屏也应随机换木色');
  assert.deepEqual(errors, []);
  await context.close();

  // --- 清风整理：死局盘面补牌前移走少量挡路木块，给出可消线的新手牌 ---
  // 该盘面在 v1.8 的 30 种形状下仍无任何可消线三连；放置 t-down 后第三块用完触发补牌，
  // 清风整理移走 1 格并返回三块可消线形状（确定性 rngState 夹具；本轮连锁概率改变后为 l3-c / l3-b / l3-b）。
  save = saveWith({
    prefs: { muted: true, seenHowTo: true, tone: 'honey' },
    stats: { best: 1500, games: 1, maxCombo: 5, totalLines: 52, totalPieces: 116 },
    classic: {
      best: 1500,
      baseline: 1500,
      engine: engineWith({
        seed: 4,
        rngState: 2440672587,
        board: [
          114, 114, 114, 116, 116, 116, 119, 0,
          0, 0, 0, 0, 0, 0, 119, 119,
          0, 0, 118, 0, 0, 0, 0, 119,
          91, 91, 81, 0, 73, 115, 106, 117,
          0, 0, 81, 92, 0, 115, 117, 117,
          96, 96, 0, 0, 95, 0, 0, 117,
          0, 96, 96, 102, 102, 0, 0, 0,
          0, 94, 0, 0, 105, 0, 0, 0,
        ],
        pieces: [null, null, 't-down'],
        trayNo: 39,
        score: 1310,
        combo: 0,
        maxCombo: 5,
        lines: 52,
        piecesPlaced: 116,
        moves: 116,
        openingClaimed: true,
        lastSweepAt: -999,
        difficulty: 0.512,
        nextTileId: 120,
      }),
    },
  });
  opened = await openPage(save);
  ({ context, page, errors } = opened);
  s = await snapshot(page);
  const beforeFilled = s.classic.board.filter(Boolean).length;
  assert.equal(beforeFilled, 33, '死局夹具补牌前应有 33 个占用格');
  await tapPlace(page, 2, 12); // 选第三块 t-down，点 (1,4) 使其左上角落在 (1,3)
  await page.waitForFunction(
    () => {
      const t = document.querySelector('#toast');
      return t && t.classList.contains('is-show') && /清风整理/.test(t.textContent);
    },
    null,
    { timeout: 2500 },
  );
  const rescueToast = await page.textContent('#toast');
  assert.match(rescueToast, /清风整理：移走 1 格木块/);
  await waitUnlocked(page);
  await page.waitForTimeout(120);
  s = await snapshot(page);
  assert.equal(s.classic.gameOver, false, '清风整理后应继续游戏');
  assert.equal(s.classic.score, 1314, '放下 t-down 四格 +4，清风整理不扣分');
  assert.equal(s.classic.lines, 52);
  assert.ok(
    s.classic.board.filter(Boolean).length < beforeFilled + 4,
    '触发清风整理时应至少移走 1 格木块',
  );
  assert.equal(s.classic.board.filter(Boolean).length, beforeFilled + 3, '放下 4 格并移走 1 格');
  assert.deepEqual(s.classic.pieces, ['l3-c', 'l3-b', 'l3-b'], '清风整理后应发可消线的新形状手牌');
  const tileCount = await page.locator('.cell .tile').count();
  assert.equal(tileCount, s.classic.board.filter(Boolean).length, '被清风整理移走的木块应从盘面 DOM 消失');
  assert.deepEqual(errors, []);
  await context.close();
}

/* ========================================================================== */
/* 7c. 自然连锁：三块全可用、无锁无拦截；错放按真实盘面自然结算                 */
/* ========================================================================== */
async function testChainTray() {
  const cells = [];
  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      if (r < 3 && c < 3) continue; // 左上 3×3 空区
      if (r === c && r >= 3) continue; // 其余每行/列一个空位，无完整行列
      cells.push([r, c]);
    }
  }
  const makeSave = () =>
    saveWith({
      prefs: { muted: true, seenHowTo: true, tone: 'honey' },
      stats: { best: 0, games: 0, maxCombo: 0, totalLines: 0, totalPieces: 0 },
      classic: {
        best: 0,
        baseline: 0,
        engine: engineWith({
          board: boardOf(cells, 100),
          pieces: ['h3', 'h4', 's-v'],
          trayNo: 3,
          score: 0,
          combo: 0,
          maxCombo: 0,
          lines: 0,
          piecesPlaced: 12,
          moves: 12,
          nextTileId: 400,
          openingClaimed: true,
        }),
      },
    });

  // --- 1) 三块全部可选；放错 s-v 后 h3/h4 都没有合法落点，按普通规则结束 ---
  let opened = await openPage(makeSave());
  let { context, page, errors } = opened;
  let s = await snapshot(page);
  assert.equal(s.classic.chain, undefined, '快照不应再包含任何连锁锁链状态');
  assert.doesNotMatch(await page.textContent('#mode-note'), /难度/, '不应显示难度档位提示');
  assert.equal(await page.locator('.tray-slot.is-chain-active').count(), 0);
  assert.equal(await page.locator('.tray-slot.is-chain-locked').count(), 0);
  for (let i = 0; i < 3; i += 1) {
    assert.equal(await page.locator('.tray-slot').nth(i).isDisabled(), false, `第 ${i + 1} 块不应被锁`);
  }
  assert.doesNotMatch(await page.textContent('#hint-text'), /连锁/);

  // h4 当前没有合法落点，但依然可以选中（默认可用，不是被锁）
  let p = await centerOf(page, '.tray-slot', 1);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(80);
  s = await snapshot(page);
  assert.equal(s.selectedSlot, 1, '没有合法落点的槽位也应可正常选中');
  await page.mouse.click(p.x, p.y); // 取消选择
  await page.waitForTimeout(60);

  // 拿错的 s-v（第 3 槽）放在 (0,0)：这是合法落子，不被拒绝；随后 h3/h4 均无落点，自然结束
  p = await centerOf(page, '.tray-slot', 2);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(80);
  p = await centerOf(page, '.cell', 8); // 点 (1,0)，s-v 左上角落在 (0,0)
  await page.mouse.click(p.x, p.y);
  await page.waitForFunction(() => window.__MUXI__.snapshot().classic.score === 4, null, { timeout: 2000 });
  s = await snapshot(page);
  assert.deepEqual(s.classic.pieces, ['h3', 'h4', null], '错误选择也被正常放下，不退回托盘');
  assert.equal(s.classic.gameOver, true, '剩余两块无合法落点时按普通规则结束');
  await waitOverlay(page, 'gameover');
  assert.equal(await page.isVisible('#btn-again'), true);
  assert.doesNotMatch(await page.textContent('#hint-text'), /连锁/);
  assert.deepEqual(errors, []);
  await context.close();

  // --- 2) 正确拿 h3 消行后空间打开，继续落子并刷新恢复 ---
  opened = await openPage(makeSave());
  ({ context, page, errors } = opened);
  await tapPlace(page, 0, 0); // 点 (0,0)，h3 落在 (0,0) 并补满第 0 行
  await waitUnlocked(page);
  s = await snapshot(page);
  assert.equal(s.classic.score, 13, '消 1 行：3 格基础分 + 10 连线奖励');
  assert.equal(s.classic.gameOver, false);
  assert.deepEqual(s.classic.pieces, [null, 'h4', 's-v']);
  assert.equal(await page.locator('.tray-slot').nth(1).isDisabled(), false);
  assert.equal(await page.locator('.tray-slot').nth(2).isDisabled(), false);
  assert.equal(s.classic.chain, undefined);

  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(420);
  s = await snapshot(page);
  assert.equal(s.classic.score, 13);
  assert.deepEqual(s.classic.pieces, [null, 'h4', 's-v']);
  assert.equal(await page.locator('.tray-slot').nth(1).isDisabled(), false);
  assert.equal(await page.locator('.tray-slot').nth(2).isDisabled(), false);

  await tapPlace(page, 1, 3); // 点 (0,3)，h4 落在 (0,2)
  await waitUnlocked(page);
  s = await snapshot(page);
  assert.deepEqual(s.classic.pieces, [null, null, 's-v']);
  assert.equal(s.classic.gameOver, false);
  assert.equal(await page.locator('.tray-slot').nth(2).isDisabled(), false);
  assert.deepEqual(errors, []);
  await context.close();
}

/* ========================================================================== */
/* 8. 响应式布局、离线单文件与零外部请求                                       */
/* ========================================================================== */
async function testResponsiveAndOffline() {
  const populated = engineWith({
    board: boardOf([[0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [0, 7], [1, 0], [1, 1], [1, 4], [1, 5], [2, 0], [2, 3], [3, 5], [3, 6], [4, 1], [4, 6], [5, 2], [5, 7], [6, 3], [7, 7]], 100),
    pieces: ['h2', 'sq2', 'l4-a'],
    trayNo: 3,
    score: 1240,
    combo: 3,
    maxCombo: 6,
    lines: 11,
    piecesPlaced: 20,
    moves: 20,
    nextTileId: 600,
  });
  const save = saveWith({ classic: { best: 3562, engine: populated }, stats: { best: 3562, games: 12, maxCombo: 9, totalLines: 64, totalPieces: 150 } });
  for (const [w, h] of [[320, 568], [375, 667], [390, 844], [430, 932], [768, 1024], [1280, 800]]) {
    const { context, page, errors } = await openPage(save, { viewport: { width: w, height: h } });
    const m = await page.evaluate(() => {
      window.scrollTo(500, 0);
      const board = document.querySelector('#board-frame').getBoundingClientRect();
      const tray = document.querySelector('#tray').getBoundingClientRect();
      const hint = document.querySelector('#foot-hint').getBoundingClientRect();
      const topbar = document.querySelector('.topbar').getBoundingClientRect();
      return {
        iw: window.innerWidth,
        ih: window.innerHeight,
        scrollX: window.scrollX,
        boardW: board.width,
        boardLeft: board.left,
        boardRight: board.right,
        boardBottom: board.bottom,
        trayRight: tray.right,
        hintBottom: hint.bottom,
        topbarTop: topbar.top,
        scrollH: document.documentElement.scrollHeight,
      };
    });
    assert.equal(m.scrollX, 0, `${w}x${h} 不应横向滚动`);
    assert.ok(m.boardW >= 272, `${w}x${h} 棋盘不应小于 272px`);
    assert.ok(m.boardW <= 437, `${w}x${h} 棋盘不应大于 436px`);
    assert.ok(m.boardLeft >= 0 && m.boardRight <= m.iw + 0.5, `${w}x${h} 棋盘水平越界`);
    assert.ok(m.trayRight <= m.iw + 0.5, `${w}x${h} 托盘水平越界`);
    assert.ok(m.topbarTop >= 0, `${w}x${h} 顶栏不应被裁切`);
    if (w >= 375 || h >= 640) {
      assert.ok(m.hintBottom <= m.ih + 1, `${w}x${h} 底部提示应在首屏内 (${m.hintBottom} > ${m.ih})`);
    }
    if (w === 390) await page.screenshot({ path: '/tmp/muxi-e2e-responsive-390.png' });
    if (w === 320) await page.screenshot({ path: '/tmp/muxi-e2e-responsive-320.png' });
    assert.deepEqual(errors, []);
    await context.close();
  }

  // 离线 file:// 打开单文件：零外部请求、可开始游戏、可落子
  {
    const context = await browser.newContext({ ...contextDefaults, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors = [];
    const requests = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('request', (req) => requests.push(req.url()));
    const fileUrl = `file://${path.join(DIST, 'index.html')}`;
    await page.goto(fileUrl, { waitUntil: 'load' });
    await page.waitForTimeout(500);
    assert.ok(await page.evaluate(() => Boolean(window.__MUXI__)), '离线单文件应能启动');
    const s0 = await snapshot(page);
    assert.deepEqual(s0.overlayStack, ['howto']);
    await page.click('#btn-howto-start');
    await waitOverlayGone(page, 'howto');
    const external = requests.filter((u) => /^https?:/i.test(u));
    assert.deepEqual(external, [], '单文件不应加载任何外部网络资源');
    assert.ok(fs.statSync(path.join(DIST, 'index.html')).size < 400 * 1024, '单文件应保持轻量');
    await page.screenshot({ path: '/tmp/muxi-e2e-offline-file.png' });
    assert.deepEqual(errors, []);
    await context.close();
  }
}

/* ========================================================================== */
/* 9. 快速键盘流程：Escape 取消选择、Enter 重开                                */
/* ========================================================================== */
async function testKeyboardAndSmallFlows() {
  const save = saveWith({ classic: { engine: engineWith({ pieces: ['h2', 'sq2', 'dot'] }) } });
  const { context, page, errors } = await openPage(save);
  const p = await centerOf(page, '.tray-slot', 0);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(80);
  assert.equal(await page.locator('.tray-slot.is-selected').count(), 1);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(80);
  assert.equal(await page.locator('.tray-slot.is-selected').count(), 0);
  // 打开菜单后 Tab 焦点应被限制在菜单内，Esc 关闭
  await page.click('#btn-menu');
  await waitOverlay(page, 'menu');
  await page.keyboard.press('Tab');
  const inMenu = await page.evaluate(() => document.querySelector('#menu .sheet').contains(document.activeElement));
  assert.equal(inMenu, true);
  await page.keyboard.press('Escape');
  await waitOverlayGone(page, 'menu');
  // 菜单里打开玩法说明，关闭后焦点回到菜单按钮（不会卡死）
  await page.click('#btn-menu');
  await waitOverlay(page, 'menu');
  await page.click('#btn-show-howto');
  await waitOverlay(page, 'howto');
  await waitOverlayGone(page, 'menu');
  await page.click('#btn-howto-start');
  await waitOverlayGone(page, 'howto');
  assert.deepEqual((await snapshot(page)).overlayStack, []);
  // 重新开始确认框：Esc 关闭并保留棋局
  await page.click('#btn-menu');
  await waitOverlay(page, 'menu');
  await page.click('#btn-restart');
  await waitOverlay(page, 'confirm');
  await page.keyboard.press('Escape');
  await waitOverlayGone(page, 'confirm');
  assert.equal((await snapshot(page)).classic.pieces[0], 'h2');
  await page.keyboard.press('Escape');
  await waitOverlayGone(page, 'menu');
  assert.deepEqual(errors, []);
  await context.close();
}

/* ========================================================================== */
/* 13. 闯关模式：选关、目标 HUD、通关、重试、下一关、返回经典与失败                     */
/* ========================================================================== */
async function testLevelsMode() {
  const classicBoard = boardOf([[4, 4], [4, 5]], 50);
  const classicEngine = engineWith({ board: classicBoard, pieces: ['v3', 'sq2', 'dot'], score: 2, nextTileId: 60 });
  const save = saveWith({
    activeMode: 'classic',
    classic: { best: 42, engine: classicEngine },
  });
  const { context, page, errors } = await openPage(save);

  // 从模式栏进入闯关，弹出 12 关选关面板
  await page.click('#tab-levels');
  await waitOverlay(page, 'levels');
  assert.equal(await page.locator('.level-card').count(), 12);
  assert.equal(await page.locator('.level-chapter').count(), 2);
  let s = await snapshot(page);
  assert.equal(s.activeMode, 'levels');
  assert.equal(s.levels.levelId, '1-1');
  assert.match(await page.textContent('#levels-summary'), /已通关 0\/12 关/);

  // 选 1-1：固定盘面、固定手牌与目标 HUD
  await page.click('.level-card[data-level-id="1-1"]');
  await waitOverlayGone(page, 'levels');
  s = await snapshot(page);
  assert.equal(s.activeMode, 'levels');
  assert.equal(s.levels.levelId, '1-1');
  assert.deepEqual(s.levels.pieces, ['h3', 'v3', 'sq2']);
  assert.equal(s.levels.moves, 0);
  assert.equal(s.levels.board.filter(Boolean).length, 5);
  assert.match(await page.textContent('#mode-note'), /第 1\/12 关 · 消除 1 线/);
  assert.equal(await page.textContent('#hud-score-label'), '第 1/12 关');
  assert.equal(await page.textContent('#best-label'), '剩余');
  assert.equal(await page.textContent('#best'), '3');
  assert.equal(await page.textContent('#hud-combo-label'), '目标进度');
  assert.equal(await page.textContent('#combo'), '0/1');
  assert.equal(await page.locator('#tab-levels.is-active').count(), 1);

  // 放下横三补满第一行：通关 / 3 星 / 胜利弹层
  await tapPlace(page, 0, 6); // 点击第 1 行第 7 列，横三落在 (0,5)
  await waitOverlay(page, 'level-result');
  await page.waitForSelector('#level-result.is-open');
  s = await snapshot(page);
  assert.equal(s.levels.status, 'won');
  assert.equal(s.levels.stars, 3);
  assert.equal(s.levels.moves, 1);
  assert.equal(s.levels.remainingMoves, 2);
  assert.equal(s.levels.goalMet, true);
  assert.equal(s.levels.board.every((v) => v === 0), true);
  assert.match(await page.textContent('#level-result-title'), /第一声裂响 · 通关/);
  assert.equal(await page.locator('#level-result-stars .level-star.is-on').count(), 3);
  assert.equal(await page.textContent('#level-result-moves'), '1/3');
  assert.equal(await page.textContent('#level-result-badge'), '首次通关');
  assert.deepEqual(s.overlayStack, ['level-result']);
  let stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SAVE_KEY);
  assert.deepEqual(stored.levels.records['1-1'], { stars: 3, cleared: true });
  assert.equal(stored.levels.current, null);
  // 胜利弹层不能被 Esc 关掉
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  assert.deepEqual((await snapshot(page)).overlayStack, ['level-result']);
  assert.equal(await page.locator('#level-result .sheet').evaluate((el) => el.contains(document.activeElement)), true);

  // 重试：直接回到固定初始状态，已保存星级不丢
  await page.click('#btn-level-retry');
  await waitOverlayGone(page, 'level-result');
  await waitUnlocked(page);
  s = await snapshot(page);
  assert.equal(s.levels.status, 'playing');
  assert.equal(s.levels.moves, 0);
  assert.deepEqual(s.levels.pieces, ['h3', 'v3', 'sq2']);
  assert.equal(s.levels.records['1-1'].stars, 3);
  assert.equal(await page.textContent('#score'), '0');
  assert.equal(await page.textContent('#best'), '3');
  assert.equal(await page.textContent('#combo'), '0/1');

  // 再通关一次并进入下一关
  await tapPlace(page, 0, 6);
  await waitOverlay(page, 'level-result');
  await page.click('#btn-level-next');
  await waitOverlayGone(page, 'level-result');
  await waitUnlocked(page);
  s = await snapshot(page);
  assert.equal(s.levels.levelId, '1-2');
  assert.equal(s.levels.selected, '1-2');
  assert.equal(s.levels.status, 'playing');
  assert.deepEqual(s.levels.pieces, ['sq2', 'l3-a', 'v3']);
  assert.match(await page.textContent('#mode-note'), /第 2\/12 关 · 单步 2 线/);

  // 1-2：小方一次消两线，单步目标写入进度
  await tapPlace(page, 0, 0);
  await waitOverlay(page, 'level-result');
  s = await snapshot(page);
  assert.equal(s.levels.levelId, '1-2');
  assert.equal(s.levels.status, 'won');
  assert.equal(s.levels.singleMax, 2);
  assert.equal(s.levels.stars, 3);
  await page.click('#btn-level-select');
  await waitOverlay(page, 'levels');
  assert.deepEqual((await snapshot(page)).overlayStack, ['level-result', 'levels']);
  assert.equal(await page.locator('.level-card.is-cleared').count(), 2);

  // 直接选 1-5：标记格可见，非消线落子不收集标记
  await page.click('.level-card[data-level-id="1-5"]');
  await waitOverlayGone(page, 'levels');
  await waitOverlayGone(page, 'level-result');
  await waitUnlocked(page);
  s = await snapshot(page);
  assert.equal(s.levels.levelId, '1-5');
  assert.equal(await page.locator('.cell.is-target').count(), 2);
  await tapPlace(page, 2, 32); // 小方放到第 5 行第 1 列附近，不消线
  await page.waitForFunction(() => {
    const x = window.__MUXI__.snapshot();
    return x.levels.moves === 1 && !x.locked;
  }, null, { timeout: 3000 });
  s = await snapshot(page);
  assert.equal(s.levels.lines, 0);
  assert.deepEqual(s.levels.targetsCleared, []);
  assert.equal(await page.locator('.cell.is-target').count(), 2);
  assert.equal(await page.textContent('#mode-note'), '第 5/12 关 · 清除 2 枚叶印');

  // 从选关面板返回经典：经典棋局原样保留，闯关快照与战绩落盘
  await page.click('#tab-levels');
  await waitOverlay(page, 'levels');
  await page.click('#btn-levels-classic');
  await waitOverlayGone(page, 'levels');
  s = await snapshot(page);
  assert.equal(s.activeMode, 'classic');
  assert.equal(s.classic.score, 2);
  assert.deepEqual(s.classic.board, classicBoard);
  assert.equal(await page.locator('#tab-classic.is-active').count(), 1);
  stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SAVE_KEY);
  assert.equal(stored.activeMode, 'classic');
  assert.equal(stored.levels.selected, '1-5');
  assert.equal(stored.levels.current.levelId, '1-5');
  assert.equal(stored.levels.current.moves, 1);
  assert.deepEqual(stored.levels.records['1-1'], { stars: 3, cleared: true });
  assert.deepEqual(stored.levels.records['1-2'], { stars: 3, cleared: true });
  assert.deepEqual(errors, []);
  await context.close();

  // 直接以闯关模式打开：失败弹层、重试、断点续玩
  const levelSave = saveWith({
    activeMode: 'levels',
    levels: { selected: '1-1', records: {}, current: null },
  });
  const second = await openPage(levelSave);
  let s2 = await snapshot(second.page);
  assert.equal(s2.activeMode, 'levels');
  assert.equal(s2.levels.levelId, '1-1');
  assert.deepEqual(s2.overlayStack, []);
  // 三步都不消线：达到 maxMoves 失败
  await tapPlace(second.page, 2, 8); // 小方到 (1,0)
  await second.page.waitForFunction(() => window.__MUXI__.snapshot().levels.moves === 1 && !window.__MUXI__.snapshot().locked);
  await tapPlace(second.page, 1, 18); // 竖三到 (1,2)
  await second.page.waitForFunction(() => window.__MUXI__.snapshot().levels.moves === 2 && !window.__MUXI__.snapshot().locked);
  await tapPlace(second.page, 0, 33); // 横三到 (4,0)
  await waitOverlay(second.page, 'level-result');
  s2 = await snapshot(second.page);
  assert.equal(s2.levels.status, 'failed');
  assert.equal(s2.levels.failReason, 'moves');
  assert.equal(s2.levels.stars, 0);
  assert.match(await second.page.textContent('#level-result-title'), /步数用完了/);
  assert.equal(await second.page.locator('#level-result-stars .level-star.is-on').count(), 0);
  assert.equal(await second.page.isVisible('#btn-level-next'), false);
  assert.equal(await second.page.locator('#btn-level-retry.primary').count(), 1);
  assert.equal(await second.page.locator('#level-result-stars').getAttribute('aria-label'), '未获得星星');
  let stored2 = await second.page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SAVE_KEY);
  assert.equal(stored2.levels.current, null);
  assert.equal(stored2.levels.records['1-1'], undefined);
  await second.page.click('#btn-level-retry');
  await waitOverlayGone(second.page, 'level-result');
  await waitUnlocked(second.page);
  s2 = await snapshot(second.page);
  assert.equal(s2.levels.status, 'playing');
  assert.equal(s2.levels.moves, 0);
  assert.deepEqual(s2.levels.pieces, ['h3', 'v3', 'sq2']);
  // 走一步后刷新：自动恢复当前关卡、盘面、手牌与目标进度
  await tapPlace(second.page, 2, 8);
  await second.page.waitForFunction(() => {
    const x = window.__MUXI__.snapshot();
    return x.levels.moves === 1 && !x.locked;
  });
  const progressBefore = await snapshot(second.page);
  await second.page.reload({ waitUntil: 'networkidle' });
  await second.page.waitForTimeout(420);
  s2 = await snapshot(second.page);
  assert.equal(s2.activeMode, 'levels');
  assert.equal(s2.levels.levelId, '1-1');
  assert.equal(s2.levels.moves, 1);
  assert.deepEqual(s2.levels.board, progressBefore.levels.board);
  assert.deepEqual(s2.levels.pieces, progressBefore.levels.pieces);
  assert.equal(s2.levels.remainingMoves, 2);
  assert.equal(s2.levels.score, progressBefore.levels.score);
  assert.equal(await second.page.textContent('#best'), '2');
  assert.deepEqual(second.errors, []);
  await second.context.close();
}

/* ========================================================================== */
/* 14. 无空间后可抓住剩余木块：1.5 秒内拖动会暂停结束，松手才开始 3 秒渐暗       */
/* ========================================================================== */
async function testNoSpaceDragGrace() {
  const dead = engineWith({
    board: checkerboardBoard(),
    pieces: ['dot', 'dot', 'v2'],
    score: 2380,
    combo: 0,
    maxCombo: 7,
    lines: 20,
    piecesPlaced: 70,
    moves: 70,
    trayNo: 30,
    nextTileId: 900,
  });
  const { context, page, errors } = await openPage(
    saveWith({
      prefs: { muted: true, seenHowTo: true },
      classic: { best: 3000, engine: dead },
    }),
  );
  await tapPlace(page, 0, 0);
  await waitUnlocked(page);
  await tapPlace(page, 1, 9);
  await page.waitForFunction(() => window.__MUXI__.snapshot().ending.grace, null, { timeout: 1500 });
  let s = await snapshot(page);
  assert.equal(s.classic.gameOver, true);
  assert.equal(s.ending.pending, true);
  assert.equal(s.ending.grace, true);
  assert.equal(s.locked, true);
  assert.match(await page.textContent('#hint-text'), /没有空位了/);
  assert.equal(await page.locator('.tray-slot').nth(2).isDisabled(), false, '剩余的 v2 应可以在观察窗内拿起');

  // 在 1.5 秒窗口内拿起最后一块并持续拖动，超过 1.5 秒也不应开始渐暗或结算。
  const p = await centerOf(page, '.tray-slot', 2);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 26, p.y - 30, { steps: 4 });
  await page.waitForFunction(() => window.__MUXI__.snapshot().ending.holding, null, { timeout: 500 });
  await page.waitForTimeout(1700);
  s = await snapshot(page);
  assert.equal(s.ending.holding, true);
  assert.equal(s.ending.grace, true);
  assert.equal(await page.evaluate(() => document.body.classList.contains('is-ending')), false, '手持木块时不应进入渐暗');
  assert.equal(await page.evaluate(() => document.querySelector('#gameover').classList.contains('is-open')), false);
  assert.equal(await page.locator('.drag-ghost').count(), 1, '拖动中的木块应仍跟手显示');

  // 松开后不等待剩余窗口，立刻进入 3 秒线性渐暗，再弹结算。
  await page.mouse.up();
  await page.waitForFunction(() => document.body.classList.contains('is-ending'), null, { timeout: 1000 });
  s = await snapshot(page);
  assert.equal(s.ending.kind, 'no-space');
  assert.equal(s.ending.grace, false);
  assert.equal(s.ending.holding, false);
  const duration = await page.evaluate(() => getComputedStyle(document.querySelector('.gameover-veil')).transitionDuration);
  assert.ok(/3s|3000ms/.test(duration), '松手后的无空间渐暗应为 3 秒');
  await waitOverlay(page, 'gameover');
  s = await snapshot(page);
  assert.equal(s.classic.score, 2382);
  assert.equal(s.classic.gameOver, true);
  assert.equal(await page.isVisible('#btn-again'), true);
  assert.deepEqual(errors, []);
  await context.close();
}

/* ========================================================================== */
/* 15. 减少动态下仍保留 3 秒渐暗：这是看清最后盘面的时间，不是装饰位移           */
/* ========================================================================== */
async function testSlowEndingWithReducedMotion() {
  const dead = engineWith({
    board: checkerboardBoard(),
    pieces: ['dot', 'dot', 'v2'],
    score: 2380,
    piecesPlaced: 70,
    moves: 70,
    trayNo: 30,
    nextTileId: 900,
  });
  const { context, page, errors } = await openPage(
    saveWith({
      prefs: { reduceMotion: true, seenHowTo: true },
      classic: { best: 3000, engine: dead },
    }),
    { reducedMotion: 'reduce' },
  );
  await tapPlace(page, 0, 0);
  await waitUnlocked(page);
  await tapPlace(page, 1, 9);
  await page.waitForFunction(() => window.__MUXI__.snapshot().ending.grace, null, { timeout: 1500 });
  await page.waitForFunction(() => document.body.classList.contains('is-ending'), null, { timeout: 3000 });
  const phase = await page.evaluate(() => ({
    reduced: document.documentElement.dataset.motion,
    duration: getComputedStyle(document.querySelector('.gameover-veil')).transitionDuration,
  }));
  assert.equal(phase.reduced, 'reduced');
  assert.ok(/3s|3000ms/.test(phase.duration), '减少动态不应缩短看清最后盘面的 3 秒渐暗');
  await page.waitForTimeout(2500);
  assert.equal(await page.evaluate(() => document.querySelector('#gameover').classList.contains('is-open')), false);
  await waitOverlay(page, 'gameover');
  assert.equal(await page.isVisible('#btn-again'), true);
  assert.deepEqual(errors, []);
  await context.close();
}

/* ========================================================================== */
const { server, base } = await startServer();
BASE = base;

console.log('\n木息方块 · 端到端验收\n');
await test('首次启动：教学弹层、随机开局棋盘/手牌/难度与刷新', testFirstRun);
await test('核心交互：拖动、点选、半格吸附、补牌、断点续玩', testCoreInteraction);
await test('计分：清屏 64 格、连击倍率、连击中断、三块补牌', testScoringAndCombo);
await test('结算：居中面板、禁止回看棋盘、菜单叠加、新纪录与重新开始', testGameOverFlows);
await test('模式：每日已下线，旧存档回到经典，只保留经典与闯关', testDailyRemoved);
await test('菜单：木色、减少动态、静音与设置持久化', testSettingsAndPersistence);
await test('触屏：按下 1.4 格抬起、半格吸附、无效回弹与点选', testTouch);
await test('开局：首消清屏、开门红 +50、随机换色、阶段提示', testOpeningAndProgression);
await test('消除：即时清空、1–4 线逐级增强与清屏计分换色', testInstantTieredClear);
await test('清风：收尾清屏与整理发牌', testSweepAndRescue);
await test('自然连锁：三块全可用、无锁无拦截、错放按真实盘面结算', testChainTray);
await test('响应式 / 离线单文件 / 零外部请求', testResponsiveAndOffline);
await test('键盘与焦点：Esc、焦点陷阱、教学返回', testKeyboardAndSmallFlows);
await test('闯关：选关、目标 HUD、通关、重试、下一关、返回经典与失败续玩', testLevelsMode);
await test('无空间可下：1.5 秒内拿起剩余木块会等到松手后才开始 3 秒渐暗', testNoSpaceDragGrace);
await test('减少动态：无空间结束仍渐暗 3 秒后才结算', testSlowEndingWithReducedMotion);

await browser.close();
server.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) {
  console.log('失败项：');
  for (const f of failed) console.log(` - ${f.name}: ${f.err?.message}`);
  process.exit(1);
}
