import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
process.chdir(rootDir);

const pkgJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = pkgJson.version;

const releasePluginDir = path.join(rootDir, 'release', 'make-it-clear');
const distDir = path.join(releasePluginDir, 'dist');
const assetsSrcDir = path.join(rootDir, 'assets');
const releaseAssetsDir = path.join(releasePluginDir, 'assets');
const releaseSkillsDir = path.join(releasePluginDir, 'skills', 'make-it-clear');

fs.rmSync(releasePluginDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });
fs.mkdirSync(assetsSrcDir, { recursive: true });
fs.mkdirSync(releaseAssetsDir, { recursive: true });
fs.mkdirSync(releaseSkillsDir, { recursive: true });

// 1. Bundle the MCP App React view into a single self-contained HTML document
const viewResult = await esbuild.build({
  metafile: true,
  entryPoints: [path.join(rootDir, 'src/mcp/view/main.tsx')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  jsx: 'automatic',
  write: false,
  define: {
    'process.env.NODE_ENV': '"production"',
  },
});

const jsCode = viewResult.outputFiles[0].text;
const cssCode = fs.readFileSync(path.join(rootDir, 'src/mcp/view/styles.css'), 'utf8');
const safeJs = jsCode.replace(/<\/script>/gi, '<\\/script>');

const appHtml = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Make It Clear</title>
  <style>${cssCode}</style>
</head>
<body>
  <div id="root"></div>
  <script>${safeJs}</script>
</body>
</html>
`;

const appHtmlPath = path.join(distDir, 'app.html');
fs.writeFileSync(appHtmlPath, appHtml, 'utf8');

// 2. Bundle the stdio MCP server into a standalone Node 20 ESM file
const serverOutPath = path.join(distDir, 'server.mjs');
const serverBuild = await esbuild.build({
  metafile: true,
  entryPoints: [path.join(rootDir, 'src/mcp/server.ts')],
  outfile: serverOutPath,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: ['node20'],
  banner: {
    js: `import { createRequire as __micCreateRequire } from 'node:module';\nconst require = __micCreateRequire(import.meta.url);`,
  },
});

// 3. Generate deterministic 1200x800 three-blue-bars sample PNG into assets/
const { generateThreeBlueBarsPng } = await import('../src/mcp/imageUtils.ts').catch(async () => {
  const tmpRes = await esbuild.build({
    entryPoints: [path.join(rootDir, 'src/mcp/imageUtils.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const tmpFile = path.join(distDir, '.imageUtils.tmp.mjs');
  fs.writeFileSync(tmpFile, tmpRes.outputFiles[0].text, 'utf8');
  const mod = await import(pathToFileURL(tmpFile).href);
  fs.unlinkSync(tmpFile);
  return mod;
});

const sampleBuf = generateThreeBlueBarsPng();
fs.writeFileSync(path.join(assetsSrcDir, 'sample-three-bars.png'), sampleBuf);
fs.copyFileSync(path.join(assetsSrcDir, 'logo.svg'), path.join(releaseAssetsDir, 'logo.svg'));
fs.copyFileSync(
  path.join(assetsSrcDir, 'sample-three-bars.png'),
  path.join(releaseAssetsDir, 'sample-three-bars.png')
);

// 4. Collect third-party redistribution notices into root AND runtime dist
const used = new Map();
for (const input of [
  ...Object.keys(viewResult.metafile.inputs),
  ...Object.keys(serverBuild.metafile.inputs),
]) {
  if (!input.includes('node_modules/')) continue;
  let dir = path.dirname(path.resolve(input));
  while (dir !== path.dirname(dir)) {
    const pkg = path.join(dir, 'package.json');
    if (fs.existsSync(pkg)) {
      const info = JSON.parse(fs.readFileSync(pkg, 'utf8'));
      const licenseFile = fs
        .readdirSync(dir)
        .find((n) => /^licen[cs]e(?:\..*)?$/i.test(n));
      if (info.name && info.version && licenseFile) {
        used.set(
          `${info.name}@${info.version}`,
          fs.readFileSync(path.join(dir, licenseFile), 'utf8')
        );
        break;
      }
    }
    dir = path.dirname(dir);
  }
}

const noticesText = [...used]
  .sort()
  .map(([name, value]) => `### ${name}\n${value}`)
  .join('\n\n');

fs.writeFileSync(path.join(distDir, 'THIRD-PARTY-NOTICES.txt'), noticesText, 'utf8');
fs.writeFileSync(path.join(rootDir, 'THIRD-PARTY-NOTICES.txt'), noticesText, 'utf8');

// 5. Write native plugin metadata, skill, LICENSE, and runtime integrity manifest
const pluginJson = {
  name: 'make-it-clear',
  displayName: 'Make It Clear',
  version,
  description:
    'Visual image annotation for AI agents: pin locations, draw rectangle/circle scopes, speak or type edit notes, and return structured pixel & normalized coordinates.',
  logo: 'assets/logo.svg',
  suggestedPrompts: [
    '用 MIC 打开三根蓝柱的测试图。等我批注后，告诉我刚才点了哪里、写了什么。',
    '用 Make It Clear 打开刚生成的图片让我批注修改意见',
    '读取我刚才提交的 Make It Clear 批注',
  ],
};

const mcpConfigJson = {
  mcpServers: {
    mic: {
      command: 'node',
      args: ['${PLUGIN_ROOT}/dist/server.mjs', '--data-dir', '${PLUGIN_DATA}'],
    },
  },
};

fs.writeFileSync(
  path.join(releasePluginDir, 'plugin.json'),
  `${JSON.stringify(pluginJson, null, 2)}\n`,
  'utf8'
);
fs.writeFileSync(
  path.join(releasePluginDir, 'mcp_config.json'),
  `${JSON.stringify(mcpConfigJson, null, 2)}\n`,
  'utf8'
);
fs.copyFileSync(
  path.join(rootDir, 'skills', 'make-it-clear', 'SKILL.md'),
  path.join(releaseSkillsDir, 'SKILL.md')
);
fs.copyFileSync(path.join(rootDir, 'LICENSE'), path.join(releasePluginDir, 'LICENSE'));

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

const runtimeVersionManifest = {
  name: 'make-it-clear',
  version,
  builtAt: new Date().toISOString(),
  files: {
    'dist/server.mjs': sha256File(serverOutPath),
    'dist/app.html': sha256File(appHtmlPath),
    'dist/THIRD-PARTY-NOTICES.txt': sha256File(path.join(distDir, 'THIRD-PARTY-NOTICES.txt')),
    'assets/logo.svg': sha256File(path.join(releaseAssetsDir, 'logo.svg')),
    'assets/sample-three-bars.png': sha256File(path.join(releaseAssetsDir, 'sample-three-bars.png')),
    'skills/make-it-clear/SKILL.md': sha256File(path.join(releaseSkillsDir, 'SKILL.md')),
    'plugin.json': sha256File(path.join(releasePluginDir, 'plugin.json')),
    'mcp_config.json': sha256File(path.join(releasePluginDir, 'mcp_config.json')),
    LICENSE: sha256File(path.join(releasePluginDir, 'LICENSE')),
  },
};

fs.writeFileSync(
  path.join(releasePluginDir, 'version.json'),
  `${JSON.stringify(runtimeVersionManifest, null, 2)}\n`,
  'utf8'
);

const htmlBytes = Buffer.byteLength(appHtml, 'utf8');
const serverBytes = fs.statSync(serverOutPath).size;
console.log(
  `Built Make It Clear MCP runtime v${version}:\n` +
    `  - release/make-it-clear/dist/app.html: ${(htmlBytes / 1024).toFixed(1)} KiB\n` +
    `  - release/make-it-clear/dist/server.mjs: ${(serverBytes / 1024).toFixed(1)} KiB\n` +
    `  - THIRD-PARTY-NOTICES.txt: ${used.size} notices\n` +
    `  - assets/sample-three-bars.png: ${(sampleBuf.length / 1024).toFixed(1)} KiB`
);
