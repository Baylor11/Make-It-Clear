import type {
  AiExportMode,
  Annotation,
  CropRect,
  TabViewState,
} from './annotation';

/**
 * Project type discriminator. Currently 'image'; extensible for future project types
 * (e.g. slides/PPT) without altering the core project container schema.
 */
export type ProjectType = 'image' | 'ppt';

export const CURRENT_PROJECT_SCHEMA_VERSION = 5;

export type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'error';

export interface StoredPptMeta {
  /** Original .pptx filename preserved untouched */
  originalFileName: string;
  /** Key referencing the single original .pptx Blob in `image_blobs` store */
  sourceBlobKey: string;
  /** Byte size of the original .pptx Blob */
  sourceBlobSize: number;
  /** Logical slide dimensions at 96 DPI */
  slideWidth: number;
  slideHeight: number;
  aspectRatioLabel: string;
}

export interface StoredProjectImage {
  imageId: string;
  /** Key referencing raw original image Blob in the `image_blobs` IndexedDB store */
  blobKey: string;
  blobSize: number;
  mimeType: string;
  /** Raw original filename metadata */
  name: string;
  /** Disambiguated UI tab display name */
  displayName: string;
  width: number;
  height: number;
  isDemo: boolean;
  annotations: Annotation[];
  cropRect?: CropRect;
  activeAnnotationId: string | null;
  viewState: TabViewState;
}

export interface StoredProjectRecord {
  projectId: string;
  projectName: string;
  projectType: ProjectType;
  createdAt: number;
  updatedAt: number;
  thumbnail?: string;
  activeImageId: string | null;
  images: StoredProjectImage[];
  annotationCount: number;
  aiExportMode: AiExportMode;
  schemaVersion: number;
  /** Monotonic revision for multi-tab concurrent edit protection */
  revision: number;
  /** Estimated total storage footprint in bytes (raw blobs + metadata) */
  estimatedBytes: number;
  /** Present when projectType === 'ppt': metadata for the single stored .pptx binary */
  pptMeta?: StoredPptMeta;
}

export interface SavedProjectSummary {
  projectId: string;
  projectName: string;
  /** Alias of projectName for compatibility */
  title: string;
  projectType: ProjectType;
  createdAt: number;
  updatedAt: number;
  /** Alias of updatedAt for compatibility */
  savedAt: number;
  revision: number;
  imageCount: number;
  annotationCount: number;
  imageNames: string[];
  thumbnail?: string;
  /** Alias of thumbnail for compatibility */
  thumbnailDataUrl?: string;
  estimatedBytes: number;
  aiExportMode: AiExportMode;
  schemaVersion: number;
}

export interface ProjectStorageOverview {
  projectCount: number;
  totalEstimatedBytes: number;
  browserUsageBytes?: number;
  browserQuotaBytes?: number;
  projects: SavedProjectSummary[];
}
