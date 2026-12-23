import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Annotation,
  CropRect,
  LoadedImage,
  ScopeRect,
  ScopeShape,
  ScopeTargetMode,
  TabViewState,
} from '../types/annotation';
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
  type AnnotationHistoryState,
} from '../utils/annotationState';
import { getEffectiveScope } from '../utils/coordinates';
import { getEffectiveScopeTargetMode } from '../utils/scopeSemantics';

export function generateUid(prefix = 'mk'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Disambiguates identical filenames across open tabs (e.g. `photo.jpg` -> `photo (2).jpg`,
 * `同名` -> `同名 (2)`) while keeping `image.name` intact as raw original filename metadata.
 */
export function disambiguateImageDisplayName(
  rawName: string,
  usedDisplayNames: Set<string>
): string {
  const baseName = rawName.trim() || 'untitled.png';
  if (!usedDisplayNames.has(baseName)) {
    usedDisplayNames.add(baseName);
    return baseName;
  }
  const extMatch = baseName.match(/^(.*?)(\.(?:png|jpe?g|webp))$/i);
  const stem = extMatch ? extMatch[1] || 'image' : baseName;
  const ext = extMatch ? extMatch[2] : '';

  let idx = 2;
  while (true) {
    const candidate = `${stem} (${idx})${ext}`;
    if (!usedDisplayNames.has(candidate)) {
      usedDisplayNames.add(candidate);
      return candidate;
    }
    idx++;
  }
}

export function serializeTabContent(
  items: Annotation[],
  cropRect?: CropRect
): string {
  return JSON.stringify({
    crop: cropRect
      ? [cropRect.x, cropRect.y, cropRect.width, cropRect.height]
      : null,
    items: items.map((a) => {
      const sc = getEffectiveScope(a);
      return [
        a.id,
        a.x,
        a.y,
        a.text,
        sc ?? null,
        sc ? getEffectiveScopeTargetMode(a) : null,
      ];
    }),
  });
}

export function serializeAnnotations(items: Annotation[]): string {
  return serializeTabContent(items, undefined);
}

export interface ImageTabSession {
  tabId: string;
  image: LoadedImage;
  /** Disambiguated label shown in tab strip & used for download filename stem */
  displayName: string;
  initialSignature: string;
  history: AnnotationHistoryState;
  viewState: TabViewState;
}

export function createDefaultViewState(): TabViewState {
  return {
    zoomMode: 'fit',
    customScale: 1,
    scrollLeft: 0,
    scrollTop: 0,
  };
}

export function createImageTabSession(
  image: LoadedImage,
  initialAnnotations: Annotation[] = [],
  explicitTabId?: string,
  initialCropRect?: CropRect,
  initialViewState?: TabViewState,
  activeAnnotationId?: string | null,
  explicitDisplayName?: string
): ImageTabSession {
  const history = createInitialHistoryState(initialAnnotations, initialCropRect);
  if (
    activeAnnotationId &&
    initialAnnotations.some((a) => a.id === activeAnnotationId)
  ) {
    history.activeId = activeAnnotationId;
  }
  return {
    tabId: explicitTabId ?? generateUid('tab'),
    image,
    displayName: explicitDisplayName ?? image.name,
    initialSignature: serializeTabContent(initialAnnotations, initialCropRect),
    history,
    viewState: initialViewState ?? createDefaultViewState(),
  };
}

export function isTabSessionDirty(tab: ImageTabSession): boolean {
  const currentSig = serializeTabContent(
    tab.history.present,
    tab.history.cropRect
  );
  const modifiedSinceLoad =
    currentSig !== tab.initialSignature || tab.history.past.length > 0;
  if (tab.image.isDemo) {
    return modifiedSinceLoad;
  }
  return (
    tab.history.present.length > 0 ||
    Boolean(tab.history.cropRect) ||
    modifiedSinceLoad
  );
}

/**
 * Fingerprints committed content across all tabs (tab order, images, annotations, scopes,
 * scope target modes, and crops). Excludes scroll/zoom so panning never triggers leave warnings.
 */
export function computeWorkspaceSaveSignature(
  tabs: ImageTabSession[]
): string {
  if (tabs.length === 0) return '';
  return JSON.stringify(
    tabs.map((t) => ({
      id: t.tabId,
      name: t.image.name,
      displayName: t.displayName,
      w: t.image.width,
      h: t.image.height,
      isDemo: Boolean(t.image.isDemo),
      content: serializeTabContent(t.history.present, t.history.cropRect),
    }))
  );
}

function revokeIfOrphanBlob(src: string, remainingTabs: ImageTabSession[]) {
  if (!src.startsWith('blob:')) return;
  const stillUsed = remainingTabs.some((t) => t.image.src === src);
  if (!stillUsed) {
    URL.revokeObjectURL(src);
  }
}

export function useMarkHereStore() {
  const [tabs, setTabs] = useState<ImageTabSession[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{
    tabId: string;
    annotationId: string;
  } | null>(null);

  const tabsRef = useRef<ImageTabSession[]>(tabs);
  tabsRef.current = tabs;

  useEffect(() => {
    return () => {
      const seen = new Set<string>();
      for (const tab of tabsRef.current) {
        if (tab.image.src.startsWith('blob:') && !seen.has(tab.image.src)) {
          seen.add(tab.image.src);
          URL.revokeObjectURL(tab.image.src);
        }
      }
    };
  }, []);

  const activeTab = useMemo(
    () => tabs.find((t) => t.tabId === activeTabId) ?? tabs[0] ?? null,
    [activeTabId, tabs]
  );

  const activeTabHasUnsavedEdits = useMemo(
    () => (activeTab ? isTabSessionDirty(activeTab) : false),
    [activeTab]
  );

  const anyTabHasUnsavedEdits = useMemo(
    () => tabs.some((t) => isTabSessionDirty(t)),
    [tabs]
  );

  const workspaceSaveSignature = useMemo(
    () => computeWorkspaceSaveSignature(tabs),
    [tabs]
  );

  const appendImageTabs = useCallback(
    (entries: Array<{ image: LoadedImage; initialAnnotations?: Annotation[] }>) => {
      if (entries.length === 0) return [];
      const usedNames = new Set(tabsRef.current.map((t) => t.displayName));
      const created = entries.map((entry) => {
        const displayName = disambiguateImageDisplayName(
          entry.image.name,
          usedNames
        );
        return createImageTabSession(
          entry.image,
          entry.initialAnnotations ?? [],
          undefined,
          undefined,
          undefined,
          null,
          displayName
        );
      });
      setTabs((prev) => [...prev, ...created]);
      setActiveTabId(created[0].tabId);
      setFocusRequest(null);
      return created;
    },
    []
  );

  const restoreWorkspaceTabs = useCallback(
    (
      nextTabs: ImageTabSession[],
      nextActiveTabId: string | null,
      options?: { keepPreviousBlobUrls?: boolean }
    ) => {
      setTabs((prev) => {
        if (!options?.keepPreviousBlobUrls) {
          for (const old of prev) {
            revokeIfOrphanBlob(old.image.src, nextTabs);
          }
        }
        return nextTabs;
      });
      const validActive =
        nextTabs.find((t) => t.tabId === nextActiveTabId)?.tabId ??
        nextTabs[0]?.tabId ??
        null;
      setActiveTabId(validActive);
      setFocusRequest(null);
    },
    []
  );

  const switchActiveTab = useCallback((nextTabId: string) => {
    setActiveTabId((prevId) => (prevId === nextTabId ? prevId : nextTabId));
    setTabs((prev) =>
      prev.map((t) =>
        t.history.hoveredId !== null
          ? { ...t, history: { ...t.history, hoveredId: null } }
          : t
      )
    );
    setFocusRequest(null);
  }, []);

  const closeTabById = useCallback((targetTabId: string) => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.tabId === targetTabId);
      if (idx === -1) return prev;
      const closedTab = prev[idx];
      const nextTabs = prev.filter((t) => t.tabId !== targetTabId);
      revokeIfOrphanBlob(closedTab.image.src, nextTabs);

      setActiveTabId((currActiveId) => {
        if (currActiveId !== targetTabId) return currActiveId;
        if (nextTabs.length === 0) return null;
        const adjacent = nextTabs[Math.min(idx, nextTabs.length - 1)];
        return adjacent ? adjacent.tabId : null;
      });

      return nextTabs;
    });
    setFocusRequest((prev) => (prev?.tabId === targetTabId ? null : prev));
  }, []);

  const updateActiveTabHistory = useCallback(
    (updater: (h: AnnotationHistoryState) => AnnotationHistoryState) => {
      const targetId = activeTab?.tabId;
      if (!targetId) return;
      setTabs((prev) =>
        prev.map((t) =>
          t.tabId === targetId ? { ...t, history: updater(t.history) } : t
        )
      );
    },
    [activeTab?.tabId]
  );

  const handleAddAnnotation = useCallback(
    (x: number, y: number) => {
      const targetId = activeTab?.tabId;
      if (!targetId) return null;
      const annId = generateUid('ann');
      setTabs((prev) =>
        prev.map((t) =>
          t.tabId === targetId
            ? { ...t, history: addAnnotation(t.history, x, y, annId) }
            : t
        )
      );
      setFocusRequest({ tabId: targetId, annotationId: annId });
      return annId;
    },
    [activeTab?.tabId]
  );

  const handleUpdateText = useCallback(
    (id: string, text: string) => {
      updateActiveTabHistory((h) => updateAnnotationText(h, id, text));
    },
    [updateActiveTabHistory]
  );

  const handleApplyVoiceTextToTab = useCallback(
    (
      targetTabId: string,
      expectedImageSrc: string,
      annotationId: string,
      nextText: string
    ) => {
      setTabs((prev) =>
        prev.map((t) => {
          if (t.tabId !== targetTabId || t.image.src !== expectedImageSrc) {
            return t;
          }
          return {
            ...t,
            history: applyVoiceAnnotationText(t.history, annotationId, nextText),
          };
        })
      );
    },
    []
  );

  const handleSetScopeShape = useCallback(
    (id: string, scopeShape: ScopeShape | undefined) => {
      updateActiveTabHistory((h) => setAnnotationScopeShape(h, id, scopeShape));
    },
    [updateActiveTabHistory]
  );

  const handleSetScopeRect = useCallback(
    (id: string, scopeRect: ScopeRect | undefined) => {
      updateActiveTabHistory((h) => setAnnotationScopeRect(h, id, scopeRect));
    },
    [updateActiveTabHistory]
  );

  const handleSetScopeTargetMode = useCallback(
    (id: string, targetMode: ScopeTargetMode) => {
      updateActiveTabHistory((h) =>
        setAnnotationScopeTargetMode(h, id, targetMode)
      );
    },
    [updateActiveTabHistory]
  );

  const handleBeginMove = useCallback(
    (id: string) => {
      updateActiveTabHistory((h) => beginMoveAnnotation(h, id));
    },
    [updateActiveTabHistory]
  );

  const handleMovePreview = useCallback(
    (id: string, x: number, y: number) => {
      updateActiveTabHistory((h) => moveAnnotationPreview(h, id, x, y));
    },
    [updateActiveTabHistory]
  );

  const handleCommitMove = useCallback(
    (id: string) => {
      updateActiveTabHistory((h) => commitMoveAnnotation(h, id));
    },
    [updateActiveTabHistory]
  );

  const handleBeginTransformScope = useCallback(
    (id: string) => {
      updateActiveTabHistory((h) => beginTransformScope(h, id));
    },
    [updateActiveTabHistory]
  );

  const handleTransformScopePreview = useCallback(
    (id: string, nextShape: ScopeShape) => {
      updateActiveTabHistory((h) => transformScopePreview(h, id, nextShape));
    },
    [updateActiveTabHistory]
  );

  const handleCommitTransformScope = useCallback(
    (id: string) => {
      updateActiveTabHistory((h) => commitTransformScope(h, id));
    },
    [updateActiveTabHistory]
  );

  const handleSetCropRect = useCallback(
    (nextCropRect: CropRect | undefined) => {
      updateActiveTabHistory((h) => setCropRectState(h, nextCropRect));
    },
    [updateActiveTabHistory]
  );

  const handleDelete = useCallback(
    (id: string) => {
      updateActiveTabHistory((h) => deleteAnnotation(h, id));
    },
    [updateActiveTabHistory]
  );

  const handleClearAll = useCallback(() => {
    updateActiveTabHistory((h) => clearAllAnnotations(h));
    setFocusRequest(null);
  }, [updateActiveTabHistory]);

  const handleUndo = useCallback(() => {
    updateActiveTabHistory((h) => undoAnnotation(h));
    setFocusRequest(null);
  }, [updateActiveTabHistory]);

  const handleRedo = useCallback(() => {
    updateActiveTabHistory((h) => redoAnnotation(h));
    setFocusRequest(null);
  }, [updateActiveTabHistory]);

  const setActiveId = useCallback(
    (id: string | null) => {
      updateActiveTabHistory((h) => ({ ...h, activeId: id }));
    },
    [updateActiveTabHistory]
  );

  const setHoveredId = useCallback(
    (id: string | null) => {
      updateActiveTabHistory((h) => ({ ...h, hoveredId: id }));
    },
    [updateActiveTabHistory]
  );

  const updateTabViewState = useCallback(
    (targetTabId: string, patch: Partial<TabViewState>) => {
      setTabs((prev) =>
        prev.map((t) => {
          if (t.tabId !== targetTabId) return t;
          const nextView = { ...t.viewState, ...patch };
          if (
            nextView.zoomMode === t.viewState.zoomMode &&
            nextView.customScale === t.viewState.customScale &&
            nextView.scrollLeft === t.viewState.scrollLeft &&
            nextView.scrollTop === t.viewState.scrollTop
          ) {
            return t;
          }
          return { ...t, viewState: nextView };
        })
      );
    },
    []
  );

  const updateTabImage = useCallback(
    (
      targetTabId: string,
      patch: Partial<
        Pick<
          LoadedImage,
          'src' | 'blob' | 'width' | 'height' | 'logicalWidth' | 'logicalHeight'
        >
      >
    ) => {
      setTabs((prev) =>
        prev.map((t) => {
          if (t.tabId !== targetTabId) return t;
          if (
            (patch.src === undefined || patch.src === t.image.src) &&
            (patch.blob === undefined || patch.blob === t.image.blob) &&
            (patch.width === undefined || patch.width === t.image.width) &&
            (patch.height === undefined || patch.height === t.image.height) &&
            (patch.logicalWidth === undefined ||
              patch.logicalWidth === t.image.logicalWidth) &&
            (patch.logicalHeight === undefined ||
              patch.logicalHeight === t.image.logicalHeight)
          ) {
            return t;
          }
          return {
            ...t,
            image: {
              ...t.image,
              ...patch,
            },
          };
        })
      );
    },
    []
  );

  const clearFocusRequest = useCallback(() => {
    setFocusRequest(null);
  }, []);

  return {
    tabs,
    activeTab,
    activeTabId: activeTab?.tabId ?? null,
    image: activeTab?.image ?? null,
    activeDisplayName: activeTab?.displayName ?? activeTab?.image.name ?? '',
    annotations: activeTab?.history.present ?? [],
    cropRect: activeTab?.history.cropRect,
    canUndo: (activeTab?.history.past.length ?? 0) > 0,
    canRedo: (activeTab?.history.future.length ?? 0) > 0,
    activeTabHasUnsavedEdits,
    anyTabHasUnsavedEdits,
    workspaceSaveSignature,
    activeId: activeTab?.history.activeId ?? null,
    hoveredId: activeTab?.history.hoveredId ?? null,
    focusRequestId:
      focusRequest && focusRequest.tabId === activeTab?.tabId
        ? focusRequest.annotationId
        : null,
    appendImageTabs,
    restoreWorkspaceTabs,
    switchActiveTab,
    closeTabById,
    addAnnotation: handleAddAnnotation,
    updateText: handleUpdateText,
    applyVoiceTextToTab: handleApplyVoiceTextToTab,
    setScopeShape: handleSetScopeShape,
    setScopeRect: handleSetScopeRect,
    setScopeTargetMode: handleSetScopeTargetMode,
    beginMove: handleBeginMove,
    movePreview: handleMovePreview,
    commitMove: handleCommitMove,
    beginTransformScope: handleBeginTransformScope,
    transformScopePreview: handleTransformScopePreview,
    commitTransformScope: handleCommitTransformScope,
    setCropRect: handleSetCropRect,
    deleteAnnotation: handleDelete,
    clearAll: handleClearAll,
    undo: handleUndo,
    redo: handleRedo,
    setActiveId,
    setHoveredId,
    updateTabViewState,
    updateTabImage,
    clearFocusRequest,
  };
}
