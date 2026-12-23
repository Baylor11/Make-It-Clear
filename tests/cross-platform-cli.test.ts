import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function collectMjsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === '.git' ||
      entry.name === 'dist' ||
      entry.name === 'dist-standalone' ||
      entry.name === 'release'
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectMjsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.mjs')) {
      results.push(full);
    }
  }
  return results;
}

/**
 * Spawns a CLI script and intentionally delays reading stdout to simulate a slow pipe consumer
 * and 8 KiB pipe buffer backpressure (reproducing macOS Node 20 `process.exit` JSON truncation).
 */
function runCliWithSlowReader(
  scriptPath: string,
  argv: string[],
  delayMs = 120
): Promise<{ code: number | null; stdout: string; stderr: string; stdoutBytes: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...argv], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];

    child.stdout.pause();
    child.stderr.pause();

    child.stdout.on('data', (c: Buffer) => outChunks.push(c));
    child.stderr.on('data', (c: Buffer) => errChunks.push(c));
    // Re-pause immediately after attaching listeners so data stays buffered in OS pipe until delayMs
    child.stdout.pause();
    child.stderr.pause();

    child.on('error', reject);
    child.on('close', (code) => {
      const outBuf = Buffer.concat(outChunks);
      const errBuf = Buffer.concat(errChunks);
      resolve({
        code,
        stdout: outBuf.toString('utf8'),
        stderr: errBuf.toString('utf8'),
        stdoutBytes: outBuf.length,
      });
    });

    setTimeout(() => {
      child.stdout.resume();
      child.stderr.resume();
    }, delayMs);
  });
}

describe('Make It Clear v0.6.0-beta.3 — Cross-Platform Line Endings & Pipe Flush Safety', () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mic-xplat-cli-'));
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('[Bug #4: Windows CRLF shebang 防护] enforces LF via .gitattributes and keeps all .mjs files free of CRLF', () => {
    const gitattributesPath = path.join(repoRoot, '.gitattributes');
    expect(fs.existsSync(gitattributesPath)).toBe(true);
    const attrs = fs.readFileSync(gitattributesPath, 'utf8');
    expect(attrs).toMatch(/^\*\.mjs\s+text\s+eol=lf$/m);

    const mjsFiles = collectMjsFiles(repoRoot);
    expect(mjsFiles.length).toBeGreaterThan(10);

    const crlfFiles: string[] = [];
    for (const file of mjsFiles) {
      const content = fs.readFileSync(file, 'utf8');
      if (content.includes('\r\n')) {
        crlfFiles.push(path.relative(repoRoot, file));
      }
    }
    expect(crlfFiles).toEqual([]);
  });

  it('[Bug #5: macOS Node 20 管道截断防护] flushes > 8 KiB JSON output completely under slow pipe consumer with long Chinese paths', async () => {
    // Construct a deep path with long Chinese characters so `--detect --json` exceeds 8192 bytes
    const longChineseHome = path.join(
      tmpRoot,
      '用户目录_中文路径测试_MakeItClear_超长目录名称用于触发八千字节管道背压测试_第一层目录名称',
      '第二层子目录_包含空格 与 括号(测试)_用于验证UTF8多字节字符在管道刷新时绝不截断'
    );
    fs.mkdirSync(longChineseHome, { recursive: true });

    for (const entryScript of ['install.mjs', 'install-win.mjs', 'install-mac.mjs']) {
      const res = await runCliWithSlowReader(
        path.join(repoRoot, entryScript),
        ['--detect', '--json', '--home-dir', longChineseHome],
        120
      );
      expect(res.code).toBe(0);
      expect(res.stdoutBytes).toBeGreaterThan(8192);

      // Must parse cleanly without `Unterminated string in JSON`
      const parsed = JSON.parse(res.stdout);
      expect(parsed.clients).toBeDefined();
      expect(parsed.micHome).toContain('MakeItClear');
    }

    // Error exit code must remain 1 and JSON must still flush completely under slow reader
    const failRes = await runCliWithSlowReader(
      path.join(repoRoot, 'install.mjs'),
      ['--client', 'nonexistent-client-for-pipe-test', '--json'],
      120
    );
    expect(failRes.code).toBe(1);
    const failParsed = JSON.parse(failRes.stdout);
    expect(failParsed.ok).toBe(false);
    expect(failParsed.installed).toBe(false);
  });
});
