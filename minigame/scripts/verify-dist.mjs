/**
 * 产物门禁：检查 dist 是否是可导入的小游戏项目，而不是网页、测试或带网络请求的包。
 */
import vm from 'node:vm';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const failures = [];
const notes = [];
const check = (condition, message) => {
  if (!condition) failures.push(message);
};

function listFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

check(existsSync(dist), 'dist 目录不存在，请先运行 npm run build');
if (!failures.length) {
  const files = listFiles(dist);
  const rels = files.map((file) => relative(dist, file).replaceAll('\\', '/'));
  for (const required of ['game.js', 'game.json', 'project.config.json', 'assets/fonts/fredoka-700.woff2', 'assets/fonts/Fredoka-OFL.txt']) {
    check(rels.includes(required), `缺少必要产物：${required}`);
  }
  for (const rel of rels) {
    check(!/\.(html?|css|map|test\.[cm]?js|spec\.[cm]?js)$/i.test(rel), `产物不应包含网页/样式/测试/映射文件：${rel}`);
    check(!rel.startsWith('node_modules/'), `产物不应包含 node_modules：${rel}`);
  }
  let gameConfig = {};
  let projectConfig = {};
  try {
    gameConfig = JSON.parse(readFileSync(join(dist, 'game.json'), 'utf8'));
  } catch (error) {
    failures.push(`game.json 不是合法 JSON：${error.message}`);
  }
  try {
    projectConfig = JSON.parse(readFileSync(join(dist, 'project.config.json'), 'utf8'));
  } catch (error) {
    failures.push(`project.config.json 不是合法 JSON：${error.message}`);
  }
  check(gameConfig.deviceOrientation === 'portrait', 'game.json 必须锁定竖屏 portrait');
  check(projectConfig.compileType === 'game', 'project.config.json 的 compileType 必须为 game');
  check(/^wx[0-9a-f]{16}$/i.test(String(projectConfig.appid || '')), 'project.config.json 缺少合法的小游戏 AppID');
  check(Boolean(projectConfig.libVersion), 'project.config.json 缺少 libVersion');
  check(projectConfig.setting && projectConfig.setting.es6 === false, 'M0 关闭开发者工具 ES6 转译，避免干扰 BigInt 探针');

  if (rels.includes('game.js')) {
    const code = readFileSync(join(dist, 'game.js'), 'utf8');
    try {
      new vm.Script(code, { filename: 'dist/game.js' });
      notes.push('game.js 语法解析通过');
    } catch (error) {
      failures.push(`game.js 无法解析：${error.message}`);
    }
    for (const api of ['wx.request', 'wx.downloadFile', 'wx.uploadFile', 'wx.connectSocket']) {
      check(!code.includes(api), `M0 不应发起业务网络调用，但产物中出现了 ${api}`);
    }
    for (const marker of ['document.createElement', 'localStorage.getItem']) {
      check(!code.includes(marker), `产物疑似夹带浏览器页面实现：${marker}`);
    }
    // 微信开发者工具上传前语法检查曾拒绝未降级的 ??（ES2020）；构建目标是 ES2018 + BigInt，
    // 产物中不应残留这些新运算符，否则本机自动检查通过、到真机预览才报 invalid file。
    for (const [label, pattern] of [
      ['空值合并 ??', /\?\?/],
      // 压缩后三元表达式 `cond ? .26 : .42` 会写成 `cond?.26:.42`，不是可选链（后随数字）。
      ['可选链 ?.', /\?\.(?!\d)/],
      ['逻辑或赋值 ||=', /\|\|=/],
      ['逻辑与赋值 &&=', /&&=/],
    ]) {
      check(!pattern.test(code), `产物残留微信开发者工具不支持的新语法（${label}），请检查构建 target`);
    }
    notes.push(`game.js ${(Buffer.byteLength(code, 'utf8') / 1024).toFixed(1)} KB，语法解析、无业务网络调用检查通过`);
  }
  const fontBytes = files.filter((file) => file.endsWith('.woff2')).reduce((sum, file) => sum + statSync(file).size, 0);
  const totalBytes = files.reduce((sum, file) => sum + statSync(file).size, 0);
  notes.push(`产物共 ${files.length} 个文件，约 ${(totalBytes / 1024).toFixed(1)} KB（其中字体 ${(fontBytes / 1024).toFixed(1)} KB）`);
  // 自检体量预算远低于小游戏包体上限；M0 仅防止意外夹带。
  check(totalBytes < 4 * 1024 * 1024, '产物超过 4 MB 的 M0 预算，请排查是否夹带大文件');
}

if (failures.length) {
  console.error('[minigame] verify-dist FAILED');
  for (const item of failures) console.error(`  ✗ ${item}`);
  process.exit(1);
}
console.log('[minigame] verify-dist ok');
for (const item of notes) console.log(`  · ${item}`);
