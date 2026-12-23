import type { ImageTabSession } from '../hooks/useMarkHereStore';
import type {
  AiExportMode,
  Annotation,
  CropRect,
  ScopeShape,
  ScopeTargetMode,
  TabViewState,
} from '../types/annotation';
import {
  CURRENT_PROJECT_SCHEMA_VERSION,
  type ProjectType,
  type StoredProjectRecord,
} from '../types/project';
import { deriveDefaultProjectName } from './projectStorage';
import { parsePptxBuffer } from './pptx/pptxParser';
import { validatePptSlideIntegrity } from './pptx/slideIntegrity';
import { createZipBlobFromParts, parseZipBytes } from './zipBuilder';

export const MICR_FILE_EXTENSION = '.micr';
export const MICR_FORMAT_ID = 'make-it-clear-project';
export const MICR_APP_VERSION = '0.4.1';

export const MAX_MICR_FILE_BYTES = 250 * 1024 * 1024; // 250 MiB total archive guard
export const MAX_MICR_IMAGE_BYTES = 35 * 1024 * 1024; // 35 MiB per image guard
export const MAX_MICR_IMAGE_COUNT = 50;
export const MAX_MICR_PPT_SLIDE_COUNT = 500;

export type MicrLimitKind = 'image_count' | 'image_bytes' | 'archive_bytes';

export class MicrLimitExceededError extends Error {
  readonly kind: MicrLimitKind;
  constructor(kind: MicrLimitKind, message: string) {
    super(message);
    this.name = 'MicrLimitExceededError';
    this.kind = kind;
  }
}

export function isMicrLimitExceededError(
  err: unknown
): err is MicrLimitExceededError {
  return (
    err instanceof MicrLimitExceededError ||
    (err instanceof Error && err.name === 'MicrLimitExceededError')
  );
}

/**
 * Shared boundary validator used by BOTH .micr export and .micr import
 * so every exported .micr file is guaranteed to satisfy import constraints.
 */
export function validateMicrImageBatchLimits(
  images: Array<{ displayName: string; byteSize: number }>
): void {
  if (images.length === 0) {
    throw new Error('项目不包含任何图片，无法处理');
  }
  if (images.length > MAX_MICR_IMAGE_COUNT) {
    throw new MicrLimitExceededError(
      'image_count',
      `单项目最多支持 ${MAX_MICR_IMAGE_COUNT} 张图片（当前为 ${images.length} 张）`
    );
  }
  for (const img of images) {
    if (img.byteSize > MAX_MICR_IMAGE_BYTES) {
      throw new MicrLimitExceededError(
        'image_bytes',
        `图片「${img.displayName}」体积超过 35 MiB 单图限制`
      );
    }
  }
}

export function validateMicrArchiveSize(byteLength: number): void {
  if (byteLength === 0) {
    throw new Error('项目文件为空');
  }
  if (byteLength > MAX_MICR_FILE_BYTES) {
    throw new MicrLimitExceededError(
      'archive_bytes',
      '项目文件超过 250 MiB 总归档上限，请拆分为多个项目后导出或导入'
    );
  }
}

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

interface MicrManifestImageEntry {
  imageId: string;
  assetPath: string;
  annotationsPath: string;
  name: string;
  displayName: string;
  mimeType: string;
  width: number;
  height: number;
  isDemo: boolean;
  cropRect?: CropRect;
  activeAnnotationId: string | null;
  viewState: TabViewState;
}

interface MicrManifestPptMeta {
  originalFileName: string;
  sourceAssetPath: string;
  slideWidth: number;
  slideHeight: number;
  aspectRatioLabel: string;
}

interface MicrManifest {
  format: typeof MICR_FORMAT_ID;
  fileExtension: typeof MICR_FILE_EXTENSION;
  schemaVersion: number;
  appVersion: string;
  exportedAt: number;
  projectId: string;
  projectName: string;
  projectType: ProjectType;
  aiExportMode: AiExportMode;
  activeImageId: string | null;
  images: MicrManifestImageEntry[];
  pptMeta?: MicrManifestPptMeta;
}

export interface ParsedMicrProject {
  projectName: string;
  projectType: ProjectType;
  aiExportMode: AiExportMode;
  activeImageId: string | null;
  pptSourceBlob?: Blob;
  pptMeta?: {
    originalFileName: string;
    slideWidth: number;
    slideHeight: number;
    aspectRatioLabel: string;
  };
  images: Array<{
    imageId: string;
    name: string;
    displayName: string;
    width: number;
    height: number;
    isDemo: boolean;
    blob?: Blob;
    annotations: Annotation[];
    cropRect?: CropRect;
    activeAnnotationId: string | null;
    viewState: TabViewState;
  }>;
}

export function isMicrFile(file: File): boolean {
  return file.name.toLowerCase().endsWith(MICR_FILE_EXTENSION);
}

export function sanitizeProjectFilename(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .slice(0, 64);
  return cleaned || 'make-it-clear-project';
}

function extensionForMime(mimeType: string, fallbackName: string): string {
  if (mimeType === 'image/png') return '.png';
  if (mimeType === 'image/jpeg') return '.jpg';
  if (mimeType === 'image/webp') return '.webp';
  const match = fallbackName.match(/\.(png|jpe?g|webp)$/i);
  return match ? match[0].toLowerCase() : '.png';
}

function detectImageMimeFromBytes(bytes: Uint8Array): string | null {
  if (bytes.byteLength < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function validateCropRect(raw: unknown): CropRect | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object') {
    throw new Error('项目文件中的裁剪数据格式无效');
  }
  const c = raw as Record<string, unknown>;
  if (
    !isFiniteNumber(c.x) ||
    !isFiniteNumber(c.y) ||
    !isFiniteNumber(c.width) ||
    !isFiniteNumber(c.height) ||
    c.width <= 0 ||
    c.height <= 0
  ) {
    throw new Error('项目文件中的裁剪区域数值异常');
  }
  return {
    x: Math.max(0, Math.min(1, c.x)),
    y: Math.max(0, Math.min(1, c.y)),
    width: Math.max(0.01, Math.min(1, c.width)),
    height: Math.max(0.01, Math.min(1, c.height)),
  };
}

function validateScopeShape(raw: unknown): ScopeShape | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object') return undefined;
  const s = raw as Record<string, unknown>;
  if (s.kind === 'rect') {
    if (
      isFiniteNumber(s.x) &&
      isFiniteNumber(s.y) &&
      isFiniteNumber(s.width) &&
      isFiniteNumber(s.height)
    ) {
      return { kind: 'rect', x: s.x, y: s.y, width: s.width, height: s.height };
    }
  } else if (s.kind === 'circle') {
    if (
      isFiniteNumber(s.cx) &&
      isFiniteNumber(s.cy) &&
      isFiniteNumber(s.radiusPx)
    ) {
      return { kind: 'circle', cx: s.cx, cy: s.cy, radiusPx: s.radiusPx };
    }
  } else if (s.kind === 'ellipse') {
    if (
      isFiniteNumber(s.cx) &&
      isFiniteNumber(s.cy) &&
      isFiniteNumber(s.rxPx) &&
      isFiniteNumber(s.ryPx)
    ) {
      return {
        kind: 'ellipse',
        cx: s.cx,
        cy: s.cy,
        rxPx: s.rxPx,
        ryPx: s.ryPx,
        rotationDeg: isFiniteNumber(s.rotationDeg) ? s.rotationDeg : 0,
      };
    }
  }
  return undefined;
}

function validateAnnotations(raw: unknown): Annotation[] {
  if (!Array.isArray(raw)) {
    throw new Error('项目文件中的批注数据格式无效');
  }
  return raw.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`第 ${idx + 1} 条批注数据损坏`);
    }
    const a = item as Record<string, unknown>;
    if (
      typeof a.id !== 'string' ||
      !isFiniteNumber(a.x) ||
      !isFiniteNumber(a.y) ||
      typeof a.text !== 'string'
    ) {
      throw new Error(`第 ${idx + 1} 条批注缺少必要字段`);
    }
    const scopeShape = validateScopeShape(a.scopeShape);
    const scopeRect =
      a.scopeRect && typeof a.scopeRect === 'object'
        ? validateCropRect(a.scopeRect)
        : undefined;
    const scopeTargetMode: ScopeTargetMode | undefined =
      a.scopeTargetMode === 'region_only'
        ? 'region_only'
        : a.scopeTargetMode === 'whole_object'
          ? 'whole_object'
          : undefined;

    return {
      id: a.id,
      x: Math.max(0, Math.min(1, a.x)),
      y: Math.max(0, Math.min(1, a.y)),
      text: a.text,
      ...(scopeShape ? { scopeShape } : {}),
      ...(scopeRect ? { scopeRect } : {}),
      ...(scopeTargetMode ? { scopeTargetMode } : {}),
      createdAt: isFiniteNumber(a.createdAt) ? a.createdAt : Date.now(),
    };
  });
}

function validateViewState(raw: unknown): TabViewState {
  if (!raw || typeof raw !== 'object') {
    return { zoomMode: 'fit', customScale: 1, scrollLeft: 0, scrollTop: 0 };
  }
  const v = raw as Record<string, unknown>;
  return {
    zoomMode: v.zoomMode === 'custom' ? 'custom' : 'fit',
    customScale: isFiniteNumber(v.customScale) ? v.customScale : 1,
    scrollLeft: isFiniteNumber(v.scrollLeft) ? v.scrollLeft : 0,
    scrollTop: isFiniteNumber(v.scrollTop) ? v.scrollTop : 0,
  };
}

/**
 * Builds a portable `.micr` ZIP Blob from a saved IndexedDB project record + its raw Blobs.
 */
export async function buildMicrBlobFromStoredProject(
  record: StoredProjectRecord,
  blobs: Map<string, Blob>,
  pptSourceBlob?: Blob,
  options?: { expectedSlideIds?: string[] }
): Promise<{ blob: Blob; filename: string }> {
  const parts: Array<{ name: string; content: Blob | string }> = [];
  const manifestImages: MicrManifestImageEntry[] = [];
  let manifestPptMeta: MicrManifestPptMeta | undefined;

  if (record.projectType === 'ppt' && record.pptMeta) {
    if (!(pptSourceBlob instanceof Blob) || pptSourceBlob.size === 0) {
      throw new Error('导出失败：缺少原始 PPTX 文件数据');
    }
    if (record.images.length === 0) {
      throw new Error('演示文稿不包含任何幻灯片页面，无法导出');
    }
    if (record.images.length > MAX_MICR_PPT_SLIDE_COUNT) {
      throw new Error(
        `演示文稿页数（${record.images.length} 页）超过单项目导出上限（${MAX_MICR_PPT_SLIDE_COUNT} 页）`
      );
    }

    let expectedSlideIds = options?.expectedSlideIds;
    if (!expectedSlideIds) {
      const buf = await pptSourceBlob.arrayBuffer();
      const deck = await parsePptxBuffer(buf, {
        fileName: record.pptMeta.originalFileName,
      });
      expectedSlideIds = deck.slides.map((s) => s.slideId);
    }
    validatePptSlideIntegrity(
      expectedSlideIds,
      record.images.map((s) => s.imageId)
    );

    const sourceAssetPath = 'source/presentation.pptx';
    parts.push({ name: sourceAssetPath, content: pptSourceBlob });

    manifestPptMeta = {
      originalFileName: record.pptMeta.originalFileName,
      sourceAssetPath,
      slideWidth: record.pptMeta.slideWidth,
      slideHeight: record.pptMeta.slideHeight,
      aspectRatioLabel: record.pptMeta.aspectRatioLabel,
    };

    record.images.forEach((slide, index) => {
      const padIdx = String(index + 1).padStart(3, '0');
      const annotationsPath = `annotations/${padIdx}-${slide.imageId}.json`;
      parts.push({
        name: annotationsPath,
        content: JSON.stringify(slide.annotations, null, 2),
      });
      manifestImages.push({
        imageId: slide.imageId,
        assetPath: '',
        annotationsPath,
        name: slide.name,
        displayName: slide.displayName,
        mimeType:
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        width: slide.width,
        height: slide.height,
        isDemo: false,
        cropRect: slide.cropRect,
        activeAnnotationId: slide.activeAnnotationId,
        viewState: slide.viewState,
      });
    });
  } else {
    const imageSizes = record.images.map((img) => {
      const rawBlob = blobs.get(img.imageId);
      if (!rawBlob) {
        throw new Error(`导出失败：缺少图片「${img.displayName}」的原始数据`);
      }
      return { displayName: img.displayName, byteSize: rawBlob.size };
    });
    validateMicrImageBatchLimits(imageSizes);

    record.images.forEach((img, index) => {
      const rawBlob = blobs.get(img.imageId)!;
      const padIdx = String(index + 1).padStart(2, '0');
      const ext = extensionForMime(img.mimeType || rawBlob.type, img.name);
      const assetPath = `assets/${padIdx}-${img.imageId}${ext}`;
      const annotationsPath = `annotations/${padIdx}-${img.imageId}.json`;

      parts.push({ name: assetPath, content: rawBlob });
      parts.push({
        name: annotationsPath,
        content: JSON.stringify(img.annotations, null, 2),
      });

      manifestImages.push({
        imageId: img.imageId,
        assetPath,
        annotationsPath,
        name: img.name,
        displayName: img.displayName,
        mimeType: img.mimeType || rawBlob.type || 'image/png',
        width: img.width,
        height: img.height,
        isDemo: Boolean(img.isDemo),
        cropRect: img.cropRect,
        activeAnnotationId: img.activeAnnotationId,
        viewState: img.viewState,
      });
    });
  }

  const manifest: MicrManifest = {
    format: MICR_FORMAT_ID,
    fileExtension: MICR_FILE_EXTENSION,
    schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
    appVersion: MICR_APP_VERSION,
    exportedAt: Date.now(),
    projectId: record.projectId,
    projectName: record.projectName,
    projectType: record.projectType || 'image',
    aiExportMode: record.aiExportMode,
    activeImageId: record.activeImageId,
    images: manifestImages,
    ...(manifestPptMeta ? { pptMeta: manifestPptMeta } : {}),
  };

  parts.unshift({
    name: 'manifest.json',
    content: JSON.stringify(manifest, null, 2),
  });

  const zipBlob = await createZipBlobFromParts(parts);
  validateMicrArchiveSize(zipBlob.size);
  const micrBlob = new Blob([zipBlob], {
    type: 'application/octet-stream',
  });
  const filename = `${sanitizeProjectFilename(record.projectName)}${MICR_FILE_EXTENSION}`;
  return { blob: micrBlob, filename };
}

/**
 * Losslessly splits an existing over-limit project (> 50 images or > 250 MiB archive)
 * into multiple independently re-importable `.micr` volumes.
 */
export async function buildSplitMicrBlobsFromStoredProject(
  record: StoredProjectRecord,
  blobs: Map<string, Blob>
): Promise<Array<{ blob: Blob; filename: string; imageCount: number }>> {
  if (record.images.length === 0) {
    throw new Error('项目不包含任何图片，无法导出');
  }
  // Validate individual image size limit upfront
  for (const img of record.images) {
    const rawBlob = blobs.get(img.imageId);
    if (!rawBlob) {
      throw new Error(`导出失败：缺少图片「${img.displayName}」的原始数据`);
    }
    if (rawBlob.size > MAX_MICR_IMAGE_BYTES) {
      throw new MicrLimitExceededError(
        'image_bytes',
        `图片「${img.displayName}」体积超过 35 MiB 单图限制`
      );
    }
  }

  // Partition into chunks satisfying both MAX_MICR_IMAGE_COUNT and safe archive size headroom (~220 MiB raw)
  const MAX_CHUNK_RAW_BYTES = 220 * 1024 * 1024;
  const chunks: Array<StoredProjectRecord['images']> = [];
  let currentChunk: StoredProjectRecord['images'] = [];
  let currentBytes = 0;

  for (const img of record.images) {
    const rawSize = blobs.get(img.imageId)!.size;
    if (
      currentChunk.length > 0 &&
      (currentChunk.length >= MAX_MICR_IMAGE_COUNT ||
        currentBytes + rawSize > MAX_CHUNK_RAW_BYTES)
    ) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentBytes = 0;
    }
    currentChunk.push(img);
    currentBytes += rawSize;
  }
  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }

  const results: Array<{ blob: Blob; filename: string; imageCount: number }> = [];
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const startIdx = offset + 1;
    const endIdx = offset + chunk.length;
    offset += chunk.length;
    const volName =
      chunks.length === 1
        ? record.projectName
        : `${record.projectName}-分卷${i + 1}(第${startIdx}-${endIdx}张)`;
    const chunkRecord: StoredProjectRecord = {
      ...record,
      projectName: volName,
      activeImageId: chunk[0].imageId,
      images: chunk,
      annotationCount: chunk.reduce((sum, img) => sum + img.annotations.length, 0),
    };
    const built = await buildMicrBlobFromStoredProject(chunkRecord, blobs);
    results.push({ ...built, imageCount: chunk.length });
  }
  return results;
}

export async function buildSplitMicrBlobsFromActiveWorkspace(input: {
  projectId: string;
  projectName?: string | null;
  tabs: ImageTabSession[];
  activeTabId: string | null;
  aiExportMode: AiExportMode;
}): Promise<Array<{ blob: Blob; filename: string; imageCount: number }>> {
  const { record, blobs } = await collectActiveWorkspaceForMicr(input);
  return buildSplitMicrBlobsFromStoredProject(record, blobs);
}

async function collectActiveWorkspaceForMicr(input: {
  projectId: string;
  projectName?: string | null;
  tabs: ImageTabSession[];
  activeTabId: string | null;
  aiExportMode: AiExportMode;
}): Promise<{ record: StoredProjectRecord; blobs: Map<string, Blob> }> {
  if (input.tabs.length === 0) {
    throw new Error('当前没有可导出的图片项目');
  }

  const blobs = new Map<string, Blob>();
  const images: StoredProjectRecord['images'] = [];

  for (const tab of input.tabs) {
    let rawBlob: Blob;
    if (tab.image.blob instanceof Blob && tab.image.blob.size > 0) {
      rawBlob = tab.image.blob;
    } else {
      const resp = await fetch(tab.image.src);
      if (!resp.ok) {
        throw new Error(`无法读取图片「${tab.displayName}」的原始数据`);
      }
      rawBlob = await resp.blob();
    }
    blobs.set(tab.tabId, rawBlob);
    images.push({
      imageId: tab.tabId,
      blobKey: `${input.projectId}:${tab.tabId}`,
      blobSize: rawBlob.size,
      mimeType: rawBlob.type || 'image/png',
      name: tab.image.name,
      displayName: tab.displayName,
      width: tab.image.width,
      height: tab.image.height,
      isDemo: Boolean(tab.image.isDemo),
      annotations: tab.history.present,
      cropRect: tab.history.cropRect,
      activeAnnotationId: tab.history.activeId,
      viewState: tab.viewState,
    });
  }

  const projectName =
    input.projectName?.trim() ||
    deriveDefaultProjectName(input.tabs.map((t) => t.displayName));

  const record: StoredProjectRecord = {
    projectId: input.projectId,
    projectName,
    projectType: 'image',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    activeImageId: input.activeTabId ?? images[0].imageId,
    images,
    annotationCount: images.reduce((sum, img) => sum + img.annotations.length, 0),
    aiExportMode: input.aiExportMode,
    schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
    revision: 1,
    estimatedBytes: 0,
  };

  return { record, blobs };
}

/**
 * Builds a portable `.micr` ZIP Blob directly from the currently open editor tabs.
 */
export async function buildMicrBlobFromActiveWorkspace(input: {
  projectId: string;
  projectName?: string | null;
  projectType?: ProjectType;
  tabs: ImageTabSession[];
  activeTabId: string | null;
  aiExportMode: AiExportMode;
  pptSource?: {
    originalFileName: string;
    sourceBlob: Blob;
    slideWidth: number;
    slideHeight: number;
    aspectRatioLabel: string;
    expectedSlideIds?: string[];
  };
}): Promise<{ blob: Blob; filename: string }> {
  if (input.projectType === 'ppt' && input.pptSource) {
    if (input.tabs.length === 0) {
      throw new Error('当前没有可导出的幻灯片页面');
    }
    if (input.pptSource.expectedSlideIds) {
      validatePptSlideIntegrity(
        input.pptSource.expectedSlideIds,
        input.tabs.map((t) => t.tabId)
      );
    }
    const projectName =
      input.projectName?.trim() ||
      input.pptSource.originalFileName.replace(/\.pptx$/i, '').trim() ||
      '未命名演示文稿';
    const record: StoredProjectRecord = {
      projectId: input.projectId,
      projectName,
      projectType: 'ppt',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      activeImageId: input.activeTabId ?? input.tabs[0].tabId,
      images: input.tabs.map((tab) => ({
        imageId: tab.tabId,
        blobKey: '',
        blobSize: 0,
        mimeType:
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        name: tab.image.name,
        displayName: tab.displayName,
        width: tab.image.width,
        height: tab.image.height,
        isDemo: false,
        annotations: tab.history.present,
        cropRect: tab.history.cropRect,
        activeAnnotationId: tab.history.activeId,
        viewState: tab.viewState,
      })),
      annotationCount: input.tabs.reduce(
        (sum, t) => sum + t.history.present.length,
        0
      ),
      aiExportMode: input.aiExportMode,
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      revision: 1,
      estimatedBytes: input.pptSource.sourceBlob.size,
      pptMeta: {
        originalFileName: input.pptSource.originalFileName,
        sourceBlobKey: '',
        sourceBlobSize: input.pptSource.sourceBlob.size,
        slideWidth: input.pptSource.slideWidth,
        slideHeight: input.pptSource.slideHeight,
        aspectRatioLabel: input.pptSource.aspectRatioLabel,
      },
    };
    return buildMicrBlobFromStoredProject(
      record,
      new Map(),
      input.pptSource.sourceBlob,
      { expectedSlideIds: input.pptSource.expectedSlideIds }
    );
  }
  const { record, blobs } = await collectActiveWorkspaceForMicr(input);
  return buildMicrBlobFromStoredProject(record, blobs);
}

/**
 * Parses and strictly validates an imported `.micr` project file.
 * Verifies archive structure, schema version, image count, per-image size, magic bytes,
 * and structured annotation data before returning an importable payload.
 */
export async function parseMicrProjectFile(
  file: File
): Promise<ParsedMicrProject> {
  if (!isMicrFile(file)) {
    throw new Error('仅支持导入 .micr 格式的 Make It Clear 项目文件');
  }
  validateMicrArchiveSize(file.size);

  const buf = await file.arrayBuffer();
  const entries = await parseZipBytes(new Uint8Array(buf), {
    maxEntries: 1500,
    contextLabel: '.micr 项目文件',
  });

  const manifestBytes = entries.get('manifest.json');
  if (!manifestBytes) {
    throw new Error('项目文件缺少 manifest.json 描述文件');
  }

  let manifest: MicrManifest;
  try {
    manifest = JSON.parse(
      new TextDecoder('utf-8').decode(manifestBytes)
    ) as MicrManifest;
  } catch {
    throw new Error('项目描述文件 manifest.json 解析失败');
  }

  if (!manifest || manifest.format !== MICR_FORMAT_ID) {
    throw new Error('该文件不是有效的 Make It Clear (.micr) 项目文件');
  }

  if (
    typeof manifest.schemaVersion !== 'number' ||
    manifest.schemaVersion < 1
  ) {
    throw new Error('项目文件版本号无效');
  }
  if (manifest.schemaVersion > CURRENT_PROJECT_SCHEMA_VERSION) {
    throw new Error(
      `该项目由更新版本的 Make It Clear（schema v${manifest.schemaVersion}）创建，当前版本暂不支持导入`
    );
  }

  const projectType: ProjectType =
    manifest.projectType === 'ppt' ? 'ppt' : 'image';

  if (
    manifest.projectType &&
    manifest.projectType !== 'image' &&
    manifest.projectType !== 'ppt'
  ) {
    throw new Error(`暂不支持导入「${String(manifest.projectType)}」类型的项目`);
  }

  if (!Array.isArray(manifest.images) || manifest.images.length === 0) {
    throw new Error('项目文件中不包含任何页面或图片');
  }

  if (projectType === 'ppt') {
    if (manifest.images.length > MAX_MICR_PPT_SLIDE_COUNT) {
      throw new Error(
        `演示文稿包含 ${manifest.images.length} 页，超过单项目最多 ${MAX_MICR_PPT_SLIDE_COUNT} 页的导入限制`
      );
    }
    if (
      !manifest.pptMeta ||
      typeof manifest.pptMeta.sourceAssetPath !== 'string' ||
      !manifest.pptMeta.sourceAssetPath
    ) {
      throw new Error('PPT 项目文件缺少原始 PPTX 描述信息');
    }
    const pptBytes = entries.get(manifest.pptMeta.sourceAssetPath);
    if (!pptBytes || pptBytes.byteLength < 22) {
      throw new Error('PPT 项目文件缺少原始 .pptx 数据或文件已损坏');
    }
    // Verify PKZIP local header signature (50 4B 03 04)
    if (
      pptBytes[0] !== 0x50 ||
      pptBytes[1] !== 0x4b ||
      pptBytes[2] !== 0x03 ||
      pptBytes[3] !== 0x04
    ) {
      throw new Error('PPT 项目文件内嵌的 .pptx 原始文件格式无效');
    }

    const pptCopy = new Uint8Array(pptBytes.byteLength);
    pptCopy.set(pptBytes);
    const pptSourceBlob = new Blob([pptCopy.buffer], {
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    });

    const parsedSlides: ParsedMicrProject['images'] = [];
    for (let i = 0; i < manifest.images.length; i++) {
      const entry = manifest.images[i];
      if (
        !entry ||
        typeof entry.imageId !== 'string' ||
        typeof entry.annotationsPath !== 'string'
      ) {
        throw new Error(`第 ${i + 1} 页幻灯片描述信息不完整`);
      }
      const annBytes = entries.get(entry.annotationsPath);
      if (!annBytes) {
        throw new Error(`第 ${i + 1} 页缺少结构化批注数据`);
      }
      let rawAnnotations: unknown;
      try {
        rawAnnotations = JSON.parse(new TextDecoder('utf-8').decode(annBytes));
      } catch {
        throw new Error(`第 ${i + 1} 页批注数据 JSON 格式损坏`);
      }
      const annotations = validateAnnotations(rawAnnotations);
      const cropRect = validateCropRect(entry.cropRect);
      const viewState = validateViewState(entry.viewState);

      parsedSlides.push({
        imageId: entry.imageId,
        name: entry.name || `第 ${i + 1} 页`,
        displayName: entry.displayName || entry.name || `第 ${i + 1} 页`,
        width:
          isFiniteNumber(entry.width) && entry.width > 0
            ? entry.width
            : manifest.pptMeta.slideWidth || 1280,
        height:
          isFiniteNumber(entry.height) && entry.height > 0
            ? entry.height
            : manifest.pptMeta.slideHeight || 720,
        isDemo: false,
        annotations,
        cropRect,
        activeAnnotationId:
          typeof entry.activeAnnotationId === 'string'
            ? entry.activeAnnotationId
            : null,
        viewState,
      });
    }

    return {
      projectName:
        manifest.projectName?.trim() ||
        file.name.replace(/\.micr$/i, '').trim() ||
        '导入的演示文稿',
      projectType: 'ppt',
      aiExportMode: manifest.aiExportMode === 'pure' ? 'pure' : 'standard',
      activeImageId:
        typeof manifest.activeImageId === 'string'
          ? manifest.activeImageId
          : parsedSlides[0].imageId,
      pptSourceBlob,
      pptMeta: {
        originalFileName:
          manifest.pptMeta.originalFileName || 'presentation.pptx',
        slideWidth: manifest.pptMeta.slideWidth || 1280,
        slideHeight: manifest.pptMeta.slideHeight || 720,
        aspectRatioLabel: manifest.pptMeta.aspectRatioLabel || '16:9',
      },
      images: parsedSlides,
    };
  }

  if (manifest.images.length > MAX_MICR_IMAGE_COUNT) {
    throw new Error(
      `项目包含 ${manifest.images.length} 张图片，超过单项目最多 ${MAX_MICR_IMAGE_COUNT} 张的导入限制`
    );
  }

  const parsedImages: ParsedMicrProject['images'] = [];

  for (let i = 0; i < manifest.images.length; i++) {
    const entry = manifest.images[i];
    if (
      !entry ||
      typeof entry.imageId !== 'string' ||
      typeof entry.assetPath !== 'string' ||
      typeof entry.annotationsPath !== 'string'
    ) {
      throw new Error(`项目第 ${i + 1} 张图片描述信息不完整`);
    }

    const assetBytes = entries.get(entry.assetPath);
    if (!assetBytes || assetBytes.byteLength === 0) {
      throw new Error(`项目缺少原始图片文件：「${entry.displayName || entry.name}」`);
    }
    if (assetBytes.byteLength > MAX_MICR_IMAGE_BYTES) {
      throw new Error(
        `图片「${entry.displayName || entry.name}」超过单张 35 MB 限制`
      );
    }

    const detectedMime = detectImageMimeFromBytes(assetBytes);
    if (!detectedMime || !ALLOWED_IMAGE_MIMES.has(detectedMime)) {
      throw new Error(
        `图片「${entry.displayName || entry.name}」不是受支持的 PNG/JPG/WebP 格式`
      );
    }

    const annBytes = entries.get(entry.annotationsPath);
    if (!annBytes) {
      throw new Error(
        `图片「${entry.displayName || entry.name}」缺少结构化批注数据`
      );
    }
    let rawAnnotations: unknown;
    try {
      rawAnnotations = JSON.parse(new TextDecoder('utf-8').decode(annBytes));
    } catch {
      throw new Error(
        `图片「${entry.displayName || entry.name}」的批注数据 JSON 格式损坏`
      );
    }

    const annotations = validateAnnotations(rawAnnotations);
    const cropRect = validateCropRect(entry.cropRect);
    const viewState = validateViewState(entry.viewState);

    const blobCopy = new Uint8Array(assetBytes.byteLength);
    blobCopy.set(assetBytes);
    const blob = new Blob([blobCopy.buffer], { type: detectedMime });

    parsedImages.push({
      imageId: entry.imageId,
      name: entry.name || `image-${i + 1}.png`,
      displayName: entry.displayName || entry.name || `image-${i + 1}.png`,
      width: isFiniteNumber(entry.width) && entry.width > 0 ? entry.width : 1,
      height:
        isFiniteNumber(entry.height) && entry.height > 0 ? entry.height : 1,
      isDemo: Boolean(entry.isDemo),
      blob,
      annotations,
      cropRect,
      activeAnnotationId:
        typeof entry.activeAnnotationId === 'string'
          ? entry.activeAnnotationId
          : null,
      viewState,
    });
  }

  return {
    projectName:
      manifest.projectName?.trim() ||
      file.name.replace(/\.micr$/i, '').trim() ||
      '导入的项目',
    projectType: 'image',
    aiExportMode: manifest.aiExportMode === 'pure' ? 'pure' : 'standard',
    activeImageId:
      typeof manifest.activeImageId === 'string'
        ? manifest.activeImageId
        : parsedImages[0].imageId,
    images: parsedImages,
  };
}
