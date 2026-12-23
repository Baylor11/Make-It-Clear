import {
  createImageTabSession,
  disambiguateImageDisplayName,
  generateUid,
  type ImageTabSession,
} from '../hooks/useMarkHereStore';
import type {
  AiExportMode,
  Annotation,
  CropRect,
  TabViewState,
} from '../types/annotation';
import {
  CURRENT_PROJECT_SCHEMA_VERSION,
  type ProjectStorageOverview,
  type ProjectType,
  type SavedProjectSummary,
  type StoredPptMeta,
  type StoredProjectImage,
  type StoredProjectRecord,
} from '../types/project';
import { loadImageElement } from './imageLoader';
import { validatePptSlideIntegrity } from './pptx/slideIntegrity';

export type {
  ProjectStorageOverview,
  ProjectType,
  SavedProjectSummary,
  StoredPptMeta,
  StoredProjectImage,
  StoredProjectRecord,
};

const DB_NAME = 'MakeItClearProjectDB';
const DB_VERSION = 2;
const LEGACY_STORE_NAME = 'workspaces';
const PROJECTS_STORE_NAME = 'projects';
const BLOBS_STORE_NAME = 'image_blobs';

export const PROJECT_KEY_PREFIX = 'project:';
export const LATEST_WORKSPACE_KEY = 'latest_workspace_v1';
export const BACKUP_WORKSPACE_KEY = 'previous_workspace_backup_v1';
const VIEW_PREFS_PREFIX = 'MakeItClearViewPrefs_v2:';
const LEGACY_VIEW_PREFS_KEY = 'MakeItClearViewPrefs_v1';
const HAS_PROJECTS_HINT_KEY = 'MakeItClearHasProjects_v1';

export function getHasSavedProjectsHint(): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(HAS_PROJECTS_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

export function setHasSavedProjectsHint(hasProjects: boolean): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(HAS_PROJECTS_HINT_KEY, hasProjects ? '1' : '0');
  } catch {
    // ignore private mode
  }
}

export type WorkspaceSlot = 'latest' | 'backup';

/** Legacy v1/v2/v3 record structure stored in `workspaces` store */
interface LegacyTabRecord {
  tabId: string;
  name: string;
  displayName?: string;
  width: number;
  height: number;
  isDemo: boolean;
  imageBlob: Blob;
  annotations: Annotation[];
  cropRect?: CropRect;
  activeAnnotationId: string | null;
  viewState: TabViewState;
}

interface LegacyWorkspaceRecord {
  version: 1 | 2 | 3;
  projectId?: string;
  title?: string;
  revision?: number;
  savedAt: number;
  activeTabId: string | null;
  aiExportMode: AiExportMode;
  thumbnailDataUrl?: string;
  tabs: LegacyTabRecord[];
}

interface LightweightViewPrefs {
  projectId: string;
  updatedAt: number;
  activeTabId: string | null;
  aiExportMode: AiExportMode;
  tabViews: Record<
    string,
    {
      viewState: TabViewState;
      activeAnnotationId: string | null;
    }
  >;
}

export type SaveConflictCheckResult =
  | {
      status: 'ok';
      nextRevision: number;
    }
  | {
      status: 'stale_window_revision';
      existing: SavedProjectSummary;
    }
  | {
      status: 'deleted_in_other_window';
    };

export class ProjectDeletedInOtherWindowError extends Error {
  constructor(
    message = '原项目已在其他窗口中被删除，已阻止自动重建。您可以将当前内容另存为新项目或导出 .micr 备份。'
  ) {
    super(message);
    this.name = 'ProjectDeletedInOtherWindowError';
  }
}

export function isProjectDeletedInOtherWindowError(err: unknown): boolean {
  return (
    err instanceof ProjectDeletedInOtherWindowError ||
    (err instanceof Error && err.name === 'ProjectDeletedInOtherWindowError')
  );
}

export class ProjectRevisionConflictError extends Error {
  constructor(
    message = '检测到另一窗口已更新该项目存档，需确认后才能覆盖'
  ) {
    super(message);
    this.name = 'ProjectRevisionConflictError';
  }
}

export function isProjectRevisionConflictError(err: unknown): boolean {
  return (
    err instanceof ProjectRevisionConflictError ||
    (err instanceof Error && err.name === 'ProjectRevisionConflictError')
  );
}

export class StorageQuotaExceededError extends Error {
  readonly code = 'QUOTA_EXCEEDED';
  constructor(
    message = '浏览器本地存储空间不足，已保留上一次有效存档。建议先导出 .micr 项目文件备份，或清理不需要的历史项目。'
  ) {
    super(message);
    this.name = 'StorageQuotaExceededError';
  }
}

export function isQuotaExceededError(err: unknown): boolean {
  if (err instanceof StorageQuotaExceededError) return true;
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number; message?: string };
  if (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  ) {
    return true;
  }
  return typeof e.message === 'string' && /quota|storage.*full|空间不足/i.test(e.message);
}

export function projectKey(projectId: string): string {
  return `${PROJECT_KEY_PREFIX}${projectId}`;
}

export function makeImageBlobKey(projectId: string, imageId: string): string {
  return `${projectId}:${imageId}`;
}

export function deriveDefaultProjectName(imageNames: string[]): string {
  if (imageNames.length === 0) return '未命名项目';
  const base = imageNames[0].replace(/\.[^/.]+$/, '').trim() || imageNames[0];
  return imageNames.length === 1 ? base : `${base} 等 ${imageNames.length} 张`;
}

/**
 * Ensures same-name projects are distinguishable via numeric suffix:
 * "海报" -> "海报 (2)" -> "海报 (3)".
 */
export function disambiguateProjectName(
  desiredName: string,
  existingNames: Iterable<string>
): string {
  const cleaned = desiredName.trim() || '未命名项目';
  const taken = new Set<string>();
  for (const name of existingNames) {
    taken.add(name.trim());
  }
  if (!taken.has(cleaned)) return cleaned;

  let index = 2;
  while (taken.has(`${cleaned} (${index})`)) {
    index += 1;
  }
  return `${cleaned} (${index})`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function estimateMetadataBytes(
  images: StoredProjectImage[],
  thumbnail?: string
): number {
  const thumbBytes = thumbnail ? thumbnail.length : 0;
  const blobBytes = images.reduce((sum, img) => sum + (img.blobSize || 0), 0);
  const annBytes = images.reduce(
    (sum, img) => sum + img.annotations.length * 320 + 256,
    512
  );
  return blobBytes + thumbBytes + annBytes;
}

function toProjectSummary(
  record: StoredProjectRecord | undefined
): SavedProjectSummary | null {
  if (
    !record ||
    !Array.isArray(record.images) ||
    record.images.length === 0 ||
    typeof record.updatedAt !== 'number'
  ) {
    return null;
  }
  const used = new Set<string>();
  const imageNames = record.images.map(
    (img) =>
      img.displayName || disambiguateImageDisplayName(img.name || 'image.png', used)
  );
  const annotationCount =
    typeof record.annotationCount === 'number'
      ? record.annotationCount
      : record.images.reduce(
          (sum, img) =>
            sum + (Array.isArray(img.annotations) ? img.annotations.length : 0),
          0
        );
  const projectName =
    record.projectName?.trim() || deriveDefaultProjectName(imageNames);

  return {
    projectId: record.projectId,
    projectName,
    title: projectName,
    projectType: record.projectType || 'image',
    createdAt:
      typeof record.createdAt === 'number' ? record.createdAt : record.updatedAt,
    updatedAt: record.updatedAt,
    savedAt: record.updatedAt,
    revision:
      typeof record.revision === 'number' && record.revision >= 1
        ? Math.floor(record.revision)
        : 1,
    imageCount: record.images.length,
    annotationCount,
    imageNames,
    thumbnail: record.thumbnail,
    thumbnailDataUrl: record.thumbnail,
    estimatedBytes:
      typeof record.estimatedBytes === 'number'
        ? record.estimatedBytes
        : estimateMetadataBytes(record.images, record.thumbnail),
    aiExportMode: record.aiExportMode === 'pure' ? 'pure' : 'standard',
    schemaVersion: record.schemaVersion || CURRENT_PROJECT_SCHEMA_VERSION,
  };
}

function openProjectDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器不支持 IndexedDB 本地存档'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(LEGACY_STORE_NAME)) {
        db.createObjectStore(LEGACY_STORE_NAME);
      }
      if (!db.objectStoreNames.contains(PROJECTS_STORE_NAME)) {
        db.createObjectStore(PROJECTS_STORE_NAME, { keyPath: 'projectId' });
      }
      if (!db.objectStoreNames.contains(BLOBS_STORE_NAME)) {
        db.createObjectStore(BLOBS_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('无法打开浏览器本地数据库（IndexedDB）'));
  });
}

async function readProjectRecord(
  db: IDBDatabase,
  projectId: string
): Promise<StoredProjectRecord | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PROJECTS_STORE_NAME, 'readonly');
    const req = tx.objectStore(PROJECTS_STORE_NAME).get(projectId);
    req.onsuccess = () =>
      resolve(req.result as StoredProjectRecord | undefined);
    req.onerror = () => reject(req.error ?? new Error('读取本地项目存档失败'));
  });
}

async function readAllProjectRecords(
  db: IDBDatabase
): Promise<StoredProjectRecord[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PROJECTS_STORE_NAME, 'readonly');
    const req = tx.objectStore(PROJECTS_STORE_NAME).getAll();
    req.onsuccess = () =>
      resolve((req.result as StoredProjectRecord[]) ?? []);
    req.onerror = () => reject(req.error ?? new Error('读取最近项目列表失败'));
  });
}

async function readBlobByKey(
  db: IDBDatabase,
  blobKey: string
): Promise<Blob | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BLOBS_STORE_NAME, 'readonly');
    const req = tx.objectStore(BLOBS_STORE_NAME).get(blobKey);
    req.onsuccess = () => resolve(req.result as Blob | undefined);
    req.onerror = () => reject(req.error ?? new Error('读取本地图片数据失败'));
  });
}

async function ensureImageBlob(tab: ImageTabSession): Promise<Blob> {
  if (tab.image.blob instanceof Blob && tab.image.blob.size > 0) {
    return tab.image.blob;
  }
  const resp = await fetch(tab.image.src);
  if (!resp.ok) {
    throw new Error(`无法读取图片「${tab.displayName}」的本地数据`);
  }
  return await resp.blob();
}

/**
 * Creates a crisp, lightweight cover thumbnail (<= 220x140 JPEG) for the Recent Projects sidebar
 * so the home page loads instantaneously without decoding full-resolution Blobs.
 */
export async function createThumbnailDataUrl(
  blob: Blob
): Promise<string | undefined> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return undefined;
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImageElement(url);
    const maxW = 220;
    const maxH = 140;
    const scale = Math.min(
      1,
      maxW / Math.max(1, img.naturalWidth),
      maxH / Math.max(1, img.naturalHeight)
    );
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.78);
  } catch {
    return undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Seamlessly migrates ALL legacy records in `workspaces` (`latest_workspace_v1`,
 * `previous_workspace_backup_v1`, and `project:*` v3 records) into the v4 split-store
 * (`projects` + `image_blobs`) atomically so zero historical user data is lost.
 */
async function migrateLegacyWorkspacesIfPresent(
  db: IDBDatabase
): Promise<void> {
  if (!db.objectStoreNames.contains(LEGACY_STORE_NAME)) return;

  const legacyEntries = await new Promise<
    Array<{ key: IDBValidKey; value: LegacyWorkspaceRecord }>
  >((resolve, reject) => {
    const tx = db.transaction(LEGACY_STORE_NAME, 'readonly');
    const store = tx.objectStore(LEGACY_STORE_NAME);
    const items: Array<{ key: IDBValidKey; value: LegacyWorkspaceRecord }> = [];
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(items);
        return;
      }
      items.push({
        key: cursor.key,
        value: cursor.value as LegacyWorkspaceRecord,
      });
      cursor.continue();
    };
    req.onerror = () => reject(req.error ?? new Error('检查旧版存档失败'));
  });

  if (legacyEntries.length === 0) return;

  const existingProjects = await readAllProjectRecords(db);
  const existingIds = new Set(existingProjects.map((p) => p.projectId));

  const projectsToWrite: StoredProjectRecord[] = [];
  const blobsToWrite: Array<{ key: string; blob: Blob }> = [];
  const legacyKeysToDelete: IDBValidKey[] = [];

  for (const entry of legacyEntries) {
    const legacy = entry.value;
    legacyKeysToDelete.push(entry.key);

    if (!legacy || !Array.isArray(legacy.tabs) || legacy.tabs.length === 0) {
      continue;
    }

    const rawId =
      typeof legacy.projectId === 'string' && legacy.projectId.length > 0
        ? legacy.projectId
        : `legacy-proj-${legacy.savedAt || Date.now()}`;
    const projectId = existingIds.has(rawId) ? generateUid('proj') : rawId;
    existingIds.add(projectId);

    const usedDisplayNames = new Set<string>();
    const images: StoredProjectImage[] = [];

    for (const tab of legacy.tabs) {
      if (!(tab.imageBlob instanceof Blob) || tab.imageBlob.size === 0) {
        continue;
      }
      const imageId = tab.tabId || generateUid('tab');
      const blobKey = makeImageBlobKey(projectId, imageId);
      const displayName =
        tab.displayName && !usedDisplayNames.has(tab.displayName)
          ? (usedDisplayNames.add(tab.displayName), tab.displayName)
          : disambiguateImageDisplayName(
              tab.name || 'image.png',
              usedDisplayNames
            );

      blobsToWrite.push({ key: blobKey, blob: tab.imageBlob });
      images.push({
        imageId,
        blobKey,
        blobSize: tab.imageBlob.size,
        mimeType: tab.imageBlob.type || 'image/png',
        name: tab.name || 'image.png',
        displayName,
        width: tab.width || 1,
        height: tab.height || 1,
        isDemo: Boolean(tab.isDemo),
        annotations: Array.isArray(tab.annotations) ? tab.annotations : [],
        cropRect: tab.cropRect ? { ...tab.cropRect } : undefined,
        activeAnnotationId: tab.activeAnnotationId ?? null,
        viewState: tab.viewState ?? {
          zoomMode: 'fit',
          scale: 1,
          scrollLeft: 0,
          scrollTop: 0,
        },
      });
    }

    if (images.length === 0) continue;

    let thumbnail = legacy.thumbnailDataUrl;
    if (!thumbnail) {
      const coverTab =
        legacy.tabs.find((t) => t.tabId === legacy.activeTabId) ??
        legacy.tabs[0];
      if (coverTab?.imageBlob instanceof Blob) {
        thumbnail = await createThumbnailDataUrl(coverTab.imageBlob);
      }
    }

    const imageNames = images.map((img) => img.displayName);
    const projectName =
      legacy.title?.trim() || deriveDefaultProjectName(imageNames);
    const updatedAt =
      typeof legacy.savedAt === 'number' ? legacy.savedAt : Date.now();
    const annotationCount = images.reduce(
      (sum, img) => sum + img.annotations.length,
      0
    );

    projectsToWrite.push({
      projectId,
      projectName,
      projectType: 'image',
      createdAt: updatedAt,
      updatedAt,
      thumbnail,
      activeImageId: legacy.activeTabId ?? images[0].imageId,
      images,
      annotationCount,
      aiExportMode: legacy.aiExportMode === 'pure' ? 'pure' : 'standard',
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      revision:
        typeof legacy.revision === 'number' && legacy.revision >= 1
          ? Math.floor(legacy.revision)
          : 1,
      estimatedBytes: estimateMetadataBytes(images, thumbnail),
    });
  }

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      [LEGACY_STORE_NAME, PROJECTS_STORE_NAME, BLOBS_STORE_NAME],
      'readwrite'
    );
    const legacyStore = tx.objectStore(LEGACY_STORE_NAME);
    const projectsStore = tx.objectStore(PROJECTS_STORE_NAME);
    const blobsStore = tx.objectStore(BLOBS_STORE_NAME);

    for (const item of blobsToWrite) {
      blobsStore.put(item.blob, item.key);
    }
    for (const project of projectsToWrite) {
      projectsStore.put(project);
    }
    for (const key of legacyKeysToDelete) {
      legacyStore.delete(key);
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('迁移旧版存档失败'));
  });
}

/**
 * Saves lightweight view preferences (active tab, zoom/pan, AI export mode) for a specific project
 * so closing & reopening remembers view settings without marking content unsaved on scroll.
 */
export function saveLightweightViewPrefs(
  projectId: string | null,
  tabs: ImageTabSession[],
  activeTabId: string | null,
  aiExportMode: AiExportMode
): void {
  if (!projectId || tabs.length === 0 || typeof localStorage === 'undefined') {
    return;
  }
  try {
    const tabViews: LightweightViewPrefs['tabViews'] = {};
    for (const tab of tabs) {
      tabViews[tab.tabId] = {
        viewState: { ...tab.viewState },
        activeAnnotationId: tab.history.activeId,
      };
    }
    const payload: LightweightViewPrefs = {
      projectId,
      updatedAt: Date.now(),
      activeTabId,
      aiExportMode,
      tabViews,
    };
    localStorage.setItem(
      `${VIEW_PREFS_PREFIX}${projectId}`,
      JSON.stringify(payload)
    );
  } catch {
    // Ignore storage quota errors on optional lightweight view preferences
  }
}

function readLightweightViewPrefs(
  projectId: string
): LightweightViewPrefs | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw =
      localStorage.getItem(`${VIEW_PREFS_PREFIX}${projectId}`) ??
      localStorage.getItem(LEGACY_VIEW_PREFS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LightweightViewPrefs;
    if (
      !parsed ||
      parsed.projectId !== projectId ||
      typeof parsed.updatedAt !== 'number'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Checks whether saving `sessionProjectId` would overwrite a newer revision of the SAME project
 * saved by another open browser window. Saving a brand-new project never overwrites other projects.
 */
export async function checkWorkspaceSaveConflict(
  sessionProjectId: string,
  baseRevision: number | null
): Promise<SaveConflictCheckResult> {
  if (typeof indexedDB === 'undefined') {
    return { status: 'ok', nextRevision: 1 };
  }
  let db: IDBDatabase | null = null;
  try {
    db = await openProjectDb();
    await migrateLegacyWorkspacesIfPresent(db);
    const existingRaw = await readProjectRecord(db, sessionProjectId);
    const existingSummary = toProjectSummary(existingRaw);
    if (!existingSummary) {
      if (baseRevision !== null) {
        return { status: 'deleted_in_other_window' };
      }
      return { status: 'ok', nextRevision: 1 };
    }

    if (baseRevision === null || existingSummary.revision !== baseRevision) {
      return {
        status: 'stale_window_revision',
        existing: existingSummary,
      };
    }

    return {
      status: 'ok',
      nextRevision: existingSummary.revision + 1,
    };
  } finally {
    db?.close();
  }
}

export interface SavePptProjectOptions {
  originalFileName: string;
  sourceBlob: Blob;
  slideWidth: number;
  slideHeight: number;
  aspectRatioLabel: string;
  coverThumbBlob?: Blob;
  expectedSlideIds?: string[];
}

function makePptSourceBlobKey(projectId: string): string {
  return `${projectId}:pptx-source`;
}

/**
 * Saves the current workspace into IndexedDB (`projects` metadata + `image_blobs` raw images).
 * For image projects, reuses already-stored image Blobs so auto-save never rewrites unchanged images.
 * For PPT projects, stores the single original `.pptx` Blob ONCE and persists per-slide metadata/annotations.
 */
export async function saveWorkspaceToIndexedDB(
  tabs: ImageTabSession[],
  activeTabId: string | null,
  aiExportMode: AiExportMode,
  options?: {
    projectId?: string;
    projectName?: string;
    expectedBaseRevision?: number | null;
    allowOverwrite?: boolean;
    pptOptions?: SavePptProjectOptions;
  }
): Promise<SavedProjectSummary> {
  if (tabs.length === 0) {
    throw new Error('当前没有可保存的已打开页面');
  }

  const projectId = options?.projectId || generateUid('proj');
  const allowOverwrite = Boolean(options?.allowOverwrite);
  const expectedBaseRevision = options?.expectedBaseRevision ?? null;
  const pptOptions = options?.pptOptions;
  const isPpt = Boolean(pptOptions);

  if (isPpt && pptOptions?.expectedSlideIds) {
    validatePptSlideIntegrity(
      pptOptions.expectedSlideIds,
      tabs.map((t) => t.tabId)
    );
  }

  const db = await openProjectDb();
  let committedRecord: StoredProjectRecord | null = null;

  try {
    await migrateLegacyWorkspacesIfPresent(db);

    // Inspect existing project record & all existing project names before preparing blobs
    const [existingRecord, allProjects] = await Promise.all([
      readProjectRecord(db, projectId),
      readAllProjectRecords(db),
    ]);

    const existingBlobKeys = new Set<string>(
      existingRecord?.images.map((img) => img.blobKey).filter(Boolean) ?? []
    );
    if (existingRecord?.pptMeta?.sourceBlobKey) {
      existingBlobKeys.add(existingRecord.pptMeta.sourceBlobKey);
    }

    // Resolve only blobs that are not yet stored in `image_blobs` (plus cover thumbnail if needed)
    const blobsToWrite: Array<{ key: string; blob: Blob }> = [];
    const storedImages: StoredProjectImage[] = [];
    let pptMeta: StoredPptMeta | undefined;

    if (isPpt && pptOptions) {
      const sourceBlobKey = makePptSourceBlobKey(projectId);
      if (!existingBlobKeys.has(sourceBlobKey)) {
        blobsToWrite.push({ key: sourceBlobKey, blob: pptOptions.sourceBlob });
      }
      pptMeta = {
        originalFileName: pptOptions.originalFileName,
        sourceBlobKey,
        sourceBlobSize: pptOptions.sourceBlob.size,
        slideWidth: pptOptions.slideWidth,
        slideHeight: pptOptions.slideHeight,
        aspectRatioLabel: pptOptions.aspectRatioLabel,
      };

      for (const tab of tabs) {
        storedImages.push({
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
          annotations: tab.history.present.map((ann) => ({
            id: ann.id,
            x: ann.x,
            y: ann.y,
            text: ann.text,
            ...(ann.scopeShape ? { scopeShape: { ...ann.scopeShape } } : {}),
            ...(ann.scopeRect ? { scopeRect: { ...ann.scopeRect } } : {}),
            ...(ann.scopeTargetMode
              ? { scopeTargetMode: ann.scopeTargetMode }
              : {}),
            createdAt: ann.createdAt,
          })),
          cropRect: tab.history.cropRect ? { ...tab.history.cropRect } : undefined,
          activeAnnotationId: tab.history.activeId,
          viewState: { ...tab.viewState },
        });
      }
    } else {
      for (const tab of tabs) {
        const blobKey = makeImageBlobKey(projectId, tab.tabId);
        const existingImg = existingRecord?.images.find(
          (img) => img.blobKey === blobKey
        );
        let blobSize = existingImg?.blobSize ?? 0;
        let mimeType = existingImg?.mimeType ?? 'image/png';

        if (!existingBlobKeys.has(blobKey)) {
          const blob = await ensureImageBlob(tab);
          blobSize = blob.size;
          mimeType = blob.type || 'image/png';
          blobsToWrite.push({ key: blobKey, blob });
        } else if (blobSize === 0) {
          const blob = await ensureImageBlob(tab);
          blobSize = blob.size;
          mimeType = blob.type || 'image/png';
        }

        storedImages.push({
          imageId: tab.tabId,
          blobKey,
          blobSize,
          mimeType,
          name: tab.image.name,
          displayName: tab.displayName,
          width: tab.image.width,
          height: tab.image.height,
          isDemo: Boolean(tab.image.isDemo),
          annotations: tab.history.present.map((ann) => ({
            id: ann.id,
            x: ann.x,
            y: ann.y,
            text: ann.text,
            ...(ann.scopeShape ? { scopeShape: { ...ann.scopeShape } } : {}),
            ...(ann.scopeRect ? { scopeRect: { ...ann.scopeRect } } : {}),
            ...(ann.scopeTargetMode
              ? { scopeTargetMode: ann.scopeTargetMode }
              : {}),
            createdAt: ann.createdAt,
          })),
          cropRect: tab.history.cropRect ? { ...tab.history.cropRect } : undefined,
          activeAnnotationId: tab.history.activeId,
          viewState: { ...tab.viewState },
        });
      }
    }

    // Determine cover thumbnail: for PPT always use first previewable slide cover
    let thumbnail = existingRecord?.thumbnail;
    if (isPpt && pptOptions) {
      if (!thumbnail) {
        const coverSource =
          pptOptions.coverThumbBlob ??
          tabs[0]?.image.blob ??
          tabs.find((t) => Boolean(t.image.blob))?.image.blob;
        if (coverSource) {
          thumbnail = await createThumbnailDataUrl(coverSource);
        }
      }
    } else {
      const coverTab =
        tabs.find((t) => t.tabId === activeTabId) ?? tabs[0];
      const previousCoverImageId =
        existingRecord?.activeImageId ?? existingRecord?.images[0]?.imageId;
      if (
        !thumbnail ||
        !existingRecord ||
        previousCoverImageId !== coverTab.tabId
      ) {
        const coverBlob = await ensureImageBlob(coverTab);
        thumbnail = await createThumbnailDataUrl(coverBlob);
      }
    }

    // Resolve project name: preserve custom/existing name, or disambiguate new project name
    const imageNames = storedImages.map((img) => img.displayName);
    let projectName: string;
    if (options?.projectName && options.projectName.trim()) {
      projectName = options.projectName.trim();
    } else if (existingRecord?.projectName?.trim()) {
      projectName = existingRecord.projectName.trim();
    } else {
      const otherNames = allProjects
        .filter((p) => p.projectId !== projectId)
        .map((p) => p.projectName);
      projectName = disambiguateProjectName(
        deriveDefaultProjectName(imageNames),
        otherNames
      );
    }

    const now = Date.now();
    const annotationCount = storedImages.reduce(
      (sum, img) => sum + img.annotations.length,
      0
    );
    const nextBlobKeys = new Set(
      storedImages.map((img) => img.blobKey).filter(Boolean)
    );
    if (pptMeta?.sourceBlobKey) {
      nextBlobKeys.add(pptMeta.sourceBlobKey);
    }
    const orphanBlobKeys = [...existingBlobKeys].filter(
      (key) => !nextBlobKeys.has(key)
    );

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [PROJECTS_STORE_NAME, BLOBS_STORE_NAME],
        'readwrite'
      );
      const projectsStore = tx.objectStore(PROJECTS_STORE_NAME);
      const blobsStore = tx.objectStore(BLOBS_STORE_NAME);

      const getReq = projectsStore.get(projectId);
      getReq.onsuccess = () => {
        const latestExisting = getReq.result as StoredProjectRecord | undefined;
        let committedRevision = 1;

        if (latestExisting) {
          const isStaleRevision =
            expectedBaseRevision === null ||
            latestExisting.revision !== expectedBaseRevision;

          if (isStaleRevision && !allowOverwrite) {
            tx.abort();
            reject(new ProjectRevisionConflictError());
            return;
          }
          committedRevision = latestExisting.revision + 1;
        } else if (expectedBaseRevision !== null && !allowOverwrite) {
          tx.abort();
          reject(new ProjectDeletedInOtherWindowError());
          return;
        }

        const record: StoredProjectRecord = {
          projectId,
          projectName,
          projectType: isPpt ? 'ppt' : latestExisting?.projectType ?? 'image',
          createdAt: latestExisting?.createdAt ?? now,
          updatedAt: now,
          thumbnail,
          activeImageId: activeTabId ?? storedImages[0].imageId,
          images: storedImages,
          annotationCount,
          aiExportMode,
          schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
          revision: committedRevision,
          estimatedBytes:
            (pptMeta?.sourceBlobSize ?? 0) +
            estimateMetadataBytes(storedImages, thumbnail),
          ...(pptMeta ? { pptMeta } : {}),
        };
        committedRecord = record;

        for (const item of blobsToWrite) {
          blobsStore.put(item.blob, item.key);
        }
        for (const orphanKey of orphanBlobKeys) {
          blobsStore.delete(orphanKey);
        }
        projectsStore.put(record);
      };

      getReq.onerror = () =>
        reject(getReq.error ?? new Error('检查本地现有项目存档失败'));
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        if (isQuotaExceededError(tx.error)) {
          reject(new StorageQuotaExceededError());
        } else {
          reject(tx.error ?? new Error('本地项目写入失败'));
        }
      };
      tx.onabort = () => {
        if (tx.error) {
          if (isQuotaExceededError(tx.error)) {
            reject(new StorageQuotaExceededError());
          } else {
            reject(tx.error);
          }
        }
      };
    });
  } finally {
    db.close();
  }

  saveLightweightViewPrefs(projectId, tabs, activeTabId, aiExportMode);

  const summary = toProjectSummary(committedRecord ?? undefined);
  if (!summary) {
    throw new Error('保存项目后生成摘要失败');
  }
  return summary;
}

/**
 * Lists all locally saved projects in IndexedDB sorted by `updatedAt` descending.
 * Only reads lightweight metadata + thumbnails (never loads full-resolution image Blobs).
 */
export async function listSavedProjects(): Promise<SavedProjectSummary[]> {
  if (typeof indexedDB === 'undefined') return [];
  let db: IDBDatabase | null = null;
  try {
    db = await openProjectDb();
    await migrateLegacyWorkspacesIfPresent(db);
    const records = await readAllProjectRecords(db);
    const summaries: SavedProjectSummary[] = [];
    for (const rec of records) {
      const summary = toProjectSummary(rec);
      if (summary) summaries.push(summary);
    }
    summaries.sort((a, b) => b.updatedAt - a.updatedAt);
    setHasSavedProjectsHint(summaries.length > 0);
    return summaries;
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

/**
 * Renames an existing project in-place without rewriting any image Blobs.
 */
export async function renameSavedProject(
  projectId: string,
  newName: string
): Promise<SavedProjectSummary> {
  const cleaned = newName.trim();
  if (!cleaned) {
    throw new Error('项目名称不能为空');
  }

  const db = await openProjectDb();
  let updatedRecord: StoredProjectRecord | null = null;
  try {
    await migrateLegacyWorkspacesIfPresent(db);
    const existing = await readProjectRecord(db, projectId);
    if (!existing) {
      throw new Error('未找到对应的本地项目，可能已被删除');
    }

    const updated: StoredProjectRecord = {
      ...existing,
      projectName: cleaned,
      updatedAt: Date.now(),
      revision: existing.revision + 1,
    };
    updatedRecord = updated;

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PROJECTS_STORE_NAME, 'readwrite');
      tx.objectStore(PROJECTS_STORE_NAME).put(updated);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('重命名项目失败'));
    });
  } finally {
    db.close();
  }

  const summary = toProjectSummary(updatedRecord ?? undefined);
  if (!summary) throw new Error('重命名后读取项目摘要失败');
  return summary;
}

/**
 * Duplicates a saved project into a completely independent copy with a new `projectId`
 * and cloned `image_blobs` entries, ensuring future edits/deletes never affect the source.
 */
export async function duplicateSavedProject(
  sourceProjectId: string
): Promise<SavedProjectSummary> {
  const db = await openProjectDb();
  let duplicatedRecord: StoredProjectRecord | null = null;

  try {
    await migrateLegacyWorkspacesIfPresent(db);
    const [source, allProjects] = await Promise.all([
      readProjectRecord(db, sourceProjectId),
      readAllProjectRecords(db),
    ]);
    if (!source || source.images.length === 0) {
      throw new Error('未找到要复制的项目，可能已被删除');
    }

    const newProjectId = generateUid('proj');
    const existingNames = allProjects.map((p) => p.projectName);
    const baseCopyName = `${source.projectName.trim() || '未命名项目'} 副本`;
    const newProjectName = disambiguateProjectName(baseCopyName, existingNames);
    const now = Date.now();

    const imageIdMap = new Map<string, string>();
    const newImages: StoredProjectImage[] = [];
    const blobsToWrite: Array<{ key: string; blob: Blob }> = [];
    let newPptMeta: StoredPptMeta | undefined;

    if (source.projectType === 'ppt' && source.pptMeta) {
      const sourcePptBlob = await readBlobByKey(db, source.pptMeta.sourceBlobKey);
      if (!(sourcePptBlob instanceof Blob) || sourcePptBlob.size === 0) {
        throw new Error('演示文稿原始 PPTX 数据缺失，无法复制');
      }
      const newSourceKey = makePptSourceBlobKey(newProjectId);
      blobsToWrite.push({ key: newSourceKey, blob: sourcePptBlob });
      newPptMeta = {
        ...source.pptMeta,
        sourceBlobKey: newSourceKey,
      };
      for (const img of source.images) {
        // Keep stable slideId so slides match PPTX structure on restore
        imageIdMap.set(img.imageId, img.imageId);
        newImages.push({
          ...img,
          blobKey: '',
          annotations: img.annotations.map((ann) => ({
            ...ann,
            ...(ann.scopeShape ? { scopeShape: { ...ann.scopeShape } } : {}),
            ...(ann.scopeRect ? { scopeRect: { ...ann.scopeRect } } : {}),
          })),
          cropRect: img.cropRect ? { ...img.cropRect } : undefined,
          viewState: { ...img.viewState },
        });
      }
    } else {
      const sourceBlobs = await Promise.all(
        source.images.map(async (img) => {
          const blob = await readBlobByKey(db, img.blobKey);
          if (!(blob instanceof Blob) || blob.size === 0) {
            throw new Error(`项目中的图片「${img.displayName}」数据缺失，无法复制`);
          }
          return { img, blob };
        })
      );

      for (const { img, blob } of sourceBlobs) {
        const newImageId = generateUid('tab');
        imageIdMap.set(img.imageId, newImageId);
        const newBlobKey = makeImageBlobKey(newProjectId, newImageId);
        blobsToWrite.push({ key: newBlobKey, blob });
        newImages.push({
          ...img,
          imageId: newImageId,
          blobKey: newBlobKey,
          annotations: img.annotations.map((ann) => ({
            ...ann,
            ...(ann.scopeShape ? { scopeShape: { ...ann.scopeShape } } : {}),
            ...(ann.scopeRect ? { scopeRect: { ...ann.scopeRect } } : {}),
          })),
          cropRect: img.cropRect ? { ...img.cropRect } : undefined,
          viewState: { ...img.viewState },
        });
      }
    }

    const newActiveImageId = source.activeImageId
      ? imageIdMap.get(source.activeImageId) ?? newImages[0].imageId
      : newImages[0].imageId;

    const record: StoredProjectRecord = {
      projectId: newProjectId,
      projectName: newProjectName,
      projectType: source.projectType || 'image',
      createdAt: now,
      updatedAt: now,
      thumbnail: source.thumbnail,
      activeImageId: newActiveImageId,
      images: newImages,
      annotationCount: source.annotationCount,
      aiExportMode: source.aiExportMode,
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      revision: 1,
      estimatedBytes:
        (newPptMeta?.sourceBlobSize ?? 0) +
        estimateMetadataBytes(newImages, source.thumbnail),
      ...(newPptMeta ? { pptMeta: newPptMeta } : {}),
    };
    duplicatedRecord = record;

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [PROJECTS_STORE_NAME, BLOBS_STORE_NAME],
        'readwrite'
      );
      const projectsStore = tx.objectStore(PROJECTS_STORE_NAME);
      const blobsStore = tx.objectStore(BLOBS_STORE_NAME);
      for (const item of blobsToWrite) {
        blobsStore.put(item.blob, item.key);
      }
      projectsStore.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        if (isQuotaExceededError(tx.error)) {
          reject(new StorageQuotaExceededError());
        } else {
          reject(tx.error ?? new Error('复制项目失败'));
        }
      };
    });
  } finally {
    db.close();
  }

  const summary = toProjectSummary(duplicatedRecord ?? undefined);
  if (!summary) throw new Error('复制项目后生成摘要失败');
  return summary;
}

/**
 * Deletes a saved project and atomically releases all its associated image Blobs
 * and lightweight view preferences.
 */
export async function deleteSavedProject(projectId: string): Promise<void> {
  const db = await openProjectDb();
  try {
    await migrateLegacyWorkspacesIfPresent(db);
    const existing = await readProjectRecord(db, projectId);
    const blobKeysToDelete =
      existing?.images.map((img) => img.blobKey).filter(Boolean) ?? [];
    if (existing?.pptMeta?.sourceBlobKey) {
      blobKeysToDelete.push(existing.pptMeta.sourceBlobKey);
    }

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [PROJECTS_STORE_NAME, BLOBS_STORE_NAME],
        'readwrite'
      );
      tx.objectStore(PROJECTS_STORE_NAME).delete(projectId);
      const blobsStore = tx.objectStore(BLOBS_STORE_NAME);
      for (const blobKey of blobKeysToDelete) {
        blobsStore.delete(blobKey);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('删除本地项目失败'));
    });

    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(`${VIEW_PREFS_PREFIX}${projectId}`);
    }
  } finally {
    db.close();
  }
}

/**
 * Reads a raw project record together with all its image Blobs (used for `.micr` export
 * directly from Recent Projects without needing to open the project in the editor).
 */
export async function readRawProjectWithBlobs(projectId: string): Promise<{
  record: StoredProjectRecord;
  blobs: Map<string, Blob>;
  pptSourceBlob?: Blob;
}> {
  const db = await openProjectDb();
  try {
    await migrateLegacyWorkspacesIfPresent(db);
    const record = await readProjectRecord(db, projectId);
    if (!record || record.images.length === 0) {
      throw new Error('未找到对应的本地项目存档，可能已被删除');
    }
    const blobs = new Map<string, Blob>();
    if (record.projectType === 'ppt' && record.pptMeta) {
      const pptSourceBlob = await readBlobByKey(db, record.pptMeta.sourceBlobKey);
      if (!(pptSourceBlob instanceof Blob) || pptSourceBlob.size === 0) {
        throw new Error('演示文稿原始 PPTX 数据损坏或已丢失');
      }
      return { record, blobs, pptSourceBlob };
    }
    for (const img of record.images) {
      const blob = await readBlobByKey(db, img.blobKey);
      if (!(blob instanceof Blob) || blob.size === 0) {
        throw new Error(`项目中的图片「${img.displayName}」数据损坏或已丢失`);
      }
      blobs.set(img.imageId, blob);
    }
    return { record, blobs };
  } finally {
    db.close();
  }
}

/**
 * Imports a validated project payload (e.g. from `.micr` file) as a brand-new independent
 * project in IndexedDB, never overwriting existing projects.
 */
export async function importProjectToIndexedDB(input: {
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
  thumbnail?: string;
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
}): Promise<SavedProjectSummary> {
  if (input.images.length === 0) {
    throw new Error('导入的项目不包含任何页面或图片');
  }

  const db = await openProjectDb();
  let createdRecord: StoredProjectRecord | null = null;

  try {
    await migrateLegacyWorkspacesIfPresent(db);
    const allProjects = await readAllProjectRecords(db);
    const existingNames = allProjects.map((p) => p.projectName);

    const newProjectId = generateUid('proj');
    const finalName = disambiguateProjectName(input.projectName, existingNames);
    const now = Date.now();

    const imageIdMap = new Map<string, string>();
    const storedImages: StoredProjectImage[] = [];
    const blobsToWrite: Array<{ key: string; blob: Blob }> = [];
    let pptMetaRecord: StoredPptMeta | undefined;
    let thumbnail = input.thumbnail;

    if (input.projectType === 'ppt' && input.pptSourceBlob && input.pptMeta) {
      const sourceBlobKey = makePptSourceBlobKey(newProjectId);
      blobsToWrite.push({ key: sourceBlobKey, blob: input.pptSourceBlob });
      pptMetaRecord = {
        originalFileName: input.pptMeta.originalFileName,
        sourceBlobKey,
        sourceBlobSize: input.pptSourceBlob.size,
        slideWidth: input.pptMeta.slideWidth,
        slideHeight: input.pptMeta.slideHeight,
        aspectRatioLabel: input.pptMeta.aspectRatioLabel,
      };
      for (const img of input.images) {
        imageIdMap.set(img.imageId, img.imageId);
        storedImages.push({
          imageId: img.imageId,
          blobKey: '',
          blobSize: 0,
          mimeType:
            'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          name: img.name,
          displayName: img.displayName,
          width: img.width,
          height: img.height,
          isDemo: false,
          annotations: img.annotations,
          cropRect: img.cropRect,
          activeAnnotationId: img.activeAnnotationId,
          viewState: img.viewState,
        });
      }
    } else {
      for (const img of input.images) {
        if (!img.blob) {
          throw new Error(`导入的图片「${img.displayName}」缺少原始数据`);
        }
        const newImageId = generateUid('tab');
        imageIdMap.set(img.imageId, newImageId);
        const blobKey = makeImageBlobKey(newProjectId, newImageId);
        blobsToWrite.push({ key: blobKey, blob: img.blob });
        storedImages.push({
          imageId: newImageId,
          blobKey,
          blobSize: img.blob.size,
          mimeType: img.blob.type || 'image/png',
          name: img.name,
          displayName: img.displayName,
          width: img.width,
          height: img.height,
          isDemo: Boolean(img.isDemo),
          annotations: img.annotations,
          cropRect: img.cropRect,
          activeAnnotationId: img.activeAnnotationId,
          viewState: img.viewState,
        });
      }
    }

    const mappedActiveId = input.activeImageId
      ? imageIdMap.get(input.activeImageId) ?? storedImages[0].imageId
      : storedImages[0].imageId;

    if (!thumbnail && input.projectType !== 'ppt') {
      const coverEntry =
        input.images.find((i) => imageIdMap.get(i.imageId) === mappedActiveId) ??
        input.images[0];
      if (coverEntry.blob) {
        thumbnail = await createThumbnailDataUrl(coverEntry.blob);
      }
    }
    const annotationCount = storedImages.reduce(
      (sum, img) => sum + img.annotations.length,
      0
    );

    const record: StoredProjectRecord = {
      projectId: newProjectId,
      projectName: finalName,
      projectType: input.projectType || 'image',
      createdAt: now,
      updatedAt: now,
      thumbnail,
      activeImageId: mappedActiveId,
      images: storedImages,
      annotationCount,
      aiExportMode: input.aiExportMode === 'pure' ? 'pure' : 'standard',
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      revision: 1,
      estimatedBytes:
        (pptMetaRecord?.sourceBlobSize ?? 0) +
        estimateMetadataBytes(storedImages, thumbnail),
      ...(pptMetaRecord ? { pptMeta: pptMetaRecord } : {}),
    };
    createdRecord = record;

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [PROJECTS_STORE_NAME, BLOBS_STORE_NAME],
        'readwrite'
      );
      const projectsStore = tx.objectStore(PROJECTS_STORE_NAME);
      const blobsStore = tx.objectStore(BLOBS_STORE_NAME);
      for (const item of blobsToWrite) {
        blobsStore.put(item.blob, item.key);
      }
      projectsStore.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        if (isQuotaExceededError(tx.error)) {
          reject(new StorageQuotaExceededError());
        } else {
          reject(tx.error ?? new Error('导入项目写入本地数据库失败'));
        }
      };
    });
  } finally {
    db.close();
  }

  const summary = toProjectSummary(createdRecord ?? undefined);
  if (!summary) throw new Error('导入项目后生成摘要失败');
  return summary;
}

/**
 * Loads a project and its full-resolution image Blobs on demand when opening the project.
 */
export async function loadProjectFromIndexedDB(projectId: string): Promise<{
  projectId: string;
  projectName: string;
  projectType: ProjectType;
  revision: number;
  tabs: ImageTabSession[];
  activeTabId: string | null;
  aiExportMode: AiExportMode;
  savedAt: number;
  pptSourceBlob?: Blob;
  pptMeta?: StoredPptMeta;
}> {
  const { record, blobs, pptSourceBlob } = await readRawProjectWithBlobs(projectId);

  const viewPrefs = readLightweightViewPrefs(record.projectId);
  const applyRecentPrefs =
    viewPrefs !== null && viewPrefs.updatedAt >= record.updatedAt;

  const rawMode = applyRecentPrefs
    ? viewPrefs!.aiExportMode
    : record.aiExportMode;
  const rawActiveTab = applyRecentPrefs
    ? viewPrefs!.activeTabId
    : record.activeImageId;

  if (record.projectType === 'ppt' && record.pptMeta && pptSourceBlob) {
    const restoredTabs: ImageTabSession[] = record.images.map((item) => {
      const prefForTab = applyRecentPrefs
        ? viewPrefs?.tabViews?.[item.imageId]
        : undefined;
      return createImageTabSession(
        {
          src: '',
          name: item.name,
          width: item.width || record.pptMeta!.slideWidth,
          height: item.height || record.pptMeta!.slideHeight,
          isDemo: false,
        },
        item.annotations ?? [],
        item.imageId,
        item.cropRect,
        prefForTab?.viewState ?? item.viewState,
        prefForTab !== undefined
          ? prefForTab.activeAnnotationId
          : item.activeAnnotationId,
        item.displayName || item.name
      );
    });

    return {
      projectId: record.projectId,
      projectName: record.projectName,
      projectType: 'ppt',
      revision: record.revision,
      tabs: restoredTabs,
      activeTabId: rawActiveTab,
      aiExportMode: rawMode === 'pure' ? 'pure' : 'standard',
      savedAt: record.updatedAt,
      pptSourceBlob,
      pptMeta: record.pptMeta,
    };
  }

  const usedDisplayNames = new Set<string>();
  const resolvedDisplayNames = record.images.map((item) => {
    if (item.displayName && !usedDisplayNames.has(item.displayName)) {
      usedDisplayNames.add(item.displayName);
      return item.displayName;
    }
    return disambiguateImageDisplayName(
      item.name || 'image.png',
      usedDisplayNames
    );
  });

  const createdUrls: string[] = [];
  try {
    const restoredTabs: ImageTabSession[] = await Promise.all(
      record.images.map(async (item, index) => {
        const imageBlob = blobs.get(item.imageId);
        if (!(imageBlob instanceof Blob) || imageBlob.size === 0) {
          throw new Error(`存档中的图片「${item.name}」数据损坏或已丢失`);
        }
        const src = URL.createObjectURL(imageBlob);
        createdUrls.push(src);
        const img = await loadImageElement(src);
        const width = img.naturalWidth || item.width;
        const height = img.naturalHeight || item.height;

        const prefForTab = applyRecentPrefs
          ? viewPrefs?.tabViews?.[item.imageId]
          : undefined;

        return createImageTabSession(
          {
            src,
            name: item.name,
            width,
            height,
            isDemo: item.isDemo,
            blob: imageBlob,
          },
          item.annotations ?? [],
          item.imageId,
          item.cropRect,
          prefForTab?.viewState ?? item.viewState,
          prefForTab !== undefined
            ? prefForTab.activeAnnotationId
            : item.activeAnnotationId,
          resolvedDisplayNames[index]
        );
      })
    );

    return {
      projectId: record.projectId,
      projectName: record.projectName,
      projectType: record.projectType || 'image',
      revision: record.revision,
      tabs: restoredTabs,
      activeTabId: rawActiveTab,
      aiExportMode: rawMode === 'pure' ? 'pure' : 'standard',
      savedAt: record.updatedAt,
    };
  } catch (err) {
    for (const url of createdUrls) {
      URL.revokeObjectURL(url);
    }
    throw err;
  }
}

/**
 * Returns local storage statistics (project count, estimated footprint, browser quota estimate)
 * for the Local Storage Management dialog.
 */
export async function getProjectStorageOverview(): Promise<ProjectStorageOverview> {
  const projects = await listSavedProjects();
  const totalEstimatedBytes = projects.reduce(
    (sum, p) => sum + (p.estimatedBytes || 0),
    0
  );

  let browserUsageBytes: number | undefined;
  let browserQuotaBytes: number | undefined;
  if (
    typeof navigator !== 'undefined' &&
    navigator.storage &&
    typeof navigator.storage.estimate === 'function'
  ) {
    try {
      const estimate = await navigator.storage.estimate();
      if (typeof estimate.usage === 'number') {
        browserUsageBytes = estimate.usage;
      }
      if (typeof estimate.quota === 'number') {
        browserQuotaBytes = estimate.quota;
      }
    } catch {
      // Optional API; ignore if unavailable
    }
  }

  return {
    projectCount: projects.length,
    totalEstimatedBytes,
    browserUsageBytes,
    browserQuotaBytes,
    projects,
  };
}

export function formatSavedTimestamp(timestamp: number): string {
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function summarizeImageNames(names: string[], maxShown = 3): string {
  if (names.length === 0) return '无图片';
  if (names.length <= maxShown) return names.join('、');
  return `${names.slice(0, maxShown).join('、')} 等 ${names.length} 张`;
}
