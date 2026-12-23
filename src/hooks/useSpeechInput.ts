import { useCallback, useEffect, useRef, useState } from 'react';
import type { ImageTabSession } from './useMarkHereStore';
import {
  insertTranscriptAtCursor,
  mergeFinalSpeechSegments,
  type TextCursorRange,
} from '../utils/speechTranscript';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  readonly error: string;
  readonly message?: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  processLocally?: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

interface SpeechRecognitionConstructor {
  new (): SpeechRecognitionInstance;
  available?: (options: {
    langs: string[];
    processLocally?: boolean;
  }) => Promise<'available' | 'downloadable' | 'downloading' | 'unavailable'>;
}

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null;
}

function mapSpeechErrorToMessage(errorCode: string): string {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return '未获得麦克风或语音识别权限，请检查浏览器权限设置，或使用键盘/系统听写输入';
    case 'audio-capture':
      return '未检测到可用麦克风设备，请检查音频输入设备或继续使用键盘输入';
    case 'language-not-supported':
      return '当前浏览器不支持普通话（zh-CN）语音识别，请使用键盘或操作系统自带听写';
    case 'network':
      return '浏览器语音识别服务网络连接异常，已停止听写（原有文字已保留）';
    case 'no-speech':
      return '未检测到语音输入，已自动结束听写';
    default:
      return '语音识别未能完成，已结束听写，请继续使用键盘或操作系统自带听写';
  }
}

interface ActiveSpeechSession {
  token: number;
  tabId: string;
  imageSrc: string;
  annotationId: string;
  recognition: SpeechRecognitionInstance;
  finalByIndex: Map<number, string>;
  committed: boolean;
  aborted: boolean;
  stopFallbackTimer: number | null;
  watchdogTimer: number | null;
}

interface UseSpeechInputOptions {
  tabs: ImageTabSession[];
  activeTabId: string | null;
  getCursorForAnnotation: (tabId: string, annotationId: string) => TextCursorRange | null;
  advanceCursorForAnnotation: (tabId: string, annotationId: string, nextPos: number) => void;
  onCommitVoiceTextToTab: (
    tabId: string,
    expectedImageSrc: string,
    annotationId: string,
    nextText: string
  ) => void;
  onNotify: (message: string, tone?: 'info' | 'error') => void;
}

const SILENCE_WATCHDOG_MS = 20_000;
const STOP_FALLBACK_MS = 1500;

export function useSpeechInput({
  tabs,
  activeTabId,
  getCursorForAnnotation,
  advanceCursorForAnnotation,
  onCommitVoiceTextToTab,
  onNotify,
}: UseSpeechInputOptions) {
  const [listeningTarget, setListeningTarget] = useState<{
    tabId: string;
    annotationId: string;
  } | null>(null);
  const [interimPreview, setInterimPreview] = useState<string>('');
  const [pendingConsentTarget, setPendingConsentTarget] = useState<{
    tabId: string;
    annotationId: string;
  } | null>(null);

  const sessionCounterRef = useRef(0);
  const activeSessionRef = useRef<ActiveSpeechSession | null>(null);
  const hasConsentedOnlineRef = useRef(false);

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;
  const onCommitRef = useRef(onCommitVoiceTextToTab);
  onCommitRef.current = onCommitVoiceTextToTab;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const getCursorRef = useRef(getCursorForAnnotation);
  getCursorRef.current = getCursorForAnnotation;
  const advanceCursorRef = useRef(advanceCursorForAnnotation);
  advanceCursorRef.current = advanceCursorForAnnotation;

  const clearSessionTimers = (session: ActiveSpeechSession) => {
    if (session.stopFallbackTimer !== null) {
      window.clearTimeout(session.stopFallbackTimer);
      session.stopFallbackTimer = null;
    }
    if (session.watchdogTimer !== null) {
      window.clearTimeout(session.watchdogTimer);
      session.watchdogTimer = null;
    }
  };

  /**
   * Commits finalized segments strictly back to `(session.tabId, session.imageSrc, session.annotationId)`.
   * Never writes by index or to the newly switched foreground tab!
   */
  const finalizeSessionCommit = useCallback((session: ActiveSpeechSession) => {
    if (session.committed || session.aborted) return;
    session.committed = true;
    clearSessionTimers(session);

    const boundTab = tabsRef.current.find((t) => t.tabId === session.tabId);
    if (!boundTab || boundTab.image.src !== session.imageSrc) {
      return;
    }
    const targetAnn = boundTab.history.present.find(
      (a) => a.id === session.annotationId
    );
    if (!targetAnn) {
      return;
    }

    const orderedIndexes = Array.from(session.finalByIndex.keys()).sort((a, b) => a - b);
    const orderedSegments = orderedIndexes.map((idx) => session.finalByIndex.get(idx) ?? '');
    const mergedTranscript = mergeFinalSpeechSegments(orderedSegments);

    if (!mergedTranscript.trim()) {
      return;
    }

    const cursor = getCursorRef.current(session.tabId, session.annotationId);
    const nextText = insertTranscriptAtCursor(targetAnn.text, mergedTranscript, cursor);

    if (nextText !== targetAnn.text) {
      onCommitRef.current(
        session.tabId,
        session.imageSrc,
        session.annotationId,
        nextText
      );
      const insertedLen = mergedTranscript.trim().length;
      const basePos =
        targetAnn.text.length === 0
          ? 0
          : cursor && cursor.end >= 0 && cursor.end <= targetAnn.text.length
            ? cursor.end
            : targetAnn.text.length;
      advanceCursorRef.current(session.tabId, session.annotationId, basePos + insertedLen);
    }
  }, []);

  const abortActiveSession = useCallback((silent = true) => {
    const current = activeSessionRef.current;
    if (!current) return;
    current.aborted = true;
    clearSessionTimers(current);
    activeSessionRef.current = null;
    setListeningTarget(null);
    setInterimPreview('');
    try {
      current.recognition.abort();
    } catch {
      // Ignore
    }
    if (!silent) {
      onNotifyRef.current('已取消本次语音听写，原有文字已保留');
    }
  }, []);

  /**
   * Ends active dictation immediately (e.g. when switching tabs), committing any already-finalized
   * segments strictly to the originating `(tabId, annotationId)` and closing the recognizer so
   * late callbacks cannot fire or cross-write to the new tab.
   */
  const finishListeningOnTabSwitch = useCallback(() => {
    const current = activeSessionRef.current;
    if (!current || current.aborted) {
      setPendingConsentTarget(null);
      return;
    }
    finalizeSessionCommit(current);
    current.aborted = true;
    clearSessionTimers(current);
    activeSessionRef.current = null;
    setListeningTarget(null);
    setInterimPreview('');
    setPendingConsentTarget(null);
    try {
      current.recognition.stop();
    } catch {
      // Ignore
    }
  }, [finalizeSessionCommit]);

  const stopListening = useCallback(() => {
    const current = activeSessionRef.current;
    if (!current || current.aborted) return;

    if (current.watchdogTimer !== null) {
      window.clearTimeout(current.watchdogTimer);
      current.watchdogTimer = null;
    }

    try {
      current.recognition.stop();
    } catch {
      finalizeSessionCommit(current);
      if (activeSessionRef.current?.token === current.token) {
        activeSessionRef.current = null;
        setListeningTarget(null);
        setInterimPreview('');
      }
      return;
    }

    if (current.stopFallbackTimer === null) {
      current.stopFallbackTimer = window.setTimeout(() => {
        if (activeSessionRef.current?.token !== current.token) return;
        finalizeSessionCommit(current);
        activeSessionRef.current = null;
        setListeningTarget(null);
        setInterimPreview('');
      }, STOP_FALLBACK_MS);
    }
  }, [finalizeSessionCommit]);

  const launchRecognitionSession = useCallback(
    (tabId: string, annotationId: string, useLocalProcess: boolean) => {
      const boundTab = tabsRef.current.find((t) => t.tabId === tabId);
      if (!boundTab) return;
      const exists = boundTab.history.present.some((a) => a.id === annotationId);
      if (!exists) return;

      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        onNotifyRef.current(
          '当前浏览器不支持网页语音识别，请直接使用键盘输入或开启系统自带听写功能',
          'error'
        );
        return;
      }

      const existing = activeSessionRef.current;
      if (existing) {
        finalizeSessionCommit(existing);
        existing.aborted = true;
        clearSessionTimers(existing);
        activeSessionRef.current = null;
        try {
          existing.recognition.abort();
        } catch {
          // Ignore
        }
      }

      const recognition = new Ctor();
      recognition.lang = 'zh-CN';
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      if (useLocalProcess && 'processLocally' in recognition) {
        recognition.processLocally = true;
      }

      const token = ++sessionCounterRef.current;
      const session: ActiveSpeechSession = {
        token,
        tabId,
        imageSrc: boundTab.image.src,
        annotationId,
        recognition,
        finalByIndex: new Map(),
        committed: false,
        aborted: false,
        stopFallbackTimer: null,
        watchdogTimer: null,
      };

      const resetWatchdog = () => {
        if (session.watchdogTimer !== null) {
          window.clearTimeout(session.watchdogTimer);
        }
        session.watchdogTimer = window.setTimeout(() => {
          if (activeSessionRef.current?.token !== session.token || session.aborted) {
            return;
          }
          finalizeSessionCommit(session);
          session.aborted = true;
          activeSessionRef.current = null;
          setListeningTarget(null);
          setInterimPreview('');
          try {
            session.recognition.abort();
          } catch {
            // Ignore
          }
          onNotifyRef.current('长时间未检测到新的语音响应，已自动结束听写');
        }, SILENCE_WATCHDOG_MS);
      };

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        if (activeSessionRef.current?.token !== session.token || session.aborted) {
          return;
        }
        resetWatchdog();

        const interimParts: string[] = [];
        const results = event.results;
        for (let i = 0; i < results.length; i++) {
          const res = results[i];
          const alt = res?.[0];
          const chunk = alt?.transcript ?? '';
          if (res.isFinal) {
            session.finalByIndex.set(i, chunk);
          } else if (chunk.trim()) {
            interimParts.push(chunk.trim());
          }
        }

        const orderedIndexes = Array.from(session.finalByIndex.keys()).sort(
          (a, b) => a - b
        );
        const finalSoFar = mergeFinalSpeechSegments(
          orderedIndexes.map((idx) => session.finalByIndex.get(idx) ?? '')
        );
        const liveInterim = interimParts.join('');
        setInterimPreview(
          finalSoFar && liveInterim
            ? `${finalSoFar}${liveInterim}`
            : finalSoFar || liveInterim
        );
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (activeSessionRef.current?.token !== session.token || session.aborted) {
          return;
        }
        clearSessionTimers(session);

        if (event.error === 'aborted') {
          session.aborted = true;
          activeSessionRef.current = null;
          setListeningTarget(null);
          setInterimPreview('');
          return;
        }

        if (session.finalByIndex.size > 0) {
          finalizeSessionCommit(session);
        }
        session.aborted = true;
        activeSessionRef.current = null;
        setListeningTarget(null);
        setInterimPreview('');
        onNotifyRef.current(
          mapSpeechErrorToMessage(event.error),
          event.error === 'no-speech' ? 'info' : 'error'
        );
      };

      recognition.onend = () => {
        if (activeSessionRef.current?.token !== session.token) {
          return;
        }
        clearSessionTimers(session);
        if (!session.aborted) {
          finalizeSessionCommit(session);
        }
        activeSessionRef.current = null;
        setListeningTarget(null);
        setInterimPreview('');
      };

      activeSessionRef.current = session;
      setListeningTarget({ tabId, annotationId });
      setInterimPreview('');
      resetWatchdog();

      try {
        recognition.start();
      } catch {
        clearSessionTimers(session);
        activeSessionRef.current = null;
        setListeningTarget(null);
        setInterimPreview('');
        onNotifyRef.current(
          '无法启动浏览器语音识别，请检查麦克风权限或直接使用键盘输入',
          'error'
        );
      }
    },
    [finalizeSessionCommit]
  );

  const toggleVoiceForAnnotation = useCallback(
    async (annotationId: string) => {
      const currTabId = activeTabIdRef.current;
      if (!currTabId) return;

      if (
        activeSessionRef.current &&
        activeSessionRef.current.tabId === currTabId &&
        activeSessionRef.current.annotationId === annotationId &&
        !activeSessionRef.current.aborted
      ) {
        stopListening();
        return;
      }

      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        onNotifyRef.current(
          '当前浏览器不支持网页语音识别（Web Speech API），请直接使用键盘输入或开启系统自带听写',
          'error'
        );
        return;
      }

      let localAvailable = false;
      if (typeof Ctor.available === 'function') {
        try {
          const status = await Ctor.available({
            langs: ['zh-CN'],
            processLocally: true,
          });
          localAvailable = status === 'available';
        } catch {
          localAvailable = false;
        }
      }

      if (!localAvailable && !hasConsentedOnlineRef.current) {
        if (activeSessionRef.current) {
          stopListening();
        }
        setPendingConsentTarget({ tabId: currTabId, annotationId });
        return;
      }

      launchRecognitionSession(currTabId, annotationId, localAvailable);
    },
    [launchRecognitionSession, stopListening]
  );

  const confirmOnlineConsent = useCallback(() => {
    const target = pendingConsentTarget;
    hasConsentedOnlineRef.current = true;
    setPendingConsentTarget(null);
    if (target) {
      launchRecognitionSession(target.tabId, target.annotationId, false);
    }
  }, [launchRecognitionSession, pendingConsentTarget]);

  const declineOnlineConsent = useCallback(() => {
    const target = pendingConsentTarget;
    setPendingConsentTarget(null);
    return target;
  }, [pendingConsentTarget]);

  // Immediately abort if the bound tab was closed, its image was replaced, or target annotation was deleted
  useEffect(() => {
    const current = activeSessionRef.current;
    if (!current) {
      if (pendingConsentTarget) {
        const tab = tabs.find((t) => t.tabId === pendingConsentTarget.tabId);
        const valid =
          tab &&
          tab.tabId === activeTabId &&
          tab.history.present.some((a) => a.id === pendingConsentTarget.annotationId);
        if (!valid) {
          setPendingConsentTarget(null);
        }
      }
      return;
    }

    // If activeTabId switched away from the session's bound tab, end & commit cleanly to the originating tab
    if (activeTabId !== current.tabId) {
      finishListeningOnTabSwitch();
      return;
    }

    const boundTab = tabs.find((t) => t.tabId === current.tabId);
    const tabOrImageGone = !boundTab || boundTab.image.src !== current.imageSrc;
    const annotationGone =
      !boundTab ||
      !boundTab.history.present.some((a) => a.id === current.annotationId);

    if (tabOrImageGone || annotationGone) {
      abortActiveSession(true);
    }
  }, [
    abortActiveSession,
    activeTabId,
    finishListeningOnTabSwitch,
    pendingConsentTarget,
    tabs,
  ]);

  useEffect(() => {
    return () => {
      const current = activeSessionRef.current;
      if (current) {
        current.aborted = true;
        clearSessionTimers(current);
        activeSessionRef.current = null;
        try {
          current.recognition.abort();
        } catch {
          // Ignore
        }
      }
    };
  }, []);

  const listeningAnnotationId =
    listeningTarget && listeningTarget.tabId === activeTabId
      ? listeningTarget.annotationId
      : null;

  return {
    listeningAnnotationId,
    interimPreview: listeningAnnotationId ? interimPreview : '',
    pendingConsentAnnotationId:
      pendingConsentTarget && pendingConsentTarget.tabId === activeTabId
        ? pendingConsentTarget.annotationId
        : null,
    toggleVoiceForAnnotation: (id: string) => void toggleVoiceForAnnotation(id),
    stopListening,
    cancelListening: () => abortActiveSession(false),
    abortListeningSilently: () => abortActiveSession(true),
    finishListeningOnTabSwitch,
    confirmOnlineConsent,
    declineOnlineConsent,
  };
}
