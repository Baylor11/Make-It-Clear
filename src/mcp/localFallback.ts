import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { MicAnnotationInput, MicSessionStore, MicSubmission } from './sessionStore';

export type FallbackDeliveryStatus =
  | 'delivered_to_waiter'
  | 'saved_local_manual_followup';

interface FallbackTokenEntry {
  sessionId: string;
  expiresAt: number;
  autoDeliver: boolean;
}

interface SubmissionWaiter {
  resolve: (submission: MicSubmission | null) => void;
  timer: NodeJS.Timeout;
  cleanupAbort?: () => void;
}

const TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_POST_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB

const SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

/**
 * Loopback-only HTTP fallback editor for MCP hosts that do NOT support MCP Apps UI.
 * - Binds strictly to 127.0.0.1 on an ephemeral port.
 * - Uses short-lived 144-bit CSPRNG tokens; never accepts arbitrary filesystem paths via URL.
 * - Enforces loopback Host & Origin validation on mutating POST endpoints.
 */
export class LocalFallbackServer {
  private server: http.Server | null = null;
  private port: number | null = null;
  private tokens = new Map<string, FallbackTokenEntry>();
  private waiters = new Map<string, SubmissionWaiter[]>();
  private store: MicSessionStore;
  private getHtml: () => string;

  constructor(store: MicSessionStore, getHtml: () => string) {
    this.store = store;
    this.getHtml = getHtml;
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [token, entry] of this.tokens.entries()) {
      if (entry.expiresAt <= now) {
        this.tokens.delete(token);
      }
    }
  }

  private resolveTokenEntry(token: string | null): FallbackTokenEntry | null {
    this.pruneExpired();
    if (!token) return null;
    const entry = this.tokens.get(token);
    if (!entry || entry.expiresAt <= Date.now()) {
      return null;
    }
    return entry;
  }

  private resolveToken(token: string | null): string | null {
    return this.resolveTokenEntry(token)?.sessionId ?? null;
  }

  private isAllowedHost(hostHeader: string | undefined): boolean {
    if (!hostHeader) return true;
    const expectedPort = this.port;
    if (!expectedPort) return false;
    return (
      hostHeader === `127.0.0.1:${expectedPort}` ||
      hostHeader === `localhost:${expectedPort}`
    );
  }

  private isAllowedOrigin(originHeader: string | undefined): boolean {
    if (!originHeader) return true;
    const expectedPort = this.port;
    if (!expectedPort) return false;
    return (
      originHeader === `http://127.0.0.1:${expectedPort}` ||
      originHeader === `http://localhost:${expectedPort}`
    );
  }

  hasActiveWaiter(sessionId: string): boolean {
    const list = this.waiters.get(sessionId);
    return Boolean(list && list.length > 0);
  }

  private removeWaiter(sessionId: string, entry: SubmissionWaiter): boolean {
    const list = this.waiters.get(sessionId);
    if (!list) return false;
    const idx = list.indexOf(entry);
    if (idx < 0) return false;
    list.splice(idx, 1);
    if (list.length === 0) {
      this.waiters.delete(sessionId);
    }
    return true;
  }

  private notifyWaiters(sessionId: string, submission: MicSubmission): number {
    const list = this.waiters.get(sessionId);
    if (!list || list.length === 0) return 0;
    this.waiters.delete(sessionId);
    let deliveredCount = 0;
    for (const waiter of list) {
      clearTimeout(waiter.timer);
      waiter.cleanupAbort?.();
      waiter.resolve(submission);
      deliveredCount += 1;
    }
    return deliveredCount;
  }

  waitForSubmission(
    sessionId: string,
    timeoutMs = 240_000,
    signal?: AbortSignal
  ): Promise<MicSubmission | null> {
    if (signal?.aborted) {
      return Promise.resolve(null);
    }
    return new Promise<MicSubmission | null>((resolve) => {
      const entry: SubmissionWaiter = {
        resolve,
        timer: setTimeout(() => {
          if (this.removeWaiter(sessionId, entry)) {
            entry.cleanupAbort?.();
            resolve(null);
          }
        }, timeoutMs),
      };

      if (signal) {
        const onAbort = () => {
          if (this.removeWaiter(sessionId, entry)) {
            clearTimeout(entry.timer);
            entry.cleanupAbort?.();
            resolve(null);
          }
        };
        signal.addEventListener('abort', onAbort, { once: true });
        entry.cleanupAbort = () => signal.removeEventListener('abort', onAbort);
      }

      const list = this.waiters.get(sessionId) ?? [];
      list.push(entry);
      this.waiters.set(sessionId, list);
    });
  }

  async ensureStarted(): Promise<number> {
    if (this.server && this.port) {
      return this.port;
    }

    const server = http.createServer(async (req, res) => {
      try {
        if (!this.isAllowedHost(req.headers.host)) {
          res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden host.');
          return;
        }

        const url = new URL(req.url || '/', 'http://127.0.0.1');
        const token = url.searchParams.get('token');

        if (req.method === 'GET' && url.pathname === '/edit') {
          const tokenEntry = this.resolveTokenEntry(token);
          if (!tokenEntry) {
            res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Invalid or expired Make It Clear session token.');
            return;
          }
          const session = this.store.getSession(tokenEntry.sessionId);
          const bootstrap = JSON.stringify({
            mode: 'local_fallback',
            token,
            autoDeliver: tokenEntry.autoDeliver,
            sessionId: session.sessionId,
            imageVersion: session.imageVersion,
            imageName: session.imageName,
            width: session.width,
            height: session.height,
            mimeType: session.mimeType,
            isDemo: session.isDemo,
            latestRevision: session.latestRevision,
          });
          const safeBootstrap = bootstrap.replaceAll('<', '\\u003c');
          const html = this.getHtml().replace(
            '</head>',
            () => `<script>window.__MIC_FALLBACK__=${safeBootstrap};</script></head>`
          );
          res.writeHead(200, {
            ...SECURITY_HEADERS,
            'Content-Type': 'text/html; charset=utf-8',
          });
          res.end(html);
          return;
        }

        if (req.method === 'GET' && url.pathname === '/api/media') {
          const sessionId = this.resolveToken(token);
          if (!sessionId) {
            res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Invalid or expired token' }));
            return;
          }
          const { session, dataUrl, isPreview } = this.store.getSessionMedia(sessionId);
          res.writeHead(200, {
            ...SECURITY_HEADERS,
            'Content-Type': 'application/json',
          });
          res.end(
            JSON.stringify({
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
              hasActiveWaiter: this.hasActiveWaiter(session.sessionId),
            })
          );
          return;
        }

        if (
          req.method === 'POST' &&
          (url.pathname === '/api/draft' || url.pathname === '/api/submit')
        ) {
          if (!this.isAllowedOrigin(req.headers.origin)) {
            res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Cross-origin POST rejected' }));
            return;
          }

          const sessionId = this.resolveToken(token);
          if (!sessionId) {
            res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Invalid or expired token' }));
            return;
          }
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          for await (const chunk of req) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            totalBytes += buf.length;
            if (totalBytes > MAX_POST_BODY_BYTES) {
              res.writeHead(413, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Payload too large' }));
              return;
            }
            chunks.push(buf);
          }
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            imageVersion: string;
            revision?: number;
            annotations: MicAnnotationInput[];
          };

          if (url.pathname === '/api/draft') {
            const result = this.store.saveDraft(
              sessionId,
              body.imageVersion,
              body.annotations || []
            );
            res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
            return;
          }

          const { submission, deduplicated } = this.store.submit({
            sessionId,
            imageVersion: body.imageVersion,
            revision: body.revision ?? 1,
            annotations: body.annotations || [],
          });
          const deliveredWaiterCount = this.notifyWaiters(sessionId, submission);
          const deliveredToWaiter = deliveredWaiterCount > 0;
          const needsManualPrompt = !deliveredToWaiter;
          const deliveryStatus: FallbackDeliveryStatus = deliveredToWaiter
            ? 'delivered_to_waiter'
            : 'saved_local_manual_followup';

          res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              savedLocally: true,
              deliveredToWaiter,
              deliveredWaiterCount,
              needsManualPrompt,
              deliveryStatus,
              deduplicated,
              submissionId: submission.submissionId,
              sessionId: submission.sessionId,
              imageVersion: submission.imageVersion,
              revision: submission.revision,
              itemCount: submission.payload.items.length,
              summaryText: submission.summaryText,
              agentCommand: `请调用 mic_get 读取我刚提交的 Make It Clear 批注（sessionId: ${submission.sessionId}, revision: ${submission.revision}），先简要复述你理解的修改意图，然后立即按批注直接修改原图并把改好的新图片返回给我，无需再向我确认是否继续。`,
            })
          );
          return;
        }

        res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' });
        res.end('Not found');
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: message }));
      }
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });

    const address = server.address() as AddressInfo;
    this.server = server;
    this.port = address.port;
    return this.port;
  }

  async createSessionUrl(sessionId: string, autoDeliver = false): Promise<string> {
    const port = await this.ensureStarted();
    const token = crypto.randomBytes(18).toString('base64url');
    this.tokens.set(token, {
      sessionId,
      expiresAt: Date.now() + TOKEN_TTL_MS,
      autoDeliver,
    });
    return `http://127.0.0.1:${port}/edit?token=${token}`;
  }

  close(): void {
    for (const list of this.waiters.values()) {
      for (const w of list) {
        clearTimeout(w.timer);
        w.cleanupAbort?.();
        w.resolve(null);
      }
    }
    this.waiters.clear();
    this.server?.closeAllConnections();
    if (this.server) {
      this.server.close();
      this.server = null;
      this.port = null;
    }
    this.tokens.clear();
  }
}
