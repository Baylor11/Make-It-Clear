/**
 * OOXML DrawingML preset geometry (`<a:prstGeom prst="...">`) path definitions.
 * Shared between `pptxParser.ts` (for object-level compatibility inspection) and
 * `pptxRenderer.ts` (for 2D Canvas rendering) so unknown presets are NEVER silently
 * drawn as solid rectangles without an explicit warning.
 */
export const SUPPORTED_PRESET_GEOMETRIES: ReadonlySet<string> = new Set([
  // Basic rectangles & rounded/snipped variants
  'rect',
  'roundRect',
  'round1Rect',
  'round2SameRect',
  'round2DiagRect',
  'snip1Rect',
  'snip2SameRect',
  'snip2DiagRect',
  'snipRoundRect',
  'flowChartProcess',
  'actionButtonBlank',
  'frame',
  'bevel',
  'plaque',
  // Ellipses & rings
  'ellipse',
  'oval',
  'donut',
  // Polygons & triangles
  'triangle',
  'rtTriangle',
  'diamond',
  'parallelogram',
  'trapezoid',
  'pentagon',
  'homePlate',
  'hexagon',
  'heptagon',
  'octagon',
  'decagon',
  'dodecagon',
  // Arrows & chevrons
  'rightArrow',
  'leftArrow',
  'upArrow',
  'downArrow',
  'chevron',
  'notchedRightArrow',
  'stripedRightArrow',
  'leftRightArrow',
  'upDownArrow',
  // Lines & connectors
  'line',
  'straightConnector1',
  'bentConnector2',
  'bentConnector3',
  'curvedConnector3',
  // Stars & symbols
  'star4',
  'star5',
  'star6',
  'star8',
  'star12',
  'plus',
  'mathPlus',
  'heart',
  'cloud',
  'lightningBolt',
  'moon',
  'sun',
  // Callouts & misc
  'wedgeRectCallout',
  'wedgeRoundRectCallout',
  'callout1',
  'foldedCorner',
  'can',
  'cube',
]);

function traceRegularPolygon(
  ctx: CanvasRenderingContext2D,
  sides: number,
  w: number,
  h: number,
  startAngle = -Math.PI / 2
): void {
  const cx = w / 2;
  const cy = h / 2;
  const rx = w / 2;
  const ry = h / 2;
  for (let i = 0; i < sides; i++) {
    const angle = startAngle + (Math.PI * 2 * i) / sides;
    const px = cx + Math.cos(angle) * rx;
    const py = cy + Math.sin(angle) * ry;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function traceStar(
  ctx: CanvasRenderingContext2D,
  points: number,
  w: number,
  h: number,
  innerRatio = 0.4
): void {
  const cx = w / 2;
  const cy = h / 2;
  const rx = w / 2;
  const ry = h / 2;
  for (let i = 0; i < points * 2; i++) {
    const angle = (Math.PI * i) / points - Math.PI / 2;
    const mult = i % 2 === 0 ? 1 : innerRatio;
    const px = cx + Math.cos(angle) * rx * mult;
    const py = cy + Math.sin(angle) * ry * mult;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/**
 * Traces the Canvas2D path for an OOXML preset geometry inside `[0..w, 0..h]`.
 * Returns `true` if the preset is natively supported, or `false` if unknown (in which case
 * callers should render a non-misleading fallback outline and rely on slide warnings).
 */
export function tracePresetGeometry(
  ctx: CanvasRenderingContext2D,
  prst: string,
  w: number,
  h: number
): boolean {
  ctx.beginPath();
  switch (prst) {
    case 'rect':
    case 'flowChartProcess':
    case 'actionButtonBlank':
    case 'frame':
    case 'bevel':
    case 'plaque': {
      ctx.rect(0, 0, w, h);
      return true;
    }
    case 'ellipse':
    case 'oval':
    case 'donut': {
      ctx.ellipse(w / 2, h / 2, Math.abs(w) / 2, Math.abs(h) / 2, 0, 0, Math.PI * 2);
      ctx.closePath();
      return true;
    }
    case 'roundRect':
    case 'round1Rect':
    case 'round2SameRect':
    case 'round2DiagRect':
    case 'snip1Rect':
    case 'snip2SameRect':
    case 'snip2DiagRect':
    case 'snipRoundRect': {
      const r = Math.min(Math.abs(w), Math.abs(h)) * 0.16;
      ctx.roundRect(0, 0, w, h, r);
      return true;
    }
    case 'triangle': {
      ctx.moveTo(w / 2, 0);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      return true;
    }
    case 'rtTriangle': {
      ctx.moveTo(0, 0);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      return true;
    }
    case 'diamond': {
      ctx.moveTo(w / 2, 0);
      ctx.lineTo(w, h / 2);
      ctx.lineTo(w / 2, h);
      ctx.lineTo(0, h / 2);
      ctx.closePath();
      return true;
    }
    case 'parallelogram': {
      const dx = w * 0.2;
      ctx.moveTo(dx, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w - dx, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      return true;
    }
    case 'trapezoid': {
      const dx = w * 0.18;
      ctx.moveTo(dx, 0);
      ctx.lineTo(w - dx, 0);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      return true;
    }
    case 'hexagon': {
      const dx = w * 0.25;
      ctx.moveTo(dx, 0);
      ctx.lineTo(w - dx, 0);
      ctx.lineTo(w, h / 2);
      ctx.lineTo(w - dx, h);
      ctx.lineTo(dx, h);
      ctx.lineTo(0, h / 2);
      ctx.closePath();
      return true;
    }
    case 'heptagon': {
      traceRegularPolygon(ctx, 7, w, h);
      return true;
    }
    case 'octagon': {
      const dx = w * 0.293;
      const dy = h * 0.293;
      ctx.moveTo(dx, 0);
      ctx.lineTo(w - dx, 0);
      ctx.lineTo(w, dy);
      ctx.lineTo(w, h - dy);
      ctx.lineTo(w - dx, h);
      ctx.lineTo(dx, h);
      ctx.lineTo(0, h - dy);
      ctx.lineTo(0, dy);
      ctx.closePath();
      return true;
    }
    case 'decagon': {
      traceRegularPolygon(ctx, 10, w, h);
      return true;
    }
    case 'dodecagon': {
      traceRegularPolygon(ctx, 12, w, h);
      return true;
    }
    case 'pentagon':
    case 'homePlate': {
      const dx = w * 0.78;
      ctx.moveTo(0, 0);
      ctx.lineTo(dx, 0);
      ctx.lineTo(w, h / 2);
      ctx.lineTo(dx, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      return true;
    }
    case 'chevron': {
      const notch = Math.min(w * 0.34, h * 0.5);
      ctx.moveTo(0, 0);
      ctx.lineTo(w - notch, 0);
      ctx.lineTo(w, h / 2);
      ctx.lineTo(w - notch, h);
      ctx.lineTo(0, h);
      ctx.lineTo(notch, h / 2);
      ctx.closePath();
      return true;
    }
    case 'rightArrow':
    case 'stripedRightArrow': {
      const shaftH = h * 0.48;
      const shaftTop = (h - shaftH) / 2;
      const headX = Math.max(w * 0.62, w - h * 0.65);
      ctx.moveTo(0, shaftTop);
      ctx.lineTo(headX, shaftTop);
      ctx.lineTo(headX, 0);
      ctx.lineTo(w, h / 2);
      ctx.lineTo(headX, h);
      ctx.lineTo(headX, shaftTop + shaftH);
      ctx.lineTo(0, shaftTop + shaftH);
      ctx.closePath();
      return true;
    }
    case 'notchedRightArrow': {
      const shaftH = h * 0.48;
      const shaftTop = (h - shaftH) / 2;
      const headX = Math.max(w * 0.62, w - h * 0.65);
      const notchX = Math.min(w * 0.18, h * 0.25);
      ctx.moveTo(0, shaftTop);
      ctx.lineTo(headX, shaftTop);
      ctx.lineTo(headX, 0);
      ctx.lineTo(w, h / 2);
      ctx.lineTo(headX, h);
      ctx.lineTo(headX, shaftTop + shaftH);
      ctx.lineTo(0, shaftTop + shaftH);
      ctx.lineTo(notchX, h / 2);
      ctx.closePath();
      return true;
    }
    case 'leftArrow': {
      const shaftH = h * 0.48;
      const shaftTop = (h - shaftH) / 2;
      const headX = Math.min(w * 0.38, h * 0.65);
      ctx.moveTo(w, shaftTop);
      ctx.lineTo(headX, shaftTop);
      ctx.lineTo(headX, 0);
      ctx.lineTo(0, h / 2);
      ctx.lineTo(headX, h);
      ctx.lineTo(headX, shaftTop + shaftH);
      ctx.lineTo(w, shaftTop + shaftH);
      ctx.closePath();
      return true;
    }
    case 'upArrow': {
      const shaftW = w * 0.48;
      const shaftLeft = (w - shaftW) / 2;
      const headY = Math.min(h * 0.38, w * 0.65);
      ctx.moveTo(shaftLeft, h);
      ctx.lineTo(shaftLeft, headY);
      ctx.lineTo(0, headY);
      ctx.lineTo(w / 2, 0);
      ctx.lineTo(w, headY);
      ctx.lineTo(shaftLeft + shaftW, headY);
      ctx.lineTo(shaftLeft + shaftW, h);
      ctx.closePath();
      return true;
    }
    case 'downArrow': {
      const shaftW = w * 0.48;
      const shaftLeft = (w - shaftW) / 2;
      const headY = Math.max(h * 0.62, h - w * 0.65);
      ctx.moveTo(shaftLeft, 0);
      ctx.lineTo(shaftLeft, headY);
      ctx.lineTo(0, headY);
      ctx.lineTo(w / 2, h);
      ctx.lineTo(w, headY);
      ctx.lineTo(shaftLeft + shaftW, headY);
      ctx.lineTo(shaftLeft + shaftW, 0);
      ctx.closePath();
      return true;
    }
    case 'leftRightArrow': {
      const shaftH = h * 0.46;
      const shaftTop = (h - shaftH) / 2;
      const headW = Math.min(w * 0.28, h * 0.5);
      ctx.moveTo(0, h / 2);
      ctx.lineTo(headW, 0);
      ctx.lineTo(headW, shaftTop);
      ctx.lineTo(w - headW, shaftTop);
      ctx.lineTo(w - headW, 0);
      ctx.lineTo(w, h / 2);
      ctx.lineTo(w - headW, h);
      ctx.lineTo(w - headW, shaftTop + shaftH);
      ctx.lineTo(headW, shaftTop + shaftH);
      ctx.lineTo(headW, h);
      ctx.closePath();
      return true;
    }
    case 'upDownArrow': {
      const shaftW = w * 0.46;
      const shaftLeft = (w - shaftW) / 2;
      const headH = Math.min(h * 0.28, w * 0.5);
      ctx.moveTo(w / 2, 0);
      ctx.lineTo(w, headH);
      ctx.lineTo(shaftLeft + shaftW, headH);
      ctx.lineTo(shaftLeft + shaftW, h - headH);
      ctx.lineTo(w, h - headH);
      ctx.lineTo(w / 2, h);
      ctx.lineTo(0, h - headH);
      ctx.lineTo(shaftLeft, h - headH);
      ctx.lineTo(shaftLeft, headH);
      ctx.lineTo(0, headH);
      ctx.closePath();
      return true;
    }
    case 'line':
    case 'straightConnector1': {
      ctx.moveTo(0, 0);
      ctx.lineTo(w, h);
      return true;
    }
    case 'bentConnector2': {
      ctx.moveTo(0, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w, h);
      return true;
    }
    case 'bentConnector3': {
      ctx.moveTo(0, 0);
      ctx.lineTo(w / 2, 0);
      ctx.lineTo(w / 2, h);
      ctx.lineTo(w, h);
      return true;
    }
    case 'curvedConnector3': {
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(w * 0.5, 0, w * 0.5, h, w, h);
      return true;
    }
    case 'star4': {
      traceStar(ctx, 4, w, h, 0.36);
      return true;
    }
    case 'star5': {
      traceStar(ctx, 5, w, h, 0.4);
      return true;
    }
    case 'star6': {
      traceStar(ctx, 6, w, h, 0.5);
      return true;
    }
    case 'star8': {
      traceStar(ctx, 8, w, h, 0.5);
      return true;
    }
    case 'star12': {
      traceStar(ctx, 12, w, h, 0.62);
      return true;
    }
    case 'plus':
    case 'mathPlus': {
      const t = Math.min(w, h) * 0.28;
      const lx = (w - t) / 2;
      const ty = (h - t) / 2;
      ctx.moveTo(lx, 0);
      ctx.lineTo(lx + t, 0);
      ctx.lineTo(lx + t, ty);
      ctx.lineTo(w, ty);
      ctx.lineTo(w, ty + t);
      ctx.lineTo(lx + t, ty + t);
      ctx.lineTo(lx + t, h);
      ctx.lineTo(lx, h);
      ctx.lineTo(lx, ty + t);
      ctx.lineTo(0, ty + t);
      ctx.lineTo(0, ty);
      ctx.lineTo(lx, ty);
      ctx.closePath();
      return true;
    }
    case 'heart': {
      ctx.moveTo(w * 0.5, h * 0.26);
      ctx.bezierCurveTo(w * 0.5, h * 0.04, w * 0.16, -h * 0.02, w * 0.04, h * 0.22);
      ctx.bezierCurveTo(-w * 0.06, h * 0.44, w * 0.16, h * 0.68, w * 0.5, h);
      ctx.bezierCurveTo(w * 0.84, h * 0.68, w * 1.06, h * 0.44, w * 0.96, h * 0.22);
      ctx.bezierCurveTo(w * 0.84, -h * 0.02, w * 0.5, h * 0.04, w * 0.5, h * 0.26);
      ctx.closePath();
      return true;
    }
    case 'cloud': {
      ctx.moveTo(w * 0.25, h * 0.78);
      ctx.bezierCurveTo(w * 0.08, h * 0.78, w * 0.0, h * 0.64, w * 0.04, h * 0.49);
      ctx.bezierCurveTo(w * 0.02, h * 0.34, w * 0.12, h * 0.22, w * 0.25, h * 0.24);
      ctx.bezierCurveTo(w * 0.31, h * 0.08, w * 0.49, h * 0.02, w * 0.62, h * 0.14);
      ctx.bezierCurveTo(w * 0.76, h * 0.08, w * 0.92, h * 0.19, w * 0.91, h * 0.36);
      ctx.bezierCurveTo(w * 1.02, h * 0.46, w * 0.99, h * 0.68, w * 0.84, h * 0.75);
      ctx.bezierCurveTo(w * 0.78, h * 0.89, w * 0.58, h * 0.94, w * 0.46, h * 0.84);
      ctx.bezierCurveTo(w * 0.37, h * 0.91, w * 0.24, h * 0.88, w * 0.25, h * 0.78);
      ctx.closePath();
      return true;
    }
    case 'lightningBolt': {
      ctx.moveTo(w * 0.4, 0);
      ctx.lineTo(w * 0.82, 0);
      ctx.lineTo(w * 0.55, h * 0.4);
      ctx.lineTo(w * 0.88, h * 0.4);
      ctx.lineTo(w * 0.2, h);
      ctx.lineTo(w * 0.4, h * 0.55);
      ctx.lineTo(w * 0.12, h * 0.55);
      ctx.closePath();
      return true;
    }
    case 'moon': {
      ctx.moveTo(w * 0.72, h * 0.05);
      ctx.bezierCurveTo(w * 0.15, h * 0.08, w * 0.02, h * 0.55, w * 0.35, h * 0.88);
      ctx.bezierCurveTo(w * 0.55, h * 1.02, w * 0.82, h * 0.96, w * 0.92, h * 0.82);
      ctx.bezierCurveTo(w * 0.48, h * 0.84, w * 0.35, h * 0.28, w * 0.72, h * 0.05);
      ctx.closePath();
      return true;
    }
    case 'sun': {
      traceStar(ctx, 12, w, h, 0.72);
      return true;
    }
    case 'wedgeRectCallout':
    case 'wedgeRoundRectCallout':
    case 'callout1': {
      const bodyH = h * 0.78;
      ctx.moveTo(0, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w, bodyH);
      ctx.lineTo(w * 0.42, bodyH);
      ctx.lineTo(w * 0.22, h);
      ctx.lineTo(w * 0.26, bodyH);
      ctx.lineTo(0, bodyH);
      ctx.closePath();
      return true;
    }
    case 'foldedCorner': {
      const fold = Math.min(w, h) * 0.2;
      ctx.moveTo(0, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w, h - fold);
      ctx.lineTo(w - fold, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      return true;
    }
    case 'can': {
      const ry = Math.min(h * 0.14, w * 0.22);
      ctx.moveTo(0, ry);
      ctx.ellipse(w / 2, ry, w / 2, ry, 0, Math.PI, 0, false);
      ctx.lineTo(w, h - ry);
      ctx.ellipse(w / 2, h - ry, w / 2, ry, 0, 0, Math.PI, false);
      ctx.closePath();
      return true;
    }
    case 'cube': {
      const dx = w * 0.22;
      const dy = h * 0.22;
      ctx.moveTo(0, dy);
      ctx.lineTo(dx, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w, h - dy);
      ctx.lineTo(w - dx, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      return true;
    }
    default: {
      // Unknown preset: trace bounding box ONLY as fallback contour and return false
      // so renderer draws a non-misleading dashed indicator instead of a fake solid rect.
      ctx.rect(0, 0, w, h);
      return false;
    }
  }
}
