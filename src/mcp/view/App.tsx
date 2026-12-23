import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import type { Annotation, ScopeShape, ScopeTargetMode } from '../../types/annotation';
import { getPositionDetails } from '../../utils/coordinates';
import { describeAnnotationScope } from '../../utils/scopeSemantics';
import { recognizeCircleOrEllipse } from '../../utils/shapeRecognition';
import {
  insertTranscriptAtCursor,
  mergeFinalSpeechSegments,
  type TextCursorRange,
} from '../../utils/speechTranscript';

type EditorTool = 'select' | 'point' | 'rect' | 'draw';

interface SessionInfo {
  sessionId: string;
  imageVersion: string;
  imageName: string;
  width: number;
  height: number;
  mimeType: 'image/png' | 'image/jpeg';
  isDemo: boolean;
  isPreview?: boolean;
  latestRevision: number;
}

interface FallbackBootstrap extends SessionInfo {
  mode: 'local_fallback';
  token: string;
  autoDeliver?: boolean;
}

export interface SubmitReceipt {
  ok: boolean;
  savedLocally?: boolean;
  deliveredToWaiter?: boolean;
  deliveredWaiterCount?: number;
  needsManualPrompt?: boolean;
  deliveryStatus?: 'delivered_to_waiter' | 'saved_local_manual_followup';
  deduplicated?: boolean;
  submissionId: string;
  sessionId: string;
  imageVersion: string;
  revision: number;
  itemCount: number;
  summaryText: string;
  agentCommand: string;
}

/**
 * Determines truthful UI feedback for a browser-mode `/api/submit` receipt based strictly
 * on the backend's actual delivery outcome for THIS submission (never static page-open flags).
 */
export function resolveFallbackSubmitFeedback(receipt: SubmitReceipt): {
  statusKind: 'ok' | 'warn';
  statusMessage: string;
  copyPrompt: string | null;
} {
  const delivered =
    receipt.deliveredToWaiter === true && receipt.deliveryStatus === 'delivered_to_waiter';
  if (delivered) {
    return {
      statusKind: 'ok',
      statusMessage: `批注已保存到本地，并已自动交付给等待中的 Agent（第 ${receipt.revision} 版，可切回对话查看回复）`,
      copyPrompt: null,
    };
  }
  return {
    statusKind: 'warn',
    statusMessage: `批注已保存到本地（第 ${receipt.revision} 版），当前无等待中的 Agent 请求，请复制下方续聊口令发送给 Agent：`,
    copyPrompt: receipt.agentCommand,
  };
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: { transcript: string };
    };
  };
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onresult: ((e: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

declare global {
  interface Window {
    __MIC_FALLBACK__?: FallbackBootstrap;
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  }
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function toPx(norm: number, size: number): number {
  return Math.max(0, Math.min(Math.max(0, size - 1), Math.round(clamp01(norm) * size)));
}

function makeId(): string {
  return `ann_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

// Inline crisp icons (matches v0.4.1 Lucide aesthetic with zero external font/CDN deps)
const MicBrandLogo = () => (
  <svg className="mic-logo-svg" viewBox="0 0 860 576" aria-hidden="true">
    <defs>
      <linearGradient id="mlFold" gradientUnits="userSpaceOnUse" x1="20" y1="31" x2="105" y2="556">
        <stop stopColor="#08184F" />
        <stop offset="1" stopColor="#143575" />
      </linearGradient>
      <linearGradient id="mlArr" gradientUnits="userSpaceOnUse" x1="48" y1="28" x2="323" y2="376">
        <stop stopColor="#1842BF" />
        <stop offset=".58" stopColor="#225FFE" />
        <stop offset="1" stopColor="#246DFC" />
      </linearGradient>
      <linearGradient id="mlC" gradientUnits="userSpaceOnUse" x1="715" y1="28" x2="585" y2="535">
        <stop stopColor="#316AFF" />
        <stop offset=".52" stopColor="#1844D5" />
        <stop offset="1" stopColor="#2259ED" />
      </linearGradient>
      <linearGradient id="mlStem" gradientUnits="userSpaceOnUse" x1="370" y1="275" x2="423" y2="555">
        <stop stopColor="#04D8EB" />
        <stop offset="1" stopColor="#00ABDD" />
      </linearGradient>
    </defs>
    <path fill="url(#mlFold)" d="M20 48Q20 26 44 26L114 96V539Q114 554 99 554H35Q20 554 20 539Z" />
    <path
      fill="url(#mlArr)"
      d="M20 48Q20 24 44 24H92Q111 24 123 40L275 242.67 288 194Q291 183 293 195L324 376Q326 388 315 383L146 305Q135 300 147 300L201 298.33 26 65Q20 57 20 48Z"
    />
    <path
      d="M391 112V75M333 136 310 109M449 136 472 109"
      fill="none"
      stroke="#06CDDF"
      strokeWidth="22"
      strokeLinecap="round"
    />
    <circle cx="391" cy="197" r="47" fill="#03E6EE" />
    <rect x="350" y="270" width="82" height="284" rx="14" fill="url(#mlStem)" />
    <path
      fill="url(#mlC)"
      d="M837 126Q842 132 836 139L783 188Q776 195 769 186C742 151 712 131 669 131C599 131 551 195 551 282C551 372 600 432 669 432C710 432 744 412 769 379Q776 369 783 376L835 423Q842 429 837 436C796 490 741 521 668 521C546 521 458 422 458 282C458 144 546 42 668 42C742 42 797 70 837 126Z"
    />
  </svg>
);

const IconSelect = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="m3 3 7.07 16.97 2.51-7.39 7.39-2.51L3 3z" />
    <path d="m13 13 6 6" />
  </svg>
);

const IconPin = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
    <circle cx="12" cy="10" r="3" />
  </svg>
);

const IconRect = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 3a2 2 0 0 0-2 2" />
    <path d="M19 3a2 2 0 0 1 2 2" />
    <path d="M21 19a2 2 0 0 1-2 2" />
    <path d="M5 21a2 2 0 0 1-2-2" />
    <path d="M9 3h1" />
    <path d="M9 21h1" />
    <path d="M14 3h1" />
    <path d="M14 21h1" />
    <path d="M3 9v1" />
    <path d="M21 9v1" />
    <path d="M3 14v1" />
    <path d="M21 14v1" />
  </svg>
);

const IconDraw = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M7 22a5 5 0 0 1-2-4" />
    <path d="M3.3 14A6.8 6.8 0 0 1 2 10c0-4.4 4.5-8 10-8s10 3.6 10 8-4.5 8-10 8a12 12 0 0 1-5-1" />
    <circle cx="5" cy="16" r="2" />
  </svg>
);

const IconEye = ({ off }: { off?: boolean }) =>
  off ? (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" y1="2" x2="22" y2="22" />
    </svg>
  ) : (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );

const IconUndo = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11" />
  </svg>
);

const IconRedo = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="m15 14 5-5-5-5" />
    <path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5v0A5.5 5.5 0 0 0 9.5 20H13" />
  </svg>
);

const IconTrash = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 6h18" />
    <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
    <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
  </svg>
);

const IconMic = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
    <line x1="12" x2="12" y1="19" y2="22" />
  </svg>
);

const IconExpand = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="15 3 21 3 21 9" />
    <polyline points="9 21 3 21 3 15" />
    <line x1="21" x2="14" y1="3" y2="10" />
    <line x1="3" x2="10" y1="21" y2="14" />
  </svg>
);

const IconCollapse = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="4 14 10 14 10 20" />
    <polyline points="20 10 14 10 14 4" />
    <line x1="14" x2="21" y1="10" y2="3" />
    <line x1="3" x2="10" y1="21" y2="14" />
  </svg>
);

export function MicEditorApp() {
  const fallbackConfig = typeof window !== 'undefined' ? window.__MIC_FALLBACK__ : undefined;
  const isFallback = Boolean(fallbackConfig);

  const appRef = useRef<McpApp | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const textareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const draftTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const activeSessionRef = useRef<SessionInfo | null>(null);
  const loadIdRef = useRef(0);
  const panRef = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(
    null
  );

  const [connected, setConnected] = useState(isFallback);
  const [displayMode, setDisplayMode] = useState<'inline' | 'fullscreen' | 'pip'>('inline');
  const [canFullscreen, setCanFullscreen] = useState(!isFallback);
  const [session, setSession] = useState<SessionInfo | null>(fallbackConfig ?? null);
  const [imageDataUrl, setImageDataUrl] = useState<string>('');
  const [loadingText, setLoadingText] = useState<string>('正在连接 Make It Clear…');
  const [errorText, setErrorText] = useState<string | null>(null);

  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [undoStack, setUndoStack] = useState<Annotation[][]>([]);
  const [redoStack, setRedoStack] = useState<Annotation[][]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [tool, setTool] = useState<EditorTool>('point');
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [dockHint, setDockHint] = useState<string | null>(null);
  const [canvasToast, setCanvasToast] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const [zoomMode, setZoomMode] = useState<'fit' | 'custom'>('fit');
  const [customScale, setCustomScale] = useState<number>(1);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 560, h: 400 });
  const [isPanning, setIsPanning] = useState(false);

  const [dragPinId, setDragPinId] = useState<string | null>(null);
  const [rectDraft, setRectDraft] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);
  const [freehandPts, setFreehandPts] = useState<Array<{ x: number; y: number }>>([]);

  const [sentKey, setSentKey] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statusKind, setStatusKind] = useState<'idle' | 'ok' | 'warn' | 'err'>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [fallbackCopyHint, setFallbackCopyHint] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  // Voice-to-text state (reuses v0.4.1 speechTranscript merging & cursor insertion)
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const speechSegmentsRef = useRef<string[]>([]);
  const speechTargetIdRef = useRef<string | null>(null);
  const cursorMapRef = useRef<Record<string, TextCursorRange>>({});
  const [listeningId, setListeningId] = useState<string | null>(null);
  const [interimVoice, setInterimVoice] = useState<string>('');

  activeSessionRef.current = session;
  const currentKey = useMemo(
    () => JSON.stringify([session?.sessionId, annotations]),
    [session?.sessionId, annotations]
  );
  const unchangedSinceSubmit = Boolean(sentKey && currentKey === sentKey);

  const flashToast = useCallback((msg: string) => {
    setCanvasToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setCanvasToast(null), 4200);
  }, []);

  // Measure stage container for accurate fit-to-view scaling
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({
          w: Math.max(120, rect.width - 40),
          h: Math.max(120, rect.height - 96),
        });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const displayScale = useMemo(() => {
    if (!session) return 1;
    if (zoomMode === 'custom') return customScale;
    const sx = stageSize.w / Math.max(1, session.width);
    const sy = stageSize.h / Math.max(1, session.height);
    return Math.max(0.1, Math.min(1, sx, sy));
  }, [session, zoomMode, customScale, stageSize]);

  const scheduleDraftSave = useCallback(
    (nextAnnotations: Annotation[]) => {
      const cur = activeSessionRef.current;
      if (!cur) return;
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current);
      }
      draftTimerRef.current = window.setTimeout(async () => {
        try {
          if (isFallback && fallbackConfig) {
            await fetch(`/api/draft?token=${encodeURIComponent(fallbackConfig.token)}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                imageVersion: cur.imageVersion,
                annotations: nextAnnotations,
              }),
            });
            return;
          }
          const app = appRef.current;
          if (!app) return;
          await app.callServerTool({
            name: 'mic_save_draft',
            arguments: {
              sessionId: cur.sessionId,
              imageVersion: cur.imageVersion,
              annotations: nextAnnotations,
            },
          });
        } catch {
          // Best-effort draft sync
        }
      }, 220);
    },
    [isFallback, fallbackConfig]
  );

  const commitAnnotations = useCallback(
    (updater: (prev: Annotation[]) => Annotation[], recordHistory = true) => {
      setAnnotations((prev) => {
        const next = updater(prev);
        if (recordHistory) {
          setUndoStack((u) => [...u.slice(-29), prev]);
          setRedoStack([]);
        }
        scheduleDraftSave(next);
        return next;
      });
      setConfirmClear(false);
    },
    [scheduleDraftSave]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const prevSnapshot = u[u.length - 1];
      setAnnotations((cur) => {
        setRedoStack((r) => [...r.slice(-29), cur]);
        scheduleDraftSave(prevSnapshot);
        return prevSnapshot;
      });
      return u.slice(0, -1);
    });
  }, [scheduleDraftSave]);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const nextSnapshot = r[r.length - 1];
      setAnnotations((cur) => {
        setUndoStack((u) => [...u.slice(-29), cur]);
        scheduleDraftSave(nextSnapshot);
        return nextSnapshot;
      });
      return r.slice(0, -1);
    });
  }, [scheduleDraftSave]);

  // Keyboard shortcuts for Undo / Redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  const stopVoice = useCallback(() => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // Ignore
      }
    }
    setListeningId(null);
    setInterimVoice('');
  }, []);

  const focusTextareaWithDictationHint = useCallback(
    (annId: string, reason?: string) => {
      const el = textareaRefs.current[annId];
      if (el) {
        el.focus();
      }
      const isMac =
        typeof navigator !== 'undefined' && /mac|darwin/i.test(navigator.platform || navigator.userAgent);
      const shortcut = isMac ? '双击 Fn（或听写键）' : 'Win + H';
      flashToast(
        reason
          ? `${reason}；已聚焦输入框，请按 ${shortcut} 使用系统原生语音听写`
          : `当前内置窗口不支持网页语音服务；已聚焦输入框，请按 ${shortcut} 使用系统原生语音听写`
      );
    },
    [flashToast]
  );

  const toggleVoiceForAnnotation = useCallback(
    (annId: string) => {
      if (listeningId === annId) {
        stopVoice();
        return;
      }

      stopVoice();

      const SpeechCtor =
        typeof window !== 'undefined'
          ? window.SpeechRecognition || window.webkitSpeechRecognition
          : undefined;
      if (!SpeechCtor) {
        focusTextareaWithDictationHint(annId, '当前内置窗口不支持网页语音识别');
        return;
      }

      try {
        const rec = new SpeechCtor();
        rec.lang = 'zh-CN';
        rec.continuous = true;
        rec.interimResults = true;
        speechSegmentsRef.current = [];
        speechTargetIdRef.current = annId;

        rec.onresult = (event) => {
          const finals: string[] = [];
          let interim = '';
          for (let i = 0; i < event.results.length; i++) {
            const res = event.results[i];
            const text = res?.[0]?.transcript ?? '';
            if (res?.isFinal) finals.push(text);
            else interim += text;
          }
          speechSegmentsRef.current = finals;
          setInterimVoice(interim.trim() || mergeFinalSpeechSegments(finals));
        };

        rec.onerror = (event) => {
          const code = event?.error || 'unknown';
          if (code === 'not-allowed' || code === 'service-not-allowed') {
            focusTextareaWithDictationHint(annId, '内置窗口未开放网页语音服务');
          } else if (code === 'network') {
            focusTextareaWithDictationHint(annId, '内置客户端无网页语音云端连接');
          } else if (code === 'audio-capture') {
            focusTextareaWithDictationHint(annId, '未检测到可用麦克风');
          } else if (code === 'no-speech') {
            flashToast('未检测到语音，请靠近麦克风重试');
          } else if (code !== 'aborted') {
            focusTextareaWithDictationHint(annId, `网页语音中断（${code}）`);
          }
        };

        rec.onend = () => {
          const targetId = speechTargetIdRef.current;
          const merged = mergeFinalSpeechSegments(speechSegmentsRef.current);
          speechTargetIdRef.current = null;
          speechSegmentsRef.current = [];
          recognitionRef.current = null;
          setListeningId(null);
          setInterimVoice('');

          if (targetId && merged) {
            const cursor = cursorMapRef.current[targetId];
            commitAnnotations((prev) =>
              prev.map((item) =>
                item.id === targetId
                  ? { ...item, text: insertTranscriptAtCursor(item.text, merged, cursor) }
                  : item
              )
            );
          }
        };

        recognitionRef.current = rec;
        setListeningId(annId);
        setInterimVoice('');
        setActiveId(annId);
        rec.start();
      } catch {
        focusTextareaWithDictationHint(annId, '无法启动网页语音识别');
        setListeningId(null);
      }
    },
    [listeningId, stopVoice, flashToast, focusTextareaWithDictationHint, commitAnnotations]
  );

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore
        }
      }
    };
  }, []);

  const loadSessionMedia = useCallback(
    async (sessionId: string) => {
      stopVoice();
      const stamp = ++loadIdRef.current;
      setSentKey('');
      setSession(null);
      setImageDataUrl('');
      setAnnotations([]);
      setUndoStack([]);
      setRedoStack([]);
      setActiveId(null);
      setZoomMode('fit');
      setDragPinId(null);
      setRectDraft(null);
      setFreehandPts([]);
      setTool('point');
      setShowAnnotations(true);
      setConfirmClear(false);
      setFallbackCopyHint(null);
      setStatusKind('idle');
      setStatusMessage('');
      setErrorText(null);
      setLoadingText('正在加载图片…');

      try {
        if (isFallback && fallbackConfig) {
          const res = await fetch(`/api/media?token=${encodeURIComponent(fallbackConfig.token)}`);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          if (stamp !== loadIdRef.current) return;
          setSession({
            sessionId: data.sessionId,
            imageVersion: data.imageVersion,
            imageName: data.imageName,
            width: data.width,
            height: data.height,
            mimeType: data.mimeType,
            isDemo: Boolean(data.isDemo),
            latestRevision: Number(data.latestRevision || 0),
          });
          setImageDataUrl(data.dataUrl || '');
          const drafts = Array.isArray(data.draftAnnotations) ? data.draftAnnotations : [];
          setAnnotations(drafts);
          setActiveId(drafts.length > 0 ? drafts[drafts.length - 1].id : null);
          setLoadingText('');
          return;
        }

        const app = appRef.current;
        if (!app) return;
        const result = await app.callServerTool({
          name: 'mic_get_session_media',
          arguments: { sessionId },
        });
        const sc = (result as { structuredContent?: Record<string, unknown> }).structuredContent;
        if (!sc || typeof sc.dataUrl !== 'string') {
          throw new Error('未能从本地服务加载图像数据');
        }
        if (stamp !== loadIdRef.current) return;
        setSession({
          sessionId: String(sc.sessionId),
          imageVersion: String(sc.imageVersion),
          imageName: String(sc.imageName),
          width: Number(sc.width),
          height: Number(sc.height),
          mimeType: (sc.mimeType as 'image/png' | 'image/jpeg') || 'image/png',
          isDemo: Boolean(sc.isDemo),
          isPreview: Boolean(sc.isPreview),
          latestRevision: Number(sc.latestRevision || 0),
        });
        setImageDataUrl(sc.dataUrl);
        const drafts = Array.isArray(sc.draftAnnotations)
          ? (sc.draftAnnotations as Annotation[])
          : [];
        setAnnotations(drafts);
        setActiveId(drafts.length > 0 ? drafts[drafts.length - 1].id : null);
        setLoadingText('');
      } catch (err) {
        if (stamp !== loadIdRef.current) return;
        setErrorText(err instanceof Error ? err.message : String(err));
        setLoadingText('');
      }
    },
    [isFallback, fallbackConfig]
  );

  // Connect to MCP Apps host (or bootstrap fallback)
  useEffect(() => {
    if (isFallback && fallbackConfig) {
      void loadSessionMedia(fallbackConfig.sessionId);
      return;
    }

    const app = new McpApp(
      { name: 'Make It Clear', version: '0.5.0-alpha.2' },
      { availableDisplayModes: ['inline', 'fullscreen'] }
    );
    appRef.current = app;

    const syncHostContext = (ctx: ReturnType<McpApp['getHostContext']>) => {
      if (!ctx) return;
      if (ctx.theme) applyDocumentTheme(ctx.theme);
      if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
      if (ctx.displayMode) setDisplayMode(ctx.displayMode);
      if (Array.isArray(ctx.availableDisplayModes)) {
        setCanFullscreen(ctx.availableDisplayModes.includes('fullscreen'));
      }
    };

    app.ontoolinput = () => {
      setLoadingText('正在准备图片会话…');
    };

    app.ontoolresult = (result) => {
      const sc = (result as { structuredContent?: Record<string, unknown> })?.structuredContent;
      if (sc && typeof sc.sessionId === 'string') {
        void loadSessionMedia(sc.sessionId);
      }
    };

    app.onhostcontextchanged = (ctx) => {
      syncHostContext(ctx);
    };

    let cancelled = false;
    app
      .connect()
      .then(() => {
        if (cancelled) return;
        setConnected(true);
        syncHostContext(app.getHostContext());
        setLoadingText((prev) =>
          prev === '正在连接 Make It Clear…' ? '等待 Agent 打开图片…' : prev
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorText(`MCP App 连接失败：${err instanceof Error ? err.message : String(err)}`);
        setLoadingText('');
      });

    return () => {
      cancelled = true;
    };
  }, [isFallback, fallbackConfig, loadSessionMedia]);

  const toggleDisplayMode = useCallback(async () => {
    const app = appRef.current;
    if (!app || isFallback) return;
    const nextMode = displayMode === 'fullscreen' ? 'inline' : 'fullscreen';
    try {
      const res = await app.requestDisplayMode({ mode: nextMode });
      if (res?.mode) {
        setDisplayMode(res.mode);
        if (nextMode === 'fullscreen' && res.mode !== 'fullscreen') {
          flashToast('当前客户端窗口暂不支持展开全屏');
        }
      }
    } catch {
      flashToast('当前客户端暂不支持切换全屏视图');
    }
  }, [displayMode, isFallback, flashToast]);

  const clientToNormalized = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } | null => {
      const img = imgRef.current;
      if (!img) return null;
      const rect = img.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return {
        x: clamp01((clientX - rect.left) / rect.width),
        y: clamp01((clientY - rect.top) / rect.height),
      };
    },
    []
  );

  // Stage panning when in 'select' mode
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tool !== 'select' || e.button !== 0 || !stageRef.current) return;
    if ((e.target as HTMLElement)?.closest('.mic-pin')) return;
    panRef.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      left: stageRef.current.scrollLeft,
      top: stageRef.current.scrollTop,
    };
    setIsPanning(true);
    stageRef.current.setPointerCapture(e.pointerId);
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panRef.current || !stageRef.current) return;
    stageRef.current.scrollLeft = panRef.current.left - (e.clientX - panRef.current.x);
    stageRef.current.scrollTop = panRef.current.top - (e.clientY - panRef.current.y);
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panRef.current) return;
    if (stageRef.current?.hasPointerCapture(e.pointerId)) {
      stageRef.current.releasePointerCapture(e.pointerId);
    }
    panRef.current = null;
    setIsPanning(false);
  };

  const handleStageWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!session || (!e.ctrlKey && !e.metaKey)) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    setZoomMode('custom');
    setCustomScale(Math.max(0.2, Math.min(4, +(displayScale * factor).toFixed(2))));
  };

  const ensureActiveForScope = (pt: { x: number; y: number }): string => {
    if (activeId && annotations.some((a) => a.id === activeId)) {
      return activeId;
    }
    const newAnn: Annotation = {
      id: makeId(),
      x: pt.x,
      y: pt.y,
      text: '',
      scopeTargetMode: 'whole_object',
      createdAt: Date.now(),
    };
    commitAnnotations((prev) => [...prev, newAnn]);
    setActiveId(newAnn.id);
    return newAnn.id;
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!session || e.button !== 0 || tool === 'select') return;
    const pt = clientToNormalized(e.clientX, e.clientY);
    if (!pt) return;

    if (!showAnnotations) setShowAnnotations(true);

    if (tool === 'point') {
      const newAnn: Annotation = {
        id: makeId(),
        x: pt.x,
        y: pt.y,
        text: '',
        scopeTargetMode: 'whole_object',
        createdAt: Date.now(),
      };
      commitAnnotations((prev) => [...prev, newAnn]);
      setActiveId(newAnn.id);
      setTimeout(() => {
        cardRefs.current[newAnn.id]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        textareaRefs.current[newAnn.id]?.focus();
      }, 24);
      return;
    }

    if (tool === 'rect') {
      ensureActiveForScope(pt);
      e.currentTarget.setPointerCapture(e.pointerId);
      setRectDraft({ startX: pt.x, startY: pt.y, curX: pt.x, curY: pt.y });
      return;
    }

    if (tool === 'draw') {
      ensureActiveForScope(pt);
      e.currentTarget.setPointerCapture(e.pointerId);
      setFreehandPts([pt]);
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!session) return;
    if (dragPinId) {
      const pt = clientToNormalized(e.clientX, e.clientY);
      if (!pt) return;
      setAnnotations((prev) =>
        prev.map((a) => (a.id === dragPinId ? { ...a, x: pt.x, y: pt.y } : a))
      );
      return;
    }
    if (rectDraft) {
      const pt = clientToNormalized(e.clientX, e.clientY);
      if (!pt) return;
      setRectDraft((prev) => (prev ? { ...prev, curX: pt.x, curY: pt.y } : null));
      return;
    }
    if (freehandPts.length > 0) {
      const pt = clientToNormalized(e.clientX, e.clientY);
      if (!pt) return;
      setFreehandPts((prev) => [...prev, pt]);
    }
  };

  const handleCanvasPointerUp = () => {
    if (dragPinId) {
      setDragPinId(null);
      scheduleDraftSave(annotations);
      return;
    }
    if (rectDraft && activeId) {
      const x1 = Math.min(rectDraft.startX, rectDraft.curX);
      const y1 = Math.min(rectDraft.startY, rectDraft.curY);
      const w = Math.abs(rectDraft.curX - rectDraft.startX);
      const h = Math.abs(rectDraft.curY - rectDraft.startY);
      setRectDraft(null);
      if (w >= 0.006 && h >= 0.006) {
        commitAnnotations((prev) =>
          prev.map((a) =>
            a.id === activeId
              ? {
                  ...a,
                  scopeShape: { kind: 'rect', x: x1, y: y1, width: w, height: h },
                }
              : a
          )
        );
        setTool('point');
      }
      return;
    }
    if (freehandPts.length > 0 && session && activeId) {
      const pixelPts = freehandPts.map((p) => ({
        x: p.x * session.width,
        y: p.y * session.height,
      }));
      setFreehandPts([]);
      const res = recognizeCircleOrEllipse(pixelPts, session.width, session.height);
      if (res.ok) {
        commitAnnotations((prev) =>
          prev.map((a) => (a.id === activeId ? { ...a, scopeShape: res.shape } : a))
        );
        flashToast(res.shape.kind === 'circle' ? '已识别为圆形范围' : '已识别为椭圆范围');
        setTool('point');
      } else {
        flashToast(res.reason);
      }
    }
  };

  const handleDelete = (id: string) => {
    commitAnnotations((prev) => prev.filter((a) => a.id !== id));
    if (activeId === id) setActiveId(null);
  };

  const handleClearScope = (id: string) => {
    commitAnnotations((prev) =>
      prev.map((a) => (a.id === id ? { ...a, scopeShape: undefined } : a))
    );
  };

  const handleToggleTargetMode = (id: string, mode: ScopeTargetMode) => {
    commitAnnotations((prev) =>
      prev.map((a) => (a.id === id ? { ...a, scopeTargetMode: mode } : a))
    );
  };

  const handleSubmit = async () => {
    if (!session || submitting || unchangedSinceSubmit) return;
    if (listeningId) {
      stopVoice();
    }
    if (annotations.length === 0) {
      setStatusKind('warn');
      setStatusMessage('请先在图片上点选至少 1 处批注。');
      return;
    }

    setSubmitting(true);
    setFallbackCopyHint(null);
    setCopiedCmd(false);
    setStatusKind('idle');
    setStatusMessage('正在保存批注…');

    const nextRevision = session.latestRevision + 1;
    const submitKey = currentKey;

    try {
      let receipt: SubmitReceipt;

      if (isFallback && fallbackConfig) {
        const res = await fetch(
          `/api/submit?token=${encodeURIComponent(fallbackConfig.token)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              imageVersion: session.imageVersion,
              revision: nextRevision,
              annotations,
            }),
          }
        );
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        receipt = data as SubmitReceipt;
        setSession((prev) => (prev ? { ...prev, latestRevision: receipt.revision } : prev));
        setSentKey(submitKey);
        const feedback = resolveFallbackSubmitFeedback(receipt);
        setStatusKind(feedback.statusKind);
        setStatusMessage(feedback.statusMessage);
        setFallbackCopyHint(feedback.copyPrompt);
        setSubmitting(false);
        return;
      }

      const app = appRef.current;
      if (!app) throw new Error('MCP App 尚未连接。');

      const submitRes = await app.callServerTool({
        name: 'mic_submit',
        arguments: {
          sessionId: session.sessionId,
          imageVersion: session.imageVersion,
          revision: nextRevision,
          annotations,
        },
      });

      const sc = (submitRes as { structuredContent?: SubmitReceipt; isError?: boolean })
        .structuredContent;
      if ((submitRes as { isError?: boolean }).isError || !sc || !sc.ok) {
        throw new Error('本地保存批注失败，请重试。');
      }

      receipt = sc;
      setSession((prev) => (prev ? { ...prev, latestRevision: receipt.revision } : prev));
      setSentKey(submitKey);
      setStatusKind('ok');
      setStatusMessage('批注已保存，正在发送到对话…');

      try {
        const msgRes = await app.sendMessage({
          role: 'user',
          content: [{ type: 'text', text: receipt.agentCommand }],
        });
        if (msgRes && (msgRes as { isError?: boolean }).isError) {
          setStatusKind('warn');
          setStatusMessage('批注已保存，宿主未接受自动续聊，请复制下方口令：');
          setFallbackCopyHint(receipt.agentCommand);
        } else {
          setStatusKind('ok');
          setStatusMessage('已提交给 Agent，正在处理中…');
        }
      } catch (msgErr) {
        const hostCaps = app.getHostCapabilities();
        if (hostCaps?.updateModelContext) {
          try {
            await app.updateModelContext({
              content: [
                {
                  type: 'text',
                  text: `Make It Clear 批注已保存：sessionId=${receipt.sessionId}, revision=${receipt.revision}`,
                },
              ],
            });
          } catch {
            // Non-fatal
          }
        }
        setStatusKind('warn');
        setStatusMessage(
          `批注已保存，自动续聊暂不可用（${
            msgErr instanceof Error ? msgErr.message : String(msgErr)
          }），请复制下方口令：`
        );
        setFallbackCopyHint(receipt.agentCommand);
      }
    } catch (err) {
      setStatusKind('err');
      setStatusMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyFallback = async () => {
    if (!fallbackCopyHint) return;
    try {
      await navigator.clipboard.writeText(fallbackCopyHint);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // User can still manually select & copy from the input box
    }
  };

  const renderedWidth = session ? Math.max(1, Math.round(session.width * displayScale)) : 0;
  const renderedHeight = session ? Math.max(1, Math.round(session.height * displayScale)) : 0;

  const renderScopeSvg = (scope: ScopeShape, isActive: boolean, key: string) => {
    if (!session) return null;
    const stroke = isActive ? '#315cef' : '#4f6ef7';
    const fill = isActive ? 'rgba(49, 92, 239, 0.16)' : 'rgba(49, 92, 239, 0.1)';
    const dash = isActive ? undefined : '6 4';

    if (scope.kind === 'rect') {
      return (
        <rect
          key={key}
          x={scope.x * renderedWidth}
          y={scope.y * renderedHeight}
          width={scope.width * renderedWidth}
          height={scope.height * renderedHeight}
          fill={fill}
          stroke={stroke}
          strokeWidth={2}
          strokeDasharray={dash}
          rx={2}
        />
      );
    }
    if (scope.kind === 'circle') {
      const r = scope.radiusPx * displayScale;
      return (
        <circle
          key={key}
          cx={scope.cx * renderedWidth}
          cy={scope.cy * renderedHeight}
          r={r}
          fill={fill}
          stroke={stroke}
          strokeWidth={2}
          strokeDasharray={dash}
        />
      );
    }
    const cx = scope.cx * renderedWidth;
    const cy = scope.cy * renderedHeight;
    return (
      <ellipse
        key={key}
        cx={cx}
        cy={cy}
        rx={scope.rxPx * displayScale}
        ry={scope.ryPx * displayScale}
        transform={`rotate(${scope.rotationDeg} ${cx} ${cy})`}
        fill={fill}
        stroke={stroke}
        strokeWidth={2}
        strokeDasharray={dash}
      />
    );
  };

  const getScopeTagPos = (scope: ScopeShape): { left: number; top: number } => {
    if (scope.kind === 'rect') {
      return { left: scope.x * renderedWidth, top: Math.max(2, scope.y * renderedHeight - 20) };
    }
    if (scope.kind === 'circle') {
      return {
        left: Math.max(2, scope.cx * renderedWidth - 20),
        top: Math.max(2, scope.cy * renderedHeight - scope.radiusPx * displayScale - 20),
      };
    }
    return {
      left: Math.max(2, scope.cx * renderedWidth - 20),
      top: Math.max(2, scope.cy * renderedHeight - Math.max(scope.rxPx, scope.ryPx) * displayScale - 20),
    };
  };

  const dockTools: Array<{
    mode: EditorTool;
    label: string;
    hint: string;
    icon: React.ReactNode;
  }> = [
    {
      mode: 'select',
      label: '选择',
      hint: '选择：拖动平移画布或调整已有编号位置（空白点击不新增批注）',
      icon: <IconSelect />,
    },
    {
      mode: 'point',
      label: '批注',
      hint: '批注：点击图片目标位置添加编号并输入修改意见',
      icon: <IconPin />,
    },
    {
      mode: 'rect',
      label: '框选',
      hint: '框选：拖动绘制矩形范围，绑定当前批注的同类修改区域',
      icon: <IconRect />,
    },
    {
      mode: 'draw',
      label: '画线',
      hint: '智能画线：随手圈出范围，自动识别圆形或椭圆区域',
      icon: <IconDraw />,
    },
  ];

  return (
    <div className="mic-shell">
      {/* Slim Top Header */}
      <header className="mic-header">
        <div className="mic-header-left">
          <div className="mic-logo-wrap">
            <MicBrandLogo />
            <span className="mic-brand-name">Make It Clear</span>
          </div>
          {session && (
            <>
              <span className="mic-divider-v" />
              <span className="mic-file-title" title={session.imageName}>
                {session.imageName}
              </span>
              <span
                className="mic-dim-pill"
                title={
                  session.isPreview
                    ? '画布已自动启用高清预览以防传输超限，提交坐标仍按原图分辨率精确计算'
                    : undefined
                }
              >
                {session.width} × {session.height}
              </span>
              {session.isDemo && <span className="mic-dim-pill">样图</span>}
              {isFallback && <span className="mic-dim-pill">本地页</span>}
            </>
          )}
          {!session && (
            <span className="mic-panel-hint">{connected ? '等待图片…' : '连接中…'}</span>
          )}
        </div>

        <div className="mic-header-right">
          <div className="mic-zoom-group">
            <button
              type="button"
              className="mic-zoom-btn"
              disabled={!session}
              title="缩小"
              onClick={() => {
                setZoomMode('custom');
                setCustomScale(Math.max(0.2, +(displayScale / 1.2).toFixed(2)));
              }}
            >
              −
            </button>
            <button
              type="button"
              className="mic-zoom-btn"
              disabled={!session}
              title="点击适应窗口"
              onClick={() => setZoomMode('fit')}
            >
              {Math.round(displayScale * 100)}%
            </button>
            <button
              type="button"
              className="mic-zoom-btn"
              disabled={!session}
              title="放大"
              onClick={() => {
                setZoomMode('custom');
                setCustomScale(Math.min(4, +(displayScale * 1.2).toFixed(2)));
              }}
            >
              +
            </button>
          </div>
          {!isFallback && connected && canFullscreen && (
            <button
              type="button"
              className={`mic-expand-btn ${displayMode === 'fullscreen' ? 'is-active' : ''}`}
              title={displayMode === 'fullscreen' ? '退出全屏' : '展开全屏'}
              onClick={() => void toggleDisplayMode()}
            >
              {displayMode === 'fullscreen' ? <IconCollapse /> : <IconExpand />}
            </button>
          )}
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="mic-workspace">
        {/* Center Canvas Area */}
        <section className="mic-canvas-pane">
          {canvasToast && <div className="mic-dock-toast">{canvasToast}</div>}

          <div
            ref={stageRef}
            className={`mic-stage-scroll ${isPanning ? 'is-panning' : ''}`}
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerUp}
            onPointerCancel={handleStagePointerUp}
            onWheel={handleStageWheel}
          >
            {errorText ? (
              <div className="mic-empty-box">
                <div className="mic-status-text err">{errorText}</div>
              </div>
            ) : !session || !imageDataUrl ? (
              <div className="mic-empty-box">{loadingText || '等待 Agent 打开图片…'}</div>
            ) : (
              <div
                className={`mic-canvas-frame mode-${tool}`}
                style={{ width: renderedWidth, height: renderedHeight }}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
              >
                <img
                  ref={imgRef}
                  src={imageDataUrl}
                  alt={session.imageName}
                  className="mic-image"
                  style={{ width: renderedWidth, height: renderedHeight }}
                  draggable={false}
                />

                {showAnnotations && (
                  <>
                    <svg className="mic-svg-overlay" viewBox={`0 0 ${renderedWidth} ${renderedHeight}`}>
                      {annotations.map((ann) =>
                        ann.scopeShape
                          ? renderScopeSvg(ann.scopeShape, ann.id === activeId, `s-${ann.id}`)
                          : null
                      )}
                      {rectDraft && (
                        <rect
                          x={Math.min(rectDraft.startX, rectDraft.curX) * renderedWidth}
                          y={Math.min(rectDraft.startY, rectDraft.curY) * renderedHeight}
                          width={Math.abs(rectDraft.curX - rectDraft.startX) * renderedWidth}
                          height={Math.abs(rectDraft.curY - rectDraft.startY) * renderedHeight}
                          fill="rgba(49, 92, 239, 0.16)"
                          stroke="#315cef"
                          strokeWidth={2}
                          rx={2}
                        />
                      )}
                      {freehandPts.length > 1 && (
                        <polyline
                          points={freehandPts
                            .map((p) => `${p.x * renderedWidth},${p.y * renderedHeight}`)
                            .join(' ')}
                          fill="none"
                          stroke="#315cef"
                          strokeWidth={2.5}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeDasharray="4 4"
                        />
                      )}
                    </svg>

                    <div className="mic-pins-layer">
                      {annotations.map((ann, idx) => {
                        const num = idx + 1;
                        const isActive = ann.id === activeId;
                        const tagPos = ann.scopeShape ? getScopeTagPos(ann.scopeShape) : null;
                        return (
                          <React.Fragment key={ann.id}>
                            {tagPos && (
                              <span
                                className="mic-scope-label"
                                style={{ left: tagPos.left, top: tagPos.top }}
                              >
                                {num} 范围
                              </span>
                            )}
                            <div
                              className="mic-pin-anchor"
                              style={{ left: `${ann.x * 100}%`, top: `${ann.y * 100}%` }}
                            />
                            <button
                              type="button"
                              className={`mic-pin ${isActive ? 'active' : ''}`}
                              style={{ left: `${ann.x * 100}%`, top: `${ann.y * 100}%` }}
                              title={`#${num} (${toPx(ann.x, session.width)}, ${toPx(ann.y, session.height)})`}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                setActiveId(ann.id);
                                setDragPinId(ann.id);
                                cardRefs.current[ann.id]?.scrollIntoView({
                                  behavior: 'smooth',
                                  block: 'nearest',
                                });
                                (
                                  e.currentTarget.parentElement?.parentElement as HTMLElement | null
                                )?.setPointerCapture?.(e.pointerId);
                              }}
                            >
                              {num}
                            </button>
                          </React.Fragment>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Floating Bottom Dock (v0.4.1 style) */}
          <div
            className="mic-dock-wrap"
            onMouseLeave={() => setDockHint(null)}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {dockHint && <div className="mic-dock-tooltip">{dockHint}</div>}
            <div className="mic-dock" role="toolbar" aria-label="批注工具栏">
              {dockTools.map((item) => (
                <button
                  key={item.mode}
                  type="button"
                  className={`mic-dock-btn ${tool === item.mode ? 'active' : ''}`}
                  disabled={!session}
                  aria-label={item.label}
                  onMouseEnter={() => setDockHint(item.hint)}
                  onFocus={() => setDockHint(item.hint)}
                  onBlur={() => setDockHint(null)}
                  onClick={() => setTool(item.mode)}
                >
                  {item.icon}
                  <span className="mic-dock-label">{item.label}</span>
                </button>
              ))}

              <span className="mic-dock-sep" />

              <button
                type="button"
                className={`mic-dock-btn icon-only ${!showAnnotations ? 'active' : ''}`}
                disabled={!session}
                aria-label={showAnnotations ? '隐藏标记' : '显示标记'}
                onMouseEnter={() =>
                  setDockHint(
                    showAnnotations
                      ? '隐藏标记：暂时隐藏所有编号与范围以查看干净原图'
                      : '显示标记：恢复显示所有编号与范围'
                  )
                }
                onClick={() => setShowAnnotations((v) => !v)}
              >
                <IconEye off={!showAnnotations} />
              </button>

              <span className="mic-dock-sep" />

              <button
                type="button"
                className="mic-dock-btn icon-only"
                disabled={undoStack.length === 0}
                aria-label="撤销"
                onMouseEnter={() => setDockHint('撤销上一步操作 (⌘Z / Ctrl+Z)')}
                onClick={handleUndo}
              >
                <IconUndo />
              </button>
              <button
                type="button"
                className="mic-dock-btn icon-only"
                disabled={redoStack.length === 0}
                aria-label="重做"
                onMouseEnter={() => setDockHint('重做已撤销的操作 (⇧⌘Z / Ctrl+Y)')}
                onClick={handleRedo}
              >
                <IconRedo />
              </button>

              <span className="mic-dock-sep" />

              {confirmClear ? (
                <button
                  type="button"
                  className="mic-dock-btn danger-confirm"
                  onClick={() => {
                    commitAnnotations(() => []);
                    setActiveId(null);
                    setConfirmClear(false);
                  }}
                  onMouseLeave={() => setConfirmClear(false)}
                >
                  确认清空
                </button>
              ) : (
                <button
                  type="button"
                  className="mic-dock-btn icon-only danger"
                  disabled={annotations.length === 0}
                  aria-label="清空批注"
                  onMouseEnter={() => setDockHint('清空当前图片上的全部批注')}
                  onClick={() => setConfirmClear(true)}
                >
                  <IconTrash />
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Right Modification Panel */}
        <aside className="mic-panel">
          <div className="mic-panel-header">
            <div className="mic-panel-title-row">
              <span className="mic-panel-title">修改意见</span>
              <span className="mic-count-pill">{annotations.length}</span>
            </div>
            <span className="mic-panel-hint">点图加号 · 可框选/画圈</span>
          </div>

          <div className="mic-list">
            {annotations.length === 0 ? (
              <div className="mic-empty-box">
                <div className="mic-empty-title">还没有批注</div>
                <div>在画布上点击需要修改的位置，即可添加编号并输入修改意见；需要限定范围时可使用底部「框选」或「画线」。</div>
              </div>
            ) : (
              annotations.map((ann, idx) => {
                const num = idx + 1;
                const isActive = ann.id === activeId;
                const px = session ? toPx(ann.x, session.width) : 0;
                const py = session ? toPx(ann.y, session.height) : 0;
                const pos = session
                  ? getPositionDetails(ann.x, ann.y, session.width, session.height)
                  : null;
                const sem = describeAnnotationScope(
                  ann,
                  num,
                  session?.width ?? 1000,
                  session?.height ?? 1000
                );
                return (
                  <div
                    key={ann.id}
                    ref={(el) => {
                      cardRefs.current[ann.id] = el;
                    }}
                    className={`mic-card ${isActive ? 'active' : ''}`}
                    onClick={() => setActiveId(ann.id)}
                  >
                    <div className="mic-card-head">
                      <div className="mic-card-meta">
                        <span className="mic-card-num">{num}</span>
                        <span className="mic-card-coords">
                          ({px}, {py})
                        </span>
                        {pos && <span className="mic-panel-hint">{pos.region}</span>}
                        <span className="mic-scope-pill">{sem.badgeLabel}</span>
                      </div>
                      <button
                        type="button"
                        className="mic-icon-del"
                        title="删除此条批注"
                        aria-label={`删除第 ${num} 条批注`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDelete(ann.id);
                        }}
                      >
                        <IconTrash />
                      </button>
                    </div>

                    <textarea
                      ref={(el) => {
                        textareaRefs.current[ann.id] = el;
                      }}
                      className="mic-textarea"
                      placeholder="输入这里的修改意见，或点击下方「语音」直接说…"
                      value={ann.text}
                      onSelect={(e) => {
                        cursorMapRef.current[ann.id] = {
                          start: e.currentTarget.selectionStart ?? ann.text.length,
                          end: e.currentTarget.selectionEnd ?? ann.text.length,
                        };
                      }}
                      onChange={(e) => {
                        const val = e.target.value;
                        cursorMapRef.current[ann.id] = {
                          start: e.currentTarget.selectionStart ?? val.length,
                          end: e.currentTarget.selectionEnd ?? val.length,
                        };
                        commitAnnotations(
                          (prev) =>
                            prev.map((item) =>
                              item.id === ann.id ? { ...item, text: val } : item
                            ),
                          false
                        );
                      }}
                    />

                    {listeningId === ann.id && (
                      <div className="mic-voice-interim">
                        正在听写：{interimVoice || '请说话，再次点击「停止」写入…'}
                      </div>
                    )}

                    <div className="mic-card-foot">
                      <div className="mic-chip-row">
                        <button
                          type="button"
                          className={`mic-chip-btn ${listeningId === ann.id ? 'is-recording' : ''}`}
                          title={listeningId === ann.id ? '停止语音并写入' : '语音输入修改意见'}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleVoiceForAnnotation(ann.id);
                          }}
                        >
                          <IconMic />
                          <span>{listeningId === ann.id ? '停止' : '语音'}</span>
                        </button>
                        <button
                          type="button"
                          className="mic-chip-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveId(ann.id);
                            setTool('rect');
                          }}
                        >
                          {ann.scopeShape?.kind === 'rect' ? '重框' : '框选'}
                        </button>
                        <button
                          type="button"
                          className="mic-chip-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveId(ann.id);
                            setTool('draw');
                          }}
                        >
                          {ann.scopeShape && ann.scopeShape.kind !== 'rect' ? '重画' : '画线'}
                        </button>
                        {ann.scopeShape && (
                          <button
                            type="button"
                            className="mic-chip-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleClearScope(ann.id);
                            }}
                          >
                            去范围
                          </button>
                        )}
                      </div>

                      {ann.scopeShape && (
                        <div className="mic-seg" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className={`mic-seg-btn ${ann.scopeTargetMode !== 'region_only' ? 'active' : ''}`}
                            onClick={() => handleToggleTargetMode(ann.id, 'whole_object')}
                          >
                            对象整体
                          </button>
                          <button
                            type="button"
                            className={`mic-seg-btn ${ann.scopeTargetMode === 'region_only' ? 'active' : ''}`}
                            onClick={() => handleToggleTargetMode(ann.id, 'region_only')}
                          >
                            仅限区域
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Sticky Bottom Submit Footer */}
          <div className="mic-submit-bar">
            <div className="mic-submit-row">
              <div className={`mic-status-text ${statusKind !== 'idle' ? statusKind : ''}`}>
                {statusMessage ||
                  (unchangedSinceSubmit
                    ? '当前批注已提交，修改后可再次提交'
                    : annotations.length > 0
                      ? `已准备 ${annotations.length} 条批注`
                      : '点选图片后即可提交给 Agent')}
              </div>
              <button
                type="button"
                className="mic-submit-btn"
                disabled={!session || submitting || annotations.length === 0 || unchangedSinceSubmit}
                onClick={handleSubmit}
              >
                {submitting
                  ? '提交中…'
                  : unchangedSinceSubmit
                    ? '已提交'
                    : `提交给 Agent (${annotations.length})`}
              </button>
            </div>

            {fallbackCopyHint && (
              <div className="mic-fallback-box">
                <input
                  type="text"
                  readOnly
                  className="mic-fallback-input"
                  value={fallbackCopyHint}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button type="button" className="mic-chip-btn" onClick={handleCopyFallback}>
                  {copiedCmd ? '已复制' : '复制'}
                </button>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
