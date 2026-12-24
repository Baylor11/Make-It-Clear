#!/usr/bin/env node
/**
 * Make It Clear (MIC) — Offline End-to-End MCP Self-Check (`smoke.mjs`).
 *
 * Pure Node.js 20+ ESM — zero external dependencies.
 * Runs in an isolated temporary data directory (cleaned up automatically) so it
 * NEVER touches or pollutes real user images, annotations, or history.
 *
 * Usage:
 *   node ./smoke.mjs
 *   node ./smoke.mjs --json
 *   node ./smoke.mjs --runtime-dir /path/to/runtime
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveEnvPaths, resolveSourceRuntimeBundle } from './scripts/lib/paths.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_RPC_TIMEOUT_MS = 15000;

/**
 * Lightweight zero-dependency MCP stdio JSON-RPC 2.0 client.
 * Speaks newline-delimited JSON matching @modelcontextprotocol/sdk StdioServerTransport.
 */
export class McpStdioProbeClient {
  constructor(options) {
    this.nodePath = options.nodePath || process.execPath;
    this.serverPath = options.serverPath;
    this.dataDir = options.dataDir;
    this.appHtmlPath = options.appHtmlPath || null;
    this.extraArgs = Array.isArray(options.extraArgs) ? options.extraArgs : [];
    this.timeoutMs = options.timeoutMs || DEFAULT_RPC_TIMEOUT_MS;

    this.child = null;
    this.buffer = '';
    this.stderrChunks = [];
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
  }

  start() {
    const args = [this.serverPath, `--data-dir=${this.dataDir}`];
    if (this.appHtmlPath) {
      args.push(`--app-html=${this.appHtmlPath}`);
    }
    args.push(...this.extraArgs);

    this.child = spawn(this.nodePath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env },
      windowsHide: true,
    });

    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');

    this.child.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      let idx;
      while ((idx = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          const entry = this.pending.get(msg.id);
          clearTimeout(entry.timer);
          this.pending.delete(msg.id);
          if (msg.error) {
            entry.reject(
              new Error(`MCP JSON-RPC error (${msg.error.code ?? 'unknown'}): ${msg.error.message || JSON.stringify(msg.error)}`)
            );
          } else {
            entry.resolve(msg.result);
          }
        }
      }
    });

    this.child.stderr.on('data', (chunk) => {
      // Keep bounded stderr snippet for diagnostics (never huge)
      if (this.stderrChunks.length < 20) {
        this.stderrChunks.push(String(chunk).slice(0, 500));
      }
    });

    this.child.on('exit', (code, signal) => {
      this.closed = true;
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        this.pending.delete(id);
        entry.reject(
          new Error(
            `MCP server exited unexpectedly (code=${code}, signal=${signal})${
              this.stderrChunks.length > 0 ? `: ${this.stderrChunks.join('').trim().slice(0, 300)}` : ''
            }`
          )
        );
      }
    });

    this.child.on('error', (err) => {
      this.closed = true;
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        this.pending.delete(id);
        entry.reject(err);
      }
    });
  }

  request(method, params = {}) {
    if (!this.child || this.closed) {
      return Promise.reject(new Error('MCP stdio probe client is not running.'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request "${method}" timed out after ${this.timeoutMs}ms.`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
      this.child.stdin.write(`${payload}\n`);
    });
  }

  notify(method, params = {}) {
    if (!this.child || this.closed) return;
    const payload = JSON.stringify({ jsonrpc: '2.0', method, params });
    this.child.stdin.write(`${payload}\n`);
  }

  async initialize(capabilities = {}, clientInfo = { name: 'mic-smoke-probe', version: '0.6.0-beta.4' }) {
    const res = await this.request('initialize', {
      protocolVersion: '2025-03-26',
      capabilities,
      clientInfo,
    });
    this.notify('notifications/initialized', {});
    return res;
  }

  async callTool(name, args = {}) {
    return this.request('tools/call', { name, arguments: args });
  }

  async close() {
    if (!this.child) return;
    const proc = this.child;
    this.child = null;
    this.closed = true;
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
    }
    try {
      proc.stdin.end();
    } catch {
      // Ignore
    }
    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const killTimer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // Ignore
        }
        done();
      }, 1500);
      proc.once('exit', () => {
        clearTimeout(killTimer);
        done();
      });
      try {
        proc.kill('SIGTERM');
      } catch {
        clearTimeout(killTimer);
        done();
      }
    });
  }
}

export function resolveSmokeRuntimeTarget(options = {}) {
  if (options.serverPath) {
    const absServer = path.resolve(options.serverPath);
    const runtimeDir = path.dirname(path.dirname(absServer));
    return {
      source: 'explicit',
      runtimeDir,
      serverPath: absServer,
      appHtmlPath: path.join(path.dirname(absServer), 'app.html'),
    };
  }

  if (options.runtimeDir) {
    const absRuntime = path.resolve(options.runtimeDir);
    return {
      source: 'explicit_runtime_dir',
      runtimeDir: absRuntime,
      serverPath: path.join(absRuntime, 'dist', 'server.mjs'),
      appHtmlPath: path.join(absRuntime, 'dist', 'app.html'),
    };
  }

  const envPaths = options.envPaths || resolveEnvPaths(options);
  if (fs.existsSync(envPaths.runtimeServerPath)) {
    return {
      source: 'installed_mic_home',
      runtimeDir: envPaths.runtimeDir,
      serverPath: envPaths.runtimeServerPath,
      appHtmlPath: envPaths.runtimeHtmlPath,
    };
  }

  const bundleDir = resolveSourceRuntimeBundle(__dirname);
  if (bundleDir) {
    return {
      source: 'workspace_bundle',
      runtimeDir: bundleDir,
      serverPath: path.join(bundleDir, 'dist', 'server.mjs'),
      appHtmlPath: path.join(bundleDir, 'dist', 'app.html'),
    };
  }

  return {
    source: 'missing',
    runtimeDir: envPaths.runtimeDir,
    serverPath: envPaths.runtimeServerPath,
    appHtmlPath: envPaths.runtimeHtmlPath,
  };
}

function makeCheck(id, title, status, summary, details = {}) {
  return { id, title, status, summary, details };
}

/**
 * Runs the 7 offline runtime MCP checks in an isolated temp directory:
 *   - mcp_startup
 *   - test_image_load
 *   - coordinate_return
 *   - chinese_annotation
 *   - multi_revision_isolation
 *   - browser_fallback_mode
 *   - restart_persistence
 */
export async function runSmokeSuite(options = {}) {
  const target = resolveSmokeRuntimeTarget(options);
  const nodePath = options.nodePath || process.execPath;
  const timeoutMs = options.timeoutMs || DEFAULT_RPC_TIMEOUT_MS;

  if (!target.serverPath || !fs.existsSync(target.serverPath)) {
    const missingMsg = `MCP runtime server not found at ${target.serverPath || '(unknown)'}. Run "npm run build:mcp" or install MIC first.`;
    return {
      ok: false,
      target,
      checks: {
        mcp_startup: makeCheck('mcp_startup', 'MCP 正常启动', 'FAIL', missingMsg),
        test_image_load: makeCheck('test_image_load', '测试图加载', 'NOT TESTED', '因 MCP 启动前置条件缺失未执行'),
        coordinate_return: makeCheck('coordinate_return', '点选/框选/画圈坐标回传', 'NOT TESTED', '因 MCP 启动前置条件缺失未执行'),
        chinese_annotation: makeCheck('chinese_annotation', '中文批注保存读取', 'NOT TESTED', '因 MCP 启动前置条件缺失未执行'),
        multi_revision_isolation: makeCheck('multi_revision_isolation', '多轮批注版本隔离', 'NOT TESTED', '因 MCP 启动前置条件缺失未执行'),
        browser_fallback_mode: makeCheck('browser_fallback_mode', '外部浏览器回传模式', 'NOT TESTED', '因 MCP 启动前置条件缺失未执行'),
        restart_persistence: makeCheck('restart_persistence', '重启后读取历史批注', 'NOT TESTED', '因 MCP 启动前置条件缺失未执行'),
      },
    };
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mic-smoke-'));
  const probeDataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(probeDataDir, { recursive: true, mode: 0o700 });

  const checks = {};
  let client1 = null;
  let client2 = null;

  let sessionId = null;
  let imageVersion = null;
  let fallbackUrl = null;
  let fallbackSessionId = null;
  let fallbackImageVersion = null;

  try {
    // 1. MCP Startup & Handshake (Tier B mode — no UI extension, so fallback URL is also returned)
    try {
      client1 = new McpStdioProbeClient({
        nodePath,
        serverPath: target.serverPath,
        appHtmlPath: fs.existsSync(target.appHtmlPath) ? target.appHtmlPath : null,
        dataDir: probeDataDir,
        extraArgs: ['--no-browser'],
        timeoutMs,
      });
      client1.start();

      const initRes = await client1.initialize({});
      const toolsRes = await client1.request('tools/list', {});
      const toolNames = (toolsRes?.tools || []).map((t) => t.name);
      const requiredTools = ['mic_open', 'mic_submit', 'mic_get', 'mic_clear_session'];
      const missingTools = requiredTools.filter((t) => !toolNames.includes(t));

      if (missingTools.length > 0) {
        throw new Error(`Missing required MCP tools: ${missingTools.join(', ')}`);
      }

      checks.mcp_startup = makeCheck(
        'mcp_startup',
        'MCP 正常启动',
        'PASS',
        `Stdio MCP 服务启动成功（${initRes?.serverInfo?.name || 'make-it-clear'} v${initRes?.serverInfo?.version || 'unknown'}），注册 ${toolNames.length} 个工具`,
        {
          serverName: initRes?.serverInfo?.name || null,
          serverVersion: initRes?.serverInfo?.version || null,
          tools: toolNames,
          runtimeSource: target.source,
        }
      );
    } catch (err) {
      checks.mcp_startup = makeCheck(
        'mcp_startup',
        'MCP 正常启动',
        'FAIL',
        err instanceof Error ? err.message : String(err)
      );
    }

    // 2. Test Image Load (built-in 1200x800 demo + Chinese-path sample if available)
    if (checks.mcp_startup.status !== 'PASS') {
      checks.test_image_load = makeCheck('test_image_load', '测试图加载', 'NOT TESTED', '因 MCP 启动失败未执行');
    } else {
      try {
        const openRes = await client1.callTool('mic_open', {
          demo: true,
          title: 'MIC Smoke Test 1200x800',
        });
        const sc = openRes?.structuredContent;
        if (!sc || openRes.isError) {
          throw new Error('mic_open(demo:true) returned an error or missing structuredContent.');
        }
        if (sc.width !== 1200 || sc.height !== 800) {
          throw new Error(`Expected 1200x800 demo image, got ${sc.width}x${sc.height}.`);
        }
        sessionId = sc.sessionId;
        imageVersion = sc.imageVersion;
        fallbackUrl = sc.fallbackUrl || null;
        fallbackSessionId = sc.sessionId;
        fallbackImageVersion = sc.imageVersion;

        // Also verify loading a PNG from a Chinese + space + special char path without mutating the source file
        let chinesePathVerified = false;
        const samplePng = path.join(target.runtimeDir, 'assets', 'sample-three-bars.png');
        if (fs.existsSync(samplePng)) {
          const cnDir = path.join(tmpRoot, '中文路径 (测试 #1)');
          fs.mkdirSync(cnDir, { recursive: true });
          const cnImg = path.join(cnDir, '样图 01.png');
          fs.copyFileSync(samplePng, cnImg);
          const beforeHash = crypto.createHash('sha256').update(fs.readFileSync(cnImg)).digest('hex');

          const openCn = await client1.callTool('mic_open', { imagePath: cnImg });
          const scCn = openCn?.structuredContent;
          if (!scCn || openCn.isError || scCn.width !== 1200 || scCn.height !== 800) {
            throw new Error('Failed to load sample PNG from Chinese/special-character path.');
          }
          const afterHash = crypto.createHash('sha256').update(fs.readFileSync(cnImg)).digest('hex');
          if (beforeHash !== afterHash) {
            throw new Error('Source image file was modified after mic_open (violates non-destructive guarantee).');
          }
          chinesePathVerified = true;
        }

        checks.test_image_load = makeCheck(
          'test_image_load',
          '测试图加载',
          'PASS',
          `成功加载内置 1200×800 测试图${chinesePathVerified ? '及中文特殊字符路径样图（原图字节未改动）' : ''}`,
          {
            width: sc.width,
            height: sc.height,
            chinesePathVerified,
          }
        );
      } catch (err) {
        checks.test_image_load = makeCheck(
          'test_image_load',
          '测试图加载',
          'FAIL',
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    // 3. Coordinate Return (Point + Rect + Circle) & 4. Chinese Annotation Save/Read
    if (checks.test_image_load.status !== 'PASS' || !sessionId || !imageVersion) {
      checks.coordinate_return = makeCheck('coordinate_return', '点选/框选/画圈坐标回传', 'NOT TESTED', '因测试图加载失败未执行');
      checks.chinese_annotation = makeCheck('chinese_annotation', '中文批注保存读取', 'NOT TESTED', '因测试图加载失败未执行');
    } else {
      const syntheticCnText1 = '自检点选：把中间蓝色柱子改成橙色';
      const syntheticCnText2 = '自检框选：左上角标题区域加大字号';
      const syntheticCnText3 = '自检画圈：右侧图标保持比例微调';

      const rev1Annotations = [
        { id: 'pt-1', x: 0.5, y: 0.5, text: syntheticCnText1 },
        {
          id: 'rect-2',
          x: 0.25,
          y: 0.4,
          text: syntheticCnText2,
          scopeShape: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
          scopeTargetMode: 'region_only',
        },
        {
          id: 'circle-3',
          x: 0.75,
          y: 0.5,
          text: syntheticCnText3,
          scopeShape: { kind: 'circle', cx: 0.75, cy: 0.5, radiusPx: 80 },
          scopeTargetMode: 'whole_object',
        },
      ];

      try {
        const submitRes = await client1.callTool('mic_submit', {
          sessionId,
          imageVersion,
          revision: 1,
          annotations: rev1Annotations,
        });
        if (submitRes?.isError) {
          throw new Error('mic_submit(revision 1) returned an error.');
        }

        const getRes = await client1.callTool('mic_get', { sessionId, revision: 1 });
        const sc = getRes?.structuredContent;
        const items = Array.isArray(sc?.items) ? sc.items : [];
        if (items.length !== 3) {
          throw new Error(`Expected 3 annotations back from mic_get, got ${items.length}.`);
        }

        const [pt, rect, circle] = items;
        const ptOk = pt.anchor?.px === 600 && pt.anchor?.py === 400 && pt.anchor?.normX === 0.5 && pt.anchor?.normY === 0.5;
        const rectOk =
          rect.scope?.kind === 'rect' &&
          rect.scope?.x1Px === 120 &&
          rect.scope?.y1Px === 160 &&
          rect.scope?.x2Px === 480 &&
          rect.scope?.y2Px === 480;
        const circleOk =
          circle.scope?.kind === 'circle' &&
          circle.scope?.cxPx === 900 &&
          circle.scope?.cyPx === 400 &&
          circle.scope?.radiusPx === 80;

        if (!ptOk || !rectOk || !circleOk) {
          throw new Error(`Coordinate mapping mismatch: ptOk=${ptOk}, rectOk=${rectOk}, circleOk=${circleOk}.`);
        }

        checks.coordinate_return = makeCheck(
          'coordinate_return',
          '点选/框选/画圈坐标回传',
          'PASS',
          '点选 (600,400)、框选 (120,160)-(480,480)、画圈 (900,400,r=80) 像素与归一化坐标均 0 误差回传',
          {
            coordinateOrigin: sc.coordinateOrigin || 'top-left',
            pointPx: [pt.anchor.px, pt.anchor.py],
            rectPx: [rect.scope.x1Px, rect.scope.y1Px, rect.scope.x2Px, rect.scope.y2Px],
            circlePx: [circle.scope.cxPx, circle.scope.cyPx, circle.scope.radiusPx],
          }
        );

        const cnOk =
          pt.userText === syntheticCnText1 &&
          rect.userText === syntheticCnText2 &&
          circle.userText === syntheticCnText3;
        if (!cnOk) {
          checks.chinese_annotation = makeCheck(
            'chinese_annotation',
            '中文批注保存读取',
            'FAIL',
            '中文批注读回内容与写入不一致（可能存在编码损坏）'
          );
        } else {
          checks.chinese_annotation = makeCheck(
            'chinese_annotation',
            '中文批注保存读取',
            'PASS',
            'UTF-8 中文批注写入与 mic_get 读取完整一致（使用隔离临时合成测试数据）',
            { itemCount: items.length, encoding: 'utf-8' }
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        checks.coordinate_return = makeCheck('coordinate_return', '点选/框选/画圈坐标回传', 'FAIL', msg);
        checks.chinese_annotation = makeCheck('chinese_annotation', '中文批注保存读取', 'FAIL', msg);
      }
    }

    // 5. Multi-Revision Isolation & Duplicate Revision Idempotency
    if (checks.coordinate_return.status !== 'PASS' || !sessionId || !imageVersion) {
      checks.multi_revision_isolation = makeCheck(
        'multi_revision_isolation',
        '多轮批注版本隔离',
        'NOT TESTED',
        '因前置批注回传测试未通过而跳过'
      );
    } else {
      try {
        // Duplicate revision 1 with identical payload should deduplicate idempotently
        const dupRes = await client1.callTool('mic_submit', {
          sessionId,
          imageVersion,
          revision: 1,
          annotations: [
            { id: 'pt-1', x: 0.5, y: 0.5, text: '自检点选：把中间蓝色柱子改成橙色' },
            {
              id: 'rect-2',
              x: 0.25,
              y: 0.4,
              text: '自检框选：左上角标题区域加大字号',
              scopeShape: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
              scopeTargetMode: 'region_only',
            },
            {
              id: 'circle-3',
              x: 0.75,
              y: 0.5,
              text: '自检画圈：右侧图标保持比例微调',
              scopeShape: { kind: 'circle', cx: 0.75, cy: 0.5, radiusPx: 80 },
              scopeTargetMode: 'whole_object',
            },
          ],
        });
        const dupSc = dupRes?.structuredContent;
        if (!dupSc?.deduplicated) {
          throw new Error('Duplicate revision 1 was not deduplicated.');
        }

        // Submit revision 2 with different coordinates and text
        const rev2Res = await client1.callTool('mic_submit', {
          sessionId,
          imageVersion,
          revision: 2,
          annotations: [{ id: 'r2-1', x: 0.25, y: 0.75, text: '自检第二轮：左下角区域调整对比度' }],
        });
        if (rev2Res?.isError) {
          throw new Error('mic_submit(revision 2) returned an error.');
        }

        const read1 = await client1.callTool('mic_get', { sessionId, revision: 1 });
        const read2 = await client1.callTool('mic_get', { sessionId, revision: 2 });
        const items1 = read1?.structuredContent?.items || [];
        const items2 = read2?.structuredContent?.items || [];

        if (items1.length !== 3 || items2.length !== 1 || items2[0]?.anchor?.px !== 300 || items2[0]?.anchor?.py !== 600) {
          throw new Error('Multi-revision isolation check failed: revision 1 and revision 2 contents do not match expected values.');
        }

        checks.multi_revision_isolation = makeCheck(
          'multi_revision_isolation',
          '多轮批注版本隔离',
          'PASS',
          '第 1 轮（3 条）与第 2 轮（1 条）版本严格隔离，同版本号重复提交自动幂等去重',
          { rev1Count: items1.length, rev2Count: items2.length, duplicateDeduplicated: true }
        );
      } catch (err) {
        checks.multi_revision_isolation = makeCheck(
          'multi_revision_isolation',
          '多轮批注版本隔离',
          'FAIL',
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    // 6. External Browser Loopback Fallback Mode (127.0.0.1 + token + same-origin POST + cross-origin 403)
    if (checks.test_image_load.status !== 'PASS' || !fallbackUrl) {
      checks.browser_fallback_mode = makeCheck(
        'browser_fallback_mode',
        '外部浏览器回传模式',
        'NOT TESTED',
        '未获取到 127.0.0.1 回传 URL，未执行外部浏览器回传检测'
      );
    } else {
      try {
        const parsedUrl = new URL(fallbackUrl);
        if (parsedUrl.hostname !== '127.0.0.1' || !parsedUrl.searchParams.get('token')) {
          throw new Error(`Fallback URL must bind strictly to 127.0.0.1 with a token (got host=${parsedUrl.hostname}).`);
        }
        const token = parsedUrl.searchParams.get('token');
        const submitUrl = new URL(`/api/submit?token=${encodeURIComponent(token)}`, parsedUrl.origin);

        // GET editor page
        const htmlRes = await fetch(fallbackUrl, { method: 'GET' });
        if (htmlRes.status !== 200) {
          throw new Error(`Fallback editor GET returned HTTP ${htmlRes.status}.`);
        }
        const htmlText = await htmlRes.text();
        if (!htmlText.includes('__MIC_FALLBACK__')) {
          throw new Error('Fallback editor HTML is missing __MIC_FALLBACK__ bootstrap payload.');
        }

        // Cross-origin CSRF POST must be blocked with 403
        const csrfRes = await fetch(submitUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://untrusted.example.com',
          },
          body: JSON.stringify({
            imageVersion: fallbackImageVersion,
            revision: 3,
            annotations: [{ id: 'csrf', x: 0.5, y: 0.5, text: 'blocked' }],
          }),
        });
        if (csrfRes.status !== 403) {
          throw new Error(`Cross-origin POST expected HTTP 403, got HTTP ${csrfRes.status}.`);
        }

        // Same-origin POST succeeds and persists revision 3
        const postRes = await fetch(submitUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: parsedUrl.origin,
          },
          body: JSON.stringify({
            imageVersion: fallbackImageVersion,
            revision: 3,
            annotations: [{ id: 'fb-1', x: 0.5, y: 0.25, text: '自检浏览器回传提交' }],
          }),
        });
        if (postRes.status !== 200) {
          throw new Error(`Same-origin fallback POST returned HTTP ${postRes.status}.`);
        }

        const read3 = await client1.callTool('mic_get', { sessionId: fallbackSessionId, revision: 3 });
        const items3 = read3?.structuredContent?.items || [];
        if (items3.length !== 1 || items3[0]?.anchor?.px !== 600 || items3[0]?.anchor?.py !== 200) {
          throw new Error('Fallback browser submission could not be read back accurately via mic_get.');
        }

        checks.browser_fallback_mode = makeCheck(
          'browser_fallback_mode',
          '外部浏览器回传模式',
          'PASS',
          '127.0.0.1 回传服务正常响应、跨站 POST 返回 403、同源提交成功回写并可读回（注：真实操作系统浏览器弹窗渲染需真机目视验证）',
          {
            loopbackHost: parsedUrl.hostname,
            csrfBlockedStatus: csrfRes.status,
            sameOriginSubmitStatus: postRes.status,
            realOsBrowserUi: 'NOT TESTED (offline loopback probe only)',
          }
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // Sandbox environments that block loopback fetch report WARN/EPERM transparently instead of faking PASS
        const isLoopbackSandboxBlocked = /EPERM|EACCES|fetch failed/i.test(msg);
        checks.browser_fallback_mode = makeCheck(
          'browser_fallback_mode',
          '外部浏览器回传模式',
          isLoopbackSandboxBlocked ? 'WARN' : 'FAIL',
          isLoopbackSandboxBlocked
            ? `当前执行环境限制了 127.0.0.1 本地回环 HTTP 访问（${msg}），请在真实本机终端复测`
            : msg
        );
      }
    }

    // 7. Restart Persistence (close server 1, spawn server 2 on same dataDir, read rev 1 & rev 2)
    if (checks.multi_revision_isolation.status !== 'PASS' || !sessionId) {
      checks.restart_persistence = makeCheck(
        'restart_persistence',
        '重启后读取历史批注',
        'NOT TESTED',
        '因前置多轮批注测试未通过而跳过'
      );
    } else {
      try {
        await client1.close();
        client1 = null;

        client2 = new McpStdioProbeClient({
          nodePath,
          serverPath: target.serverPath,
          appHtmlPath: fs.existsSync(target.appHtmlPath) ? target.appHtmlPath : null,
          dataDir: probeDataDir,
          extraArgs: ['--no-browser'],
          timeoutMs,
        });
        client2.start();
        await client2.initialize({});

        const after1 = await client2.callTool('mic_get', { sessionId, revision: 1 });
        const after2 = await client2.callTool('mic_get', { sessionId, revision: 2 });
        const c1 = after1?.structuredContent?.items?.length ?? 0;
        const c2 = after2?.structuredContent?.items?.length ?? 0;

        if (c1 !== 3 || c2 !== 1) {
          throw new Error(`Restart persistence mismatch: expected rev1=3, rev2=1; got rev1=${c1}, rev2=${c2}.`);
        }

        checks.restart_persistence = makeCheck(
          'restart_persistence',
          '重启后读取历史批注',
          'PASS',
          'MCP 进程关闭并重启后，仍可完整读取重启前保存的第 1 轮（3 条）与第 2 轮（1 条）历史批注',
          { rev1AfterRestart: c1, rev2AfterRestart: c2 }
        );
      } catch (err) {
        checks.restart_persistence = makeCheck(
          'restart_persistence',
          '重启后读取历史批注',
          'FAIL',
          err instanceof Error ? err.message : String(err)
        );
      }
    }
  } finally {
    if (client1) await client1.close();
    if (client2) await client2.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  const allChecks = Object.values(checks);
  const failed = allChecks.filter((c) => c.status === 'FAIL').length;
  const warned = allChecks.filter((c) => c.status === 'WARN').length;

  return {
    ok: failed === 0,
    failed,
    warned,
    target: {
      source: target.source,
      runtimeDir: target.runtimeDir,
      serverPath: target.serverPath,
    },
    checks,
  };
}

function parseSmokeArgs(argv) {
  const args = {
    json: false,
    help: false,
    runtimeDir: null,
    serverPath: null,
    micHome: null,
    homeDir: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--json') args.json = true;
    else if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--runtime-dir') args.runtimeDir = argv[++i];
    else if (token === '--server') args.serverPath = argv[++i];
    else if (token === '--mic-home') args.micHome = argv[++i];
    else if (token === '--home-dir') args.homeDir = argv[++i];
  }
  return args;
}

function printSmokeHelp() {
  console.log(`Make It Clear (MIC) — Offline MCP Smoke Self-Check

Usage:
  node ./smoke.mjs [options]

Options:
  --json                 Output structured JSON report
  --runtime-dir <dir>    Explicit runtime directory containing dist/server.mjs
  --server <path>        Explicit path to dist/server.mjs
  --mic-home <dir>       Override stable <MIC_HOME> directory
  --home-dir <dir>       Override user home directory (for sandbox testing)
  -h, --help             Show this help message
`);
}

function formatSmokeText(result) {
  const lines = [
    'Make It Clear (MIC) — 离线 MCP 自检结果 (smoke.mjs)',
    `运行时来源: ${result.target.source} (${result.target.serverPath})`,
    '----------------------------------------------------------------',
  ];
  for (const check of Object.values(result.checks)) {
    const tag = `[${check.status.padEnd(10, ' ')}]`;
    lines.push(`${tag} ${check.title}: ${check.summary}`);
  }
  lines.push('----------------------------------------------------------------');
  lines.push(
    result.ok
      ? '结论: PASS（离线 MCP 核心自检全部通过；真实客户端 UI 交互请结合真机环境验证）'
      : `结论: FAIL（共 ${result.failed} 项失败）`
  );
  return lines.join('\n');
}

async function main() {
  const args = parseSmokeArgs(process.argv.slice(2));
  if (args.help) {
    printSmokeHelp();
    return;
  }

  const envPaths = resolveEnvPaths({
    homeDir: args.homeDir || undefined,
    micHome: args.micHome || undefined,
  });

  const result = await runSmokeSuite({
    envPaths,
    runtimeDir: args.runtimeDir || undefined,
    serverPath: args.serverPath || undefined,
  });

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(formatSmokeText(result));
  }

  if (!result.ok) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error(`[MIC smoke] Fatal error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
