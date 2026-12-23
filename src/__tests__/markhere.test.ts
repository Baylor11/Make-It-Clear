import { describe, expect, it } from 'vitest';
import {
  computeWorkspaceSaveSignature,
  createImageTabSession,
  disambiguateImageDisplayName,
  isTabSessionDirty,
} from '../hooks/useMarkHereStore';
import {
  addAnnotation,
  applyVoiceAnnotationText,
  beginMoveAnnotation,
  beginTransformScope,
  clearAllAnnotations,
  commitMoveAnnotation,
  commitTransformScope,
  createInitialHistoryState,
  deleteAnnotation,
  moveAnnotationPreview,
  redoAnnotation,
  setAnnotationScopeRect,
  setAnnotationScopeShape,
  setAnnotationScopeTargetMode,
  setCropRectState,
  transformScopePreview,
  undoAnnotation,
  updateAnnotationText,
} from '../utils/annotationState';
import {
  clientPointToNormalized,
  computeExportCanvasPlan,
  describePosition,
  findAnnotationsAffectedByCrop,
  getPositionDetails,
  isAnchorInsideScope,
  isAnchorInsideScopeShape,
  normalizedToPixel,
  normalizeRectFromPoints,
  visibleNormToOriginalNorm,
  type PixelPoint,
} from '../utils/coordinates';
import {
  computeExportMetrics,
  selectOptimalExportLayout,
} from '../utils/exportCanvas';
import { computeMarkerPlacements } from '../utils/markerLayout';
import {
  buildPromptSignature,
  formatAiPrompt,
  STANDARD_AI_OPENING_PARAGRAPH,
} from '../utils/promptFormatter';
import { describeAnnotationScope } from '../utils/scopeSemantics';
import { recognizeCircleOrEllipse } from '../utils/shapeRecognition';
import {
  insertTranscriptAtCursor,
  mergeFinalSpeechSegments,
} from '../utils/speechTranscript';
import { buildStructuredExportPayload } from '../utils/structuredExport';
import { wrapMixedText } from '../utils/textWrap';
import { buildZipBytes, computeCrc32 } from '../utils/zipBuilder';

describe('Normalized Coordinates, Crop Remapping & Scope Containment', () => {
  it('accurately maps scaled DOM clicks to normalized coordinates and back to native resolution', () => {
    const stageRect = { left: 100, top: 80, width: 720, height: 450 };
    const norm = clientPointToNormalized(100 + 540, 80 + 112.5, stageRect);
    expect(norm.x).toBeCloseTo(0.75, 5);
    expect(norm.y).toBeCloseTo(0.25, 5);

    const nativePx = normalizedToPixel(norm.x, norm.y, 2880, 1800);
    expect(nativePx.px).toBeCloseTo(2160, 4);
    expect(nativePx.py).toBeCloseTo(450, 4);

    const details = getPositionDetails(norm.x, norm.y, 2880, 1800);
    expect(details.px).toBe(2160);
    expect(details.py).toBe(450);
    expect(details.pctX).toBe(75);
    expect(details.pctY).toBe(25);
  });

  it('clamps out-of-bounds drag coordinates safely to [0, 1] and supports reverse-dragged rects', () => {
    const stageRect = { left: 50, top: 50, width: 400, height: 300 };
    const norm = clientPointToNormalized(10, 500, stageRect);
    expect(norm.x).toBe(0);
    expect(norm.y).toBe(1);

    const rect = normalizeRectFromPoints({ x: 0.85, y: 1.2 }, { x: -0.1, y: 0.25 });
    expect(rect.x).toBeCloseTo(0, 5);
    expect(rect.y).toBeCloseTo(0.25, 5);
    expect(rect.width).toBeCloseTo(0.85, 5);
    expect(rect.height).toBeCloseTo(0.75, 5);

    expect(isAnchorInsideScope(0.4, 0.5, rect)).toBe(true);
    expect(isAnchorInsideScope(0.92, 0.5, rect)).toBe(false);
  });

  it('remaps origin, pixel coordinates, and percentages cleanly under non-destructive crop and restores original', () => {
    const origW = 1000;
    const origH = 800;
    // Crop region: x=[200..700] (w=500), y=[100..500] (h=400)
    const cropRect = { x: 0.2, y: 0.125, width: 0.5, height: 0.5 };

    // Click at center (0.5, 0.5) of visible cropped stage -> maps to (450, 300) in original image
    const origPt = visibleNormToOriginalNorm(0.5, 0.5, origW, origH, cropRect);
    expect(origPt.x).toBeCloseTo(0.45, 5);
    expect(origPt.y).toBeCloseTo(0.375, 5);

    // Cropped output coordinates use cropped top-left as (0,0) -> (250px, 200px | 50%, 50%)
    const croppedPos = getPositionDetails(origPt.x, origPt.y, origW, origH, cropRect);
    expect(croppedPos.px).toBe(250);
    expect(croppedPos.py).toBe(200);
    expect(croppedPos.pctX).toBe(50);
    expect(croppedPos.pctY).toBe(50);

    // Restoring original image (cropRect = undefined) preserves exact original position (450px, 300px | 45%, 38%)
    const restoredPos = getPositionDetails(origPt.x, origPt.y, origW, origH, undefined);
    expect(restoredPos.px).toBe(450);
    expect(restoredPos.py).toBe(300);
    expect(restoredPos.pctX).toBe(45);
    expect(restoredPos.pctY).toBe(38);
  });

  it('detects annotations whose anchors or scopes would be excluded/truncated by a candidate crop', () => {
    const annotations = [
      {
        id: 'a1',
        x: 0.5,
        y: 0.5,
        text: '保留在裁剪区内',
        scopeShape: { kind: 'circle' as const, cx: 0.5, cy: 0.5, radiusPx: 50 },
        createdAt: 1,
      },
      {
        id: 'a2',
        x: 0.1,
        y: 0.5,
        text: '定位点在裁剪区左侧外部',
        createdAt: 2,
      },
      {
        id: 'a3',
        x: 0.65,
        y: 0.5,
        text: '定位点在内但椭圆范围超出右边界',
        scopeShape: {
          kind: 'ellipse' as const,
          cx: 0.65,
          cy: 0.5,
          rxPx: 220,
          ryPx: 80,
          rotationDeg: 20,
        },
        createdAt: 3,
      },
    ];

    const conflicts = findAnnotationsAffectedByCrop(
      annotations,
      { x: 0.25, y: 0.2, width: 0.5, height: 0.6 },
      1000,
      800
    );
    expect(conflicts).toEqual([
      { number: 2, reason: 'anchor' },
      { number: 3, reason: 'scope' },
    ]);
  });

  it('describes 9-grid human-readable spatial regions', () => {
    expect(describePosition(0.1, 0.15)).toBe('左上区域 (10%, 15%)');
    expect(describePosition(0.5, 0.5)).toBe('画面中央 (50%, 50%)');
    expect(describePosition(0.92, 0.88)).toBe('右下区域 (92%, 88%)');
  });
});

describe('Smart Freehand Circle & Tilted Ellipse Recognition', () => {
  it('snaps jittery hand-drawn circles and circles with small gaps to exact Circle in pixel space (even on 3:1 wide images)', () => {
    const wideW = 2400;
    const wideH = 800;
    const cx = 900;
    const cy = 400;
    const r = 110;

    // 84% closed circle (16% open gap) with deterministic hand jitter
    const pts: PixelPoint[] = [];
    const steps = 64;
    for (let i = 0; i <= steps; i++) {
      const angle = (i / steps) * (Math.PI * 2 * 0.84);
      const jitterR = r + Math.sin(i * 3.7) * 5.5 + Math.cos(i * 2.1) * 3.2;
      pts.push({
        x: cx + jitterR * Math.cos(angle),
        y: cy + jitterR * Math.sin(angle),
      });
    }

    const res = recognizeCircleOrEllipse(pts, wideW, wideH);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.shape.kind).toBe('circle');
      if (res.shape.kind === 'circle') {
        expect(res.shape.cx * wideW).toBeCloseTo(cx, -1);
        expect(res.shape.cy * wideH).toBeCloseTo(cy, -1);
        expect(res.shape.radiusPx).toBeGreaterThan(98);
        expect(res.shape.radiusPx).toBeLessThan(122);
      }
    }
  });

  it('recognizes tilted ellipses and 3.5:1 elongated pillar-group ellipses accurately', () => {
    const W = 1440;
    const H = 900;
    const cx = 680;
    const cy = 460;
    const rx = 180;
    const ry = 72;
    const tiltDeg = 32;
    const tiltRad = (tiltDeg * Math.PI) / 180;

    const tiltedPts: PixelPoint[] = [];
    for (let i = 0; i <= 72; i++) {
      const t = (i / 72) * (Math.PI * 2 * 0.92);
      const u = rx * Math.cos(t) + Math.sin(i * 1.9) * 3;
      const v = ry * Math.sin(t) + Math.cos(i * 2.3) * 3;
      tiltedPts.push({
        x: cx + u * Math.cos(tiltRad) - v * Math.sin(tiltRad),
        y: cy + u * Math.sin(tiltRad) + v * Math.cos(tiltRad),
      });
    }

    const res = recognizeCircleOrEllipse(tiltedPts, W, H);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.shape.kind).toBe('ellipse');
      if (res.shape.kind === 'ellipse') {
        expect(Math.abs(res.shape.cx * W - cx)).toBeLessThan(10);
        expect(Math.abs(res.shape.cy * H - cy)).toBeLessThan(10);
        expect(Math.abs(res.shape.rxPx - rx)).toBeLessThan(12);
        expect(Math.abs(res.shape.ryPx - ry)).toBeLessThan(10);
        expect(Math.abs(res.shape.rotationDeg - tiltDeg)).toBeLessThan(5);
      }
    }

    // Elongated 3.5:1 horizontal ellipse with 15% gap around 3 pillars
    const pillarPts: PixelPoint[] = [];
    for (let i = 0; i <= 72; i++) {
      const t = (i / 72) * (Math.PI * 2 * 0.85);
      pillarPts.push({
        x: 600 + 210 * Math.cos(t),
        y: 500 + 60 * Math.sin(t),
      });
    }
    const pillarRes = recognizeCircleOrEllipse(pillarPts, W, H);
    expect(pillarRes.ok).toBe(true);
    if (pillarRes.ok) {
      expect(pillarRes.shape.kind).toBe('ellipse');
    }
  });

  it('strictly rejects straight lines, short ticks, open arcs, figure-8s, and random scribbles', () => {
    const W = 1200;
    const H = 800;

    // 1. Straight diagonal line
    const linePts: PixelPoint[] = Array.from({ length: 30 }, (_, i) => ({
      x: 200 + i * 10,
      y: 200 + i * 6,
    }));
    expect(recognizeCircleOrEllipse(linePts, W, H).ok).toBe(false);

    // 2. Short tick
    const tickPts: PixelPoint[] = Array.from({ length: 12 }, (_, i) => ({
      x: 300 + i,
      y: 300 + (i % 3),
    }));
    expect(recognizeCircleOrEllipse(tickPts, W, H).ok).toBe(false);

    // 3. Back-and-forth line scribble (closed start/end but collinear)
    const backForthPts: PixelPoint[] = [
      ...Array.from({ length: 25 }, (_, i) => ({ x: 200 + i * 10, y: 300 + (i % 2) * 3 })),
      ...Array.from({ length: 25 }, (_, i) => ({ x: 440 - i * 10, y: 304 - (i % 2) * 3 })),
    ];
    expect(recognizeCircleOrEllipse(backForthPts, W, H).ok).toBe(false);

    // 4. Half-circle open arc (huge gap)
    const halfArc: PixelPoint[] = Array.from({ length: 36 }, (_, i) => {
      const a = (i / 35) * Math.PI;
      return { x: 500 + 120 * Math.cos(a), y: 400 + 120 * Math.sin(a) };
    });
    expect(recognizeCircleOrEllipse(halfArc, W, H).ok).toBe(false);

    // 5. Figure-8 loop (net winding ~ 0)
    const figure8: PixelPoint[] = Array.from({ length: 80 }, (_, i) => {
      const t = (i / 79) * Math.PI * 2;
      return { x: 600 + 140 * Math.sin(t), y: 400 + 90 * Math.sin(2 * t) };
    });
    expect(recognizeCircleOrEllipse(figure8, W, H).ok).toBe(false);
  });
});

describe('Annotation Ordering, Unified Scope Binding, Redo Branch & History Stack', () => {
  it('numbers sequentially, preserves unified scope ownership on delete/renumber, and supports undo & redo', () => {
    let state = createInitialHistoryState();
    state = addAnnotation(state, 0.2, 0.3, 'a1', 1000);
    state = updateAnnotationText(state, 'a1', '第一处单点修改', 1010);

    state = addAnnotation(state, 0.6, 0.5, 'a2', 2000);
    state = updateAnnotationText(state, 'a2', '改成红色', 2050);
    state = setAnnotationScopeShape(state, 'a2', {
      kind: 'circle',
      cx: 0.6,
      cy: 0.5,
      radiusPx: 95,
    });

    // Replace rectangle/circle with ellipse on same annotation -> still only 2 annotations, text intact
    state = setAnnotationScopeShape(state, 'a2', {
      kind: 'ellipse',
      cx: 0.6,
      cy: 0.5,
      rxPx: 140,
      ryPx: 70,
      rotationDeg: -25,
    });
    expect(state.present).toHaveLength(2);
    expect(state.present[1].text).toBe('改成红色');
    expect(state.present[1].scopeShape?.kind).toBe('ellipse');

    // Undo ellipse -> back to circle; Redo -> back to ellipse
    state = undoAnnotation(state);
    expect(state.present[1].scopeShape?.kind).toBe('circle');
    expect(state.future.length).toBe(1);

    state = redoAnnotation(state);
    expect(state.present[1].scopeShape?.kind).toBe('ellipse');
    expect(state.future.length).toBe(0);

    // Delete #1 -> #2 becomes #1 and keeps its own text, anchor, and ellipse scope
    state = deleteAnnotation(state, 'a1');
    expect(state.present).toHaveLength(1);
    expect(state.present[0].id).toBe('a2');
    expect(state.present[0].scopeShape?.kind).toBe('ellipse');

    // Undo deletion -> both #1 and #2 return; new edit clears redo branch
    state = undoAnnotation(state);
    expect(state.future.length).toBe(1);
    state = updateAnnotationText(state, 'a1', '修改后的第一条', 5000);
    expect(state.future.length).toBe(0);
  });

  it('records scope drag/resize, voice dictation, crop confirm, and clear (preserving cropRect) each as 1 undo step', () => {
    let state = createInitialHistoryState();
    state = setCropRectState(state, { x: 0.1, y: 0.1, width: 0.8, height: 0.8 });
    state = addAnnotation(state, 0.3, 0.4, 'v1', 1000);
    state = updateAnnotationText(state, 'v1', '先手动输入，', 1050);
    const pastAfterTyping = state.past.length;

    // Voice transcript committed immediately (< 1200ms) records an independent step
    state = applyVoiceAnnotationText(state, 'v1', '先手动输入，再语音补充');
    expect(state.past.length).toBe(pastAfterTyping + 1);

    // Add rect scope & interactively move/resize it in 1 coalesced step
    state = setAnnotationScopeRect(state, 'v1', {
      x: 0.2,
      y: 0.2,
      width: 0.3,
      height: 0.3,
    });
    const pastBeforeScopeDrag = state.past.length;
    state = beginTransformScope(state, 'v1');
    state = transformScopePreview(state, 'v1', {
      kind: 'rect',
      x: 0.22,
      y: 0.22,
      width: 0.35,
      height: 0.32,
    });
    state = transformScopePreview(state, 'v1', {
      kind: 'rect',
      x: 0.25,
      y: 0.25,
      width: 0.36,
      height: 0.34,
    });
    state = commitTransformScope(state, 'v1');
    expect(state.past.length).toBe(pastBeforeScopeDrag + 1);

    // Moving anchor outside scope keeps scope untouched
    state = beginMoveAnnotation(state, 'v1');
    state = moveAnnotationPreview(state, 'v1', 0.82, 0.82);
    state = commitMoveAnnotation(state, 'v1');
    expect(state.present[0].x).toBeCloseTo(0.82);

    // Clear removes annotations & scopes ONLY while keeping cropRect intact!
    state = clearAllAnnotations(state);
    expect(state.present).toHaveLength(0);
    expect(state.cropRect).toEqual({ x: 0.1, y: 0.1, width: 0.8, height: 0.8 });

    // Undo clear restores annotation + scope
    state = undoAnnotation(state);
    expect(state.present).toHaveLength(1);
    expect(state.present[0].scopeShape).toBeDefined();
  });
});

describe('Scope Semantics & Eight-Point AI Export Scheme (Standard vs Pure Mode)', () => {
  it('distinguishes 仅此对象, 范围内同类, 范围外参照, and empty-note定位 across rect, circle, and tilted ellipse', () => {
    const single = describeAnnotationScope(
      { x: 0.3, y: 0.4, text: '改成红色' },
      1,
      1000,
      800
    );
    expect(single.badgeLabel).toBe('仅此对象');
    expect(single.promptScopeRuleStandard).toContain('仅修改第 1 号定位点所指的这一个目标对象');

    const circleInside = describeAnnotationScope(
      {
        x: 0.4,
        y: 0.5,
        text: '改成红色',
        scopeShape: { kind: 'circle', cx: 0.42, cy: 0.5, radiusPx: 120 },
      },
      1,
      1000,
      800
    );
    expect(circleInside.badgeLabel).toBe('范围内同类');
    expect(circleInside.shapeNameCn).toBe('圆形范围');

    // Anchor outside tilted ellipse -> 范围外参照 (reference object itself stays unchanged)
    const ellipseExternalRef = describeAnnotationScope(
      {
        x: 0.15,
        y: 0.5,
        text: '改成红色',
        scopeShape: {
          kind: 'ellipse',
          cx: 0.6,
          cy: 0.5,
          rxPx: 150,
          ryPx: 70,
          rotationDeg: 25,
        },
      },
      1,
      1000,
      800
    );
    expect(
      isAnchorInsideScopeShape(0.15, 0.5, ellipseExternalRef.hasScope ? {
        kind: 'ellipse',
        cx: 0.6,
        cy: 0.5,
        rxPx: 150,
        ryPx: 70,
        rotationDeg: 25,
      } : { kind: 'rect', x: 0, y: 0, width: 1, height: 1 }, 1000, 800)
    ).toBe(false);
    expect(ellipseExternalRef.badgeLabel).toBe('范围外参照');
    expect(ellipseExternalRef.promptScopeRuleStandard).toContain('参照对象自身保持不变');

    const emptyWithScope = describeAnnotationScope(
      {
        x: 0.3,
        y: 0.4,
        text: '   ',
        scopeShape: { kind: 'circle', cx: 0.3, cy: 0.4, radiusPx: 80 },
      },
      2,
      1000,
      800
    );
    expect(emptyWithScope.emptyFallbackText).toContain('请勿推断或执行任何批量修改');
  });

  it('formats Standard Mode with verbatim opening paragraph and Pure Mode with zero reference-image mentions', () => {
    const imgMeta = { name: 'pillars.png', width: 1200, height: 800 };
    const items = [
      {
        id: 'p1',
        x: 300 / 1200,
        y: 400 / 800,
        text: '改成红色',
        scopeShape: {
          kind: 'ellipse' as const,
          cx: 600 / 1200,
          cy: 400 / 800,
          rxPx: 200,
          ryPx: 90,
          rotationDeg: 18.5,
        },
        createdAt: 1,
      },
    ];

    const standardText = formatAiPrompt(items, imgMeta, { mode: 'standard' });
    expect(standardText.startsWith(STANDARD_AI_OPENING_PARAGRAPH)).toBe(true);
    expect(standardText).toContain('02-reference.png 仅用于定位');
    expect(standardText).toContain('[范围外参照 · 对象整体]');
    expect(standardText).toContain('真实定位点：左侧中部 (300px, 400px | 25%, 50%)');
    expect(standardText).toContain(
      '椭圆范围：中心 (600px, 400px | 50%, 50%)，长半轴 rx=200px (占宽 16.7%)，短半轴 ry=90px (占高 11.3%)，旋转角 18.5°'
    );
    expect(standardText).toContain('作用方式为「对象整体」');

    // Switching scopeTargetMode to 'region_only' updates instructions & invalidates signature
    const regionItems = [{ ...items[0], scopeTargetMode: 'region_only' as const }];
    const regionText = formatAiPrompt(regionItems, imgMeta, { mode: 'standard' });
    expect(regionText).toContain('[范围外参照 · 仅限区域]');
    expect(regionText).toContain('作用方式为「仅限区域」');
    expect(
      buildPromptSignature('blob:p', items, undefined, 'standard')
    ).not.toBe(
      buildPromptSignature('blob:p', regionItems, undefined, 'standard')
    );

    const pureText = formatAiPrompt(items, imgMeta, { mode: 'pure' });
    expect(pureText).toContain('请只在 01-original.png 上修改');
    expect(pureText).not.toContain('02-reference.png');
    expect(pureText).not.toContain('参考图');
    expect(pureText).not.toContain('第二张');
    expect(pureText).not.toContain('蓝圈');
    expect(pureText).not.toContain('「1 范围」');
    expect(pureText).toContain('目标坐标点：左侧中部 (300px, 400px | 25%, 50%)');

    // Structured export payload shares exact same coordinates & user raw text
    const structured = buildStructuredExportPayload(imgMeta, items);
    expect(structured.width).toBe(1200);
    expect(structured.items[0].userText).toBe('改成红色');
    expect(structured.items[0].anchor.px).toBe(300);

    // Prompt signature invalidates when switching between 'standard' and 'pure' or cropping
    const sigStd = buildPromptSignature('blob:p', items, undefined, 'standard');
    const sigPure = buildPromptSignature('blob:p', items, undefined, 'pure');
    expect(sigStd).not.toBe(sigPure);
  });

  it('builds valid PKZIP archives with accurate CRC-32 and End-of-Central-Directory records', () => {
    const hello = new TextEncoder().encode('hello make it clear');
    expect(computeCrc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);

    const zip = buildZipBytes([
      { name: '01-original.png', data: new Uint8Array([137, 80, 78, 71]) },
      { name: '03-instructions.txt', data: hello },
    ]);
    const view = new DataView(zip.buffer);
    // Local file header magic 0x04034b50
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    // End of central directory magic 0x06054b50 at (length - 22)
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    // Entry count = 2
    expect(view.getUint16(zip.length - 22 + 8, true)).toBe(2);
  });
});

describe('Voice Transcript Deduplication, Marker Placement & Multi-Tab Save Signature', () => {
  it('deduplicates repeated chunks and inserts dictated text at cursor safely', () => {
    expect(
      mergeFinalSpeechSegments(['把它', '把它改成', '把它改成红色', '把它改成红色'])
    ).toBe('把它改成红色');
    expect(insertTranscriptAtCursor('', '  把它改成红色  ', null)).toBe('把它改成红色');
    expect(
      insertTranscriptAtCursor('请把，其余不变', '主按钮改成深蓝', { start: 0, end: 2 })
    ).toBe('请把主按钮改成深蓝，其余不变');
  });

  it('keeps four-corner badges strictly inside canvas bounds without altering true target coordinates', () => {
    const corners = [
      { id: 'tl', x: 0, y: 0 },
      { id: 'tr', x: 1, y: 0 },
      { id: 'bl', x: 0, y: 1 },
      { id: 'br', x: 1, y: 1 },
    ];
    const placements = computeMarkerPlacements(corners, 160, 60, 11, 2);
    expect(placements).toHaveLength(4);
    expect(placements[0].targetX).toBe(0);
    expect(placements[3].targetX).toBe(160);
    for (const pl of placements) {
      expect(pl.badgeX - 13).toBeGreaterThanOrEqual(0);
      expect(pl.badgeX + 13).toBeLessThanOrEqual(160);
      expect(pl.badgeY - 13).toBeGreaterThanOrEqual(0);
      expect(pl.badgeY + 13).toBeLessThanOrEqual(60);
    }
  });

  it('wraps mixed CJK/English text, isolates per-tab dirty state, and tracks workspace save signature', () => {
    const mockMeasure = (str: string) =>
      Array.from(str).reduce((sum, ch) => sum + (ch.charCodeAt(0) > 127 ? 16 : 9), 0);
    const lines = wrapMixedText(
      '请把顶部 HeaderBarNavigationComponent 的背景色改为纯白色。\n第二行补充说明。',
      160,
      mockMeasure
    );
    expect(lines.length).toBeGreaterThanOrEqual(4);
    expect(selectOptimalExportLayout(1440, 900)).toBe('right');
    expect(selectOptimalExportLayout(2200, 600)).toBe('bottom');
    expect(computeExportMetrics(160, 60).minBottomPanelWidth).toBeGreaterThanOrEqual(360);

    const imgA = { src: 'blob:a', name: 'same.png', width: 800, height: 600 };
    const imgB = { src: 'blob:b', name: 'same.png', width: 800, height: 600 };
    const tabA = createImageTabSession(imgA, []);
    const tabB = createImageTabSession(imgB, []);

    const sig1 = computeWorkspaceSaveSignature([tabA, tabB]);
    // Merely changing viewState or activeId does NOT mark saved content dirty
    const tabAPanned = {
      ...tabA,
      viewState: { ...tabA.viewState, scrollLeft: 120 },
    };
    expect(computeWorkspaceSaveSignature([tabAPanned, tabB])).toBe(sig1);

    // Editing annotations or cropRect immediately changes workspaceSaveSignature
    const editedTabA = {
      ...tabA,
      history: addAnnotation(tabA.history, 0.3, 0.4, 'ann-1'),
    };
    expect(isTabSessionDirty(editedTabA)).toBe(true);
    expect(isTabSessionDirty(tabB)).toBe(false);
    expect(computeWorkspaceSaveSignature([editedTabA, tabB])).not.toBe(sig1);
  });
});

describe('v0.3.1 Fixes: Ultra-Long Image Scaling, Scope Target Mode Undo & Duplicate Filenames', () => {
  it('synchronizes exported PNG dimensions and all coordinates for 900x20000 tall, 20000x900 wide, and cropped-oversized images', () => {
    // 1. Tall 900x20000 screenshot with anchor at 95% bottom + tilted ellipse
    const tallMeta = { name: 'tall-page.png', width: 900, height: 20000 };
    const tallAnn = [
      {
        id: 't1',
        x: 0.5,
        y: 0.95,
        text: '把底部卡片改成白色',
        scopeShape: {
          kind: 'ellipse' as const,
          cx: 0.5,
          cy: 0.92,
          rxPx: 200,
          ryPx: 120,
          rotationDeg: 30,
        },
        createdAt: 1,
      },
    ];
    const tallPlan = computeExportCanvasPlan(900, 20000);
    expect(tallPlan.scaleApplied).toBe(true);
    expect(tallPlan.outWidth).toBe(737);
    expect(tallPlan.outHeight).toBe(16384);

    const tallPayload = buildStructuredExportPayload(tallMeta, tallAnn);
    expect(tallPayload.width).toBe(737);
    expect(tallPayload.height).toBe(16384);
    expect(tallPayload.items[0].anchor.px).toBeLessThan(737);
    expect(tallPayload.items[0].anchor.py).toBeLessThan(16384);
    expect(tallPayload.items[0].anchor.py).toBeCloseTo(16384 * 0.95, -1);

    const tallStdPrompt = formatAiPrompt(tallAnn, tallMeta, { mode: 'standard' });
    expect(tallStdPrompt).toContain('737 × 16384 px');
    expect(tallStdPrompt).not.toContain('19000px');

    const tallPurePrompt = formatAiPrompt(tallAnn, tallMeta, { mode: 'pure' });
    expect(tallPurePrompt).toContain('737 × 16384 px');
    expect(tallPurePrompt).not.toContain('02-reference.png');

    // 2. Wide 20000x900 panorama
    const widePlan = computeExportCanvasPlan(20000, 900);
    expect(widePlan.scaleApplied).toBe(true);
    expect(widePlan.outWidth).toBe(16384);
    expect(widePlan.outHeight).toBe(737);

    // 3. Cropped image that is still > 16384px tall (e.g. 900x24000 cropped to 900x19200)
    const croppedTallPlan = computeExportCanvasPlan(900, 24000, {
      x: 0,
      y: 0.1,
      width: 1,
      height: 0.8,
    });
    expect(croppedTallPlan.cropBox.height).toBe(19200);
    expect(croppedTallPlan.outHeight).toBe(16384);
    expect(croppedTallPlan.scaleApplied).toBe(true);

    // 4. Normal 1200x800 image undergoes ZERO scaling
    const normalPlan = computeExportCanvasPlan(1200, 800);
    expect(normalPlan.scaleApplied).toBe(false);
    expect(normalPlan.outWidth).toBe(1200);
    expect(normalPlan.outHeight).toBe(800);
  });

  it('supports undo/redo for switching scopeTargetMode (对象整体 <-> 仅限区域) and disambiguates identical filenames', () => {
    let state = createInitialHistoryState();
    state = addAnnotation(state, 0.5, 0.5, 'm1', 1000);
    state = setAnnotationScopeShape(state, 'm1', {
      kind: 'circle',
      cx: 0.5,
      cy: 0.5,
      radiusPx: 80,
    });
    expect(state.present[0].scopeTargetMode).toBe('whole_object');

    state = setAnnotationScopeTargetMode(state, 'm1', 'region_only');
    expect(state.present[0].scopeTargetMode).toBe('region_only');
    state = undoAnnotation(state);
    expect(state.present[0].scopeTargetMode).toBe('whole_object');
    state = redoAnnotation(state);
    expect(state.present[0].scopeTargetMode).toBe('region_only');

    const used = new Set<string>();
    expect(disambiguateImageDisplayName('photo.jpg', used)).toBe('photo.jpg');
    expect(disambiguateImageDisplayName('photo.jpg', used)).toBe('photo (2).jpg');
    expect(disambiguateImageDisplayName('photo.jpg', used)).toBe('photo (3).jpg');
    expect(disambiguateImageDisplayName('同名', used)).toBe('同名');
    expect(disambiguateImageDisplayName('同名', used)).toBe('同名 (2)');
  });
});
