import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  MAX_IMAGE_BYTES,
  generateThreeBlueBarsPng,
  inspectImageBuffer,
} from '../src/mcp/imageUtils';
import { LocalFallbackServer } from '../src/mcp/localFallback';
import {
  CONFIRM_CLEAR_ALL_TOKEN,
  MicSessionStore,
} from '../src/mcp/sessionStore';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const releasePluginRoot = path.join(repoRoot, 'release', 'make-it-clear');
const builtServerPath = path.join(releasePluginRoot, 'dist', 'server.mjs');

function makeSolidPng(width: number, height: number): Buffer {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height, 200);
  for (let y = 0; y < height; y++) raw[y * stride] = 0;

  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (b: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };

  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

describe('Make It Clear v0.6.0-beta.1 — Core Store & Security Boundaries', () => {
  let tmpDir: string;
  let store: MicSessionStore;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mic-mcp-test-'));
    store = new MicSessionStore(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('generates valid 1200x800 three-blue-bars PNG and enforces 20 MiB boundary', () => {
    const png = generateThreeBlueBarsPng();
    const meta = inspectImageBuffer(png);
    expect(meta.mimeType).toBe('image/png');
    expect(meta.width).toBe(1200);
    expect(meta.height).toBe(800);
    expect(meta.imageVersion).toMatch(/^img_[a-f0-9]{12}$/);

    const oversized = Buffer.alloc(MAX_IMAGE_BYTES + 1, 0x89);
    expect(() => inspectImageBuffer(oversized)).toThrow(/20 MiB/);
  });

  it('maps exact center (0.5, 0.5) on 1200x800 sample to (600, 400) with 0px error', () => {
    const session = store.openSession({ demo: true });
    expect(session.width).toBe(1200);
    expect(session.height).toBe(800);

    store.submit({
      sessionId: session.sessionId,
      imageVersion: session.imageVersion,
      revision: 1,
      annotations: [
        {
          id: 'p1',
          x: 0.5,
          y: 0.5,
          text: '把中间蓝柱改成橙色',
        },
      ],
    });

    const readBack = store.getSubmission(session.sessionId, 1);
    expect(readBack.coordinateOrigin).toBe('top-left');
    expect(readBack.payload.width).toBe(1200);
    expect(readBack.payload.height).toBe(800);
    expect(readBack.payload.items).toHaveLength(1);
    expect(readBack.payload.items[0].anchor.px).toBe(600);
    expect(readBack.payload.items[0].anchor.py).toBe(400);
    expect(readBack.payload.items[0].anchor.normX).toBe(0.5);
    expect(readBack.payload.items[0].anchor.normY).toBe(0.5);
    expect(readBack.payload.items[0].userText).toBe('把中间蓝柱改成橙色');
  });

  it('handles different aspect ratios, rectangular & circle scopes, and preserves user source image untouched', () => {
    const portraitPath = path.join(tmpDir, 'portrait-750x1334.png');
    const originalBuf = makeSolidPng(750, 1334);
    const originalHash = crypto.createHash('sha256').update(originalBuf).digest('hex');
    fs.writeFileSync(portraitPath, originalBuf);

    const session = store.openSession({ imagePath: portraitPath });
    expect(session.width).toBe(750);
    expect(session.height).toBe(1334);
    expect(session.controlledImagePath).not.toBe(portraitPath);

    store.saveDraft(session.sessionId, session.imageVersion, [
      { id: 'a1', x: 0.2, y: 0.25, text: '顶部标题加粗' },
      { id: 'a2', x: 0.8, y: 0.75, text: '初稿文案' },
    ]);

    store.submit({
      sessionId: session.sessionId,
      imageVersion: session.imageVersion,
      revision: 1,
      annotations: [
        {
          id: 'a1',
          x: 0.2,
          y: 0.25,
          text: '顶部标题加粗',
          scopeShape: { kind: 'circle', cx: 0.2, cy: 0.25, radiusPx: 60 },
        },
        {
          id: 'a2',
          x: 0.8,
          y: 0.75,
          text: '修改后的最终文案',
          scopeShape: { kind: 'rect', x: 0.6, y: 0.6, width: 0.3, height: 0.2 },
          scopeTargetMode: 'region_only',
        },
      ],
    });

    const readBack = store.getSubmission(session.sessionId);
    expect(readBack.payload.items).toHaveLength(2);
    expect(readBack.payload.items[0].scope).toMatchObject({
      kind: 'circle',
      cxPx: 150,
      cyPx: 334,
      radiusPx: 60,
    });
    expect(readBack.payload.items[1].scope).toMatchObject({
      kind: 'rect',
      x1Px: 450,
      y1Px: 800,
      x2Px: 675,
      y2Px: 1067,
    });

    // Original user image file must remain 100% byte-identical
    const afterHash = crypto.createHash('sha256').update(fs.readFileSync(portraitPath)).digest('hex');
    expect(afterHash).toBe(originalHash);
  });

  it('requires explicit valid sessionId in clearSession, blocks path traversal, and protects sibling sessions', () => {
    const s1 = store.openSession({ demo: true, title: 'Session 1' });
    const s2 = store.openSession({ demo: true, title: 'Session 2' });
    store.submit({
      sessionId: s1.sessionId,
      imageVersion: s1.imageVersion,
      revision: 1,
      annotations: [{ id: '1', x: 0.5, y: 0.5, text: 'S1' }],
    });
    store.submit({
      sessionId: s2.sessionId,
      imageVersion: s2.imageVersion,
      revision: 1,
      annotations: [{ id: '2', x: 0.25, y: 0.5, text: 'S2' }],
    });

    // Empty, undefined, or traversal sessionIds MUST throw and leave both sessions intact
    expect(() => store.clearSession('')).toThrow(/Invalid or missing sessionId/);
    expect(() => store.clearSession(undefined as unknown as string)).toThrow(/Invalid or missing sessionId/);
    expect(() => store.clearSession('../etc/passwd')).toThrow(/Invalid or missing sessionId/);
    expect(() => store.getSession('../sessions/hack')).toThrow(/Invalid or missing sessionId/);

    // Clearing s1 removes ONLY s1; s2 remains intact
    const cleared = store.clearSession(s1.sessionId);
    expect(cleared).toEqual({ sessionId: s1.sessionId, clearedCount: 1 });
    expect(() => store.getSession(s1.sessionId)).toThrow(/not found/);
    expect(store.getSubmission(s2.sessionId, 1).payload.items[0].userText).toBe('S2');

    // Bulk clear requires explicit CONFIRM_CLEAR_ALL_TOKEN
    expect(() => store.clearAllSessions({ confirm: 'wrong' })).toThrow(/explicit confirmation token/);
    expect(store.clearAllSessions({ confirm: CONFIRM_CLEAR_ALL_TOKEN })).toEqual({ clearedCount: 1 });
  });

  it('enforces idempotency on duplicate revision, multi-revision isolation, and Chinese/space paths across restart', () => {
    const mcpConf = JSON.parse(
      fs.readFileSync(path.join(releasePluginRoot, 'mcp_config.json'), 'utf8')
    ) as { mcpServers: { mic: { command: string; args: string[] } } };
    expect(mcpConf.mcpServers.mic.command).toBe('node');

    const cnDir = path.join(tmpDir, '中文 目录 (测试 50%)');
    const cnData = path.join(tmpDir, '独立 数据目录');
    fs.mkdirSync(cnDir, { recursive: true });
    const cnImg = path.join(cnDir, '测试 图片 #1.png');
    fs.writeFileSync(cnImg, makeSolidPng(800, 600));

    const store1 = new MicSessionStore(cnData);
    const s = store1.openSession({ imagePath: cnImg });
    const rev1 = store1.submit({
      sessionId: s.sessionId,
      imageVersion: s.imageVersion,
      revision: 1,
      annotations: [{ id: 'cn1', x: 0.5, y: 0.5, text: '第一轮中文批注' }],
    });
    const rev1Dup = store1.submit({
      sessionId: s.sessionId,
      imageVersion: s.imageVersion,
      revision: 1,
      annotations: [{ id: 'cn1', x: 0.5, y: 0.5, text: '第一轮中文批注' }],
    });
    expect(rev1Dup.deduplicated).toBe(true);
    expect(rev1Dup.submission.submissionId).toBe(rev1.submission.submissionId);

    store1.submit({
      sessionId: s.sessionId,
      imageVersion: s.imageVersion,
      revision: 2,
      annotations: [{ id: 'cn2', x: 0.25, y: 0.5, text: '第二轮补充批注' }],
    });

    const store2 = new MicSessionStore(cnData);
    expect(store2.getSubmission(s.sessionId, 1).payload.items[0].userText).toBe('第一轮中文批注');
    expect(store2.getSubmission(s.sessionId, 2).payload.items[0].userText).toBe('第二轮补充批注');
  });

  it('protects loopback fallback against cross-origin POST while delivering valid browser submissions', async () => {
    const fallback = new LocalFallbackServer(
      store,
      () => '<!doctype html><html><head></head><body>ok</body></html>'
    );
    try {
      const session = store.openSession({ demo: true });
      const url = await fallback.createSessionUrl(session.sessionId, true);
      const token = new URL(url).searchParams.get('token')!;
      const submitUrl = new URL(`/api/submit?token=${encodeURIComponent(token)}`, url);

      // Cross-origin CSRF attempt from an external website must be rejected with 403
      const csrfRes = await fetch(submitUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://malicious.example.com',
        },
        body: JSON.stringify({
          imageVersion: session.imageVersion,
          revision: 1,
          annotations: [{ id: 'x', x: 0.5, y: 0.5, text: 'csrf' }],
        }),
      });
      expect(csrfRes.status).toBe(403);

      // Legitimate same-origin loopback POST succeeds and wakes waiter immediately
      const waitPromise = fallback.waitForSubmission(session.sessionId, 5000);
      const origin = new URL(url).origin;
      const postRes = await fetch(submitUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: origin,
        },
        body: JSON.stringify({
          imageVersion: session.imageVersion,
          revision: 1,
          annotations: [{ id: 'w1', x: 0.5, y: 0.5, text: '免复制自动回传' }],
        }),
      });
      expect(postRes.status).toBe(200);

      const delivered = await waitPromise;
      expect(delivered?.payload.items[0].userText).toBe('免复制自动回传');
    } finally {
      fallback.close();
    }
  });
});

describe('Make It Clear MCP Server v0.6.0-beta.1 — Real Stdio End-to-End', () => {
  let tmpDir: string;
  let client: Client;
  let transport: StdioClientTransport;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mic-mcp-e2e-'));
    transport = new StdioClientTransport({
      command: process.execPath,
      args: [builtServerPath, `--data-dir=${tmpDir}`],
    });
    client = new Client({ name: 'mic-test-client', version: '1.0.0' }, { capabilities: {} });
    await client.connect(transport);
  });

  afterEach(async () => {
    await client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('completes two-round trip and rejects mic_clear_session without explicit sessionId', async () => {
    const sA = await client.callTool({ name: 'mic_open', arguments: { demo: true } });
    const sB = await client.callTool({ name: 'mic_open', arguments: { demo: true } });
    const scA = (sA as { structuredContent: Record<string, unknown> }).structuredContent;
    const scB = (sB as { structuredContent: Record<string, unknown> }).structuredContent;
    const sessionA = scA.sessionId as string;
    const sessionB = scB.sessionId as string;
    const imageVersion = scA.imageVersion as string;

    await client.callTool({
      name: 'mic_submit',
      arguments: {
        sessionId: sessionA,
        imageVersion,
        revision: 1,
        annotations: [{ id: 'c1', x: 0.5, y: 0.5, text: '第一轮：中间蓝柱改橙色' }],
      },
    });
    await client.callTool({
      name: 'mic_submit',
      arguments: {
        sessionId: sessionB,
        imageVersion,
        revision: 1,
        annotations: [{ id: 'c2', x: 0.75, y: 0.5, text: '会话B保留测试' }],
      },
    });

    // Omitting sessionId on mic_clear_session MUST fail validation and NOT wipe sessionA or sessionB
    const badClear = await client.callTool({
      name: 'mic_clear_session',
      arguments: {},
    });
    expect((badClear as { isError?: boolean }).isError).toBe(true);

    // Both sessions must still be readable
    const readA = await client.callTool({
      name: 'mic_get',
      arguments: { sessionId: sessionA, revision: 1 },
    });
    expect(((readA as { structuredContent: Record<string, unknown> }).structuredContent).itemCount).toBe(1);

    // Clearing sessionA explicitly leaves sessionB untouched
    const okClear = await client.callTool({
      name: 'mic_clear_session',
      arguments: { sessionId: sessionA },
    });
    expect((okClear as { isError?: boolean }).isError).toBeFalsy();

    const readB = await client.callTool({
      name: 'mic_get',
      arguments: { sessionId: sessionB, revision: 1 },
    });
    expect(((readB as { structuredContent: Record<string, unknown> }).structuredContent).itemCount).toBe(1);
  });
});
