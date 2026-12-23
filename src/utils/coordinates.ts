import type {
  Annotation,
  CropRect,
  ScopeRect,
  ScopeShape,
} from '../types/annotation';

export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface PixelPoint {
  x: number;
  y: number;
}

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CropPixelBox {
  x: number;
  y: number;
  width: number;
  height: number;
  isCropped: boolean;
}

export const EXPORT_MAX_CANVAS_DIMENSION = 16384;
export const EXPORT_MAX_CANVAS_AREA = 160_000_000;

export interface ExportCanvasPlan {
  cropBox: CropPixelBox;
  /** Actual output PNG width in integer pixels (after crop AND safe canvas scaling) */
  outWidth: number;
  /** Actual output PNG height in integer pixels (after crop AND safe canvas scaling) */
  outHeight: number;
  /** Exact horizontal affine scale factor applied from cropBox.width -> outWidth */
  scaleX: number;
  /** Exact vertical affine scale factor applied from cropBox.height -> outHeight */
  scaleY: number;
  /** Uniform target safe scale before integer rounding */
  safeScale: number;
  /** True iff output dimensions were scaled down due to browser canvas limits */
  scaleApplied: boolean;
}

export function computeSafeCanvasScale(
  logicalWidth: number,
  logicalHeight: number
): number {
  let safeScale = 1;
  if (
    logicalWidth > EXPORT_MAX_CANVAS_DIMENSION ||
    logicalHeight > EXPORT_MAX_CANVAS_DIMENSION
  ) {
    safeScale = Math.min(
      EXPORT_MAX_CANVAS_DIMENSION / logicalWidth,
      EXPORT_MAX_CANVAS_DIMENSION / logicalHeight
    );
  }
  if (
    logicalWidth * safeScale * (logicalHeight * safeScale) >
    EXPORT_MAX_CANVAS_AREA
  ) {
    safeScale = Math.min(
      safeScale,
      Math.sqrt(EXPORT_MAX_CANVAS_AREA / (logicalWidth * logicalHeight))
    );
  }
  return safeScale;
}

/**
 * Single source of truth for mapping original image + crop into final exported PNG dimensions
 * and affine transform factors. Shared across 01-original.png, 02-reference.png, 03-instructions.txt,
 * top-bar clipboard prompt copy, and the AI Export Preview dialog so coordinates NEVER go out of bounds.
 */
export function computeExportCanvasPlan(
  origWidth: number,
  origHeight: number,
  cropRect?: CropRect
): ExportCanvasPlan {
  const cropBox = getCropPixelBox(origWidth, origHeight, cropRect);
  const safeScale = computeSafeCanvasScale(cropBox.width, cropBox.height);
  const outWidth = Math.max(1, Math.round(cropBox.width * safeScale));
  const outHeight = Math.max(1, Math.round(cropBox.height * safeScale));
  const scaleX = outWidth / Math.max(1, cropBox.width);
  const scaleY = outHeight / Math.max(1, cropBox.height);
  const scaleApplied = outWidth !== cropBox.width || outHeight !== cropBox.height;

  return {
    cropBox,
    outWidth,
    outHeight,
    scaleX,
    scaleY,
    safeScale,
    scaleApplied,
  };
}

/**
 * Transforms an ellipse (defined in original-image pixel radii and clockwise angle) through
 * the exact same 2D affine canvas transform `diag(scaleX, scaleY)` via 2x2 SVD/eigendecomposition,
 * avoiding incorrect naive independent scaling of rotated semi-axes.
 */
export function transformEllipseToCanvasSpace(
  cxOrigNorm: number,
  cyOrigNorm: number,
  rxOrigPx: number,
  ryOrigPx: number,
  rotationDeg: number,
  origWidth: number,
  origHeight: number,
  plan: ExportCanvasPlan
): {
  cxPx: number;
  cyPx: number;
  rxPx: number;
  ryPx: number;
  rotationDeg: number;
} {
  const { cropBox, outWidth, outHeight, scaleX, scaleY } = plan;
  const cxPx = clamp(
    Math.round((clamp01(cxOrigNorm) * origWidth - cropBox.x) * scaleX),
    0,
    Math.max(0, outWidth - 1)
  );
  const cyPx = clamp(
    Math.round((clamp01(cyOrigNorm) * origHeight - cropBox.y) * scaleY),
    0,
    Math.max(0, outHeight - 1)
  );

  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  // M = diag(scaleX, scaleY) * R(rad) * diag(rx, ry)
  const m00 = scaleX * rxOrigPx * cos;
  const m01 = -scaleX * ryOrigPx * sin;
  const m10 = scaleY * rxOrigPx * sin;
  const m11 = scaleY * ryOrigPx * cos;

  // Symmetric positive-definite Q = M * M^T
  const q11 = m00 * m00 + m01 * m01;
  const q22 = m10 * m10 + m11 * m11;
  const q12 = m00 * m10 + m01 * m11;

  const halfTrace = (q11 + q22) / 2;
  const halfDiff = (q11 - q22) / 2;
  const disc = Math.sqrt(Math.max(0, halfDiff * halfDiff + q12 * q12));

  const lambda1 = Math.max(1, halfTrace + disc);
  const lambda2 = Math.max(1, halfTrace - disc);

  const rxPx = Math.max(1, Math.round(Math.sqrt(lambda1) * 10) / 10);
  const ryPx = Math.max(1, Math.round(Math.sqrt(lambda2) * 10) / 10);

  let angleRad = 0.5 * Math.atan2(2 * q12, q11 - q22);
  if (angleRad > Math.PI / 2) angleRad -= Math.PI;
  if (angleRad <= -Math.PI / 2) angleRad += Math.PI;

  const outRotationDeg =
    Math.abs(rxPx - ryPx) < 1e-3
      ? 0
      : Number(((angleRad * 180) / Math.PI).toFixed(1));

  return {
    cxPx,
    cyPx,
    rxPx,
    ryPx,
    rotationDeg: outRotationDeg,
  };
}

export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  if (min > max) return (min + max) / 2;
  return Math.min(max, Math.max(min, value));
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

/**
 * Returns the effective unified ScopeShape of an annotation, seamlessly upgrading
 * legacy `scopeRect` records when `scopeShape` is absent.
 */
export function getEffectiveScope(
  ann: Pick<Annotation, 'scopeShape' | 'scopeRect'>
): ScopeShape | undefined {
  if (ann.scopeShape) {
    return ann.scopeShape;
  }
  if (ann.scopeRect) {
    return {
      kind: 'rect',
      x: ann.scopeRect.x,
      y: ann.scopeRect.y,
      width: ann.scopeRect.width,
      height: ann.scopeRect.height,
    };
  }
  return undefined;
}

/**
 * Converts a normalized CropRect into exact integer pixel bounds on the original source image.
 */
export function getCropPixelBox(
  origWidth: number,
  origHeight: number,
  cropRect?: CropRect
): CropPixelBox {
  const safeW = Math.max(1, Math.round(origWidth));
  const safeH = Math.max(1, Math.round(origHeight));

  if (!cropRect) {
    return { x: 0, y: 0, width: safeW, height: safeH, isCropped: false };
  }

  const x1 = clamp(Math.round(clamp01(cropRect.x) * safeW), 0, safeW - 1);
  const y1 = clamp(Math.round(clamp01(cropRect.y) * safeH), 0, safeH - 1);
  const x2 = clamp(
    Math.round(clamp01(cropRect.x + cropRect.width) * safeW),
    x1 + 1,
    safeW
  );
  const y2 = clamp(
    Math.round(clamp01(cropRect.y + cropRect.height) * safeH),
    y1 + 1,
    safeH
  );

  const width = x2 - x1;
  const height = y2 - y1;
  const isCropped = x1 > 0 || y1 > 0 || width < safeW || height < safeH;

  return { x: x1, y: y1, width, height, isCropped };
}

/**
 * Snaps a normalized CropRect to crisp integer pixel boundaries of the original image.
 */
export function snapCropRectToPixels(
  crop: CropRect,
  origWidth: number,
  origHeight: number
): CropRect | undefined {
  const box = getCropPixelBox(origWidth, origHeight, crop);
  if (!box.isCropped) {
    return undefined;
  }
  return {
    x: box.x / origWidth,
    y: box.y / origHeight,
    width: box.width / origWidth,
    height: box.height / origHeight,
  };
}

/**
 * Maps a normalized [0, 1] point on the currently visible (possibly cropped) stage
 * back to normalized [0, 1] coordinates on the full uncropped original image.
 */
export function visibleNormToOriginalNorm(
  visX: number,
  visY: number,
  origWidth: number,
  origHeight: number,
  cropRect?: CropRect
): NormalizedPoint {
  const box = getCropPixelBox(origWidth, origHeight, cropRect);
  return {
    x: clamp01((box.x + clamp01(visX) * box.width) / origWidth),
    y: clamp01((box.y + clamp01(visY) * box.height) / origHeight),
  };
}

/**
 * Maps an original-image normalized [0, 1] coordinate into normalized [0, 1] and pixel
 * coordinates within the currently active visible (cropped) area.
 */
export function originalNormToVisible(
  origX: number,
  origY: number,
  origWidth: number,
  origHeight: number,
  cropRect?: CropRect
): { normX: number; normY: number; px: number; py: number } {
  const box = getCropPixelBox(origWidth, origHeight, cropRect);
  const px = clamp01(origX) * origWidth - box.x;
  const py = clamp01(origY) * origHeight - box.y;
  return {
    px,
    py,
    normX: box.width > 0 ? px / box.width : 0,
    normY: box.height > 0 ? py / box.height : 0,
  };
}

/**
 * Converts a pointer clientX/clientY coordinate into a normalized [0, 1] point
 * relative to the rendered stage bounding box.
 */
export function clientPointToNormalized(
  clientX: number,
  clientY: number,
  rect: RectLike
): NormalizedPoint {
  if (rect.width <= 0 || rect.height <= 0) {
    return { x: 0, y: 0 };
  }
  const rawX = (clientX - rect.left) / rect.width;
  const rawY = (clientY - rect.top) / rect.height;
  return {
    x: clamp01(rawX),
    y: clamp01(rawY),
  };
}

/**
 * Converts a normalized [0, 1] coordinate into pixel coordinates for a target size.
 */
export function normalizedToPixel(
  x: number,
  y: number,
  width: number,
  height: number
): { px: number; py: number } {
  return {
    px: clamp01(x) * width,
    py: clamp01(y) * height,
  };
}

export function clampScopeRect(rect: ScopeRect): ScopeRect {
  const x = clamp01(rect.x);
  const y = clamp01(rect.y);
  const rawW = Number.isNaN(rect.width) ? 0 : Math.max(0, rect.width);
  const rawH = Number.isNaN(rect.height) ? 0 : Math.max(0, rect.height);
  return {
    x,
    y,
    width: Math.min(1 - x, rawW),
    height: Math.min(1 - y, rawH),
  };
}

export function normalizeRectFromPoints(
  p1: NormalizedPoint,
  p2: NormalizedPoint
): ScopeRect {
  const x1 = clamp01(p1.x);
  const y1 = clamp01(p1.y);
  const x2 = clamp01(p2.x);
  const y2 = clamp01(p2.y);

  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  const right = Math.max(x1, x2);
  const bottom = Math.max(y1, y2);

  return {
    x: left,
    y: top,
    width: Math.max(0, Math.min(1 - left, right - left)),
    height: Math.max(0, Math.min(1 - top, bottom - top)),
  };
}

/**
 * Computes the exact axis-aligned pixel bounding box [minX, minY, maxX, maxY]
 * of any ScopeShape in original full-image pixel space.
 */
export function getScopePixelBoundsInOriginal(
  shape: ScopeShape,
  origWidth: number,
  origHeight: number
): { minX: number; minY: number; maxX: number; maxY: number } {
  if (shape.kind === 'rect') {
    const minX = shape.x * origWidth;
    const minY = shape.y * origHeight;
    return {
      minX,
      minY,
      maxX: (shape.x + shape.width) * origWidth,
      maxY: (shape.y + shape.height) * origHeight,
    };
  }

  if (shape.kind === 'circle') {
    const cx = shape.cx * origWidth;
    const cy = shape.cy * origHeight;
    const r = Math.max(1, shape.radiusPx);
    return {
      minX: cx - r,
      minY: cy - r,
      maxX: cx + r,
      maxY: cy + r,
    };
  }

  // Tilted ellipse exact AABB:
  const cx = shape.cx * origWidth;
  const cy = shape.cy * origHeight;
  const rad = (shape.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const halfW = Math.hypot(shape.rxPx * cos, shape.ryPx * sin);
  const halfH = Math.hypot(shape.rxPx * sin, shape.ryPx * cos);
  return {
    minX: cx - halfW,
    minY: cy - halfH,
    maxX: cx + halfW,
    maxY: cy + halfH,
  };
}

/**
 * Clamps a ScopeShape so its geometric boundary stays inside the active visible crop (or full image).
 */
export function clampScopeShapeToBounds(
  shape: ScopeShape,
  origWidth: number,
  origHeight: number,
  cropRect?: CropRect
): ScopeShape {
  const box = getCropPixelBox(origWidth, origHeight, cropRect);
  const minX = box.x;
  const minY = box.y;
  const maxX = box.x + box.width;
  const maxY = box.y + box.height;

  if (shape.kind === 'rect') {
    const rx1 = clamp(shape.x * origWidth, minX, maxX - 4);
    const ry1 = clamp(shape.y * origHeight, minY, maxY - 4);
    const rx2 = clamp((shape.x + shape.width) * origWidth, rx1 + 4, maxX);
    const ry2 = clamp((shape.y + shape.height) * origHeight, ry1 + 4, maxY);
    return {
      kind: 'rect',
      x: rx1 / origWidth,
      y: ry1 / origHeight,
      width: (rx2 - rx1) / origWidth,
      height: (ry2 - ry1) / origHeight,
    };
  }

  if (shape.kind === 'circle') {
    const maxAllowedR = Math.max(4, Math.min(box.width, box.height) / 2);
    const r = clamp(shape.radiusPx, 4, maxAllowedR);
    const cxPx = clamp(shape.cx * origWidth, minX + r, maxX - r);
    const cyPx = clamp(shape.cy * origHeight, minY + r, maxY - r);
    return {
      kind: 'circle',
      cx: cxPx / origWidth,
      cy: cyPx / origHeight,
      radiusPx: r,
    };
  }

  // Tilted ellipse: canonicalize major/minor axes so rxPx >= ryPx always holds
  let rxPx = Math.max(4, shape.rxPx);
  let ryPx = Math.max(4, shape.ryPx);
  let rawDeg = shape.rotationDeg;
  if (ryPx > rxPx) {
    const tmp = rxPx;
    rxPx = ryPx;
    ryPx = tmp;
    rawDeg += 90;
  }
  rxPx = Math.max(6, rxPx);
  ryPx = Math.max(4, ryPx);

  let normDeg = rawDeg % 180;
  if (normDeg > 90) normDeg -= 180;
  if (normDeg <= -90) normDeg += 180;

  const rad = (normDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let halfW = Math.hypot(rxPx * cos, ryPx * sin);
  let halfH = Math.hypot(rxPx * sin, ryPx * cos);

  // Scale down proportionally if ellipse bounding extents exceed visible crop dimensions
  const maxHalfW = Math.max(4, box.width / 2 - 1);
  const maxHalfH = Math.max(4, box.height / 2 - 1);
  const shrink = Math.min(1, maxHalfW / Math.max(1, halfW), maxHalfH / Math.max(1, halfH));
  if (shrink < 1) {
    rxPx *= shrink;
    ryPx *= shrink;
    halfW *= shrink;
    halfH *= shrink;
  }

  const cxPx = clamp(shape.cx * origWidth, minX + halfW, maxX - halfW);
  const cyPx = clamp(shape.cy * origHeight, minY + halfH, maxY - halfH);

  return {
    kind: 'ellipse',
    cx: cxPx / origWidth,
    cy: cyPx / origHeight,
    rxPx: Math.round(rxPx * 10) / 10,
    ryPx: Math.round(ryPx * 10) / 10,
    rotationDeg: Number(normDeg.toFixed(1)),
  };
}

/**
 * Evaluates whether the TRUE anchor point (anchorX, anchorY in original normalized [0,1])
 * lies inside or on the boundary of a ScopeShape (rect, circle, or tilted ellipse).
 * Never uses the visually offset numbered badge center.
 */
export function isAnchorInsideScopeShape(
  anchorX: number,
  anchorY: number,
  shape: ScopeShape,
  origWidth = 1000,
  origHeight = 1000
): boolean {
  const eps = 1e-5;
  if (shape.kind === 'rect') {
    const cx = clamp01(anchorX);
    const cy = clamp01(anchorY);
    return (
      cx >= shape.x - eps &&
      cx <= shape.x + shape.width + eps &&
      cy >= shape.y - eps &&
      cy <= shape.y + shape.height + eps
    );
  }

  const px = clamp01(anchorX) * origWidth;
  const py = clamp01(anchorY) * origHeight;
  const cxPx = shape.cx * origWidth;
  const cyPx = shape.cy * origHeight;
  const dx = px - cxPx;
  const dy = py - cyPx;

  if (shape.kind === 'circle') {
    return Math.hypot(dx, dy) <= shape.radiusPx + 0.5;
  }

  const rad = (shape.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const u = dx * cos + dy * sin;
  const v = -dx * sin + dy * cos;
  const rx = Math.max(1, shape.rxPx);
  const ry = Math.max(1, shape.ryPx);
  return (u / rx) * (u / rx) + (v / ry) * (v / ry) <= 1.015;
}

/**
 * Legacy helper kept for unit-test compatibility.
 */
export function isAnchorInsideScope(
  anchorX: number,
  anchorY: number,
  rect: ScopeRect
): boolean {
  return isAnchorInsideScopeShape(anchorX, anchorY, { kind: 'rect', ...rect });
}

/**
 * Checks whether a candidate CropRect excludes any existing annotation's true anchor point
 * or truncates any existing annotation's bound scope shape.
 * Returns 1-based annotation numbers of all affected annotations.
 */
export function findAnnotationsAffectedByCrop(
  annotations: Annotation[],
  candidateCrop: CropRect,
  origWidth: number,
  origHeight: number
): Array<{ number: number; reason: 'anchor' | 'scope' | 'both' }> {
  const box = getCropPixelBox(origWidth, origHeight, candidateCrop);
  const minX = box.x;
  const minY = box.y;
  const maxX = box.x + box.width;
  const maxY = box.y + box.height;
  const tol = 1.0;

  const affected: Array<{ number: number; reason: 'anchor' | 'scope' | 'both' }> = [];

  annotations.forEach((ann, index) => {
    const ax = clamp01(ann.x) * origWidth;
    const ay = clamp01(ann.y) * origHeight;
    const anchorOut =
      ax < minX - tol || ax > maxX + tol || ay < minY - tol || ay > maxY + tol;

    let scopeOut = false;
    const scope = getEffectiveScope(ann);
    if (scope) {
      const sb = getScopePixelBoundsInOriginal(scope, origWidth, origHeight);
      scopeOut =
        sb.minX < minX - tol ||
        sb.maxX > maxX + tol ||
        sb.minY < minY - tol ||
        sb.maxY > maxY + tol;
    }

    if (anchorOut && scopeOut) {
      affected.push({ number: index + 1, reason: 'both' });
    } else if (anchorOut) {
      affected.push({ number: index + 1, reason: 'anchor' });
    } else if (scopeOut) {
      affected.push({ number: index + 1, reason: 'scope' });
    }
  });

  return affected;
}

export interface RectPositionDetails {
  x1Pct: number;
  y1Pct: number;
  x2Pct: number;
  y2Pct: number;
  x1Px: number;
  y1Px: number;
  x2Px: number;
  y2Px: number;
}

export function getRectVisibleDetails(
  rect: Pick<ScopeRect, 'x' | 'y' | 'width' | 'height'>,
  origWidth: number,
  origHeight: number,
  cropRect?: CropRect
): RectPositionDetails {
  const box = getCropPixelBox(origWidth, origHeight, cropRect);
  const x1Px = clamp(Math.round(rect.x * origWidth - box.x), 0, box.width);
  const y1Px = clamp(Math.round(rect.y * origHeight - box.y), 0, box.height);
  const x2Px = clamp(
    Math.round((rect.x + rect.width) * origWidth - box.x),
    x1Px,
    box.width
  );
  const y2Px = clamp(
    Math.round((rect.y + rect.height) * origHeight - box.y),
    y1Px,
    box.height
  );

  return {
    x1Px,
    y1Px,
    x2Px,
    y2Px,
    x1Pct: Math.round((x1Px / box.width) * 100),
    y1Pct: Math.round((y1Px / box.height) * 100),
    x2Pct: Math.round((x2Px / box.width) * 100),
    y2Pct: Math.round((y2Px / box.height) * 100),
  };
}

export function getPositionDetails(
  origX: number,
  origY: number,
  origWidth?: number,
  origHeight?: number,
  cropRect?: CropRect
): {
  region: string;
  pctX: number;
  pctY: number;
  px?: number;
  py?: number;
} {
  let visNormX = clamp01(origX);
  let visNormY = clamp01(origY);
  let px: number | undefined;
  let py: number | undefined;

  if (
    typeof origWidth === 'number' &&
    typeof origHeight === 'number' &&
    origWidth > 0 &&
    origHeight > 0
  ) {
    const box = getCropPixelBox(origWidth, origHeight, cropRect);
    const rawPx = clamp01(origX) * origWidth - box.x;
    const rawPy = clamp01(origY) * origHeight - box.y;
    px = clamp(Math.round(rawPx), 0, box.width);
    py = clamp(Math.round(rawPy), 0, box.height);
    visNormX = clamp01(rawPx / box.width);
    visNormY = clamp01(rawPy / box.height);
  }

  const col = visNormX < 0.33 ? '左' : visNormX > 0.67 ? '右' : '中';
  const row = visNormY < 0.33 ? '上' : visNormY > 0.67 ? '下' : '中';

  const regionMap: Record<string, string> = {
    左上: '左上区域',
    中上: '顶部居中',
    右上: '右上区域',
    左中: '左侧中部',
    中中: '画面中央',
    右中: '右侧中部',
    左下: '左下区域',
    中下: '底部居中',
    右下: '右下区域',
  };

  const region = regionMap[`${col}${row}`] ?? '画面内';
  const pctX = Math.round(visNormX * 100);
  const pctY = Math.round(visNormY * 100);

  if (typeof px === 'number' && typeof py === 'number') {
    return { region, pctX, pctY, px, py };
  }
  return { region, pctX, pctY };
}

export function describePosition(x: number, y: number): string {
  const { region, pctX, pctY } = getPositionDetails(x, y);
  return `${region} (${pctX}%, ${pctY}%)`;
}
