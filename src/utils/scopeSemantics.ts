import type {
  Annotation,
  ScopeShape,
  ScopeTargetMode,
} from '../types/annotation';
import { getEffectiveScope, isAnchorInsideScopeShape } from './coordinates';

export type ScopeKind =
  | 'single_object'
  | 'scoped_similar_inside'
  | 'scoped_similar_external_ref';

export interface AnnotationScopeSemantics {
  kind: ScopeKind;
  hasScope: boolean;
  shapeKind: ScopeShape['kind'] | null;
  shapeNameCn: string | null;
  targetMode: ScopeTargetMode;
  targetModeLabel: '对象整体' | '仅限区域';
  anchorInsideScope: boolean;
  hasText: boolean;
  /** Short UI pill label shown on the right-side annotation card: 仅此对象 / 范围内同类 / 范围外参照 */
  badgeLabel: string;
  /** Concise scope explanation rendered inside the exported human PNG card */
  pngScopeLine: string;
  /** Main body text rendered inside the exported human PNG card */
  pngBodyText: string;
  /** Detailed scope instruction for Standard Mode (with 02-reference.png) */
  promptScopeRuleStandard: string;
  /** Detailed scope instruction for Pure Mode (pure coordinates, zero reference-image mentions) */
  promptScopeRulePure: string;
  /** Safe fallback line when user left the instruction blank */
  emptyFallbackText: string;
}

function getShapeNameCn(kind: ScopeShape['kind']): string {
  switch (kind) {
    case 'rect':
      return '矩形框';
    case 'circle':
      return '圆形范围';
    case 'ellipse':
      return '椭圆范围';
  }
}

export function getEffectiveScopeTargetMode(
  annotation: Pick<Annotation, 'scopeTargetMode'>
): ScopeTargetMode {
  return annotation.scopeTargetMode === 'region_only'
    ? 'region_only'
    : 'whole_object';
}

/**
 * Single source of truth for interpreting an annotation's modification scope & target mode
 * (`对象整体` vs `仅限区域`) across UI badges, human composite PNG note cards, Standard AI packs,
 * and Pure AI packs. Always keeps user's original `annotation.text` separate from generated rules.
 */
export function describeAnnotationScope(
  annotation: Pick<
    Annotation,
    'x' | 'y' | 'text' | 'scopeShape' | 'scopeRect' | 'scopeTargetMode'
  >,
  orderNumber: number,
  origWidth = 1000,
  origHeight = 1000
): AnnotationScopeSemantics {
  const trimmed = annotation.text.trim();
  const hasText = trimmed.length > 0;
  const scope = getEffectiveScope(annotation);
  const targetMode = getEffectiveScopeTargetMode(annotation);
  const targetModeLabel = targetMode === 'region_only' ? '仅限区域' : '对象整体';

  if (!scope) {
    const emptyFallback = '仅作定位标记，未填写修改要求，请勿自行修改此处。';
    return {
      kind: 'single_object',
      hasScope: false,
      shapeKind: null,
      shapeNameCn: null,
      targetMode: 'whole_object',
      targetModeLabel: '对象整体',
      anchorInsideScope: false,
      hasText,
      badgeLabel: '仅此对象',
      pngBodyText: hasText ? trimmed : `（${emptyFallback}）`,
      pngScopeLine: hasText
        ? `适用范围：仅此对象 — 仅修改 ${orderNumber} 号定位点所指的这一个完整对象，其他同类对象保持原样。`
        : '适用范围：仅定位标记 — 未填写具体要求，请勿改动。',
      promptScopeRuleStandard: hasText
        ? `仅修改第 ${orderNumber} 号定位点所指的这一个目标对象，其他同类对象保持原样（本条“保持原样”仅针对本条批注，不抵消其他编号明确要求的修改；若无法确定目标边界请先询问）。`
        : emptyFallback,
      promptScopeRulePure: hasText
        ? `仅修改上述目标坐标点所指的这一个对象，画面中其他同类对象保持原样（本条“保持原样”不抵消其他条目明确要求的修改；若无法确定目标对象请先询问）。`
        : emptyFallback,
      emptyFallbackText: emptyFallback,
    };
  }

  const shapeNameCn = getShapeNameCn(scope.kind);
  const inside = isAnchorInsideScopeShape(
    annotation.x,
    annotation.y,
    scope,
    origWidth,
    origHeight
  );
  const emptyScopedFallback =
    '仅作定位与范围标记，未填写修改要求，请勿推断或执行任何批量修改。';

  const modeClausePng =
    targetMode === 'whole_object'
      ? '作用方式：对象整体（凡被范围圈中或穿过的同类对象，均完整修改整件对象，勿沿范围线截断）。'
      : '作用方式：仅限区域（严格限制在该范围边界内部局部执行修改，超出边界的部分保持原样）。';

  const modeClauseStandard =
    targetMode === 'whole_object'
      ? `作用方式为「对象整体」：凡被「${orderNumber} 范围」${shapeNameCn}包含或穿过的目标同类对象，均须对该对象的完整整体执行修改（即使范围仅圈到对象局部，也应完整修改整件对象，不得沿范围边界生硬截断）。`
      : `作用方式为「仅限区域」：修改必须严格限制在「${orderNumber} 范围」${shapeNameCn}的几何边界内部执行，仅改动落入该区域内的局部内容，超出该范围边界的部分保持原样。`;

  const modeClausePure =
    targetMode === 'whole_object'
      ? `作用方式为「对象整体」：凡被该几何${shapeNameCn}区域包含或穿过的目标同类对象，均须对该对象的完整整体执行修改（即使坐标区域仅覆盖对象局部，也应完整修改整件对象，不得沿区域边界生硬截断）。`
      : `作用方式为「仅限区域」：修改必须严格限制在该几何${shapeNameCn}坐标边界内部执行，仅改动落入该区域内的局部内容，超出该坐标边界的部分保持原样。`;

  if (inside) {
    return {
      kind: 'scoped_similar_inside',
      hasScope: true,
      shapeKind: scope.kind,
      shapeNameCn,
      targetMode,
      targetModeLabel,
      anchorInsideScope: true,
      hasText,
      badgeLabel: '范围内同类',
      pngBodyText: hasText ? trimmed : `（${emptyScopedFallback}）`,
      pngScopeLine: hasText
        ? `适用范围：范围内同类（${shapeNameCn} · ${targetModeLabel}）— 以 ${orderNumber} 号定位点所指对象为参照，对「${orderNumber} 范围」涉及的同类对象执行修改；${modeClausePng}无关元素及范围外其他对象保持原样。`
        : `适用范围：仅定位标记（${shapeNameCn}）— 未填写修改要求，请勿执行批量修改。`,
      promptScopeRuleStandard: hasText
        ? `以第 ${orderNumber} 号定位点所指对象为参照（含该对象），对「${orderNumber} 范围」${shapeNameCn}内全部属于同一类别且符合本条修改描述的对象执行相同修改。${modeClauseStandard}范围内其他无关元素及范围外其他对象在本条下保持原样（不抵消其他编号明确要求的修改；若无法确定目标类别请先询问，勿扩大修改）。`
        : emptyScopedFallback,
      promptScopeRulePure: hasText
        ? `以上述目标定位点处的对象为参照（含该对象），对该几何${shapeNameCn}坐标区域涉及的全部属于同一类别且符合本条修改描述的对象执行相同修改。${modeClausePure}该区域内其他无关元素及区域外其他对象在本条下保持原样（不抵消其他条目明确要求的修改；若无法确定目标类别请先询问，勿扩大修改）。`
        : emptyScopedFallback,
      emptyFallbackText: emptyScopedFallback,
    };
  }

  return {
    kind: 'scoped_similar_external_ref',
    hasScope: true,
    shapeKind: scope.kind,
    shapeNameCn,
    targetMode,
    targetModeLabel,
    anchorInsideScope: false,
    hasText,
    badgeLabel: '范围外参照',
    pngBodyText: hasText ? trimmed : `（${emptyScopedFallback}）`,
    pngScopeLine: hasText
      ? `适用范围：范围外参照（${shapeNameCn} · ${targetModeLabel}）— ${orderNumber} 号定位点在范围外仅作同类参照（参照对象自身保持不变），仅修改「${orderNumber} 范围」涉及的同类对象；${modeClausePng}无关元素保持原样。`
      : `适用范围：仅定位标记（${shapeNameCn}）— 未填写修改要求，请勿执行批量修改。`,
    promptScopeRuleStandard: hasText
      ? `第 ${orderNumber} 号定位点位于范围外，仅作为识别目标类别的参照对象（范围外的该参照对象自身保持不变）；仅对「${orderNumber} 范围」${shapeNameCn}内全部与参照对象同类且符合本条修改描述的对象执行相同修改。${modeClauseStandard}范围内其他无关元素及范围外其他对象在本条下保持原样（不抵消其他编号明确要求的修改；若无法确定目标类别请先询问，勿扩大修改）。`
      : emptyScopedFallback,
    promptScopeRulePure: hasText
      ? `上述目标定位点位于几何${shapeNameCn}区域外，仅作为识别目标类别的参照对象（区域外的该参照对象自身保持不变）；仅对该几何${shapeNameCn}坐标区域涉及的全部与参照对象同类且符合本条修改描述的对象执行相同修改。${modeClausePure}该区域内其他无关元素及区域外其他对象在本条下保持原样（不抵消其他条目明确要求的修改；若无法确定目标类别请先询问，勿扩大修改）。`
      : emptyScopedFallback,
    emptyFallbackText: emptyScopedFallback,
  };
}
