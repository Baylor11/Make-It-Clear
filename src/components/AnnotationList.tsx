import React, { useEffect, useRef, useState } from 'react';
import {
  BoxSelect,
  CircleDashed,
  HelpCircle,
  Mic,
  RotateCcw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AiExportMode,
  Annotation,
  CropRect,
  LoadedImage,
  ScopeShape,
  ScopeTargetMode,
} from '../types/annotation';
import type { ProjectType } from '../types/project';
import {
  getCropPixelBox,
  getEffectiveScope,
  getPositionDetails,
  getRectVisibleDetails,
} from '../utils/coordinates';
import {
  describeAnnotationScope,
  getEffectiveScopeTargetMode,
} from '../utils/scopeSemantics';
import type { TextCursorRange } from '../utils/speechTranscript';

interface AnnotationListProps {
  projectType?: ProjectType;
  tabId: string;
  image: LoadedImage;
  cropRect?: CropRect;
  annotations: Annotation[];
  activeId: string | null;
  hoveredId: string | null;
  focusRequestId: string | null;
  aiExportMode: AiExportMode;
  listeningAnnotationId: string | null;
  interimPreview: string;
  isDrawerMode?: boolean;
  onCloseDrawer?: () => void;
  onSelectAnnotation: (id: string) => void;
  onHoverAnnotation: (id: string | null) => void;
  onUpdateText: (id: string, text: string) => void;
  onDeleteAnnotation: (id: string) => void;
  onChangeScopeTargetMode: (id: string, mode: ScopeTargetMode) => void;
  onStartRedrawScope: (id: string, preferredKind: ScopeShape['kind']) => void;
  onRemoveScope: (id: string) => void;
  onToggleVoice: (id: string) => void;
  onStopVoice: () => void;
  onCancelVoice: () => void;
  onRecordCursor: (tabId: string, id: string, range: TextCursorRange) => void;
  onClearFocusRequest: () => void;
  focusTextareaRef?: React.MutableRefObject<((id: string) => void) | null>;
}

export const AnnotationList: React.FC<AnnotationListProps> = ({
  projectType = 'image',
  tabId,
  image,
  cropRect,
  annotations,
  activeId,
  hoveredId,
  focusRequestId,
  listeningAnnotationId,
  interimPreview,
  isDrawerMode = false,
  onCloseDrawer,
  onSelectAnnotation,
  onHoverAnnotation,
  onUpdateText,
  onDeleteAnnotation,
  onChangeScopeTargetMode,
  onStartRedrawScope,
  onRemoveScope,
  onToggleVoice,
  onStopVoice,
  onCancelVoice,
  onRecordCursor,
  onClearFocusRequest,
  focusTextareaRef,
}) => {
  const [helpOpen, setHelpOpen] = useState(false);
  const helpContainerRef = useRef<HTMLDivElement | null>(null);
  const helpTriggerRef = useRef<HTMLButtonElement | null>(null);
  const textareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const composingIdRef = useRef<string | null>(null);
  const measuredTextMapRef = useRef<Record<string, string>>({});

  // Never auto-open help on tab/slide switch or project change
  useEffect(() => {
    setHelpOpen(false);
  }, [tabId, projectType]);

  useEffect(() => {
    if (!helpOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        helpContainerRef.current &&
        !helpContainerRef.current.contains(e.target as Node)
      ) {
        setHelpOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setHelpOpen(false);
        helpTriggerRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [helpOpen]);

  useEffect(() => {
    if (!focusTextareaRef) return;
    focusTextareaRef.current = (id: string) => {
      textareaRefs.current[id]?.focus();
    };
    return () => {
      focusTextareaRef.current = null;
    };
  }, [focusTextareaRef]);

  useEffect(() => {
    measuredTextMapRef.current = {};
    annotations.forEach((ann) => {
      const el = textareaRefs.current[ann.id];
      if (el) {
        el.style.height = 'auto';
        el.style.height = `${Math.max(56, el.scrollHeight)}px`;
        measuredTextMapRef.current[ann.id] = ann.text;
      }
    });
  }, [tabId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!focusRequestId) return;
    const input = textareaRefs.current[focusRequestId];
    const card = cardRefs.current[focusRequestId];
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    if (input) {
      input.focus();
    }
    onClearFocusRequest();
  }, [focusRequestId, onClearFocusRequest]);

  useEffect(() => {
    if (!activeId) return;
    const card = cardRefs.current[activeId];
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activeId, tabId]);

  const adjustTextareaHeight = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(56, el.scrollHeight)}px`;
  };

  useEffect(() => {
    const activeIds = new Set<string>();
    annotations.forEach((ann) => {
      activeIds.add(ann.id);
      if (measuredTextMapRef.current[ann.id] !== ann.text) {
        adjustTextareaHeight(textareaRefs.current[ann.id]);
        measuredTextMapRef.current[ann.id] = ann.text;
      }
    });
    Object.keys(measuredTextMapRef.current).forEach((id) => {
      if (!activeIds.has(id)) {
        delete measuredTextMapRef.current[id];
      }
    });
  }, [annotations]);

  const syncCursor = (id: string, el: HTMLTextAreaElement) => {
    onRecordCursor(tabId, id, {
      start: el.selectionStart ?? el.value.length,
      end: el.selectionEnd ?? el.value.length,
    });
  };

  const cropBox = getCropPixelBox(image.width, image.height, cropRect);

  const describeScopeTooltip = (
    scope: ScopeShape | undefined,
    posTooltip: string
  ) => {
    if (!scope) return posTooltip;
    if (scope.kind === 'rect') {
      const r = getRectVisibleDetails(scope, image.width, image.height, cropRect);
      return `${posTooltip}｜矩形范围：左上 (${r.x1Px}, ${r.y1Px} px) → 右下 (${r.x2Px}, ${r.y2Px} px)`;
    }
    if (scope.kind === 'circle') {
      const cx = Math.round(scope.cx * image.width - cropBox.x);
      const cy = Math.round(scope.cy * image.height - cropBox.y);
      return `${posTooltip}｜圆形范围：圆心 (${cx}, ${cy} px)，半径 r=${Math.round(scope.radiusPx)} px`;
    }
    const cx = Math.round(scope.cx * image.width - cropBox.x);
    const cy = Math.round(scope.cy * image.height - cropBox.y);
    return `${posTooltip}｜椭圆范围：中心 (${cx}, ${cy} px)，半轴 (${Math.round(scope.rxPx)}, ${Math.round(scope.ryPx)} px)，倾角 ${scope.rotationDeg}°`;
  };

  return (
    <aside
      aria-label="修改意见面板"
      data-testid="annotation-list-panel"
      className={`${
        isDrawerMode
          ? 'w-80 max-w-[85vw] shadow-xl'
          : 'w-72 lg:w-82 xl:w-90 shrink-0'
      } bg-white border-l border-slate-200 flex flex-col h-full`}
    >
      {/* Row 2 horizontally aligned header (h-10) */}
      <div
        data-testid="top-row-2-right"
        className="h-10 shrink-0 px-4 border-b border-slate-200 flex items-center justify-between gap-2 relative"
      >
        <div className="flex items-center gap-2">
          <h2 className="text-xs font-semibold text-slate-900">修改意见</h2>
          <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 text-[11px] font-semibold tabular-nums">
            {annotations.length}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <div ref={helpContainerRef} className="relative">
            <button
              ref={helpTriggerRef}
              type="button"
              data-testid="editor-help-trigger"
              aria-label={projectType === 'ppt' ? 'PPT 标注帮助' : '图片标注帮助'}
              aria-expanded={helpOpen}
              aria-haspopup="dialog"
              title="使用帮助"
              onClick={() => setHelpOpen((prev) => !prev)}
              className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                helpOpen
                  ? 'bg-blue-50 text-blue-600'
                  : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
              }`}
            >
              <HelpCircle className="w-4 h-4" />
            </button>

            {helpOpen && (
              <div
                role="dialog"
                data-testid="editor-help-popover"
                aria-label={projectType === 'ppt' ? 'PPT 标注帮助' : '图片标注帮助'}
                className="absolute right-0 top-full mt-2 z-40 w-72 rounded-xl bg-white border border-slate-200 shadow-lg p-3.5 text-left text-xs text-slate-600 space-y-2"
              >
                <div className="flex items-center justify-between pb-1.5 border-b border-slate-100">
                  <span className="font-semibold text-slate-900">
                    {projectType === 'ppt' ? 'PPT 逐页标注说明' : '图片标注说明'}
                  </span>
                  <button
                    type="button"
                    aria-label="关闭帮助"
                    onClick={() => {
                      setHelpOpen(false);
                      helpTriggerRef.current?.focus();
                    }}
                    className="w-5 h-5 rounded flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {projectType === 'ppt' ? (
                  <ul className="space-y-1.5 text-[11px] leading-relaxed">
                    <li>1. 点击左侧缩略图或上/下箭头切页，每页批注、范围、缩放和撤销记录各自独立。</li>
                    <li>2. 选择底部「批注」点击画面标出位置，再用「框选」或「画线」圈定修改范围。</li>
                    <li>3. 静态预览不播放动画与转场；「另存原始 PPTX」始终保留完整原件。</li>
                  </ul>
                ) : (
                  <ul className="space-y-1.5 text-[11px] leading-relaxed">
                    <li>1. 选择底部「批注」点击画面标出目标，在右侧填写或语音输入修改意见。</li>
                    <li>2. 选中已有批注后，可用「框选」或「画线」关联局部范围；「裁剪」为非破坏性裁剪。</li>
                    <li>3. 可通过顶部标签或左侧缩略图切换项目内多张图片，导出时按当前图或整项 .micr 备份。</li>
                  </ul>
                )}
              </div>
            )}
          </div>

          {isDrawerMode && onCloseDrawer && (
            <button
              type="button"
              aria-label="关闭修改意见抽屉"
              onClick={onCloseDrawer}
              className="w-6 h-6 rounded flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Items container */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {annotations.length === 0 ? (
          <div className="h-full min-h-48 flex items-center justify-center text-center px-6">
            <p className="text-xs text-slate-400 leading-relaxed">
              选择底部批注，在画面上点出位置
            </p>
          </div>
        ) : (
          annotations.map((ann, idx) => {
            const number = idx + 1;
            const isHighlighted = activeId === ann.id || hoveredId === ann.id;
            const isListeningThis = listeningAnnotationId === ann.id;
            const scope = getEffectiveScope(ann);
            const scopeTargetMode = getEffectiveScopeTargetMode(ann);
            const scopeInfo = describeAnnotationScope(
              ann,
              number,
              image.width,
              image.height
            );

            const pos = getPositionDetails(
              ann.x,
              ann.y,
              image.width,
              image.height,
              cropRect
            );
            const posTooltip =
              typeof pos.px === 'number' && typeof pos.py === 'number'
                ? `真实定位点：${pos.region} (${pos.pctX}%, ${pos.pctY}%) · ${pos.px}, ${pos.py} px`
                : `真实定位点：${pos.region} (${pos.pctX}%, ${pos.pctY}%)`;

            return (
              <div
                key={ann.id}
                ref={(el) => {
                  cardRefs.current[ann.id] = el;
                }}
                data-testid={`annotation-card-${number}`}
                onClick={() => onSelectAnnotation(ann.id)}
                onMouseEnter={() => onHoverAnnotation(ann.id)}
                onMouseLeave={() => onHoverAnnotation(null)}
                className={`rounded-md border p-3 transition-colors ${
                  isHighlighted
                    ? 'border-blue-500 bg-blue-50/35'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                {/* Title row */}
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      title={posTooltip}
                      className="w-5 h-5 rounded-full bg-blue-600 text-white text-xs font-bold inline-flex items-center justify-center shrink-0"
                    >
                      {number}
                    </span>
                    <span
                      data-testid={`scope-badge-${number}`}
                      title={describeScopeTooltip(scope, posTooltip)}
                      className={`inline-flex items-center gap-1 text-xs font-medium truncate ${
                        scopeInfo.hasScope ? 'text-blue-700' : 'text-slate-600'
                      }`}
                    >
                      {scope?.kind === 'rect' && (
                        <BoxSelect className="w-3.5 h-3.5 shrink-0 text-blue-600" />
                      )}
                      {(scope?.kind === 'circle' || scope?.kind === 'ellipse') && (
                        <CircleDashed className="w-3.5 h-3.5 shrink-0 text-blue-600" />
                      )}
                      <span className="truncate">{scopeInfo.badgeLabel}</span>
                      {scopeInfo.shapeNameCn && (
                        <span className="text-[11px] text-blue-500 font-normal shrink-0">
                          · {scopeInfo.shapeNameCn}
                        </span>
                      )}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      data-testid={`voice-btn-${number}`}
                      aria-label={`语音输入到第 ${number} 条`}
                      aria-pressed={isListeningThis}
                      title={
                        isListeningThis
                          ? `停止第 ${number} 条语音听写并写入`
                          : `语音输入到第 ${number} 条`
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectAnnotation(ann.id);
                        onToggleVoice(ann.id);
                      }}
                      className={`h-6 px-1.5 rounded inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer ${
                        isListeningThis
                          ? 'bg-blue-600 text-white hover:bg-blue-700'
                          : 'text-slate-500 hover:text-blue-600 hover:bg-blue-50 border border-transparent hover:border-blue-200'
                      }`}
                    >
                      <Mic className="w-3.5 h-3.5" />
                    </button>

                    <div className="h-3.5 w-px bg-slate-200" />

                    <button
                      type="button"
                      aria-label={`删除标记 ${number}`}
                      title="删除此条标记（后续编号自动重排）"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteAnnotation(ann.id);
                      }}
                      className="w-6 h-6 rounded flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Bound scope controls: Target mode toggle (对象整体 / 仅限区域) + Redraw / Remove */}
                {scope && (
                  <div className="flex flex-wrap items-center justify-between gap-1.5 mb-2 text-[11px]">
                    <div
                      role="group"
                      aria-label={`第 ${number} 条范围修改方式`}
                      className="inline-flex items-center p-0.5 rounded bg-slate-100 border border-slate-200/80"
                    >
                      <button
                        type="button"
                        data-testid={`scope-mode-whole-${number}`}
                        aria-pressed={scopeTargetMode === 'whole_object'}
                        title="对象整体：即使范围仅圈到对象一部分，也完整修改整件同类对象"
                        onClick={(e) => {
                          e.stopPropagation();
                          onChangeScopeTargetMode(ann.id, 'whole_object');
                        }}
                        className={`px-1.5 py-0.5 rounded-xs font-medium cursor-pointer transition-colors ${
                          scopeTargetMode === 'whole_object'
                            ? 'bg-white text-blue-700 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        对象整体
                      </button>
                      <button
                        type="button"
                        data-testid={`scope-mode-region-${number}`}
                        aria-pressed={scopeTargetMode === 'region_only'}
                        title="仅限区域：仅修改落入范围线内部的局部内容，范围外部分保持原样"
                        onClick={(e) => {
                          e.stopPropagation();
                          onChangeScopeTargetMode(ann.id, 'region_only');
                        }}
                        className={`px-1.5 py-0.5 rounded-xs font-medium cursor-pointer transition-colors ${
                          scopeTargetMode === 'region_only'
                            ? 'bg-white text-blue-700 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        仅限区域
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onStartRedrawScope(ann.id, scope.kind);
                        }}
                        title="重新绘制当前批注的关联范围（成功后才替换旧范围）"
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-200 bg-white text-slate-600 hover:text-blue-700 hover:border-blue-300 cursor-pointer"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                        <span>重画</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveScope(ann.id);
                        }}
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-200 bg-white text-slate-600 hover:text-red-600 hover:border-red-200 cursor-pointer"
                      >
                        <X className="w-2.5 h-2.5" />
                        <span>移除</span>
                      </button>
                    </div>
                  </div>
                )}

                {isListeningThis && (
                  <div
                    data-testid={`voice-status-${number}`}
                    onClick={(e) => e.stopPropagation()}
                    className="mb-2 rounded border border-blue-200 bg-blue-50/80 px-2.5 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-medium text-blue-800">
                        <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse" />
                        <span>正在听写</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={onStopVoice}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-600 text-white text-[11px] font-medium hover:bg-blue-700 cursor-pointer"
                        >
                          <Square className="w-2.5 h-2.5 fill-current" />
                          <span>停止</span>
                        </button>
                        <button
                          type="button"
                          onClick={onCancelVoice}
                          className="px-2 py-0.5 rounded border border-slate-300 bg-white text-slate-600 text-[11px] font-medium hover:bg-slate-50 cursor-pointer"
                        >
                          取消
                        </button>
                      </div>
                    </div>
                    {interimPreview && (
                      <p className="mt-1.5 text-slate-600 leading-snug break-words">
                        识别预览：{interimPreview}
                      </p>
                    )}
                  </div>
                )}

                <textarea
                  ref={(el) => {
                    const isFirstMount = Boolean(
                      el && !textareaRefs.current[ann.id]
                    );
                    textareaRefs.current[ann.id] = el;
                    if (isFirstMount) {
                      adjustTextareaHeight(el);
                      measuredTextMapRef.current[ann.id] = ann.text;
                    }
                  }}
                  value={ann.text}
                  rows={2}
                  placeholder={`描述第 ${number} 处需要如何修改（可打字或点麦克风口述，Enter 完成）...`}
                  onFocus={(e) => {
                    onSelectAnnotation(ann.id);
                    syncCursor(ann.id, e.currentTarget);
                  }}
                  onClick={(e) => syncCursor(ann.id, e.currentTarget)}
                  onKeyUp={(e) => syncCursor(ann.id, e.currentTarget)}
                  onSelect={(e) => syncCursor(ann.id, e.currentTarget)}
                  onBlur={(e) => syncCursor(ann.id, e.currentTarget)}
                  onCompositionStart={() => {
                    composingIdRef.current = ann.id;
                  }}
                  onCompositionEnd={() => {
                    composingIdRef.current = null;
                  }}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    measuredTextMapRef.current[ann.id] = nextVal;
                    syncCursor(ann.id, e.target);
                    onUpdateText(ann.id, nextVal);
                    adjustTextareaHeight(e.target);
                  }}
                  onKeyDown={(e) => {
                    const nativeEvent = e.nativeEvent;
                    const isImeComposing =
                      nativeEvent.isComposing ||
                      nativeEvent.keyCode === 229 ||
                      composingIdRef.current === ann.id;

                    if (isImeComposing) {
                      return;
                    }

                    if (
                      e.key === 'Enter' &&
                      !e.shiftKey &&
                      !e.metaKey &&
                      !e.ctrlKey &&
                      !e.altKey
                    ) {
                      e.preventDefault();
                      e.currentTarget.blur();
                    } else if (e.key === 'Escape') {
                      if (isListeningThis) {
                        e.preventDefault();
                        e.stopPropagation();
                        onCancelVoice();
                        return;
                      }
                      e.stopPropagation();
                      e.currentTarget.blur();
                    }
                  }}
                  className="w-full resize-none overflow-hidden rounded border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none leading-relaxed"
                />
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
