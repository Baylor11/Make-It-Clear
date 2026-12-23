import type {
  Annotation,
  CropRect,
  LoadedImage,
  ScopeTargetMode,
} from '../types/annotation';
import {
  clamp,
  clamp01,
  computeExportCanvasPlan,
  getEffectiveScope,
  getPositionDetails,
  transformEllipseToCanvasSpace,
} from './coordinates';
import {
  describeAnnotationScope,
  getEffectiveScopeTargetMode,
  type AnnotationScopeSemantics,
} from './scopeSemantics';

export type StructuredVisibleScope =
  | {
      kind: 'rect';
      x1Px: number;
      y1Px: number;
      x2Px: number;
      y2Px: number;
      x1Pct: number;
      y1Pct: number;
      x2Pct: number;
      y2Pct: number;
    }
  | {
      kind: 'circle';
      cxPx: number;
      cyPx: number;
      cxPct: number;
      cyPct: number;
      radiusPx: number;
      radiusWidthPct: number;
      radiusHeightPct: number;
    }
  | {
      kind: 'ellipse';
      cxPx: number;
      cyPx: number;
      cxPct: number;
      cyPct: number;
      rxPx: number;
      ryPx: number;
      rxWidthPct: number;
      ryHeightPct: number;
      rotationDeg: number;
    };

export interface StructuredAnnotationItem {
  number: number;
  id: string;
  userText: string;
  scopeTargetMode: ScopeTargetMode;
  anchor: {
    region: string;
    px: number;
    py: number;
    pctX: number;
    pctY: number;
  };
  scope: StructuredVisibleScope | null;
  semantics: AnnotationScopeSemantics;
}

export interface StructuredExportPayload {
  schemaVersion: '0.3.1';
  /** Raw original filename metadata */
  imageName: string;
  /** Disambiguated UI tab display name when multiple images share the same filename */
  displayName: string;
  /** Actual exported 01-original.png / 02-reference.png pixel width (after crop AND safe canvas scale) */
  width: number;
  /** Actual exported 01-original.png / 02-reference.png pixel height (after crop AND safe canvas scale) */
  height: number;
  /** Unscaled visible crop width in source pixels */
  cropWidth: number;
  /** Unscaled visible crop height in source pixels */
  cropHeight: number;
  isCropped: boolean;
  /** True when ultra-long/large dimensions triggered safe canvas scaling on exported PNGs */
  scaleApplied: boolean;
  safeScale: number;
  sourceOriginalWidth: number;
  sourceOriginalHeight: number;
  items: StructuredAnnotationItem[];
}

/**
 * Shared structured export model consumed by AI modification package export (Standard & Pure modes),
 * Export Preview, and clipboard instructions. Maps ALL anchors and scope geometries through
 * `computeExportCanvasPlan` (crop -> final exported PNG canvas transform) so coordinates are
 * guaranteed in-bounds `[0..width, 0..height]` and match `01-original.png` / `02-reference.png` within <= 1 px.
 */
export function buildStructuredExportPayload(
  image: Pick<LoadedImage, 'name' | 'width' | 'height'>,
  annotations: Annotation[],
  cropRect?: CropRect,
  displayName?: string
): StructuredExportPayload {
  const origW = Math.max(1, image.width);
  const origH = Math.max(1, image.height);
  const plan = computeExportCanvasPlan(origW, origH, cropRect);
  const { cropBox, outWidth, outHeight, scaleX, scaleY } = plan;

  const items: StructuredAnnotationItem[] = annotations.map((ann, idx) => {
    const number = idx + 1;
    const pos = getPositionDetails(ann.x, ann.y, origW, origH, cropRect);
    const semantics = describeAnnotationScope(ann, number, origW, origH);
    const scopeTargetMode = getEffectiveScopeTargetMode(ann);
    const rawScope = getEffectiveScope(ann);

    // Map true anchor through exact same crop + (scaleX, scaleY) transform as exported PNGs
    const rawAnchorOutX = (clamp01(ann.x) * origW - cropBox.x) * scaleX;
    const rawAnchorOutY = (clamp01(ann.y) * origH - cropBox.y) * scaleY;
    const anchorPx = clamp(
      Math.round(rawAnchorOutX),
      0,
      Math.max(0, outWidth - 1)
    );
    const anchorPy = clamp(
      Math.round(rawAnchorOutY),
      0,
      Math.max(0, outHeight - 1)
    );
    const anchorPctX = Math.round((clamp(rawAnchorOutX, 0, outWidth) / outWidth) * 100);
    const anchorPctY = Math.round((clamp(rawAnchorOutY, 0, outHeight) / outHeight) * 100);

    let visibleScope: StructuredVisibleScope | null = null;
    if (rawScope) {
      if (rawScope.kind === 'rect') {
        const x1Px = clamp(
          Math.round((rawScope.x * origW - cropBox.x) * scaleX),
          0,
          Math.max(0, outWidth - 1)
        );
        const y1Px = clamp(
          Math.round((rawScope.y * origH - cropBox.y) * scaleY),
          0,
          Math.max(0, outHeight - 1)
        );
        const x2Px = clamp(
          Math.round(((rawScope.x + rawScope.width) * origW - cropBox.x) * scaleX),
          Math.min(outWidth, x1Px + 1),
          outWidth
        );
        const y2Px = clamp(
          Math.round(((rawScope.y + rawScope.height) * origH - cropBox.y) * scaleY),
          Math.min(outHeight, y1Px + 1),
          outHeight
        );
        visibleScope = {
          kind: 'rect',
          x1Px,
          y1Px,
          x2Px,
          y2Px,
          x1Pct: Math.round((x1Px / outWidth) * 100),
          y1Pct: Math.round((y1Px / outHeight) * 100),
          x2Pct: Math.round((x2Px / outWidth) * 100),
          y2Pct: Math.round((y2Px / outHeight) * 100),
        };
      } else if (rawScope.kind === 'circle') {
        const cxPx = clamp(
          Math.round((rawScope.cx * origW - cropBox.x) * scaleX),
          0,
          Math.max(0, outWidth - 1)
        );
        const cyPx = clamp(
          Math.round((rawScope.cy * origH - cropBox.y) * scaleY),
          0,
          Math.max(0, outHeight - 1)
        );
        const rPx = Math.max(
          1,
          Math.round(rawScope.radiusPx * Math.sqrt(scaleX * scaleY) * 10) / 10
        );
        visibleScope = {
          kind: 'circle',
          cxPx,
          cyPx,
          cxPct: Math.round((cxPx / outWidth) * 100),
          cyPct: Math.round((cyPx / outHeight) * 100),
          radiusPx: rPx,
          radiusWidthPct: Math.round((rPx / outWidth) * 1000) / 10,
          radiusHeightPct: Math.round((rPx / outHeight) * 1000) / 10,
        };
      } else {
        const transformed = transformEllipseToCanvasSpace(
          rawScope.cx,
          rawScope.cy,
          rawScope.rxPx,
          rawScope.ryPx,
          rawScope.rotationDeg,
          origW,
          origH,
          plan
        );
        visibleScope = {
          kind: 'ellipse',
          cxPx: transformed.cxPx,
          cyPx: transformed.cyPx,
          cxPct: Math.round((transformed.cxPx / outWidth) * 100),
          cyPct: Math.round((transformed.cyPx / outHeight) * 100),
          rxPx: transformed.rxPx,
          ryPx: transformed.ryPx,
          rxWidthPct: Math.round((transformed.rxPx / outWidth) * 1000) / 10,
          ryHeightPct: Math.round((transformed.ryPx / outHeight) * 1000) / 10,
          rotationDeg: transformed.rotationDeg,
        };
      }
    }

    return {
      number,
      id: ann.id,
      userText: ann.text.trim(),
      scopeTargetMode,
      anchor: {
        region: pos.region,
        px: anchorPx,
        py: anchorPy,
        pctX: anchorPctX,
        pctY: anchorPctY,
      },
      scope: visibleScope,
      semantics,
    };
  });

  return {
    schemaVersion: '0.3.1',
    imageName: image.name,
    displayName: displayName ?? image.name,
    width: outWidth,
    height: outHeight,
    cropWidth: cropBox.width,
    cropHeight: cropBox.height,
    isCropped: cropBox.isCropped,
    scaleApplied: plan.scaleApplied,
    safeScale: plan.safeScale,
    sourceOriginalWidth: origW,
    sourceOriginalHeight: origH,
    items,
  };
}
