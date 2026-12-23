import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileImage,
  FileSliders,
  FolderArchive,
  HardDrive,
  Image as ImageIcon,
  ListTodo,
  Loader2,
  Package,
  Plus,
} from 'lucide-react';
import type { AiExportMode } from '../types/annotation';
import type { ProjectType, SaveStatus } from '../types/project';
import { MicLogo } from './MicLogo';

interface HeaderProps {
  hasImage: boolean;
  projectType?: ProjectType;
  activeSlideNumber?: number;
  projectName?: string | null;
  imageCount?: number;
  annotationCount: number;
  exportWidth: number;
  exportHeight: number;
  isCropped: boolean;
  scaleApplied: boolean;
  aiExportMode: AiExportMode;
  copied: boolean;
  isExporting: boolean;
  saveStatus?: SaveStatus;
  saveErrorMessage?: string | null;
  isUntouchedDemo?: boolean;
  isReturningHome?: boolean;
  onBackToHome?: () => void;
  onRetrySave?: () => void;
  showDrawerToggle?: boolean;
  isDrawerOpen?: boolean;
  onToggleDrawer?: () => void;
  onAddImageFiles: (files: File[]) => void;
  onAddPptxFiles?: (files: File[]) => void;
  onChangeAiExportMode: (mode: AiExportMode) => void;
  onCopyPrompt: () => void;
  onExportAnnotatedPng: () => void;
  onOpenAiExportPreview: () => void;
  onExportCleanOriginal: () => void;
  onExportProjectFile?: () => void;
  onDownloadOriginalPptx?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  hasImage,
  projectType = 'image',
  activeSlideNumber,
  projectName,
  imageCount = 0,
  annotationCount,
  exportWidth,
  exportHeight,
  isCropped,
  scaleApplied,
  aiExportMode,
  copied,
  isExporting,
  saveStatus,
  saveErrorMessage,
  isUntouchedDemo = false,
  isReturningHome = false,
  onBackToHome,
  onRetrySave,
  showDrawerToggle = false,
  isDrawerOpen = false,
  onToggleDrawer,
  onAddImageFiles,
  onAddPptxFiles,
  onChangeAiExportMode,
  onCopyPrompt,
  onExportAnnotatedPng,
  onOpenAiExportPreview,
  onExportCleanOriginal,
  onExportProjectFile,
  onDownloadOriginalPptx,
}) => {
  const isPpt = projectType === 'ppt';
  const slideLabel = activeSlideNumber ? `第 ${activeSlideNumber} 页` : '当前页';
  const addFilesInputRef = useRef<HTMLInputElement>(null);
  const addPptxInputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [expandedModeInfo, setExpandedModeInfo] = useState<AiExportMode | null>(
    null
  );

  useEffect(() => {
    if (!menuOpen) {
      setExpandedModeInfo(null);
    }
  }, [menuOpen]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files ? Array.from(e.target.files) : [];
    if (selected.length > 0) {
      onAddImageFiles(selected);
    }
    e.target.value = '';
  };

  const handlePptxFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files ? Array.from(e.target.files) : [];
    if (selected.length > 0 && onAddPptxFiles) {
      onAddPptxFiles(selected);
    }
    e.target.value = '';
  };

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDownOutside = (e: MouseEvent) => {
      if (
        dropdownRef.current &&
        e.target instanceof Node &&
        !dropdownRef.current.contains(e.target)
      ) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDownOutside);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDownOutside);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  return (
    <header className="shrink-0 bg-white select-none relative z-40">
      {/* Row 1 of 2: Brand on left; 添加图片, 复制文字指令, 导出 ▾ (+ narrow-screen drawer toggle) on right */}
      <div
        data-testid="top-row-1"
        className="h-13 border-b border-slate-200 px-3 sm:px-4 lg:px-5 flex items-center justify-between gap-2 sm:gap-4"
      >
        <div className="flex items-center gap-2 min-w-0">
          {hasImage && onBackToHome && (
            <button
              type="button"
              data-testid="back-to-home-btn"
              disabled={isReturningHome}
              onClick={onBackToHome}
              title={
                isUntouchedDemo
                  ? '返回首页（示例图未修改，不会占用最近项目）'
                  : '保存当前完整项目并返回首页最近项目列表'
              }
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-400 active:bg-slate-100 disabled:opacity-60 disabled:pointer-events-none cursor-pointer shrink-0"
            >
              {isReturningHome ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600 shrink-0" />
              ) : (
                <ArrowLeft className="w-3.5 h-3.5 text-slate-600 shrink-0" />
              )}
              <span className="hidden sm:inline whitespace-nowrap">
                {isReturningHome
                  ? '正在保存...'
                  : isUntouchedDemo
                    ? '返回首页'
                    : '保存并返回首页'}
              </span>
            </button>
          )}

          <MicLogo className="w-8 sm:w-9 h-auto shrink-0" />
          <span className="hidden sm:inline font-bold text-base tracking-tight text-[#14213c] whitespace-nowrap">
            Make It Clear
          </span>

          {hasImage && projectName && (
            <div className="hidden lg:flex items-center gap-1.5 min-w-0 max-w-48 pl-1">
              <span className="text-slate-300 select-none">/</span>
              <span
                data-testid="header-project-name"
                title={`当前项目：${projectName}`}
                className="text-xs font-medium text-slate-600 truncate"
              >
                {projectName}
              </span>
            </div>
          )}

          {hasImage && saveStatus && (
            <div className="ml-1.5 sm:ml-2 flex items-center min-w-0">
              {isUntouchedDemo && saveStatus === 'unsaved' ? (
                <span
                  data-testid="save-status-badge"
                  data-save-status="demo"
                  title="内置示例图仅供体验，进行修改后将自动保存为最近项目"
                  className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[11px] font-medium whitespace-nowrap"
                >
                  示例体验
                </span>
              ) : saveStatus === 'saving' ? (
                <span
                  data-testid="save-status-badge"
                  data-save-status="saving"
                  className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[11px] font-medium whitespace-nowrap"
                >
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  <span>正在保存</span>
                </span>
              ) : saveStatus === 'saved' ? (
                <span
                  data-testid="save-status-badge"
                  data-save-status="saved"
                  title="当前项目已自动保存到本地浏览器"
                  className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-medium whitespace-nowrap"
                >
                  <Check className="w-3 h-3 shrink-0" />
                  <span>已保存</span>
                </span>
              ) : saveStatus === 'error' ? (
                <button
                  type="button"
                  data-testid="save-status-badge"
                  data-save-status="error"
                  onClick={onRetrySave}
                  title={saveErrorMessage ?? '保存失败，点击重试'}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 border border-red-200 text-red-700 hover:bg-red-100 text-[11px] font-medium whitespace-nowrap cursor-pointer"
                >
                  <AlertCircle className="w-3 h-3 shrink-0" />
                  <span className="hidden sm:inline">保存失败</span>
                </button>
              ) : (
                <span
                  data-testid="save-status-badge"
                  data-save-status="unsaved"
                  title="有未保存更改，停止操作约 2 秒后自动保存（也可按 ⌘S / Ctrl+S 立即保存）"
                  className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[11px] font-medium whitespace-nowrap"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                  <span>未保存</span>
                </span>
              )}
            </div>
          )}
        </div>

        {hasImage && (
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <input
              ref={addFilesInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={handleFileChange}
              data-testid="header-add-images-input"
            />
            <input
              ref={addPptxInputRef}
              type="file"
              multiple
              accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation"
              className="hidden"
              onChange={handlePptxFileChange}
              data-testid="header-add-pptx-input"
            />

            {showDrawerToggle && onToggleDrawer && (
              <button
                type="button"
                data-testid="toggle-notes-drawer-btn"
                aria-expanded={isDrawerOpen}
                onClick={onToggleDrawer}
                title="展开或收起修改意见面板"
                className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-xs font-medium cursor-pointer ${
                  isDrawerOpen
                    ? 'border-blue-300 bg-blue-50 text-blue-700'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <ListTodo className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">意见</span>
                <span className="px-1 rounded bg-blue-100 text-blue-700 text-[10px] font-semibold">
                  {annotationCount}
                </span>
              </button>
            )}

            {projectType === 'ppt' ? (
              onAddPptxFiles && (
                <button
                  type="button"
                  data-testid="header-add-ppt-btn"
                  onClick={() => addPptxInputRef.current?.click()}
                  title="添加一份或多份 .pptx 演示文稿（各自独立保存与切换）"
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-400 active:bg-slate-100 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-slate-600" />
                  <span className="hidden sm:inline">添加 PPT</span>
                </button>
              )
            ) : (
              <button
                type="button"
                onClick={() => addFilesInputRef.current?.click()}
                title="添加一张或多张图片到独立标签页"
                className="inline-flex items-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-400 active:bg-slate-100 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-slate-600" />
                <span className="hidden sm:inline">添加图片</span>
              </button>
            )}

            <button
              type="button"
              onClick={onCopyPrompt}
              disabled={annotationCount === 0}
              title={
                aiExportMode === 'standard'
                  ? `复制标准模式文字指令（需搭配 ${exportWidth}×${exportHeight} px 干净底图与参考图）`
                  : `复制纯净模式文字指令（仅需搭配 ${exportWidth}×${exportHeight} px 干净底图）`
              }
              className="inline-flex items-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 hover:border-slate-400 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="text-emerald-700 hidden sm:inline">已复制指令</span>
                  <span className="text-emerald-700 sm:hidden">已复制</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-slate-600" />
                  <span className="hidden sm:inline">复制文字指令</span>
                  <span className="sm:hidden">复制</span>
                  {aiExportMode === 'pure' && (
                    <span className="hidden sm:inline px-1 py-0.2 rounded bg-slate-100 text-[10px] text-slate-600 font-normal">
                      纯净
                    </span>
                  )}
                </>
              )}
            </button>

            {/* Export Dropdown: 导出 ▾ */}
            <div ref={dropdownRef} className="relative">
              <button
                type="button"
                data-testid="export-dropdown-trigger"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                disabled={isExporting}
                onClick={() => setMenuOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 h-8 px-3 sm:px-3.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 active:bg-blue-800 disabled:opacity-50 disabled:pointer-events-none cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isExporting ? '处理中...' : '导出'}</span>
                <ChevronDown className="w-3.5 h-3.5 opacity-90" />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  data-testid="export-dropdown-menu"
                  className="absolute right-0 mt-1.5 w-76 max-w-[calc(100vw-1rem)] rounded-xl bg-white border border-slate-200 shadow-lg py-2 z-50 text-left"
                >
                  {/* Mode Switcher with sibling on-demand info buttons (synced with top-bar Copy) */}
                  <div className="px-2.5 pb-2 border-b border-slate-100">
                    <div className="px-1.5 pb-1.5 text-[11px] font-medium text-slate-400">
                      AI 修改包与复制指令
                    </div>

                    <div role="radiogroup" aria-label="AI 导出与复制模式" className="space-y-1">
                      {/* Standard Mode Row */}
                      <div
                        className={`rounded-lg transition-colors ${
                          aiExportMode === 'standard'
                            ? 'bg-blue-50/70'
                            : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                          <button
                            type="button"
                            role="radio"
                            aria-checked={aiExportMode === 'standard'}
                            data-testid="ai-mode-standard"
                            onClick={() => onChangeAiExportMode('standard')}
                            className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
                          >
                            <span
                              className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 ${
                                aiExportMode === 'standard'
                                  ? 'border-blue-600'
                                  : 'border-slate-300'
                              }`}
                            >
                              {aiExportMode === 'standard' && (
                                <span className="w-2 h-2 rounded-full bg-blue-600" />
                              )}
                            </span>
                            <span
                              className={`text-xs font-semibold ${
                                aiExportMode === 'standard'
                                  ? 'text-blue-700'
                                  : 'text-slate-800'
                              }`}
                            >
                              标准模式
                            </span>
                            <span className="text-[11px] text-slate-400">
                              含参考图
                            </span>
                          </button>

                          <button
                            type="button"
                            data-testid="ai-mode-standard-info"
                            aria-label="查看标准模式说明"
                            aria-expanded={expandedModeInfo === 'standard'}
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedModeInfo((prev) =>
                                prev === 'standard' ? null : 'standard'
                              );
                            }}
                            className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                              expandedModeInfo === 'standard'
                                ? 'text-blue-600 bg-blue-100/80'
                                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/60'
                            }`}
                          >
                            <AlertCircle className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {expandedModeInfo === 'standard' && (
                          <div
                            data-testid="ai-mode-standard-desc"
                            className="px-7 pb-2 text-[11px] text-slate-600 leading-relaxed"
                          >
                            发送干净底图、标注参考图和文字指令。参考图只用来定位。
                          </div>
                        )}
                      </div>

                      {/* Pure Mode Row */}
                      <div
                        className={`rounded-lg transition-colors ${
                          aiExportMode === 'pure'
                            ? 'bg-blue-50/70'
                            : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                          <button
                            type="button"
                            role="radio"
                            aria-checked={aiExportMode === 'pure'}
                            data-testid="ai-mode-pure"
                            onClick={() => onChangeAiExportMode('pure')}
                            className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
                          >
                            <span
                              className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 ${
                                aiExportMode === 'pure'
                                  ? 'border-blue-600'
                                  : 'border-slate-300'
                              }`}
                            >
                              {aiExportMode === 'pure' && (
                                <span className="w-2 h-2 rounded-full bg-blue-600" />
                              )}
                            </span>
                            <span
                              className={`text-xs font-semibold ${
                                aiExportMode === 'pure'
                                  ? 'text-blue-700'
                                  : 'text-slate-800'
                              }`}
                            >
                              纯净模式
                            </span>
                            <span className="text-[11px] text-slate-400">
                              纯坐标
                            </span>
                          </button>

                          <button
                            type="button"
                            data-testid="ai-mode-pure-info"
                            aria-label="查看纯净模式说明"
                            aria-expanded={expandedModeInfo === 'pure'}
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedModeInfo((prev) =>
                                prev === 'pure' ? null : 'pure'
                              );
                            }}
                            className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                              expandedModeInfo === 'pure'
                                ? 'text-blue-600 bg-blue-100/80'
                                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/60'
                            }`}
                          >
                            <AlertCircle className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {expandedModeInfo === 'pure' && (
                          <div
                            data-testid="ai-mode-pure-desc"
                            className="px-7 pb-2 text-[11px] text-slate-600 leading-relaxed"
                          >
                            发送干净底图和坐标指令，不附标注参考图。
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Clean single-row export actions with explicit scope labels */}
                  <div className="py-1">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onExportAnnotatedPng();
                      }}
                      className="w-full px-3.5 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer text-left"
                    >
                      <span className="inline-flex items-center gap-2.5 min-w-0">
                        <FileImage className="w-4 h-4 text-slate-600 shrink-0" />
                        <span className="text-xs font-medium text-slate-900 truncate">
                          导出标注图
                        </span>
                      </span>
                      <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                        {isPpt ? `仅${slideLabel}` : '当前图'}
                      </span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      data-testid="menu-export-ai-package"
                      disabled={annotationCount === 0}
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenAiExportPreview();
                      }}
                      className="w-full px-3.5 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none cursor-pointer text-left"
                    >
                      <span className="inline-flex items-center gap-2.5 min-w-0">
                        <Package className="w-4 h-4 text-slate-600 shrink-0" />
                        <span className="text-xs font-medium text-slate-900 truncate">
                          导出 AI 修改包
                        </span>
                      </span>
                      <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                        {isPpt ? `仅${slideLabel}` : '当前图'}
                      </span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      title={
                        isCropped
                          ? `按当前裁剪尺寸 ${exportWidth}×${exportHeight} px 输出`
                          : scaleApplied
                            ? `安全缩放至 ${exportWidth}×${exportHeight} px 输出`
                            : `${exportWidth}×${exportHeight} px`
                      }
                      onClick={() => {
                        setMenuOpen(false);
                        onExportCleanOriginal();
                      }}
                      className="w-full px-3.5 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer text-left"
                    >
                      <span className="inline-flex items-center gap-2.5 min-w-0">
                        <ImageIcon className="w-4 h-4 text-slate-600 shrink-0" />
                        <span className="text-xs font-medium text-slate-900 truncate">
                          {isPpt ? '导出干净预览图' : '导出原图'}
                        </span>
                      </span>
                      <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                        {isPpt ? `仅${slideLabel}` : '当前图'}
                      </span>
                    </button>

                    {onExportProjectFile && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          data-testid="menu-export-micr-project"
                          onClick={() => {
                            setMenuOpen(false);
                            onExportProjectFile();
                          }}
                          className="w-full px-3.5 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer text-left"
                        >
                          <span className="inline-flex items-center gap-2.5 min-w-0">
                            <FolderArchive className="w-4 h-4 text-slate-600 shrink-0" />
                            <span className="text-xs font-medium text-slate-900 truncate">
                              导出项目 .micr
                            </span>
                          </span>
                          <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                            {isPpt
                              ? `本稿全部 ${imageCount} 页`
                              : imageCount > 1
                                ? `本项目全部 ${imageCount} 张`
                                : '当前图'}
                          </span>
                        </button>

                        {isPpt && onDownloadOriginalPptx && (
                          <button
                            type="button"
                            role="menuitem"
                            data-testid="menu-download-original-pptx"
                            onClick={() => {
                              setMenuOpen(false);
                              onDownloadOriginalPptx();
                            }}
                            className="w-full px-3.5 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer text-left"
                          >
                            <span className="inline-flex items-center gap-2.5 min-w-0">
                              <FileSliders className="w-4 h-4 text-orange-600 shrink-0" />
                              <span className="text-xs font-medium text-slate-900 truncate">
                                另存原始 PPTX · 不含批注
                              </span>
                            </span>
                          </button>
                        )}
                      </>
                    )}
                  </div>

                  {/* Local storage privacy reminder at menu bottom */}
                  <div className="mx-3 mt-1 pt-2.5 border-t border-slate-100 flex items-start gap-2 text-[11px] text-slate-400 leading-relaxed">
                    <HardDrive className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    <span>
                      {isPpt
                        ? 'PPTX 仅在本机处理。清除站点数据会删除本地项目，重要内容请导出 .micr 备份。'
                        : '图片仅在本机处理。清除站点数据会删除本地项目，重要内容请导出 .micr 备份。'}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </header>
  );
};
