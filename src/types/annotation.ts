export interface ScopeRect {
  /** Normalized top-left horizontal coordinate in [0, 1] relative to original source image */
  x: number;
  /** Normalized top-left vertical coordinate in [0, 1] relative to original source image */
  y: number;
  /** Normalized positive width in [0, 1], x + width <= 1 */
  width: number;
  /** Normalized positive height in [0, 1], y + height <= 1 */
  height: number;
}

/**
 * Non-destructive crop region normalized to [0, 1] of the full original source image.
 */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Controls how a bound scope (rect, circle, or ellipse) applies to objects:
 * - whole_object: 对象整体 (default; modifies the entire matched object(s) touched/enclosed by the scope)
 * - region_only:  仅限区域 (strictly restricts modification to pixels inside the geometric scope boundary)
 */
export type ScopeTargetMode = 'whole_object' | 'region_only';

/**
 * Unified scope shape attached to an annotation (at most one active scope per annotation).
 * Positions are stored relative to the full original source image; circle/ellipse radii
 * are stored in native original-image pixels so aspect ratios or crops never distort circles.
 */
export type ScopeShape =
  | {
      kind: 'rect';
      x: number;
      y: number;
      width: number;
      height: number;
    }
  | {
      kind: 'circle';
      cx: number;
      cy: number;
      radiusPx: number;
    }
  | {
      kind: 'ellipse';
      cx: number;
      cy: number;
      rxPx: number;
      ryPx: number;
      /** Rotation angle in degrees (-90, 90], clockwise from +X axis in image space */
      rotationDeg: number;
    };

export interface Annotation {
  id: string;
  /** Normalized horizontal coordinate relative to full original source image width, in [0, 1] */
  x: number;
  /** Normalized vertical coordinate relative to full original source image height, in [0, 1] */
  y: number;
  /** User's original modification instruction / note (never mutated by system scope prompts) */
  text: string;
  /** Unified scope shape (rect, circle, or tilted ellipse) */
  scopeShape?: ScopeShape;
  /** Legacy rectangular scope field kept for backward compatibility */
  scopeRect?: ScopeRect;
  /** How the scope applies to target objects; defaults to 'whole_object' when omitted */
  scopeTargetMode?: ScopeTargetMode;
  createdAt: number;
}

export interface LoadedImage {
  src: string;
  /** Raw original filename metadata preserved untouched */
  name: string;
  /** Native pixel width of the full uncropped source bitmap (matches img.naturalWidth) */
  width: number;
  /** Native pixel height of the full uncropped source bitmap (matches img.naturalHeight) */
  height: number;
  /** Optional logical page width (e.g. PPT slide logical 96-DPI width like 1280 or 960), kept separate from bitmap pixels */
  logicalWidth?: number;
  /** Optional logical page height (e.g. PPT slide logical 96-DPI height like 720), kept separate from bitmap pixels */
  logicalHeight?: number;
  isDemo?: boolean;
  /** Underlying Blob kept for reliable IndexedDB project persistence */
  blob?: Blob;
}

export interface TabViewState {
  zoomMode: 'fit' | 'custom';
  customScale: number;
  scrollLeft: number;
  scrollTop: number;
}

export type ExportLayout = 'right' | 'bottom';

/**
 * Bottom floating dock tools:
 * - select: 选择 (default; select/move markers & scopes, zoom & pan, blank click does not add marker)
 * - point:  批注 (click to add numbered marker & focus input)
 * - rect:   框选 (bind rectangular scope to active annotation)
 * - draw:   画线 / 智能画线 (freehand circle / tilted ellipse scope recognition bound to active annotation)
 * - crop:   裁剪 (non-destructive crop of active image with conflict guard)
 */
export type ToolMode = 'select' | 'point' | 'rect' | 'draw' | 'crop';

/**
 * AI modification package & prompt mode:
 * - standard: 01-original.png + 02-reference.png + 03-instructions.txt
 * - pure:     01-original.png + 03-instructions.txt (pure coordinates, zero reference image mentions)
 */
export type AiExportMode = 'standard' | 'pure';
