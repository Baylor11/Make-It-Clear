import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { executeInstall } from '../install.mjs';
import { ConfigSafetyError } from '../scripts/lib/configFormats.mjs';
import {
  REQUIRED_RUNTIME_BUNDLE_FILES,
  verifyRuntimeBundleIntegrity,
} from '../scripts/lib/manifest.mjs';
// @ts-expect-error ESM script without ambient .d.mts
import { auditStagedTree, packReleases } from '../scripts/pack-releases.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const releaseBundleDir = path.join(repoRoot, 'release', 'make-it-clear');

function copyDir(src: string, dst: string): void {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'release-archives') {
      continue;
    }
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDir(s, d);
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d);
    }
  }
}

function expectSafetyErrorCode(fn: () => unknown, expectedCode: string): void {
  let caught: unknown = null;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(ConfigSafetyError);
  expect((caught as ConfigSafetyError).code).toBe(expectedCode);
}

describe('Make It Clear v0.6.0-beta.2 — Bundle Integrity & Release Audit', () => {
  let sandboxRoot: string;

  beforeEach(() => {
    sandboxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mic-integrity-audit-'));
  });

  afterEach(() => {
    fs.rmSync(sandboxRoot, { recursive: true, force: true });
  });

  it('rejects missing, empty, corrupt, incomplete, or tampered version.json BEFORE touching client configs', () => {
    const validClone = () => {
      const dst = path.join(sandboxRoot, `bundle-${Math.random().toString(16).slice(2, 8)}`);
      copyDir(releaseBundleDir, dst);
      return dst;
    };

    // Sanity: real built bundle passes
    const okResult = verifyRuntimeBundleIntegrity(releaseBundleDir);
    expect(okResult.version).toBe('0.6.0-beta.3');

    // 1. Missing version.json
    const missingManifestDir = validClone();
    fs.unlinkSync(path.join(missingManifestDir, 'version.json'));
    expectSafetyErrorCode(
      () => verifyRuntimeBundleIntegrity(missingManifestDir),
      'RUNTIME_VERSION_MISSING'
    );

    // Verify full installer stops BEFORE writing user config when version.json is missing
    const fakePkgRoot = path.join(sandboxRoot, 'pkg-no-version');
    copyDir(missingManifestDir, path.join(fakePkgRoot, 'make-it-clear'));
    const homeDir = path.join(sandboxRoot, 'home-guard');
    const claudeDir = path.join(homeDir, 'Library', 'Application Support', 'Claude');
    fs.mkdirSync(claudeDir, { recursive: true });
    const claudeCfg = path.join(claudeDir, 'claude_desktop_config.json');
    const originalCfg = JSON.stringify({ mcpServers: { existing: { command: 'node', args: ['a.js'] } } }, null, 2);
    fs.writeFileSync(claudeCfg, originalCfg, 'utf8');

    expectSafetyErrorCode(
      () =>
        executeInstall({
          client: 'claude-desktop',
          packageRoot: fakePkgRoot,
          platform: 'darwin',
          homeDir,
          micHome: path.join(sandboxRoot, 'mic-home-guard'),
        }),
      'RUNTIME_VERSION_MISSING'
    );
    expect(fs.readFileSync(claudeCfg, 'utf8')).toBe(originalCfg);

    // 2. Corrupt version.json
    const corruptDir = validClone();
    fs.writeFileSync(path.join(corruptDir, 'version.json'), '{not-valid-json', 'utf8');
    expectSafetyErrorCode(
      () => verifyRuntimeBundleIntegrity(corruptDir),
      'RUNTIME_VERSION_CORRUPT'
    );

    // 3. Empty files manifest
    const emptyFilesDir = validClone();
    fs.writeFileSync(
      path.join(emptyFilesDir, 'version.json'),
      JSON.stringify({ name: 'make-it-clear', version: '0.6.0-beta.3', files: {} }),
      'utf8'
    );
    expectSafetyErrorCode(
      () => verifyRuntimeBundleIntegrity(emptyFilesDir),
      'RUNTIME_VERSION_INVALID'
    );

    // 4. Missing required entry in version.json
    const incompleteDir = validClone();
    const parsed = JSON.parse(fs.readFileSync(path.join(incompleteDir, 'version.json'), 'utf8'));
    delete parsed.files[REQUIRED_RUNTIME_BUNDLE_FILES[0]];
    fs.writeFileSync(path.join(incompleteDir, 'version.json'), JSON.stringify(parsed, null, 2), 'utf8');
    expectSafetyErrorCode(
      () => verifyRuntimeBundleIntegrity(incompleteDir),
      'RUNTIME_VERSION_INCOMPLETE'
    );

    // 5. Invalid SHA-256 format or path traversal
    const badShaDir = validClone();
    const badShaParsed = JSON.parse(fs.readFileSync(path.join(badShaDir, 'version.json'), 'utf8'));
    badShaParsed.files['dist/server.mjs'] = 'not-a-sha256';
    fs.writeFileSync(path.join(badShaDir, 'version.json'), JSON.stringify(badShaParsed, null, 2), 'utf8');
    expectSafetyErrorCode(
      () => verifyRuntimeBundleIntegrity(badShaDir),
      'RUNTIME_VERSION_INVALID'
    );

    const traversalDir = validClone();
    const travParsed = JSON.parse(fs.readFileSync(path.join(traversalDir, 'version.json'), 'utf8'));
    travParsed.files['../outside.txt'] = 'a'.repeat(64);
    fs.writeFileSync(path.join(traversalDir, 'version.json'), JSON.stringify(travParsed, null, 2), 'utf8');
    expectSafetyErrorCode(
      () => verifyRuntimeBundleIntegrity(traversalDir),
      'RUNTIME_VERSION_INVALID'
    );

    // 6. Missing runtime file listed in version.json
    const missingFileDir = validClone();
    fs.unlinkSync(path.join(missingFileDir, 'dist', 'app.html'));
    expectSafetyErrorCode(
      () => verifyRuntimeBundleIntegrity(missingFileDir),
      'RUNTIME_FILE_MISSING'
    );

    // 7. Tampered runtime file
    const tamperedDir = validClone();
    fs.appendFileSync(path.join(tamperedDir, 'dist', 'server.mjs'), '\n// tampered\n', 'utf8');
    expectSafetyErrorCode(
      () => verifyRuntimeBundleIntegrity(tamperedDir),
      'RUNTIME_CHECKSUM_MISMATCH'
    );
  });

  it('allows public GitHub repo owner URLs while still blocking private repo refs, personal paths, and secrets', () => {
    const publicOwner = 'Baylor' + '11';
    const privateRepo = `${publicOwner}/chat` + 'gpt';
    const personalPath = '/' + 'Users/tester/Mark' + 'Here/foo';
    const testFolderRef = '测试' + '用';
    const fakeToken = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';

    // 1. Public repo URL under the same owner must PASS
    const okStage = path.join(sandboxRoot, 'stage-public-ok');
    fs.mkdirSync(okStage, { recursive: true });
    fs.writeFileSync(
      path.join(okStage, 'README.md'),
      `Public repository: https://github.com/${publicOwner}/Make-It-Clear\n`,
      'utf8'
    );
    expect(auditStagedTree(okStage, 'public-ok.zip')).toBe(1);

    // 2. Private repo reference must FAIL
    const privateStage = path.join(sandboxRoot, 'stage-private-fail');
    fs.mkdirSync(privateStage, { recursive: true });
    fs.writeFileSync(
      path.join(privateStage, 'README.md'),
      `Leaked private link: https://github.com/${privateRepo}\n`,
      'utf8'
    );
    expect(() => auditStagedTree(privateStage, 'private-fail.zip')).toThrow(/private repository reference/i);

    // 3. Personal path must FAIL
    const personalStage = path.join(sandboxRoot, 'stage-personal-fail');
    fs.mkdirSync(personalStage, { recursive: true });
    fs.writeFileSync(path.join(personalStage, 'notes.md'), `Path: ${personalPath}\n`, 'utf8');
    expect(() => auditStagedTree(personalStage, 'personal-fail.zip')).toThrow(/macOS personal user path/i);

    // 4. Personal test folder ref must FAIL
    const testFolderStage = path.join(sandboxRoot, 'stage-testfolder-fail');
    fs.mkdirSync(testFolderStage, { recursive: true });
    fs.writeFileSync(path.join(testFolderStage, 'notes.md'), `Dir: ${testFolderRef}\n`, 'utf8');
    expect(() => auditStagedTree(testFolderStage, 'testfolder-fail.zip')).toThrow(/personal test folder/i);

    // 5. Embedded secret token must FAIL
    const secretStage = path.join(sandboxRoot, 'stage-secret-fail');
    fs.mkdirSync(secretStage, { recursive: true });
    fs.writeFileSync(path.join(secretStage, 'config.json'), JSON.stringify({ token: fakeToken }), 'utf8');
    expect(() => auditStagedTree(secretStage, 'secret-fail.zip')).toThrow(/GitHub personal access token/i);
  });

  it('packs all 4 release archives cleanly when simulated public GitHub owner URL is configured', async () => {
    const publicOwner = 'Baylor' + '11';
    const simRepo = path.join(sandboxRoot, 'sim-public-repo');
    copyDir(repoRoot, simRepo);

    // Replace <OWNER> placeholder with simulated public GitHub owner in key repo files
    for (const rel of ['package.json', 'README.md', 'README_EN.md', 'INSTALL-FOR-AI.md']) {
      const target = path.join(simRepo, rel);
      const text = fs.readFileSync(target, 'utf8').replaceAll('<OWNER>', publicOwner);
      fs.writeFileSync(target, text, 'utf8');
    }

    const outDir = path.join(sandboxRoot, 'sim-release-out');
    const result = packReleases({
      repoRoot: simRepo,
      outDir,
      skipBuild: true,
      quiet: true,
    });

    expect(result.version).toBe('0.6.0-beta.3');
    expect(result.outputs).toHaveLength(4);
    expect(fs.existsSync(path.join(outDir, 'SHA256SUMS.txt'))).toBe(true);
    for (const item of result.outputs) {
      expect(fs.existsSync(item.outZip)).toBe(true);
      expect(item.sizeBytes).toBeGreaterThan(1024);
    }

    // Verify ZERO broken relative links in README.md / README_EN.md / INSTALL-FOR-AI.md inside universal archive
    const allZip = path.join(outDir, 'MIC-Universal-All-v0.6.0-beta.3.zip');
    const { execFileSync } = await import('node:child_process');
    const unpackDir = path.join(sandboxRoot, 'unpacked-all-links');
    fs.mkdirSync(unpackDir, { recursive: true });
    if (process.platform === 'win32') {
      execFileSync('powershell', [
        '-NoProfile',
        '-Command',
        `Expand-Archive -Path '${allZip.replace(/'/g, "''")}' -DestinationPath '${unpackDir.replace(/'/g, "''")}' -Force`,
      ]);
    } else {
      execFileSync('unzip', ['-q', allZip, '-d', unpackDir]);
    }
    const nestedRoot = path.join(unpackDir, 'MIC-Universal-All-v0.6.0-beta.3');
    const pkgRoot = fs.existsSync(path.join(nestedRoot, 'README.md')) ? nestedRoot : unpackDir;
    const brokenLinks: string[] = [];
    const relLinkRegex = /(?:href|src)="(\.\/[^"#?]+)"|\]\((\.\/[^)#?]+)\)/g;
    for (const docName of ['README.md', 'README_EN.md', 'INSTALL-FOR-AI.md']) {
      const docContent = fs.readFileSync(path.join(pkgRoot, docName), 'utf8');
      for (const m of docContent.matchAll(relLinkRegex)) {
        const relTarget = m[1] || m[2];
        if (!relTarget) continue;
        const resolved = path.resolve(pkgRoot, relTarget);
        if (!fs.existsSync(resolved)) {
          brokenLinks.push(`${docName} -> ${relTarget}`);
        }
      }
    }
    expect(brokenLinks).toEqual([]);
  });

  it('builds a truly self-contained file:// double-click offline HTML with zero external module/script/style refs', () => {
    const standaloneHtml = path.join(repoRoot, 'dist-standalone', 'Make-It-Clear-Offline.html');
    expect(fs.existsSync(standaloneHtml)).toBe(true);
    const html = fs.readFileSync(standaloneHtml, 'utf8');
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('<div id="root"></div>');
    expect(html).toContain('<style>');
    expect(html).toContain('<script>');
    expect(html).toContain('data:image/webp;base64,');
    const headSection = html.slice(0, html.indexOf('</head>'));
    expect(headSection).not.toMatch(/<script[^>]+type=["']module["']/i);
    expect(headSection).not.toMatch(/<script[^>]+src=/i);
    expect(headSection).not.toMatch(/<link[^>]+rel=["']stylesheet["']/i);
    expect(headSection).not.toContain('crossorigin');
  });
});
