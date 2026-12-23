import type {
  Annotation,
  CropRect,
  ScopeRect,
  ScopeShape,
  ScopeTargetMode,
} from '../types/annotation';
import {
  clamp01,
  clampScopeRect,
  getEffectiveScope,
} from './coordinates';
import { getEffectiveScopeTargetMode } from './scopeSemantics';

export interface TabHistorySnapshot {
  annotations: Annotation[];
  cropRect?: CropRect;
}

export interface AnnotationHistoryState {
  past: TabHistorySnapshot[];
  present: Annotation[];
  cropRect?: CropRect;
  future: TabHistorySnapshot[];
  activeId: string | null;
  hoveredId: string | null;
  /** Tracks active text-editing burst to coalesce keystrokes into one undo step */
  lastTextEdit: {
    id: string;
    timestamp: number;
  } | null;
  /** Snapshot captured at pointerdown before dragging a marker or transforming a scope shape */
  dragStartSnapshot: TabHistorySnapshot | null;
}

const MAX_HISTORY_LENGTH = 80;
const TEXT_COALESCE_MS = 1200;

export function createInitialHistoryState(
  initialAnnotations: Annotation[] = [],
  initialCropRect?: CropRect
): AnnotationHistoryState {
  return {
    past: [],
    present: initialAnnotations,
    cropRect: initialCropRect,
    future: [],
    activeId: null,
    hoveredId: null,
    lastTextEdit: null,
    dragStartSnapshot: null,
  };
}

function currentSnapshot(state: AnnotationHistoryState): TabHistorySnapshot {
  return {
    annotations: state.present,
    cropRect: state.cropRect,
  };
}

function pushPast(
  past: TabHistorySnapshot[],
  snapshot: TabHistorySnapshot
): TabHistorySnapshot[] {
  const next = [...past, snapshot];
  if (next.length > MAX_HISTORY_LENGTH) {
    return next.slice(next.length - MAX_HISTORY_LENGTH);
  }
  return next;
}

export function areScopesEqual(a?: ScopeShape, b?: ScopeShape): boolean {
  if (!a && !b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'rect' && b.kind === 'rect') {
    return (
      Math.abs(a.x - b.x) < 1e-6 &&
      Math.abs(a.y - b.y) < 1e-6 &&
      Math.abs(a.width - b.width) < 1e-6 &&
      Math.abs(a.height - b.height) < 1e-6
    );
  }
  if (a.kind === 'circle' && b.kind === 'circle') {
    return (
      Math.abs(a.cx - b.cx) < 1e-6 &&
      Math.abs(a.cy - b.cy) < 1e-6 &&
      Math.abs(a.radiusPx - b.radiusPx) < 0.05
    );
  }
  if (a.kind === 'ellipse' && b.kind === 'ellipse') {
    return (
      Math.abs(a.cx - b.cx) < 1e-6 &&
      Math.abs(a.cy - b.cy) < 1e-6 &&
      Math.abs(a.rxPx - b.rxPx) < 0.05 &&
      Math.abs(a.ryPx - b.ryPx) < 0.05 &&
      Math.abs(a.rotationDeg - b.rotationDeg) < 0.05
    );
  }
  return false;
}

function areCropsEqual(a?: CropRect, b?: CropRect): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.x - b.x) < 1e-6 &&
    Math.abs(a.y - b.y) < 1e-6 &&
    Math.abs(a.width - b.width) < 1e-6 &&
    Math.abs(a.height - b.height) < 1e-6
  );
}

function applyScopeToAnnotation(
  item: Annotation,
  shape: ScopeShape | undefined
): Annotation {
  const {
    scopeShape: _oldShape,
    scopeRect: _oldRect,
    scopeTargetMode: oldMode,
    ...base
  } = item;
  if (!shape) {
    return base;
  }
  const effectiveMode: ScopeTargetMode =
    oldMode === 'region_only' ? 'region_only' : 'whole_object';
  if (shape.kind === 'rect') {
    const clamped = clampScopeRect(shape);
    return {
      ...base,
      scopeShape: { kind: 'rect', ...clamped },
      scopeRect: clamped,
      scopeTargetMode: effectiveMode,
    };
  }
  return {
    ...base,
    scopeShape: shape,
    scopeTargetMode: effectiveMode,
  };
}

export function addAnnotation(
  state: AnnotationHistoryState,
  x: number,
  y: number,
  id: string,
  now = Date.now()
): AnnotationHistoryState {
  const newItem: Annotation = {
    id,
    x: clamp01(x),
    y: clamp01(y),
    text: '',
    createdAt: now,
  };

  return {
    ...state,
    past: pushPast(state.past, currentSnapshot(state)),
    present: [...state.present, newItem],
    future: [],
    activeId: id,
    lastTextEdit: null,
    dragStartSnapshot: null,
  };
}

export function updateAnnotationText(
  state: AnnotationHistoryState,
  id: string,
  text: string,
  now = Date.now()
): AnnotationHistoryState {
  const target = state.present.find((item) => item.id === id);
  if (!target || target.text === text) {
    return state;
  }

  const shouldCoalesce =
    state.lastTextEdit !== null &&
    state.lastTextEdit.id === id &&
    now - state.lastTextEdit.timestamp < TEXT_COALESCE_MS;

  const nextPast = shouldCoalesce
    ? state.past
    : pushPast(state.past, currentSnapshot(state));
  const nextPresent = state.present.map((item) =>
    item.id === id ? { ...item, text } : item
  );

  return {
    ...state,
    past: nextPast,
    present: nextPresent,
    future: [],
    lastTextEdit: { id, timestamp: now },
  };
}

export function applyVoiceAnnotationText(
  state: AnnotationHistoryState,
  id: string,
  nextText: string
): AnnotationHistoryState {
  const target = state.present.find((item) => item.id === id);
  if (!target || target.text === nextText) {
    return state;
  }

  return {
    ...state,
    past: pushPast(state.past, currentSnapshot(state)),
    present: state.present.map((item) =>
      item.id === id ? { ...item, text: nextText } : item
    ),
    future: [],
    lastTextEdit: null,
    dragStartSnapshot: null,
  };
}

/**
 * Sets, replaces, or removes (`undefined`) the unified ScopeShape (`rect` | `circle` | `ellipse`)
 * bound to annotation `id` as a single independent undo step.
 */
export function setAnnotationScopeShape(
  state: AnnotationHistoryState,
  id: string,
  scopeShape: ScopeShape | undefined
): AnnotationHistoryState {
  const target = state.present.find((item) => item.id === id);
  if (!target) {
    return state;
  }

  const normalizedShape: ScopeShape | undefined =
    scopeShape?.kind === 'rect'
      ? { kind: 'rect', ...clampScopeRect(scopeShape) }
      : scopeShape;

  if (areScopesEqual(getEffectiveScope(target), normalizedShape)) {
    return state;
  }

  return {
    ...state,
    past: pushPast(state.past, currentSnapshot(state)),
    present: state.present.map((item) =>
      item.id === id ? applyScopeToAnnotation(item, normalizedShape) : item
    ),
    future: [],
    activeId: id,
    lastTextEdit: null,
    dragStartSnapshot: null,
  };
}

/**
 * Backward-compatible rectangular scope setter.
 */
export function setAnnotationScopeRect(
  state: AnnotationHistoryState,
  id: string,
  scopeRect: ScopeRect | undefined
): AnnotationHistoryState {
  return setAnnotationScopeShape(
    state,
    id,
    scopeRect ? { kind: 'rect', ...scopeRect } : undefined
  );
}

/**
 * Switches how an annotation's bound scope applies (`whole_object` = 对象整体, `region_only` = 仅限区域)
 * as an independent undo/redo step.
 */
export function setAnnotationScopeTargetMode(
  state: AnnotationHistoryState,
  id: string,
  targetMode: ScopeTargetMode
): AnnotationHistoryState {
  const target = state.present.find((item) => item.id === id);
  if (!target || !getEffectiveScope(target)) {
    return state;
  }
  if (getEffectiveScopeTargetMode(target) === targetMode) {
    return state;
  }

  return {
    ...state,
    past: pushPast(state.past, currentSnapshot(state)),
    present: state.present.map((item) =>
      item.id === id ? { ...item, scopeTargetMode: targetMode } : item
    ),
    future: [],
    activeId: id,
    lastTextEdit: null,
    dragStartSnapshot: null,
  };
}

export function beginMoveAnnotation(
  state: AnnotationHistoryState,
  id: string
): AnnotationHistoryState {
  return {
    ...state,
    activeId: id,
    lastTextEdit: null,
    dragStartSnapshot: currentSnapshot(state),
  };
}

export function moveAnnotationPreview(
  state: AnnotationHistoryState,
  id: string,
  x: number,
  y: number
): AnnotationHistoryState {
  const cx = clamp01(x);
  const cy = clamp01(y);
  return {
    ...state,
    present: state.present.map((item) =>
      item.id === id ? { ...item, x: cx, y: cy } : item
    ),
  };
}

export function commitMoveAnnotation(
  state: AnnotationHistoryState,
  id: string
): AnnotationHistoryState {
  const snapshot = state.dragStartSnapshot;
  if (!snapshot) {
    return state;
  }

  const before = snapshot.annotations.find((item) => item.id === id);
  const after = state.present.find((item) => item.id === id);
  const moved =
    Boolean(before && after) &&
    (Math.abs(before!.x - after!.x) > 0.0005 ||
      Math.abs(before!.y - after!.y) > 0.0005);

  return {
    ...state,
    past: moved ? pushPast(state.past, snapshot) : state.past,
    future: moved ? [] : state.future,
    dragStartSnapshot: null,
    lastTextEdit: null,
  };
}

/**
 * Interactive move / resize lifecycle for an existing scope shape (rect, circle, or ellipse).
 * Records the entire drag/resize gesture as 1 single undo/redo step.
 */
export function beginTransformScope(
  state: AnnotationHistoryState,
  id: string
): AnnotationHistoryState {
  return {
    ...state,
    activeId: id,
    lastTextEdit: null,
    dragStartSnapshot: currentSnapshot(state),
  };
}

export function transformScopePreview(
  state: AnnotationHistoryState,
  id: string,
  nextShape: ScopeShape
): AnnotationHistoryState {
  return {
    ...state,
    present: state.present.map((item) =>
      item.id === id ? applyScopeToAnnotation(item, nextShape) : item
    ),
  };
}

export function commitTransformScope(
  state: AnnotationHistoryState,
  id: string
): AnnotationHistoryState {
  const snapshot = state.dragStartSnapshot;
  if (!snapshot) {
    return state;
  }

  const before = snapshot.annotations.find((item) => item.id === id);
  const after = state.present.find((item) => item.id === id);
  const changed =
    Boolean(before && after) &&
    !areScopesEqual(getEffectiveScope(before!), getEffectiveScope(after!));

  return {
    ...state,
    past: changed ? pushPast(state.past, snapshot) : state.past,
    future: changed ? [] : state.future,
    dragStartSnapshot: null,
    lastTextEdit: null,
  };
}

/**
 * Applies or clears (`undefined` = restore original uncropped image) non-destructive crop
 * as a single undo/redo step.
 */
export function setCropRectState(
  state: AnnotationHistoryState,
  nextCropRect: CropRect | undefined
): AnnotationHistoryState {
  if (areCropsEqual(state.cropRect, nextCropRect)) {
    return state;
  }

  return {
    ...state,
    past: pushPast(state.past, currentSnapshot(state)),
    cropRect: nextCropRect,
    future: [],
    lastTextEdit: null,
    dragStartSnapshot: null,
  };
}

export function deleteAnnotation(
  state: AnnotationHistoryState,
  id: string
): AnnotationHistoryState {
  const exists = state.present.some((item) => item.id === id);
  if (!exists) return state;

  const nextPresent = state.present.filter((item) => item.id !== id);
  return {
    ...state,
    past: pushPast(state.past, currentSnapshot(state)),
    present: nextPresent,
    future: [],
    activeId: state.activeId === id ? null : state.activeId,
    hoveredId: state.hoveredId === id ? null : state.hoveredId,
    lastTextEdit: null,
    dragStartSnapshot: null,
  };
}

/**
 * Clears ONLY annotations & scopes on the active tab while preserving `cropRect`!
 */
export function clearAllAnnotations(
  state: AnnotationHistoryState
): AnnotationHistoryState {
  if (state.present.length === 0) return state;

  return {
    ...state,
    past: pushPast(state.past, currentSnapshot(state)),
    present: [],
    // Keep state.cropRect intact per Section 3 ("清空只移除当前图的批注和范围，保留图片、裁剪和其他标签")
    future: [],
    activeId: null,
    hoveredId: null,
    lastTextEdit: null,
    dragStartSnapshot: null,
  };
}

export function undoAnnotation(
  state: AnnotationHistoryState
): AnnotationHistoryState {
  if (state.past.length === 0) return state;

  const previous = state.past[state.past.length - 1];
  const nextPast = state.past.slice(0, -1);
  const nextFuture = [...state.future, currentSnapshot(state)];

  const activeStillExists =
    state.activeId !== null &&
    previous.annotations.some((item) => item.id === state.activeId);

  return {
    ...state,
    past: nextPast,
    present: previous.annotations,
    cropRect: previous.cropRect,
    future: nextFuture,
    activeId: activeStillExists ? state.activeId : null,
    hoveredId: null,
    lastTextEdit: null,
    dragStartSnapshot: null,
  };
}

export function redoAnnotation(
  state: AnnotationHistoryState
): AnnotationHistoryState {
  if (state.future.length === 0) return state;

  const nextSnap = state.future[state.future.length - 1];
  const nextFuture = state.future.slice(0, -1);
  const nextPast = pushPast(state.past, currentSnapshot(state));

  const activeStillExists =
    state.activeId !== null &&
    nextSnap.annotations.some((item) => item.id === state.activeId);

  return {
    ...state,
    past: nextPast,
    present: nextSnap.annotations,
    cropRect: nextSnap.cropRect,
    future: nextFuture,
    activeId: activeStillExists ? state.activeId : null,
    hoveredId: null,
    lastTextEdit: null,
    dragStartSnapshot: null,
  };
}
