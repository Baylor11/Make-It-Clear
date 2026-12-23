import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Annotation, ScopeShape, ScopeTargetMode } from '../types/annotation';
import {
  buildStructuredExportPayload,
  type StructuredAnnotationItem,
  type StructuredExportPayload,
} from '../utils/structuredExport';
import {
  generateThreeBlueBarsPng,
  inspectImageBuffer,
  readAndInspectImageFile,
} from './imageUtils';

export const SESSION_ID_REGEX = /^mic_[a-zA-Z0-9_-]{4,64}$/;
export const CONFIRM_CLEAR_ALL_TOKEN = 'CONFIRM_CLEAR_ALL_MIC_SESSIONS';

export function assertValidSessionId(sessionId: unknown): asserts sessionId is string {
  if (typeof sessionId !== 'string' || !SESSION_ID_REGEX.test(sessionId)) {
    throw new Error(
      `Invalid or missing sessionId. A valid Make It Clear sessionId matching ${SESSION_ID_REGEX} is required.`
    );
  }
}

export interface MicNormalizedScopeRect {
  kind: 'rect';
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MicSubmissionItem extends StructuredAnnotationItem {
  anchor: StructuredAnnotationItem['anchor'] & {
    normX: number;
    normY: number;
  };
  normalizedScope: MicNormalizedScopeRect | null;
}

export interface MicSubmission {
  submissionId: string;
  sessionId: string;
  imageVersion: string;
  revision: number;
  submittedAt: string;
  coordinateOrigin: 'top-left';
  image: {
    name: string;
    width: number;
    height: number;
    mimeType: 'image/png' | 'image/jpeg';
    isDemo: boolean;
    controlledImagePath: string;
    sourceRef?: string;
  };
  annotations: Annotation[];
  payload: Omit<StructuredExportPayload, 'items'> & {
    items: MicSubmissionItem[];
  };
  summaryText: string;
  payloadHash: string;
}

export interface MicSessionRecord {
  sessionId: string;
  createdAt: string;
  updatedAt: string;
  imageName: string;
  imageVersion: string;
  mimeType: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
  isDemo: boolean;
  controlledImagePath: string;
  sourceRef?: string;
  draftAnnotations: Annotation[];
  latestRevision: number;
  submissions: MicSubmission[];
}

export interface MicAnnotationInput {
  id: string;
  x: number;
  y: number;
  text: string;
  scopeShape?: ScopeShape;
  scopeTargetMode?: ScopeTargetMode;
  createdAt?: number;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function roundNorm(v: number): number {
  return Math.round(clamp01(v) * 1000000) / 1000000;
}

function normalizeAnnotationInput(input: MicAnnotationInput): Annotation {
  const x = clamp01(input.x);
  const y = clamp01(input.y);
  let scopeShape: ScopeShape | undefined;

  if (input.scopeShape) {
    if (input.scopeShape.kind === 'rect') {
      const rx = clamp01(input.scopeShape.x);
      const ry = clamp01(input.scopeShape.y);
      const rw = Math.max(0.001, Math.min(1 - rx, clamp01(input.scopeShape.width)));
      const rh = Math.max(0.001, Math.min(1 - ry, clamp01(input.scopeShape.height)));
      scopeShape = {
        kind: 'rect',
        x: rx,
        y: ry,
        width: rw,
        height: rh,
      };
    } else if (input.scopeShape.kind === 'circle') {
      scopeShape = {
        kind: 'circle',
        cx: clamp01(input.scopeShape.cx),
        cy: clamp01(input.scopeShape.cy),
        radiusPx: Math.max(1, input.scopeShape.radiusPx),
      };
    } else if (input.scopeShape.kind === 'ellipse') {
      scopeShape = {
        kind: 'ellipse',
        cx: clamp01(input.scopeShape.cx),
        cy: clamp01(input.scopeShape.cy),
        rxPx: Math.max(1, input.scopeShape.rxPx),
        ryPx: Math.max(1, input.scopeShape.ryPx),
        rotationDeg: input.scopeShape.rotationDeg,
      };
    }
  }

  return {
    id: String(input.id || crypto.randomUUID()),
    x,
    y,
    text: String(input.text ?? ''),
    scopeShape,
    scopeTargetMode:
      input.scopeTargetMode === 'region_only' ? 'region_only' : 'whole_object',
    createdAt: typeof input.createdAt === 'number' ? input.createdAt : Date.now(),
  };
}

function formatSubmissionSummary(
  session: MicSessionRecord,
  revision: number,
  items: MicSubmissionItem[]
): string {
  const lines: string[] = [
    `Make It Clear 批注提交（rev ${revision}）`,
    `图片：${session.imageName}${session.isDemo ? '（内置测试样图）' : ''}`,
    `原图尺寸：${session.width} × ${session.height} px（坐标原点：左上角 top-left）`,
    `批注条数：${items.length}`,
  ];

  for (const item of items) {
    const scopeDesc = item.scope
      ? item.scope.kind === 'rect'
        ? `；范围：矩形框 (${item.scope.x1Px}, ${item.scope.y1Px})–(${item.scope.x2Px}, ${item.scope.y2Px}) px [${item.semantics.badgeLabel} · ${item.semantics.targetModeLabel}]`
        : item.scope.kind === 'circle'
          ? `；范围：圆形中心 (${item.scope.cxPx}, ${item.scope.cyPx}) 半径 ${item.scope.radiusPx} px [${item.semantics.badgeLabel} · ${item.semantics.targetModeLabel}]`
          : `；范围：椭圆中心 (${item.scope.cxPx}, ${item.scope.cyPx}) [${item.semantics.badgeLabel} · ${item.semantics.targetModeLabel}]`
      : `；范围：${item.semantics.badgeLabel}`;

    const text = item.userText || '（未填写修改意见）';
    lines.push(
      `${item.number}. 定位 (${item.anchor.px}, ${item.anchor.py}) px / 归一化 (${item.anchor.normX}, ${item.anchor.normY}) [${item.anchor.region}]${scopeDesc}\n   意见：${text}`
    );
  }

  return lines.join('\n');
}

const MAX_DIRECT_MEDIA_BYTES = 450 * 1024;
const TARGET_PREVIEW_BYTES = 420 * 1024;
const PREVIEW_TIERS: Array<[number, number]> = [
  [1600, 82],
  [1200, 72],
  [960, 62],
  [800, 56],
];

function generatePreviewJpeg(srcPath: string, destPath: string, maxDim: number, quality: number): boolean {
  try {
    if (process.platform === 'darwin') {
      execFileSync(
        '/usr/bin/sips',
        ['-Z', String(maxDim), '-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality), srcPath, '--out', destPath],
        { stdio: 'ignore', timeout: 15_000 }
      );
      return fs.existsSync(destPath) && fs.statSync(destPath).size > 0;
    }
    if (process.platform === 'win32') {
      const sysPs = process.env.SystemRoot
        ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
        : '';
      const psBin = sysPs && fs.existsSync(sysPs) ? sysPs : 'powershell.exe';
      const psScript = [
        'Add-Type -AssemblyName System.Drawing;',
        '$src = $env:MIC_SRC; $dst = $env:MIC_DST; $maxDim = [int]$env:MIC_MAX_DIM; $qual = [long]$env:MIC_QUAL;',
        '$img = [System.Drawing.Image]::FromFile($src);',
        'try {',
        '  $w = $img.Width; $h = $img.Height; $scale = 1.0;',
        '  if ($w -gt $maxDim -or $h -gt $maxDim) { $scale = [Math]::Min($maxDim / $w, $maxDim / $h); }',
        '  $nw = [Math]::Max(1, [int][Math]::Round($w * $scale));',
        '  $nh = [Math]::Max(1, [int][Math]::Round($h * $scale));',
        '  $bmp = New-Object System.Drawing.Bitmap($nw, $nh);',
        '  try {',
        '    $g = [System.Drawing.Graphics]::FromImage($bmp);',
        '    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic;',
        '    $g.DrawImage($img, 0, 0, $nw, $nh);',
        '    $g.Dispose();',
        '    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" } | Select-Object -First 1;',
        '    $ep = New-Object System.Drawing.Imaging.EncoderParameters(1);',
        '    $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, $qual);',
        '    $bmp.Save($dst, $codec, $ep);',
        '  } finally { $bmp.Dispose(); }',
        '} finally { $img.Dispose(); }',
      ].join(' ');
      execFileSync(psBin, ['-NoProfile', '-NonInteractive', '-Command', psScript], {
        stdio: 'ignore',
        timeout: 20_000,
        windowsHide: true,
        env: {
          ...process.env,
          MIC_SRC: srcPath,
          MIC_DST: destPath,
          MIC_MAX_DIM: String(maxDim),
          MIC_QUAL: String(quality),
        },
      });
      return fs.existsSync(destPath) && fs.statSync(destPath).size > 0;
    }
    for (const bin of ['magick', 'convert']) {
      try {
        execFileSync(
          bin,
          [srcPath, '-resize', `${maxDim}x${maxDim}>`, '-quality', String(quality), destPath],
          { stdio: 'ignore', timeout: 15_000 }
        );
        if (fs.existsSync(destPath) && fs.statSync(destPath).size > 0) {
          return true;
        }
      } catch {
        // Try next converter
      }
    }
  } catch {
    // Graceful fallback to original image
  }
  return false;
}

export class MicSessionStore {
  readonly dataDir: string;
  readonly imagesDir: string;
  readonly sessionsDir: string;
  readonly samplePath: string;
  private sessions = new Map<string, MicSessionRecord>();
  private lastOpenedSessionId: string | null = null;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    this.imagesDir = path.join(this.dataDir, 'images');
    this.sessionsDir = path.join(this.dataDir, 'sessions');
    this.samplePath = path.join(this.imagesDir, 'sample-three-bars-1200x800.png');
    fs.mkdirSync(this.imagesDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(this.sessionsDir, { recursive: true, mode: 0o700 });
    this.loadExistingSessions();
  }

  private loadExistingSessions(): void {
    try {
      const files = fs.readdirSync(this.sessionsDir).filter((f) => f.endsWith('.json'));
      let latestUpdated = '';
      for (const file of files) {
        try {
          const raw = fs.readFileSync(path.join(this.sessionsDir, file), 'utf8');
          const parsed = JSON.parse(raw) as MicSessionRecord;
          if (
            parsed &&
            typeof parsed.sessionId === 'string' &&
            SESSION_ID_REGEX.test(parsed.sessionId) &&
            fs.existsSync(parsed.controlledImagePath)
          ) {
            this.sessions.set(parsed.sessionId, parsed);
            if (!latestUpdated || parsed.updatedAt > latestUpdated) {
              latestUpdated = parsed.updatedAt;
              this.lastOpenedSessionId = parsed.sessionId;
            }
          }
        } catch {
          // Ignore corrupted session files
        }
      }
    } catch {
      // Ignore if directory cannot be read
    }
  }

  private persistSession(session: MicSessionRecord): void {
    assertValidSessionId(session.sessionId);
    const target = path.join(this.sessionsDir, `${session.sessionId}.json`);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(session, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, target);
  }

  ensureSampleImage(): string {
    if (!fs.existsSync(this.samplePath)) {
      const buf = generateThreeBlueBarsPng();
      fs.writeFileSync(this.samplePath, buf, { mode: 0o600 });
    }
    return this.samplePath;
  }

  openSession(options: {
    imagePath?: string;
    demo?: boolean;
    title?: string;
    sessionId?: string;
    cwd?: string;
  }): MicSessionRecord {
    if (options.sessionId !== undefined) {
      assertValidSessionId(options.sessionId);
      const existing = this.sessions.get(options.sessionId);
      if (!existing) {
        throw new Error(`Session not found or expired: ${options.sessionId}`);
      }
      if (!fs.existsSync(existing.controlledImagePath)) {
        throw new Error(`Controlled image missing for session: ${options.sessionId}`);
      }
      existing.updatedAt = new Date().toISOString();
      this.lastOpenedSessionId = existing.sessionId;
      this.persistSession(existing);
      return existing;
    }

    if (!options.imagePath && options.demo === undefined) {
      if (this.lastOpenedSessionId) {
        const recent = this.sessions.get(this.lastOpenedSessionId);
        if (recent && fs.existsSync(recent.controlledImagePath)) {
          return recent;
        }
      }
      options = { ...options, demo: true };
    }

    let buffer: Buffer;
    let imageName: string;
    let isDemo = false;
    let sourceRef: string | undefined;

    if (options.demo || !options.imagePath) {
      const sampleFile = this.ensureSampleImage();
      buffer = fs.readFileSync(sampleFile);
      imageName = options.title?.trim() || 'sample-three-bars-1200x800.png';
      isDemo = true;
    } else {
      const resolvedPath = path.isAbsolute(options.imagePath)
        ? options.imagePath
        : path.resolve(options.cwd || process.cwd(), options.imagePath);
      const loaded = readAndInspectImageFile(resolvedPath);
      buffer = loaded.buffer;
      imageName = options.title?.trim() || path.basename(resolvedPath);
      sourceRef = resolvedPath;
    }

    const meta = inspectImageBuffer(buffer);
    // Controlled content-addressed copy; user original image at sourceRef is NEVER modified or overwritten
    const controlledImagePath = path.join(
      this.imagesDir,
      `${meta.imageVersion}.${meta.ext}`
    );

    if (!fs.existsSync(controlledImagePath)) {
      fs.writeFileSync(controlledImagePath, buffer, { mode: 0o600 });
    }

    const now = new Date().toISOString();
    const sessionId = `mic_${crypto.randomBytes(6).toString('hex')}`;
    const record: MicSessionRecord = {
      sessionId,
      createdAt: now,
      updatedAt: now,
      imageName,
      imageVersion: meta.imageVersion,
      mimeType: meta.mimeType,
      width: meta.width,
      height: meta.height,
      isDemo,
      controlledImagePath,
      sourceRef,
      draftAnnotations: [],
      latestRevision: 0,
      submissions: [],
    };

    this.sessions.set(sessionId, record);
    this.lastOpenedSessionId = sessionId;
    this.persistSession(record);
    return record;
  }

  getSession(sessionId: string): MicSessionRecord {
    assertValidSessionId(sessionId);
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session not found or expired: ${sessionId}`);
    }
    return session;
  }

  getSessionMedia(sessionId: string): {
    session: MicSessionRecord;
    dataUrl: string;
    isPreview: boolean;
  } {
    const session = this.getSession(sessionId);
    if (!fs.existsSync(session.controlledImagePath)) {
      throw new Error(`Controlled image file missing for session: ${sessionId}`);
    }
    const origBuf = fs.readFileSync(session.controlledImagePath);
    if (origBuf.length > MAX_DIRECT_MEDIA_BYTES) {
      const previewPath = path.join(this.imagesDir, `${session.imageVersion}-preview.jpg`);
      if (!fs.existsSync(previewPath)) {
        const tmpPath = `${previewPath}.${process.pid}.${Date.now()}.tmp.jpg`;
        try {
          let ok = false;
          for (const [maxDim, quality] of PREVIEW_TIERS) {
            ok = generatePreviewJpeg(session.controlledImagePath, tmpPath, maxDim, quality);
            if (ok && fs.statSync(tmpPath).size <= TARGET_PREVIEW_BYTES) {
              break;
            }
          }
          if (ok && fs.statSync(tmpPath).size < origBuf.length) {
            fs.renameSync(tmpPath, previewPath);
          } else if (fs.existsSync(tmpPath)) {
            fs.unlinkSync(tmpPath);
          }
        } catch {
          if (fs.existsSync(tmpPath)) {
            try {
              fs.unlinkSync(tmpPath);
            } catch {
              // Ignore
            }
          }
        }
      }
      if (fs.existsSync(previewPath)) {
        const previewBuf = fs.readFileSync(previewPath);
        if (previewBuf.length > 0 && previewBuf.length < origBuf.length) {
          return {
            session,
            dataUrl: `data:image/jpeg;base64,${previewBuf.toString('base64')}`,
            isPreview: true,
          };
        }
      }
    }
    const dataUrl = `data:${session.mimeType};base64,${origBuf.toString('base64')}`;
    return { session, dataUrl, isPreview: false };
  }

  saveDraft(
    sessionId: string,
    imageVersion: string,
    annotations: MicAnnotationInput[]
  ): { sessionId: string; imageVersion: string; draftCount: number; updatedAt: string } {
    const session = this.getSession(sessionId);
    if (session.imageVersion !== imageVersion) {
      throw new Error(
        `Image version mismatch for session ${sessionId}: expected ${session.imageVersion}, got ${imageVersion}`
      );
    }
    session.draftAnnotations = annotations.map(normalizeAnnotationInput);
    session.updatedAt = new Date().toISOString();
    this.persistSession(session);
    return {
      sessionId: session.sessionId,
      imageVersion: session.imageVersion,
      draftCount: session.draftAnnotations.length,
      updatedAt: session.updatedAt,
    };
  }

  submit(params: {
    sessionId: string;
    imageVersion: string;
    revision: number;
    annotations: MicAnnotationInput[];
  }): { submission: MicSubmission; deduplicated: boolean } {
    const session = this.getSession(params.sessionId);
    if (session.imageVersion !== params.imageVersion) {
      throw new Error(
        `Image version mismatch for session ${params.sessionId}: expected ${session.imageVersion}, got ${params.imageVersion}`
      );
    }
    if (!Number.isInteger(params.revision) || params.revision < 1) {
      throw new Error(`Invalid revision: ${params.revision}. Must be a positive integer.`);
    }

    const normalizedAnnotations = params.annotations.map(normalizeAnnotationInput);
    const payloadHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify(
          normalizedAnnotations.map((a) => ({
            id: a.id,
            x: roundNorm(a.x),
            y: roundNorm(a.y),
            text: a.text.trim(),
            scopeShape: a.scopeShape ?? null,
            scopeTargetMode: a.scopeTargetMode ?? 'whole_object',
          }))
        )
      )
      .digest('hex')
      .slice(0, 16);

    const existingRev = session.submissions.find((s) => s.revision === params.revision);
    if (existingRev) {
      if (existingRev.payloadHash === payloadHash) {
        return { submission: existingRev, deduplicated: true };
      }
      throw new Error(
        `Revision ${params.revision} already exists for session ${params.sessionId} with different content. Increment revision to submit updates.`
      );
    }

    if (params.revision <= session.latestRevision) {
      throw new Error(
        `Stale revision ${params.revision} (latest is ${session.latestRevision}).`
      );
    }

    const basePayload = buildStructuredExportPayload(
      {
        name: session.imageName,
        width: session.width,
        height: session.height,
      },
      normalizedAnnotations
    );

    const enrichedItems: MicSubmissionItem[] = basePayload.items.map((item, idx) => {
      const ann = normalizedAnnotations[idx];
      const normalizedScope: MicNormalizedScopeRect | null =
        ann.scopeShape?.kind === 'rect'
          ? {
              kind: 'rect',
              x: roundNorm(ann.scopeShape.x),
              y: roundNorm(ann.scopeShape.y),
              width: roundNorm(ann.scopeShape.width),
              height: roundNorm(ann.scopeShape.height),
            }
          : null;

      return {
        ...item,
        anchor: {
          ...item.anchor,
          normX: roundNorm(ann.x),
          normY: roundNorm(ann.y),
        },
        normalizedScope,
      };
    });

    const summaryText = formatSubmissionSummary(session, params.revision, enrichedItems);
    const submission: MicSubmission = {
      submissionId: `sub_${crypto.randomBytes(6).toString('hex')}`,
      sessionId: session.sessionId,
      imageVersion: session.imageVersion,
      revision: params.revision,
      submittedAt: new Date().toISOString(),
      coordinateOrigin: 'top-left',
      image: {
        name: session.imageName,
        width: session.width,
        height: session.height,
        mimeType: session.mimeType,
        isDemo: session.isDemo,
        controlledImagePath: session.controlledImagePath,
        sourceRef: session.sourceRef,
      },
      annotations: normalizedAnnotations,
      payload: {
        ...basePayload,
        items: enrichedItems,
      },
      summaryText,
      payloadHash,
    };

    session.draftAnnotations = normalizedAnnotations;
    session.latestRevision = params.revision;
    session.submissions.push(submission);
    session.updatedAt = submission.submittedAt;
    this.persistSession(session);

    return { submission, deduplicated: false };
  }

  getSubmission(sessionId: string, revision?: number): MicSubmission {
    const session = this.getSession(sessionId);
    if (session.submissions.length === 0) {
      throw new Error(
        `No submitted annotations yet for session ${sessionId} (draft count: ${session.draftAnnotations.length}). Ask the user to click "提交给 Agent" in Make It Clear first.`
      );
    }

    if (revision !== undefined) {
      const match = session.submissions.find((s) => s.revision === revision);
      if (!match) {
        throw new Error(
          `Revision ${revision} not found for session ${sessionId}. Latest revision is ${session.latestRevision}.`
        );
      }
      return match;
    }

    return session.submissions[session.submissions.length - 1];
  }

  /**
   * Deletes ONLY the explicitly specified sessionId.
   * Omitting sessionId is strictly rejected to prevent accidental bulk deletion.
   */
  clearSession(sessionId: string): { sessionId: string; clearedCount: number } {
    assertValidSessionId(sessionId);
    if (!this.sessions.has(sessionId)) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    this.sessions.delete(sessionId);
    const file = path.join(this.sessionsDir, `${sessionId}.json`);
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
    if (this.lastOpenedSessionId === sessionId) {
      this.lastOpenedSessionId = null;
    }
    return { sessionId, clearedCount: 1 };
  }

  /**
   * Separate explicit bulk-clear operation requiring CONFIRM_CLEAR_ALL_TOKEN.
   * Not exposed via default mic_clear_session tool.
   */
  clearAllSessions(options: { confirm: string }): { clearedCount: number } {
    if (!options || options.confirm !== CONFIRM_CLEAR_ALL_TOKEN) {
      throw new Error(
        `Refusing to clear all sessions without explicit confirmation token (${CONFIRM_CLEAR_ALL_TOKEN}).`
      );
    }
    const count = this.sessions.size;
    for (const id of this.sessions.keys()) {
      const file = path.join(this.sessionsDir, `${id}.json`);
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
      }
    }
    this.sessions.clear();
    this.lastOpenedSessionId = null;
    return { clearedCount: count };
  }
}
