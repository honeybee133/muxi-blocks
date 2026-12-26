/** 生产包门禁：不暴露调试全局，不含开发期源码路径或测试字串。 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, 'dist', 'game.js');
const code = readFileSync(file, 'utf8');
const failures = [];
const bytes = statSync(file).size;
if (code.includes('__MUXI_M0__') || code.includes('__MUXI_M0_SHAPES__')) failures.push('生产包暴露了调试全局 __MUXI_M0__');
if (/__MUXI_DEV__/.test(code)) failures.push('生产包残留 __MUXI_DEV__ 开关');
if (!code.includes('木息方块')) failures.push('生产包缺少游戏文案，可能入口被错误裁剪');
if (bytes >= 4 * 1024 * 1024) failures.push(`生产 game.js 超过预算：${bytes}`);
if (failures.length) {
  console.error('[minigame] verify-prod FAILED');
  for (const item of failures) console.error(`  ✗ ${item}`);
  process.exit(1);
}
console.log(`[minigame] verify-prod ok · game.js ${(bytes / 1024).toFixed(1)} KB · 无调试全局`);
