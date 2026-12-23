import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  Maximize2,
  Minus,
  PanelLeftOpen,
  Plus,
  Presentation,
  RotateCcw,
  X,
} from 'lucide-react';
import type { ImageTabSession } from '../hooks/useMarkHereStore';
import type {
  Annotation,
  CropRect,
  ScopeShape,
  TabViewState,
  ToolMode,
} from '../types/annotation';
import type { ProjectType } from '../types/project';
import type { PptDocumentTabItem, PptxSlideWarning } from '../utils/pptx';
import {
  clamp,
  clamp01,
  clampScopeShapeToBounds,
  clientPointToNormalized,
  findAnnotationsAffectedByCrop,
  getCropPixelBox,
  getEffectiveScope,
  getScopePixelBoundsInOriginal,
  normalizeRectFromPoints,
  originalNormToVisible,
  snapCropRectToPixels,
  visibleNormToOriginalNorm,
  type NormalizedPoint,
  type PixelPoint,
} from '../utils/coordinates';
import { computeMarkerPlacements } from '../utils/markerLayout';
import { recognizeCircleOrEllipse } from '../utils/shapeRecognition';
import { BottomDock } from './BottomDock';

export function toCircledNumber(num: number): string {
  const circled = [
    '①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩',
    '⑪', '⑫', '⑬', '⑭', '⑮', '⑯', '⑰', '⑱', '⑲', '⑳',
  ];
  if (num >= 1 && num <= circled.length) {
    return circled[num - 1];
  }
  return `#${num}`;
}

type ResizeHandleDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export interface PptSlideStageMeta {
  fileName: string;
  aspectRatioLabel: string;
  slideNumber: number;
  totalSlides: number;
  title: string;
  warnings: PptxSlideWarning[];
  isRendering: boolean;
  onPrevSlide?: () => void;
  onNextSlide?: () => void;
  docs?: PptDocumentTabItem[];
  activeDocProjectId?: string | null;
  onSwitchDoc?: (projectId: string) => void;
  onCloseDoc?: (projectId: string) => void;
}

interface ImageWorkspaceProps {
  projectType?: ProjectType;
  pptSlideMeta?: PptSlideStageMeta;
  showLeftDrawerTrigger?: boolean;
  onOpenLeftDrawer?: () => void;
  tabs: ImageTabSession[];
  activeTab: ImageTabSession;
  toolMode: ToolMode;
  scopeTargetId: string | null;
  showAnnotations: boolean;
  canUndo: boolean;
  canRedo: boolean;
  isSavingProject: boolean;
  isProjectSaved: boolean;
  hasUnsavedProjectChanges: boolean;
  onSwitchTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onUpdateViewState: (tabId: string, patch: Partial<TabViewState>) => void;
  onSelectTool: (mode: ToolMode) => void;
  onToggleAnnotationsVisibility: () => void;
  onCancelToolMode: () => void;
  onAddAnnotation: (origX: number, origY: number) => void;
  onSelectAnnotation: (id: string | null) => void;
  onHoverAnnotation: (id: string | null) => void;
  onBeginMove: (id: string) => void;
  onMovePreview: (id: string, origX: number, origY: number) => void;
  onCommitMove: (id: string) => void;
  onCommitScopeShape: (targetId: string, shape: ScopeShape) => void;
  onBeginTransformScope: (id: string) => void;
  onTransformScopePreview: (id: string, nextShape: ScopeShape) => void;
  onCommitTransformScope: (id: string) => void;
  onStartRedrawScope: (id: string, preferredKind: ScopeShape['kind']) => void;
  onRemoveScope: (id: string) => void;
  onConfirmCrop: (nextCrop: CropRect | undefined) => void;
  onRestoreOriginalCrop: () => void;
  onNotifyCropConflict: (message: string) => void;
  onNotifyTinyRect: () => void;
  onNotifyDrawFailed: (reason: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onSaveProject: () => void;
  onRequestClear: () => void;
}

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 3;
const MIN_RECT_DRAG_PX = 6;
const MIN_RECT_NORM_SPAN = 0.004;

// Fit-scale padding reserves space for BottomDock (~60px at bottom) + breathing room
const FIT_PAD_TOP = 28;
const FIT_PAD_BOTTOM = 88;
const FIT_PAD_X = 48;

export const ImageWorkspace: React.FC<ImageWorkspaceProps> = ({
  projectType = 'image',
  pptSlideMeta,
  showLeftDrawerTrigger = false,
  onOpenLeftDrawer,
  tabs,
  activeTab,
  toolMode,
  scopeTargetId,
  showAnnotations,
  canUndo,
  canRedo,
  isSavingProject,
  isProjectSaved,
  hasUnsavedProjectChanges,
  onSwitchTab,
  onCloseTab,
  onUpdateViewState,
  onSelectTool,
  onToggleAnnotationsVisibility,
  onCancelToolMode,
  onAddAnnotation,
  onSelectAnnotation,
  onHoverAnnotation,
  onBeginMove,
  onMovePreview,
  onCommitMove,
  onCommitScopeShape,
  onBeginTransformScope,
  onTransformScopePreview,
  onCommitTransformScope,
  onStartRedrawScope,
  onRemoveScope,
  onConfirmCrop,
  onRestoreOriginalCrop,
  onNotifyCropConflict,
  onNotifyTinyRect,
  onNotifyDrawFailed,
  onUndo,
  onRedo,
  onSaveProject,
  onRequestClear,
}) => {
  const { tabId, image, history, viewState } = activeTab;
  const annotations = history.present;
  const cropRect = history.cropRect;
  const activeId = history.activeId;
  const hoveredId = history.hoveredId;

  const viewportRef = useRef<HTMLDivElement>(null);
  const imageStageRef = useRef<HTMLDivElement>(null);
  const tabItemRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const isRestoringScrollRef = useRef(false);
  const suppressNextClickRef = useRef(false);

  const [fitScale, setFitScale] = useState<number>(1);

  // In 'crop' mode we show the full uncropped source image; in all other modes we show the active cropBox
  const isCropMode = toolMode === 'crop';
  const cropBox = useMemo(
    () => getCropPixelBox(image.width, image.height, cropRect),
    [cropRect, image.height, image.width]
  );

  const stageLogicalWidth = isCropMode ? image.width : cropBox.width;
  const stageLogicalHeight = isCropMode ? image.height : cropBox.height;

  // Marker drag state
  const [draggingPinState, setDraggingPinState] = useState<{
    id: string;
    offsetX: number;
    offsetY: number;
  } | null>(null);

  // Viewport pan state in 'select' mode
  const [panState, setPanState] = useState<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startScrollLeft: number;
    startScrollTop: number;
    moved: boolean;
  } | null>(null);
  const [warningPopoverOpen, setWarningPopoverOpen] = useState(false);
  const warningPopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setWarningPopoverOpen(false);
  }, [tabId]);

  useEffect(() => {
    if (!warningPopoverOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        warningPopoverRef.current &&
        !warningPopoverRef.current.contains(e.target as Node)
      ) {
        setWarningPopoverOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWarningPopoverOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [warningPopoverOpen]);

  // Rect scope draft state in 'rect' mode (coordinates normalized to visible stage [0,1])
  const [rectDraftState, setRectDraftState] = useState<{
    targetId: string;
    pointerId: number;
    startVisNorm: NormalizedPoint;
    currentVisNorm: NormalizedPoint;
    startClientX: number;
    startClientY: number;
    maxDxPx: number;
    maxDyPx: number;
  } | null>(null);

  // Freehand smart-draw draft state in 'draw' mode
  const [drawDraftState, setDrawDraftState] = useState<{
    targetId: string;
    pointerId: number;
    displayPoints: PixelPoint[];
    origPixelPoints: PixelPoint[];
  } | null>(null);

  // Interactive scope move / resize state in 'select' mode
  const [scopeTransformState, setScopeTransformState] = useState<{
    annotationId: string;
    pointerId: number;
    action: 'move' | 'resize';
    handle?: ResizeHandleDir;
    startClientX: number;
    startClientY: number;
    initialShape: ScopeShape;
    moved: boolean;
  } | null>(null);

  // Crop draft state in 'crop' mode (normalized to full original image [0,1])
  const [cropDraft, setCropDraft] = useState<CropRect>(
    () => cropRect ?? { x: 0, y: 0, width: 1, height: 1 }
  );
  const [cropGestureState, setCropGestureState] = useState<{
    pointerId: number;
    action: 'draw_new' | 'move' | 'resize';
    handle?: ResizeHandleDir;
    startOrigNorm: NormalizedPoint;
    initialCrop: CropRect;
  } | null>(null);

  // Sync cropDraft whenever entering 'crop' mode or switching tabs
  useEffect(() => {
    if (isCropMode) {
      setCropDraft(cropRect ?? { x: 0, y: 0, width: 1, height: 1 });
      setCropGestureState(null);
    } else {
      setCropGestureState(null);
    }
  }, [isCropMode, tabId, cropRect]);

  const computeFitScale = useCallback(() => {
    const el = viewportRef.current;
    if (!el || stageLogicalWidth <= 0 || stageLogicalHeight <= 0) return;
    const topReserve = isCropMode ? FIT_PAD_TOP + 36 : FIT_PAD_TOP;
    const availW = Math.max(120, el.clientWidth - FIT_PAD_X);
    const availH = Math.max(120, el.clientHeight - topReserve - FIT_PAD_BOTTOM);
    const nextFit = Math.min(
      1,
      availW / stageLogicalWidth,
      availH / stageLogicalHeight
    );
    setFitScale(nextFit);
  }, [isCropMode, stageLogicalHeight, stageLogicalWidth]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    computeFitScale();
    const observer = new ResizeObserver(() => {
      computeFitScale();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [computeFitScale]);

  // Cancel all transient drafts on tab switch
  useEffect(() => {
    setRectDraftState(null);
    setDrawDraftState(null);
    setDraggingPinState(null);
    setScopeTransformState(null);
    setPanState(null);
    setCropGestureState(null);
  }, [tabId]);

  // Cancel tool-specific drafts when toolMode changes (e.g. via Esc or clicking another dock tool)
  useEffect(() => {
    if (toolMode !== 'rect') setRectDraftState(null);
    if (toolMode !== 'draw') setDrawDraftState(null);
    if (toolMode !== 'select') setScopeTransformState(null);
    if (toolMode !== 'crop') setCropGestureState(null);
  }, [toolMode]);

  // Keep active tab pill visible
  useEffect(() => {
    const tabEl = tabItemRefs.current[tabId];
    if (tabEl) {
      tabEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [tabId, tabs.length]);

  const effectiveScale = isCropMode
    ? fitScale
    : viewState.zoomMode === 'fit'
      ? fitScale
      : viewState.customScale;

  const displayWidth = Math.max(1, Math.round(stageLogicalWidth * effectiveScale));
  const displayHeight = Math.max(1, Math.round(stageLogicalHeight * effectiveScale));

  const scaleX = displayWidth / Math.max(1, stageLogicalWidth);
  const scaleY = displayHeight / Math.max(1, stageLogicalHeight);

  // Restore saved scroll/pan position after tab switch
  const latestInitialScrollRef = useRef({
    left: viewState.scrollLeft,
    top: viewState.scrollTop,
  });
  latestInitialScrollRef.current = {
    left: viewState.scrollLeft,
    top: viewState.scrollTop,
  };

  // Continuously track the live non-crop viewport (zoom + scroll) BEFORE entering 'crop' mode,
  // because React shrinks the stage to fitScale before useLayoutEffect runs (which clamps el.scrollLeft/Top to 0).
  const lastLiveViewRef = useRef<{
    tabId: string;
    scrollLeft: number;
    scrollTop: number;
    zoomMode: TabViewState['zoomMode'];
    customScale: number;
    cropSignature: string;
  } | null>(null);

  const preCropScrollRef = useRef<{
    tabId: string;
    scrollLeft: number;
    scrollTop: number;
    zoomMode: TabViewState['zoomMode'];
    customScale: number;
    cropSignature: string;
  } | null>(null);
  const wasCropModeRef = useRef(false);
  const cropSignature = cropRect
    ? `${cropRect.x}:${cropRect.y}:${cropRect.width}:${cropRect.height}`
    : 'none';

  useEffect(() => {
    if (isCropMode || isRestoringScrollRef.current) return;
    const el = viewportRef.current;
    lastLiveViewRef.current = {
      tabId,
      scrollLeft: el ? el.scrollLeft : viewState.scrollLeft,
      scrollTop: el ? el.scrollTop : viewState.scrollTop,
      zoomMode: viewState.zoomMode,
      customScale: viewState.customScale,
      cropSignature,
    };
  }, [
    cropSignature,
    isCropMode,
    tabId,
    viewState.customScale,
    viewState.scrollLeft,
    viewState.scrollTop,
    viewState.zoomMode,
  ]);

  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    if (isCropMode && !wasCropModeRef.current) {
      // Entering crop mode: use the live snapshot captured BEFORE the stage shrank to fitScale
      const live = lastLiveViewRef.current;
      preCropScrollRef.current =
        live && live.tabId === tabId
          ? { ...live }
          : {
              tabId,
              scrollLeft: viewState.scrollLeft,
              scrollTop: viewState.scrollTop,
              zoomMode: viewState.zoomMode,
              customScale: viewState.customScale,
              cropSignature,
            };
    } else if (!isCropMode && wasCropModeRef.current) {
      // Exiting crop mode: if cancelled on same tab (crop unchanged), restore exact pre-crop zoom & scroll
      const saved = preCropScrollRef.current;
      preCropScrollRef.current = null;
      if (
        saved &&
        saved.tabId === tabId &&
        saved.cropSignature === cropSignature
      ) {
        isRestoringScrollRef.current = true;
        onUpdateViewState(tabId, {
          zoomMode: saved.zoomMode,
          customScale: saved.customScale,
          scrollLeft: saved.scrollLeft,
          scrollTop: saved.scrollTop,
        });
        el.scrollLeft = saved.scrollLeft;
        el.scrollTop = saved.scrollTop;
        let raf2 = 0;
        const raf1 = window.requestAnimationFrame(() => {
          if (viewportRef.current) {
            viewportRef.current.scrollLeft = saved.scrollLeft;
            viewportRef.current.scrollTop = saved.scrollTop;
          }
          raf2 = window.requestAnimationFrame(() => {
            if (viewportRef.current) {
              viewportRef.current.scrollLeft = saved.scrollLeft;
              viewportRef.current.scrollTop = saved.scrollTop;
            }
            isRestoringScrollRef.current = false;
          });
        });
        wasCropModeRef.current = isCropMode;
        return () => {
          window.cancelAnimationFrame(raf1);
          if (raf2) window.cancelAnimationFrame(raf2);
          isRestoringScrollRef.current = false;
        };
      }
    }

    wasCropModeRef.current = isCropMode;
  }, [
    cropSignature,
    isCropMode,
    onUpdateViewState,
    tabId,
    viewState.customScale,
    viewState.scrollLeft,
    viewState.scrollTop,
    viewState.zoomMode,
  ]);

  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    isRestoringScrollRef.current = true;
    el.scrollLeft = latestInitialScrollRef.current.left;
    el.scrollTop = latestInitialScrollRef.current.top;
    const raf = window.requestAnimationFrame(() => {
      isRestoringScrollRef.current = false;
    });
    return () => {
      window.cancelAnimationFrame(raf);
      isRestoringScrollRef.current = false;
    };
  }, [tabId]);

  const handleViewportScroll = () => {
    if (isRestoringScrollRef.current || isCropMode) return;
    const el = viewportRef.current;
    if (!el) return;
    lastLiveViewRef.current = {
      tabId,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
      zoomMode: viewState.zoomMode,
      customScale: viewState.customScale,
      cropSignature,
    };
    onUpdateViewState(tabId, {
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
    });
  };

  const adjustZoom = useCallback(
    (delta: number) => {
      const next = Math.min(
        MAX_ZOOM,
        Math.max(MIN_ZOOM, Number((effectiveScale + delta).toFixed(2)))
      );
      onUpdateViewState(tabId, {
        zoomMode: 'custom',
        customScale: next,
      });
    },
    [effectiveScale, onUpdateViewState, tabId]
  );

  // Support Ctrl/Cmd + Wheel pinch-zoom
  const handleViewportWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (isCropMode) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const step = e.deltaY < 0 ? 0.1 : -0.1;
      adjustZoom(step);
    }
  };

  const shortDisplaySide = Math.min(displayWidth, displayHeight);
  const uiBadgeRadius = shortDisplaySide < 120 ? 11 : 14;
  const uiStrokeWidth = 2;

  // Map annotation anchor points into current stage [0..1] space for non-occluding badge layout
  const activeStageCrop = isCropMode ? undefined : cropRect;
  const stagePoints = useMemo(
    () =>
      annotations.map((ann) => {
        const vis = originalNormToVisible(
          ann.x,
          ann.y,
          image.width,
          image.height,
          activeStageCrop
        );
        return {
          id: ann.id,
          x: vis.normX,
          y: vis.normY,
        };
      }),
    [activeStageCrop, annotations, image.height, image.width]
  );

  const placements = useMemo(
    () =>
      computeMarkerPlacements(
        stagePoints,
        displayWidth,
        displayHeight,
        uiBadgeRadius,
        uiStrokeWidth
      ),
    [displayHeight, displayWidth, stagePoints, uiBadgeRadius]
  );

  const scopeTargetIndex = useMemo(
    () =>
      scopeTargetId
        ? annotations.findIndex((item) => item.id === scopeTargetId)
        : -1,
    [annotations, scopeTargetId]
  );
  const scopeTargetNumber = scopeTargetIndex >= 0 ? scopeTargetIndex + 1 : null;

  // Evaluate crop conflicts in real time while in 'crop' mode
  const cropDraftPixelBox = useMemo(
    () => getCropPixelBox(image.width, image.height, cropDraft),
    [cropDraft, image.height, image.width]
  );

  const cropConflicts = useMemo(
    () =>
      isCropMode
        ? findAnnotationsAffectedByCrop(
            annotations,
            cropDraft,
            image.width,
            image.height
          )
        : [],
    [annotations, cropDraft, image.height, image.width, isCropMode]
  );

  const affectedNumberSet = useMemo(
    () => new Set(cropConflicts.map((c) => c.number)),
    [cropConflicts]
  );

  const handleConfirmCropClick = useCallback(() => {
    if (cropConflicts.length > 0) {
      const detail = cropConflicts
        .map((c) => {
          const tag = toCircledNumber(c.number);
          if (c.reason === 'both') return `${tag}（定位点与关联范围均超出裁剪区）`;
          if (c.reason === 'anchor') return `${tag}（定位点被排除在裁剪区外）`;
          return `${tag}（关联范围被裁剪区截断）`;
        })
        .join('、');
      onNotifyCropConflict(
        `无法直接确认裁剪，受影响批注：${detail}。请调整裁剪选区以完整保留已有批注，或点击取消。`
      );
      return;
    }
    const snapped = snapCropRectToPixels(cropDraft, image.width, image.height);
    onConfirmCrop(snapped);
  }, [cropConflicts, cropDraft, image.height, image.width, onConfirmCrop, onNotifyCropConflict]);

  // Allow Enter to confirm crop when in 'crop' mode
  useEffect(() => {
    if (!isCropMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        handleConfirmCropClick();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleConfirmCropClick, isCropMode]);

  const armSuppressClick = () => {
    suppressNextClickRef.current = true;
    window.setTimeout(() => {
      suppressNextClickRef.current = false;
    }, 80);
  };

  // ============================================================================
  // 1. Viewport Drag-to-Pan in 'select' mode
  // ============================================================================
  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (toolMode !== 'select' || e.button !== 0) return;
    const vp = viewportRef.current;
    if (!vp) return;
    const vpRect = vp.getBoundingClientRect();
    if (
      e.clientX > vpRect.left + vp.clientWidth ||
      e.clientY > vpRect.top + vp.clientHeight
    ) {
      return;
    }

    vp.setPointerCapture(e.pointerId);
    setPanState({
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startScrollLeft: vp.scrollLeft,
      startScrollTop: vp.scrollTop,
      moved: false,
    });
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panState || e.pointerId !== panState.pointerId) return;
    const vp = viewportRef.current;
    if (!vp) return;
    const dx = e.clientX - panState.startClientX;
    const dy = e.clientY - panState.startClientY;
    if (!panState.moved && Math.hypot(dx, dy) > 3) {
      setPanState((prev) => (prev ? { ...prev, moved: true } : null));
    }
    vp.scrollLeft = Math.max(0, panState.startScrollLeft - dx);
    vp.scrollTop = Math.max(0, panState.startScrollTop - dy);
    onUpdateViewState(tabId, {
      scrollLeft: vp.scrollLeft,
      scrollTop: vp.scrollTop,
    });
  };

  const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panState || e.pointerId !== panState.pointerId) return;
    const vp = viewportRef.current;
    if (vp && vp.hasPointerCapture(e.pointerId)) {
      vp.releasePointerCapture(e.pointerId);
    }
    const didMove = panState.moved;
    setPanState(null);
    if (didMove) {
      armSuppressClick();
    }
  };

  // ============================================================================
  // 2. Stage Pointer Gestures: 'rect' | 'draw' | 'crop' |ScopeTransform
  // ============================================================================
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const stage = imageStageRef.current;
    if (!stage) return;

    if (toolMode === 'rect' && scopeTargetId) {
      e.preventDefault();
      e.stopPropagation();
      stage.setPointerCapture(e.pointerId);
      const rect = stage.getBoundingClientRect();
      const startVisNorm = clientPointToNormalized(e.clientX, e.clientY, rect);
      setRectDraftState({
        targetId: scopeTargetId,
        pointerId: e.pointerId,
        startVisNorm,
        currentVisNorm: startVisNorm,
        startClientX: e.clientX,
        startClientY: e.clientY,
        maxDxPx: 0,
        maxDyPx: 0,
      });
      return;
    }

    if (toolMode === 'draw' && scopeTargetId) {
      e.preventDefault();
      e.stopPropagation();
      stage.setPointerCapture(e.pointerId);
      const rect = stage.getBoundingClientRect();
      const visNorm = clientPointToNormalized(e.clientX, e.clientY, rect);
      const dispPt: PixelPoint = {
        x: visNorm.x * displayWidth,
        y: visNorm.y * displayHeight,
      };
      const origPt: PixelPoint = {
        x: cropBox.x + visNorm.x * cropBox.width,
        y: cropBox.y + visNorm.y * cropBox.height,
      };
      setDrawDraftState({
        targetId: scopeTargetId,
        pointerId: e.pointerId,
        displayPoints: [dispPt],
        origPixelPoints: [origPt],
      });
      return;
    }

    if (toolMode === 'crop') {
      e.preventDefault();
      e.stopPropagation();
      stage.setPointerCapture(e.pointerId);
      const rect = stage.getBoundingClientRect();
      const origNorm = clientPointToNormalized(e.clientX, e.clientY, rect);

      const isFullSelection =
        cropDraft.x <= 0.001 &&
        cropDraft.y <= 0.001 &&
        cropDraft.width >= 0.998 &&
        cropDraft.height >= 0.998;
      const insideExisting =
        !isFullSelection &&
        origNorm.x >= cropDraft.x &&
        origNorm.x <= cropDraft.x + cropDraft.width &&
        origNorm.y >= cropDraft.y &&
        origNorm.y <= cropDraft.y + cropDraft.height;

      setCropGestureState({
        pointerId: e.pointerId,
        action: insideExisting ? 'move' : 'draw_new',
        startOrigNorm: origNorm,
        initialCrop: { ...cropDraft },
      });
    }
  };

  const beginCropHandleResize = (
    e: React.PointerEvent<HTMLElement>,
    handle: ResizeHandleDir
  ) => {
    if (toolMode !== 'crop' || e.button !== 0) return;
    const stage = imageStageRef.current;
    if (!stage) return;
    e.preventDefault();
    e.stopPropagation();
    stage.setPointerCapture(e.pointerId);
    const rect = stage.getBoundingClientRect();
    const origNorm = clientPointToNormalized(e.clientX, e.clientY, rect);
    setCropGestureState({
      pointerId: e.pointerId,
      action: 'resize',
      handle,
      startOrigNorm: origNorm,
      initialCrop: { ...cropDraft },
    });
  };

  const computeNextScopeFromTransform = (
    txState: NonNullable<typeof scopeTransformState>,
    clientX: number,
    clientY: number
  ): ScopeShape => {
    const dxOrigPx = (clientX - txState.startClientX) / scaleX;
    const dyOrigPx = (clientY - txState.startClientY) / scaleY;
    const origW = image.width;
    const origH = image.height;
    const init = txState.initialShape;

    if (txState.action === 'move') {
      if (init.kind === 'rect') {
        return clampScopeShapeToBounds(
          {
            kind: 'rect',
            x: init.x + dxOrigPx / origW,
            y: init.y + dyOrigPx / origH,
            width: init.width,
            height: init.height,
          },
          origW,
          origH,
          cropRect
        );
      }
      if (init.kind === 'circle') {
        return clampScopeShapeToBounds(
          {
            kind: 'circle',
            cx: init.cx + dxOrigPx / origW,
            cy: init.cy + dyOrigPx / origH,
            radiusPx: init.radiusPx,
          },
          origW,
          origH,
          cropRect
        );
      }
      return clampScopeShapeToBounds(
        {
          kind: 'ellipse',
          cx: init.cx + dxOrigPx / origW,
          cy: init.cy + dyOrigPx / origH,
          rxPx: init.rxPx,
          ryPx: init.ryPx,
          rotationDeg: init.rotationDeg,
        },
        origW,
        origH,
        cropRect
      );
    }

    // Resize handle drag
    const stage = imageStageRef.current;
    const stageRect = stage?.getBoundingClientRect();
    const pointerVisNorm = stageRect
      ? clientPointToNormalized(clientX, clientY, stageRect)
      : { x: 0.5, y: 0.5 };
    const pointerOrigPxX = cropBox.x + pointerVisNorm.x * cropBox.width;
    const pointerOrigPxY = cropBox.y + pointerVisNorm.y * cropBox.height;

    const dir = txState.handle ?? 'se';

    if (init.kind === 'rect') {
      let x1 = init.x * origW;
      let y1 = init.y * origH;
      let x2 = (init.x + init.width) * origW;
      let y2 = (init.y + init.height) * origH;
      const minSpan = 10;

      if (dir.includes('w')) x1 = clamp(x1 + dxOrigPx, cropBox.x, x2 - minSpan);
      if (dir.includes('e'))
        x2 = clamp(x2 + dxOrigPx, x1 + minSpan, cropBox.x + cropBox.width);
      if (dir.includes('n')) y1 = clamp(y1 + dyOrigPx, cropBox.y, y2 - minSpan);
      if (dir.includes('s'))
        y2 = clamp(y2 + dyOrigPx, y1 + minSpan, cropBox.y + cropBox.height);

      return clampScopeShapeToBounds(
        {
          kind: 'rect',
          x: x1 / origW,
          y: y1 / origH,
          width: (x2 - x1) / origW,
          height: (y2 - y1) / origH,
        },
        origW,
        origH,
        cropRect
      );
    }

    if (init.kind === 'circle') {
      const cxPx = init.cx * origW;
      const cyPx = init.cy * origH;
      const nextR = Math.max(
        6,
        Math.hypot(pointerOrigPxX - cxPx, pointerOrigPxY - cyPx)
      );
      return clampScopeShapeToBounds(
        {
          kind: 'circle',
          cx: init.cx,
          cy: init.cy,
          radiusPx: Math.round(nextR * 10) / 10,
        },
        origW,
        origH,
        cropRect
      );
    }

    // Tilted ellipse resize along rotated principal axes
    const cxPx = init.cx * origW;
    const cyPx = init.cy * origH;
    const rad = (init.rotationDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const relX = pointerOrigPxX - cxPx;
    const relY = pointerOrigPxY - cyPx;

    let nextRx = init.rxPx;
    let nextRy = init.ryPx;
    if (dir === 'e' || dir === 'w') {
      nextRx = Math.max(6, Math.abs(relX * cos + relY * sin));
    } else {
      nextRy = Math.max(5, Math.abs(-relX * sin + relY * cos));
    }

    // Keep live handle orientation stable during active drag; clamp center inside bounds
    const halfW = Math.hypot(nextRx * cos, nextRy * sin);
    const halfH = Math.hypot(nextRx * sin, nextRy * cos);
    const minX = cropBox.x;
    const maxX = cropBox.x + cropBox.width;
    const minY = cropBox.y;
    const maxY = cropBox.y + cropBox.height;
    const shrink = Math.min(
      1,
      Math.max(4, cropBox.width / 2 - 1) / Math.max(1, halfW),
      Math.max(4, cropBox.height / 2 - 1) / Math.max(1, halfH)
    );
    const sRx = nextRx * shrink;
    const sRy = nextRy * shrink;
    const sHalfW = halfW * shrink;
    const sHalfH = halfH * shrink;
    const clampedCx = clamp(cxPx, minX + sHalfW, maxX - sHalfW);
    const clampedCy = clamp(cyPx, minY + sHalfH, maxY - sHalfH);

    return {
      kind: 'ellipse',
      cx: clampedCx / origW,
      cy: clampedCy / origH,
      rxPx: Math.round(sRx * 10) / 10,
      ryPx: Math.round(sRy * 10) / 10,
      rotationDeg: init.rotationDeg,
    };
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const stage = imageStageRef.current;
    if (!stage) return;

    if (scopeTransformState && e.pointerId === scopeTransformState.pointerId) {
      e.preventDefault();
      e.stopPropagation();
      const dist = Math.hypot(
        e.clientX - scopeTransformState.startClientX,
        e.clientY - scopeTransformState.startClientY
      );
      if (!scopeTransformState.moved && dist > 2) {
        setScopeTransformState((prev) => (prev ? { ...prev, moved: true } : null));
      }
      const nextShape = computeNextScopeFromTransform(
        scopeTransformState,
        e.clientX,
        e.clientY
      );
      onTransformScopePreview(scopeTransformState.annotationId, nextShape);
      return;
    }

    if (rectDraftState && e.pointerId === rectDraftState.pointerId) {
      e.preventDefault();
      const rect = stage.getBoundingClientRect();
      const currentVisNorm = clientPointToNormalized(e.clientX, e.clientY, rect);
      setRectDraftState((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          currentVisNorm,
          maxDxPx: Math.max(prev.maxDxPx, Math.abs(e.clientX - prev.startClientX)),
          maxDyPx: Math.max(prev.maxDyPx, Math.abs(e.clientY - prev.startClientY)),
        };
      });
      return;
    }

    if (drawDraftState && e.pointerId === drawDraftState.pointerId) {
      e.preventDefault();
      const rect = stage.getBoundingClientRect();
      const visNorm = clientPointToNormalized(e.clientX, e.clientY, rect);
      const dispPt: PixelPoint = {
        x: visNorm.x * displayWidth,
        y: visNorm.y * displayHeight,
      };
      const origPt: PixelPoint = {
        x: cropBox.x + visNorm.x * cropBox.width,
        y: cropBox.y + visNorm.y * cropBox.height,
      };
      setDrawDraftState((prev) => {
        if (!prev) return null;
        const last = prev.displayPoints[prev.displayPoints.length - 1];
        if (last && Math.hypot(dispPt.x - last.x, dispPt.y - last.y) < 1.5) {
          return prev;
        }
        return {
          ...prev,
          displayPoints: [...prev.displayPoints, dispPt],
          origPixelPoints: [...prev.origPixelPoints, origPt],
        };
      });
      return;
    }

    if (cropGestureState && e.pointerId === cropGestureState.pointerId) {
      e.preventDefault();
      const rect = stage.getBoundingClientRect();
      const currNorm = clientPointToNormalized(e.clientX, e.clientY, rect);
      const minW = Math.min(0.25, 24 / Math.max(1, image.width));
      const minH = Math.min(0.25, 24 / Math.max(1, image.height));

      if (cropGestureState.action === 'draw_new') {
        const raw = normalizeRectFromPoints(cropGestureState.startOrigNorm, currNorm);
        if (raw.width >= minW * 0.5 && raw.height >= minH * 0.5) {
          setCropDraft({
            x: raw.x,
            y: raw.y,
            width: Math.max(minW, Math.min(1 - raw.x, raw.width)),
            height: Math.max(minH, Math.min(1 - raw.y, raw.height)),
          });
        }
        return;
      }

      if (cropGestureState.action === 'move') {
        const dx = currNorm.x - cropGestureState.startOrigNorm.x;
        const dy = currNorm.y - cropGestureState.startOrigNorm.y;
        const init = cropGestureState.initialCrop;
        const nx = clamp(init.x + dx, 0, 1 - init.width);
        const ny = clamp(init.y + dy, 0, 1 - init.height);
        setCropDraft({
          x: nx,
          y: ny,
          width: init.width,
          height: init.height,
        });
        return;
      }

      // resize handle
      const init = cropGestureState.initialCrop;
      const dx = currNorm.x - cropGestureState.startOrigNorm.x;
      const dy = currNorm.y - cropGestureState.startOrigNorm.y;
      const dir = cropGestureState.handle ?? 'se';
      let x1 = init.x;
      let y1 = init.y;
      let x2 = init.x + init.width;
      let y2 = init.y + init.height;

      if (dir.includes('w')) x1 = clamp(x1 + dx, 0, x2 - minW);
      if (dir.includes('e')) x2 = clamp(x2 + dx, x1 + minW, 1);
      if (dir.includes('n')) y1 = clamp(y1 + dy, 0, y2 - minH);
      if (dir.includes('s')) y2 = clamp(y2 + dy, y1 + minH, 1);

      setCropDraft({
        x: x1,
        y: y1,
        width: x2 - x1,
        height: y2 - y1,
      });
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const stage = imageStageRef.current;

    if (scopeTransformState && e.pointerId === scopeTransformState.pointerId) {
      if (stage && stage.hasPointerCapture(e.pointerId)) {
        stage.releasePointerCapture(e.pointerId);
      }
      armSuppressClick();
      const finished = scopeTransformState;
      setScopeTransformState(null);
      if (finished.moved) {
        const finalCanonical = clampScopeShapeToBounds(
          computeNextScopeFromTransform(finished, e.clientX, e.clientY),
          image.width,
          image.height,
          cropRect
        );
        onTransformScopePreview(finished.annotationId, finalCanonical);
      }
      onCommitTransformScope(finished.annotationId);
      return;
    }

    if (rectDraftState && e.pointerId === rectDraftState.pointerId) {
      if (stage && stage.hasPointerCapture(e.pointerId)) {
        stage.releasePointerCapture(e.pointerId);
      }
      armSuppressClick();

      const stageRect = stage?.getBoundingClientRect();
      const endVisNorm = stageRect
        ? clientPointToNormalized(e.clientX, e.clientY, stageRect)
        : rectDraftState.currentVisNorm;

      const visRect = normalizeRectFromPoints(
        rectDraftState.startVisNorm,
        endVisNorm
      );
      const finalDxPx = Math.max(
        rectDraftState.maxDxPx,
        Math.abs(e.clientX - rectDraftState.startClientX)
      );
      const finalDyPx = Math.max(
        rectDraftState.maxDyPx,
        Math.abs(e.clientY - rectDraftState.startClientY)
      );

      const targetId = rectDraftState.targetId;
      setRectDraftState(null);

      const isLargeEnough =
        finalDxPx >= MIN_RECT_DRAG_PX &&
        finalDyPx >= MIN_RECT_DRAG_PX &&
        visRect.width >= MIN_RECT_NORM_SPAN &&
        visRect.height >= MIN_RECT_NORM_SPAN;

      if (!isLargeEnough) {
        onNotifyTinyRect();
        return;
      }

      // Map visible stage [0,1] rect back to full original image [0,1]
      const origTopLeft = visibleNormToOriginalNorm(
        visRect.x,
        visRect.y,
        image.width,
        image.height,
        cropRect
      );
      const origBottomRight = visibleNormToOriginalNorm(
        visRect.x + visRect.width,
        visRect.y + visRect.height,
        image.width,
        image.height,
        cropRect
      );
      const origRect = normalizeRectFromPoints(origTopLeft, origBottomRight);
      onCommitScopeShape(targetId, { kind: 'rect', ...origRect });
      return;
    }

    if (drawDraftState && e.pointerId === drawDraftState.pointerId) {
      if (stage && stage.hasPointerCapture(e.pointerId)) {
        stage.releasePointerCapture(e.pointerId);
      }
      armSuppressClick();

      const targetId = drawDraftState.targetId;
      const pts = drawDraftState.origPixelPoints;
      setDrawDraftState(null);

      const recognized = recognizeCircleOrEllipse(
        pts,
        image.width,
        image.height,
        cropRect
      );
      if (!recognized.ok) {
        onNotifyDrawFailed(recognized.reason);
        return;
      }

      onCommitScopeShape(targetId, recognized.shape);
      return;
    }

    if (cropGestureState && e.pointerId === cropGestureState.pointerId) {
      if (stage && stage.hasPointerCapture(e.pointerId)) {
        stage.releasePointerCapture(e.pointerId);
      }
      armSuppressClick();
      setCropGestureState(null);
    }
  };

  const handleStagePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const stage = imageStageRef.current;
    if (stage && stage.hasPointerCapture(e.pointerId)) {
      stage.releasePointerCapture(e.pointerId);
    }
    armSuppressClick();

    if (scopeTransformState && e.pointerId === scopeTransformState.pointerId) {
      // Revert live preview back to initialShape and drop dragStartSnapshot cleanly
      onTransformScopePreview(
        scopeTransformState.annotationId,
        scopeTransformState.initialShape
      );
      onCommitTransformScope(scopeTransformState.annotationId);
      setScopeTransformState(null);
    }
    if (rectDraftState && e.pointerId === rectDraftState.pointerId) {
      setRectDraftState(null);
    }
    if (drawDraftState && e.pointerId === drawDraftState.pointerId) {
      setDrawDraftState(null);
    }
    if (cropGestureState && e.pointerId === cropGestureState.pointerId) {
      setCropDraft(cropGestureState.initialCrop);
      setCropGestureState(null);
    }
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      e.stopPropagation();
      return;
    }
    if (e.button !== 0 || draggingPinState || rectDraftState || drawDraftState || scopeTransformState) {
      return;
    }
    // In 'select' mode, clicking blank image space does NOT add a point; it clears active selection
    if (toolMode === 'select') {
      if (activeId !== null) {
        onSelectAnnotation(null);
      }
      return;
    }
    // ONLY 'point' (批注) mode adds a new numbered marker
    if (toolMode !== 'point') {
      return;
    }
    const stage = imageStageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const visNorm = clientPointToNormalized(e.clientX, e.clientY, rect);
    const origNorm = visibleNormToOriginalNorm(
      visNorm.x,
      visNorm.y,
      image.width,
      image.height,
      cropRect
    );
    onAddAnnotation(origNorm.x, origNorm.y);
  };

  // ============================================================================
  // 3. Scope Move & Resize Initiation in 'select' mode
  // ============================================================================
  const beginScopeMoveOrResize = (
    e: React.PointerEvent<Element>,
    ann: Annotation,
    scope: ScopeShape,
    action: 'move' | 'resize',
    handle?: ResizeHandleDir
  ) => {
    if (toolMode !== 'select' || e.button !== 0) return;
    const stage = imageStageRef.current;
    if (!stage) return;
    e.preventDefault();
    e.stopPropagation();
    stage.setPointerCapture(e.pointerId);
    onSelectAnnotation(ann.id);
    onBeginTransformScope(ann.id);
    setScopeTransformState({
      annotationId: ann.id,
      pointerId: e.pointerId,
      action,
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      initialShape: { ...scope },
      moved: false,
    });
  };

  // ============================================================================
  // 4. Numbered Pin Dragging (moves true anchor in original-image coordinates)
  // ============================================================================
  const handlePinPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    ann: Annotation
  ) => {
    if (toolMode === 'rect' || toolMode === 'draw' || toolMode === 'crop') return;
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    const stage = imageStageRef.current;
    if (!stage) return;

    const stageRect = stage.getBoundingClientRect();
    const vis = originalNormToVisible(
      ann.x,
      ann.y,
      image.width,
      image.height,
      cropRect
    );
    const targetScreenX = stageRect.left + vis.normX * stageRect.width;
    const targetScreenY = stageRect.top + vis.normY * stageRect.height;

    e.currentTarget.setPointerCapture(e.pointerId);
    onSelectAnnotation(ann.id);
    onBeginMove(ann.id);
    setDraggingPinState({
      id: ann.id,
      offsetX: e.clientX - targetScreenX,
      offsetY: e.clientY - targetScreenY,
    });
  };

  const handlePinPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!draggingPinState) return;
    e.stopPropagation();
    const stage = imageStageRef.current;
    if (!stage) return;

    const rect = stage.getBoundingClientRect();
    const visNorm = clientPointToNormalized(
      e.clientX - draggingPinState.offsetX,
      e.clientY - draggingPinState.offsetY,
      rect
    );
    const origNorm = visibleNormToOriginalNorm(
      visNorm.x,
      visNorm.y,
      image.width,
      image.height,
      cropRect
    );
    onMovePreview(draggingPinState.id, origNorm.x, origNorm.y);
  };

  const handlePinPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!draggingPinState) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    armSuppressClick();
    const finishedId = draggingPinState.id;
    setDraggingPinState(null);
    onCommitMove(finishedId);
  };

  // ============================================================================
  // 5. Render Helpers for Scope Shapes, Handles, and Crop Frame
  // ============================================================================
  const badgeDiameter = uiBadgeRadius * 2;
  const draftVisRect = rectDraftState
    ? normalizeRectFromPoints(
        rectDraftState.startVisNorm,
        rectDraftState.currentVisNorm
      )
    : null;

  const originOffsetX = isCropMode ? 0 : cropBox.x;
  const originOffsetY = isCropMode ? 0 : cropBox.y;

  const getScopeDisplayGeometry = (shape: ScopeShape) => {
    if (shape.kind === 'rect') {
      const rx = (shape.x * image.width - originOffsetX) * scaleX;
      const ry = (shape.y * image.height - originOffsetY) * scaleY;
      const rw = shape.width * image.width * scaleX;
      const rh = shape.height * image.height * scaleY;
      const handles: Array<{ dir: ResizeHandleDir; x: number; y: number; cursor: string }> = [
        { dir: 'nw', x: rx, y: ry, cursor: 'cursor-nwse-resize' },
        { dir: 'n', x: rx + rw / 2, y: ry, cursor: 'cursor-ns-resize' },
        { dir: 'ne', x: rx + rw, y: ry, cursor: 'cursor-nesw-resize' },
        { dir: 'e', x: rx + rw, y: ry + rh / 2, cursor: 'cursor-ew-resize' },
        { dir: 'se', x: rx + rw, y: ry + rh, cursor: 'cursor-nwse-resize' },
        { dir: 's', x: rx + rw / 2, y: ry + rh, cursor: 'cursor-ns-resize' },
        { dir: 'sw', x: rx, y: ry + rh, cursor: 'cursor-nesw-resize' },
        { dir: 'w', x: rx, y: ry + rh / 2, cursor: 'cursor-ew-resize' },
      ];
      return {
        kind: 'rect' as const,
        rx,
        ry,
        rw,
        rh,
        tagAnchorX: rx,
        tagAnchorY: ry,
        actionAnchorX: rx + rw,
        actionAnchorY: ry,
        handles,
      };
    }

    if (shape.kind === 'circle') {
      const cx = (shape.cx * image.width - originOffsetX) * scaleX;
      const cy = (shape.cy * image.height - originOffsetY) * scaleY;
      const r = shape.radiusPx * ((scaleX + scaleY) / 2);
      const handles: Array<{ dir: ResizeHandleDir; x: number; y: number; cursor: string }> = [
        { dir: 'n', x: cx, y: cy - r, cursor: 'cursor-ns-resize' },
        { dir: 'e', x: cx + r, y: cy, cursor: 'cursor-ew-resize' },
        { dir: 's', x: cx, y: cy + r, cursor: 'cursor-ns-resize' },
        { dir: 'w', x: cx - r, y: cy, cursor: 'cursor-ew-resize' },
      ];
      return {
        kind: 'circle' as const,
        cx,
        cy,
        r,
        tagAnchorX: cx - r * 0.65,
        tagAnchorY: cy - r,
        actionAnchorX: cx + r * 0.65,
        actionAnchorY: cy - r,
        handles,
      };
    }

    // Tilted ellipse
    const cx = (shape.cx * image.width - originOffsetX) * scaleX;
    const cy = (shape.cy * image.height - originOffsetY) * scaleY;
    const rx = shape.rxPx * scaleX;
    const ry = shape.ryPx * scaleY;
    const rotDeg = shape.rotationDeg;
    const rad = (rotDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const halfW = Math.hypot(rx * cos, ry * sin);
    const halfH = Math.hypot(rx * sin, ry * cos);

    const handles: Array<{ dir: ResizeHandleDir; x: number; y: number; cursor: string }> = [
      { dir: 'e', x: cx + rx * cos, y: cy + rx * sin, cursor: 'cursor-pointer' },
      { dir: 'w', x: cx - rx * cos, y: cy - rx * sin, cursor: 'cursor-pointer' },
      { dir: 's', x: cx - ry * sin, y: cy + ry * cos, cursor: 'cursor-pointer' },
      { dir: 'n', x: cx + ry * sin, y: cy - ry * cos, cursor: 'cursor-pointer' },
    ];

    return {
      kind: 'ellipse' as const,
      cx,
      cy,
      rx,
      ry,
      rotDeg,
      tagAnchorX: cx - halfW * 0.55,
      tagAnchorY: cy - halfH,
      actionAnchorX: cx + halfW * 0.55,
      actionAnchorY: cy - halfH,
      handles,
    };
  };

  const placedTagPositions: Array<{ x: number; y: number }> = [];

  const stageCursorClass =
    toolMode === 'select'
      ? panState
        ? 'cursor-grabbing'
        : 'cursor-grab'
      : 'cursor-crosshair';

  // Cropped CSS rendering calculation (zero re-encoding, crisp sub-pixel view)
  const fullImgDispW = isCropMode
    ? displayWidth
    : (image.width / Math.max(1, cropBox.width)) * displayWidth;
  const fullImgDispH = isCropMode
    ? displayHeight
    : (image.height / Math.max(1, cropBox.height)) * displayHeight;
  const fullImgLeft = isCropMode
    ? 0
    : -(cropBox.x / Math.max(1, cropBox.width)) * displayWidth;
  const fullImgTop = isCropMode
    ? 0
    : -(cropBox.y / Math.max(1, cropBox.height)) * displayHeight;

  const cropDispLeft = clamp01(cropDraft.x) * displayWidth;
  const cropDispTop = clamp01(cropDraft.y) * displayHeight;
  const cropDispWidth = clamp01(cropDraft.width) * displayWidth;
  const cropDispHeight = clamp01(cropDraft.height) * displayHeight;

  return (
    <section className="flex-1 min-w-0 flex flex-col bg-slate-100 overflow-hidden select-none">
      {/* Row 2 of 2 (h-10): Multi-image tabs on left; dimensions & zoom controls on right */}
      <div
        data-testid="top-row-2-center"
        className="h-10 shrink-0 bg-white border-b border-slate-200 px-2 flex items-center justify-between gap-2 text-xs text-slate-600"
      >
        <div className="flex items-center min-w-0 flex-1 h-full overflow-hidden">
          {showLeftDrawerTrigger && onOpenLeftDrawer && (
            <div className="inline-flex items-center gap-0.5 pr-1.5 mr-1.5 border-r border-slate-200 shrink-0">
              <button
                type="button"
                data-testid="open-left-drawer-btn"
                onClick={onOpenLeftDrawer}
                aria-label={projectType === 'ppt' ? '展开幻灯片缩略图' : '展开图片缩略图'}
                title="展开缩略图列表"
                className="inline-flex items-center gap-1 h-6 px-1.5 rounded bg-slate-100 hover:bg-slate-200/80 text-slate-700 font-medium tabular-nums cursor-pointer"
              >
                <PanelLeftOpen className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                <span>
                  {Math.max(1, tabs.findIndex((t) => t.tabId === tabId) + 1)}/{tabs.length}
                </span>
              </button>
              <button
                type="button"
                data-testid="narrow-prev-item-btn"
                disabled={tabs.findIndex((t) => t.tabId === tabId) <= 0}
                onClick={() => {
                  const idx = tabs.findIndex((t) => t.tabId === tabId);
                  if (idx > 0) onSwitchTab(tabs[idx - 1].tabId);
                }}
                aria-label={projectType === 'ppt' ? '上一页' : '上一张'}
                className="w-6 h-6 rounded flex items-center justify-center text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                data-testid="narrow-next-item-btn"
                disabled={
                  tabs.findIndex((t) => t.tabId === tabId) >= tabs.length - 1
                }
                onClick={() => {
                  const idx = tabs.findIndex((t) => t.tabId === tabId);
                  if (idx >= 0 && idx < tabs.length - 1) {
                    onSwitchTab(tabs[idx + 1].tabId);
                  }
                }}
                aria-label={projectType === 'ppt' ? '下一页' : '下一张'}
                className="w-6 h-6 rounded flex items-center justify-center text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {projectType === 'ppt' && pptSlideMeta ? (
            <div
              data-testid="ppt-slide-toolbar"
              className="flex items-center gap-2 min-w-0 flex-1 h-full pr-2"
            >
              <div
                role="tablist"
                aria-label="已打开的演示文稿标签"
                className="flex items-center h-full overflow-x-auto min-w-0 shrink [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {(pptSlideMeta.docs && pptSlideMeta.docs.length > 0
                  ? pptSlideMeta.docs
                  : [
                      {
                        projectId: pptSlideMeta.activeDocProjectId ?? 'active',
                        displayLabel: pptSlideMeta.fileName,
                        fileName: pptSlideMeta.fileName,
                        slideCount: pptSlideMeta.totalSlides,
                      },
                    ]
                ).map((doc, idx) => {
                  const isDocActive =
                    doc.projectId === pptSlideMeta.activeDocProjectId ||
                    (!pptSlideMeta.activeDocProjectId && idx === 0);
                  return (
                    <div
                      key={doc.projectId}
                      data-testid={`ppt-doc-tab-${idx + 1}`}
                      className={`group h-full flex items-center gap-1 px-2.5 border-r border-slate-100 border-b-2 shrink-0 transition-colors ${
                        isDocActive
                          ? 'border-b-blue-600 bg-blue-50/55 text-blue-700 font-semibold'
                          : 'border-b-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={isDocActive}
                        title={
                          doc.displayLabel !== doc.fileName
                            ? `${doc.displayLabel}（原始文件名：${doc.fileName}，共 ${doc.slideCount} 页）`
                            : `${doc.fileName}（共 ${doc.slideCount} 页）`
                        }
                        onClick={() => pptSlideMeta.onSwitchDoc?.(doc.projectId)}
                        className="h-full inline-flex items-center gap-1.5 max-w-44 sm:max-w-52 cursor-pointer focus:outline-none"
                      >
                        <Presentation className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                        <span className="truncate">{doc.displayLabel}</span>
                      </button>
                      {pptSlideMeta.onCloseDoc && (
                        <button
                          type="button"
                          data-testid={`close-ppt-doc-tab-${idx + 1}`}
                          aria-label={`关闭演示文稿 ${doc.displayLabel}`}
                          title="关闭此演示文稿"
                          onClick={(e) => {
                            e.stopPropagation();
                            pptSlideMeta.onCloseDoc?.(doc.projectId);
                          }}
                          className="w-4.5 h-4.5 rounded flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer shrink-0"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {pptSlideMeta.warnings.length > 0 && (
                <div ref={warningPopoverRef} className="relative shrink-0">
                  <button
                    type="button"
                    data-testid="ppt-slide-warning-pill"
                    aria-expanded={warningPopoverOpen}
                    aria-haspopup="dialog"
                    onClick={() => setWarningPopoverOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-medium hover:bg-amber-100 cursor-pointer"
                  >
                    <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
                    <span className="hidden sm:inline">预览可能有差异</span>
                  </button>
                  {warningPopoverOpen && (
                    <div
                      role="dialog"
                      data-testid="ppt-slide-warning-popover"
                      className="absolute left-0 sm:left-auto sm:right-0 top-full mt-1.5 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-lg bg-white border border-amber-200 shadow-lg p-3 text-left"
                    >
                      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-100">
                        <span className="text-xs font-semibold text-amber-900">
                          此页预览可能不完整，请核对原稿
                        </span>
                        <button
                          type="button"
                          onClick={() => setWarningPopoverOpen(false)}
                          className="text-[11px] text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          关闭
                        </button>
                      </div>
                      <ul className="mt-2 space-y-1.5 text-[11px] text-slate-700 leading-relaxed max-h-52 overflow-auto">
                        {pptSlideMeta.warnings.map((w, idx) => (
                          <li key={`${w.code}-${idx}`}>
                            <div className="font-medium text-slate-800">
                              • {w.message}
                              {w.count && w.count > 1 ? `（共 ${w.count} 处）` : ''}
                            </div>
                            {w.details && w.details.length > 0 && (
                              <ul className="mt-0.5 pl-3 space-y-0.5 text-slate-600">
                                {w.details.map((d, dIdx) => (
                                  <li key={dIdx}>- {d}</li>
                                ))}
                              </ul>
                            )}
                          </li>
                        ))}
                      </ul>
                      <p className="mt-2 pt-1.5 border-t border-slate-100 text-[10px] text-slate-500">
                        提示仅用于界面核对，不会画入导出底图；「另存原始 PPTX」始终保留完整原件。
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div
              role="tablist"
              aria-label="已打开的图片标签"
              className="flex items-center h-full overflow-x-auto min-w-0 shrink [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {tabs.map((tab, idx) => {
                const isActive = tab.tabId === tabId;
                return (
                  <div
                    key={tab.tabId}
                    ref={(el) => {
                      tabItemRefs.current[tab.tabId] = el;
                    }}
                    data-testid={`image-tab-${idx + 1}`}
                    className={`group h-full flex items-center gap-1 px-2.5 border-r border-slate-100 border-b-2 shrink-0 transition-colors ${
                      isActive
                        ? 'border-b-blue-600 bg-blue-50/55 text-blue-700 font-semibold'
                        : 'border-b-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      title={
                        tab.displayName !== tab.image.name
                          ? `${tab.displayName}（原始文件名：${tab.image.name}）`
                          : tab.displayName
                      }
                      onClick={() => onSwitchTab(tab.tabId)}
                      className="h-full flex items-center max-w-36 sm:max-w-44 cursor-pointer focus:outline-none"
                    >
                      <span className="truncate">{tab.displayName}</span>
                    </button>

                    <button
                      type="button"
                      data-testid={`close-tab-${idx + 1}`}
                      aria-label={
                        tabs.length > 1
                          ? `从项目中移除图片 ${tab.displayName}`
                          : `保存并返回首页（不删除 ${tab.displayName}）`
                      }
                      title={
                        tabs.length > 1
                          ? `从项目中移除 ${tab.displayName}（将同时删除该图批注；如需保留请点左上角“保存并返回首页”）`
                          : '保存并返回首页（不删除当前图片；删除整个项目请前往首页最近项目菜单）'
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseTab(tab.tabId);
                      }}
                      className={`w-4 h-4 rounded flex items-center justify-center cursor-pointer shrink-0 ${
                        isActive
                          ? 'text-blue-500 hover:bg-blue-100 hover:text-blue-800'
                          : 'text-slate-400 hover:bg-slate-200 hover:text-slate-700'
                      }`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Active visible pixel dimensions (+ crop indicator) & Zoom bar */}
        <div className="flex items-center gap-1 shrink-0 pl-2 border-l border-slate-200">
          <span
            data-testid="active-image-dimensions"
            title={
              cropBox.isCropped
                ? `当前可见裁剪尺寸：${cropBox.width} × ${cropBox.height} px（未裁剪源图：${image.width} × ${image.height} px）`
                : projectType === 'ppt' && pptSlideMeta
                  ? `页面比例 ${pptSlideMeta.aspectRatioLabel}（导出底图像素：${image.width} × ${image.height} px）`
                  : `原图尺寸：${image.width} × ${image.height} px`
            }
            className="text-slate-500 whitespace-nowrap hidden md:inline pr-1 tabular-nums"
          >
            {!cropBox.isCropped && projectType === 'ppt' && pptSlideMeta
              ? pptSlideMeta.aspectRatioLabel.replace(':', ' : ')
              : `${cropBox.width} × ${cropBox.height}`}
          </span>

          {cropBox.isCropped && !isCropMode && (
            <button
              type="button"
              data-testid="row2-restore-original-btn"
              onClick={onRestoreOriginalCrop}
              title={`恢复未裁剪原图（${image.width} × ${image.height} px）`}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 text-[11px] font-medium cursor-pointer mr-0.5"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              <span>恢复原图</span>
            </button>
          )}

          <div className="h-3.5 w-px bg-slate-200 mx-0.5 hidden sm:block" />

          <button
            type="button"
            onClick={() => adjustZoom(-0.15)}
            disabled={isCropMode || effectiveScale <= MIN_ZOOM}
            title="缩小画布"
            aria-label="缩小"
            className="w-6 h-6 rounded flex items-center justify-center hover:bg-slate-100 text-slate-600 disabled:opacity-35 cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>

          <span
            data-testid="zoom-percentage"
            className="w-11 text-center font-mono text-slate-700"
          >
            {Math.round(effectiveScale * 100)}%
          </span>

          <button
            type="button"
            onClick={() => adjustZoom(0.15)}
            disabled={isCropMode || effectiveScale >= MAX_ZOOM}
            title="放大画布"
            aria-label="放大"
            className="w-6 h-6 rounded flex items-center justify-center hover:bg-slate-100 text-slate-600 disabled:opacity-35 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          <div className="h-3.5 w-px bg-slate-200 mx-0.5" />

          <button
            type="button"
            disabled={isCropMode}
            onClick={() =>
              onUpdateViewState(tabId, {
                zoomMode: 'fit',
                scrollLeft: 0,
                scrollTop: 0,
              })
            }
            className={`px-2 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap disabled:opacity-40 ${
              viewState.zoomMode === 'fit' || isCropMode
                ? 'bg-blue-50 text-blue-700'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <span className="inline-flex items-center gap-1">
              <Maximize2 className="w-3 h-3" />
              适应
            </span>
          </button>

          <button
            type="button"
            disabled={isCropMode}
            onClick={() =>
              onUpdateViewState(tabId, {
                zoomMode: 'custom',
                customScale: 1,
              })
            }
            className={`px-2 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap disabled:opacity-40 ${
              !isCropMode &&
              viewState.zoomMode === 'custom' &&
              Math.abs(viewState.customScale - 1) < 0.01
                ? 'bg-blue-50 text-blue-700'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            1:1
          </button>
        </div>
      </div>

      {/* Center Canvas Body Wrapper: @container + relative anchor for HUD & BottomDock */}
      <div
        data-testid="canvas-center-container"
        className="@container relative flex-1 min-h-0 flex flex-col overflow-hidden"
      >
        {/* Hidden-markers indicator pill (non-intrusive, one-click restore) */}
        {!showAnnotations && !isCropMode && annotations.length > 0 && (
          <div
            data-testid="annotations-hidden-pill"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="absolute top-3 right-3 z-30 bg-white/95 border border-amber-200 shadow-sm rounded-full px-3 py-1 flex items-center gap-2 text-xs text-amber-800"
          >
            <span>已隐藏 {annotations.length} 处辅助标记</span>
            <button
              type="button"
              onClick={onToggleAnnotationsVisibility}
              className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-800 font-medium cursor-pointer"
            >
              <Eye className="w-3 h-3" />
              <span>恢复显示</span>
            </button>
          </div>
        )}

        {/* Top Floating HUD when drawing rect or smart freehand scope */}
        {(toolMode === 'rect' || toolMode === 'draw') && scopeTargetNumber !== null && (
          <div
            data-testid="scope-drawing-hud"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-white/95 border border-blue-200 shadow-sm rounded-full px-3.5 py-1.5 flex items-center gap-2.5 text-xs"
          >
            <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0" />
            <span className="font-semibold text-blue-800 whitespace-nowrap">
              正在给 {toCircledNumber(scopeTargetNumber)} 添加范围
            </span>
            <span className="text-slate-500 hidden sm:inline whitespace-nowrap">
              {toolMode === 'draw'
                ? '随手画圈，松手自动识别圆或椭圆'
                : '按住拖动框选矩形区域'}
            </span>
            <button
              type="button"
              onClick={onCancelToolMode}
              className="px-2 py-0.5 rounded-full border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 text-[11px] font-medium cursor-pointer"
            >
              取消 (Esc)
            </button>
          </div>
        )}

        {/* Top Floating Crop Control Bar when in 'crop' mode */}
        {isCropMode && (
          <div
            data-testid="crop-control-bar"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="absolute top-3 left-1/2 -translate-x-1/2 z-30 max-w-[calc(100%-24px)] bg-white/95 border border-slate-200 shadow-md rounded-lg px-3 py-1.5 flex flex-wrap items-center justify-center gap-2 text-xs"
          >
            <span className="font-medium text-slate-800 whitespace-nowrap">
              裁剪选区：{cropDraftPixelBox.width} × {cropDraftPixelBox.height} px
            </span>

            {cropConflicts.length > 0 && (
              <span
                data-testid="crop-conflict-badge"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-medium"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>
                  受影响批注：
                  {cropConflicts.map((c) => toCircledNumber(c.number)).join('、')}
                  （请调整选区完整保留）
                </span>
              </span>
            )}

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="crop-confirm-btn"
                onClick={handleConfirmCropClick}
                className={`inline-flex items-center gap-1 h-7 px-2.5 rounded text-xs font-medium cursor-pointer ${
                  cropConflicts.length > 0
                    ? 'bg-amber-600 text-white hover:bg-amber-700'
                    : 'bg-blue-600 text-white hover:bg-blue-700'
                }`}
              >
                <Check className="w-3.5 h-3.5" />
                <span>确认裁剪</span>
              </button>

              {cropBox.isCropped && (
                <button
                  type="button"
                  data-testid="crop-restore-btn"
                  onClick={onRestoreOriginalCrop}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-xs font-medium cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>恢复原图</span>
                </button>
              )}

              <button
                type="button"
                data-testid="crop-cancel-btn"
                onClick={onCancelToolMode}
                className="h-7 px-2.5 rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 text-xs font-medium cursor-pointer"
              >
                取消
              </button>
            </div>
          </div>
        )}

        {/* Scrollable & Pannable Canvas Viewport */}
        <div
          ref={viewportRef}
          data-testid="canvas-viewport"
          onScroll={handleViewportScroll}
          onWheel={handleViewportWheel}
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={handleViewportPointerUp}
          onPointerCancel={handleViewportPointerUp}
          className={`flex-1 overflow-auto ${
            toolMode === 'select' ? (panState ? 'cursor-grabbing' : 'cursor-grab') : ''
          }`}
        >
          {/* Bottom padding 88px ensures fitted image sits above BottomDock AND zoomed image bottom edge can scroll cleanly above BottomDock */}
          <div
            className={`min-w-full min-h-full flex px-6 pb-22 ${
              isCropMode ? 'pt-15' : 'pt-7'
            }`}
          >
            <div className="m-auto">
              <div
                ref={imageStageRef}
                onPointerDown={handleStagePointerDown}
                onPointerMove={handleStagePointerMove}
                onPointerUp={handleStagePointerUp}
                onPointerCancel={handleStagePointerCancel}
                onClick={handleStageClick}
                data-testid="image-stage"
                style={{
                  width: `${displayWidth}px`,
                  height: `${displayHeight}px`,
                  touchAction:
                    toolMode === 'rect' || toolMode === 'draw' || toolMode === 'crop'
                      ? 'none'
                      : 'auto',
                }}
                className={`relative bg-white ring-1 ring-slate-300 shadow-xs ${stageCursorClass}`}
              >
                {/* Clean Base Image Layer (clipped to active cropBox unless in 'crop' mode) */}
                <div className="absolute inset-0 overflow-hidden pointer-events-none">
                  {image.src ? (
                    <img
                      src={image.src}
                      alt={image.name}
                      draggable={false}
                      style={{
                        position: 'absolute',
                        left: `${fullImgLeft}px`,
                        top: `${fullImgTop}px`,
                        width: `${fullImgDispW}px`,
                        height: `${fullImgDispH}px`,
                        maxWidth: 'none',
                      }}
                      className="block select-none pointer-events-none"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-white text-slate-400 text-xs">
                      <Loader2 className="w-5 h-5 animate-spin text-blue-500" />
                      <span>
                        {pptSlideMeta
                          ? `正在渲染第 ${pptSlideMeta.slideNumber} 页…`
                          : '正在加载画面…'}
                      </span>
                    </div>
                  )}
                </div>

                {/* Layer 1: Unified Scope Shapes (Rect / Circle / Tilted Ellipse) + Draft Overlays */}
                {(showAnnotations || isCropMode) && (
                <svg
                  width={displayWidth}
                  height={displayHeight}
                  viewBox={`0 0 ${displayWidth} ${displayHeight}`}
                  className="absolute inset-0 overflow-hidden pointer-events-none"
                >
                  {annotations.map((ann, idx) => {
                    const number = idx + 1;
                    const scope = getEffectiveScope(ann);
                    if (!scope) return null;

                    const isBeingRedrawn =
                      ((toolMode === 'rect' && draftVisRect !== null) ||
                        (toolMode === 'draw' && drawDraftState !== null)) &&
                      scopeTargetId === ann.id;
                    const isConflictInCrop = isCropMode && affectedNumberSet.has(number);
                    const isHighlighted =
                      !isCropMode &&
                      !isBeingRedrawn &&
                      (toolMode === 'rect' || toolMode === 'draw'
                        ? scopeTargetId === ann.id
                        : activeId === ann.id || hoveredId === ann.id);

                    const geom = getScopeDisplayGeometry(scope);
                    const strokeColor = isConflictInCrop
                      ? '#D97706'
                      : isHighlighted
                        ? '#1D4ED8'
                        : '#2563EB';
                    const fillColor = isConflictInCrop
                      ? 'rgba(245, 158, 11, 0.14)'
                      : isHighlighted
                        ? 'rgba(37, 99, 235, 0.11)'
                        : 'rgba(37, 99, 235, 0.055)';
                    const interactiveInSelect = toolMode === 'select';

                    if (geom.kind === 'rect') {
                      return (
                        <g
                          key={`scope-svg-${ann.id}`}
                          data-testid={`scope-shape-${number}`}
                          data-shape-kind="rect"
                          opacity={isBeingRedrawn ? 0.4 : 1}
                        >
                          <rect
                            x={geom.rx}
                            y={geom.ry}
                            width={Math.max(1, geom.rw)}
                            height={Math.max(1, geom.rh)}
                            fill="none"
                            stroke="rgba(255,255,255,0.9)"
                            strokeWidth={3.5}
                          />
                          <rect
                            x={geom.rx}
                            y={geom.ry}
                            width={Math.max(1, geom.rw)}
                            height={Math.max(1, geom.rh)}
                            fill={fillColor}
                            stroke={strokeColor}
                            strokeWidth={1.8}
                            strokeDasharray="6 4"
                            style={{
                              pointerEvents: interactiveInSelect ? 'all' : 'none',
                              cursor: interactiveInSelect ? 'move' : 'default',
                            }}
                            onPointerDown={(e) =>
                              beginScopeMoveOrResize(e, ann, scope, 'move')
                            }
                          />
                        </g>
                      );
                    }

                    if (geom.kind === 'circle') {
                      return (
                        <g
                          key={`scope-svg-${ann.id}`}
                          data-testid={`scope-shape-${number}`}
                          data-shape-kind="circle"
                          opacity={isBeingRedrawn ? 0.4 : 1}
                        >
                          <circle
                            cx={geom.cx}
                            cy={geom.cy}
                            r={Math.max(2, geom.r)}
                            fill="none"
                            stroke="rgba(255,255,255,0.9)"
                            strokeWidth={3.5}
                          />
                          <circle
                            cx={geom.cx}
                            cy={geom.cy}
                            r={Math.max(2, geom.r)}
                            fill={fillColor}
                            stroke={strokeColor}
                            strokeWidth={1.8}
                            strokeDasharray="6 4"
                            style={{
                              pointerEvents: interactiveInSelect ? 'all' : 'none',
                              cursor: interactiveInSelect ? 'move' : 'default',
                            }}
                            onPointerDown={(e) =>
                              beginScopeMoveOrResize(e, ann, scope, 'move')
                            }
                          />
                        </g>
                      );
                    }

                    return (
                      <g
                        key={`scope-svg-${ann.id}`}
                        data-testid={`scope-shape-${number}`}
                        data-shape-kind="ellipse"
                        opacity={isBeingRedrawn ? 0.4 : 1}
                        transform={`rotate(${geom.rotDeg} ${geom.cx} ${geom.cy})`}
                      >
                        <ellipse
                          cx={geom.cx}
                          cy={geom.cy}
                          rx={Math.max(2, geom.rx)}
                          ry={Math.max(2, geom.ry)}
                          fill="none"
                          stroke="rgba(255,255,255,0.9)"
                          strokeWidth={3.5}
                        />
                        <ellipse
                          cx={geom.cx}
                          cy={geom.cy}
                          rx={Math.max(2, geom.rx)}
                          ry={Math.max(2, geom.ry)}
                          fill={fillColor}
                          stroke={strokeColor}
                          strokeWidth={1.8}
                          strokeDasharray="6 4"
                          style={{
                            pointerEvents: interactiveInSelect ? 'all' : 'none',
                            cursor: interactiveInSelect ? 'move' : 'default',
                          }}
                          onPointerDown={(e) =>
                            beginScopeMoveOrResize(e, ann, scope, 'move')
                          }
                        />
                      </g>
                    );
                  })}

                  {/* Live Rectangular Draft in 'rect' mode */}
                  {draftVisRect && scopeTargetNumber !== null && (
                    <g data-testid="scope-rect-draft">
                      <rect
                        x={draftVisRect.x * displayWidth}
                        y={draftVisRect.y * displayHeight}
                        width={draftVisRect.width * displayWidth}
                        height={draftVisRect.height * displayHeight}
                        fill="rgba(37, 99, 235, 0.11)"
                        stroke="#FFFFFF"
                        strokeWidth={3.5}
                      />
                      <rect
                        x={draftVisRect.x * displayWidth}
                        y={draftVisRect.y * displayHeight}
                        width={draftVisRect.width * displayWidth}
                        height={draftVisRect.height * displayHeight}
                        fill="none"
                        stroke="#2563EB"
                        strokeWidth={1.8}
                        strokeDasharray="6 4"
                      />
                    </g>
                  )}

                  {/* Live Freehand Polyline Trajectory in 'draw' mode */}
                  {drawDraftState && drawDraftState.displayPoints.length > 0 && (
                    <g data-testid="smart-draw-trajectory">
                      <polyline
                        fill="none"
                        stroke="rgba(255,255,255,0.92)"
                        strokeWidth={4.5}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={drawDraftState.displayPoints
                          .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
                          .join(' ')}
                      />
                      <polyline
                        fill="none"
                        stroke="#2563EB"
                        strokeWidth={2.2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={drawDraftState.displayPoints
                          .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
                          .join(' ')}
                      />
                      <circle
                        cx={drawDraftState.displayPoints[0].x}
                        cy={drawDraftState.displayPoints[0].y}
                        r={3.5}
                        fill="#2563EB"
                        stroke="#FFFFFF"
                        strokeWidth={1.5}
                      />
                    </g>
                  )}
                </svg>
                )}

                {/* Scope Attribution Tags ("1 范围"), Selected Scope Resize Handles & Canvas Quick Actions */}
                {showAnnotations && !isCropMode &&
                  annotations.map((ann, idx) => {
                    const number = idx + 1;
                    const scope = getEffectiveScope(ann);
                    if (!scope) return null;

                    const geom = getScopeDisplayGeometry(scope);
                    const isSelectedScope =
                      toolMode === 'select' && activeId === ann.id;
                    const isHighlighted =
                      toolMode === 'rect' || toolMode === 'draw'
                        ? scopeTargetId === ann.id
                        : activeId === ann.id || hoveredId === ann.id;

                    const tagAbove = geom.tagAnchorY >= 24;
                    const tagTop = tagAbove ? geom.tagAnchorY - 21 : geom.tagAnchorY + 4;
                    let tagLeft = clamp(
                      geom.tagAnchorX,
                      2,
                      Math.max(2, displayWidth - 56)
                    );
                    for (const prev of placedTagPositions) {
                      if (
                        Math.abs(prev.x - tagLeft) < 48 &&
                        Math.abs(prev.y - tagTop) < 18
                      ) {
                        tagLeft = clamp(
                          tagLeft + 52,
                          2,
                          Math.max(2, displayWidth - 56)
                        );
                      }
                    }
                    placedTagPositions.push({ x: tagLeft, y: tagTop });

                    const sbOrig = getScopePixelBoundsInOriginal(
                      scope,
                      image.width,
                      image.height
                    );
                    const sbBottomDisp = (sbOrig.maxY - originOffsetY) * scaleY;
                    const sbCenterXDisp =
                      ((sbOrig.minX + sbOrig.maxX) / 2 - originOffsetX) * scaleX;
                    const actionTop =
                      sbBottomDisp + 28 <= displayHeight
                        ? sbBottomDisp + 6
                        : Math.max(2, (sbOrig.minY - originOffsetY) * scaleY - 28);
                    const actionLeft = clamp(
                      sbCenterXDisp - 54,
                      2,
                      Math.max(2, displayWidth - 112)
                    );

                    return (
                      <React.Fragment key={`scope-ui-${ann.id}`}>
                        {/* Scope Number Pill ("1 范围") */}
                        <div
                          data-testid={`scope-tag-${number}`}
                          onPointerDown={(e) =>
                            beginScopeMoveOrResize(e, ann, scope, 'move')
                          }
                          onClick={(e) => {
                            if (toolMode !== 'select') return;
                            e.stopPropagation();
                            onSelectAnnotation(ann.id);
                          }}
                          style={{
                            left: `${tagLeft}px`,
                            top: `${Math.max(2, tagTop)}px`,
                          }}
                          className={`absolute px-1.5 py-0.5 rounded text-[10px] leading-tight font-semibold text-white shadow-2xs whitespace-nowrap z-15 ${
                            toolMode === 'select'
                              ? 'cursor-move pointer-events-auto'
                              : 'pointer-events-none'
                          } ${
                            isHighlighted
                              ? 'bg-blue-700 ring-2 ring-white'
                              : 'bg-blue-600/95 ring-1 ring-white/90'
                          }`}
                        >
                          {number} 范围
                        </div>

                        {/* Resize Handles & Floating [重画 | 移除] when selected in 'select' mode */}
                        {isSelectedScope && (
                          <>
                            {geom.handles.map((h) => (
                              <button
                                key={`handle-${ann.id}-${h.dir}`}
                                type="button"
                                data-testid={`scope-handle-${number}-${h.dir}`}
                                aria-label={`缩放第 ${number} 条范围 (${h.dir})`}
                                onPointerDown={(e) =>
                                  beginScopeMoveOrResize(
                                    e,
                                    ann,
                                    scope,
                                    'resize',
                                    h.dir
                                  )
                                }
                                onClick={(e) => e.stopPropagation()}
                                style={{
                                  left: `${h.x}px`,
                                  top: `${h.y}px`,
                                }}
                                className={`absolute -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-xs bg-white border-2 border-blue-600 shadow-2xs z-25 ${h.cursor}`}
                              />
                            ))}

                            {!scopeTransformState && (
                              <div
                                data-testid={`scope-canvas-actions-${number}`}
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => e.stopPropagation()}
                                style={{
                                  left: `${actionLeft}px`,
                                  top: `${actionTop}px`,
                                }}
                                className="absolute z-25 bg-white border border-slate-200 shadow-sm rounded-md px-1 py-0.5 flex items-center gap-1 text-[11px]"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    onStartRedrawScope(ann.id, scope.kind)
                                  }
                                  className="px-1.5 py-0.5 rounded text-slate-700 hover:bg-blue-50 hover:text-blue-700 font-medium cursor-pointer"
                                >
                                  重画
                                </button>
                                <div className="w-px h-3 bg-slate-200" />
                                <button
                                  type="button"
                                  onClick={() => onRemoveScope(ann.id)}
                                  className="px-1.5 py-0.5 rounded text-slate-600 hover:bg-red-50 hover:text-red-600 font-medium cursor-pointer"
                                >
                                  移除
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </React.Fragment>
                    );
                  })}

                {/* Layer 2: SVG overlay for short leader lines & exact target anchor dots */}
                {(showAnnotations || isCropMode) && placements.length > 0 && (
                  <svg
                    width={displayWidth}
                    height={displayHeight}
                    viewBox={`0 0 ${displayWidth} ${displayHeight}`}
                    className="absolute inset-0 pointer-events-none overflow-visible"
                  >
                    {placements.map((pl, idx) => {
                      if (!pl.hasLeader) return null;
                      const isConflict = isCropMode && affectedNumberSet.has(idx + 1);
                      const color = isConflict ? '#D97706' : '#2563EB';
                      const dotR = uiBadgeRadius < 12 ? 2.8 : 3.4;
                      const dotPad = dotR + 1;
                      const dotX = clamp(
                        pl.targetX,
                        dotPad,
                        Math.max(dotPad, displayWidth - dotPad)
                      );
                      const dotY = clamp(
                        pl.targetY,
                        dotPad,
                        Math.max(dotPad, displayHeight - dotPad)
                      );
                      return (
                        <g key={`leader-${pl.id}`}>
                          <line
                            x1={dotX}
                            y1={dotY}
                            x2={pl.badgeX}
                            y2={pl.badgeY}
                            stroke="#FFFFFF"
                            strokeWidth={4}
                            strokeLinecap="round"
                          />
                          <line
                            x1={dotX}
                            y1={dotY}
                            x2={pl.badgeX}
                            y2={pl.badgeY}
                            stroke={color}
                            strokeWidth={2}
                            strokeLinecap="round"
                          />
                          <circle cx={dotX} cy={dotY} r={dotR + 1.4} fill="#FFFFFF" />
                          <circle cx={dotX} cy={dotY} r={dotR} fill={color} />
                        </g>
                      );
                    })}
                  </svg>
                )}

                {/* Layer 3: Numbered Marker Badges */}
                {(showAnnotations || isCropMode) && annotations.map((ann, idx) => {
                  const number = idx + 1;
                  const pl = placements[idx];
                  const visPt = stagePoints[idx];
                  const bx = pl ? pl.badgeX : (visPt?.x ?? ann.x) * displayWidth;
                  const by = pl ? pl.badgeY : (visPt?.y ?? ann.y) * displayHeight;
                  const isConflict = isCropMode && affectedNumberSet.has(number);
                  const isHighlighted =
                    !isCropMode &&
                    (toolMode === 'rect' || toolMode === 'draw'
                      ? scopeTargetId === ann.id
                      : activeId === ann.id || hoveredId === ann.id);
                  const isDraggingThis = draggingPinState?.id === ann.id;
                  const disablePinEvents =
                    toolMode === 'rect' || toolMode === 'draw' || isCropMode;

                  return (
                    <button
                      key={ann.id}
                      type="button"
                      data-testid={`marker-pin-${number}`}
                      aria-label={`标记 ${number}`}
                      style={{
                        left: `${bx}px`,
                        top: `${by}px`,
                        width: `${badgeDiameter}px`,
                        height: `${badgeDiameter}px`,
                      }}
                      onClick={(e) => {
                        if (disablePinEvents) return;
                        e.stopPropagation();
                        onSelectAnnotation(ann.id);
                      }}
                      onMouseEnter={() => {
                        if (!disablePinEvents) {
                          onHoverAnnotation(ann.id);
                        }
                      }}
                      onMouseLeave={() => {
                        if (!disablePinEvents) {
                          onHoverAnnotation(null);
                        }
                      }}
                      onPointerDown={(e) => handlePinPointerDown(e, ann)}
                      onPointerMove={handlePinPointerMove}
                      onPointerUp={handlePinPointerUp}
                      onPointerCancel={handlePinPointerUp}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full flex items-center justify-center font-bold text-white border-2 border-white shadow-md select-none ${
                        disablePinEvents
                          ? 'pointer-events-none'
                          : isDraggingThis
                            ? 'cursor-grabbing z-30 scale-110'
                            : 'cursor-grab'
                      } ${number >= 10 ? 'text-[11px]' : 'text-xs'} ${
                        isConflict
                          ? 'bg-amber-600 ring-3 ring-amber-400/50 z-20'
                          : isHighlighted
                            ? 'bg-blue-700 ring-4 ring-blue-500/35 z-20 scale-110'
                            : 'bg-blue-600 hover:bg-blue-700 z-20'
                      }`}
                    >
                      {number}
                    </button>
                  );
                })}

                {/* Layer 4: Non-Destructive Crop Mask & 8 Edge/Corner Handles in 'crop' mode */}
                {isCropMode && (
                  <div
                    data-testid="crop-overlay"
                    className="absolute inset-0 pointer-events-none z-25"
                  >
                    {/* 4-sided dimmed mask around active cropDraft */}
                    <div
                      style={{
                        left: 0,
                        top: 0,
                        width: `${displayWidth}px`,
                        height: `${cropDispTop}px`,
                      }}
                      className="absolute bg-slate-900/45"
                    />
                    <div
                      style={{
                        left: 0,
                        top: `${cropDispTop + cropDispHeight}px`,
                        width: `${displayWidth}px`,
                        height: `${Math.max(0, displayHeight - cropDispTop - cropDispHeight)}px`,
                      }}
                      className="absolute bg-slate-900/45"
                    />
                    <div
                      style={{
                        left: 0,
                        top: `${cropDispTop}px`,
                        width: `${cropDispLeft}px`,
                        height: `${cropDispHeight}px`,
                      }}
                      className="absolute bg-slate-900/45"
                    />
                    <div
                      style={{
                        left: `${cropDispLeft + cropDispWidth}px`,
                        top: `${cropDispTop}px`,
                        width: `${Math.max(0, displayWidth - cropDispLeft - cropDispWidth)}px`,
                        height: `${cropDispHeight}px`,
                      }}
                      className="absolute bg-slate-900/45"
                    />

                    {/* Active Crop Selection Box + 8 Resize Handles */}
                    <div
                      data-testid="crop-selection-box"
                      style={{
                        left: `${cropDispLeft}px`,
                        top: `${cropDispTop}px`,
                        width: `${cropDispWidth}px`,
                        height: `${cropDispHeight}px`,
                      }}
                      className={`absolute border-2 ${
                        cropConflicts.length > 0
                          ? 'border-amber-500'
                          : 'border-blue-600'
                      } shadow-[0_0_0_1px_rgba(255,255,255,0.85)]`}
                    >
                      {/* Faint rule-of-thirds guides */}
                      <div className="absolute inset-x-0 top-1/3 border-t border-white/35" />
                      <div className="absolute inset-x-0 top-2/3 border-t border-white/35" />
                      <div className="absolute inset-y-0 left-1/3 border-l border-white/35" />
                      <div className="absolute inset-y-0 left-2/3 border-l border-white/35" />

                      {(
                        [
                          {
                            dir: 'nw',
                            pos: 'left-0 top-0 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize',
                          },
                          {
                            dir: 'n',
                            pos: 'left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize',
                          },
                          {
                            dir: 'ne',
                            pos: 'right-0 top-0 translate-x-1/2 -translate-y-1/2 cursor-nesw-resize',
                          },
                          {
                            dir: 'e',
                            pos: 'right-0 top-1/2 translate-x-1/2 -translate-y-1/2 cursor-ew-resize',
                          },
                          {
                            dir: 'se',
                            pos: 'right-0 bottom-0 translate-x-1/2 translate-y-1/2 cursor-nwse-resize',
                          },
                          {
                            dir: 's',
                            pos: 'left-1/2 bottom-0 -translate-x-1/2 translate-y-1/2 cursor-ns-resize',
                          },
                          {
                            dir: 'sw',
                            pos: 'left-0 bottom-0 -translate-x-1/2 translate-y-1/2 cursor-nesw-resize',
                          },
                          {
                            dir: 'w',
                            pos: 'left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize',
                          },
                        ] as Array<{ dir: ResizeHandleDir; pos: string }>
                      ).map((h) => (
                        <button
                          key={`crop-handle-${h.dir}`}
                          type="button"
                          data-testid={`crop-handle-${h.dir}`}
                          aria-label={`调整裁剪边框 (${h.dir})`}
                          onPointerDown={(e) => beginCropHandleResize(e, h.dir)}
                          onClick={(e) => e.stopPropagation()}
                          className={`pointer-events-auto absolute w-3 h-3 rounded-xs bg-white border-2 ${
                            cropConflicts.length > 0
                              ? 'border-amber-600'
                              : 'border-blue-600'
                          } shadow-xs ${h.pos}`}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Floating Bottom Dock strictly centered relative to the center canvas */}
        <BottomDock
          toolMode={toolMode}
          hasActiveAnnotation={Boolean(activeId)}
          showAnnotations={showAnnotations}
          annotationCount={annotations.length}
          canUndo={canUndo}
          canRedo={canRedo}
          canClear={annotations.length > 0}
          isSaving={isSavingProject}
          isProjectSaved={isProjectSaved}
          hasUnsavedProjectChanges={hasUnsavedProjectChanges}
          onSelectTool={(nextMode) => {
            if (nextMode === 'crop' && !isCropMode && viewportRef.current) {
              lastLiveViewRef.current = {
                tabId,
                scrollLeft: viewportRef.current.scrollLeft,
                scrollTop: viewportRef.current.scrollTop,
                zoomMode: viewState.zoomMode,
                customScale: viewState.customScale,
                cropSignature,
              };
            }
            onSelectTool(nextMode);
          }}
          onToggleAnnotationsVisibility={onToggleAnnotationsVisibility}
          onUndo={onUndo}
          onRedo={onRedo}
          onSaveProject={onSaveProject}
          onRequestClear={onRequestClear}
        />
      </div>
    </section>
  );
};
