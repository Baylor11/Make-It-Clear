import type { ImageTabSession } from '../../hooks/useMarkHereStore';
import type { AiExportMode } from '../../types/annotation';
import type { PptxRenderCache } from './pptxRenderer';
import type { PptxDeck } from './types';

/**
 * Independent document session for a single open `.pptx` file.
 * Cross-document identity is ALWAYS keyed by stable `projectId`, and per-slide identity
 * inside a document is keyed by `(projectId, slideId)` — never by filename, page number,
 * or bare `slideId` (which commonly collides on `slide-256`, `slide-257`, `slide-258`).
 */
export interface PptDocumentSession {
  projectId: string;
  projectName: string;
  /** Disambiguated display label for top document tabs when identical filenames are open */
  displayLabel: string;
  fileName: string;
  sourceBlob: Blob;
  deck: PptxDeck;
  renderCache: PptxRenderCache;
  tabs: ImageTabSession[];
  activeSlideTabId: string;
  thumbs: Record<string, string>;
  savedRevision: number | null;
  lastSavedSignature: string | null;
  saveErrorMessage: string | null;
  aiExportMode: AiExportMode;
  /** Timestamp of last activation, used for bounded inactive-document cache eviction */
  lastActivatedAt: number;
}

export interface PptDocumentTabItem {
  projectId: string;
  displayLabel: string;
  fileName: string;
  slideCount: number;
}

/**
 * Disambiguates a PPTX filename against currently open PPT document tab labels,
 * e.g. `check.pptx`, `check (2).pptx`, `check (3).pptx`.
 */
export function disambiguatePptDisplayLabel(
  fileName: string,
  existingLabels: Iterable<string>
): string {
  const used = new Set(existingLabels);
  const trimmed = fileName.trim() || '未命名.pptx';
  if (!used.has(trimmed)) return trimmed;

  const match = trimmed.match(/^(.*?)(\.pptx)$/i);
  const base = match ? match[1] : trimmed;
  const ext = match ? match[2] : '';

  let idx = 2;
  while (used.has(`${base} (${idx})${ext}`)) {
    idx += 1;
  }
  return `${base} (${idx})${ext}`;
}
