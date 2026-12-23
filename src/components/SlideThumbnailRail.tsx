import React, { useEffect, useRef } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Crop,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import type { ImageTabSession } from '../hooks/useMarkHereStore';
import type { ProjectType } from '../types/project';
import type { PptxDeck } from '../utils/pptx';

interface SlideThumbnailRailProps {
  projectType: ProjectType;
  deck?: PptxDeck | null;
  tabs: ImageTabSession[];
  activeTabId: string;
  thumbUrls?: Record<string, string>;
  collapsed?: boolean;
  isDrawerMode?: boolean;
  onToggleCollapse?: () => void;
  onCloseDrawer?: () => void;
  onSelectSlide: (tabId: string) => void;
  onRequestThumb?: (slideIndex: number) => void;
}

export const SlideThumbnailRail: React.FC<SlideThumbnailRailProps> = ({
  projectType,
  deck,
  tabs,
  activeTabId,
  thumbUrls = {},
  collapsed = false,
  isDrawerMode = false,
  onToggleCollapse,
  onCloseDrawer,
  onSelectSlide,
  onRequestThumb,
}) => {
  const listRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const isPpt = projectType === 'ppt' && Boolean(deck);
  const activeIndex = Math.max(
    0,
    tabs.findIndex((t) => t.tabId === activeTabId)
  );
  const canGoPrev = activeIndex > 0;
  const canGoNext = activeIndex < tabs.length - 1;

  const handlePrev = () => {
    if (canGoPrev) {
      onSelectSlide(tabs[activeIndex - 1].tabId);
    }
  };

  const handleNext = () => {
    if (canGoNext) {
      onSelectSlide(tabs[activeIndex + 1].tabId);
    }
  };

  // Auto-scroll active item into view whenever selection changes (from top tab, left rail, or keyboard)
  useEffect(() => {
    if (collapsed && !isDrawerMode) return;
    const activeEl = itemRefs.current[activeTabId];
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [activeTabId, collapsed, isDrawerMode]);

  // Lazy-render PPT slide thumbnails as they enter the scroll viewport
  useEffect(() => {
    if (!isPpt || !onRequestThumb || (collapsed && !isDrawerMode)) return;
    const root = listRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') {
      for (let i = 0; i < Math.min(6, tabs.length); i++) {
        onRequestThumb(i);
      }
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const idxStr = (entry.target as HTMLElement).dataset.slideIndex;
          const idx = idxStr ? parseInt(idxStr, 10) : NaN;
          if (Number.isFinite(idx) && idx >= 0 && idx < tabs.length) {
            onRequestThumb(idx);
          }
        }
      },
      {
        root,
        rootMargin: '180px 0px',
        threshold: 0.01,
      }
    );

    tabs.forEach((tab) => {
      const el = itemRefs.current[tab.tabId];
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, [collapsed, isDrawerMode, isPpt, onRequestThumb, tabs]);

  // Collapsed slim vertical bar on desktop (preserves visible page counter & prev/next controls)
  if (collapsed && !isDrawerMode) {
    return (
      <aside
        aria-label={isPpt ? '幻灯片导航（已收起）' : '图片导航（已收起）'}
        data-testid="left-thumbnail-rail-collapsed"
        className="w-10 shrink-0 bg-white border-r border-slate-200 flex flex-col items-center py-2 gap-2 select-none"
      >
        {onToggleCollapse && (
          <button
            type="button"
            data-testid="expand-left-rail-btn"
            onClick={onToggleCollapse}
            aria-label={isPpt ? '展开幻灯片列表' : '展开图片缩略图列表'}
            title={isPpt ? '展开幻灯片列表' : '展开图片列表'}
            className="w-7 h-7 rounded-md flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        )}
        <span
          data-testid="rail-page-indicator"
          className="text-[10px] font-semibold text-slate-600 tabular-nums leading-tight text-center"
        >
          {activeIndex + 1}/{tabs.length}
        </span>
        <div className="flex flex-col items-center gap-1 mt-1">
          <button
            type="button"
            disabled={!canGoPrev}
            onClick={handlePrev}
            aria-label={isPpt ? '上一页' : '上一张'}
            title={isPpt ? '上一页' : '上一张'}
            className="w-7 h-7 rounded-md flex items-center justify-center text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
          >
            <ChevronUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canGoNext}
            onClick={handleNext}
            aria-label={isPpt ? '下一页' : '下一张'}
            title={isPpt ? '下一页' : '下一张'}
            className="w-7 h-7 rounded-md flex items-center justify-center text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
        </div>
      </aside>
    );
  }

  const aspectRatio =
    isPpt && deck ? `${deck.slideWidth} / ${deck.slideHeight}` : '16 / 10';

  return (
    <aside
      aria-label={isPpt ? '幻灯片列表' : '图片缩略图列表'}
      data-testid={isPpt ? 'ppt-slide-rail' : 'image-thumbnail-rail'}
      className={`${
        isDrawerMode
          ? 'w-56 max-w-[78vw] shadow-xl h-full'
          : 'w-[208px] shrink-0'
      } bg-white border-r border-slate-200 flex flex-col select-none relative`}
    >
      {/* Row 2 aligned header (h-10): Title + Counter + Prev/Next + Collapse */}
      <div className="h-10 shrink-0 px-3 border-b border-slate-200 flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-xs font-semibold text-slate-900 shrink-0">
            {isPpt ? '幻灯片' : '图片'}
          </h2>
          <span
            data-testid="rail-page-indicator"
            className="text-[11px] font-medium text-slate-500 tabular-nums shrink-0"
          >
            {activeIndex + 1} / {tabs.length}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            data-testid="rail-prev-btn"
            disabled={!canGoPrev}
            onClick={handlePrev}
            aria-label={isPpt ? '上一页' : '上一张'}
            title={isPpt ? '上一页' : '上一张'}
            className="w-6 h-6 rounded flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
          >
            <ChevronUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-testid="rail-next-btn"
            disabled={!canGoNext}
            onClick={handleNext}
            aria-label={isPpt ? '下一页' : '下一张'}
            title={isPpt ? '下一页' : '下一张'}
            className="w-6 h-6 rounded flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
          {isDrawerMode && onCloseDrawer ? (
            <button
              type="button"
              onClick={onCloseDrawer}
              aria-label="收起缩略图抽屉"
              title="收起"
              className="w-6 h-6 rounded flex items-center justify-center text-slate-400 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              <PanelLeftClose className="w-3.5 h-3.5" />
            </button>
          ) : (
            onToggleCollapse && (
              <button
                type="button"
                data-testid="collapse-left-rail-btn"
                onClick={onToggleCollapse}
                aria-label={isPpt ? '收起幻灯片列表' : '收起图片列表'}
                title="收起左侧栏"
                className="w-6 h-6 rounded flex items-center justify-center text-slate-400 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
              >
                <PanelLeftClose className="w-3.5 h-3.5" />
              </button>
            )
          )}
        </div>
      </div>

      {/* Scrollable thumbnail list */}
      <div
        ref={listRef}
        role="listbox"
        aria-label={isPpt ? '选择幻灯片页面' : '选择项目图片'}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
            e.preventDefault();
            handlePrev();
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
            e.preventDefault();
            handleNext();
          }
        }}
        className="flex-1 overflow-y-auto p-2 space-y-2"
      >
        {tabs.map((tab, idx) => {
          const slide = isPpt && deck ? deck.slides[idx] : undefined;
          const isActive = tab.tabId === activeTabId;
          const noteCount = tab.history.present.length;
          const isCropped = Boolean(tab.history.cropRect);
          const thumbSrc = isPpt
            ? thumbUrls[tab.tabId] || tab.image.src || ''
            : tab.image.src || '';
          const warnings = slide?.warnings ?? [];
          const hasWarnings = warnings.length > 0;
          const itemNumber = slide?.slideNumber ?? idx + 1;
          const labelText = isPpt
            ? slide?.title || `第 ${itemNumber} 页`
            : tab.displayName;
          const fullTitle =
            !isPpt && tab.displayName !== tab.image.name
              ? `${tab.displayName}（原始文件名：${tab.image.name}）`
              : labelText;

          return (
            <button
              key={tab.tabId}
              ref={(el) => {
                itemRefs.current[tab.tabId] = el;
              }}
              type="button"
              role="option"
              aria-selected={isActive}
              data-slide-index={idx}
              data-modified={noteCount > 0 || isCropped ? 'true' : 'false'}
              data-testid={
                isPpt
                  ? `ppt-slide-thumb-${itemNumber}`
                  : `image-rail-thumb-${itemNumber}`
              }
              onClick={() => {
                onSelectSlide(tab.tabId);
                if (isDrawerMode && onCloseDrawer) {
                  onCloseDrawer();
                }
              }}
              className={`w-full text-left rounded-xl px-2 py-2 transition-colors cursor-pointer group focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                isActive
                  ? 'bg-blue-50/85'
                  : 'hover:bg-slate-50/90'
              }`}
            >
              <div className="flex items-start gap-2">
                {/* Item number column */}
                <div className="w-4 shrink-0 flex flex-col items-center pt-0.5 gap-1">
                  <span
                    className={`text-[11px] font-medium tabular-nums ${
                      isActive ? 'text-blue-600 font-semibold' : 'text-slate-400'
                    }`}
                  >
                    {itemNumber}
                  </span>
                  {hasWarnings && (
                    <span
                      title={warnings.map((w) => w.message).join('\n')}
                      className="text-amber-500"
                    >
                      <AlertTriangle className="w-3 h-3" />
                    </span>
                  )}
                </div>

                {/* Thumbnail box + filename */}
                <div className="flex-1 min-w-0">
                  <div
                    className={`w-full rounded-md overflow-hidden bg-slate-100 relative transition-all ${
                      isActive
                        ? 'ring-2 ring-blue-600 shadow-xs'
                        : 'ring-1 ring-slate-200/90 group-hover:ring-slate-300'
                    }`}
                    style={{ aspectRatio }}
                  >
                    {thumbSrc ? (
                      <img
                        src={thumbSrc}
                        alt={fullTitle}
                        loading="lazy"
                        decoding="async"
                        className={`w-full h-full block ${
                          isPpt
                            ? 'object-contain bg-white'
                            : 'object-cover bg-slate-50'
                        }`}
                        draggable={false}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-slate-100/80 text-[10px] text-slate-400">
                        加载中…
                      </div>
                    )}

                    {slide?.isBlank && (
                      <span className="absolute bottom-1 left-1 px-1 py-0.5 rounded bg-slate-900/55 text-[9px] text-white leading-none">
                        空白页
                      </span>
                    )}

                    {/* Top-right status badges: annotation count & crop indicator */}
                    {(noteCount > 0 || isCropped) && (
                      <div className="absolute top-1 right-1 flex items-center gap-1">
                        {isCropped && (
                          <span
                            data-testid={`rail-crop-badge-${itemNumber}`}
                            title="已裁剪"
                            aria-label="已裁剪"
                            className="w-4.5 h-4.5 rounded bg-slate-900/80 text-white inline-flex items-center justify-center shadow-xs"
                          >
                            <Crop className="w-2.5 h-2.5" />
                          </span>
                        )}
                        {noteCount > 0 && (
                          <span
                            data-testid={
                              isPpt
                                ? `ppt-slide-count-${itemNumber}`
                                : `rail-note-badge-${itemNumber}`
                            }
                            title={`${noteCount} 条批注`}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-600 text-white text-[10px] font-semibold leading-none shadow-xs tabular-nums"
                          >
                            <MessageSquare className="w-2.5 h-2.5" />
                            <span>{noteCount}</span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="mt-1.5 px-0.5">
                    <span
                      className={`block text-[11px] truncate ${
                        isActive
                          ? 'text-blue-700 font-semibold'
                          : 'text-slate-600'
                      }`}
                      title={fullTitle}
                    >
                      {labelText}
                    </span>
                  </div>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
};
