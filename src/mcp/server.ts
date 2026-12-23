import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { LocalFallbackServer } from './localFallback';
import {
  MicSessionStore,
  SESSION_ID_REGEX,
  type MicSubmission,
} from './sessionStore';

export const MIC_VERSION = '0.6.0-beta.2';
export const MIC_APP_RESOURCE_URI = 'ui://make-it-clear/editor.html';
export const MIC_APP_MIME_TYPE = 'text/html;profile=mcp-app';

const ScopeShapeSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('rect'),
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
  }),
  z.object({
    kind: z.literal('circle'),
    cx: z.number(),
    cy: z.number(),
    radiusPx: z.number(),
  }),
  z.object({
    kind: z.literal('ellipse'),
    cx: z.number(),
    cy: z.number(),
    rxPx: z.number(),
    ryPx: z.number(),
    rotationDeg: z.number(),
  }),
]);

const AnnotationInputSchema = z.object({
  id: z.string(),
  x: z.number(),
  y: z.number(),
  text: z.string(),
  scopeShape: ScopeShapeSchema.optional(),
  scopeTargetMode: z.enum(['whole_object', 'region_only']).optional(),
  createdAt: z.number().optional(),
});

export interface CreateMicServerOptions {
  dataDir: string;
  appHtmlPath?: string;
  /** For non-MCP-App hosts (e.g. DeepSeek Harness): auto-open browser and wait for submit inside mic_open */
  waitOnFallback?: boolean;
  /** Max time (ms) mic_open waits for user submission in waitOnFallback mode (default 240s) */
  waitTimeoutMs?: number;
  /** Disable spawning OS browser in waitOnFallback mode (used by automated tests) */
  noBrowser?: boolean;
}

function openUrlInBrowser(url: string): boolean {
  try {
    if (process.platform === 'darwin') {
      const child = spawn('open', [url], { detached: true, stdio: 'ignore' });
      child.unref();
      return true;
    }
    if (process.platform === 'win32') {
      const cmdBin = process.env.ComSpec || 'cmd.exe';
      const child = spawn(cmdBin, ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();
      return true;
    }
    const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function formatSubmissionForAgent(submission: MicSubmission): {
  structured: Record<string, unknown>;
  textOutput: string;
} {
  const structured = {
    submissionId: submission.submissionId,
    sessionId: submission.sessionId,
    imageVersion: submission.imageVersion,
    revision: submission.revision,
    submittedAt: submission.submittedAt,
    coordinateOrigin: submission.coordinateOrigin,
    image: submission.image,
    width: submission.payload.width,
    height: submission.payload.height,
    itemCount: submission.payload.items.length,
    items: submission.payload.items,
    summaryText: submission.summaryText,
  };

  const textOutput = [
    submission.summaryText,
    '',
    `受控原图路径：${submission.image.controlledImagePath}`,
    `sessionId: ${submission.sessionId} | imageVersion: ${submission.imageVersion} | revision: ${submission.revision} | submissionId: ${submission.submissionId}`,
    '',
    '结构化 JSON：',
    JSON.stringify(
      {
        sessionId: submission.sessionId,
        revision: submission.revision,
        coordinateOrigin: submission.coordinateOrigin,
        image: {
          name: submission.image.name,
          width: submission.image.width,
          height: submission.image.height,
          isDemo: submission.image.isDemo,
          controlledImagePath: submission.image.controlledImagePath,
          sourceRef: submission.image.sourceRef ?? null,
        },
        items: submission.payload.items.map((item) => ({
          number: item.number,
          id: item.id,
          userText: item.userText,
          anchor: item.anchor,
          scope: item.scope,
          normalizedScope: item.normalizedScope,
          scopeTargetMode: item.scopeTargetMode,
          scopeBadge: item.semantics.badgeLabel,
          targetModeLabel: item.semantics.targetModeLabel,
        })),
      },
      null,
      2
    ),
  ].join('\n');

  return { structured, textOutput };
}

export interface HandshakeSnapshot {
  recordedAt: string;
  clientInfo: unknown;
  clientCapabilities: unknown;
  supportsMcpAppsUi: boolean;
  supportsAntigravityAuxPane: boolean;
  supportsEmbeddedUi: boolean;
  negotiatedTier: 'A' | 'B';
}

function detectUiCapabilities(capabilities: unknown): {
  supportsMcpAppsUi: boolean;
  supportsAntigravityAuxPane: boolean;
} {
  if (!capabilities || typeof capabilities !== 'object') {
    return { supportsMcpAppsUi: false, supportsAntigravityAuxPane: false };
  }
  const caps = capabilities as Record<string, unknown>;
  const extensions =
    (caps.extensions as Record<string, unknown> | undefined) ??
    (caps.experimental as Record<string, unknown> | undefined) ??
    {};

  const mcpUi = extensions['io.modelcontextprotocol/ui'] ?? caps['io.modelcontextprotocol/ui'];
  const agyUi = extensions['com.google.antigravity/ui'] ?? caps['com.google.antigravity/ui'];

  const supportsMcpAppsUi = Boolean(mcpUi);
  let supportsAntigravityAuxPane = false;
  if (agyUi && typeof agyUi === 'object') {
    const agyObj = agyUi as Record<string, unknown>;
    const entrypoints = agyObj.entrypoints;
    if (Array.isArray(entrypoints)) {
      supportsAntigravityAuxPane = entrypoints.some(
        (e) => e === 'aux_pane' || (typeof e === 'object' && e !== null && (e as Record<string, unknown>).type === 'aux_pane')
      );
    } else {
      supportsAntigravityAuxPane = true;
    }
  }

  return { supportsMcpAppsUi, supportsAntigravityAuxPane };
}

export function createMicMcpServer(options: CreateMicServerOptions): {
  server: McpServer;
  store: MicSessionStore;
  fallback: LocalFallbackServer;
  getHandshake: () => HandshakeSnapshot | null;
} {
  const store = new MicSessionStore(options.dataDir);
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const defaultHtmlPath = options.appHtmlPath || path.join(__dirname, 'app.html');

  const loadAppHtml = (): string => {
    const htmlPath = process.env.MIC_APP_HTML || defaultHtmlPath;
    if (!fs.existsSync(htmlPath)) {
      throw new Error(`MIC App HTML bundle not found at ${htmlPath}`);
    }
    return fs.readFileSync(htmlPath, 'utf8');
  };

  const fallback = new LocalFallbackServer(store, loadAppHtml);
  let handshake: HandshakeSnapshot | null = null;

  const server = new McpServer(
    {
      name: 'make-it-clear',
      version: MIC_VERSION,
    },
    {
      capabilities: {
        resources: {},
        tools: {},
      },
    }
  );

  // Capture real MCP client capabilities declared during protocol handshake (never guessed by client name)
  // Unified Tier rule across server, adapters, and doctor:
  // Tier A (embedded UI) requires `io.modelcontextprotocol/ui` (`supportsMcpAppsUi === true`).
  // Declaring `com.google.antigravity/ui` (`aux_pane`) alone without MCP Apps UI falls back to Tier B.
  server.server.oninitialized = () => {
    const clientInfo = server.server.getClientVersion();
    const clientCapabilities = server.server.getClientCapabilities();
    const detected = detectUiCapabilities(clientCapabilities);
    const supportsEmbeddedUi = detected.supportsMcpAppsUi;
    const negotiatedTier: 'A' | 'B' = supportsEmbeddedUi ? 'A' : 'B';
    handshake = {
      recordedAt: new Date().toISOString(),
      clientInfo: clientInfo ?? null,
      clientCapabilities: clientCapabilities ?? null,
      ...detected,
      supportsEmbeddedUi,
      negotiatedTier,
    };
    try {
      fs.writeFileSync(
        path.join(store.dataDir, 'handshake.json'),
        JSON.stringify(handshake, null, 2),
        { encoding: 'utf8', mode: 0o600 }
      );
    } catch {
      // Non-fatal
    }
  };

  // 1. Register MCP App UI resource
  server.registerResource(
    'make-it-clear-editor',
    MIC_APP_RESOURCE_URI,
    {
      title: 'Make It Clear Image Annotation Editor',
      description: 'Interactive image annotation editor for Make It Clear (point pins, text/voice notes, rectangular & circle scopes).',
      mimeType: MIC_APP_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
          permissions: {
            microphone: {},
          },
        },
      },
    },
    async () => {
      const html = loadAppHtml();
      return {
        contents: [
          {
            uri: MIC_APP_RESOURCE_URI,
            mimeType: MIC_APP_MIME_TYPE,
            text: html,
            _meta: {
              ui: {
                prefersBorder: false,
                permissions: {
                  microphone: {},
                },
              },
            },
          },
        ],
      };
    }
  );

  // 2. mic_open — Agent calls this to open an image in Make It Clear
  server.registerTool(
    'mic_open',
    {
      title: 'Make It Clear',
      description:
        'Open a PNG or JPEG image (up to 20 MiB) in the Make It Clear interactive visual annotation editor so the user can click locations, draw rectangular or circle scopes, enter edit notes, and submit structured annotations back to this conversation. Pass `imagePath` for a specific user or generated image, or `demo: true` for the built-in 1200x800 three-blue-bars test sample.',
      inputSchema: {
        imagePath: z
          .string()
          .optional()
          .describe(
            'Path to a readable PNG or JPEG image file (max 20 MiB) explicitly provided by the user or returned by an image generation tool.'
          ),
        demo: z
          .boolean()
          .optional()
          .describe(
            'Set true to open the built-in 1200x800 three-blue-bars sample image (centers at (300,400), (600,400), (900,400)).'
          ),
        title: z.string().optional().describe('Optional display title for the image.'),
        sessionId: z
          .string()
          .regex(SESSION_ID_REGEX, 'Must be a valid MIC sessionId (mic_...)')
          .optional()
          .describe('Optional existing MIC sessionId to reopen.'),
      },
      _meta: {
        ui: {
          resourceUri: MIC_APP_RESOURCE_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            {
              type: 'aux_pane',
              title: 'Make It Clear',
              hideFloatingComposer: true,
            },
          ],
        },
      },
    },
    async (args, extra) => {
      const session = store.openSession({
        imagePath: args.imagePath,
        demo: args.demo,
        title: args.title,
        sessionId: args.sessionId,
      });

      const needsFallback = handshake !== null && !handshake.supportsEmbeddedUi;
      const shouldWait = needsFallback && Boolean(options.waitOnFallback);
      let fallbackUrl: string | undefined;
      if (needsFallback) {
        fallbackUrl = await fallback.createSessionUrl(session.sessionId, shouldWait);
      }

      if (shouldWait && fallbackUrl) {
        if (!options.noBrowser) {
          openUrlInBrowser(fallbackUrl);
        }
        const submitted = await fallback.waitForSubmission(
          session.sessionId,
          options.waitTimeoutMs ?? 240_000,
          extra?.signal
        );
        if (submitted) {
          const { structured: subStructured, textOutput } =
            formatSubmissionForAgent(submitted);
          return {
            content: [
              {
                type: 'text',
                text: `用户已在 Make It Clear 编辑器中完成标注并提交，无需再调用 mic_get：\n\n${textOutput}`,
              },
            ],
            structuredContent: {
              ...subStructured,
              mode: 'local_fallback_submitted',
              fallbackUrl,
              resourceUri: MIC_APP_RESOURCE_URI,
            },
          };
        }
      }

      const structured = {
        sessionId: session.sessionId,
        imageVersion: session.imageVersion,
        imageName: session.imageName,
        width: session.width,
        height: session.height,
        mimeType: session.mimeType,
        isDemo: session.isDemo,
        latestRevision: session.latestRevision,
        draftCount: session.draftAnnotations.length,
        resourceUri: MIC_APP_RESOURCE_URI,
        ...(fallbackUrl ? { fallbackUrl, mode: 'local_fallback' } : { mode: 'mcp_app' }),
      };

      const lines = [
        `已在 Make It Clear 中打开图片：${session.imageName}${session.isDemo ? '（内置测试样图）' : ''}`,
        `- sessionId: ${session.sessionId}`,
        `- imageVersion: ${session.imageVersion}`,
        `- 原图尺寸: ${session.width} × ${session.height} px`,
        `- 请在 Make It Clear 界面中点选位置、输入修改意见（可选框选范围），完成后点击「提交给 Agent」。`,
      ];
      if (fallbackUrl) {
        lines.push(
          `- [降级模式] 当前宿主未声明 MCP Apps UI，请打开本地编辑页：${fallbackUrl}`
        );
      }

      return {
        content: [{ type: 'text', text: lines.join('\n') }],
        structuredContent: structured,
      };
    }
  );

  // 3. mic_get_session_media — App-only tool to fetch controlled image data + drafts
  server.registerTool(
    'mic_get_session_media',
    {
      title: 'Load MIC session image and draft',
      description: 'App-only tool that returns the controlled image data URL and current draft annotations for a session.',
      inputSchema: {
        sessionId: z.string().regex(SESSION_ID_REGEX),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async ({ sessionId }) => {
      const { session, dataUrl, isPreview } = store.getSessionMedia(sessionId);
      const latestSubmission =
        session.submissions.length > 0
          ? session.submissions[session.submissions.length - 1]
          : null;

      const structured = {
        sessionId: session.sessionId,
        imageVersion: session.imageVersion,
        imageName: session.imageName,
        width: session.width,
        height: session.height,
        mimeType: session.mimeType,
        isDemo: session.isDemo,
        isPreview,
        dataUrl,
        draftAnnotations: session.draftAnnotations,
        latestRevision: session.latestRevision,
        latestSubmissionId: latestSubmission?.submissionId ?? null,
      };

      return {
        content: [
          {
            type: 'text',
            text: `Loaded media for session ${session.sessionId} (${session.width}x${session.height})`,
          },
        ],
        structuredContent: structured,
      };
    }
  );

  // 4. mic_save_draft — App-only tool to eagerly persist draft edits on server
  server.registerTool(
    'mic_save_draft',
    {
      title: 'Save MIC draft annotations',
      description: 'App-only tool that persists draft annotations to the local MIC session store.',
      inputSchema: {
        sessionId: z.string().regex(SESSION_ID_REGEX),
        imageVersion: z.string().min(1),
        annotations: z.array(AnnotationInputSchema),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async ({ sessionId, imageVersion, annotations }) => {
      const result = store.saveDraft(sessionId, imageVersion, annotations);
      return {
        content: [
          {
            type: 'text',
            text: `Saved ${result.draftCount} draft annotation(s) for ${sessionId}.`,
          },
        ],
        structuredContent: result,
      };
    }
  );

  // 5. mic_submit — App-only tool to commit a revision of annotations
  server.registerTool(
    'mic_submit',
    {
      title: 'Submit MIC annotations',
      description:
        'App-only tool called by the Make It Clear editor when the user clicks Submit. Validates sessionId and imageVersion, saves an immutable revision snapshot, and returns a submission receipt.',
      inputSchema: {
        sessionId: z.string().regex(SESSION_ID_REGEX),
        imageVersion: z.string().min(1),
        revision: z.number().int().min(1),
        annotations: z.array(AnnotationInputSchema),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async ({ sessionId, imageVersion, revision, annotations }) => {
      const { submission, deduplicated } = store.submit({
        sessionId,
        imageVersion,
        revision,
        annotations,
      });

      const agentCommand = `请调用 mic_get 读取我刚提交的 Make It Clear 批注（sessionId: ${submission.sessionId}, revision: ${submission.revision}），先简要复述你理解的修改意图，然后立即按批注直接修改原图并把改好的新图片返回给我，无需再向我确认是否继续。`;
      const structured = {
        ok: true,
        deduplicated,
        submissionId: submission.submissionId,
        sessionId: submission.sessionId,
        imageVersion: submission.imageVersion,
        revision: submission.revision,
        itemCount: submission.payload.items.length,
        summaryText: submission.summaryText,
        agentCommand,
      };

      return {
        content: [
          {
            type: 'text',
            text: deduplicated
              ? `Duplicate submission ignored for ${sessionId} rev ${revision} (${submission.submissionId}).`
              : `Submitted ${submission.payload.items.length} annotation(s) for ${sessionId} rev ${revision} (${submission.submissionId}).`,
          },
        ],
        structuredContent: structured,
      };
    }
  );

  // 6. mic_get — Agent calls this to read the exact submitted annotations
  server.registerTool(
    'mic_get',
    {
      title: 'Read Make It Clear annotations',
      description:
        'Read the submitted structured annotations, original image dimensions, normalized and pixel coordinates (top-left origin), scope boxes, and controlled image path for a specific Make It Clear sessionId and optional revision. Never reads from another session.',
      inputSchema: {
        sessionId: z
          .string()
          .regex(SESSION_ID_REGEX, 'A valid Make It Clear sessionId (e.g. mic_...) is required.')
          .describe('The exact MIC sessionId returned by mic_open or included in the submission message.'),
        revision: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe('Optional revision number to read. Defaults to the latest submitted revision of this sessionId.'),
      },
    },
    async ({ sessionId, revision }) => {
      const submission = store.getSubmission(sessionId, revision);
      const { structured, textOutput } = formatSubmissionForAgent(submission);

      return {
        content: [{ type: 'text', text: textOutput }],
        structuredContent: structured,
      };
    }
  );

  // 7. mic_clear_session — Single-session cleanup ONLY (requires explicit valid sessionId)
  server.registerTool(
    'mic_clear_session',
    {
      title: 'Clear a specific Make It Clear session',
      description:
        'Delete ONE specific Make It Clear session by its exact `sessionId`. `sessionId` is mandatory; omitting it is rejected to prevent accidental clearing of other user sessions.',
      inputSchema: {
        sessionId: z
          .string()
          .min(1)
          .regex(
            SESSION_ID_REGEX,
            'A valid Make It Clear sessionId (e.g. mic_...) is required. Bulk clearing without sessionId is disabled.'
          )
          .describe('Exact Make It Clear sessionId (e.g. mic_...) to delete.'),
      },
    },
    async ({ sessionId }) => {
      const result = store.clearSession(sessionId);
      return {
        content: [
          {
            type: 'text',
            text: `Cleared Make It Clear session ${result.sessionId}.`,
          },
        ],
        structuredContent: result,
      };
    }
  );

  return {
    server,
    store,
    fallback,
    getHandshake: () => handshake,
  };
}

function parseCliArgs(argv: string[]): CreateMicServerOptions {
  let dataDir = path.join(os.homedir(), '.make-it-clear-mcp');
  let appHtmlPath: string | undefined;
  let waitOnFallback = false;
  let waitTimeoutMs: number | undefined;
  let noBrowser = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--data-dir=')) {
      dataDir = arg.slice('--data-dir='.length);
    } else if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = argv[++i];
    } else if (arg.startsWith('--app-html=')) {
      appHtmlPath = arg.slice('--app-html='.length);
    } else if (arg === '--app-html' && argv[i + 1]) {
      appHtmlPath = argv[++i];
    } else if (arg === '--wait-on-fallback') {
      waitOnFallback = true;
    } else if (arg === '--no-browser') {
      noBrowser = true;
    } else if (arg.startsWith('--wait-timeout-ms=')) {
      const parsed = Number(arg.slice('--wait-timeout-ms='.length));
      if (Number.isFinite(parsed) && parsed > 0) waitTimeoutMs = parsed;
    } else if (arg === '--wait-timeout-ms' && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed > 0) waitTimeoutMs = parsed;
    }
  }

  return { dataDir, appHtmlPath, waitOnFallback, waitTimeoutMs, noBrowser };
}

function sameEntry(): boolean {
  if (!process.argv[1]) return false;
  try {
    const script = fs.realpathSync.native(process.argv[1]);
    const entry = fs.realpathSync.native(fileURLToPath(import.meta.url));
    return path.relative(script, entry) === '';
  } catch {
    return false;
  }
}
const isMain = sameEntry();

if (isMain) {
  const cliOptions = parseCliArgs(process.argv.slice(2));
  const { server, fallback } = createMicMcpServer(cliOptions);
  const transport = new StdioServerTransport();

  let closing = false;
  const cleanup = async () => {
    if (closing) return;
    closing = true;
    fallback.close();
    process.stdin.pause();
    await server.close().catch((err) => console.error(err));
  };
  process.once('SIGINT', cleanup);
  process.once('SIGTERM', cleanup);
  process.stdin.once('end', cleanup);
  process.stdin.once('close', cleanup);

  await server.connect(transport);
}
