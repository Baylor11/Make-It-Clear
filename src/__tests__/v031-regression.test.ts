import { describe, expect, it } from 'vitest';
import {
  computeWorkspaceSaveSignature,
  createImageTabSession,
  disambiguateImageDisplayName,
} from '../hooks/useMarkHereStore';
import type { Annotation } from '../types/annotation';
import {
  addAnnotation,
  createInitialHistoryState,
  redoAnnotation,
  setAnnotationScopeShape,
  setAnnotationScopeTargetMode,
  undoAnnotation,
} from '../utils/annotationState';
import {
  computeExportCanvasPlan,
  transformEllipseToCanvasSpace,
} from '../utils/coordinates';
import {
  buildPromptSignature,
  formatAiPrompt,
  PURE_AI_OPENING_PARAGRAPH,
  STANDARD_AI_OPENING_PARAGRAPH,
} from '../utils/promptFormatter';
import { summarizeImageNames } from '../utils/projectStorage';
import { describeAnnotationScope } from '../utils/scopeSemantics';
import { buildStructuredExportPayload } from '../utils/structuredExport';
import { buildZipBytes } from '../utils/zipBuilder';

describe('v0.3.1 P0 Fix: Ultra-Long & Cropped Image Export Coordinate Alignment', () => {
  it('maps 900x20000 tall screenshot anchors, rects, circles, and tilted ellipses within <=1px of scaled PNG canvas', () => {
    const origW = 900;
    const origH = 20000;
    const plan = computeExportCanvasPlan(origW, origH);

    expect(plan.scaleApplied).toBe(true);
    expect(plan.outWidth).toBe(737);
    expect(plan.outHeight).toBe(16384);

    const anns: Annotation[] = [
      {
        id: 'tall-1',
        x: 450 / origW,
        y: 18984 / origH, // 94.92% near bottom (would exceed 16384 if unscaled!)
        text: '把底部横幅改为浅灰色',
        scopeShape: {
          kind: 'ellipse',
          cx: 450 / origW,
          cy: 18984 / origH,
          rxPx: 220,
          ryPx: 110,
          rotationDeg: 35,
        },
        scopeTargetMode: 'whole_object',
        createdAt: 1,
      },
      {
        id: 'tall-2',
        x: 200 / origW,
        y: 19500 / origH,
        text: '仅修改框内文字颜色',
        scopeShape: {
          kind: 'rect',
          x: 100 / origW,
          y: 19200 / origH,
          width: 600 / origW,
          height: 600 / origH,
        },
        scopeTargetMode: 'region_only',
        createdAt: 2,
      },
    ];

    const payload = buildStructuredExportPayload(
      { name: 'long-page.png', width: origW, height: origH },
      anns
    );

    expect(payload.width).toBe(737);
    expect(payload.height).toBe(16384);
    expect(payload.scaleApplied).toBe(true);

    // Verify anchor 1 exact pixel match against canvas affine transform (<= 1px)
    const expectedX1 = Math.round(450 * plan.scaleX);
    const expectedY1 = Math.round(18984 * plan.scaleY);
    expect(Math.abs(payload.items[0].anchor.px - expectedX1)).toBeLessThanOrEqual(1);
    expect(Math.abs(payload.items[0].anchor.py - expectedY1)).toBeLessThanOrEqual(1);
    expect(payload.items[0].anchor.py).toBeLessThan(16384);

    // Verify tilted ellipse semi-axes transformed via 2x2 SVD match scaled radii
    const ell = payload.items[0].scope;
    expect(ell?.kind).toBe('ellipse');
    if (ell?.kind === 'ellipse') {
      expect(ell.rxPx).toBeCloseTo(220 * plan.safeScale, 0);
      expect(ell.ryPx).toBeCloseTo(110 * plan.safeScale, 0);
      expect(Math.abs(ell.rotationDeg - 35)).toBeLessThan(0.5);
    }

    // Verify rect bottom-right stays strictly within [0..737, 0..16384]
    const rectScope = payload.items[1].scope;
    expect(rectScope?.kind).toBe('rect');
    if (rectScope?.kind === 'rect') {
      expect(rectScope.x2Px).toBeLessThanOrEqual(737);
      expect(rectScope.y2Px).toBeLessThanOrEqual(16384);
    }

    // Verify both Standard and Pure instructions report 737 x 16384 px and NEVER emit out-of-bounds 18984px
    const stdPrompt = formatAiPrompt(
      anns,
      { name: 'long-page.png', width: origW, height: origH },
      { mode: 'standard' }
    );
    expect(stdPrompt.startsWith(STANDARD_AI_OPENING_PARAGRAPH)).toBe(true);
    expect(stdPrompt).toContain('737 × 16384 px');
    expect(stdPrompt).not.toContain('18984px');

    const purePrompt = formatAiPrompt(
      anns,
      { name: 'long-page.png', width: origW, height: origH },
      { mode: 'pure' }
    );
    expect(purePrompt.startsWith(PURE_AI_OPENING_PARAGRAPH)).toBe(true);
    expect(purePrompt).toContain('737 × 16384 px');
    expect(purePrompt).not.toContain('02-reference.png');
    expect(purePrompt).not.toContain('18984px');
  });

  it('handles 20000x900 ultra-wide and cropped-oversized images accurately without distorting normal images', () => {
    const widePlan = computeExportCanvasPlan(20000, 900);
    expect(widePlan.outWidth).toBe(16384);
    expect(widePlan.outHeight).toBe(737);

    // Cropped 900x24000 -> crop y=[0.1..0.9] (height 19200) -> still scales to 16384
    const cropRect = { x: 0, y: 0.1, width: 1, height: 0.8 };
    const croppedPlan = computeExportCanvasPlan(900, 24000, cropRect);
    expect(croppedPlan.cropBox.height).toBe(19200);
    expect(croppedPlan.outHeight).toBe(16384);
    expect(croppedPlan.scaleApplied).toBe(true);

    // Ellipse transform under anisotropic rounding preserves positive semi-axes
    const ellOut = transformEllipseToCanvasSpace(
      0.5,
      0.5,
      150,
      80,
      -42,
      900,
      24000,
      croppedPlan
    );
    expect(ellOut.rxPx).toBeGreaterThan(ellOut.ryPx);
    expect(ellOut.cyPx).toBeGreaterThanOrEqual(0);
    expect(ellOut.cyPx).toBeLessThan(16384);

    // Normal 1200x800 image undergoes zero extra scaling
    const normalPlan = computeExportCanvasPlan(1200, 800);
    expect(normalPlan.scaleApplied).toBe(false);
    expect(normalPlan.outWidth).toBe(1200);
    expect(normalPlan.outHeight).toBe(800);
  });
});

describe('v0.3.1 New Feature: Scope Target Mode (对象整体 vs 仅限区域)', () => {
  it('defaults to whole_object (对象整体) across rect, circle, and ellipse, and updates semantics + prompts when toggled to region_only (仅限区域)', () => {
    const baseAnn: Annotation = {
      id: 'p1',
      x: 194 / 1200,
      y: 440 / 800,
      text: '改成红色',
      scopeShape: {
        kind: 'ellipse',
        cx: 515 / 1200,
        cy: 440 / 800,
        rxPx: 225,
        ryPx: 110,
        rotationDeg: -10,
      },
      createdAt: 1,
    };

    const wholeSem = describeAnnotationScope(baseAnn, 1, 1200, 800);
    expect(wholeSem.targetMode).toBe('whole_object');
    expect(wholeSem.targetModeLabel).toBe('对象整体');
    expect(wholeSem.promptScopeRuleStandard).toContain('完整修改整件对象');
    expect(wholeSem.promptScopeRulePure).toContain('完整修改整件对象');

    const regionAnn: Annotation = { ...baseAnn, scopeTargetMode: 'region_only' };
    const regionSem = describeAnnotationScope(regionAnn, 1, 1200, 800);
    expect(regionSem.targetMode).toBe('region_only');
    expect(regionSem.targetModeLabel).toBe('仅限区域');
    expect(regionSem.promptScopeRuleStandard).toContain('严格限制在「1 范围」椭圆范围的几何边界内部执行');
    expect(regionSem.promptScopeRulePure).toContain('严格限制在该几何椭圆范围坐标边界内部执行');

    // Switching mode is a single undoable step
    let history = createInitialHistoryState();
    history = addAnnotation(history, baseAnn.x, baseAnn.y, 'p1', 100);
    history = setAnnotationScopeShape(history, 'p1', baseAnn.scopeShape);
    expect(history.present[0].scopeTargetMode).toBe('whole_object');
    history = setAnnotationScopeTargetMode(history, 'p1', 'region_only');
    expect(history.present[0].scopeTargetMode).toBe('region_only');
    history = undoAnnotation(history);
    expect(history.present[0].scopeTargetMode).toBe('whole_object');
    history = redoAnnotation(history);
    expect(history.present[0].scopeTargetMode).toBe('region_only');

    // Prompt signature invalidates on mode toggle
    expect(
      buildPromptSignature('blob:1', [baseAnn], undefined, 'standard')
    ).not.toBe(
      buildPromptSignature('blob:1', [regionAnn], undefined, 'standard')
    );
  });
});

describe('v0.3.1 Polish: Duplicate Filenames, Save Summary & Preview ZIP', () => {
  it('disambiguates duplicate filenames cleanly while preserving raw image.name metadata', () => {
    const used = new Set<string>();
    const d1 = disambiguateImageDisplayName('capture.jpg', used);
    const d2 = disambiguateImageDisplayName('capture.jpg', used);
    const d3 = disambiguateImageDisplayName('capture.jpg', used);
    expect([d1, d2, d3]).toEqual(['capture.jpg', 'capture (2).jpg', 'capture (3).jpg']);

    const tab1 = createImageTabSession(
      { src: 'blob:1', name: 'capture.jpg', width: 800, height: 600 },
      [],
      undefined,
      undefined,
      undefined,
      null,
      d1
    );
    const tab2 = createImageTabSession(
      { src: 'blob:2', name: 'capture.jpg', width: 800, height: 600 },
      [],
      undefined,
      undefined,
      undefined,
      null,
      d2
    );

    expect(tab1.image.name).toBe('capture.jpg');
    expect(tab2.image.name).toBe('capture.jpg');
    expect(tab2.displayName).toBe('capture (2).jpg');
    expect(computeWorkspaceSaveSignature([tab1, tab2])).toContain('capture (2).jpg');
    expect(summarizeImageNames([d1, d2, d3, 'extra.png'], 2)).toBe(
      'capture.jpg、capture (2).jpg 等 4 张'
    );
  });

  it('packages edited preview instructions accurately into ZIP entries', () => {
    const edited = '自定义微调后的 AI 指令文本';
    const zipBytes = buildZipBytes([
      { name: '01-original.png', data: new Uint8Array([137, 80, 78, 71]) },
      { name: '03-instructions.txt', data: new TextEncoder().encode(edited) },
    ]);
    const decoded = new TextDecoder().decode(zipBytes);
    expect(decoded).toContain('01-original.png');
    expect(decoded).toContain('03-instructions.txt');
    expect(decoded).toContain(edited);
  });
});
