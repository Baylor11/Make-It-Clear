import type {
  AiExportMode,
  Annotation,
  CropRect,
  ExportLayout,
  LoadedImage,
  ScopeShape,
} from '../types/annotation';
import {
  computeExportCanvasPlan,
  computeSafeCanvasScale,
  getCropPixelBox,
  getEffectiveScope,
  originalNormToVisible,
  type CropPixelBox,
  type ExportCanvasPlan,
} from './coordinates';
import { loadImageElement } from './imageLoader';
import { computeMarkerPlacements, type MarkerPlacement } from './markerLayout';
import { formatAiPrompt, selectOptimalExportLayout } from './promptFormatter';
import { describeAnnotationScope } from './scopeSemantics';
import { wrapMixedText } from './textWrap';
import { createZipBlobFromParts } from './zipBuilder';

export { selectOptimalExportLayout };

const CJK_FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", sans-serif';

export interface ExportVisualMetrics {
  markerRadius: number;
  markerFontSize: number;
  markerStrokeWidth: number;
  baseFontSize: number;
  scopeFontSize: number;
  titleFontSize: number;
  metaFontSize: number;
  lineHeight: number;
  scopeLineHeight: number;
  badgeRadius: number;
  panelPadding: number;
  itemGap: number;
  rightPanelWidth: number;
  minBottomPanelWidth: number;
}

export function computeExportMetrics(
  imgWidth: number,
  imgHeight: number
): ExportVisualMetrics {
  const shortSide = Math.max(1, Math.min(imgWidth, imgHeight));
  const reference = Math.max(
    640,
    Math.min(imgWidth, Math.max(shortSide, imgWidth * 0.65))
  );
  const panelScale = Math.min(3.2, Math.max(0.88, reference / 1000));

  let markerRadius = Math.round(16 * panelScale);
  let markerFontSize = Math.round(15 * panelScale);
  let markerStrokeWidth = Math.max(2, Math.round(3 * panelScale));

  if (shortSide < 220) {
    markerRadius = Math.max(10, Math.min(markerRadius, Math.round(shortSide * 0.19)));
    markerFontSize = Math.max(10, Math.round(markerRadius * 0.92));
    markerStrokeWidth = 2;
  }

  const baseFontSize = Math.round(16 * panelScale);
  const scopeFontSize = Math.max(12, Math.round(13.5 * panelScale));
  const titleFontSize = Math.round(20 * panelScale);
  const metaFontSize = Math.round(13 * panelScale);
  const lineHeight = Math.round(baseFontSize * 1.6);
  const scopeLineHeight = Math.round(scopeFontSize * 1.52);
  const badgeRadius = Math.round(13 * panelScale);
  const panelPadding = Math.round(28 * panelScale);
  const itemGap = Math.round(16 * panelScale);
  const rightPanelWidth = Math.round(
    Math.min(Math.max(390 * panelScale, imgWidth * 0.35), 700 * panelScale)
  );
  const minBottomPanelWidth = Math.round(430 * panelScale);

  return {
    markerRadius,
    markerFontSize,
    markerStrokeWidth,
    baseFontSize,
    scopeFontSize,
    titleFontSize,
    metaFontSize,
    lineHeight,
    scopeLineHeight,
    badgeRadius,
    panelPadding,
    itemGap,
    rightPanelWidth,
    minBottomPanelWidth,
  };
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('导出 PNG 失败，图片尺寸可能超出浏览器限制'));
    }, 'image/png');
  });
}

/**
 * Draws any unified ScopeShape (`rect`, `circle`, or tilted `ellipse`) plus its `${number} 范围`
 * attribution tag in active visible image coordinates `[0..visW, 0..visH]`.
 */
function drawScopeShapeOnImage(
  ctx: CanvasRenderingContext2D,
  shape: ScopeShape,
  origW: number,
  origH: number,
  cropBox: CropPixelBox,
  number: number,
  metrics: ExportVisualMetrics,
  placedTags: Array<{ x: number; y: number; w: number; h: number }>
) {
  const visW = cropBox.width;
  const visH = cropBox.height;
  const lineW = Math.max(1.8, Math.round(metrics.markerStrokeWidth * 0.75));
  const dashUnit = Math.max(5, Math.round(lineW * 3));

  ctx.save();

  let tagAnchorX = 0;
  let tagAnchorY = 0;

  const traceShapePath = () => {
    ctx.beginPath();
    if (shape.kind === 'rect') {
      const rx = shape.x * origW - cropBox.x;
      const ry = shape.y * origH - cropBox.y;
      const rw = shape.width * origW;
      const rh = shape.height * origH;
      ctx.rect(rx, ry, rw, rh);
      tagAnchorX = rx;
      tagAnchorY = ry;
    } else if (shape.kind === 'circle') {
      const cx = shape.cx * origW - cropBox.x;
      const cy = shape.cy * origH - cropBox.y;
      const r = Math.max(2, shape.radiusPx);
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      tagAnchorX = cx - r * 0.7;
      tagAnchorY = cy - r;
    } else {
      const cx = shape.cx * origW - cropBox.x;
      const cy = shape.cy * origH - cropBox.y;
      const rx = Math.max(2, shape.rxPx);
      const ry = Math.max(2, shape.ryPx);
      const rot = (shape.rotationDeg * Math.PI) / 180;
      ctx.ellipse(cx, cy, rx, ry, rot, 0, Math.PI * 2);
      const halfW = Math.hypot(rx * Math.cos(rot), ry * Math.sin(rot));
      const halfH = Math.hypot(rx * Math.sin(rot), ry * Math.cos(rot));
      tagAnchorX = cx - halfW * 0.55;
      tagAnchorY = cy - halfH;
    }
  };

  // Weak translucent blue fill leaving underlying details legible
  traceShapePath();
  ctx.fillStyle = 'rgba(37, 99, 235, 0.065)';
  ctx.fill();

  // White outer halo stroke for contrast over dark or blue backgrounds
  ctx.setLineDash([]);
  traceShapePath();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.lineWidth = lineW + 2;
  ctx.stroke();

  // Dashed primary blue stroke
  ctx.setLineDash([dashUnit, Math.round(dashUnit * 0.7)]);
  traceShapePath();
  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = lineW;
  ctx.stroke();
  ctx.setLineDash([]);

  // Scope attribution pill tag: e.g. "1 范围"
  const tagText = `${number} 范围`;
  const tagFontSize = Math.max(10, Math.round(metrics.markerFontSize * 0.76));
  ctx.font = `700 ${tagFontSize}px ${CJK_FONT_STACK}`;
  const textW = ctx.measureText(tagText).width;
  const tagPadX = Math.max(5, Math.round(tagFontSize * 0.48));
  const tagPadY = Math.max(2, Math.round(tagFontSize * 0.24));
  const tagW = Math.ceil(textW + tagPadX * 2);
  const tagH = Math.ceil(tagFontSize + tagPadY * 2);

  let tagX = Math.max(2, Math.min(tagAnchorX, Math.max(2, visW - tagW - 2)));
  let tagY =
    tagAnchorY >= tagH + 4
      ? tagAnchorY - tagH - 2
      : Math.min(Math.max(2, tagAnchorY + 3), Math.max(2, visH - tagH - 2));

  for (const prev of placedTags) {
    const overlapsX = tagX < prev.x + prev.w + 4 && tagX + tagW + 4 > prev.x;
    const overlapsY = tagY < prev.y + prev.h + 2 && tagY + tagH + 2 > prev.y;
    if (overlapsX && overlapsY) {
      if (prev.x + prev.w + 6 + tagW <= visW - 2) {
        tagX = prev.x + prev.w + 6;
      } else {
        tagY = Math.min(Math.max(2, visH - tagH - 2), prev.y + prev.h + 3);
      }
    }
  }
  placedTags.push({ x: tagX, y: tagY, w: tagW, h: tagH });

  const tagRadius = Math.max(3, Math.round(tagH * 0.24));
  ctx.beginPath();
  ctx.roundRect(tagX, tagY, tagW, tagH, tagRadius);
  ctx.closePath();
  ctx.fillStyle = '#2563EB';
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = Math.max(1, lineW * 0.6);
  ctx.stroke();

  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(tagText, tagX + tagPadX, tagY + tagH / 2 + tagFontSize * 0.04);

  ctx.restore();
}

function drawMarkerCallout(
  ctx: CanvasRenderingContext2D,
  placement: MarkerPlacement,
  visW: number,
  visH: number,
  number: number,
  radius: number,
  fontSize: number,
  strokeWidth: number
) {
  const { targetX, targetY, badgeX, badgeY, hasLeader } = placement;

  ctx.save();

  if (hasLeader) {
    const dotRadius = Math.max(3, Math.round(radius * 0.24));
    const dotPad = dotRadius + 1.5;
    const dotX = Math.min(Math.max(dotPad, targetX), Math.max(dotPad, visW - dotPad));
    const dotY = Math.min(Math.max(dotPad, targetY), Math.max(dotPad, visH - dotPad));

    ctx.beginPath();
    ctx.moveTo(dotX, dotY);
    ctx.lineTo(badgeX, badgeY);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(3.5, strokeWidth * 1.7);
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(dotX, dotY);
    ctx.lineTo(badgeX, badgeY);
    ctx.strokeStyle = '#2563EB';
    ctx.lineWidth = Math.max(2, strokeWidth * 0.9);
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(dotX, dotY, dotRadius + Math.max(1.5, strokeWidth * 0.55), 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(dotX, dotY, dotRadius, 0, Math.PI * 2);
    ctx.fillStyle = '#2563EB';
    ctx.fill();
  }

  ctx.shadowColor = 'rgba(15, 23, 42, 0.28)';
  ctx.shadowBlur = Math.max(4, radius * 0.42);
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = Math.max(1, radius * 0.12);

  ctx.beginPath();
  ctx.arc(badgeX, badgeY, radius + strokeWidth, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();

  ctx.shadowColor = 'transparent';

  ctx.beginPath();
  ctx.arc(badgeX, badgeY, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#2563EB';
  ctx.fill();

  const label = String(number);
  const adjustedFont =
    label.length >= 3
      ? Math.round(fontSize * 0.74)
      : label.length === 2
        ? Math.round(fontSize * 0.86)
        : fontSize;
  ctx.font = `700 ${adjustedFont}px ${CJK_FONT_STACK}`;
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, badgeX, badgeY + adjustedFont * 0.04);

  ctx.restore();
}

/**
 * Draws the auxiliary annotation overlay layer (scope shapes + leader lines + pins)
 * onto an existing 2D context positioned at `(0, 0)` with logical size `(cropBox.width, cropBox.height)`.
 */
function drawAnnotationOverlayLayer(
  ctx: CanvasRenderingContext2D,
  annotations: Annotation[],
  origW: number,
  origH: number,
  cropBox: CropPixelBox,
  metrics: ExportVisualMetrics
) {
  const visW = cropBox.width;
  const visH = cropBox.height;

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, visW, visH);
  ctx.clip();

  const placedTags: Array<{ x: number; y: number; w: number; h: number }> = [];
  annotations.forEach((ann, idx) => {
    const scope = getEffectiveScope(ann);
    if (scope) {
      drawScopeShapeOnImage(
        ctx,
        scope,
        origW,
        origH,
        cropBox,
        idx + 1,
        metrics,
        placedTags
      );
    }
  });
  ctx.restore();

  const visiblePoints = annotations.map((ann) => {
    const vis = originalNormToVisible(ann.x, ann.y, origW, origH, {
      x: cropBox.x / origW,
      y: cropBox.y / origH,
      width: cropBox.width / origW,
      height: cropBox.height / origH,
    });
    return {
      id: ann.id,
      x: vis.normX,
      y: vis.normY,
    };
  });

  const placements = computeMarkerPlacements(
    visiblePoints,
    visW,
    visH,
    metrics.markerRadius,
    metrics.markerStrokeWidth
  );

  placements.forEach((placement, index) => {
    drawMarkerCallout(
      ctx,
      placement,
      visW,
      visH,
      index + 1,
      metrics.markerRadius,
      metrics.markerFontSize,
      metrics.markerStrokeWidth
    );
  });
}

interface DecodedExportSnapshot {
  img: HTMLImageElement;
  sourceWidth: number;
  sourceHeight: number;
  plan: ExportCanvasPlan;
}

/**
 * Decodes the source image ONCE and computes ONE ExportCanvasPlan from the true decoded bitmap
 * pixels (`naturalWidth × naturalHeight`) + normalized `cropRect`. Shared across clean base PNG,
 * reference overlay PNG, preview dialog, and text instructions so pixels & coordinates never diverge.
 */
async function decodeAndPlanExport(
  loadedImage: LoadedImage,
  cropRect?: CropRect
): Promise<DecodedExportSnapshot> {
  const img = await loadImageElement(loadedImage.src);
  const sourceWidth = Math.max(1, img.naturalWidth || loadedImage.width);
  const sourceHeight = Math.max(1, img.naturalHeight || loadedImage.height);
  const plan = computeExportCanvasPlan(sourceWidth, sourceHeight, cropRect);
  return { img, sourceWidth, sourceHeight, plan };
}

async function renderCleanOriginalFromSnapshot(
  snapshot: DecodedExportSnapshot
): Promise<{
  blob: Blob;
  width: number;
  height: number;
  cropWidth: number;
  cropHeight: number;
  isCropped: boolean;
  scaleApplied: boolean;
  safeScale: number;
  sourceWidth: number;
  sourceHeight: number;
}> {
  const { img, sourceWidth, sourceHeight, plan } = snapshot;
  const { cropBox, outWidth, outHeight, scaleX, scaleY } = plan;

  const canvas = document.createElement('canvas');
  canvas.width = outWidth;
  canvas.height = outHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('无法创建导出画布');
  }

  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    img,
    cropBox.x,
    cropBox.y,
    cropBox.width,
    cropBox.height,
    0,
    0,
    cropBox.width,
    cropBox.height
  );

  const blob = await canvasToPngBlob(canvas);
  return {
    blob,
    width: outWidth,
    height: outHeight,
    cropWidth: cropBox.width,
    cropHeight: cropBox.height,
    isCropped: cropBox.isCropped,
    scaleApplied: plan.scaleApplied,
    safeScale: plan.safeScale,
    sourceWidth,
    sourceHeight,
  };
}

async function renderReferenceOverlayFromSnapshot(
  snapshot: DecodedExportSnapshot,
  annotations: Annotation[]
): Promise<{
  blob: Blob;
  width: number;
  height: number;
  scaleApplied: boolean;
  safeScale: number;
}> {
  const { img, sourceWidth, sourceHeight, plan } = snapshot;
  const { cropBox, outWidth, outHeight, scaleX, scaleY } = plan;
  const metrics = computeExportMetrics(cropBox.width, cropBox.height);

  const canvas = document.createElement('canvas');
  canvas.width = outWidth;
  canvas.height = outHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('无法创建参考图画布');
  }

  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Clean base pixels
  ctx.drawImage(
    img,
    cropBox.x,
    cropBox.y,
    cropBox.width,
    cropBox.height,
    0,
    0,
    cropBox.width,
    cropBox.height
  );

  // Overlay Make It Clear markers & scopes strictly inside [0..cropBox.width, 0..cropBox.height] under exact (scaleX, scaleY)
  drawAnnotationOverlayLayer(
    ctx,
    annotations,
    sourceWidth,
    sourceHeight,
    cropBox,
    metrics
  );

  const blob = await canvasToPngBlob(canvas);
  return {
    blob,
    width: outWidth,
    height: outHeight,
    scaleApplied: plan.scaleApplied,
    safeScale: plan.safeScale,
  };
}

/**
 * Renders ONLY the clean base image (`01-original.png` / `导出原图`), respecting non-destructive crop.
 * Zero auxiliary markers, zero side panels, never reverse-erased from any composite!
 */
export async function exportCleanOriginalPng(
  loadedImage: LoadedImage,
  cropRect?: CropRect
): Promise<{
  blob: Blob;
  width: number;
  height: number;
  cropWidth: number;
  cropHeight: number;
  isCropped: boolean;
  scaleApplied: boolean;
  safeScale: number;
}> {
  const snapshot = await decodeAndPlanExport(loadedImage, cropRect);
  return renderCleanOriginalFromSnapshot(snapshot);
}

/**
 * Renders `02-reference.png` (exact same dimensions & 1:1 affine pixel alignment as `01-original.png`,
 * zero side/bottom notes panel, zero added margins).
 */
export async function exportReferenceOverlayPng(
  loadedImage: LoadedImage,
  annotations: Annotation[],
  cropRect?: CropRect
): Promise<{
  blob: Blob;
  width: number;
  height: number;
  scaleApplied: boolean;
  safeScale: number;
}> {
  const snapshot = await decodeAndPlanExport(loadedImage, cropRect);
  return renderReferenceOverlayFromSnapshot(snapshot, annotations);
}

/**
 * Renders the preview components (`01-original.png`, optional `02-reference.png`, and default `03-instructions.txt`)
 * from a single immutable tab snapshot so the user can inspect images and edit instructions before ZIP download.
 */
export async function prepareAiExportPreviewAssets(
  loadedImage: LoadedImage,
  annotations: Annotation[],
  cropRect: CropRect | undefined,
  displayName?: string
): Promise<{
  originalBlob: Blob;
  referenceBlob: Blob;
  defaultStandardText: string;
  defaultPureText: string;
  width: number;
  height: number;
  cropWidth: number;
  cropHeight: number;
  isCropped: boolean;
  scaleApplied: boolean;
  safeScale: number;
}> {
  const snapshot = await decodeAndPlanExport(loadedImage, cropRect);
  const [cleanRes, refRes] = await Promise.all([
    renderCleanOriginalFromSnapshot(snapshot),
    renderReferenceOverlayFromSnapshot(snapshot, annotations),
  ]);

  const actualImageMeta: LoadedImage = {
    ...loadedImage,
    width: snapshot.sourceWidth,
    height: snapshot.sourceHeight,
  };

  const defaultStandardText = formatAiPrompt(annotations, actualImageMeta, {
    cropRect,
    mode: 'standard',
    displayName,
  });
  const defaultPureText = formatAiPrompt(annotations, actualImageMeta, {
    cropRect,
    mode: 'pure',
    displayName,
  });

  return {
    originalBlob: cleanRes.blob,
    referenceBlob: refRes.blob,
    defaultStandardText,
    defaultPureText,
    width: cleanRes.width,
    height: cleanRes.height,
    cropWidth: cleanRes.cropWidth,
    cropHeight: cleanRes.cropHeight,
    isCropped: cleanRes.isCropped,
    scaleApplied: cleanRes.scaleApplied,
    safeScale: cleanRes.safeScale,
  };
}

/**
 * Packages already-prepared (and optionally user-edited) AI modification package assets into a `.zip` Blob.
 */
export async function buildAiPackageZipFromAssets(params: {
  mode: AiExportMode;
  originalBlob: Blob;
  referenceBlob: Blob | null;
  instructionsText: string;
}): Promise<Blob> {
  if (params.mode === 'pure' || !params.referenceBlob) {
    return createZipBlobFromParts([
      { name: '01-original.png', content: params.originalBlob },
      { name: '03-instructions.txt', content: params.instructionsText },
    ]);
  }
  return createZipBlobFromParts([
    { name: '01-original.png', content: params.originalBlob },
    { name: '02-reference.png', content: params.referenceBlob },
    { name: '03-instructions.txt', content: params.instructionsText },
  ]);
}

/**
 * Exports the complete AI Modification Package `.zip` from a single immutable snapshot:
 * - Standard Mode: `01-original.png` + `02-reference.png` + `03-instructions.txt`
 * - Pure Mode:     `01-original.png` + `03-instructions.txt` (no reference image)
 */
export async function exportAiModificationPackageZip(
  loadedImage: LoadedImage,
  annotations: Annotation[],
  cropRect: CropRect | undefined,
  mode: AiExportMode,
  options?: {
    customInstructionsText?: string;
    displayName?: string;
  }
): Promise<{
  zipBlob: Blob;
  originalBlob: Blob;
  referenceBlob: Blob | null;
  instructionsText: string;
  width: number;
  height: number;
  cropWidth: number;
  cropHeight: number;
  scaleApplied: boolean;
  safeScale: number;
  mode: AiExportMode;
}> {
  const snapshot = await decodeAndPlanExport(loadedImage, cropRect);
  const cleanRes = await renderCleanOriginalFromSnapshot(snapshot);
  const actualImageMeta: LoadedImage = {
    ...loadedImage,
    width: snapshot.sourceWidth,
    height: snapshot.sourceHeight,
  };
  const instructionsText =
    options?.customInstructionsText ??
    formatAiPrompt(annotations, actualImageMeta, {
      cropRect,
      mode,
      displayName: options?.displayName,
    });

  if (mode === 'pure') {
    const zipBlob = await buildAiPackageZipFromAssets({
      mode: 'pure',
      originalBlob: cleanRes.blob,
      referenceBlob: null,
      instructionsText,
    });
    return {
      zipBlob,
      originalBlob: cleanRes.blob,
      referenceBlob: null,
      instructionsText,
      width: cleanRes.width,
      height: cleanRes.height,
      cropWidth: cleanRes.cropWidth,
      cropHeight: cleanRes.cropHeight,
      scaleApplied: cleanRes.scaleApplied,
      safeScale: cleanRes.safeScale,
      mode,
    };
  }

  const refRes = await renderReferenceOverlayFromSnapshot(
    snapshot,
    annotations
  );
  const zipBlob = await buildAiPackageZipFromAssets({
    mode: 'standard',
    originalBlob: cleanRes.blob,
    referenceBlob: refRes.blob,
    instructionsText,
  });

  return {
    zipBlob,
    originalBlob: cleanRes.blob,
    referenceBlob: refRes.blob,
    instructionsText,
    width: cleanRes.width,
    height: cleanRes.height,
    cropWidth: cleanRes.cropWidth,
    cropHeight: cleanRes.cropHeight,
    scaleApplied: cleanRes.scaleApplied,
    safeScale: cleanRes.safeScale,
    mode,
  };
}

interface PreparedNoteItem {
  number: number;
  hasScope: boolean;
  bodyLines: string[];
  scopeLines: string[];
  scopeBlockGap: number;
  cardHeight: number;
}

export interface ExportResult {
  blob: Blob;
  layout: ExportLayout;
  width: number;
  height: number;
  logicalWidth: number;
  logicalHeight: number;
  scaleApplied: boolean;
  safeScale: number;
}

/**
 * Exports the human-readable composite annotated PNG (`导出标注图`) with right or bottom notes panel,
 * computed against the active visible (cropped) image region.
 */
export async function exportAnnotatedPng(
  loadedImage: LoadedImage,
  annotations: Annotation[],
  cropRect?: CropRect
): Promise<ExportResult> {
  const img = await loadImageElement(loadedImage.src);
  const origW = img.naturalWidth || loadedImage.width;
  const origH = img.naturalHeight || loadedImage.height;
  const cropBox = getCropPixelBox(origW, origH, cropRect);
  const imgW = cropBox.width;
  const imgH = cropBox.height;

  const layout = selectOptimalExportLayout(imgW, imgH);
  const metrics = computeExportMetrics(imgW, imgH);

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = 1;
  measureCanvas.height = 1;
  const measureCtx = measureCanvas.getContext('2d');
  if (!measureCtx) {
    throw new Error('无法初始化 Canvas 绘图上下文');
  }

  const cardInnerPadX = Math.round(metrics.panelPadding * 0.55);
  const cardInnerPadY = Math.round(metrics.panelPadding * 0.48);
  const badgeColWidth =
    metrics.badgeRadius * 2 + Math.round(metrics.panelPadding * 0.45);

  const panelWidth =
    layout === 'right'
      ? metrics.rightPanelWidth
      : Math.max(imgW, metrics.minBottomPanelWidth);

  const columns =
    layout === 'bottom' && panelWidth >= 1100 && annotations.length >= 2 ? 2 : 1;
  const columnGap = Math.round(metrics.itemGap * 1.1);
  const totalInnerWidth = panelWidth - metrics.panelPadding * 2;
  const cardWidth =
    columns === 2
      ? Math.floor((totalInnerWidth - columnGap) / 2)
      : totalInnerWidth;
  const textMaxWidth = Math.max(
    120,
    cardWidth - cardInnerPadX * 2 - badgeColWidth
  );

  const scopeBlockGap = Math.max(6, Math.round(metrics.baseFontSize * 0.45));

  const preparedItems: PreparedNoteItem[] = annotations.map((ann, idx) => {
    const number = idx + 1;
    const scopeInfo = describeAnnotationScope(ann, number, origW, origH);

    measureCtx.font = `400 ${metrics.baseFontSize}px ${CJK_FONT_STACK}`;
    const bodyLines = wrapMixedText(
      scopeInfo.pngBodyText,
      textMaxWidth,
      (s) => measureCtx.measureText(s).width
    );

    measureCtx.font = `500 ${metrics.scopeFontSize}px ${CJK_FONT_STACK}`;
    const scopeLines = wrapMixedText(
      scopeInfo.pngScopeLine,
      textMaxWidth,
      (s) => measureCtx.measureText(s).width
    );

    const bodyHeight = bodyLines.length * metrics.lineHeight;
    const scopeHeight = scopeLines.length * metrics.scopeLineHeight;
    const contentBlockHeight = Math.max(
      metrics.badgeRadius * 2,
      bodyHeight + scopeBlockGap + scopeHeight
    );
    const cardHeight = contentBlockHeight + cardInnerPadY * 2;

    return {
      number,
      hasScope: scopeInfo.hasScope,
      bodyLines,
      scopeLines,
      scopeBlockGap,
      cardHeight,
    };
  });

  const headerBlockHeight = Math.round(
    metrics.titleFontSize * 1.5 + metrics.itemGap * 1.2
  );
  const footerBlockHeight = Math.round(
    metrics.metaFontSize * 1.8 + metrics.itemGap * 0.6
  );

  let itemsTotalHeight = 0;
  if (preparedItems.length === 0) {
    itemsTotalHeight = Math.round(metrics.lineHeight * 2.2);
  } else if (columns === 1) {
    itemsTotalHeight =
      preparedItems.reduce((acc, it) => acc + it.cardHeight, 0) +
      metrics.itemGap * (preparedItems.length - 1);
  } else {
    for (let i = 0; i < preparedItems.length; i += 2) {
      const leftH = preparedItems[i].cardHeight;
      const rightH = preparedItems[i + 1]?.cardHeight ?? 0;
      itemsTotalHeight += Math.max(leftH, rightH);
      if (i + 2 < preparedItems.length) {
        itemsTotalHeight += metrics.itemGap;
      }
    }
  }

  const requiredPanelHeight =
    metrics.panelPadding * 2 +
    headerBlockHeight +
    itemsTotalHeight +
    footerBlockHeight;

  const logicalWidth = layout === 'right' ? imgW + panelWidth : panelWidth;
  const logicalHeight =
    layout === 'right'
      ? Math.max(imgH, requiredPanelHeight)
      : imgH + requiredPanelHeight;

  const safeScale = computeSafeCanvasScale(logicalWidth, logicalHeight);
  const finalWidth = Math.max(1, Math.round(logicalWidth * safeScale));
  const finalHeight = Math.max(1, Math.round(logicalHeight * safeScale));

  const canvas = document.createElement('canvas');
  canvas.width = finalWidth;
  canvas.height = finalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('无法创建导出画布');
  }

  ctx.scale(safeScale, safeScale);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(0, 0, logicalWidth, logicalHeight);

  // Draw clean active cropped image region at (0, 0)
  ctx.drawImage(
    img,
    cropBox.x,
    cropBox.y,
    cropBox.width,
    cropBox.height,
    0,
    0,
    imgW,
    imgH
  );

  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1;
  if (layout === 'right' && logicalHeight > imgH) {
    ctx.beginPath();
    ctx.moveTo(0, imgH + 0.5);
    ctx.lineTo(imgW, imgH + 0.5);
    ctx.stroke();
  }
  if (layout === 'bottom' && logicalWidth > imgW) {
    ctx.beginPath();
    ctx.moveTo(imgW + 0.5, 0);
    ctx.lineTo(imgW + 0.5, imgH);
    ctx.stroke();
  }

  // Draw scope shapes, leader lines, anchors, and numbered badges strictly on [0..imgW, 0..imgH]
  drawAnnotationOverlayLayer(ctx, annotations, origW, origH, cropBox, metrics);

  // Draw Notes Panel
  const panelX = layout === 'right' ? imgW : 0;
  const panelY = layout === 'right' ? 0 : imgH;
  const panelH = layout === 'right' ? logicalHeight : requiredPanelHeight;

  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(panelX, panelY, panelWidth, panelH);

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = Math.max(1, Math.round(metrics.markerStrokeWidth * 0.5));
  ctx.beginPath();
  if (layout === 'right') {
    ctx.moveTo(panelX + 0.5, 0);
    ctx.lineTo(panelX + 0.5, logicalHeight);
  } else {
    ctx.moveTo(0, panelY + 0.5);
    ctx.lineTo(logicalWidth, panelY + 0.5);
  }
  ctx.stroke();

  const contentStartX = panelX + metrics.panelPadding;
  let cursorY = panelY + metrics.panelPadding;

  ctx.fillStyle = '#0F172A';
  ctx.font = `700 ${metrics.titleFontSize}px ${CJK_FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(`修改说明（共 ${annotations.length} 项）`, contentStartX, cursorY);

  cursorY += headerBlockHeight;

  if (preparedItems.length === 0) {
    ctx.fillStyle = '#64748B';
    ctx.font = `400 ${metrics.baseFontSize}px ${CJK_FONT_STACK}`;
    ctx.fillText('暂无修改标记', contentStartX, cursorY);
    cursorY += Math.round(metrics.lineHeight * 2.2);
  } else if (columns === 1) {
    for (const item of preparedItems) {
      drawNoteCard(
        ctx,
        contentStartX,
        cursorY,
        cardWidth,
        item.cardHeight,
        item,
        metrics,
        cardInnerPadX,
        cardInnerPadY,
        badgeColWidth
      );
      cursorY += item.cardHeight + metrics.itemGap;
    }
    cursorY -= metrics.itemGap;
  } else {
    for (let i = 0; i < preparedItems.length; i += 2) {
      const leftItem = preparedItems[i];
      const rightItem = preparedItems[i + 1];
      const rowHeight = Math.max(leftItem.cardHeight, rightItem?.cardHeight ?? 0);

      drawNoteCard(
        ctx,
        contentStartX,
        cursorY,
        cardWidth,
        rowHeight,
        leftItem,
        metrics,
        cardInnerPadX,
        cardInnerPadY,
        badgeColWidth
      );

      if (rightItem) {
        drawNoteCard(
          ctx,
          contentStartX + cardWidth + columnGap,
          cursorY,
          cardWidth,
          rowHeight,
          rightItem,
          metrics,
          cardInnerPadX,
          cardInnerPadY,
          badgeColWidth
        );
      }

      cursorY += rowHeight + metrics.itemGap;
    }
    cursorY -= metrics.itemGap;
  }

  const footerY = Math.max(
    cursorY + Math.round(metrics.itemGap * 0.9),
    panelY + panelH - metrics.panelPadding - Math.round(metrics.metaFontSize * 1.1)
  );
  ctx.fillStyle = '#94A3B8';
  ctx.font = `500 ${metrics.metaFontSize}px ${CJK_FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('Make It Clear', contentStartX, footerY);

  const blob = await canvasToPngBlob(canvas);
  return {
    blob,
    layout,
    width: finalWidth,
    height: finalHeight,
    logicalWidth,
    logicalHeight,
    scaleApplied: safeScale < 0.999,
    safeScale,
  };
}

function drawNoteCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  item: PreparedNoteItem,
  metrics: ExportVisualMetrics,
  padX: number,
  padY: number,
  badgeColWidth: number
) {
  const radius = Math.max(6, Math.round(metrics.badgeRadius * 0.6));

  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.closePath();
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = item.hasScope ? '#BFDBFE' : '#E2E8F0';
  ctx.lineWidth = Math.max(1, Math.round(metrics.markerStrokeWidth * 0.45));
  ctx.stroke();

  const badgeCx = x + padX + metrics.badgeRadius;
  const badgeCy = y + padY + Math.round(metrics.lineHeight * 0.5);

  ctx.beginPath();
  ctx.arc(badgeCx, badgeCy, metrics.badgeRadius, 0, Math.PI * 2);
  ctx.fillStyle = '#2563EB';
  ctx.fill();

  const numStr = String(item.number);
  const numFont =
    numStr.length >= 3
      ? Math.round(metrics.badgeRadius * 0.82)
      : numStr.length === 2
        ? Math.round(metrics.badgeRadius * 0.95)
        : Math.round(metrics.badgeRadius * 1.1);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 ${numFont}px ${CJK_FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(numStr, badgeCx, badgeCy + numFont * 0.04);

  const textX = x + padX + badgeColWidth;
  let lineY =
    y + padY + Math.round((metrics.lineHeight - metrics.baseFontSize) * 0.45);

  ctx.fillStyle = '#0F172A';
  ctx.font = `400 ${metrics.baseFontSize}px ${CJK_FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  for (const line of item.bodyLines) {
    ctx.fillText(line, textX, lineY);
    lineY += metrics.lineHeight;
  }

  lineY += item.scopeBlockGap;
  ctx.fillStyle = item.hasScope ? '#1D4ED8' : '#64748B';
  ctx.font = `500 ${metrics.scopeFontSize}px ${CJK_FONT_STACK}`;

  for (const sLine of item.scopeLines) {
    ctx.fillText(sLine, textX, lineY);
    lineY += metrics.scopeLineHeight;
  }
}

export function triggerFileDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function stripImageExtension(originalName: string): string {
  return originalName.replace(/\.(png|jpe?g|webp)$/i, '') || 'image';
}

export function triggerBlobDownload(blob: Blob, originalName: string) {
  const baseName = stripImageExtension(originalName);
  triggerFileDownload(blob, `${baseName}-make-it-clear.png`);
}
