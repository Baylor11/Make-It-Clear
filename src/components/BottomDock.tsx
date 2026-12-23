import React, { useState } from 'react';
import {
  BoxSelect,
  Check,
  Crop,
  Eye,
  EyeOff,
  Lasso,
  MapPin,
  MousePointer,
  Redo2,
  Save,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { ToolMode } from '../types/annotation';

interface BottomDockProps {
  toolMode: ToolMode;
  hasActiveAnnotation: boolean;
  showAnnotations: boolean;
  annotationCount: number;
  canUndo: boolean;
  canRedo: boolean;
  canClear: boolean;
  isSaving: boolean;
  isProjectSaved: boolean;
  hasUnsavedProjectChanges: boolean;
  onSelectTool: (mode: ToolMode) => void;
  onToggleAnnotationsVisibility: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSaveProject: () => void;
  onRequestClear: () => void;
}

/**
 * Floating bottom toolbar centered relative to the center canvas:
 * Order: 「选择　批注　框选　画线　裁剪｜显隐｜撤销　重做｜保存　清空」
 * - First 5 items: Icon + 2-char name (text collapses cleanly on narrow canvas widths while preserving tooltip & aria-label)
 * - Eye icon: one-click toggle to hide/show all auxiliary markers & scopes without affecting annotation data
 * - Undo & Redo: ONLY a pair of reverse curved arrows (icon-only)
 * - Save & Clear: spaced apart (`ml-2.5`), Clear requires separate confirmation
 * - Shows an instant description pill on BOTH mouse hover AND keyboard focus (`:focus`)
 */
export const BottomDock: React.FC<BottomDockProps> = ({
  toolMode,
  hasActiveAnnotation,
  showAnnotations,
  annotationCount,
  canUndo,
  canRedo,
  canClear,
  isSaving,
  isProjectSaved,
  hasUnsavedProjectChanges,
  onSelectTool,
  onToggleAnnotationsVisibility,
  onUndo,
  onRedo,
  onSaveProject,
  onRequestClear,
}) => {
  const [activeHint, setActiveHint] = useState<string | null>(null);

  const tools: Array<{
    mode: ToolMode;
    label: string;
    description: string;
    ariaLabel: string;
    needsSelection?: boolean;
    icon: React.ReactNode;
  }> = [
    {
      mode: 'select',
      label: '选择',
      ariaLabel: '选择',
      description: '选择：选中或拖动已有标记与范围、缩放与平移画布（空白点击不加点）',
      icon: <MousePointer className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      mode: 'point',
      label: '批注',
      ariaLabel: '批注',
      description: '批注：点击图片目标位置新增编号并输入修改意见',
      icon: <MapPin className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      mode: 'rect',
      label: '框选',
      ariaLabel: '框选',
      needsSelection: true,
      description: hasActiveAnnotation
        ? '框选：为当前已选批注拖动绘制矩形同类修改范围'
        : '框选：需先选中或新增一条批注，再为其添加矩形范围',
      icon: <BoxSelect className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      mode: 'draw',
      label: '画线',
      ariaLabel: '智能画线',
      needsSelection: true,
      description: hasActiveAnnotation
        ? '智能画线：随手圈出同类对象绑定当前批注，自动识别圆或椭圆范围'
        : '智能画线：需先选中或新增一条批注，再随手画圈添加圆或椭圆范围',
      icon: <Lasso className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      mode: 'crop',
      label: '裁剪',
      ariaLabel: '裁剪',
      description: '裁剪：拖动选区或调整边角进行非破坏性裁剪（随时可恢复原图）',
      icon: <Crop className="w-3.5 h-3.5 shrink-0" />,
    },
  ];

  const visibilityHint = showAnnotations
    ? annotationCount > 0
      ? '隐藏批注标记：一键暂时隐藏画布上全部辅助标记以查看干净原图（不影响批注数据）'
      : '隐藏批注标记：切换画布辅助标记显示与隐藏（不影响批注数据）'
    : '显示批注标记：当前已隐藏画布辅助标记，点击恢复显示（批注数据完整保留）';

  const undoHint = canUndo
    ? '撤销：回退当前图片上一步操作 (⌘Z / Ctrl+Z)'
    : '撤销：当前图片暂无可撤销的操作';
  const redoHint = canRedo
    ? '重做：恢复当前图片已撤销的操作 (⇧⌘Z / Ctrl+Y)'
    : '重做：当前图片暂无可重做的操作';
  const saveHint = isProjectSaved
    ? '内容已保存：全部图片、批注与裁剪内容已写入本地项目（视图缩放与模式已自动记忆）'
    : '保存：将全部已打开图片、批注、范围与裁剪保存为本地项目 (⌘S / Ctrl+S)';
  const clearHint = canClear
    ? '清空：仅移除当前图片的批注与范围（保留图片、裁剪及本地存档，需确认）'
    : '清空：当前图片暂无批注可清空';

  return (
    <div
      role="toolbar"
      aria-label="画布底部编辑工具栏"
      data-testid="bottom-floating-dock"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onMouseLeave={() => setActiveHint(null)}
      className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 max-w-[calc(100%-16px)] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden bg-white/95 border border-slate-200 shadow-md rounded-lg px-1.5 sm:px-2 py-1.5 flex items-center gap-0.5 sm:gap-1 select-none"
    >
      {/* Floating accessible tooltip pill rendered on BOTH hover and keyboard focus */}
      {activeHint && (
        <div
          role="tooltip"
          data-testid="dock-tooltip"
          className="pointer-events-none absolute -top-9 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded bg-slate-900 text-white text-[11px] font-medium whitespace-nowrap shadow-sm border border-slate-800 max-w-[90vw] truncate"
        >
          {activeHint}
        </div>
      )}

      {/* Group 1: 选择　批注　框选　画线　裁剪 */}
      <div className="flex items-center gap-0.5">
        {tools.map((item) => {
          const active = toolMode === item.mode;
          const softUnavailable = Boolean(
            item.needsSelection && !hasActiveAnnotation && !active
          );
          return (
            <button
              key={item.mode}
              type="button"
              data-testid={`dock-tool-${item.mode}`}
              aria-label={item.ariaLabel}
              aria-pressed={active}
              aria-disabled={softUnavailable || undefined}
              title={item.description}
              onMouseEnter={() => setActiveHint(item.description)}
              onFocus={() => setActiveHint(item.description)}
              onBlur={() => setActiveHint(null)}
              onClick={() => onSelectTool(item.mode)}
              className={`inline-flex items-center justify-center gap-1.5 h-8 px-2 @[620px]:px-2.5 rounded-md text-xs font-medium cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                active
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : softUnavailable
                    ? 'text-slate-400 hover:bg-slate-100 hover:text-slate-600'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {item.icon}
              <span className="hidden @[620px]:inline whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Divider: Visibility toggle */}
      <div className="h-5 w-px bg-slate-200 mx-0.5 sm:mx-1 shrink-0" />

      <button
        type="button"
        data-testid="dock-toggle-visibility"
        aria-label={showAnnotations ? '隐藏批注标记' : '显示批注标记'}
        aria-pressed={!showAnnotations}
        title={visibilityHint}
        onMouseEnter={() => setActiveHint(visibilityHint)}
        onFocus={() => setActiveHint(visibilityHint)}
        onBlur={() => setActiveHint(null)}
        onClick={onToggleAnnotationsVisibility}
        className={`w-8 h-8 rounded-md inline-flex items-center justify-center cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
          !showAnnotations
            ? 'bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100/80'
            : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
        }`}
      >
        {showAnnotations ? (
          <Eye className="w-4 h-4" />
        ) : (
          <EyeOff className="w-4 h-4" />
        )}
      </button>

      {/* Divider 1 */}
      <div className="h-5 w-px bg-slate-200 mx-0.5 sm:mx-1 shrink-0" />

      {/* Group 2: 撤销　重做 (ONLY a pair of reverse curved arrows) */}
      <div className="flex items-center gap-0.5">
        <span
          onMouseEnter={() => setActiveHint(undoHint)}
          onMouseLeave={() => setActiveHint(null)}
          className="inline-flex"
        >
          <button
            type="button"
            data-testid="dock-undo"
            aria-label="撤销"
            title={undoHint}
            disabled={!canUndo}
            onFocus={() => setActiveHint(undoHint)}
            onBlur={() => setActiveHint(null)}
            onClick={onUndo}
            className="w-8 h-8 rounded-md inline-flex items-center justify-center text-slate-700 hover:bg-slate-100 hover:text-slate-900 disabled:text-slate-300 disabled:pointer-events-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <Undo2 className="w-4 h-4" />
          </button>
        </span>

        <span
          onMouseEnter={() => setActiveHint(redoHint)}
          onMouseLeave={() => setActiveHint(null)}
          className="inline-flex"
        >
          <button
            type="button"
            data-testid="dock-redo"
            aria-label="重做"
            title={redoHint}
            disabled={!canRedo}
            onFocus={() => setActiveHint(redoHint)}
            onBlur={() => setActiveHint(null)}
            onClick={onRedo}
            className="w-8 h-8 rounded-md inline-flex items-center justify-center text-slate-700 hover:bg-slate-100 hover:text-slate-900 disabled:text-slate-300 disabled:pointer-events-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <Redo2 className="w-4 h-4" />
          </button>
        </span>
      </div>

      {/* Divider 2 */}
      <div className="h-5 w-px bg-slate-200 mx-0.5 sm:mx-1 shrink-0" />

      {/* Group 3: 保存　清空 (spaced apart so Clear cannot be clicked accidentally) */}
      <div className="flex items-center">
        <button
          type="button"
          data-testid="dock-save"
          aria-label={isProjectSaved ? '内容已保存' : '保存'}
          title={saveHint}
          disabled={isSaving}
          onMouseEnter={() => setActiveHint(saveHint)}
          onFocus={() => setActiveHint(saveHint)}
          onBlur={() => setActiveHint(null)}
          onClick={onSaveProject}
          className={`relative inline-flex items-center justify-center gap-1.5 h-8 px-2 @[620px]:px-2.5 rounded-md text-xs font-medium cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 ${
            isProjectSaved
              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100/70'
              : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          {isProjectSaved ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span className="hidden @[620px]:inline whitespace-nowrap">
                内容已保存
              </span>
            </>
          ) : (
            <>
              <Save className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden @[620px]:inline whitespace-nowrap">
                {isSaving ? '保存中' : '保存'}
              </span>
              {hasUnsavedProjectChanges && (
                <span
                  data-testid="unsaved-dot"
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-blue-600 shrink-0"
                />
              )}
            </>
          )}
        </button>

        <span
          onMouseEnter={() => setActiveHint(clearHint)}
          onMouseLeave={() => setActiveHint(null)}
          className="inline-flex ml-2 @[620px]:ml-3"
        >
          <button
            type="button"
            data-testid="dock-clear"
            aria-label="清空"
            title={clearHint}
            disabled={!canClear}
            onFocus={() => setActiveHint(clearHint)}
            onBlur={() => setActiveHint(null)}
            onClick={onRequestClear}
            className="inline-flex items-center justify-center gap-1.5 h-8 px-2 @[620px]:px-2.5 rounded-md text-xs font-medium text-slate-600 hover:bg-red-50 hover:text-red-600 disabled:text-slate-300 disabled:pointer-events-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden @[620px]:inline whitespace-nowrap">清空</span>
          </button>
        </span>
      </div>
    </div>
  );
};
