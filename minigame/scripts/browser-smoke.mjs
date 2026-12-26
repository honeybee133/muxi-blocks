/**
 * 开发期无头浏览器冒烟：验证 dist/game.js 在“类小游戏 Canvas 2D”环境里的真实渲染、
 * 触摸状态机、存档恢复与探针界面。它不是微信运行时，结果不能替代真机 M0。
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { LEVELS, LEVEL_SOLUTIONS } from '../../game/src/core/levels.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const artifacts = join(root, 'artifacts');
const chromeCandidates = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);
const chromePath = chromeCandidates.find((candidate) => existsSync(candidate));
if (!chromePath) throw new Error('未找到 Chrome / Edge，可用 CHROME_PATH 指定浏览器路径');
if (!existsSync(join(root, 'dist', 'game.js'))) throw new Error('缺少 dist/game.js，请先 npm run build');
mkdirSync(artifacts, { recursive: true });

const shim = readFileSync(join(root, 'scripts', 'browser-shim.js'), 'utf8');
const pageHtml = [
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
  '<title>木息方块 M0 · Chromium 替身冒烟</title>',
  '<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#b3773e}',
  '#stage{display:block;width:100vw;height:100vh;touch-action:none}</style></head>',
  '<body><canvas id="stage"></canvas><script src="/shim.js"></script><script src="/game.js"></script></body></html>',
].join('');

const server = http.createServer((request, response) => {
  if (request.url === '/shim.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    response.end(shim);
  } else if (request.url === '/game.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    response.end(readFileSync(join(root, 'dist', 'game.js')));
  } else {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(pageHtml);
  }
});

let browser;
try {
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const port = server.address().port;
  browser = await chromium.launch({ executablePath: chromePath, headless: true, args: ['--disable-gpu', '--no-first-run'] });
  const context = await browser.newContext({ viewport: { width: 393, height: 871 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  const shot = async (name) => {
    await page.screenshot({ path: join(artifacts, name) });
  };
  const settle = async (ms = 80) => {
    await page.waitForTimeout(ms);
    await page.waitForFunction(() => window.__MUXI_M0__ && window.__MUXI_M0__.renderPending === false);
  };
  const waitReady = async () => {
    await page.waitForFunction(() => {
      const app = window.__MUXI_M0__;
      return Boolean(app) && app.renderPending === false && !app.isInputLocked();
    }, null, { timeout: 6000 });
    await settle(40);
  };
  const howtoPoint = async (kind) => page.evaluate((kind) => {
    const layout = window.__MUXI_M0__.layout;
    const w = Math.min(layout.width - 32, 344);
    const h = Math.min(layout.height - 44, 470);
    const x = (layout.width - w) / 2;
    const y = (layout.height - h) / 2;
    if (kind === 'prev') return { x: x + 24 + 50, y: y + h - 68 - 40 + 17 };
    if (kind === 'skip') return { x: x + w - 24 - 50, y: y + h - 68 - 40 + 17 };
    return { x: x + w / 2, y: y + h - 68 + 23 };
  }, kind);

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.__MUXI_M0__));
  await settle(150);
  // 0) 首次进入：三页引导覆盖棋盘；下一页/上一页/完成后 seenHowTo 落盘；顶部说明可再次打开。
  const firstRun = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { overlay: app.overlay && app.overlay.type, page: app.overlay && app.overlay.page, first: app.overlay && app.overlay.first, seen: app.save.prefs.seenHowTo };
  });
  assert.deepEqual(firstRun, { overlay: 'howto', page: 0, first: true, seen: false });
  await shot('m3-howto-1.png');
  let hp = await howtoPoint('primary');
  await page.mouse.click(hp.x, hp.y);
  await settle(60);
  assert.equal(await page.evaluate(() => window.__MUXI_M0__.overlay.page), 1);
  await shot('m3-howto-2.png');
  hp = await howtoPoint('primary');
  await page.mouse.click(hp.x, hp.y);
  await settle(60);
  assert.equal(await page.evaluate(() => window.__MUXI_M0__.overlay.page), 2);
  await shot('m3-howto-3.png');
  hp = await howtoPoint('prev');
  await page.mouse.click(hp.x, hp.y);
  await settle(50);
  assert.equal(await page.evaluate(() => window.__MUXI_M0__.overlay.page), 1);
  hp = await howtoPoint('primary');
  await page.mouse.click(hp.x, hp.y);
  await settle(50);
  hp = await howtoPoint('primary');
  await page.mouse.click(hp.x, hp.y);
  await settle(80);
  const howtoDone = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    const stored = JSON.parse(localStorage.getItem('muxi.m0.browser-shim.storage') || '{}');
    const saved = JSON.parse(stored['muxi-blocks.save.v1'] || '{}');
    return { overlay: app.overlay, seen: app.save.prefs.seenHowTo, storedSeen: saved.prefs && saved.prefs.seenHowTo };
  });
  assert.deepEqual(howtoDone, { overlay: null, seen: true, storedSeen: true });
  const helpPoint = await page.evaluate(() => {
    const b = window.__MUXI_M0__.layout.helpButton;
    return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  });
  await page.mouse.click(helpPoint.x, helpPoint.y);
  await settle(60);
  assert.deepEqual(await page.evaluate(() => ({ overlay: window.__MUXI_M0__.overlay.type, page: window.__MUXI_M0__.overlay.page, first: window.__MUXI_M0__.overlay.first })), { overlay: 'howto', page: 0, first: false });
  hp = await howtoPoint('skip');
  await page.mouse.click(hp.x, hp.y);
  await settle(60);
  assert.equal(await page.evaluate(() => window.__MUXI_M0__.overlay), null);

  const initial = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return {
      screen: app.screen,
      width: app.env.width,
      height: app.env.height,
      renderScale: app.renderScale,
      offscreenMode: app.offscreenMode,
      parityOk: app.parityOk,
      levels: app.levelProbe.filter((item) => item.won).length,
      moves: app.engine.moves,
      score: app.engine.score,
      pieces: [...app.engine.pieces],
      rows: app.diagRows().map((row) => ({ ...row })),
      renderErrors: [...app.renderErrors],
    };
  });
  assert.equal(initial.screen, 'play');
  assert.equal(initial.width, 393);
  assert.equal(initial.renderScale, 2);
  assert.equal(initial.offscreenMode, 'ok', '替身环境应验证离屏静态缓存路径可绘制');
  const allowParityDrift = process.env.SMOKE_ALLOW_PARITY_DRIFT === '1';
  if (!allowParityDrift) assert.equal(initial.parityOk, true, '打包后的真实引擎应与 Node 基线一致');
  assert.equal(initial.levels, 12);
  assert.equal(initial.moves, 0);
  assert.deepEqual(initial.renderErrors, []);
  await shot('m0-play.png');

  // 1) 真实鼠标 → 触摸 → 拖放：按手指位置反推幽灵块与目标格。
  const dragSetup = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    const shapes = window.__MUXI_M0_SHAPES__;
    const slotIndex = app.engine.pieces.findIndex(Boolean);
    const shapeId = app.engine.pieces[slotIndex];
    const shape = shapes[shapeId];
    const layout = app.layout;
    const pitch = layout.grid.pitch;
    const gap = Math.max(6, Math.round(layout.tray.h * 0.085));
    const slotW = (layout.tray.w - gap * 2) / 3;
    const slot = { x: layout.tray.x + slotIndex * (slotW + gap), y: layout.tray.y, w: slotW, h: layout.tray.h };
    const placement = app.engine.allPlacements(shapeId).find(({ row, col }) => {
      const fingerY = layout.grid.y + (row + shape.h + 1.4) * pitch;
      return fingerY < layout.height - 70;
    });
    if (!placement) throw new Error('未找到可拖放的目标');
    return {
      slotIndex,
      shapeId,
      shape,
      row: placement.row,
      col: placement.col,
      from: { x: slot.x + slot.w / 2, y: slot.y + slot.h / 2 },
      to: {
        x: layout.grid.x + (placement.col + shape.w / 2) * pitch,
        y: layout.grid.y + (placement.row + shape.h + 1.4) * pitch,
      },
    };
  });
  await page.mouse.move(dragSetup.from.x, dragSetup.from.y);
  await page.mouse.down();
  await page.mouse.move(dragSetup.from.x, dragSetup.from.y - 8, { steps: 2 });
  await page.mouse.move(dragSetup.to.x, dragSetup.to.y, { steps: 10 });
  await settle(60);
  const dragging = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return {
      active: Boolean(app.drag && app.drag.active),
      target: app.drag && app.drag.target,
      preview: app.preview && { row: app.preview.row, col: app.preview.col, lines: app.preview.lines, cells: app.preview.cells.length },
      hint: app.hintModel().text,
      ghostTop: app.drag && app.drag.ghostTop,
    };
  });
  assert.equal(dragging.active, true);
  assert.deepEqual(dragging.target, { row: dragSetup.row, col: dragSetup.col });
  assert.ok(dragging.ghostTop < dragSetup.to.y, '幽灵块应位于手指上方');
  assert.ok(dragging.preview && dragging.preview.cells === dragSetup.shape.area);
  await shot('m0-drag-preview.png');
  await page.mouse.up();
  await waitReady();
  const afterDrag = await page.evaluate((slotIndex) => {
    const app = window.__MUXI_M0__;
    const saved = JSON.parse(localStorage.getItem('muxi.m0.browser-shim.storage') || '{}');
    const inner = JSON.parse(saved['muxi-blocks.save.v1'] || '{}');
    return {
      moves: app.engine.moves,
      piecesPlaced: app.engine.piecesPlaced,
      score: app.engine.score,
      slot: app.engine.pieces[slotIndex],
      drag: app.drag,
      savedMoves: inner.classic && inner.classic.engine && inner.classic.engine.moves,
      soundUnlocked: app.runtime.sound.unlocked,
      soundLast: app.runtime.sound.lastSfx,
      soundOscillators: app.runtime.sound.ctx ? app.runtime.sound.ctx.nodes.oscillators : 0,
      soundAmbience: app.runtime.sound.prefs.ambience,
      soundMusicBus: app.runtime.sound.musicBus ? app.runtime.sound.musicBus.gain.value : null,
      soundWind: Boolean(app.runtime.sound.windSource),
      soundAmbientTimer: Boolean(app.runtime.sound.timer),
      soundCompressor: Boolean(app.runtime.sound.compressor),
      soundPlatformMode: app.runtime.sound.platformMode,
      soundPlatformShaper: Boolean(app.runtime.sound.platformShaper),
      soundPlatformGain: app.runtime.sound.platformOutputGain,
      soundMasterGain: app.runtime.sound.master ? app.runtime.sound.master.gain.value : null,
      soundShaperCurveLength: app.runtime.sound.platformShaper && app.runtime.sound.platformShaper.curve
        ? app.runtime.sound.platformShaper.curve.length
        : 0,
      soundShaperOversample: app.runtime.sound.platformShaper ? app.runtime.sound.platformShaper.oversample : null,
    };
  }, dragSetup.slotIndex);
  assert.equal(afterDrag.moves, 1, '拖放后应恰好落子一次');
  assert.equal(afterDrag.piecesPlaced, 1);
  assert.equal(afterDrag.slot, null, '用掉的手牌槽应为空');
  assert.equal(afterDrag.drag, null, '松手后不应残留拖动状态');
  assert.equal(afterDrag.savedMoves, 1, '落子后应立即写入本地存档');
  assert.equal(afterDrag.soundUnlocked, true, '首次触摸应解锁核心音效上下文');
  assert.ok(afterDrag.soundLast, '落子应触发核心音效事件');
  assert.ok(afterDrag.soundOscillators > 0, '核心音效应实际驱动 WebAudio 节点');
  assert.equal(afterDrag.soundAmbience, true, '默认应同 App 一样开启自然声景');
  assert.equal(afterDrag.soundMusicBus, 0.9, '音乐总线增益应与 App 相同');
  assert.equal(afterDrag.soundWind, true, '解锁后应建立同源风声节点');
  assert.equal(afterDrag.soundAmbientTimer, true, '解锁后应启动稀疏自然音符计时器');
  assert.equal(afterDrag.soundCompressor, false, '不应带 App 没有的压缩器');
  assert.equal(afterDrag.soundPlatformMode, 'shaper', '微信端应单独启用静态 tanh 波形整形补偿');
  assert.equal(afterDrag.soundPlatformShaper, true);
  assert.equal(afterDrag.soundPlatformGain, 7.6, '平台小信号增益约 0.95 × 8');
  assert.equal(afterDrag.soundMasterGain, 0.95, '共享 master 保持 App 的 .95 不变');
  assert.equal(afterDrag.soundShaperCurveLength, 8193);
  assert.equal(afterDrag.soundShaperOversample, '2x');

  // 2) 点选：点托盘选中（不发 drag），再点棋盘按重心落子。
  const tapSetup = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    const shapes = window.__MUXI_M0_SHAPES__;
    const slotIndex = app.engine.pieces.findIndex(Boolean);
    const shapeId = app.engine.pieces[slotIndex];
    const shape = shapes[shapeId];
    const layout = app.layout;
    const pitch = layout.grid.pitch;
    const gap = Math.max(6, Math.round(layout.tray.h * 0.085));
    const slotW = (layout.tray.w - gap * 2) / 3;
    const placement = app.engine.allPlacements(shapeId)[0];
    const row = Math.floor((shape.h - 1) / 2) + placement.row;
    const col = Math.floor((shape.w - 1) / 2) + placement.col;
    return {
      slotIndex,
      from: { x: layout.tray.x + slotIndex * (slotW + gap) + slotW / 2, y: layout.tray.y + layout.tray.h / 2 },
      boardPoint: { x: layout.grid.x + (col + 0.5) * pitch, y: layout.grid.y + (row + 0.5) * pitch },
      expectedOrigin: placement,
    };
  });
  await page.mouse.click(tapSetup.from.x, tapSetup.from.y);
  await settle(60);
  const selected = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { selectedSlot: app.selectedSlot, hint: app.hintModel().text, drag: app.drag };
  });
  assert.equal(selected.selectedSlot, tapSetup.slotIndex);
  assert.equal(selected.drag, null, '轻点不应进入拖动');
  await page.mouse.click(tapSetup.boardPoint.x, tapSetup.boardPoint.y);
  await settle(100);
  const afterTap = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { moves: app.engine.moves, selectedSlot: app.selectedSlot, score: app.engine.score };
  });
  assert.equal(afterTap.moves, 2, '点选后点棋盘应恰好落子一次');
  assert.equal(afterTap.selectedSlot, null);
  await shot('m0-after-tap.png');
  await waitReady();

  // 3) 非法拖动：压在已有木块中心且半格内没有合法位置 → 回托盘、不扣牌、不落子。
  const invalidSetup = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    const shapes = window.__MUXI_M0_SHAPES__;
    const layout = app.layout;
    const pitch = layout.grid.pitch;
    const slotIndex = app.engine.pieces.findIndex(Boolean);
    const shapeId = app.engine.pieces[slotIndex];
    const shape = shapes[shapeId];
    const gap = Math.max(6, Math.round(layout.tray.h * 0.085));
    const slotW = (layout.tray.w - gap * 2) / 3;
    let occupied = null;
    // 任意一行都可作为非法落点：手指在托盘下方仍能继续拖动，目标只由幽灵块顶边换算。
    for (let row = 0; row <= 7 && !occupied; row += 1) {
      for (let col = 0; col <= 7 && !occupied; col += 1) {
        if (app.engine.board[row * 8 + col]) occupied = { row, col };
      }
    }
    if (!occupied) throw new Error('未找到适合的占用格');
    return {
      slotIndex,
      shapeId,
      moves: app.engine.moves,
      pieces: [...app.engine.pieces],
      from: { x: layout.tray.x + slotIndex * (slotW + gap) + slotW / 2, y: layout.tray.y + layout.tray.h / 2 },
      to: {
        x: layout.grid.x + (occupied.col + shape.w / 2) * pitch,
        y: layout.grid.y + (occupied.row + shape.h + 1.4) * pitch,
      },
    };
  });
  await page.mouse.move(invalidSetup.from.x, invalidSetup.from.y);
  await page.mouse.down();
  await page.mouse.move(invalidSetup.to.x, invalidSetup.to.y, { steps: 10 });
  await settle(60);
  const invalidDragging = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { target: app.drag && app.drag.target, hint: app.hintModel().text, preview: app.preview };
  });
  assert.equal(invalidDragging.target, null, '压在占用格中心不应自动跳位');
  assert.equal(invalidDragging.preview, null);
  assert.match(invalidDragging.hint, /放不下/);
  await shot('m0-invalid-drag.png');
  await page.mouse.up();
  await settle(80);
  const afterInvalid = await page.evaluate((slotIndex) => {
    const app = window.__MUXI_M0__;
    return {
      moves: app.engine.moves,
      slot: app.engine.pieces[slotIndex],
      drag: app.drag,
      preview: app.preview,
      hint: app.hintModel().text,
      selectedSlot: app.selectedSlot,
      pointerLogs: window.__m0Shim.logs.filter((entry) => entry.type === 'pointerup').slice(-3),
    };
  }, invalidSetup.slotIndex);
  assert.equal(afterInvalid.moves, invalidSetup.moves);
  assert.equal(afterInvalid.slot, invalidSetup.shapeId);
  assert.equal(afterInvalid.drag, null);
  assert.equal(afterInvalid.preview, null);
  assert.match(afterInvalid.hint, /放不下/);
  await waitReady();

  // 4) 兼容性探针页：自动项、人工按钮、后台/恢复计数。
  const tabPoint = await page.evaluate(() => {
    const nav = window.__MUXI_M0__.layout.nav;
    const gap = 7;
    const w = (nav.w - gap * 2) / 3;
    return { x: nav.x + 2 * (w + gap) + w / 2, y: nav.y + nav.h / 2 };
  });
  await page.mouse.click(tabPoint.x, tabPoint.y);
  await settle(80);
  let diag = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { screen: app.screen, rows: app.diagRows(), env: app.diagEnvLines() };
  });
  assert.equal(diag.screen, 'diag');
  if (!allowParityDrift) assert.ok(diag.rows.find((row) => row.label === '规则 · 经典').status === 'pass');
  assert.ok(diag.rows.find((row) => row.label === '闯关内核').value.includes('12/12'));
  await shot('m0-diag-pending.png');
  const actionPoints = await page.evaluate(() => {
    const layout = window.__MUXI_M0__.layout;
    const x = layout.hud.x;
    const totalW = layout.hud.w;
    const gap = Math.max(4, Math.round(totalW * 0.016));
    const width = (totalW - gap * 3) / 4;
    const h = 38;
    const y = layout.nav.y - 10 - h;
    return ['audio', 'haptics', 'share', 'copy'].map((id, index) => ({ id, x: x + index * (width + gap) + width / 2, y: y + h / 2 }));
  });
  for (const point of actionPoints) {
    await page.mouse.click(point.x, point.y);
    await page.waitForTimeout(80);
  }
  await page.waitForFunction(() => window.__MUXI_M0__.diagFlash && window.__MUXI_M0__.diagFlash.id === 'copy');
  await settle(50);
  diag = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return {
      audioResult: app.runtime.audio.lastResult,
      audioState: app.runtime.audio.state(),
      hapticsResult: app.runtime.haptics.lastResult,
      shareResult: app.runtime.share.lastResult,
      rows: app.diagRows(),
      clipboard: window.__m0Clipboard || '',
      ime: app.diagFlash,
    };
  });
  assert.equal(diag.audioResult, 'called');
  assert.equal(diag.audioState, 'running');
  assert.equal(diag.hapticsResult, 'called');
  assert.equal(diag.shareResult, 'called');
  assert.match(diag.clipboard, /木息方块 · 微信小游戏 M0 诊断报告/);
  assert.match(diag.clipboard, /人工确认项/);
  await shot('m0-diag-tested.png');
  writeFileSync(join(artifacts, 'm0-browser-report.txt'), diag.clipboard, 'utf8');

  await page.evaluate(() => {
    const shim = window.__m0Shim;
    shim.emit('hide');
    shim.emit('show');
    shim.emit('interrupt-begin');
    shim.emit('interrupt-end');
  });
  await settle(50);
  const life = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return {
      life: { ...app.runtime.lifecycle },
      interruptions: { ...app.runtime.audio.interruptions },
      audioState: app.runtime.audio.state(),
      appAudio: {
        state: app.runtime.sound.ctx ? app.runtime.sound.ctx.state : null,
        paused: app.runtime.sound.paused,
        timer: Boolean(app.runtime.sound.timer),
      },
      rows: app.diagRows().find((row) => row.label === '前后台 / 中断'),
    };
  });
  assert.deepEqual(life.life, { hide: 1, show: 1, memoryWarning: 0 });
  assert.deepEqual(life.interruptions, { begin: 1, end: 1 });
  assert.equal(life.audioState, 'running', '音频中断结束后应尝试恢复上下文');
  assert.equal(life.appAudio.state, 'running', '核心 App 同源音频也应恢复 running');
  assert.equal(life.appAudio.paused, false);
  assert.equal(life.appAudio.timer, true, '回前台后自然声景计时器应重新启动');
  assert.equal(life.rows.status, 'pass');
  // M4：内存告警只释放离屏静态缓存并回退直绘；游戏进度不丢，下次尺寸刷新可重建缓存。
  const beforeMemory = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { moves: app.engine.moves, score: app.engine.score, backdrop: Boolean(app.backdrop) };
  });
  assert.equal(beforeMemory.backdrop, true);
  await page.evaluate(() => window.__m0Shim.emit('memory-warning'));
  await settle(80);
  const memoryWarning = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { backdrop: app.backdrop, mode: app.offscreenMode, releases: app.backdropReleases, warning: app.runtime.lifecycle.memoryWarning, moves: app.engine.moves, score: app.engine.score, renders: app.renderErrors.length };
  });
  assert.equal(memoryWarning.backdrop, null);
  assert.equal(memoryWarning.mode, 'fallback');
  assert.equal(memoryWarning.releases, 1);
  assert.equal(memoryWarning.warning, 1);
  assert.equal(memoryWarning.moves, beforeMemory.moves);
  assert.equal(memoryWarning.score, beforeMemory.score);
  assert.equal(memoryWarning.renders, 0);
  await shot('m4-memory-fallback.png');
  await page.evaluate(() => window.__m0Shim.emit('resize'));
  await settle(100);
  const rebuiltBackdrop = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { backdrop: Boolean(app.backdrop), mode: app.offscreenMode, moves: app.engine.moves, score: app.engine.score };
  });
  assert.deepEqual(rebuiltBackdrop, { backdrop: true, mode: 'ok', moves: beforeMemory.moves, score: beforeMemory.score });

  // 5) 刷新页面：控制器重建后应从 wx 存储适配器恢复同一局。
  const beforeReload = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { moves: app.engine.moves, score: app.engine.score, digest: JSON.stringify(app.engine.toJSON()) };
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.__MUXI_M0__));
  await settle(120);
  const afterReload = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { moves: app.engine.moves, score: app.engine.score, digest: JSON.stringify(app.engine.toJSON()), screen: app.screen };
  });
  assert.equal(afterReload.moves, beforeReload.moves, '刷新后应续玩同一局');
  assert.equal(afterReload.score, beforeReload.score);
  assert.equal(afterReload.digest, beforeReload.digest);
  assert.equal(afterReload.screen, 'play');

  // 6) 走到第一次消线：在演出中段抓帧，核对粒子 / 闪线 / 环 / 屏震 / 浮字与输入锁。
  const firstClear = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    const shapes = window.__MUXI_M0_SHAPES__;
    function chooseGreedy() {
      let best = null;
      for (let slot = 0; slot < 3; slot += 1) {
        const id = app.engine.pieces[slot];
        if (!id) continue;
        const shape = shapes[id];
        for (const p of app.engine.allPlacements(id)) {
          const temp = app.engine.board.slice();
          for (const [dr, dc] of shape.cells) temp[(p.row + dr) * 8 + p.col + dc] = 1;
          let lines = 0;
          for (let r = 0; r < 8; r += 1) {
            let full = true;
            for (let c = 0; c < 8; c += 1) if (!temp[r * 8 + c]) { full = false; break; }
            if (full) lines += 1;
          }
          for (let c = 0; c < 8; c += 1) {
            let full = true;
            for (let r = 0; r < 8; r += 1) if (!temp[r * 8 + c]) { full = false; break; }
            if (full) lines += 1;
          }
          const key = lines * 1e6 - (p.row * 8 + p.col) * 100 - slot;
          if (!best || key > best.key) best = { slot, row: p.row, col: p.col, key };
        }
      }
      return best;
    }
    const startLines = app.engine.lines;
    let steps = 0;
    while (!app.engine.gameOver && steps < 2500) {
      const move = chooseGreedy();
      if (!move || !app.commitPlacement(move.slot, move.row, move.col)) break;
      steps += 1;
      if (app.engine.lines > startLines) break;
    }
    return { steps, startLines, lines: app.engine.lines, moves: app.engine.moves, score: app.engine.score };
  });
  assert.ok(firstClear.lines > firstClear.startLines, '贪心走法应能在有限步内产生一次真实消线');
  await page.waitForFunction(() => {
    const app = window.__MUXI_M0__;
    const shake = app.fx.effects.find((effect) => effect.kind === 'shake');
    return Boolean(shake) && performance.now() >= shake.at + 140 && performance.now() < shake.at + shake.life;
  }, null, { timeout: 4000 });
  const fxFrame = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    const effects = app.fx.effects;
    return {
      nowOffset: Math.round(app.frameNow - (effects.find((effect) => effect.kind === 'shake')?.at || 0)),
      particles: effects.filter((effect) => effect.kind === 'particle').length,
      flashes: effects.filter((effect) => effect.kind === 'flashLine' || effect.kind === 'fullFlash').length,
      rings: effects.filter((effect) => effect.kind === 'ring').length,
      shakes: effects.filter((effect) => effect.kind === 'shake').length,
      floats: effects.filter((effect) => effect.kind === 'float').map((effect) => effect.text),
      callout: effects.find((effect) => effect.kind === 'callout')?.main || null,
      locked: app.fx.isLocked(app.frameNow),
      pendingOverlay: Boolean(app.pendingOverlay),
      lines: app.engine.lines,
      score: app.engine.score,
    };
  });
  assert.ok(fxFrame.particles > 0, '消线时应生成木屑 / 火花粒子');
  assert.ok(fxFrame.flashes > 0, '消线时应生成整行 / 整列闪白');
  assert.ok(fxFrame.rings > 0, '消线时应生成冲击环');
  assert.ok(fxFrame.shakes > 0, '消线时应生成轻量屏震');
  assert.ok(fxFrame.floats.length > 0, '落子 / 消线时应生成飘分');
  assert.ok(fxFrame.locked, '演出前段应短暂锁输入，防止吞牌 / 连点');
  await shot('m2-clear-fx.png');
  await page.waitForFunction(() => {
    const app = window.__MUXI_M0__;
    return !app.fx.hasActive(performance.now()) && app.fx.effects.length === 0;
  }, null, { timeout: 6000 });
  await settle(80);

  // 6b) 继续用同一控制器把当前局走到结束，等待演出收束后结算遮罩出现，再点“再走一局”。
  const finished = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    const shapes = window.__MUXI_M0_SHAPES__;
    function chooseGreedy() {
      let best = null;
      for (let slot = 0; slot < 3; slot += 1) {
        const id = app.engine.pieces[slot];
        if (!id) continue;
        const shape = shapes[id];
        for (const p of app.engine.allPlacements(id)) {
          const temp = app.engine.board.slice();
          for (const [dr, dc] of shape.cells) temp[(p.row + dr) * 8 + p.col + dc] = 1;
          let lines = 0;
          for (let r = 0; r < 8; r += 1) {
            let full = true;
            for (let c = 0; c < 8; c += 1) if (!temp[r * 8 + c]) { full = false; break; }
            if (full) lines += 1;
          }
          for (let c = 0; c < 8; c += 1) {
            let full = true;
            for (let r = 0; r < 8; r += 1) if (!temp[r * 8 + c]) { full = false; break; }
            if (full) lines += 1;
          }
          const key = lines * 1e6 - (p.row * 8 + p.col) * 100 - slot;
          if (!best || key > best.key) best = { slot, row: p.row, col: p.col, key };
        }
      }
      return best;
    }
    let steps = 0;
    while (!app.engine.gameOver && steps < 2500) {
      const move = chooseGreedy();
      if (!move || !app.commitPlacement(move.slot, move.row, move.col)) break;
      steps += 1;
    }
    return {
      steps,
      gameOver: app.engine.gameOver,
      stats: { ...app.save.stats },
      moves: app.engine.moves,
      score: app.engine.score,
      fxActive: app.fx.hasActive(performance.now()),
    };
  });
  assert.equal(finished.gameOver, true, '最小闭环应能自然走到结束');
  // v1.9.0 终局节奏：先 1.5 秒观察窗（可拿起剩余木块），松手后 3 秒渐暗，再显示结算。
  await page.waitForFunction(() => {
    const app = window.__MUXI_M0__;
    return app.ending && app.ending.phase === 'grace';
  }, null, { timeout: 3000 });
  const slowGraceStart = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { kind: app.ending.kind, phase: app.ending.phase, overlay: app.overlay, remaining: app.engine.pieces.filter(Boolean).length, timing: { ...app.ending.timing } };
  });
  assert.equal(slowGraceStart.kind, 'no-space');
  assert.equal(slowGraceStart.phase, 'grace');
  assert.equal(slowGraceStart.overlay, null);
  assert.ok(slowGraceStart.remaining > 0);
  assert.deepEqual(slowGraceStart.timing, { kind: 'no-space', graceMs: 1500, fadeMs: 3000, panelDelayMs: 3000 });
  await page.waitForTimeout(650);
  const slowGraceMid = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { phase: app.ending && app.ending.phase, overlay: app.overlay, locked: app.isInputLocked() };
  });
  assert.deepEqual(slowGraceMid, { phase: 'grace', overlay: null, locked: true });
  const holdPoint = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    const index = app.engine.pieces.findIndex(Boolean);
    const layout = app.layout;
    const gap = Math.max(6, Math.round(layout.tray.h * 0.085));
    const slotW = (layout.tray.w - gap * 2) / 3;
    return { x: layout.tray.x + index * (slotW + gap) + slotW / 2, y: layout.tray.y + layout.tray.h / 2 };
  });
  await page.mouse.move(holdPoint.x, holdPoint.y);
  await page.mouse.down();
  await page.mouse.move(holdPoint.x, holdPoint.y - 34, { steps: 4 });
  await settle(50);
  await page.waitForTimeout(1700);
  const slowHeld = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { phase: app.ending && app.ending.phase, holding: app.ending && app.ending.holding, overlay: app.overlay, dragActive: Boolean(app.drag && app.drag.active), target: app.drag && app.drag.target, hint: app.hintModel().text, timing: app.ending && app.ending.timing, token: app.ending && app.ending.token, reduce: app.reducedMotion, activeId: app.activeTouch && app.activeTouch.id, holdId: app.ending && app.ending.holdTouchId };
  });
  assert.equal(slowHeld.phase, 'grace', '按住剩余木块超过 1.5 秒也不得开始渐暗');
  assert.equal(slowHeld.holding, true);
  assert.equal(slowHeld.dragActive, true);
  assert.equal(slowHeld.target, null);
  assert.equal(slowHeld.overlay, null);
  assert.match(slowHeld.hint, /松开后结束/);
  await page.mouse.up();
  // 渐暗期间 rAF 持续排队，不能用等待 renderPending=false 的 settle（否则会等到渐暗结束才返回）。
  await page.waitForTimeout(60);
  const slowFadeStart = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { phase: app.ending && app.ending.phase, kind: app.ending && app.ending.kind, fadeMs: app.ending && app.ending.fadeMs, overlay: app.overlay, fadeStart: app.ending && app.ending.fadeStart, panelAt: app.ending && app.ending.panelAt };
  });
  assert.equal(slowFadeStart.phase, 'fade');
  assert.equal(slowFadeStart.kind, 'no-space');
  assert.equal(slowFadeStart.fadeMs, 3000);
  assert.equal(slowFadeStart.overlay, null);
  const fadeWaitFrom = Date.now();
  await page.waitForTimeout(850);
  const slowFadeMid = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    const progress = (app.frameNow - app.ending.fadeStart) / app.ending.fadeMs;
    return { phase: app.ending.phase, overlay: app.overlay, progress: Math.round(progress * 100) / 100, renders: app.renderErrors.length };
  });
  assert.equal(slowFadeMid.phase, 'fade');
  assert.equal(slowFadeMid.overlay, null);
  assert.ok(slowFadeMid.progress > 0 && slowFadeMid.progress < 1, '渐暗进度应处于 0–1 之间');
  assert.equal(slowFadeMid.renders, 0);
  await shot('v190-no-space-fade.png');
  await page.waitForFunction(() => window.__MUXI_M0__.overlay !== null, null, { timeout: 5000 });
  const slowFadeElapsed = Date.now() - fadeWaitFrom;
  assert.ok(slowFadeElapsed >= 2800, `松手后应等待约 3 秒渐暗再出结算，实际 ${slowFadeElapsed}ms`);
  await page.waitForTimeout(480);
  const slowEnding = { grace: slowGraceStart, graceMid: slowGraceMid, held: slowHeld, fadeStart: slowFadeStart, fadeMid: slowFadeMid, fadeElapsedMs: slowFadeElapsed };
  await settle(80);
  const gameOverView = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return {
      overlay: app.overlay,
      pendingOverlay: Boolean(app.pendingOverlay),
      fxActive: app.fx.hasActive(performance.now()),
      effects: app.fx.effects.length,
      score: app.engine.score,
      stats: { ...app.save.stats },
      moves: app.engine.moves,
    };
  });
  assert.ok(gameOverView.overlay && gameOverView.overlay.score === gameOverView.score);
  assert.equal(gameOverView.pendingOverlay, false);
  assert.equal(gameOverView.fxActive, false);
  assert.ok(gameOverView.stats.games >= 1 && gameOverView.stats.totalPieces >= gameOverView.moves);
  await shot('m2-gameover.png');
  const againPoint = await page.evaluate(() => {
    const layout = window.__MUXI_M0__.layout;
    const w = Math.min(layout.width - 40, 336);
    const h = Math.min(360, Math.max(300, layout.height * 0.42));
    const panel = { x: (layout.width - w) / 2, y: (layout.height - h) / 2, w, h };
    return { x: panel.x + panel.w / 2, y: panel.y + panel.h - 68 + 23 };
  });
  await page.mouse.click(againPoint.x, againPoint.y);
  await settle(100);
  const restarted = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { overlay: app.overlay, moves: app.engine.moves, score: app.engine.score, games: app.save.stats.games };
  });
  assert.equal(restarted.overlay, null);
  assert.equal(restarted.moves, 0);
  assert.equal(restarted.score, 0);
  assert.equal(restarted.games, gameOverView.stats.games, '重开不应再次累计已完成局数');

  // 6c) M2：设置菜单（四项开关即时生效 / 持久化 / 重开二次确认）。
  const settingsPoint = async (kind, index = 0) => page.evaluate(({ kind, index }) => {
    const app = window.__MUXI_M0__;
    const layout = app.layout;
    if (kind === 'menu') {
      const b = layout.menuButton;
      return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    }
    if (kind === 'headerHelp') {
      const b = layout.helpButton;
      return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    }
    const w = Math.min(layout.width - 32, 344);
    const h = Math.min(layout.height - 44, 430);
    const panel = { x: (layout.width - w) / 2, y: (layout.height - h) / 2, w, h };
    const close = { x: panel.x + 24, y: panel.y + h - 62, w: w - 48, h: 44 };
    if (kind === 'row') return { x: panel.x + 110, y: panel.y + 66 + index * 46 + 20 };
    if (kind === 'close') return { x: close.x + close.w / 2, y: close.y + close.h / 2 };
    const half = (w - 48 - 8) / 2;
    if (kind === 'restart') return { x: panel.x + 24 + half / 2, y: close.y - 48 + 18 };
    if (kind === 'settingsHelp') return { x: panel.x + 24 + half + 8 + half / 2, y: close.y - 48 + 18 };
    if (kind === 'confirm') {
      const bw = (Math.min(layout.width - 44, 322) - 40 - 10) / 2;
      const cx = (layout.width - Math.min(layout.width - 44, 322)) / 2;
      return { x: cx + 20 + bw + 10 + bw / 2, y: (layout.height - 212) / 2 + 212 - 62 + 22 };
    }
    if (kind === 'cancel') {
      const bw = (Math.min(layout.width - 44, 322) - 40 - 10) / 2;
      const cx = (layout.width - Math.min(layout.width - 44, 322)) / 2;
      return { x: cx + 20 + bw / 2, y: (layout.height - 212) / 2 + 212 - 62 + 22 };
    }
    const nav = layout.nav;
    const gap = 7;
    const tw = (nav.w - gap * 2) / 3;
    return { x: nav.x + index * (tw + gap) + tw / 2, y: nav.y + nav.h / 2 };
  }, { kind, index });
  const tap = async (kind, index = 0) => {
    const point = await settingsPoint(kind, index);
    await page.mouse.click(point.x, point.y);
    await settle(50);
  };
  await tap('menu');
  let uiState = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { overlay: app.overlay && app.overlay.type, prefs: { ...app.save.prefs }, reduced: app.fx.reduced, soundPrefs: { ...app.runtime.sound.prefs } };
  });
  assert.equal(uiState.overlay, 'settings');
  assert.equal(uiState.reduced, false);
  const toggles = [];
  for (const [index, id] of ['sfx', 'ambience', 'haptics', 'reduceMotion'].entries()) {
    const initial = await page.evaluate((key) => window.__MUXI_M0__.save.prefs[key] === true, id);
    await tap('row', index);
    const off = await page.evaluate((id) => {
      const app = window.__MUXI_M0__;
      const stored = JSON.parse(localStorage.getItem('muxi.m0.browser-shim.storage') || '{}');
      const saved = JSON.parse(stored['muxi-blocks.save.v1'] || '{}');
      return { value: app.save.prefs[id], reduced: app.fx.reduced, stored: saved.prefs && saved.prefs[id], sound: { ...app.runtime.sound.prefs } };
    }, id);
    assert.equal(off.value, !initial, `${id} 第一下应切换布尔值`);
    assert.equal(off.stored, !initial, `${id} 应立即写入存档`);
    if (id === 'reduceMotion') assert.equal(off.reduced, !initial);
    if (id === 'sfx' || id === 'ambience') assert.equal(off.sound[id], !initial);
    toggles.push({ id, off });
    if (id === 'reduceMotion') await shot('m2-settings.png');
    await tap('row', index);
    const on = await page.evaluate((id) => ({ value: window.__MUXI_M0__.save.prefs[id], reduced: window.__MUXI_M0__.fx.reduced }), id);
    assert.equal(on.value, initial, `${id} 第二下应恢复`);
    if (id === 'reduceMotion') assert.equal(on.reduced, initial);
  }
  // 木色五种循环切换（蜜蜡 → 琥珀 → 樱桃 → 紫檀 → 青苔 → 蜜蜡），每次立即写档。
  const toneCycles = [];
  for (const expected of ['amber', 'cherry', 'plum', 'moss', 'honey']) {
    await tap('row', 4);
    const tone = await page.evaluate(() => {
      const app = window.__MUXI_M0__;
      const stored = JSON.parse(localStorage.getItem('muxi.m0.browser-shim.storage') || '{}');
      const saved = JSON.parse(stored['muxi-blocks.save.v1'] || '{}');
      return { value: app.save.prefs.tone, stored: saved.prefs && saved.prefs.tone };
    });
    assert.deepEqual(tone, { value: expected, stored: expected });
    toneCycles.push(expected);
    if (expected === 'plum') await shot('m3-settings.png');
  }
  uiState.toneCycles = toneCycles;
  // 设置内「玩法说明」：打开的说明关闭后回到设置面板。
  await tap('settingsHelp');
  const helpFromSettings = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { overlay: app.overlay && app.overlay.type, page: app.overlay && app.overlay.page, first: app.overlay && app.overlay.first, returnTo: app.overlay && app.overlay.returnTo && app.overlay.returnTo.type };
  });
  assert.deepEqual(helpFromSettings, { overlay: 'howto', page: 0, first: false, returnTo: 'settings' });
  hp = await howtoPoint('skip');
  await page.mouse.click(hp.x, hp.y);
  await settle(60);
  assert.equal(await page.evaluate(() => window.__MUXI_M0__.overlay && window.__MUXI_M0__.overlay.type), 'settings');
  await tap('restart');
  uiState.confirm = await page.evaluate(() => window.__MUXI_M0__.overlay && window.__MUXI_M0__.overlay.type);
  assert.equal(uiState.confirm, 'confirmRestart');
  await shot('m2-confirm-restart.png');
  await tap('cancel');
  assert.equal(await page.evaluate(() => window.__MUXI_M0__.overlay && window.__MUXI_M0__.overlay.type), 'settings', '取消重开应回到设置');
  await tap('restart');
  await tap('confirm');
  uiState.afterConfirm = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { overlay: app.overlay, moves: app.engine.moves, score: app.engine.score };
  });
  assert.equal(uiState.afterConfirm.overlay, null);
  assert.equal(uiState.afterConfirm.moves, 0);
  assert.equal(uiState.afterConfirm.score, 0);
  // 木色不仅写档，也实际进入棋盘绘制：切到青苔截图，再切回默认蜜蜡。
  await tap('menu');
  for (let i = 0; i < 4; i += 1) await tap('row', 4);
  assert.equal(await page.evaluate(() => window.__MUXI_M0__.save.prefs.tone), 'moss');
  await tap('close');
  await settle(60);
  assert.equal(await page.evaluate(() => window.__MUXI_M0__.overlay), null);
  await shot('m3-tone-moss.png');
  await tap('menu');
  await tap('row', 4);
  assert.equal(await page.evaluate(() => window.__MUXI_M0__.save.prefs.tone), 'honey');
  await tap('close');
  await settle(60);

  uiState.toggles = toggles.map((item) => ({ id: item.id, offValue: item.off.value, stored: item.off.stored }));

  // 6d) M3：选关 → 1-1 参考解通关 → 星级/纪录落盘 → 下一关 → 刷新恢复进行中的关卡。
  const levelPoint = async (kind) => page.evaluate((kind) => {
    const layout = window.__MUXI_M0__.layout;
    if (kind === 'card') {
      const w = Math.min(layout.width - 24, 390);
      const x = (layout.width - w) / 2;
      const top = layout.header.y + layout.header.h + 26;
      const gap = 8;
      const cardW = (w - gap) / 2;
      return { x: x + cardW / 2, y: top + 24 + 23 };
    }
    const w = Math.min(layout.width - 32, 340);
    const h = Math.min(layout.height - 44, 364);
    const px = (layout.width - w) / 2;
    const py = (layout.height - h) / 2;
    const primary = { x: px + 24, y: py + h - 64, w: w - 48, h: 46 };
    if (kind === 'primary') return { x: primary.x + primary.w / 2, y: primary.y + primary.h / 2 };
    if (kind === 'selectButton') {
      const bw = (w - 48 - 12) / 3;
      return { x: px + 24 + bw + 6 + bw / 2, y: primary.y - 46 + 19 };
    }
    return { x: px + 24 + (w - 48) / 4, y: primary.y - 46 + 19 };
  }, kind);
  await tap('tab', 1);
  let levelsState = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { screen: app.screen, view: app.levelView, selected: app.save.levels.selected, cleared: Object.keys(app.save.levels.records || {}).length, overlay: app.overlay };
  });
  assert.equal(levelsState.screen, 'levels');
  assert.equal(levelsState.view, 'select');
  assert.equal(levelsState.cleared, 0);
  await shot('m3-levels-select.png');
  let point = await levelPoint('card');
  await page.mouse.click(point.x, point.y);
  await settle(80);
  const levelPlay = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    const stored = JSON.parse(localStorage.getItem('muxi.m0.browser-shim.storage') || '{}');
    const saved = JSON.parse(stored['muxi-blocks.save.v1'] || '{}');
    return { screen: app.screen, view: app.levelView, id: app.engine.levelId, status: app.engine.status, selected: app.save.levels.selected, current: app.save.levels.current && app.save.levels.current.levelId, storedCurrent: saved.levels && saved.levels.current && saved.levels.current.levelId };
  });
  assert.deepEqual(levelPlay, { screen: 'levels', view: 'play', id: '1-1', status: 'playing', selected: '1-1', current: '1-1', storedCurrent: '1-1' });
  await shot('m3-level-play.png');
  const firstLevelMove = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    const ok = app.commitPlacement(0, 0, 5);
    return { ok, levelId: app.engine.levelId, status: app.engine.status, win: app.engine.status === 'won' };
  });
  assert.equal(firstLevelMove.ok, true);
  assert.equal(firstLevelMove.win, true);
  await page.waitForFunction(() => {
    const app = window.__MUXI_M0__;
    return !app.fx.hasActive(performance.now()) && app.overlay && app.overlay.type === 'levelResult';
  }, null, { timeout: 8000 });
  await settle(70);
  const levelResult = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    const stored = JSON.parse(localStorage.getItem('muxi.m0.browser-shim.storage') || '{}');
    const saved = JSON.parse(stored['muxi-blocks.save.v1'] || '{}');
    const overlay = app.overlay;
    return {
      type: overlay.type, won: overlay.won, stars: overlay.stars, firstClear: overlay.firstClear, moves: overlay.moves, score: overlay.score,
      record: saved.levels.records['1-1'] || null, current: saved.levels.current, selected: saved.levels.selected,
    };
  });
  assert.equal(levelResult.type, 'levelResult');
  assert.equal(levelResult.won, true);
  assert.equal(levelResult.stars, 3);
  assert.equal(levelResult.firstClear, true);
  assert.equal(levelResult.moves, 1);
  assert.deepEqual(levelResult.record, { stars: 3, cleared: true });
  assert.equal(levelResult.current, null);
  await shot('m3-level-result.png');
  point = await levelPoint('primary');
  await page.mouse.click(point.x, point.y);
  await settle(70);
  const nextLevel = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { screen: app.screen, view: app.levelView, id: app.engine.levelId, moves: app.engine.moves, overlay: app.overlay, current: app.save.levels.current && app.save.levels.current.levelId, selected: app.save.levels.selected };
  });
  assert.deepEqual(nextLevel, { screen: 'levels', view: 'play', id: '1-2', moves: 0, overlay: null, current: '1-2', selected: '1-2' });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.__MUXI_M0__));
  await settle(120);
  const levelReload = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { screen: app.screen, view: app.levelView, id: app.engine.levelId, moves: app.engine.moves, overlay: app.overlay, stars1: app.save.levels.records['1-1'] && app.save.levels.records['1-1'].stars };
  });
  assert.deepEqual(levelReload, { screen: 'levels', view: 'play', id: '1-2', moves: 0, overlay: null, stars1: 3 });
  const failedMoves = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    app.startLevel('1-1', { resume: false });
    const placements = [[0, 7, 0], [1, 0, 7], [2, 5, 0]];
    const oks = placements.map(([slot, row, col]) => app.commitPlacement(slot, row, col));
    return { oks, status: app.engine.status, failReason: app.engine.failReason, moves: app.engine.moves };
  });
  assert.deepEqual(failedMoves.oks, [true, true, true]);
  assert.equal(failedMoves.status, 'failed');
  assert.equal(failedMoves.failReason, 'moves');
  await page.waitForFunction(() => {
    const app = window.__MUXI_M0__;
    return !app.fx.hasActive(performance.now()) && app.overlay && app.overlay.type === 'levelResult' && !app.overlay.won;
  }, null, { timeout: 8000 });
  await settle(70);
  const failedOverlay = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { won: app.overlay.won, stars: app.overlay.stars, failReason: app.overlay.failReason, moves: app.overlay.moves, savedRecordStars: app.save.levels.records['1-1'] && app.save.levels.records['1-1'].stars };
  });
  assert.deepEqual(failedOverlay, { won: false, stars: 0, failReason: 'moves', moves: 3, savedRecordStars: 3 });
  await shot('m3-level-failed.png');
  point = await levelPoint('primary');
  await page.mouse.click(point.x, point.y);
  await settle(80);
  const retryLevel = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { screen: app.screen, view: app.levelView, id: app.engine.levelId, moves: app.engine.moves, status: app.engine.status, overlay: app.overlay, savedRecordStars: app.save.levels.records['1-1'] && app.save.levels.records['1-1'].stars };
  });
  assert.deepEqual(retryLevel, { screen: 'levels', view: 'play', id: '1-1', moves: 0, status: 'playing', overlay: null, savedRecordStars: 3 });
  await tap('menu');
  assert.equal(await page.evaluate(() => window.__MUXI_M0__.overlay && window.__MUXI_M0__.overlay.type), 'settings');
  await tap('restart');
  assert.equal(await page.evaluate(() => window.__MUXI_M0__.overlay && window.__MUXI_M0__.overlay.type), 'confirmRestart');
  await tap('confirm');
  const retryViaSettings = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return { screen: app.screen, view: app.levelView, id: app.engine.levelId, moves: app.engine.moves, status: app.engine.status, overlay: app.overlay, savedRecordStars: app.save.levels.records['1-1'] && app.save.levels.records['1-1'].stars };
  });
  assert.deepEqual(retryViaSettings, { screen: 'levels', view: 'play', id: '1-1', moves: 0, status: 'playing', overlay: null, savedRecordStars: 3 });
  uiState.levels = { levelsState, levelPlay, firstLevelMove, levelResult, nextLevel, levelReload, failedMoves, failedOverlay, retryLevel, retryViaSettings };

  // 8) M4：用共享词汇表里的 12 关参考解逐关走真实控制器，校验全三星与永久纪录；再测坏引擎快照恢复。
  const allLevelRuns = [];
  for (const level of LEVELS) {
    const solution = LEVEL_SOLUTIONS[level.id];
    const placed = await page.evaluate(({ id, solution }) => {
      const app = window.__MUXI_M0__;
      app.startLevel(id, { resume: false });
      const oks = solution.map(([slot, shapeId, row, col]) => app.commitPlacement(slot, row, col));
      return { oks, status: app.engine.status, stars: app.engine.stars, moves: app.engine.moves, pendingWon: app.pendingOverlay && app.pendingOverlay.won };
    }, { id: level.id, solution });
    assert.equal(placed.oks.every(Boolean), true, `${level.id} 参考解应能通过小游戏控制器落子`);
    assert.equal(placed.status, 'won', `${level.id} 应通关`);
    assert.equal(placed.stars, 3, `${level.id} 参考解应三星`);
    assert.equal(placed.moves, level.par, `${level.id} 步数应等于 par`);
    assert.equal(placed.pendingWon, true);
    await page.waitForFunction(() => {
      const app = window.__MUXI_M0__;
      return !app.fx.hasActive(performance.now()) && app.overlay && app.overlay.type === 'levelResult' && app.overlay.won;
    }, null, { timeout: 8000 });
    await settle(50);
    const record = await page.evaluate((id) => {
      const app = window.__MUXI_M0__;
      return { overlayStars: app.overlay.stars, record: app.save.levels.records[id], current: app.save.levels.current };
    }, level.id);
    assert.equal(record.overlayStars, 3);
    assert.deepEqual(record.record, { stars: 3, cleared: true });
    assert.equal(record.current, null);
    allLevelRuns.push({ id: level.id, stars: placed.stars, moves: placed.moves });
  }
  await page.evaluate(() => window.__MUXI_M0__.openLevelSelect());
  await settle(80);
  const allLevelsSaved = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    const raw = JSON.parse(localStorage.getItem('muxi.m0.browser-shim.storage') || '{}');
    const saved = JSON.parse(raw['muxi-blocks.save.v1'] || '{}');
    const records = saved.levels && saved.levels.records || {};
    return { count: Object.keys(records).length, stars: Object.values(records).reduce((sum, item) => sum + (item.stars || 0), 0) };
  });
  assert.deepEqual(allLevelsSaved, { count: 12, stars: 36 });
  await shot('m4-all-levels.png');
  // 写坏经典引擎快照 + 关卡当前快照，保留 best / records / prefs；刷新应自动恢复且不重弹教学。
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem('muxi.m0.browser-shim.storage') || '{}');
    const save = JSON.parse(raw['muxi-blocks.save.v1']);
    save.classic.best = 777;
    save.classic.engine = { version: 1, seed: 1, board: [1], pieces: ['broken'] };
    save.levels.current = { levelId: '1-1', version: 1, board: [1], pieces: ['broken'] };
    raw['muxi-blocks.save.v1'] = JSON.stringify(save);
    localStorage.setItem('muxi.m0.browser-shim.storage', JSON.stringify(raw));
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.__MUXI_M0__));
  await settle(150);
  const recoveredSave = await page.evaluate(() => {
    const app = window.__MUXI_M0__;
    return {
      screen: app.screen, overlay: app.overlay, moves: app.engine.moves, score: app.engine.score, status: app.engine.gameOver,
      best: app.session.best(), records: Object.keys(app.save.levels.records || {}).length,
      stars1: app.save.levels.records['1-1'] && app.save.levels.records['1-1'].stars,
      seen: app.save.prefs.seenHowTo, tone: app.save.prefs.tone, renders: app.renderErrors.length,
    };
  });
  assert.deepEqual(recoveredSave, { screen: 'play', overlay: null, moves: 0, score: 0, status: false, best: 777, records: 12, stars1: 3, seen: true, tone: 'honey', renders: 0 });
  await shot('m4-recovered-save.png');
  const m4Resilience = { memoryWarning: { ...memoryWarning, rebuiltBackdrop }, allLevelRuns, allLevelsSaved, recoveredSave };

  // 7) 矮屏视口：窗口尺寸变化后重新布局，仍可操作且不溢出。
  await context.close().catch(() => {});
  const smallContext = await browser.newContext({ viewport: { width: 320, height: 568 }, deviceScaleFactor: 2 });
  const smallPage = await smallContext.newPage();
  smallPage.on('pageerror', (error) => pageErrors.push(error.message));
  smallPage.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  await smallPage.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await smallPage.waitForFunction(() => Boolean(window.__MUXI_M0__));
  await smallPage.waitForTimeout(150);
  const smallHowto = await smallPage.evaluate(() => {
    const app = window.__MUXI_M0__;
    const layout = app.layout;
    const w = Math.min(layout.width - 32, 344);
    const h = Math.min(layout.height - 44, 470);
    const x = (layout.width - w) / 2;
    const y = (layout.height - h) / 2;
    return { overlay: app.overlay && app.overlay.type, page: app.overlay && app.overlay.page, panelFits: x >= 0 && y >= 0 && x + w <= layout.width && y + h <= layout.height, point: { x: x + w / 2, y: y + h - 68 + 23 } };
  });
  assert.equal(smallHowto.overlay, 'howto');
  assert.equal(smallHowto.page, 0);
  assert.equal(smallHowto.panelFits, true);
  await smallPage.screenshot({ path: join(artifacts, 'm3-howto-320x568.png') });
  for (let i = 0; i < 3; i += 1) {
    await smallPage.mouse.click(smallHowto.point.x, smallHowto.point.y);
    await smallPage.waitForTimeout(70);
  }
  assert.equal(await smallPage.evaluate(() => window.__MUXI_M0__.overlay), null);
  const small = await smallPage.evaluate(() => {
    const app = window.__MUXI_M0__;
    const { board, tray, hint, nav } = app.layout;
    return { width: app.env.width, height: app.env.height, boardW: board.w, trayBottom: tray.y + tray.h, hintBottom: hint.y + hint.h, navBottom: nav.y + nav.h, offscreen: app.offscreenMode, parityOk: app.parityOk };
  });
  assert.equal(small.width, 320);
  assert.ok(small.boardW >= 160 && small.boardW < initial.width - 24);
  assert.ok(small.navBottom <= small.height);
  assert.equal(small.offscreen, 'ok');
  if (!allowParityDrift) assert.equal(small.parityOk, true);
  await smallPage.screenshot({ path: join(artifacts, 'm0-play-320x568.png') });
  await smallContext.close();

  // 浏览器替身冒烟只记录浏览器错误；真实微信基础库/真机仍需 M0 人工走查。
  assert.deepEqual(pageErrors, [], `页面未捕获异常：${pageErrors.join(' | ')}`);
  assert.deepEqual(consoleErrors, [], `控制台错误：${consoleErrors.join(' | ')}`);
  writeFileSync(
    join(artifacts, 'm0-browser-smoke.json'),
    `${JSON.stringify({
      note: 'Chromium wx 替身冒烟，不等于微信真机验证',
      parityDriftAllowedForAudioRun: allowParityDrift,
      chrome: chromePath,
      viewport: '393x871 + 320x568',
      onboarding: { firstRun, howtoDone, helpFromSettings, smallHowto: { overlay: smallHowto.overlay, page: smallHowto.page, panelFits: smallHowto.panelFits } },
      toneCycles: uiState.toneCycles,
      slowEnding,
      initial: { parityOk: initial.parityOk, levels: initial.levels, offscreenMode: initial.offscreenMode },
      drag: { target: dragging.target, preview: dragging.preview },
      coreSound: {
        unlocked: afterDrag.soundUnlocked,
        lastSfx: afterDrag.soundLast,
        oscillators: afterDrag.soundOscillators,
        ambience: afterDrag.soundAmbience,
        musicBus: afterDrag.soundMusicBus,
        wind: afterDrag.soundWind,
        ambientTimer: afterDrag.soundAmbientTimer,
        compressor: afterDrag.soundCompressor,
        platformMode: afterDrag.soundPlatformMode,
        platformShaper: afterDrag.soundPlatformShaper,
        platformGain: afterDrag.soundPlatformGain,
        masterGain: afterDrag.soundMasterGain,
        shaperCurveLength: afterDrag.soundShaperCurveLength,
        shaperOversample: afterDrag.soundShaperOversample,
      },
      invalidDrag: { hint: invalidDragging.hint },
      afterReload: { moves: afterReload.moves, score: afterReload.score },
      lifecycle: { life: life.life, interruptions: life.interruptions, audioStateAfterInterrupt: life.audioState, appAudio: life.appAudio },
      fxFrame,
      gameOver: { steps: finished.steps, moves: finished.moves, score: gameOverView.score, overlay: gameOverView.overlay, afterFx: { pendingOverlay: gameOverView.pendingOverlay, fxActive: gameOverView.fxActive } },
      m2Ui: uiState,
      m4Resilience,
      small,
    }, null, 2)}\n`,
    'utf8',
  );
  console.log('[browser-smoke] ok');
  console.log(`  Chromium: ${chromePath}`);
  console.log(`  替换环境: 离屏缓存=${initial.offscreenMode}，规则对拍=${initial.parityOk}，12 关参考解=${initial.levels}/12`);
  console.log(`  真实鼠标转单指：拖放一次、点选一次、非法拖放不消耗手牌`);
  console.log(`  刷新续玩: ${afterReload.moves} 手 / ${afterReload.score} 分；走到结束共 ${finished.moves} 手 / ${finished.score} 分`);
  console.log(`  消线演出抓帧 @${fxFrame.nowOffset}ms: 粒子 ${fxFrame.particles} / 闪线 ${fxFrame.flashes} / 环 ${fxFrame.rings} / 屏震 ${fxFrame.shakes} / 飘字 ${fxFrame.floats.join('、')} / Callout ${fxFrame.callout || '无'} / 锁定 ${fxFrame.locked}`);
  console.log(`  截图与报告: ${artifacts}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  await new Promise((resolveClose) => server.close(resolveClose));
}
