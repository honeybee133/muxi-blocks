/**
 * M0 构建：把共享纯规则内核与小游戏外壳打成单文件 game.js，并生成可直接导入
 * 微信开发者工具的 minigame/dist。dist 与本机 AppID 配置都不提交。
 */
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const production = process.argv.includes('--production');
const appIdPattern = /^wx[0-9a-f]{16}$/i;

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function resolveAppId() {
  const fromEnv = (process.env.WX_MINIGAME_APPID || '').trim();
  if (fromEnv) return fromEnv;
  const privateConfig = join(root, 'project.private.config.json');
  if (existsSync(privateConfig)) {
    const fromFile = String(readJson(privateConfig).appid || '').trim();
    if (fromFile) return fromFile;
  }
  throw new Error(
    '缺少小游戏 AppID：请设置环境变量 WX_MINIGAME_APPID，或在 minigame/project.private.config.json 写入 {"appid":"wx..."}。',
  );
}

const appId = resolveAppId();
if (!appIdPattern.test(appId)) {
  throw new Error(`AppID 格式不正确：需要 wx + 16 位十六进制。当前值：${appId}`);
}

// dist 是构建产物目录，重建前清空内容，避免旧文件混入代码包。
// 保留 dist 目录本身：微信开发者工具导入该目录后会持有目录句柄，Windows 上无法删除被占用的目录。
mkdirSync(dist, { recursive: true });
for (const entry of readdirSync(dist)) rmSync(join(dist, entry), { recursive: true, force: true });
mkdirSync(join(dist, 'assets', 'fonts'), { recursive: true });

const result = await build({
  entryPoints: [join(root, 'src', 'main.js')],
  outfile: join(dist, 'game.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  // 微信开发者工具的上传前语法检查比 V8 更保守：关闭 ?? / ?. / 逻辑赋值等
  // 新语法的原样输出，统一降级到 ES2018；仅保留共享内核必需的 BigInt 字面量。
  target: ['es2018'],
  supported: { bigint: true },
  define: { __MUXI_DEV__: production ? 'false' : 'true' },
  charset: 'utf8',
  minify: production,
  legalComments: 'none',
  treeShaking: true,
  sourcemap: false,
  logLevel: 'silent',
  metafile: true,
});

const fontDir = join(root, '..', 'game', 'src', 'assets', 'fonts');
for (const name of ['fredoka-600.woff2', 'fredoka-700.woff2', 'Fredoka-OFL.txt']) {
  cpSync(join(fontDir, name), join(dist, 'assets', 'fonts', name));
}
cpSync(join(root, 'game.json'), join(dist, 'game.json'));

const projectConfig = {
  description: '木息方块 · 微信小游戏 0.8.0（同步 App/APK v1.9.0：经典与闯关、慢结束节奏、教学、五木色）',
  packOptions: { ignore: [], include: [] },
  setting: {
    urlCheck: true,
    es6: false,
    enhance: false,
    postcss: false,
    minified: false,
    newFeature: false,
    autoAudits: false,
    uploadWithSourceMap: false,
    compileHotReLoad: false,
    lazyloadPlaceholderEnable: false,
    preloadBackgroundData: false,
    useMultiFrameRuntime: true,
    useApiHook: true,
    useApiHostProcess: true,
    coverView: false,
    nodeModules: false,
    enableEngineNative: false,
    useIsolateContext: true,
    packNpmManually: false,
    packNpmRelationList: [],
    babelSetting: { ignore: [], disablePlugins: [], outputPath: '' },
  },
  compileType: 'game',
  libVersion: 'latest',
  appid: appId,
  projectname: 'muxi-blocks-minigame-m0',
  simulatorType: 'wechat',
  simulatorPluginLibVersion: {},
  condition: {},
};
writeFileSync(join(dist, 'project.config.json'), `${JSON.stringify(projectConfig, null, 2)}\n`, 'utf8');

const outputs = Object.keys(result.metafile.outputs);
const inputCount = Object.keys(result.metafile.inputs).length;
const gameJsBytes = statSync(join(dist, 'game.js')).size;
const mode = production ? 'production' : 'development';
console.log(`[minigame] build ok (${mode})`);
console.log(`  entry inputs: ${inputCount} modules, bundle output: ${(gameJsBytes / 1024).toFixed(1)} KB`);
console.log(`  appid: ${appId.slice(0, 6)}…${appId.slice(-4)} (已写入 dist/project.config.json)`);
console.log(`  dist: ${dist}`);
if (outputs.length !== 1) console.warn(`[minigame] 警告：期望单一 game.js 输出，实际 ${outputs.length} 个 JS 输出。`);
