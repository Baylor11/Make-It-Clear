import type { Annotation } from '../../types/annotation';

export class PptSlideIntegrityError extends Error {
  readonly extraSlideIds: string[];
  readonly missingSlideIds: string[];
  readonly duplicateSlideIds: string[];

  constructor(
    message: string,
    details: {
      extraSlideIds?: string[];
      missingSlideIds?: string[];
      duplicateSlideIds?: string[];
    } = {}
  ) {
    super(message);
    this.name = 'PptSlideIntegrityError';
    this.extraSlideIds = details.extraSlideIds ?? [];
    this.missingSlideIds = details.missingSlideIds ?? [];
    this.duplicateSlideIds = details.duplicateSlideIds ?? [];
  }
}

export function isPptSlideIntegrityError(
  err: unknown
): err is PptSlideIntegrityError {
  return (
    err instanceof PptSlideIntegrityError ||
    (err instanceof Error && err.name === 'PptSlideIntegrityError')
  );
}

/**
 * Verifies that the PPT tab/page slideId set matches the source PPTX deck slideId set 1-to-1.
 * Prevents silent truncation, duplicate slides, or foreign image tabs from being saved/packed into a PPT project.
 */
export function validatePptSlideIntegrity(
  expectedSlideIds: string[],
  actualSlideIds: string[]
): void {
  if (expectedSlideIds.length === 0) {
    throw new PptSlideIntegrityError('原始 PPTX 不包含有效幻灯片，无法校验页面一致性');
  }

  const expectedSet = new Set(expectedSlideIds);
  const seen = new Set<string>();
  const duplicateSlideIds: string[] = [];
  const extraSlideIds: string[] = [];

  for (const id of actualSlideIds) {
    if (seen.has(id)) {
      duplicateSlideIds.push(id);
    } else {
      seen.add(id);
    }
    if (!expectedSet.has(id)) {
      extraSlideIds.push(id);
    }
  }

  const missingSlideIds = expectedSlideIds.filter((id) => !seen.has(id));

  if (
    extraSlideIds.length > 0 ||
    missingSlideIds.length > 0 ||
    duplicateSlideIds.length > 0
  ) {
    const reasons: string[] = [];
    if (extraSlideIds.length > 0) {
      reasons.push(`包含 ${extraSlideIds.length} 个不属于原稿的异常页面`);
    }
    if (missingSlideIds.length > 0) {
      reasons.push(`缺少 ${missingSlideIds.length} 个原稿幻灯片页面`);
    }
    if (duplicateSlideIds.length > 0) {
      reasons.push(`包含 ${duplicateSlideIds.length} 个重复的页面 ID`);
    }
    throw new PptSlideIntegrityError(
      `PPT 页面集合与原始 PPTX 不一致（${reasons.join('，')}），已阻止保存或打包以防静默丢页。`,
      { extraSlideIds, missingSlideIds, duplicateSlideIds }
    );
  }
}

export interface UnmatchedPptSlideRecord {
  tabId: string;
  displayName: string;
  annotations: Annotation[];
}

/**
 * Finds any saved PPT entries whose slideId/tabId does not exist in the source PPTX deck
 * (for example, legacy v0.4.0 projects where a PNG was accidentally dropped into a PPT project).
 */
export function detectUnmatchedPptSlides(
  expectedSlideIds: string[],
  savedEntries: Array<{
    tabId: string;
    displayName: string;
    annotations: Annotation[];
  }>
): UnmatchedPptSlideRecord[] {
  const expectedSet = new Set(expectedSlideIds);
  return savedEntries
    .filter((entry) => !expectedSet.has(entry.tabId))
    .map((entry) => ({
      tabId: entry.tabId,
      displayName: entry.displayName || entry.tabId,
      annotations: entry.annotations ?? [],
    }));
}

/**
 * Formats unmatched PPT slide annotations into a clean, readable UTF-8 text report
 * so users can recover every note from a damaged legacy project without overwriting the backup.
 */
export function formatUnmatchedPptAnnotationsText(
  projectName: string,
  unmatched: UnmatchedPptSlideRecord[]
): string {
  const lines: string[] = [
    `Make It Clear — 未匹配原稿页面的批注恢复记录`,
    `项目名称：${projectName}`,
    `检测时间：${new Date().toLocaleString('zh-CN')}`,
    `异常页数量：${unmatched.length}`,
    '',
  ];

  unmatched.forEach((entry, idx) => {
    lines.push(
      `【未匹配页面 ${idx + 1}】${entry.displayName}（ID: ${entry.tabId}，共 ${entry.annotations.length} 条批注）`
    );
    if (entry.annotations.length === 0) {
      lines.push('  （该页面无批注文字）');
    } else {
      entry.annotations.forEach((ann, annIdx) => {
        const xPct = (ann.x * 100).toFixed(1);
        const yPct = (ann.y * 100).toFixed(1);
        const body = ann.text.trim() || '（未填写说明文字）';
        lines.push(`  #${annIdx + 1} [位置 ${xPct}%, ${yPct}%]：${body}`);
      });
    }
    lines.push('');
  });

  return lines.join('\n').trimEnd() + '\n';
}
