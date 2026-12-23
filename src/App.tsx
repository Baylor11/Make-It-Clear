import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Monitor } from 'lucide-react';
import {
  AiExportPreviewDialog,
  type AiExportPreviewSession,
} from './components/AiExportPreviewDialog';
import { AnnotationList } from './components/AnnotationList';
import { ConfirmDialog } from './components/ConfirmDialog';
import { EmptyState, type HomeStatusNotice } from './components/EmptyState';
import { HOME_FORMATS } from './components/HomeFileDeck';
import { Header } from './components/Header';
import { ImageWorkspace } from './components/ImageWorkspace';
import { PptxLoadingModal } from './components/PptxLoadingModal';
import { SlideThumbnailRail } from './components/SlideThumbnailRail';
import { SpeechConsentDialog } from './components/SpeechConsentDialog';
import { StorageManagerDialog } from './components/StorageManagerDialog';
import {
  computeWorkspaceSaveSignature,
  createImageTabSession,
  generateUid,
  isTabSessionDirty,
  useMarkHereStore,
} from './hooks/useMarkHereStore';
import { useSpeechInput } from './hooks/useSpeechInput';
import type {
  AiExportMode,
  CropRect,
  LoadedImage,
  ScopeShape,
  ToolMode,
} from './types/annotation';
import { computeExportCanvasPlan, getCropPixelBox } from './utils/coordinates';
import { createDemoImage } from './utils/demoImage';
import {
  buildAiPackageZipFromAssets,
  exportAnnotatedPng,
  exportCleanOriginalPng,
  prepareAiExportPreviewAssets,
  stripImageExtension,
  triggerBlobDownload,
  triggerFileDownload,
} from './utils/exportCanvas';
import {
  extractImageFromClipboard,
  extractImagesFromDrop,
  loadImageFromFile,
} from './utils/imageLoader';
import {
  checkWorkspaceSaveConflict,
  deleteSavedProject,
  deriveDefaultProjectName,
  duplicateSavedProject,
  formatSavedTimestamp,
  getHasSavedProjectsHint,
  importProjectToIndexedDB,
  isProjectDeletedInOtherWindowError,
  isProjectRevisionConflictError,
  isQuotaExceededError,
  listSavedProjects,
  loadProjectFromIndexedDB,
  readRawProjectWithBlobs,
  renameSavedProject,
  saveLightweightViewPrefs,
  saveWorkspaceToIndexedDB,
  summarizeImageNames,
  type SavedProjectSummary,
} from './utils/projectStorage';
import {
  buildMicrBlobFromActiveWorkspace,
  buildMicrBlobFromStoredProject,
  buildSplitMicrBlobsFromActiveWorkspace,
  buildSplitMicrBlobsFromStoredProject,
  isMicrFile,
  isMicrLimitExceededError,
  MAX_MICR_IMAGE_BYTES,
  MAX_MICR_IMAGE_COUNT,
  parseMicrProjectFile,
} from './utils/projectFile';
import type { ProjectType, SaveStatus } from './types/project';
import {
  PptxParseError,
  PptxRenderCache,
  computePptxRenderPixelSize,
  detectUnmatchedPptSlides,
  disambiguatePptDisplayLabel,
  formatUnmatchedPptAnnotationsText,
  parsePptxBuffer,
  type PptDocumentSession,
  type PptxProgress,
  type UnmatchedPptSlideRecord,
} from './utils/pptx';
import { buildPromptSignature, formatAiPrompt } from './utils/promptFormatter';
import type { TextCursorRange } from './utils/speechTranscript';

interface ToastMessage {
  text: string;
  tone: 'info' | 'error';
  kind?: 'copy' | 'general';
}

type WorkspaceSwitchTarget =
  | { kind: 'return_home' }
  | { kind: 'open_recent_project'; projectId: string }
  | { kind: 'import_micr'; file: File }
  | { kind: 'switch_ppt_doc'; projectId: string }
  | { kind: 'close_ppt_doc'; projectId: string };

type SaveCheckOutcome =
  | { status: 'not_needed' }
  | { status: 'saved' }
  | {
      status: 'conflict_stale';
      existing?: SavedProjectSummary;
      message: string;
    }
  | { status: 'conflict_deleted'; message: string }
  | { status: 'failed'; message: string };

type PendingConfirmAction =
  | {
      type: 'remove_image_from_project';
      targetTabId: string;
      targetTabName: string;
      annotationCount: number;
      isCropped: boolean;
    }
  | {
      type: 'workspace_switch_blocked';
      target: WorkspaceSwitchTarget;
      reason: 'conflict_stale' | 'conflict_deleted' | 'failed';
      errorMessage: string;
      existing?: SavedProjectSummary;
    }
  | {
      type: 'project_deleted_in_other_window';
      errorMessage: string;
    }
  | {
      type: 'clear_annotations';
      targetTabId: string;
      targetTabName: string;
      annotationCount: number;
      isCropped: boolean;
    }
  | {
      type: 'overwrite_saved_project';
      existing: SavedProjectSummary;
    }
  | {
      type: 'delete_recent_project';
      project: SavedProjectSummary;
    }
  | {
      type: 'confirm_degraded_ppt_export';
      exportKind: 'annotated_png' | 'ai_package' | 'clean_original';
      slideLabel: string;
      warningLines: string[];
    };

function isEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'TEXTAREA' || tag === 'INPUT' || el.isContentEditable;
}

export const App: React.FC = () => {
  const {
    tabs,
    activeTab,
    activeTabId,
    image,
    annotations,
    cropRect,
    canUndo,
    canRedo,
    anyTabHasUnsavedEdits,
    workspaceSaveSignature,
    activeId,
    focusRequestId,
    appendImageTabs,
    restoreWorkspaceTabs,
    switchActiveTab,
    closeTabById,
    addAnnotation,
    updateText,
    applyVoiceTextToTab,
    setScopeShape,
    setScopeTargetMode,
    beginMove,
    movePreview,
    commitMove,
    beginTransformScope,
    transformScopePreview,
    commitTransformScope,
    setCropRect,
    deleteAnnotation,
    clearAll,
    undo,
    redo,
    setActiveId,
    setHoveredId,
    updateTabViewState,
    updateTabImage,
    clearFocusRequest,
  } = useMarkHereStore();

  // Default mode on image open & tab switch is 'select'
  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [scopeTarget, setScopeTarget] = useState<{
    tabId: string;
    annotationId: string;
  } | null>(null);
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [aiExportMode, setAiExportMode] = useState<AiExportMode>('standard');

  // Responsive layout breakpoints for narrow windows (1280 / 1024 / 900 / 768 / <520)
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1440
  );
  const [leftRailCollapsed, setLeftRailCollapsed] = useState<boolean>(false);
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [notesDrawerOpen, setNotesDrawerOpen] = useState(false);
  const [dismissedNarrowBanner, setDismissedNarrowBanner] = useState(false);

  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      setViewportWidth(w);
      if (w >= 1024) {
        setLeftDrawerOpen(false);
      }
      if (w >= 960) {
        setNotesDrawerOpen(false);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isLeftRailDrawer = viewportWidth < 1024;
  const isDrawerLayout = viewportWidth < 960;
  const isTooNarrowForDesktop = viewportWidth < 520;

  // Local multi-project persistence state (IndexedDB Recent Projects + 2s Auto-Save)
  const [sessionProjectType, setSessionProjectType] =
    useState<ProjectType>('image');
  const [pptDocs, setPptDocs] = useState<PptDocumentSession[]>([]);
  const [activePptProjectId, setActivePptProjectId] = useState<string | null>(
    null
  );
  const [pptThumbs, setPptThumbs] = useState<Record<string, string>>({});
  const [pptStageRenderingTabId, setPptStageRenderingTabId] = useState<
    string | null
  >(null);
  const [pptxImportState, setPptxImportState] = useState<{
    fileName: string;
    progress: PptxProgress;
    abortController: AbortController;
  } | null>(null);
  const [unmatchedPptRecovery, setUnmatchedPptRecovery] = useState<{
    projectName: string;
    unmatched: UnmatchedPptSlideRecord[];
    reportText: string;
    totalAnnotations: number;
  } | null>(null);

  const pptDocsRef = useRef(pptDocs);
  pptDocsRef.current = pptDocs;
  const activePptProjectIdRef = useRef(activePptProjectId);
  activePptProjectIdRef.current = activePptProjectId;
  const pptThumbsRef = useRef(pptThumbs);
  pptThumbsRef.current = pptThumbs;

  const pptSession = useMemo(
    () => pptDocs.find((d) => d.projectId === activePptProjectId) ?? null,
    [activePptProjectId, pptDocs]
  );
  const pptSessionRef = useRef(pptSession);
  pptSessionRef.current = pptSession;
  const sessionProjectTypeRef = useRef(sessionProjectType);
  sessionProjectTypeRef.current = sessionProjectType;

  const disposePptSession = useCallback(() => {
    for (const doc of pptDocsRef.current) {
      doc.renderCache.dispose();
    }
    pptDocsRef.current = [];
    activePptProjectIdRef.current = null;
    pptSessionRef.current = null;
    setPptDocs([]);
    setActivePptProjectId(null);
    setPptThumbs({});
    setPptStageRenderingTabId(null);
    setSessionProjectType('image');
  }, []);

  useEffect(() => {
    return () => {
      for (const doc of pptDocsRef.current) {
        doc.renderCache.dispose();
      }
    };
  }, []);

  const [sessionProjectId, setSessionProjectId] = useState<string>(() =>
    generateUid('proj')
  );
  const [sessionProjectName, setSessionProjectName] = useState<string | null>(
    null
  );
  const [savedRevision, setSavedRevision] = useState<number | null>(null);
  const [recentProjects, setRecentProjects] = useState<SavedProjectSummary[]>(
    []
  );
  const [recentProjectsLoaded, setRecentProjectsLoaded] = useState(false);
  const [initialHasProjectsHint] = useState<boolean>(() =>
    getHasSavedProjectsHint()
  );
  const [storageManagerOpen, setStorageManagerOpen] = useState(false);
  const [storageRefreshToken, setStorageRefreshToken] = useState(0);
  const [isSavingProject, setIsSavingProject] = useState(false);
  const [isReturningHome, setIsReturningHome] = useState(false);
  const [saveErrorMessage, setSaveErrorMessage] = useState<string | null>(null);
  const [isRestoringProjectId, setIsRestoringProjectId] = useState<
    string | null
  >(null);
  const [lastSavedSignature, setLastSavedSignature] = useState<string | null>(
    null
  );

  // Refs for race-free auto-save & project switch flushing (prevents async cross-writes)
  const sessionProjectIdRef = useRef(sessionProjectId);
  sessionProjectIdRef.current = sessionProjectId;
  const sessionProjectNameRef = useRef(sessionProjectName);
  sessionProjectNameRef.current = sessionProjectName;
  const savedRevisionRef = useRef(savedRevision);
  savedRevisionRef.current = savedRevision;
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;
  const aiExportModeRef = useRef(aiExportMode);
  aiExportModeRef.current = aiExportMode;
  const lastSavedSignatureRef = useRef(lastSavedSignature);
  lastSavedSignatureRef.current = lastSavedSignature;
  const saveErrorMessageRef = useRef(saveErrorMessage);
  saveErrorMessageRef.current = saveErrorMessage;
  const isReturningHomeRef = useRef(false);
  const handleBackToHomeRef = useRef<
    ((options?: { skipSaveGuard?: boolean }) => Promise<void>) | null
  >(null);
  const autoSaveTimerRef = useRef<number | null>(null);
  const inFlightSaveRef = useRef<Promise<void> | null>(null);

  // AI Export Preview modal state
  const [exportPreviewSession, setExportPreviewSession] =
    useState<AiExportPreviewSession | null>(null);

  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [homeNotice, setHomeNotice] = useState<HomeStatusNotice | null>(null);
  const [homeSelectedFormatIndex, setHomeSelectedFormatIndex] = useState<
    number | null
  >(null);
  const [copiedState, setCopiedState] = useState<{
    tabId: string;
    signature: string;
  } | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [pendingConfirm, setPendingConfirm] =
    useState<PendingConfirmAction | null>(null);

  const dragCounterRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const cursorMapRef = useRef<Record<string, TextCursorRange>>({});
  const focusTextareaRef = useRef<((id: string) => void) | null>(null);

  const refreshRecentProjects = useCallback(async () => {
    const list = await listSavedProjects();
    setRecentProjects(list);
    setRecentProjectsLoaded(true);
    setStorageRefreshToken((prev) => prev + 1);
  }, []);

  useEffect(() => {
    void refreshRecentProjects();
  }, [refreshRecentProjects]);

  // Reset session lineage when all tabs are closed back to EmptyState
  useEffect(() => {
    if (tabs.length === 0) {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      setLastSavedSignature(null);
      setSavedRevision(null);
      setSessionProjectName(null);
      setSaveErrorMessage(null);
      setSessionProjectId(generateUid('proj'));
      setNotesDrawerOpen(false);
      if (pptSessionRef.current) {
        disposePptSession();
      } else {
        setSessionProjectType('image');
      }
      void refreshRecentProjects();
    }
  }, [refreshRecentProjects, tabs.length]);

  const isPureUnmodifiedDemo =
    tabs.length > 0 &&
    savedRevision === null &&
    tabs.every((t) => t.image.isDemo && !isTabSessionDirty(t));

  const isProjectSaved =
    Boolean(workspaceSaveSignature) &&
    lastSavedSignature !== null &&
    lastSavedSignature === workspaceSaveSignature;

  const hasUnsavedProjectChanges =
    tabs.length > 0 &&
    !isProjectSaved &&
    !isPureUnmodifiedDemo &&
    (lastSavedSignature !== null || anyTabHasUnsavedEdits);

  const saveStatus: SaveStatus = isSavingProject
    ? 'saving'
    : saveErrorMessage
      ? 'error'
      : isProjectSaved
        ? 'saved'
        : 'unsaved';

  // Persist lightweight view preferences (active tab, zoom/pan, AI export mode) for an already-saved project
  useEffect(() => {
    if (savedRevision === null || tabs.length === 0) return;
    const timer = window.setTimeout(() => {
      saveLightweightViewPrefs(sessionProjectId, tabs, activeTabId, aiExportMode);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [activeTabId, aiExportMode, savedRevision, sessionProjectId, tabs]);

  const activeExportPlan = useMemo(
    () =>
      image
        ? computeExportCanvasPlan(image.width, image.height, cropRect)
        : {
            cropBox: { x: 0, y: 0, width: 0, height: 0, isCropped: false },
            outWidth: 0,
            outHeight: 0,
            scaleX: 1,
            scaleY: 1,
            safeScale: 1,
            scaleApplied: false,
          },
    [cropRect, image]
  );

  const currentPromptSignature = useMemo(
    () =>
      buildPromptSignature(image?.src, annotations, cropRect, aiExportMode),
    [aiExportMode, annotations, cropRect, image?.src]
  );

  const isCopied =
    Boolean(activeTabId) &&
    Boolean(currentPromptSignature) &&
    copiedState?.tabId === activeTabId &&
    copiedState?.signature === currentPromptSignature;

  useEffect(() => {
    if (!isCopied) {
      setToast((prev) => (prev?.kind === 'copy' ? null : prev));
    }
  }, [isCopied]);

  const showToast = useCallback(
    (
      text: string,
      tone: 'info' | 'error' = 'info',
      kind: 'copy' | 'general' = 'general'
    ) => {
      setToast({ text, tone, kind });
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 3800);
    },
    []
  );

  const cursorKey = (tId: string, aId: string) =>
    `${sessionProjectIdRef.current}::${tId}::${aId}`;

  const handleRecordCursor = useCallback(
    (tId: string, aId: string, range: TextCursorRange) => {
      cursorMapRef.current[cursorKey(tId, aId)] = range;
    },
    []
  );

  const handleAdvanceCursor = useCallback(
    (tId: string, aId: string, nextPos: number) => {
      cursorMapRef.current[cursorKey(tId, aId)] = {
        start: nextPos,
        end: nextPos,
      };
    },
    []
  );

  const {
    listeningAnnotationId,
    interimPreview,
    pendingConsentAnnotationId,
    toggleVoiceForAnnotation,
    stopListening,
    cancelListening,
    abortListeningSilently,
    finishListeningOnTabSwitch,
    confirmOnlineConsent,
    declineOnlineConsent,
  } = useSpeechInput({
    tabs,
    activeTabId,
    getCursorForAnnotation: (tId, aId) =>
      cursorMapRef.current[cursorKey(tId, aId)] ?? null,
    advanceCursorForAnnotation: handleAdvanceCursor,
    onCommitVoiceTextToTab: applyVoiceTextToTab,
    onNotify: (msg, tone) => showToast(msg, tone),
  });

  const activeScopeTargetId =
    scopeTarget && scopeTarget.tabId === activeTabId
      ? scopeTarget.annotationId
      : null;

  useEffect(() => {
    if (toolMode !== 'rect' && toolMode !== 'draw') return;
    if (
      !image ||
      !activeScopeTargetId ||
      !annotations.some((a) => a.id === activeScopeTargetId)
    ) {
      setToolMode('select');
      setScopeTarget(null);
    }
  }, [activeScopeTargetId, annotations, image, toolMode]);

  const handleCancelToolMode = useCallback(() => {
    setToolMode('select');
    setScopeTarget(null);
  }, []);

  const handleToggleAnnotationsVisibility = useCallback(() => {
    setShowAnnotations((prev) => {
      const next = !prev;
      if (!next && (toolMode === 'point' || toolMode === 'rect' || toolMode === 'draw')) {
        setToolMode('select');
        setScopeTarget(null);
      }
      return next;
    });
  }, [toolMode]);

  const handleSelectTool = useCallback(
    (mode: ToolMode) => {
      if (mode === 'point' || mode === 'rect' || mode === 'draw') {
        if (!showAnnotations) {
          setShowAnnotations(true);
        }
      }

      if (mode === 'select' || mode === 'point' || mode === 'crop') {
        setToolMode(mode);
        setScopeTarget(null);
        return;
      }

      // 'rect' or 'draw' requires an active tab AND a selected annotation
      if (!activeTab || annotations.length === 0) {
        showToast(
          mode === 'draw'
            ? '当前图片暂无批注，请先点击底部「批注」在目标上加点，再用「画线」圈出范围'
            : '当前图片暂无批注，请先点击底部「批注」在目标上加点，再用「框选」添加范围'
        );
        return;
      }

      const target = activeId
        ? annotations.find((a) => a.id === activeId)
        : null;
      if (!target) {
        showToast(
          mode === 'draw'
            ? '请先选中一条已有批注（或用「批注」新增编号），再使用「画线」添加范围'
            : '请先选中一条已有批注（或用「批注」新增编号），再使用「框选」添加范围'
        );
        return;
      }

      setScopeTarget({ tabId: activeTab.tabId, annotationId: target.id });
      setToolMode(mode);
    },
    [activeId, activeTab, annotations, showAnnotations, showToast]
  );

  const handleAddAnnotationAndReveal = useCallback(
    (origX: number, origY: number) => {
      addAnnotation(origX, origY);
      if (isDrawerLayout) {
        setNotesDrawerOpen(true);
      }
    },
    [addAnnotation, isDrawerLayout]
  );

  const handleStartRedrawScope = useCallback(
    (id: string, preferredKind: ScopeShape['kind']) => {
      if (!activeTab) return;
      const exists = annotations.some((a) => a.id === id);
      if (!exists) return;
      if (!showAnnotations) setShowAnnotations(true);
      setActiveId(id);
      setScopeTarget({ tabId: activeTab.tabId, annotationId: id });
      setToolMode(preferredKind === 'rect' ? 'rect' : 'draw');
      if (isDrawerLayout) {
        setNotesDrawerOpen(false);
      }
    },
    [activeTab, annotations, isDrawerLayout, setActiveId, showAnnotations]
  );

  const handleRemoveScope = useCallback(
    (id: string) => {
      setScopeShape(id, undefined);
      if (activeScopeTargetId === id) {
        setToolMode('select');
        setScopeTarget(null);
      }
      showToast('已移除关联范围，已恢复为“仅此对象”（可点击撤销恢复）');
    },
    [activeScopeTargetId, setScopeShape, showToast]
  );

  const handleCommitScopeShape = useCallback(
    (targetId: string, shape: ScopeShape) => {
      if (
        !activeTabId ||
        !scopeTarget ||
        scopeTarget.tabId !== activeTabId ||
        scopeTarget.annotationId !== targetId
      ) {
        return;
      }
      setScopeShape(targetId, shape);
      setActiveId(targetId);
      setToolMode('select');
      setScopeTarget(null);
    },
    [activeTabId, scopeTarget, setActiveId, setScopeShape]
  );

  const handleSelectAnnotation = useCallback(
    (id: string | null) => {
      setActiveId(id);
      if (
        (toolMode === 'rect' || toolMode === 'draw') &&
        activeScopeTargetId &&
        activeScopeTargetId !== id
      ) {
        setToolMode('select');
        setScopeTarget(null);
      }
    },
    [activeScopeTargetId, setActiveId, toolMode]
  );

  const handleConfirmCrop = useCallback(
    (nextCrop: CropRect | undefined) => {
      if (!activeTab || !image) return;
      setCropRect(nextCrop);
      setToolMode('select');
      setScopeTarget(null);
      updateTabViewState(activeTab.tabId, {
        zoomMode: 'fit',
        scrollLeft: 0,
        scrollTop: 0,
      });
      if (nextCrop) {
        const box = getCropPixelBox(image.width, image.height, nextCrop);
        showToast(
          `已裁剪为 ${box.width}×${box.height} px（非破坏性裁剪，随时可恢复原图或撤销）`
        );
      } else {
        showToast('选区为完整原图尺寸，已退出裁剪模式');
      }
    },
    [activeTab, image, setCropRect, showToast, updateTabViewState]
  );

  const handleRestoreOriginalCrop = useCallback(() => {
    if (!activeTab || !cropRect) return;
    setCropRect(undefined);
    setToolMode('select');
    setScopeTarget(null);
    updateTabViewState(activeTab.tabId, {
      zoomMode: 'fit',
      scrollLeft: 0,
      scrollTop: 0,
    });
    showToast('已恢复完整原图（已有批注与关联范围位置均保持准确）');
  }, [activeTab, cropRect, setCropRect, showToast, updateTabViewState]);

  /**
   * Executes the actual IndexedDB write (used by manual Save/⌘S, 2s debounced Auto-Save,
   * and "Save as new project copy"). Snapshots project ID & tabs to prevent cross-project writes.
   */
  const executeSaveProject = useCallback(
    async (
      allowOverwrite: boolean,
      trigger: 'manual' | 'auto' = 'manual',
      options?: { saveAsNewCopy?: boolean }
    ): Promise<SaveCheckOutcome> => {
      const snapTabs = tabsRef.current;
      if (snapTabs.length === 0) return { status: 'not_needed' };
      const snapPptSession =
        sessionProjectTypeRef.current === 'ppt' ? pptSessionRef.current : null;
      if (inFlightSaveRef.current) {
        await inFlightSaveRef.current;
      }

      const saveAsNewCopy = Boolean(options?.saveAsNewCopy);
      const origProjectId = sessionProjectIdRef.current;
      const snapProjectId = saveAsNewCopy ? generateUid('proj') : origProjectId;
      const snapProjectName = saveAsNewCopy
        ? sessionProjectNameRef.current
          ? `${sessionProjectNameRef.current} (副本)`
          : undefined
        : sessionProjectNameRef.current ?? undefined;
      const snapRevision = saveAsNewCopy ? null : savedRevisionRef.current;
      const snapActiveTabId = activeTabIdRef.current;
      const snapAiMode = aiExportModeRef.current;
      const sigAtSaveStart = computeWorkspaceSaveSignature(snapTabs);

      if (
        trigger === 'auto' &&
        !saveAsNewCopy &&
        !allowOverwrite &&
        lastSavedSignatureRef.current === sigAtSaveStart &&
        savedRevisionRef.current !== null &&
        !saveErrorMessageRef.current
      ) {
        return { status: 'saved' };
      }

      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }

      let outcome: SaveCheckOutcome = {
        status: 'failed',
        message: '无法写入浏览器本地存储',
      };
      const run = (async () => {
        setIsSavingProject(true);
        if (trigger === 'manual' || saveAsNewCopy) {
          saveErrorMessageRef.current = null;
          setSaveErrorMessage(null);
        }
        try {
          if (trigger === 'auto' && !allowOverwrite && !saveAsNewCopy) {
            const check = await checkWorkspaceSaveConflict(
              snapProjectId,
              snapRevision
            );
            if (check.status === 'stale_window_revision') {
              const msg =
                '检测到另一标签页已更新此项目，请点击手动保存确认覆盖或另存为新项目';
              if (sessionProjectIdRef.current === origProjectId) {
                saveErrorMessageRef.current = msg;
                setSaveErrorMessage(msg);
                showToast(
                  '自动保存已暂停：另一标签页更新了该项目，当前草稿已保留',
                  'error'
                );
              }
              outcome = {
                status: 'conflict_stale',
                existing: check.existing,
                message: msg,
              };
              return;
            }
            if (check.status === 'deleted_in_other_window') {
              const msg =
                '原项目已在其他窗口中被删除，已阻止自动重建。您可以另存为新项目或导出 .micr 备份。';
              if (sessionProjectIdRef.current === origProjectId) {
                saveErrorMessageRef.current = msg;
                setSaveErrorMessage(msg);
                showToast(
                  '自动保存已暂停：原项目已在其他窗口删除，当前草稿已保留',
                  'error'
                );
              }
              outcome = {
                status: 'conflict_deleted',
                message: msg,
              };
              return;
            }
          }

          const pptCoverThumb = snapPptSession
            ? snapPptSession.renderCache.getCachedThumb(
                snapPptSession.deck.slides[0]?.slideId ?? ''
              )?.blob ??
              snapPptSession.renderCache.getCachedStage(
                snapPptSession.deck.slides[0]?.slideId ?? ''
              )?.blob
            : undefined;

          const summary = await saveWorkspaceToIndexedDB(
            snapTabs,
            snapActiveTabId,
            snapAiMode,
            {
              projectId: snapProjectId,
              projectName: snapProjectName,
              expectedBaseRevision: snapRevision,
              allowOverwrite: saveAsNewCopy ? false : allowOverwrite,
              ...(snapPptSession
                ? {
                    pptOptions: {
                      originalFileName: snapPptSession.fileName,
                      sourceBlob: snapPptSession.sourceBlob,
                      slideWidth: snapPptSession.deck.slideWidth,
                      slideHeight: snapPptSession.deck.slideHeight,
                      aspectRatioLabel: snapPptSession.deck.aspectRatioLabel,
                      coverThumbBlob: pptCoverThumb,
                      expectedSlideIds: snapPptSession.deck.slides.map(
                        (s) => s.slideId
                      ),
                    },
                  }
                : {}),
            }
          );

          // Guard against project switch completing while save was in flight
          if (sessionProjectIdRef.current !== origProjectId) {
            await refreshRecentProjects();
            outcome = { status: 'saved' };
            return;
          }

          sessionProjectIdRef.current = summary.projectId;
          sessionProjectNameRef.current = summary.projectName;
          savedRevisionRef.current = summary.revision;
          lastSavedSignatureRef.current = sigAtSaveStart;
          saveErrorMessageRef.current = null;

          setSessionProjectId(summary.projectId);
          setSessionProjectName(summary.projectName);
          setSavedRevision(summary.revision);
          setLastSavedSignature(sigAtSaveStart);
          setSaveErrorMessage(null);
          await refreshRecentProjects();
          outcome = { status: 'saved' };

          const unit = snapPptSession ? '页幻灯片' : '张图片';
          if (saveAsNewCopy) {
            showToast(
              `已另存为独立新项目「${summary.projectName}」（共 ${summary.imageCount} ${unit}）`
            );
          } else if (trigger === 'manual') {
            showToast(
              allowOverwrite
                ? `已更新保存项目「${summary.projectName}」（共 ${summary.imageCount} ${unit}）`
                : `内容已保存到「最近项目」（${summary.projectName}，共 ${summary.imageCount} ${unit}）`
            );
          }
        } catch (err) {
          if (isProjectDeletedInOtherWindowError(err)) {
            const msg = err instanceof Error ? err.message : '原项目已在其他窗口被删除';
            if (sessionProjectIdRef.current === origProjectId) {
              saveErrorMessageRef.current = msg;
              setSaveErrorMessage(msg);
            }
            showToast(`保存已拦截：${msg}`, 'error');
            outcome = { status: 'conflict_deleted', message: msg };
            return;
          }
          if (isProjectRevisionConflictError(err)) {
            const msg =
              err instanceof Error
                ? err.message
                : '检测到另一窗口已更新该项目存档，需确认后才能覆盖';
            if (sessionProjectIdRef.current === origProjectId) {
              saveErrorMessageRef.current = msg;
              setSaveErrorMessage(msg);
            }
            showToast(`保存已拦截：${msg}`, 'error');
            outcome = { status: 'conflict_stale', message: msg };
            return;
          }
          const msg = isQuotaExceededError(err)
            ? '浏览器本地存储空间不足，已保留上一次有效存档。请导出 .micr 备份或清理旧项目。'
            : err instanceof Error
              ? err.message
              : '无法写入浏览器本地存储';
          if (sessionProjectIdRef.current === origProjectId) {
            saveErrorMessageRef.current = msg;
            setSaveErrorMessage(msg);
          }
          showToast(`保存失败：${msg}`, 'error');
          outcome = { status: 'failed', message: msg };
        } finally {
          setIsSavingProject(false);
        }
      })();

      inFlightSaveRef.current = run;
      try {
        await run;
      } finally {
        if (inFlightSaveRef.current === run) {
          inFlightSaveRef.current = null;
        }
      }
      return outcome;
    },
    [refreshRecentProjects, showToast]
  );

  /**
   * Unified save guard shared by ALL workspace-replacing operations (Return Home,
   * Open Recent Project, Import .micr). Distinguishes not_needed / saved / conflict / failed,
   * and re-checks latest edits if the user typed while an auto-save was in flight.
   */
  const ensureCurrentWorkspaceSavedBeforeSwitch =
    useCallback(async (): Promise<SaveCheckOutcome> => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      if (inFlightSaveRef.current) {
        await inFlightSaveRef.current;
      }
      const curTabs = tabsRef.current;
      if (curTabs.length === 0) return { status: 'not_needed' };
      const pureDemo =
        savedRevisionRef.current === null &&
        curTabs.every((t) => t.image.isDemo && !isTabSessionDirty(t));
      if (pureDemo) return { status: 'not_needed' };

      for (let attempt = 0; attempt < 3; attempt++) {
        const latestTabs = tabsRef.current;
        if (latestTabs.length === 0) return { status: 'not_needed' };
        const latestSig = computeWorkspaceSaveSignature(latestTabs);
        const needsSave =
          savedRevisionRef.current === null ||
          !latestSig ||
          latestSig !== lastSavedSignatureRef.current ||
          Boolean(saveErrorMessageRef.current);
        if (!needsSave) {
          return { status: 'saved' };
        }
        const res = await executeSaveProject(false, 'auto');
        if (res.status !== 'saved') {
          return res;
        }
      }

      return { status: 'saved' };
    }, [executeSaveProject]);

  // Clear previous save error as soon as the user performs a new effective edit
  useEffect(() => {
    if (saveErrorMessage && workspaceSaveSignature) {
      saveErrorMessageRef.current = null;
      setSaveErrorMessage(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceSaveSignature]);

  // Debounced 2-second auto-save after effective edits (skips untouched demo & active speech)
  useEffect(() => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (
      tabs.length === 0 ||
      isPureUnmodifiedDemo ||
      isProjectSaved ||
      isSavingProject ||
      isRestoringProjectId !== null ||
      listeningAnnotationId !== null ||
      Boolean(pendingConfirm) ||
      Boolean(saveErrorMessage)
    ) {
      return;
    }

    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      void executeSaveProject(false, 'auto');
    }, 2000);

    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [
    executeSaveProject,
    isProjectSaved,
    isPureUnmodifiedDemo,
    isRestoringProjectId,
    isSavingProject,
    listeningAnnotationId,
    pendingConfirm,
    saveErrorMessage,
    tabs.length,
    workspaceSaveSignature,
  ]);

  /**
   * Pre-checks IndexedDB for stale multi-window edits on the SAME project before saving.
   * New projects always save as a fresh Recent Project entry without overwriting older projects.
   */
  const handleSaveProject = useCallback(async () => {
    if (tabs.length === 0 || isSavingProject) return;
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    try {
      const check = await checkWorkspaceSaveConflict(
        sessionProjectId,
        savedRevision
      );
      if (check.status === 'stale_window_revision') {
        setPendingConfirm({
          type: 'overwrite_saved_project',
          existing: check.existing,
        });
        return;
      }
      if (check.status === 'deleted_in_other_window') {
        const msg =
          '该项目在浏览器中的存档已被其他窗口删除，系统已阻止自动重建。您可以将当前草稿另存为新项目，或导出 .micr 备份。';
        saveErrorMessageRef.current = msg;
        setSaveErrorMessage(msg);
        setPendingConfirm({
          type: 'project_deleted_in_other_window',
          errorMessage: msg,
        });
        return;
      }
      await executeSaveProject(false, 'manual');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : '检查本地存档状态失败';
      saveErrorMessageRef.current = msg;
      setSaveErrorMessage(msg);
      showToast(`保存失败：${msg}`, 'error');
    }
  }, [
    executeSaveProject,
    isSavingProject,
    savedRevision,
    sessionProjectId,
    showToast,
    tabs.length,
  ]);

  const handleOpenRecentProject = useCallback(
    async (projectId: string, options?: { skipSaveGuard?: boolean }) => {
      if (isRestoringProjectId !== null) return;
      if (!options?.skipSaveGuard && tabsRef.current.length > 0) {
        const guard = await ensureCurrentWorkspaceSavedBeforeSwitch();
        if (
          guard.status === 'conflict_stale' ||
          guard.status === 'conflict_deleted' ||
          guard.status === 'failed'
        ) {
          setPendingConfirm({
            type: 'workspace_switch_blocked',
            target: { kind: 'open_recent_project', projectId },
            reason: guard.status,
            errorMessage: guard.message,
            existing:
              guard.status === 'conflict_stale' ? guard.existing : undefined,
          });
          return;
        }
      }
      setIsRestoringProjectId(projectId);
      try {
        const restored = await loadProjectFromIndexedDB(projectId);
        disposePptSession();
        finishListeningOnTabSwitch();
        setToolMode('select');
        setScopeTarget(null);
        setAiExportMode(restored.aiExportMode);

        if (
          restored.projectType === 'ppt' &&
          restored.pptSourceBlob &&
          restored.pptMeta
        ) {
          const buf = await restored.pptSourceBlob.arrayBuffer();
          const deck = await parsePptxBuffer(buf, {
            fileName: restored.pptMeta.originalFileName,
          });
          const renderCache = new PptxRenderCache(deck);

          const unmatchedSlides = detectUnmatchedPptSlides(
            deck.slides.map((s) => s.slideId),
            restored.tabs.map((t) => ({
              tabId: t.tabId,
              displayName: t.displayName,
              annotations: t.history.present,
            }))
          );

          const savedTabById = new Map(
            restored.tabs.map((t) => [t.tabId, t])
          );
          const targetActiveId =
            restored.activeTabId &&
            deck.slides.some((s) => s.slideId === restored.activeTabId)
              ? restored.activeTabId
              : deck.slides[0].slideId;
          const activeIdx = Math.max(
            0,
            deck.slides.findIndex((s) => s.slideId === targetActiveId)
          );

          const activeStage = await renderCache.renderStage(activeIdx);
          const firstThumb = await renderCache.renderThumb(0);
          const stageSize = computePptxRenderPixelSize(
            deck.slideWidth,
            deck.slideHeight
          );

          const mergedTabs = deck.slides.map((slide, idx) => {
            const saved = savedTabById.get(slide.slideId);
            const isActiveSlide = idx === activeIdx;
            const displayLabel =
              saved?.displayName ||
              (slide.title && slide.title !== `第 ${slide.slideNumber} 页`
                ? `第 ${slide.slideNumber} 页 · ${slide.title}`
                : `第 ${slide.slideNumber} 页`);
            return createImageTabSession(
              {
                src: isActiveSlide ? activeStage.url : '',
                name: slide.title,
                width: isActiveSlide ? activeStage.width : stageSize.pixelWidth,
                height: isActiveSlide
                  ? activeStage.height
                  : stageSize.pixelHeight,
                logicalWidth: deck.slideWidth,
                logicalHeight: deck.slideHeight,
                blob: isActiveSlide ? activeStage.blob : undefined,
              },
              saved?.history.present ?? [],
              slide.slideId,
              saved?.history.cropRect,
              saved?.viewState,
              saved?.history.activeId ?? null,
              displayLabel
            );
          });

          const sig = computeWorkspaceSaveSignature(mergedTabs);
          const restoredDoc: PptDocumentSession = {
            projectId: restored.projectId,
            projectName: restored.projectName,
            displayLabel: restored.pptMeta.originalFileName,
            fileName: restored.pptMeta.originalFileName,
            sourceBlob: restored.pptSourceBlob,
            deck,
            renderCache,
            tabs: mergedTabs,
            activeSlideTabId: targetActiveId,
            thumbs: { [deck.slides[0].slideId]: firstThumb.url },
            savedRevision: restored.revision,
            lastSavedSignature: sig,
            saveErrorMessage: null,
            aiExportMode: restored.aiExportMode,
            lastActivatedAt: Date.now(),
          };

          setSessionProjectType('ppt');
          sessionProjectTypeRef.current = 'ppt';
          pptDocsRef.current = [restoredDoc];
          activePptProjectIdRef.current = restoredDoc.projectId;
          pptSessionRef.current = restoredDoc;
          setPptDocs([restoredDoc]);
          setActivePptProjectId(restoredDoc.projectId);
          setPptThumbs(restoredDoc.thumbs);
          restoreWorkspaceTabs(mergedTabs, targetActiveId);
          sessionProjectIdRef.current = restored.projectId;
          sessionProjectNameRef.current = restored.projectName;
          savedRevisionRef.current = restored.revision;
          lastSavedSignatureRef.current = sig;
          saveErrorMessageRef.current = null;
          setSessionProjectId(restored.projectId);
          setSessionProjectName(restored.projectName);
          setSavedRevision(restored.revision);
          setSaveErrorMessage(null);
          setLastSavedSignature(sig);
          if (unmatchedSlides.length > 0) {
            const totalUnmatchedAnn = unmatchedSlides.reduce(
              (sum, u) => sum + u.annotations.length,
              0
            );
            setUnmatchedPptRecovery({
              projectName: restored.projectName,
              unmatched: unmatchedSlides,
              reportText: formatUnmatchedPptAnnotationsText(
                restored.projectName,
                unmatchedSlides
              ),
              totalAnnotations: totalUnmatchedAnn,
            });
            showToast(
              `检测到 ${unmatchedSlides.length} 个未匹配原稿的异常页（含 ${totalUnmatchedAnn} 条批注），已保留原存档，可单独提取文字`,
              'error'
            );
          } else {
            showToast(
              `已打开演示文稿项目「${restored.projectName}」（共 ${deck.slideCount} 页）`
            );
          }
          return;
        }

        restoreWorkspaceTabs(restored.tabs, restored.activeTabId);
        const sig = computeWorkspaceSaveSignature(restored.tabs);
        sessionProjectIdRef.current = restored.projectId;
        sessionProjectNameRef.current = restored.projectName;
        savedRevisionRef.current = restored.revision;
        lastSavedSignatureRef.current = sig;
        saveErrorMessageRef.current = null;
        setSessionProjectId(restored.projectId);
        setSessionProjectName(restored.projectName);
        setSavedRevision(restored.revision);
        setSaveErrorMessage(null);
        setLastSavedSignature(sig);
        showToast(
          `已打开最近项目「${restored.projectName}」（共 ${restored.tabs.length} 张图片）`
        );
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : '打开本地项目失败';
        showToast(msg, 'error');
        void refreshRecentProjects();
      } finally {
        setIsRestoringProjectId(null);
      }
    },
    [
      ensureCurrentWorkspaceSavedBeforeSwitch,
      finishListeningOnTabSwitch,
      isRestoringProjectId,
      refreshRecentProjects,
      restoreWorkspaceTabs,
      showToast,
    ]
  );

  const handleRenameRecentProject = useCallback(
    async (projectId: string, newName: string) => {
      try {
        const updated = await renameSavedProject(projectId, newName);
        if (sessionProjectIdRef.current === projectId) {
          setSessionProjectName(updated.projectName);
          setSavedRevision(updated.revision);
        }
        await refreshRecentProjects();
        showToast(`项目已重命名为「${updated.projectName}」`);
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : '重命名项目失败',
          'error'
        );
      }
    },
    [refreshRecentProjects, showToast]
  );

  const handleDuplicateRecentProject = useCallback(
    async (projectId: string) => {
      try {
        const created = await duplicateSavedProject(projectId);
        await refreshRecentProjects();
        showToast(`已复制项目「${created.projectName}」`);
      } catch (err) {
        const msg = isQuotaExceededError(err)
          ? '浏览器本地存储空间不足，无法复制项目。请先导出 .micr 备份或清理旧项目。'
          : err instanceof Error
            ? err.message
            : '复制项目失败';
        showToast(msg, 'error');
      }
    },
    [refreshRecentProjects, showToast]
  );

  const handleExportActiveProjectFile = useCallback(async () => {
    if (tabs.length === 0 || isExporting) return;
    setIsExporting(true);
    try {
      try {
        const { blob, filename } = await buildMicrBlobFromActiveWorkspace({
          projectId: sessionProjectId,
          projectName: sessionProjectName,
          projectType: sessionProjectType,
          tabs,
          activeTabId,
          aiExportMode,
          ...(sessionProjectType === 'ppt' && pptSession
            ? {
                pptSource: {
                  originalFileName: pptSession.fileName,
                  sourceBlob: pptSession.sourceBlob,
                  slideWidth: pptSession.deck.slideWidth,
                  slideHeight: pptSession.deck.slideHeight,
                  aspectRatioLabel: pptSession.deck.aspectRatioLabel,
                  expectedSlideIds: pptSession.deck.slides.map(
                    (s) => s.slideId
                  ),
                },
              }
            : {}),
        });
        triggerFileDownload(blob, filename);
        showToast(
          sessionProjectType === 'ppt'
            ? `已导出 PPT 项目文件：${filename}（含原始 PPTX 及全部 ${tabs.length} 页批注）`
            : `已导出可编辑项目文件：${filename}（含 ${tabs.length} 张原图及完整批注）`
        );
      } catch (err) {
        if (
          isMicrLimitExceededError(err) &&
          (err.kind === 'image_count' || err.kind === 'archive_bytes')
        ) {
          const volumes = await buildSplitMicrBlobsFromActiveWorkspace({
            projectId: sessionProjectId,
            projectName: sessionProjectName,
            tabs,
            activeTabId,
            aiExportMode,
          });
          volumes.forEach((vol) => triggerFileDownload(vol.blob, vol.filename));
          showToast(
            `当前项目超出单份 .micr 上限（${tabs.length} 张），已自动无损拆分为 ${volumes.length} 份可独立重新导入的 .micr 备份文件`
          );
          return;
        }
        throw err;
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '导出 .micr 项目文件失败',
        'error'
      );
    } finally {
      setIsExporting(false);
    }
  }, [
    activeTabId,
    aiExportMode,
    isExporting,
    pptSession,
    sessionProjectId,
    sessionProjectName,
    sessionProjectType,
    showToast,
    tabs,
  ]);

  const handleDownloadOriginalPptx = useCallback(() => {
    const session = pptSessionRef.current;
    if (!session) return;
    triggerFileDownload(session.sourceBlob, session.fileName);
    showToast(`已原样下载原始 PPTX 原稿：${session.fileName}`);
  }, [showToast]);

  const handleExportRecentProject = useCallback(
    async (project: SavedProjectSummary) => {
      try {
        const { record, blobs, pptSourceBlob } = await readRawProjectWithBlobs(
          project.projectId
        );
        try {
          const { blob, filename } = await buildMicrBlobFromStoredProject(
            record,
            blobs,
            pptSourceBlob
          );
          triggerFileDownload(blob, filename);
          showToast(`已导出项目文件：${filename}`);
        } catch (err) {
          if (
            isMicrLimitExceededError(err) &&
            (err.kind === 'image_count' || err.kind === 'archive_bytes')
          ) {
            const volumes = await buildSplitMicrBlobsFromStoredProject(
              record,
              blobs
            );
            volumes.forEach((vol) => triggerFileDownload(vol.blob, vol.filename));
            showToast(
              `项目「${project.projectName}」超出单份 .micr 上限（${record.images.length} 张），已无损拆分为 ${volumes.length} 份可独立导入的 .micr 备份文件`
            );
            return;
          }
          throw err;
        }
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : '导出 .micr 项目文件失败',
          'error'
        );
      }
    },
    [showToast]
  );

  const handleImportMicrFile = useCallback(
    async (file: File, options?: { skipSaveGuard?: boolean }) => {
      try {
        if (!options?.skipSaveGuard && tabsRef.current.length > 0) {
          const guard = await ensureCurrentWorkspaceSavedBeforeSwitch();
          if (
            guard.status === 'conflict_stale' ||
            guard.status === 'conflict_deleted' ||
            guard.status === 'failed'
          ) {
            setPendingConfirm({
              type: 'workspace_switch_blocked',
              target: { kind: 'import_micr', file },
              reason: guard.status,
              errorMessage: guard.message,
              existing:
                guard.status === 'conflict_stale' ? guard.existing : undefined,
            });
            return;
          }
        }
        const parsed = await parseMicrProjectFile(file);
        const created = await importProjectToIndexedDB(parsed);
        await refreshRecentProjects();
        await handleOpenRecentProject(created.projectId, {
          skipSaveGuard: true,
        });
        // Only show generic success toast when no unmatched-slide warning was raised
        if (parsed.projectType !== 'ppt') {
          showToast(
            `已导入独立项目「${created.projectName}」（共 ${created.imageCount} 张图片、${created.annotationCount} 条批注）`
          );
        }
      } catch (err) {
        const msg = isQuotaExceededError(err)
          ? '浏览器本地存储空间不足，无法导入该项目。请先清理旧项目后重试。'
          : err instanceof Error
            ? err.message
            : '导入 .micr 项目文件失败';
        showToast(msg, 'error');
      }
    },
    [
      ensureCurrentWorkspaceSavedBeforeSwitch,
      handleOpenRecentProject,
      refreshRecentProjects,
      showToast,
    ]
  );

  const handleRequestDeleteRecentProject = useCallback(
    (project: SavedProjectSummary) => {
      setPendingConfirm({
        type: 'delete_recent_project',
        project,
      });
    },
    []
  );

  const handleAddImageFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;

      // Strict project-type isolation: never append standalone images into a PPT slide deck
      if (sessionProjectTypeRef.current === 'ppt' && tabsRef.current.length > 0) {
        showToast('请在图片项目中打开这张图', 'error');
        return;
      }

      // Enforce consistent project limits BEFORE adding images so exported .micr files
      // can always be re-imported without silent truncation or unexpected rejection.
      const currentCount = tabsRef.current.length;
      if (currentCount + files.length > MAX_MICR_IMAGE_COUNT) {
        const remaining = Math.max(0, MAX_MICR_IMAGE_COUNT - currentCount);
        showToast(
          remaining === 0
            ? `单项目最多支持 ${MAX_MICR_IMAGE_COUNT} 张图片（当前已满 ${currentCount} 张）。请保存并返回首页新建项目后再添加更多图片。`
            : `单项目最多支持 ${MAX_MICR_IMAGE_COUNT} 张图片（当前已有 ${currentCount} 张，最多还可添加 ${remaining} 张）。本次选择了 ${files.length} 张，未执行静默截断，请减少数量或新建项目。`,
          'error'
        );
        return;
      }

      const oversized = files.filter((f) => f.size > MAX_MICR_IMAGE_BYTES);
      const validSizedFiles = files.filter(
        (f) => f.size <= MAX_MICR_IMAGE_BYTES
      );
      if (oversized.length > 0 && validSizedFiles.length === 0) {
        showToast(
          `图片「${oversized[0].name}」超过 35 MiB 单图限制，无法加入项目`,
          'error'
        );
        return;
      }

      const settled = await Promise.allSettled(
        validSizedFiles.map((file) => loadImageFromFile(file))
      );

      const loadedImages: LoadedImage[] = [];
      const failedMessages: string[] = [];

      if (oversized.length > 0) {
        failedMessages.push(
          `${oversized.length} 张图片超过 35 MiB 单图限制`
        );
      }

      settled.forEach((res, idx) => {
        if (res.status === 'fulfilled') {
          loadedImages.push(res.value);
        } else {
          const reason =
            res.reason instanceof Error
              ? res.reason.message
              : `「${validSizedFiles[idx]?.name ?? '未知文件'}」导入失败`;
          failedMessages.push(reason);
        }
      });

      if (loadedImages.length > 0) {
        finishListeningOnTabSwitch();
        setToolMode('select');
        setScopeTarget(null);
        const created = appendImageTabs(loadedImages.map((img) => ({ image: img })));
        if (failedMessages.length === 0) {
          if (created.length === 1) {
            const first = created[0];
            showToast(
              `已打开图片：${first.displayName} (${first.image.width}×${first.image.height})`
            );
          } else {
            showToast(
              `已新增 ${created.length} 张图片标签，已切至「${created[0].displayName}」`
            );
          }
        } else {
          showToast(
            `已成功添加 ${created.length} 张图片；${failedMessages.length} 个文件失败（${failedMessages[0]}）`,
            'error'
          );
        }
      } else if (failedMessages.length > 0) {
        showToast(failedMessages[0], 'error');
      }
    },
    [appendImageTabs, finishListeningOnTabSwitch, showToast]
  );

  /**
   * Snapshots the currently active PPT document's live editor state back into `pptDocs`
   * without disposing its renderCache or losing undo/redo history, crop, zoom, or scroll.
   */
  const snapshotActivePptDoc = useCallback((): PptDocumentSession[] => {
    const activeIdNow = activePptProjectIdRef.current;
    if (!activeIdNow || sessionProjectTypeRef.current !== 'ppt') {
      return pptDocsRef.current;
    }
    const updated = pptDocsRef.current.map((doc) =>
      doc.projectId === activeIdNow
        ? {
            ...doc,
            projectName: sessionProjectNameRef.current ?? doc.projectName,
            tabs: tabsRef.current,
            activeSlideTabId:
              activeTabIdRef.current ?? doc.activeSlideTabId,
            thumbs: { ...doc.thumbs, ...pptThumbsRef.current },
            savedRevision: savedRevisionRef.current,
            lastSavedSignature: lastSavedSignatureRef.current,
            saveErrorMessage: saveErrorMessageRef.current,
            aiExportMode: aiExportModeRef.current,
          }
        : doc
    );
    pptDocsRef.current = updated;
    setPptDocs(updated);
    return updated;
  }, []);

  /**
   * Activates a PptDocumentSession from `pptDocs` into the live editor state,
   * restoring its own slides, last active slide, undo/redo history, zoom, and save status.
   * Enforces a bounded stage-bitmap cache (at most 3 most recently active docs keep full-res
   * stage bitmaps; older inactive docs evict stage bitmaps cleanly without losing any edits).
   */
  const activatePptDoc = useCallback(
    (doc: PptDocumentSession) => {
      const MAX_WARM_PPT_STAGE_DOCS = 3;
      const now = Date.now();
      let updatedList = pptDocsRef.current.map((d) =>
        d.projectId === doc.projectId ? { ...d, lastActivatedAt: now } : d
      );

      if (updatedList.length > MAX_WARM_PPT_STAGE_DOCS) {
        const sortedByRecency = [...updatedList].sort(
          (a, b) => b.lastActivatedAt - a.lastActivatedAt
        );
        const warmIds = new Set(
          sortedByRecency.slice(0, MAX_WARM_PPT_STAGE_DOCS).map((d) => d.projectId)
        );
        updatedList = updatedList.map((d) => {
          if (warmIds.has(d.projectId)) return d;
          d.renderCache.evictStageBitmaps();
          return {
            ...d,
            tabs: d.tabs.map((t) =>
              t.image.src || t.image.blob
                ? { ...t, image: { ...t.image, src: '', blob: undefined } }
                : t
            ),
          };
        });
      }

      const targetDoc =
        updatedList.find((d) => d.projectId === doc.projectId) ?? doc;
      pptDocsRef.current = updatedList;
      activePptProjectIdRef.current = targetDoc.projectId;
      pptSessionRef.current = targetDoc;
      sessionProjectTypeRef.current = 'ppt';

      sessionProjectIdRef.current = targetDoc.projectId;
      sessionProjectNameRef.current = targetDoc.projectName;
      savedRevisionRef.current = targetDoc.savedRevision;
      lastSavedSignatureRef.current = targetDoc.lastSavedSignature;
      saveErrorMessageRef.current = targetDoc.saveErrorMessage;
      aiExportModeRef.current = targetDoc.aiExportMode;

      setPptDocs(updatedList);
      setActivePptProjectId(targetDoc.projectId);
      setSessionProjectType('ppt');
      setSessionProjectId(targetDoc.projectId);
      setSessionProjectName(targetDoc.projectName);
      setSavedRevision(targetDoc.savedRevision);
      setLastSavedSignature(targetDoc.lastSavedSignature);
      setSaveErrorMessage(targetDoc.saveErrorMessage);
      setAiExportMode(targetDoc.aiExportMode);
      setPptThumbs(targetDoc.thumbs);
      setPptStageRenderingTabId(null);
      setCopiedState(null);
      restoreWorkspaceTabs(targetDoc.tabs, targetDoc.activeSlideTabId, {
        keepPreviousBlobUrls: true,
      });
    },
    [restoreWorkspaceTabs]
  );

  const handleSwitchPptDocument = useCallback(
    async (targetProjectId: string, options?: { skipSaveGuard?: boolean }) => {
      if (targetProjectId === activePptProjectIdRef.current) return;
      // Blur any active text input so uncommitted edits/IME states settle cleanly
      if (document.activeElement instanceof HTMLElement && isEditableElement(document.activeElement)) {
        document.activeElement.blur();
      }
      finishListeningOnTabSwitch();
      setToolMode('select');
      setScopeTarget(null);

      // Flush pending save for the outgoing PPT before switching
      if (!options?.skipSaveGuard && tabsRef.current.length > 0) {
        const guard = await ensureCurrentWorkspaceSavedBeforeSwitch();
        if (
          guard.status === 'conflict_stale' ||
          guard.status === 'conflict_deleted' ||
          guard.status === 'failed'
        ) {
          setPendingConfirm({
            type: 'workspace_switch_blocked',
            target: { kind: 'switch_ppt_doc', projectId: targetProjectId },
            reason: guard.status,
            errorMessage: guard.message,
            existing:
              guard.status === 'conflict_stale' ? guard.existing : undefined,
          });
          return;
        }
      }

      const latestDocs = snapshotActivePptDoc();
      const targetDoc = latestDocs.find((d) => d.projectId === targetProjectId);
      if (!targetDoc) return;
      activatePptDoc(targetDoc);
    },
    [
      activatePptDoc,
      ensureCurrentWorkspaceSavedBeforeSwitch,
      finishListeningOnTabSwitch,
      snapshotActivePptDoc,
    ]
  );

  const handleClosePptDocument = useCallback(
    async (targetProjectId: string, options?: { skipSaveGuard?: boolean }) => {
      const currentDocs = pptDocsRef.current;
      if (currentDocs.length <= 1) {
        await handleBackToHomeRef.current?.({
          skipSaveGuard: options?.skipSaveGuard,
        });
        return;
      }

      const isClosingActive = targetProjectId === activePptProjectIdRef.current;
      if (isClosingActive) {
        if (document.activeElement instanceof HTMLElement && isEditableElement(document.activeElement)) {
          document.activeElement.blur();
        }
        finishListeningOnTabSwitch();
        setToolMode('select');
        setScopeTarget(null);
        if (!options?.skipSaveGuard) {
          const guard = await ensureCurrentWorkspaceSavedBeforeSwitch();
          if (
            guard.status === 'conflict_stale' ||
            guard.status === 'conflict_deleted' ||
            guard.status === 'failed'
          ) {
            setPendingConfirm({
              type: 'workspace_switch_blocked',
              target: { kind: 'close_ppt_doc', projectId: targetProjectId },
              reason: guard.status,
              errorMessage: guard.message,
              existing:
                guard.status === 'conflict_stale' ? guard.existing : undefined,
            });
            return;
          }
        }
      }

      const latestDocs = snapshotActivePptDoc();
      const closingIdx = latestDocs.findIndex(
        (d) => d.projectId === targetProjectId
      );
      if (closingIdx < 0) return;

      const closingDoc = latestDocs[closingIdx];
      closingDoc.renderCache.dispose();

      const remaining = latestDocs.filter(
        (d) => d.projectId !== targetProjectId
      );
      pptDocsRef.current = remaining;
      setPptDocs(remaining);

      if (isClosingActive && remaining.length > 0) {
        const nextDoc = remaining[Math.min(closingIdx, remaining.length - 1)];
        activatePptDoc(nextDoc);
      }
      showToast(`已关闭演示文稿「${closingDoc.displayLabel}」`);
    },
    [
      activatePptDoc,
      ensureCurrentWorkspaceSavedBeforeSwitch,
      finishListeningOnTabSwitch,
      showToast,
      snapshotActivePptDoc,
    ]
  );

  const handleImportPptxFiles = useCallback(
    async (files: File[], options?: { replaceExisting?: boolean }) => {
      if (files.length === 0) return;
      const replaceExisting = Boolean(options?.replaceExisting);

      const createdDocs: PptDocumentSession[] = [];
      const failedMessages: string[] = [];
      let wasCancelled = false;

      const usedLabels = new Set(
        replaceExisting ? [] : pptDocsRef.current.map((d) => d.displayLabel)
      );

      for (const file of files) {
        if (file.name.toLowerCase().endsWith('.ppt')) {
          failedMessages.push(
            `「${file.name}」为旧版 .ppt 格式，请在 WPS 或 PowerPoint 中另存为 .pptx 后导入`
          );
          continue;
        }
        if (!file.name.toLowerCase().endsWith('.pptx')) {
          failedMessages.push(`「${file.name}」不是 .pptx 演示文稿`);
          continue;
        }

        const abortController = new AbortController();
        setPptxImportState({
          fileName: file.name,
          progress: {
            stage: 'unzip',
            current: 0,
            total: 1,
            message: '正在本地读取 PPTX 文件…',
          },
          abortController,
        });

        try {
          const arrayBuffer = await file.arrayBuffer();
          const deck = await parsePptxBuffer(arrayBuffer, {
            fileName: file.name,
            signal: abortController.signal,
            onProgress: (progress) => {
              setPptxImportState((prev) =>
                prev && prev.abortController === abortController
                  ? { ...prev, progress }
                  : prev
              );
            },
          });

          setPptxImportState((prev) =>
            prev && prev.abortController === abortController
              ? {
                  ...prev,
                  progress: {
                    stage: 'render',
                    current: 1,
                    total: deck.slideCount,
                    message: '正在渲染首页幻灯片…',
                  },
                }
              : prev
          );

          const renderCache = new PptxRenderCache(deck);
          const firstStage = await renderCache.renderStage(0, {
            signal: abortController.signal,
          });
          const firstThumb = await renderCache.renderThumb(0, {
            signal: abortController.signal,
          });

          const stageSize = computePptxRenderPixelSize(
            deck.slideWidth,
            deck.slideHeight
          );

          const slideTabs = deck.slides.map((slide, idx) => {
            const isFirst = idx === 0;
            const displayLabel =
              slide.title && slide.title !== `第 ${slide.slideNumber} 页`
                ? `第 ${slide.slideNumber} 页 · ${slide.title}`
                : `第 ${slide.slideNumber} 页`;
            return createImageTabSession(
              {
                src: isFirst ? firstStage.url : '',
                name: slide.title,
                width: isFirst ? firstStage.width : stageSize.pixelWidth,
                height: isFirst ? firstStage.height : stageSize.pixelHeight,
                logicalWidth: deck.slideWidth,
                logicalHeight: deck.slideHeight,
                blob: isFirst ? firstStage.blob : undefined,
              },
              [],
              slide.slideId,
              undefined,
              undefined,
              null,
              displayLabel
            );
          });

          const nextProjectId = generateUid('proj');
          const nextProjectName =
            file.name.replace(/\.pptx$/i, '').trim() || '未命名演示文稿';
          const docDisplayLabel = disambiguatePptDisplayLabel(
            file.name,
            usedLabels
          );
          usedLabels.add(docDisplayLabel);

          createdDocs.push({
            projectId: nextProjectId,
            projectName: nextProjectName,
            displayLabel: docDisplayLabel,
            fileName: file.name,
            sourceBlob: file,
            deck,
            renderCache,
            tabs: slideTabs,
            activeSlideTabId: slideTabs[0].tabId,
            thumbs: { [deck.slides[0].slideId]: firstThumb.url },
            savedRevision: null,
            lastSavedSignature: null,
            saveErrorMessage: null,
            aiExportMode: aiExportModeRef.current,
            lastActivatedAt: Date.now(),
          });
        } catch (err) {
          if (err instanceof PptxParseError && err.code === 'ABORTED') {
            wasCancelled = true;
            break;
          }
          const msg =
            err instanceof Error
              ? err.message
              : `「${file.name}」解析失败，请检查文件是否完整`;
          failedMessages.push(msg);
        } finally {
          setPptxImportState((prev) =>
            prev && prev.abortController === abortController ? null : prev
          );
        }
      }

      if (createdDocs.length > 0) {
        finishListeningOnTabSwitch();
        setToolMode('select');
        setScopeTarget(null);

        if (
          !replaceExisting &&
          sessionProjectTypeRef.current === 'ppt' &&
          pptDocsRef.current.length > 0
        ) {
          // Flush current doc save best-effort and snapshot before appending new docs
          await ensureCurrentWorkspaceSavedBeforeSwitch();
          const existingDocs = snapshotActivePptDoc();
          const mergedDocs = [...existingDocs, ...createdDocs];
          pptDocsRef.current = mergedDocs;
          setPptDocs(mergedDocs);
          activatePptDoc(createdDocs[0]);
        } else {
          disposePptSession();
          pptDocsRef.current = createdDocs;
          setPptDocs(createdDocs);
          activatePptDoc(createdDocs[0]);
        }

        if (createdDocs.length === 1 && failedMessages.length === 0) {
          const d = createdDocs[0];
          const noticeSuffix =
            d.deck.deckNotices.length > 0 ? `（${d.deck.deckNotices[0]}）` : '';
          showToast(
            `已打开演示文稿「${d.displayLabel}」（共 ${d.deck.slideCount} 页，${d.deck.aspectRatioLabel}）${noticeSuffix}`
          );
        } else if (failedMessages.length === 0) {
          showToast(
            `已添加 ${createdDocs.length} 份演示文稿，已切至「${createdDocs[0].displayLabel}」`
          );
        } else {
          showToast(
            `已成功添加 ${createdDocs.length} 份演示文稿；${failedMessages.length} 个文件失败（${failedMessages[0]}）`,
            'error'
          );
        }
      } else if (wasCancelled) {
        showToast('已取消导入演示文稿，当前内容已保留');
      } else if (failedMessages.length > 0) {
        setHomeNotice({ text: failedMessages[0], tone: 'error' });
        showToast(failedMessages[0], 'error');
      }
    },
    [
      activatePptDoc,
      disposePptSession,
      ensureCurrentWorkspaceSavedBeforeSwitch,
      finishListeningOnTabSwitch,
      showToast,
      snapshotActivePptDoc,
    ]
  );

  const handleImportPptxFile = useCallback(
    async (file: File) => {
      await handleImportPptxFiles([file], { replaceExisting: true });
    },
    [handleImportPptxFiles]
  );

  // Lazy-render active slide stage bitmap when user switches to an unrendered slide
  useEffect(() => {
    if (sessionProjectType !== 'ppt' || !pptSession || !activeTab) return;
    if (activeTab.image.src) return;
    const slideIndex = pptSession.deck.slides.findIndex(
      (s) => s.slideId === activeTab.tabId
    );
    if (slideIndex < 0) return;

    let cancelled = false;
    const targetDocId = pptSession.projectId;
    const targetTabId = activeTab.tabId;
    setPptStageRenderingTabId(targetTabId);

    void pptSession.renderCache
      .renderStage(slideIndex)
      .then((rendered) => {
        if (cancelled || activePptProjectIdRef.current !== targetDocId) return;
        updateTabImage(targetTabId, {
          src: rendered.url,
          blob: rendered.blob,
          width: rendered.width,
          height: rendered.height,
          logicalWidth: rendered.logicalWidth,
          logicalHeight: rendered.logicalHeight,
        });
      })
      .catch((err) => {
        if (cancelled || activePptProjectIdRef.current !== targetDocId) return;
        showToast(
          err instanceof Error
            ? `第 ${slideIndex + 1} 页渲染失败：${err.message}`
            : `第 ${slideIndex + 1} 页渲染失败`,
          'error'
        );
      })
      .finally(() => {
        if (!cancelled && activePptProjectIdRef.current === targetDocId) {
          setPptStageRenderingTabId((curr) =>
            curr === targetTabId ? null : curr
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab, pptSession, sessionProjectType, showToast, updateTabImage]);

  const handleRequestPptThumb = useCallback((slideIndex: number) => {
    const session = pptSessionRef.current;
    if (!session) return;
    const targetDocId = session.projectId;
    const slide = session.deck.slides[slideIndex];
    if (!slide) return;
    if (session.renderCache.getCachedThumb(slide.slideId)) return;

    void session.renderCache
      .renderThumb(slideIndex)
      .then((res) => {
        // Persist into owning document's thumbs map even if user switched docs
        pptDocsRef.current = pptDocsRef.current.map((d) =>
          d.projectId === targetDocId
            ? { ...d, thumbs: { ...d.thumbs, [slide.slideId]: res.url } }
            : d
        );
        if (activePptProjectIdRef.current !== targetDocId) return;
        setPptThumbs((prev) =>
          prev[slide.slideId] === res.url
            ? prev
            : { ...prev, [slide.slideId]: res.url }
        );
      })
      .catch(() => {
        // Non-fatal thumbnail error
      });
  }, []);

  const handleSelectIncomingFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const micrFiles = files.filter((f) => isMicrFile(f));
      const otherFiles = files.filter((f) => !isMicrFile(f));

      if (micrFiles.length > 0) {
        setHomeNotice(null);
        for (const mf of micrFiles) {
          await handleImportMicrFile(mf);
        }
        if (otherFiles.length > 0) {
          showToast('已优先导入 .micr 项目文件，如需添加其他图片请单独拖入');
        }
        return;
      }

      const classifyFile = (file: File): { formatIndex: number; ext: string } => {
        const ext = file.name.includes('.')
          ? file.name.toLowerCase().split('.').pop() ?? ''
          : '';
        if (
          ['png', 'jpg', 'jpeg', 'webp'].includes(ext) ||
          ['image/png', 'image/jpeg', 'image/webp'].includes(file.type)
        ) {
          return { formatIndex: 2, ext: ext || 'png' };
        }
        const matched = HOME_FORMATS.findIndex((f) => f.ext.includes(ext));
        return { formatIndex: matched, ext };
      };

      const classified = otherFiles.map((f) => ({ file: f, ...classifyFile(f) }));

      if (classified.some((item) => item.formatIndex === -1)) {
        const msg =
          '暂不支持该文件格式，请选择图片（PNG/JPG/WebP）、PPTX 或 .micr 项目文件';
        setHomeNotice({ text: msg, tone: 'error' });
        showToast(msg, 'error');
        return;
      }

      const uniqueFormats = new Set(classified.map((item) => item.formatIndex));
      if (
        uniqueFormats.size > 1 ||
        (classified[0].formatIndex !== 2 && classified.length > 1)
      ) {
        const msg = '可同时选择多张图片，文档请逐个添加';
        setHomeNotice({ text: msg, tone: 'error' });
        showToast(msg, 'error');
        return;
      }

      const targetFormatIdx = classified[0].formatIndex;
      const targetFormat = HOME_FORMATS[targetFormatIdx];
      setHomeSelectedFormatIndex(targetFormatIdx);

      // Image (PNG / JPG / JPEG / WebP)
      if (targetFormatIdx === 2) {
        if (
          tabsRef.current.length > 0 &&
          sessionProjectTypeRef.current === 'ppt'
        ) {
          showToast('请在图片项目中打开这张图', 'error');
          return;
        }
        setHomeNotice(null);
        await handleAddImageFiles(otherFiles);
        return;
      }

      // PPT (.pptx / legacy .ppt)
      if (targetFormatIdx === 3) {
        const pptFile = classified[0];
        if (pptFile.ext === 'ppt') {
          const msg =
            '暂不支持旧版 .ppt 格式，请在 WPS 或 PowerPoint 中另存为 .pptx 后导入';
          setHomeNotice({ text: msg, tone: 'error' });
          showToast(msg, 'error');
          return;
        }
        setHomeNotice(null);
        await handleImportPptxFile(pptFile.file);
        return;
      }

      // Word / PDF / Excel (preview selectable, not yet open)
      const msg = `${targetFormat.name} 标注功能暂未开放，当前版本支持图片（PNG / JPG / WebP）与 .micr 项目文件`;
      setHomeNotice({ text: msg, tone: 'info' });
      showToast(msg);
    },
    [handleAddImageFiles, handleImportMicrFile, handleImportPptxFile, showToast]
  );

  const handleLoadDemo = useCallback(async () => {
    try {
      const { image: demoImg, initialAnnotations } = await createDemoImage();
      finishListeningOnTabSwitch();
      setToolMode('select');
      setScopeTarget(null);
      appendImageTabs([{ image: demoImg, initialAnnotations }]);
      showToast('已加载示例图片（默认启用“选择”模式，点击底部「批注」可新增编号）');
    } catch (err) {
      const message = err instanceof Error ? err.message : '示例图加载失败';
      showToast(message, 'error');
    }
  }, [appendImageTabs, finishListeningOnTabSwitch, showToast]);

  const handleSwitchTab = useCallback(
    (nextTabId: string) => {
      if (nextTabId === activeTabId) return;
      finishListeningOnTabSwitch();
      setToolMode('select');
      setScopeTarget(null);
      switchActiveTab(nextTabId);
    },
    [activeTabId, finishListeningOnTabSwitch, switchActiveTab]
  );

  const handleBackToHome = useCallback(
    async (options?: { skipSaveGuard?: boolean }) => {
      if (tabsRef.current.length === 0 || isReturningHomeRef.current) return;
      finishListeningOnTabSwitch();

      if (options?.skipSaveGuard) {
        setToolMode('select');
        setScopeTarget(null);
        restoreWorkspaceTabs([], null);
        return;
      }

      isReturningHomeRef.current = true;
      setIsReturningHome(true);
      try {
        const guard = await ensureCurrentWorkspaceSavedBeforeSwitch();
        if (
          guard.status === 'conflict_stale' ||
          guard.status === 'conflict_deleted' ||
          guard.status === 'failed'
        ) {
          setPendingConfirm({
            type: 'workspace_switch_blocked',
            target: { kind: 'return_home' },
            reason: guard.status,
            errorMessage: guard.message,
            existing:
              guard.status === 'conflict_stale' ? guard.existing : undefined,
          });
          return;
        }

        setToolMode('select');
        setScopeTarget(null);
        restoreWorkspaceTabs([], null);
      } finally {
        isReturningHomeRef.current = false;
        setIsReturningHome(false);
      }
    },
    [
      ensureCurrentWorkspaceSavedBeforeSwitch,
      finishListeningOnTabSwitch,
      restoreWorkspaceTabs,
    ]
  );
  handleBackToHomeRef.current = handleBackToHome;

  const proceedWithWorkspaceSwitch = useCallback(
    async (target: WorkspaceSwitchTarget, skipSaveGuard: boolean) => {
      if (target.kind === 'return_home') {
        await handleBackToHome({ skipSaveGuard });
      } else if (target.kind === 'open_recent_project') {
        await handleOpenRecentProject(target.projectId, { skipSaveGuard });
      } else if (target.kind === 'import_micr') {
        await handleImportMicrFile(target.file, { skipSaveGuard });
      } else if (target.kind === 'switch_ppt_doc') {
        await handleSwitchPptDocument(target.projectId, { skipSaveGuard });
      } else if (target.kind === 'close_ppt_doc') {
        await handleClosePptDocument(target.projectId, { skipSaveGuard });
      }
    },
    [
      handleBackToHome,
      handleClosePptDocument,
      handleImportMicrFile,
      handleOpenRecentProject,
      handleSwitchPptDocument,
    ]
  );

  const handleRequestCloseTab = useCallback(
    (targetTabId: string) => {
      const targetTab = tabs.find((t) => t.tabId === targetTabId);
      if (!targetTab) return;

      // Last image in project: always save & return home instead of deleting the project's final image.
      // Deleting an entire project is intentionally isolated to Home -> Recent Projects menu.
      if (tabs.length <= 1) {
        void handleBackToHome();
        return;
      }

      // Multi-image project: explicit confirmation that this removes the image & its annotations from the project
      setPendingConfirm({
        type: 'remove_image_from_project',
        targetTabId: targetTab.tabId,
        targetTabName: targetTab.displayName,
        annotationCount: targetTab.history.present.length,
        isCropped: Boolean(targetTab.history.cropRect),
      });
    },
    [handleBackToHome, tabs]
  );

  const handleRequestClear = useCallback(() => {
    if (!activeTab || activeTab.history.present.length === 0) return;
    setPendingConfirm({
      type: 'clear_annotations',
      targetTabId: activeTab.tabId,
      targetTabName: activeTab.displayName,
      annotationCount: activeTab.history.present.length,
      isCropped: Boolean(activeTab.history.cropRect),
    });
  }, [activeTab]);

  const handleConfirmPending = useCallback(() => {
    if (!pendingConfirm) return;
    const action = pendingConfirm;
    setPendingConfirm(null);

    if (action.type === 'remove_image_from_project') {
      if (action.targetTabId === activeTabId) {
        abortListeningSilently();
        setToolMode('select');
        setScopeTarget(null);
      }
      closeTabById(action.targetTabId);
      if (copiedState?.tabId === action.targetTabId) {
        setCopiedState(null);
      }
      showToast(
        `已从当前项目中移除「${action.targetTabName}」（不会删除电脑上的原图文件）`
      );
    } else if (action.type === 'workspace_switch_blocked') {
      if (action.reason === 'conflict_stale' || action.reason === 'conflict_deleted') {
        void (async () => {
          const saved = await executeSaveProject(false, 'manual', {
            saveAsNewCopy: true,
          });
          if (saved.status === 'saved') {
            await proceedWithWorkspaceSwitch(action.target, true);
          }
        })();
      } else {
        void proceedWithWorkspaceSwitch(action.target, false);
      }
    } else if (action.type === 'project_deleted_in_other_window') {
      void executeSaveProject(false, 'manual', { saveAsNewCopy: true });
    } else if (action.type === 'clear_annotations') {
      if (action.targetTabId === activeTabId) {
        abortListeningSilently();
        if (toolMode === 'rect' || toolMode === 'draw') {
          setToolMode('select');
          setScopeTarget(null);
        }
        clearAll();
        showToast(
          action.isCropped
            ? '已清空当前图片的批注与范围（当前图片、裁剪状态、本地存档与其他标签已保留，可撤销）'
            : '已清空当前图片的批注与范围（当前图片、本地存档与其他标签已保留，可撤销）'
        );
      }
    } else if (action.type === 'overwrite_saved_project') {
      void executeSaveProject(true);
    } else if (action.type === 'delete_recent_project') {
      void (async () => {
        try {
          await deleteSavedProject(action.project.projectId);
          await refreshRecentProjects();
          showToast(`已从最近项目中删除「${action.project.title}」`);
        } catch (err) {
          showToast(
            err instanceof Error ? err.message : '删除本地项目失败',
            'error'
          );
        }
      })();
    } else if (action.type === 'confirm_degraded_ppt_export') {
      if (action.exportKind === 'annotated_png') {
        void executeExportAnnotatedPng();
      } else if (action.exportKind === 'ai_package') {
        void executeOpenAiExportPreview();
      } else if (action.exportKind === 'clean_original') {
        void executeExportCleanOriginal();
      }
    }
  }, [
    abortListeningSilently,
    activeTabId,
    clearAll,
    closeTabById,
    copiedState?.tabId,
    executeSaveProject,
    handleBackToHome,
    pendingConfirm,
    proceedWithWorkspaceSwitch,
    refreshRecentProjects,
    showToast,
    toolMode,
  ]);

  const handleCancelPending = useCallback(() => {
    setPendingConfirm(null);
  }, []);

  // ============================================================================
  // Mode-Synced Prompt Copy & Three Export Flows (Snapshot-Isolated to Active Tab)
  // ============================================================================
  const handleCopyPrompt = useCallback(async () => {
    if (!activeTab || activeTab.history.present.length === 0) return;
    const snapTabId = activeTab.tabId;
    const snapImage = activeTab.image;
    const snapDisplayName = activeTab.displayName;
    const snapAnnotations = activeTab.history.present;
    const snapCropRect = activeTab.history.cropRect;
    const snapMode = aiExportMode;
    const plan = computeExportCanvasPlan(
      snapImage.width,
      snapImage.height,
      snapCropRect
    );

    const signatureAtCopy = buildPromptSignature(
      snapImage.src,
      snapAnnotations,
      snapCropRect,
      snapMode
    );
    const text = formatAiPrompt(snapAnnotations, snapImage, {
      cropRect: snapCropRect,
      mode: snapMode,
      displayName: snapDisplayName,
    });

    try {
      let wrote = false;
      if (
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === 'function'
      ) {
        try {
          await navigator.clipboard.writeText(text);
          wrote = true;
        } catch {
          wrote = false;
        }
      }

      if (!wrote) {
        const fallback = document.createElement('textarea');
        fallback.value = text;
        fallback.setAttribute('readonly', 'true');
        fallback.style.position = 'fixed';
        fallback.style.opacity = '0';
        document.body.appendChild(fallback);
        fallback.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(fallback);
        if (!ok) {
          throw new Error('clipboard write rejected');
        }
      }

      setCopiedState({ tabId: snapTabId, signature: signatureAtCopy });
      const dimNote = `配套底图尺寸 ${plan.outWidth}×${plan.outHeight} px`;
      const attachGuidance =
        snapMode === 'standard'
          ? `标准模式，请同时附上 01-original.png 与 02-reference.png（${dimNote}）`
          : `纯净模式，仅需附上 01-original.png（${dimNote}）`;
      showToast(
        `已复制「${snapDisplayName}」的 ${snapAnnotations.length} 条文字指令（${attachGuidance}）`,
        'info',
        'copy'
      );
    } catch {
      setCopiedState(null);
      showToast('复制失败，请检查浏览器剪贴板权限', 'error');
    }
  }, [activeTab, aiExportMode, showToast]);

  const getActivePptSlideWarnings = useCallback(() => {
    if (sessionProjectTypeRef.current !== 'ppt' || !pptSessionRef.current || !activeTab) {
      return [];
    }
    const slide = pptSessionRef.current.deck.slides.find(
      (s) => s.slideId === activeTab.tabId
    );
    return slide?.warnings ?? [];
  }, [activeTab]);

  const executeExportAnnotatedPng = useCallback(async () => {
    if (!activeTab || isExporting) return;
    const snapImage = activeTab.image;
    const snapDisplayName = activeTab.displayName;
    const snapAnnotations = activeTab.history.present;
    const snapCropRect = activeTab.history.cropRect;

    setIsExporting(true);
    try {
      const result = await exportAnnotatedPng(
        snapImage,
        snapAnnotations,
        snapCropRect
      );
      triggerBlobDownload(result.blob, snapDisplayName);
      const layoutLabel =
        result.layout === 'right' ? '右侧说明栏' : '底部说明栏';
      if (result.scaleApplied) {
        const pct = Math.round(result.safeScale * 100);
        showToast(
          `已导出「${snapDisplayName}」标注图（按 ${pct}% 安全缩放至 ${result.width}×${result.height} px，${layoutLabel}）`
        );
      } else {
        showToast(
          `已导出「${snapDisplayName}」标注图（${result.width}×${result.height} px，${layoutLabel}）`
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '导出标注图失败';
      showToast(message, 'error');
    } finally {
      setIsExporting(false);
    }
  }, [activeTab, isExporting, showToast]);

  const handleExportAnnotatedPng = useCallback(async () => {
    if (!activeTab || isExporting) return;
    const warnings = getActivePptSlideWarnings();
    if (warnings.length > 0) {
      setPendingConfirm({
        type: 'confirm_degraded_ppt_export',
        exportKind: 'annotated_png',
        slideLabel: activeTab.displayName,
        warningLines: warnings.flatMap((w) =>
          w.details && w.details.length > 0 ? w.details : [w.message]
        ),
      });
      return;
    }
    await executeExportAnnotatedPng();
  }, [activeTab, executeExportAnnotatedPng, getActivePptSlideWarnings, isExporting]);

  /**
   * Opens the AI Export Preview dialog with clean base image, reference overlay, and editable instructions.
   */
  const executeOpenAiExportPreview = useCallback(async () => {
    if (!activeTab || activeTab.history.present.length === 0 || isExporting) {
      return;
    }
    const snapImage = activeTab.image;
    const snapDisplayName = activeTab.displayName;
    const snapAnnotations = activeTab.history.present;
    const snapCropRect = activeTab.history.cropRect;

    setIsExporting(true);
    try {
      const prepared = await prepareAiExportPreviewAssets(
        snapImage,
        snapAnnotations,
        snapCropRect,
        snapDisplayName
      );
      setExportPreviewSession({
        displayName: snapDisplayName,
        originalName: snapImage.name,
        ...prepared,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : '生成 AI 导出预览失败';
      showToast(message, 'error');
    } finally {
      setIsExporting(false);
    }
  }, [activeTab, isExporting, showToast]);

  const handleOpenAiExportPreview = useCallback(async () => {
    if (!activeTab || activeTab.history.present.length === 0 || isExporting) {
      return;
    }
    const warnings = getActivePptSlideWarnings();
    if (warnings.length > 0) {
      setPendingConfirm({
        type: 'confirm_degraded_ppt_export',
        exportKind: 'ai_package',
        slideLabel: activeTab.displayName,
        warningLines: warnings.flatMap((w) =>
          w.details && w.details.length > 0 ? w.details : [w.message]
        ),
      });
      return;
    }
    await executeOpenAiExportPreview();
  }, [activeTab, executeOpenAiExportPreview, getActivePptSlideWarnings, isExporting]);

  const handleConfirmAiPreviewExport = useCallback(
    async (editedInstructions: string, exportMode: AiExportMode) => {
      if (!exportPreviewSession || isExporting) return;
      setIsExporting(true);
      try {
        const zipBlob = await buildAiPackageZipFromAssets({
          mode: exportMode,
          originalBlob: exportPreviewSession.originalBlob,
          referenceBlob:
            exportMode === 'standard'
              ? exportPreviewSession.referenceBlob
              : null,
          instructionsText: editedInstructions,
        });
        const baseName = stripImageExtension(exportPreviewSession.displayName);
        const zipName =
          exportMode === 'pure'
            ? `${baseName}-ai-pure-pack.zip`
            : `${baseName}-ai-pack.zip`;
        triggerFileDownload(zipBlob, zipName);
        const dimStr = `${exportPreviewSession.width}×${exportPreviewSession.height} px`;
        const scaleHint = exportPreviewSession.scaleApplied
          ? `（已等比安全缩放至 ${dimStr}）`
          : `（${dimStr}）`;
        showToast(
          exportMode === 'standard'
            ? `已导出「${exportPreviewSession.displayName}」标准模式 AI 修改包 ZIP ${scaleHint}`
            : `已导出「${exportPreviewSession.displayName}」纯净模式 AI 修改包 ZIP ${scaleHint}`
        );
        setExportPreviewSession(null);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : '打包导出 AI 修改包失败';
        showToast(message, 'error');
      } finally {
        setIsExporting(false);
      }
    },
    [exportPreviewSession, isExporting, showToast]
  );

  const executeExportCleanOriginal = useCallback(async () => {
    if (!activeTab || isExporting) return;
    const snapImage = activeTab.image;
    const snapDisplayName = activeTab.displayName;
    const snapCropRect = activeTab.history.cropRect;

    setIsExporting(true);
    try {
      const res = await exportCleanOriginalPng(snapImage, snapCropRect);
      const baseName = stripImageExtension(snapDisplayName);
      const outName = res.isCropped
        ? `${baseName}-cropped-original.png`
        : `${baseName}-original.png`;
      triggerFileDownload(res.blob, outName);
      if (res.scaleApplied) {
        showToast(
          `已导出「${snapDisplayName}」无标记干净原图（安全缩放至 ${res.width}×${res.height} px）`
        );
      } else if (res.isCropped) {
        showToast(
          `已按当前裁剪后尺寸（${res.width}×${res.height} px）导出「${snapDisplayName}」无标记干净原图`
        );
      } else {
        showToast(
          `已导出「${snapDisplayName}」无标记干净原图（${res.width}×${res.height} px）`
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '导出原图失败';
      showToast(message, 'error');
    } finally {
      setIsExporting(false);
    }
  }, [activeTab, isExporting, showToast]);

  const handleExportCleanOriginal = useCallback(async () => {
    if (!activeTab || isExporting) return;
    const warnings = getActivePptSlideWarnings();
    if (warnings.length > 0) {
      setPendingConfirm({
        type: 'confirm_degraded_ppt_export',
        exportKind: 'clean_original',
        slideLabel: activeTab.displayName,
        warningLines: warnings.flatMap((w) =>
          w.details && w.details.length > 0 ? w.details : [w.message]
        ),
      });
      return;
    }
    await executeExportCleanOriginal();
  }, [activeTab, executeExportCleanOriginal, getActivePptSlideWarnings, isExporting]);

  // Page-leave guard checks unsaved content modifications across ALL open tabs
  useEffect(() => {
    if (!hasUnsavedProjectChanges) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedProjectChanges]);

  // Global Paste listener
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (pendingConfirm || pendingConsentAnnotationId || exportPreviewSession) {
        return;
      }
      const pastedImage = extractImageFromClipboard(e.clipboardData?.items);
      if (!pastedImage) return;

      if (
        isEditableElement(e.target) ||
        isEditableElement(document.activeElement)
      ) {
        const plainText = e.clipboardData?.getData('text/plain') ?? '';
        if (plainText.length > 0) {
          return;
        }
        e.preventDefault();
        if (
          sessionProjectTypeRef.current === 'ppt' &&
          tabsRef.current.length > 0
        ) {
          showToast('请在图片项目中打开这张图', 'error');
          return;
        }
        showToast('当前焦点在说明输入框，如需粘贴新图片请先点击左侧画布区域');
        return;
      }

      e.preventDefault();
      if (
        sessionProjectTypeRef.current === 'ppt' &&
        tabsRef.current.length > 0
      ) {
        showToast('请在图片项目中打开这张图', 'error');
        return;
      }
      void handleAddImageFiles([pastedImage]);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [
    exportPreviewSession,
    handleAddImageFiles,
    pendingConfirm,
    pendingConsentAnnotationId,
    showToast,
  ]);

  // Global keyboard shortcuts (with Chinese IME composition guard)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (pendingConfirm || pendingConsentAnnotationId || exportPreviewSession) {
        return;
      }
      if (e.isComposing || e.keyCode === 229) return;

      const keyLower = e.key.toLowerCase();
      const inTextInput =
        isEditableElement(e.target) ||
        isEditableElement(document.activeElement);

      // ⌘S / Ctrl+S: Save local project
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        keyLower === 's'
      ) {
        if (tabs.length > 0) {
          e.preventDefault();
          void handleSaveProject();
        }
        return;
      }

      if (e.key === 'Escape') {
        if (listeningAnnotationId) {
          e.preventDefault();
          cancelListening();
          return;
        }
        if (toolMode === 'rect' || toolMode === 'draw' || toolMode === 'crop') {
          e.preventDefault();
          handleCancelToolMode();
          return;
        }
        if (!inTextInput && toolMode === 'point') {
          e.preventDefault();
          setToolMode('select');
          return;
        }
        if (!inTextInput) {
          setActiveId(null);
        }
        return;
      }

      if (inTextInput) {
        return;
      }

      // Undo: ⌘Z / Ctrl+Z
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && keyLower === 'z') {
        if (image && canUndo) {
          e.preventDefault();
          if (
            toolMode === 'rect' ||
            toolMode === 'draw' ||
            toolMode === 'crop'
          ) {
            handleCancelToolMode();
          }
          undo();
        }
        return;
      }

      // Redo: ⇧⌘Z / Ctrl+Shift+Z / Ctrl+Y
      const isRedoShortcut =
        ((e.metaKey || e.ctrlKey) && e.shiftKey && keyLower === 'z') ||
        (e.ctrlKey && !e.metaKey && !e.shiftKey && keyLower === 'y');
      if (isRedoShortcut) {
        if (image && canRedo) {
          e.preventDefault();
          if (
            toolMode === 'rect' ||
            toolMode === 'draw' ||
            toolMode === 'crop'
          ) {
            handleCancelToolMode();
          }
          redo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    canRedo,
    canUndo,
    cancelListening,
    exportPreviewSession,
    handleCancelToolMode,
    handleSaveProject,
    image,
    listeningAnnotationId,
    pendingConfirm,
    pendingConsentAnnotationId,
    redo,
    setActiveId,
    tabs.length,
    toolMode,
    undo,
  ]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const hasFilesInDrag = (e: React.DragEvent) =>
    Array.from(e.dataTransfer?.types ?? []).includes('Files');

  const handleDragEnter = (e: React.DragEvent) => {
    if (!hasFilesInDrag(e)) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setIsDraggingOver(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!hasFilesInDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!hasFilesInDrag(e)) return;
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDraggingOver(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    if (!hasFilesInDrag(e)) return;
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDraggingOver(false);
    const allDroppedFiles = Array.from(e.dataTransfer?.files ?? []);
    if (allDroppedFiles.length === 0) return;

    // On Home screen, route all dropped files through unified type classifier
    if (!activeTab || !image) {
      void handleSelectIncomingFiles(allDroppedFiles);
      return;
    }

    const micrFiles = allDroppedFiles.filter((f) => isMicrFile(f));
    if (micrFiles.length > 0) {
      void handleSelectIncomingFiles(micrFiles);
      return;
    }

    const legacyPptFiles = allDroppedFiles.filter((f) =>
      f.name.toLowerCase().endsWith('.ppt')
    );
    if (legacyPptFiles.length > 0) {
      showToast(
        '暂不支持旧版 .ppt 格式，请在 WPS 或 PowerPoint 中另存为 .pptx 后导入',
        'error'
      );
      return;
    }

    const droppedImages = extractImagesFromDrop(e.dataTransfer);
    if (droppedImages.length > 0) {
      if (sessionProjectTypeRef.current === 'ppt') {
        showToast('请在图片项目中打开这张图', 'error');
        return;
      }
      void handleAddImageFiles(droppedImages);
      return;
    }

    const pptxFiles = allDroppedFiles.filter((f) =>
      f.name.toLowerCase().endsWith('.pptx')
    );
    if (pptxFiles.length > 0) {
      if (sessionProjectTypeRef.current === 'image') {
        showToast(
          '当前为图片项目，如需标注演示文稿请先保存并返回首页导入 PPTX',
          'error'
        );
        return;
      }
      void handleImportPptxFiles(pptxFiles, { replaceExisting: false });
      return;
    }

    showToast(
      '暂不支持该文件格式，请选择图片（PNG/JPG/WebP）、PPTX 或 .micr 项目文件',
      'error'
    );
  };

  const renderConfirmDialog = () => {
    if (!pendingConfirm) return null;

    if (pendingConfirm.type === 'confirm_degraded_ppt_export') {
      const summaryLines = pendingConfirm.warningLines.slice(0, 4).join('；');
      return (
        <ConfirmDialog
          title="此页预览可能不完整，请核对原稿"
          description={`「${pendingConfirm.slideLabel}」检测到静态预览差异：${summaryLines}。本次导出基于当前静态预览生成（界面警告不会画入底图）；如需完整原生对象，请使用「另存原始 PPTX」。是否继续导出？`}
          confirmLabel="继续导出"
          cancelLabel="取消"
          onConfirm={handleConfirmPending}
          onCancel={handleCancelPending}
        />
      );
    }

    if (pendingConfirm.type === 'clear_annotations') {
      return (
        <ConfirmDialog
          title={`确认清空「${pendingConfirm.targetTabName}」的全部批注？`}
          description={`将移除当前图片上的全部 ${pendingConfirm.annotationCount} 条批注与关联范围，但保留当前图片${
            pendingConfirm.isCropped ? '、裁剪区域' : ''
          }、本地存档及其他已打开标签（清空后可通过底部“撤销”恢复）。`}
          confirmLabel="确认清空"
          cancelLabel="取消"
          onConfirm={handleConfirmPending}
          onCancel={handleCancelPending}
        />
      );
    }

    if (pendingConfirm.type === 'remove_image_from_project') {
      const detailParts: string[] = [];
      if (pendingConfirm.annotationCount > 0) {
        detailParts.push(`${pendingConfirm.annotationCount} 条批注`);
      }
      if (pendingConfirm.isCropped) {
        detailParts.push('裁剪状态');
      }
      const detailSuffix =
        detailParts.length > 0 ? `（含 ${detailParts.join('、')}）` : '';
      return (
        <ConfirmDialog
          title={`从当前项目中移除「${pendingConfirm.targetTabName}」？`}
          description={`确认后将从当前项目中删除该图片及其全部批注${detailSuffix}，不会删除您电脑上的源图片文件。如仅需结束查看并保留全部图片，请点击左上角「保存并返回首页」。`}
          confirmLabel="确认移除图片"
          cancelLabel="取消"
          confirmTestId="confirm-remove-image-btn"
          cancelTestId="cancel-remove-image-btn"
          onConfirm={handleConfirmPending}
          onCancel={handleCancelPending}
        />
      );
    }

    if (pendingConfirm.type === 'workspace_switch_blocked') {
      const targetLabel =
        pendingConfirm.target.kind === 'return_home'
          ? '返回首页'
          : pendingConfirm.target.kind === 'import_micr'
            ? '导入新项目'
            : pendingConfirm.target.kind === 'switch_ppt_doc'
              ? '切换演示文稿'
              : pendingConfirm.target.kind === 'close_ppt_doc'
                ? '关闭演示文稿'
                : '切换项目';
      const isConflict =
        pendingConfirm.reason === 'conflict_stale' ||
        pendingConfirm.reason === 'conflict_deleted';
      const title =
        pendingConfirm.reason === 'conflict_deleted'
          ? `原项目已在其他窗口删除，暂未${targetLabel}`
          : pendingConfirm.reason === 'conflict_stale'
            ? `存档存在跨窗口冲突，暂未${targetLabel}`
            : `保存失败，暂未${targetLabel}`;
      const description =
        pendingConfirm.reason === 'conflict_deleted'
          ? `原项目存档已被其他窗口删除，系统已阻止自动重建，当前草稿仍完整保留在编辑器中。您可以另存为独立新项目后再${targetLabel}、导出 .micr 备份，或明确放弃当前草稿。`
          : pendingConfirm.reason === 'conflict_stale'
            ? `另一窗口已保存了该项目的较新版本，已保护您当前的未保存修改不被覆盖或丢失。您可以另存为独立新项目后再${targetLabel}、导出 .micr 备份，或明确放弃当前草稿。`
            : `${pendingConfirm.errorMessage} 当前编辑器中的全部图片与最新批注均已保留。您可以重试保存、导出 .micr 备份，或取消留在编辑器。`;

      return (
        <ConfirmDialog
          title={title}
          description={description}
          confirmLabel={isConflict ? `另存为新项目并${targetLabel}` : `重试保存并${targetLabel}`}
          cancelLabel="取消（留在编辑器）"
          confirmVariant="primary"
          confirmTestId={
            isConflict ? 'save-copy-and-continue-btn' : 'retry-switch-btn'
          }
          cancelTestId="cancel-switch-btn"
          secondaryActions={[
            {
              label: '导出当前 .micr 备份',
              testId: 'export-backup-on-switch-block-btn',
              onClick: () => {
                void handleExportActiveProjectFile();
              },
            },
            {
              label: `放弃草稿并${targetLabel}`,
              testId: 'discard-draft-and-continue-btn',
              variant: 'danger-outline',
              onClick: () => {
                const target = pendingConfirm.target;
                setPendingConfirm(null);
                void proceedWithWorkspaceSwitch(target, true);
              },
            },
          ]}
          onConfirm={handleConfirmPending}
          onCancel={handleCancelPending}
        />
      );
    }

    if (pendingConfirm.type === 'project_deleted_in_other_window') {
      return (
        <ConfirmDialog
          title="原项目已在其他窗口删除"
          description={pendingConfirm.errorMessage}
          confirmLabel="另存为新项目"
          cancelLabel="取消（留在编辑器）"
          confirmVariant="primary"
          confirmTestId="save-as-new-after-delete-btn"
          cancelTestId="cancel-after-delete-btn"
          secondaryActions={[
            {
              label: '导出 .micr 备份',
              testId: 'export-backup-after-delete-btn',
              onClick: () => {
                void handleExportActiveProjectFile();
              },
            },
          ]}
          onConfirm={handleConfirmPending}
          onCancel={handleCancelPending}
        />
      );
    }

    if (pendingConfirm.type === 'overwrite_saved_project') {
      const ex = pendingConfirm.existing;
      return (
        <ConfirmDialog
          title="检测到另一窗口已更新该项目，是否覆盖？"
          description={`浏览器中该项目已有更新版本（保存于 ${formatSavedTimestamp(
            ex.savedAt
          )}，共 ${ex.imageCount} 张图片：${summarizeImageNames(
            ex.imageNames,
            3
          )}）。继续覆盖将替换另一窗口的版本；您也可以另存为新项目或先导出 .micr 备份。`}
          confirmLabel="确认覆盖保存"
          cancelLabel="取消"
          confirmTestId="confirm-overwrite-save-btn"
          cancelTestId="cancel-overwrite-save-btn"
          secondaryActions={[
            {
              label: '另存为新项目',
              testId: 'save-as-new-on-conflict-btn',
              onClick: () => {
                setPendingConfirm(null);
                void executeSaveProject(false, 'manual', {
                  saveAsNewCopy: true,
                });
              },
            },
            {
              label: '导出 .micr 备份',
              testId: 'export-backup-on-conflict-btn',
              onClick: () => {
                void handleExportActiveProjectFile();
              },
            },
          ]}
          onConfirm={handleConfirmPending}
          onCancel={handleCancelPending}
        />
      );
    }

    return (
      <ConfirmDialog
        title={`确认删除最近项目「${pendingConfirm.project.title}」？`}
        description={`将从浏览器本地记录中移除该项目（共 ${
          pendingConfirm.project.imageCount
        } 张图片、${pendingConfirm.project.annotationCount} 条批注，保存于 ${formatSavedTimestamp(
          pendingConfirm.project.savedAt
        )}）。不会影响您电脑磁盘上的原始图片文件。`}
        confirmLabel="确认删除"
        cancelLabel="取消"
        onConfirm={handleConfirmPending}
        onCancel={handleCancelPending}
      />
    );
  };

  const activePptSlideMeta = useMemo(() => {
    if (sessionProjectType !== 'ppt' || !pptSession || !activeTab) {
      return undefined;
    }
    const idx = pptSession.deck.slides.findIndex(
      (s) => s.slideId === activeTab.tabId
    );
    if (idx < 0) return undefined;
    const slide = pptSession.deck.slides[idx];
    return {
      fileName: pptSession.fileName,
      aspectRatioLabel: pptSession.deck.aspectRatioLabel,
      slideNumber: slide.slideNumber,
      totalSlides: pptSession.deck.slideCount,
      title: slide.title,
      warnings: slide.warnings,
      isRendering: pptStageRenderingTabId === activeTab.tabId && !activeTab.image.src,
      onPrevSlide:
        idx > 0
          ? () => handleSwitchTab(pptSession.deck.slides[idx - 1].slideId)
          : undefined,
      onNextSlide:
        idx < pptSession.deck.slideCount - 1
          ? () => handleSwitchTab(pptSession.deck.slides[idx + 1].slideId)
          : undefined,
      docs: pptDocs.map((d) => ({
        projectId: d.projectId,
        displayLabel: d.displayLabel,
        fileName: d.fileName,
        slideCount: d.deck.slideCount,
      })),
      activeDocProjectId: activePptProjectId,
      onSwitchDoc: (projectId: string) => void handleSwitchPptDocument(projectId),
      onCloseDoc: (projectId: string) => void handleClosePptDocument(projectId),
    };
  }, [
    activePptProjectId,
    activeTab,
    handleClosePptDocument,
    handleSwitchPptDocument,
    handleSwitchTab,
    pptDocs,
    pptSession,
    pptStageRenderingTabId,
    sessionProjectType,
  ]);

  return (
    <div
      className="h-screen w-screen flex flex-col bg-slate-50 text-slate-900 overflow-hidden relative"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {activeTab && image && (
        <Header
          hasImage={Boolean(activeTab)}
          projectType={sessionProjectType}
          activeSlideNumber={activePptSlideMeta?.slideNumber}
          projectName={
            tabs.length > 0
              ? sessionProjectName ||
                deriveDefaultProjectName(tabs.map((t) => t.displayName))
              : null
          }
          imageCount={tabs.length}
          annotationCount={annotations.length}
          exportWidth={activeExportPlan.outWidth}
          exportHeight={activeExportPlan.outHeight}
          isCropped={activeExportPlan.cropBox.isCropped}
          scaleApplied={activeExportPlan.scaleApplied}
          aiExportMode={aiExportMode}
          copied={isCopied}
          isExporting={isExporting}
          saveStatus={saveStatus}
          saveErrorMessage={saveErrorMessage}
          isUntouchedDemo={isPureUnmodifiedDemo}
          isReturningHome={isReturningHome}
          onBackToHome={() => void handleBackToHome()}
          onRetrySave={() => void handleSaveProject()}
          showDrawerToggle={Boolean(activeTab) && isDrawerLayout}
          isDrawerOpen={notesDrawerOpen}
          onToggleDrawer={() => setNotesDrawerOpen((prev) => !prev)}
          onAddImageFiles={(files) => void handleAddImageFiles(files)}
          onAddPptxFiles={(files) =>
            void handleImportPptxFiles(files, { replaceExisting: false })
          }
          onChangeAiExportMode={setAiExportMode}
          onCopyPrompt={() => void handleCopyPrompt()}
          onExportAnnotatedPng={() => void handleExportAnnotatedPng()}
          onOpenAiExportPreview={() => void handleOpenAiExportPreview()}
          onExportCleanOriginal={() => void handleExportCleanOriginal()}
          onExportProjectFile={() => void handleExportActiveProjectFile()}
          onDownloadOriginalPptx={
            sessionProjectType === 'ppt' ? handleDownloadOriginalPptx : undefined
          }
        />
      )}

      {/* Explicit desktop-width guidance when window is narrower than 520px (e.g. 390px) */}
      {isTooNarrowForDesktop && !dismissedNarrowBanner && (
        <div
          data-testid="narrow-viewport-banner"
          className="shrink-0 px-3 py-2 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2 text-xs text-amber-900"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Monitor className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              Make It Clear 面向桌面浏览器设计，建议将窗口拉宽至 768px 以上以获得完整画布与工具栏体验。
            </span>
          </div>
          <button
            type="button"
            onClick={() => setDismissedNarrowBanner(true)}
            className="shrink-0 text-[11px] font-medium text-amber-700 hover:text-amber-900 cursor-pointer"
          >
            知道了
          </button>
        </div>
      )}

      {activeTab && image ? (
        <main className="flex-1 min-h-0 flex overflow-hidden relative">
          {!isLeftRailDrawer ? (
            <SlideThumbnailRail
              projectType={sessionProjectType}
              deck={sessionProjectType === 'ppt' ? pptSession?.deck : null}
              tabs={tabs}
              activeTabId={activeTab.tabId}
              thumbUrls={pptThumbs}
              collapsed={leftRailCollapsed}
              onToggleCollapse={() => setLeftRailCollapsed((prev) => !prev)}
              onSelectSlide={handleSwitchTab}
              onRequestThumb={
                sessionProjectType === 'ppt' ? handleRequestPptThumb : undefined
              }
            />
          ) : (
            leftDrawerOpen && (
              <div
                className="absolute inset-0 z-35 flex justify-start bg-slate-900/25"
                onClick={() => setLeftDrawerOpen(false)}
              >
                <div
                  className="h-full"
                  onClick={(e) => e.stopPropagation()}
                >
                  <SlideThumbnailRail
                    projectType={sessionProjectType}
                    deck={sessionProjectType === 'ppt' ? pptSession?.deck : null}
                    tabs={tabs}
                    activeTabId={activeTab.tabId}
                    thumbUrls={pptThumbs}
                    isDrawerMode
                    onCloseDrawer={() => setLeftDrawerOpen(false)}
                    onSelectSlide={handleSwitchTab}
                    onRequestThumb={
                      sessionProjectType === 'ppt'
                        ? handleRequestPptThumb
                        : undefined
                    }
                  />
                </div>
              </div>
            )
          )}
          <ImageWorkspace
            projectType={sessionProjectType}
            pptSlideMeta={activePptSlideMeta}
            showLeftDrawerTrigger={isLeftRailDrawer}
            onOpenLeftDrawer={() => setLeftDrawerOpen(true)}
            tabs={tabs}
            activeTab={activeTab}
            toolMode={toolMode}
            scopeTargetId={activeScopeTargetId}
            showAnnotations={showAnnotations}
            canUndo={canUndo}
            canRedo={canRedo}
            isSavingProject={isSavingProject}
            isProjectSaved={isProjectSaved}
            hasUnsavedProjectChanges={hasUnsavedProjectChanges}
            onSwitchTab={handleSwitchTab}
            onCloseTab={handleRequestCloseTab}
            onUpdateViewState={updateTabViewState}
            onSelectTool={handleSelectTool}
            onToggleAnnotationsVisibility={handleToggleAnnotationsVisibility}
            onCancelToolMode={handleCancelToolMode}
            onAddAnnotation={handleAddAnnotationAndReveal}
            onSelectAnnotation={handleSelectAnnotation}
            onHoverAnnotation={setHoveredId}
            onBeginMove={beginMove}
            onMovePreview={movePreview}
            onCommitMove={commitMove}
            onCommitScopeShape={handleCommitScopeShape}
            onBeginTransformScope={beginTransformScope}
            onTransformScopePreview={transformScopePreview}
            onCommitTransformScope={commitTransformScope}
            onStartRedrawScope={handleStartRedrawScope}
            onRemoveScope={handleRemoveScope}
            onConfirmCrop={handleConfirmCrop}
            onRestoreOriginalCrop={handleRestoreOriginalCrop}
            onNotifyCropConflict={(msg) => showToast(msg, 'error')}
            onNotifyTinyRect={() =>
              showToast(
                '拖动范围过小未生成选框（原范围保持不变，请重新拖动或按 Esc 取消）'
              )
            }
            onNotifyDrawFailed={(reason) =>
              showToast(
                `${reason}（原范围保持不变，请重新画线或按 Esc 取消）`,
                'error'
              )
            }
            onUndo={() => {
              if (
                toolMode === 'rect' ||
                toolMode === 'draw' ||
                toolMode === 'crop'
              ) {
                handleCancelToolMode();
              }
              undo();
            }}
            onRedo={() => {
              if (
                toolMode === 'rect' ||
                toolMode === 'draw' ||
                toolMode === 'crop'
              ) {
                handleCancelToolMode();
              }
              redo();
            }}
            onSaveProject={() => void handleSaveProject()}
            onRequestClear={handleRequestClear}
          />

          {/* Desktop fixed right panel (>= 960px) OR slide-over drawer (< 960px) */}
          {!isDrawerLayout ? (
            <AnnotationList
              projectType={sessionProjectType}
              tabId={activeTab.tabId}
              image={image}
              cropRect={cropRect}
              annotations={annotations}
              activeId={activeId}
              hoveredId={activeTab.history.hoveredId}
              focusRequestId={focusRequestId}
              aiExportMode={aiExportMode}
              listeningAnnotationId={listeningAnnotationId}
              interimPreview={interimPreview}
              onSelectAnnotation={(id) => handleSelectAnnotation(id)}
              onHoverAnnotation={setHoveredId}
              onUpdateText={updateText}
              onDeleteAnnotation={deleteAnnotation}
              onChangeScopeTargetMode={setScopeTargetMode}
              onStartRedrawScope={handleStartRedrawScope}
              onRemoveScope={handleRemoveScope}
              onToggleVoice={toggleVoiceForAnnotation}
              onStopVoice={stopListening}
              onCancelVoice={cancelListening}
              onRecordCursor={handleRecordCursor}
              onClearFocusRequest={clearFocusRequest}
              focusTextareaRef={focusTextareaRef}
            />
          ) : (
            notesDrawerOpen && (
              <div
                className="absolute inset-0 z-35 flex justify-end bg-slate-900/25"
                onClick={() => setNotesDrawerOpen(false)}
              >
                <div
                  className="h-full"
                  onClick={(e) => e.stopPropagation()}
                >
                  <AnnotationList
                    projectType={sessionProjectType}
                    tabId={activeTab.tabId}
                    image={image}
                    cropRect={cropRect}
                    annotations={annotations}
                    activeId={activeId}
                    hoveredId={activeTab.history.hoveredId}
                    focusRequestId={focusRequestId}
                    aiExportMode={aiExportMode}
                    listeningAnnotationId={listeningAnnotationId}
                    interimPreview={interimPreview}
                    isDrawerMode
                    onCloseDrawer={() => setNotesDrawerOpen(false)}
                    onSelectAnnotation={(id) => handleSelectAnnotation(id)}
                    onHoverAnnotation={setHoveredId}
                    onUpdateText={updateText}
                    onDeleteAnnotation={deleteAnnotation}
                    onChangeScopeTargetMode={setScopeTargetMode}
                    onStartRedrawScope={handleStartRedrawScope}
                    onRemoveScope={handleRemoveScope}
                    onToggleVoice={toggleVoiceForAnnotation}
                    onStopVoice={stopListening}
                    onCancelVoice={cancelListening}
                    onRecordCursor={handleRecordCursor}
                    onClearFocusRequest={clearFocusRequest}
                    focusTextareaRef={focusTextareaRef}
                  />
                </div>
              </div>
            )
          )}
        </main>
      ) : (
        <EmptyState
          isDraggingOver={isDraggingOver}
          recentProjects={recentProjects}
          recentProjectsLoaded={recentProjectsLoaded}
          initialHasProjectsHint={initialHasProjectsHint}
          isRestoringProjectId={isRestoringProjectId}
          externalNotice={homeNotice}
          externalSelectedFormatIndex={homeSelectedFormatIndex}
          onSelectFiles={(files) => void handleSelectIncomingFiles(files)}
          onLoadDemo={() => void handleLoadDemo()}
          onOpenRecentProject={(projectId) =>
            void handleOpenRecentProject(projectId)
          }
          onRenameRecentProject={handleRenameRecentProject}
          onDuplicateRecentProject={handleDuplicateRecentProject}
          onExportRecentProject={handleExportRecentProject}
          onRequestDeleteRecentProject={handleRequestDeleteRecentProject}
          onOpenStorageManager={() => setStorageManagerOpen(true)}
        />
      )}

      {storageManagerOpen && (
        <StorageManagerDialog
          onClose={() => setStorageManagerOpen(false)}
          onExportProject={handleExportRecentProject}
          onRequestDeleteProject={handleRequestDeleteRecentProject}
          refreshToken={storageRefreshToken}
        />
      )}

      {pptxImportState && (
        <PptxLoadingModal
          fileName={pptxImportState.fileName}
          progress={pptxImportState.progress}
          onCancel={() => pptxImportState.abortController.abort()}
        />
      )}

      {/* Drag-over overlay when editor is open */}
      {activeTab && isDraggingOver && (
        <div className="absolute inset-0 z-40 bg-blue-600/10 border-2 border-dashed border-blue-600 pointer-events-none flex items-center justify-center">
          <div className="bg-white border border-blue-200 px-5 py-3 rounded-md shadow-sm text-sm font-medium text-blue-700">
            {sessionProjectType === 'ppt'
              ? '松开鼠标以导入 .micr 项目文件（普通图片请在图片项目中打开）'
              : '松开鼠标以新增图片标签页（保留已打开图片与批注）'}
          </div>
        </div>
      )}

      {/* Corrupted / mismatched legacy PPT project recovery modal */}
      {unmatchedPptRecovery && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="unmatched-ppt-recovery-dialog"
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-xl p-5 text-left">
            <div className="text-sm font-semibold text-amber-800">
              检测到未匹配原稿页面的历史批注
            </div>
            <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
              项目「{unmatchedPptRecovery.projectName}」包含{' '}
              {unmatchedPptRecovery.unmatched.length} 个不属于原始 PPTX 的异常页面（共{' '}
              {unmatchedPptRecovery.totalAnnotations} 条批注）。系统已保留原始项目备份，未自动覆盖或清空；当前仅加载原稿中的有效幻灯片。
            </p>
            <pre
              data-testid="unmatched-ppt-recovery-text"
              className="mt-3 max-h-48 overflow-auto rounded-lg bg-slate-50 border border-slate-200 p-3 text-[11px] text-slate-800 whitespace-pre-wrap font-mono leading-relaxed"
            >
              {unmatchedPptRecovery.reportText}
            </pre>
            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                data-testid="copy-unmatched-ppt-text-btn"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(unmatchedPptRecovery.reportText)
                    .then(() => showToast('已复制未匹配批注文字'))
                    .catch(() => showToast('复制失败，请使用下载文字备份', 'error'));
                }}
                className="h-8 px-3 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                复制未匹配文字
              </button>
              <button
                type="button"
                data-testid="download-unmatched-ppt-text-btn"
                onClick={() => {
                  const blob = new Blob([unmatchedPptRecovery.reportText], {
                    type: 'text/plain;charset=utf-8',
                  });
                  triggerFileDownload(
                    blob,
                    `${unmatchedPptRecovery.projectName}-未匹配批注恢复.txt`
                  );
                  showToast('已下载未匹配批注文字备份 (.txt)');
                }}
                className="h-8 px-3 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
              >
                下载文字备份 (.txt)
              </button>
              <button
                type="button"
                data-testid="close-unmatched-ppt-dialog-btn"
                onClick={() => setUnmatchedPptRecovery(null)}
                className="h-8 px-3 rounded-md border border-slate-200 bg-slate-100 text-xs font-medium text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                我知道了
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AI Export Preview Dialog (Standard & Pure modes, editable 03-instructions.txt) */}
      {exportPreviewSession && (
        <AiExportPreviewDialog
          session={exportPreviewSession}
          mode={aiExportMode}
          isExporting={isExporting}
          onChangeMode={setAiExportMode}
          onConfirmExport={(editedText, mode) =>
            void handleConfirmAiPreviewExport(editedText, mode)
          }
          onClose={() => setExportPreviewSession(null)}
        />
      )}

      {/* First-use privacy disclosure dialog for browser online speech recognition */}
      {pendingConsentAnnotationId && (
        <SpeechConsentDialog
          onAllow={confirmOnlineConsent}
          onContinueTyping={() => {
            const target = declineOnlineConsent();
            if (target && target.tabId === activeTabId) {
              focusTextareaRef.current?.(target.annotationId);
            }
          }}
        />
      )}

      {/* Confirmation dialogs (close tab / clear annotations / overwrite saved project / delete saved slot) */}
      {renderConfirmDialog()}

      {/* Non-blocking toast placed safely above BottomDock (never covers Row 2 tabs/zoom controls) */}
      {toast && (
        <div
          role="status"
          data-testid="toast-banner"
          className={`fixed bottom-19 left-1/2 -translate-x-1/2 z-50 pointer-events-none px-4 py-2 rounded-md text-xs font-medium shadow-md border max-w-xl text-center ${
            toast.tone === 'error'
              ? 'bg-red-600 text-white border-red-700'
              : 'bg-slate-900 text-white border-slate-800'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
};

export default App;
