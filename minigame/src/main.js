/**
 * 微信小游戏入口（M0）。
 * 运行时由 game.js 单文件加载；这里只创建屏幕 Canvas、组装 wx 适配层并启动控制器。
 */
import { M0App } from './game/app.js';
import { createWxRuntime } from './platform/wx-runtime.js';
import { SHAPE_BY_ID } from '../../game/src/core/engine.js';

const wxApi = typeof wx !== 'undefined' ? wx : globalThis.wx;
if (!wxApi) throw new Error('未找到小游戏全局 wx，请确认在微信小游戏运行时中打开');

const canvas = wxApi.createCanvas();
const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('Canvas 2D 上下文创建失败');

const runtime = createWxRuntime(wxApi, canvas, ctx);
const app = new M0App(runtime);
app.start();

// 仅 M0 调试版暴露：方便在开发者工具 Console 查看探针状态；正式版呈现层会移除。
const debugGlobal = typeof GameGlobal !== 'undefined'
  ? GameGlobal
  : typeof globalThis !== 'undefined'
    ? globalThis
    : typeof window !== 'undefined'
      ? window
      : null;
if (debugGlobal && typeof __MUXI_DEV__ !== 'undefined' && __MUXI_DEV__) {
  debugGlobal.__MUXI_M0__ = app;
  debugGlobal.__MUXI_M0_SHAPES__ = SHAPE_BY_ID;
}
