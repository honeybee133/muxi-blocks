import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// 构建成单个离线 HTML：字体、脚本、样式全部内联，可直接双击打开。
export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  server: { host: '0.0.0.0', port: 4173, strictPort: true },
  preview: { host: '0.0.0.0', port: 4173, strictPort: true },
  build: {
    target: 'es2020',
    cssCodeSplit: false,
    assetsInlineLimit: 100000000,
    chunkSizeWarningLimit: 6000,
  },
});
