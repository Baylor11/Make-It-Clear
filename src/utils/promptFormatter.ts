import type {
  AiExportMode,
  Annotation,
  CropRect,
  ExportLayout,
  LoadedImage,
} from '../types/annotation';
import { getEffectiveScope } from './coordinates';
import { getEffectiveScopeTargetMode } from './scopeSemantics';
import {
  buildStructuredExportPayload,
  type StructuredVisibleScope,
} from './structuredExport';

export const STANDARD_AI_OPENING_PARAGRAPH =
  '请只在 01-original.png 上修改。02-reference.png 仅用于定位。参考图中由 Make It Clear 添加的编号、定位点、引线、虚线框、圆形、椭圆及范围标签均为辅助标记，不得出现在成品中。原图自带的文字、数字与图形应保留。仅按下列批注修改指定对象，未涉及的内容保持原样。无法确定目标时先询问。最终只输出修改后的图片。';

export const PURE_AI_OPENING_PARAGRAPH =
  '请只在 01-original.png 上修改。原图自带的文字、数字与图形应保留。仅按下列坐标、几何范围与批注描述修改指定对象，未涉及的内容保持原样。无法确定目标时先询问。最终只输出修改后的图片。';

/**
 * Selects optimal layout for the human composite annotated image based on active visible dimensions.
 */
export function selectOptimalExportLayout(
  imgWidth: number,
  imgHeight: number
): ExportLayout {
  if (imgHeight <= 0) return 'right';
  const aspectRatio = imgWidth / imgHeight;
  if (aspectRatio > 1.85) {
    return 'bottom';
  }
  return 'right';
}

export type ImageMetaForPrompt = Pick<LoadedImage, 'name' | 'width' | 'height'>;

function formatScopeGeometryText(
  scope: StructuredVisibleScope,
  number: number,
  mode: AiExportMode
): string {
  const prefix = mode === 'standard' ? `「${number} 范围」` : '';
  if (scope.kind === 'rect') {
    return `${prefix}矩形范围：左上角 (${scope.x1Px}px, ${scope.y1Px}px | ${scope.x1Pct}%, ${scope.y1Pct}%) → 右下角 (${scope.x2Px}px, ${scope.y2Px}px | ${scope.x2Pct}%, ${scope.y2Pct}%)`;
  }
  if (scope.kind === 'circle') {
    return `${prefix}圆形范围：圆心 (${scope.cxPx}px, ${scope.cyPx}px | ${scope.cxPct}%, ${scope.cyPct}%)，半径 r=${scope.radiusPx}px (占宽 ${scope.radiusWidthPct}%, 占高 ${scope.radiusHeightPct}%)`;
  }
  return `${prefix}椭圆范围：中心 (${scope.cxPx}px, ${scope.cyPx}px | ${scope.cxPct}%, ${scope.cyPct}%)，长半轴 rx=${scope.rxPx}px (占宽 ${scope.rxWidthPct}%)，短半轴 ry=${scope.ryPx}px (占高 ${scope.ryHeightPct}%)，旋转角 ${scope.rotationDeg}°（自 +X 轴顺时针）`;
}

export interface FormatPromptOptions {
  cropRect?: CropRect;
  mode?: AiExportMode;
  displayName?: string;
}

/**
 * Formats structured modification instructions in either:
 * - `standard` mode (default): aligned with 01-original.png + 02-reference.png
 * - `pure` mode: aligned with 01-original.png ONLY (zero mention of reference image or visual blue markers)
 * Always reports the exact exported companion base image dimensions (`payload.width × payload.height px`).
 */
export function formatAiPrompt(
  annotations: Annotation[],
  imageOrName?: ImageMetaForPrompt | string,
  options?: FormatPromptOptions
): string {
  if (annotations.length === 0) {
    return '';
  }

  const mode: AiExportMode = options?.mode ?? 'standard';
  const cropRect = options?.cropRect;

  const imageMeta: ImageMetaForPrompt =
    typeof imageOrName === 'string'
      ? { name: imageOrName, width: 1000, height: 1000 }
      : imageOrName && imageOrName.width > 0 && imageOrName.height > 0
        ? imageOrName
        : {
            name: imageOrName?.name ?? '01-original.png',
            width: 1000,
            height: 1000,
          };

  const hasTrueDimensions =
    typeof imageOrName === 'object' &&
    imageOrName !== null &&
    imageOrName.width > 0 &&
    imageOrName.height > 0;

  const payload = buildStructuredExportPayload(
    imageMeta,
    annotations,
    cropRect,
    options?.displayName
  );
  const lines: string[] = [];

  if (mode === 'standard') {
    lines.push(STANDARD_AI_OPENING_PARAGRAPH);
  } else {
    lines.push(PURE_AI_OPENING_PARAGRAPH);
  }
  lines.push('');

  if (hasTrueDimensions) {
    const notes: string[] = [];
    if (payload.isCropped) {
      notes.push('已按当前可见裁剪区域输出底图，坐标以裁剪后左上角为原点');
    }
    if (payload.scaleApplied) {
      notes.push(
        `因原画面尺寸 ${payload.cropWidth} × ${payload.cropHeight} px 超出画布上限，配套导出底图已等比安全缩放为 ${payload.width} × ${payload.height} px，请务必配合导出的 ${payload.width} × ${payload.height} px 底图使用`
      );
    }
    const noteSuffix = notes.length > 0 ? `（${notes.join('；')}）` : '';
    const sourceLabel =
      payload.displayName !== payload.imageName
        ? `${payload.displayName}，原始文件名：${payload.imageName}`
        : payload.imageName;

    lines.push(
      `坐标系说明：配套底图 01-original.png（来源：${sourceLabel}）尺寸为 ${payload.width} × ${payload.height} px${noteSuffix}，原点 (0, 0) 为图片左上角，向右为 X 正方向，向下为 Y 正方向。共 ${payload.items.length} 项批注：`
    );
  } else {
    lines.push(
      `坐标系说明：原点 (0, 0) 为配套底图 01-original.png 左上角。共 ${payload.items.length} 项批注：`
    );
  }
  lines.push('');

  for (const item of payload.items) {
    const num = item.number;
    const anchorStr = hasTrueDimensions
      ? `${item.anchor.region} (${item.anchor.px}px, ${item.anchor.py}px | ${item.anchor.pctX}%, ${item.anchor.pctY}%)`
      : `${item.anchor.region} (${item.anchor.pctX}%, ${item.anchor.pctY}%)`;

    const scopeGeomStr = item.scope
      ? ` | ${formatScopeGeometryText(item.scope, num, mode)}`
      : '';

    const anchorLabel = mode === 'standard' ? '真实定位点' : '目标坐标点';
    const scopeBadgeWithMode = item.semantics.hasScope
      ? `${item.semantics.badgeLabel} · ${item.semantics.targetModeLabel}`
      : item.semantics.badgeLabel;

    if (!item.semantics.hasText) {
      lines.push(
        `${num}. [${scopeBadgeWithMode}] [${anchorLabel}：${anchorStr}${scopeGeomStr}]`
      );
      lines.push(`   修改要求：（${item.semantics.emptyFallbackText}）`);
      continue;
    }

    const indentedRequirement = item.userText
      .split('\n')
      .map((line, lineIdx) => (lineIdx === 0 ? line : `   ${line}`))
      .join('\n');

    const scopeRule =
      mode === 'standard'
        ? item.semantics.promptScopeRuleStandard
        : item.semantics.promptScopeRulePure;

    lines.push(
      `${num}. [${scopeBadgeWithMode}] [${anchorLabel}：${anchorStr}${scopeGeomStr}]`
    );
    lines.push(`   修改要求：${indentedRequirement}`);
    lines.push(`   范围规则：${scopeRule}`);
  }

  return lines.join('\n');
}

export function buildPromptSignature(
  imageSrc: string | undefined,
  annotations: Annotation[],
  cropRect?: CropRect,
  mode: AiExportMode = 'standard'
): string {
  if (!imageSrc || annotations.length === 0) return '';
  return JSON.stringify({
    src: imageSrc,
    mode,
    crop: cropRect
      ? [cropRect.x, cropRect.y, cropRect.width, cropRect.height]
      : null,
    items: annotations.map((a) => [
      a.id,
      a.x,
      a.y,
      a.text,
      getEffectiveScope(a) ?? null,
      getEffectiveScopeTargetMode(a),
    ]),
  });
}
