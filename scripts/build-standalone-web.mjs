/**
 * Make It Clear (MIC) — Single-File Standalone Offline Web Builder.
 *
 * Produces `dist-standalone/Make-It-Clear-Offline.html`:
 * - Bundles React + Tailwind CSS + all UI assets (including built-in sample image & favicon)
 *   into ONE self-contained HTML file using classic IIFE `<script>` (NO `<script type="module">`,
 *   NO external CSS/JS/font links, NO `crossorigin` module requests).
 * - Opens cleanly via direct double-click (`file://`) in macOS & Windows browsers without
 *   Node.js, without a local HTTP server, and without internet access.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { build as viteBuild } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'dist-standalone');
const outHtmlPath = path.join(outDir, 'Make-It-Clear-Offline.html');

export async function buildStandaloneOfflineWeb() {
  const faviconPath = path.join(rootDir, 'public', 'favicon.svg');
  const faviconDataUri = fs.existsSync(faviconPath)
    ? `data:image/svg+xml;base64,${fs.readFileSync(faviconPath).toString('base64')}`
    : '';

  const buildOutput = await viteBuild({
    root: rootDir,
    configFile: false,
    logLevel: 'silent',
    base: './',
    plugins: [react(), tailwindcss()],
    define: {
      'process.env.NODE_ENV': '"production"',
    },
    build: {
      write: false,
      outDir,
      emptyOutDir: false,
      sourcemap: false,
      cssCodeSplit: false,
      assetsInlineLimit: 100 * 1024 * 1024,
      target: ['es2020'],
      rollupOptions: {
        input: path.join(rootDir, 'src', 'main.tsx'),
        output: {
          format: 'iife',
          name: 'MakeItClearStandalone',
          inlineDynamicImports: true,
          entryFileNames: 'bundle.js',
          assetFileNames: 'asset-[name][extname]',
        },
      },
    },
  });

  const outputs = Array.isArray(buildOutput) ? buildOutput : [buildOutput];
  const jsParts = [];
  const cssParts = [];

  for (const res of outputs) {
    if (!res || !('output' in res) || !Array.isArray(res.output)) continue;
    for (const chunk of res.output) {
      if (chunk.type === 'chunk') {
        jsParts.push(chunk.code);
      } else if (chunk.type === 'asset' && chunk.fileName.endsWith('.css')) {
        cssParts.push(typeof chunk.source === 'string' ? chunk.source : Buffer.from(chunk.source).toString('utf8'));
      }
    }
  }

  if (jsParts.length === 0 || cssParts.length === 0) {
    throw new Error(
      `Standalone web build produced incomplete output (js chunks=${jsParts.length}, css assets=${cssParts.length}).`
    );
  }

  const inlineCss = cssParts.join('\n').replace(/<\/style>/gi, '<\\/style>');
  const inlineJs = jsParts.join('\n').replace(/<\/script>/gi, '<\\/script>');

  const html = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    ${faviconDataUri ? `<link rel="icon" type="image/svg+xml" href="${faviconDataUri}" />` : ''}
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta
      name="description"
      content="Make It Clear — 点出位置，说清修改。纯本地单文件离线图片编号批注、关联框选与结构化修改意见生成工具。"
    />
    <title>Make It Clear (Offline)</title>
    <style>${inlineCss}</style>
  </head>
  <body class="bg-slate-50 text-slate-900 antialiased selection:bg-blue-100 selection:text-blue-900">
    <div id="root"></div>
    <script>${inlineJs}</script>
  </body>
</html>
`;

  // Self-verify zero external module/script/stylesheet dependencies for file:// compatibility
  if (/<script[^>]+type=["']module["']/i.test(html)) {
    throw new Error('Standalone offline HTML must not contain <script type="module">.');
  }
  if (/<script[^>]+src=/i.test(html) || /<link[^>]+rel=["']stylesheet["']/i.test(html)) {
    throw new Error('Standalone offline HTML must not reference external scripts or stylesheets.');
  }

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outHtmlPath, html, 'utf8');

  const sizeBytes = Buffer.byteLength(html, 'utf8');
  console.log(
    `Built Make It Clear standalone offline web edition:\n  - dist-standalone/Make-It-Clear-Offline.html: ${(sizeBytes / 1024).toFixed(1)} KiB (file:// double-click ready)`
  );

  return { outHtmlPath, sizeBytes };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return (
      fs.realpathSync.native(path.resolve(process.argv[1])) ===
      fs.realpathSync.native(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isMainModule()) {
  await buildStandaloneOfflineWeb();
}
