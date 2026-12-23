#!/usr/bin/env node
/**
 * Make It Clear (MIC) — Reproducible Standard Release Packager (`scripts/pack-releases.mjs`).
 *
 * Pure Node.js 20+ ESM — zero external dependencies.
 * Builds and audits all 4 standard release archives + SHA256SUMS.txt:
 *   1. Make-It-Clear-v<version>-source.zip
 *   2. MIC-Universal-macOS-v<version>.zip
 *   3. MIC-Universal-Windows-v<version>.zip
 *   4. MIC-Universal-All-v<version>.zip
 *   5. SHA256SUMS.txt
 *
 * Usage:
 *   node scripts/pack-releases.mjs
 *   node scripts/pack-releases.mjs --out-dir /path/to/output
 *   node scripts/pack-releases.mjs --skip-build --out-dir /path/to/output
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyRuntimeBundleIntegrity } from './lib/manifest.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const IGNORED_NAMES = new Set([
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
  'node_modules',
  '.git',
  'release-archives',
]);

const FORBIDDEN_PATH_SEGMENTS = [
  'node_modules',
  '.git',
  '测试用',
  'backups',
  'logs',
  'handshake.json',
  'install-manifest.json',
  '.DS_Store',
  'Thumbs.db',
];

// Release hygiene audit rules:
// - Blocks personal local paths, private test folders, secrets/private keys, and
//   exact private repository references (e.g. `Baylor11/chatgpt`), while allowing
//   legitimate public repository URLs under the same GitHub owner (e.g. `Baylor11/Make-It-Clear`).
export const FORBIDDEN_TEXT_PATTERNS = [
  { label: 'macOS personal user path', regex: /\/Users\/[a-zA-Z0-9._-]+\/(?:MarkHere|transfer|Desktop|Documents)/i },
  { label: 'Windows personal user path', regex: /[A-Z]:\\Users\\[a-zA-Z0-9._-]+\\(?:MarkHere|transfer|Desktop|Documents)/i },
  { label: 'personal test folder reference', regex: /测试用/ },
  {
    label: 'private repository reference (Baylor11/chatgpt)',
    regex: /(?:github\.com[:/]|^|[\s"'`(\[])Baylor11\/chatgpt(?:\.git)?(?=$|[\s"'`)\]/?#])/i,
  },
  { label: 'embedded PEM private key', regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/ },
  { label: 'GitHub personal access token', regex: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/ },
  { label: 'OpenAI-style secret key', regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/ },
];

const TEXT_AUDIT_EXTS = new Set([
  '.md',
  '.txt',
  '.json',
  '.mjs',
  '.cjs',
  '.js',
  '.ts',
  '.tsx',
  '.mts',
  '.yml',
  '.yaml',
  '.css',
  '.svg',
]);

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function copyFiltered(src, dst, filterFn = null) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      if (IGNORED_NAMES.has(entry.name)) continue;
      if (entry.name.endsWith('.log') || entry.name.endsWith('.bak')) continue;
      const childSrc = path.join(src, entry.name);
      const childDst = path.join(dst, entry.name);
      if (filterFn && !filterFn(childSrc, entry)) continue;
      copyFiltered(childSrc, childDst, filterFn);
    }
  } else if (stat.isFile()) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

function walkFiles(dir, relBase = '') {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(abs, rel));
    } else if (entry.isFile()) {
      results.push({ rel, abs });
    }
  }
  return results;
}

export function auditStagedTree(stageRoot, archiveName) {
  const files = walkFiles(stageRoot);
  const violations = [];

  for (const { rel, abs } of files) {
    const parts = rel.split('/');
    for (const bad of FORBIDDEN_PATH_SEGMENTS) {
      if (parts.includes(bad)) {
        violations.push(`[${archiveName}] Forbidden path segment "${bad}" in ${rel}`);
      }
    }
    if (rel.endsWith('.bak') || rel.endsWith('.log')) {
      violations.push(`[${archiveName}] Forbidden log/backup file: ${rel}`);
    }

    const ext = path.extname(rel).toLowerCase();
    // Skip auditing this packager script's own regex definitions
    if (rel.endsWith('scripts/pack-releases.mjs')) continue;
    if (TEXT_AUDIT_EXTS.has(ext)) {
      const content = fs.readFileSync(abs, 'utf8');
      for (const rule of FORBIDDEN_TEXT_PATTERNS) {
        if (rule.regex.test(content)) {
          violations.push(`[${archiveName}] Forbidden content (${rule.label}) in ${rel}`);
        }
      }
    }
  }

  if (violations.length > 0) {
    throw new Error(`Hygiene audit FAILED for ${archiveName}:\n  - ${violations.join('\n  - ')}`);
  }

  return files.length;
}

function createZipFromStage(stageParentDir, topFolderName, outputZipPath) {
  if (fs.existsSync(outputZipPath)) {
    fs.unlinkSync(outputZipPath);
  }
  fs.mkdirSync(path.dirname(outputZipPath), { recursive: true });

  if (process.platform === 'win32') {
    const srcFolder = path.join(stageParentDir, topFolderName);
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `Compress-Archive -LiteralPath '${srcFolder.replace(/'/g, "''")}' -DestinationPath '${outputZipPath.replace(/'/g, "''")}' -Force`,
      ],
      { stdio: 'inherit' }
    );
  } else {
    execFileSync('zip', ['-r', '-q', '-X', outputZipPath, topFolderName], {
      cwd: stageParentDir,
      stdio: 'inherit',
    });
  }
}

function stageSourcePackage(stageRoot, repoRoot = REPO_ROOT) {
  const rootFiles = [
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'tsconfig.app.json',
    'tsconfig.node.json',
    'tsconfig.mcp.json',
    'vite.config.ts',
    'index.html',
    '.gitignore',
    '.gitattributes',
    'LICENSE',
    'THIRD-PARTY-NOTICES.txt',
    'README.md',
    'README_EN.md',
    'INSTALL-FOR-AI.md',
    'AGENT-RULES.md',
    'CHANGELOG.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
    'install.mjs',
    'install.d.mts',
    'uninstall.mjs',
    'uninstall.d.mts',
    'doctor.mjs',
    'doctor.d.mts',
    'smoke.mjs',
    'smoke.d.mts',
    'install-mac.mjs',
    'install-win.mjs',
    'uninstall-mac.mjs',
    'uninstall-win.mjs',
  ];

  const rootDirs = [
    'src',
    'public',
    'assets',
    'skills',
    'adapters',
    'scripts',
    'tests',
    'docs',
    '.github',
  ];

  for (const file of rootFiles) {
    const src = path.join(repoRoot, file);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing required source file: ${file}`);
    }
    copyFiltered(src, path.join(stageRoot, file));
  }

  for (const dir of rootDirs) {
    const src = path.join(repoRoot, dir);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing required source directory: ${dir}`);
    }
    copyFiltered(src, path.join(stageRoot, dir));
  }
}

function stageUniversalPackage(stageRoot, platformVariant, repoRoot = REPO_ROOT) {
  const mcpBundleSrc = path.join(repoRoot, 'release', 'make-it-clear');
  const standaloneHtmlSrc = path.join(
    repoRoot,
    'dist-standalone',
    'Make-It-Clear-Offline.html'
  );

  verifyRuntimeBundleIntegrity(mcpBundleSrc);
  if (!fs.existsSync(standaloneHtmlSrc)) {
    throw new Error(
      `Standalone offline web build missing at ${standaloneHtmlSrc}. Run "npm run build" first.`
    );
  }

  // 1. Prebuilt MCP runtime bundle
  copyFiltered(mcpBundleSrc, path.join(stageRoot, 'make-it-clear'));

  // 2. Standalone single-file offline Web edition (double-click ready via file://, zero Node/server)
  const webOutDir = path.join(stageRoot, 'web');
  fs.mkdirSync(webOutDir, { recursive: true });
  fs.copyFileSync(standaloneHtmlSrc, path.join(webOutDir, 'Make-It-Clear-Offline.html'));
  // Also provide web/index.html as the same self-contained offline build so double-clicking either works cleanly
  fs.copyFileSync(standaloneHtmlSrc, path.join(webOutDir, 'index.html'));

  // 3. Zero-dependency Node.js 20+ adapters & installer libraries (.mjs only)
  copyFiltered(
    path.join(repoRoot, 'adapters'),
    path.join(stageRoot, 'adapters'),
    (_srcPath, entry) => entry.isDirectory() || entry.name.endsWith('.mjs')
  );
  copyFiltered(
    path.join(repoRoot, 'scripts', 'lib'),
    path.join(stageRoot, 'scripts', 'lib'),
    (_srcPath, entry) => entry.isDirectory() || entry.name.endsWith('.mjs')
  );

  // 4. Unified & platform-appropriate CLI entrypoints
  const cliFiles = ['install.mjs', 'uninstall.mjs', 'doctor.mjs', 'smoke.mjs'];
  if (platformVariant === 'macos' || platformVariant === 'all') {
    cliFiles.push('install-mac.mjs', 'uninstall-mac.mjs');
  }
  if (platformVariant === 'windows' || platformVariant === 'all') {
    cliFiles.push('install-win.mjs', 'uninstall-win.mjs');
  }

  for (const file of cliFiles) {
    copyFiltered(path.join(repoRoot, file), path.join(stageRoot, file));
  }

  // 5. Documentation, brand assets, & legal notices (zero broken relative links inside release archives)
  const docFiles = [
    'README.md',
    'README_EN.md',
    'INSTALL-FOR-AI.md',
    'AGENT-RULES.md',
    'CHANGELOG.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
    'LICENSE',
    'THIRD-PARTY-NOTICES.txt',
  ];
  for (const file of docFiles) {
    copyFiltered(path.join(repoRoot, file), path.join(stageRoot, file));
  }
  copyFiltered(path.join(repoRoot, 'assets'), path.join(stageRoot, 'assets'));
  copyFiltered(path.join(repoRoot, 'docs'), path.join(stageRoot, 'docs'));
}

function parseArgs(argv) {
  const args = {
    outDir: path.join(REPO_ROOT, 'release-archives'),
    repoRoot: REPO_ROOT,
    skipBuild: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--out-dir') args.outDir = path.resolve(argv[++i]);
    else if (token === '--repo-root') args.repoRoot = path.resolve(argv[++i]);
    else if (token === '--skip-build') args.skipBuild = true;
  }
  return args;
}

export function packReleases({
  outDir = path.join(REPO_ROOT, 'release-archives'),
  repoRoot = REPO_ROOT,
  skipBuild = false,
  quiet = false,
} = {}) {
  const resolvedRepoRoot = path.resolve(repoRoot);
  const resolvedOutDir = path.resolve(outDir);
  const pkg = JSON.parse(fs.readFileSync(path.join(resolvedRepoRoot, 'package.json'), 'utf8'));
  const version = pkg.version;

  if (!skipBuild) {
    const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    execFileSync(npmBin, ['run', 'build'], { cwd: resolvedRepoRoot, stdio: quiet ? 'pipe' : 'inherit' });
  }

  fs.mkdirSync(resolvedOutDir, { recursive: true });

  const tmpStage = fs.mkdtempSync(path.join(os.tmpdir(), 'mic-pack-'));
  const outputs = [];

  try {
    const specs = [
      {
        zipName: `Make-It-Clear-v${version}-source.zip`,
        topFolder: `Make-It-Clear-v${version}-source`,
        stageFn: (dir) => stageSourcePackage(dir, resolvedRepoRoot),
      },
      {
        zipName: `MIC-Universal-macOS-v${version}.zip`,
        topFolder: `MIC-Universal-macOS-v${version}`,
        stageFn: (dir) => stageUniversalPackage(dir, 'macos', resolvedRepoRoot),
      },
      {
        zipName: `MIC-Universal-Windows-v${version}.zip`,
        topFolder: `MIC-Universal-Windows-v${version}`,
        stageFn: (dir) => stageUniversalPackage(dir, 'windows', resolvedRepoRoot),
      },
      {
        zipName: `MIC-Universal-All-v${version}.zip`,
        topFolder: `MIC-Universal-All-v${version}`,
        stageFn: (dir) => stageUniversalPackage(dir, 'all', resolvedRepoRoot),
      },
    ];

    for (const spec of specs) {
      const stageDir = path.join(tmpStage, spec.topFolder);
      fs.mkdirSync(stageDir, { recursive: true });
      spec.stageFn(stageDir);

      const fileCount = auditStagedTree(stageDir, spec.zipName);
      const outZip = path.join(resolvedOutDir, spec.zipName);
      createZipFromStage(tmpStage, spec.topFolder, outZip);

      const sizeBytes = fs.statSync(outZip).size;
      const sha256 = sha256File(outZip);
      outputs.push({ zipName: spec.zipName, outZip, fileCount, sizeBytes, sha256 });
    }

    const shaLines = outputs.map((o) => `${o.sha256}  ${o.zipName}`).join('\n') + '\n';
    const shaFilePath = path.join(resolvedOutDir, 'SHA256SUMS.txt');
    fs.writeFileSync(shaFilePath, shaLines, 'utf8');

    if (!quiet) {
      console.log(`\nSuccessfully packaged Make It Clear v${version} into ${resolvedOutDir}:`);
      for (const o of outputs) {
        console.log(
          `  - ${o.zipName} (${(o.sizeBytes / 1024).toFixed(1)} KiB, ${o.fileCount} files, sha256=${o.sha256.slice(0, 16)}...)`
        );
      }
      console.log(`  - SHA256SUMS.txt (${outputs.length} entries)`);
    }

    return { version, outDir: resolvedOutDir, outputs, shaFilePath };
  } finally {
    fs.rmSync(tmpStage, { recursive: true, force: true });
  }
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync.native(path.resolve(process.argv[1])) === fs.realpathSync.native(__filename);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const args = parseArgs(process.argv.slice(2));
  packReleases(args);
}
