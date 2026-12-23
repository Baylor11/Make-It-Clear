import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Download,
  FileText,
  Image as ImageIcon,
  Layers,
  RotateCcw,
  X,
} from 'lucide-react';
import type { AiExportMode } from '../types/annotation';

export interface AiExportPreviewSession {
  displayName: string;
  originalName: string;
  originalBlob: Blob;
  referenceBlob: Blob;
  defaultStandardText: string;
  defaultPureText: string;
  width: number;
  height: number;
  cropWidth: number;
  cropHeight: number;
  isCropped: boolean;
  scaleApplied: boolean;
  safeScale: number;
}

interface AiExportPreviewDialogProps {
  session: AiExportPreviewSession;
  mode: AiExportMode;
  isExporting: boolean;
  onChangeMode: (mode: AiExportMode) => void;
  onConfirmExport: (editedInstructions: string, exportMode: AiExportMode) => void;
  onClose: () => void;
}

export const AiExportPreviewDialog: React.FC<AiExportPreviewDialogProps> = ({
  session,
  mode,
  isExporting,
  onChangeMode,
  onConfirmExport,
  onClose,
}) => {
  const [standardText, setStandardText] = useState(session.defaultStandardText);
  const [pureText, setPureText] = useState(session.defaultPureText);

  const originalUrl = useMemo(
    () => URL.createObjectURL(session.originalBlob),
    [session.originalBlob]
  );
  const referenceUrl = useMemo(
    () => URL.createObjectURL(session.referenceBlob),
    [session.referenceBlob]
  );

  useEffect(() => {
    return () => {
      URL.revokeObjectURL(originalUrl);
      URL.revokeObjectURL(referenceUrl);
    };
  }, [originalUrl, referenceUrl]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const currentText = mode === 'standard' ? standardText : pureText;
  const defaultTextForMode =
    mode === 'standard' ? session.defaultStandardText : session.defaultPureText;
  const isTextEdited = currentText !== defaultTextForMode;

  const handleTextChange = (val: string) => {
    if (mode === 'standard') {
      setStandardText(val);
    } else {
      setPureText(val);
    }
  };

  const handleResetText = () => {
    if (mode === 'standard') {
      setStandardText(session.defaultStandardText);
    } else {
      setPureText(session.defaultPureText);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-export-preview-title"
      data-testid="ai-export-preview-dialog"
      className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[90vh] bg-white rounded-lg border border-slate-200 shadow-xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-white">
          <div className="min-w-0">
            <h3
              id="ai-export-preview-title"
              className="text-sm font-semibold text-slate-900 flex items-center gap-2"
            >
              <span>导出 AI 修改包预览</span>
              <span className="text-xs font-normal text-slate-500 truncate">
                {session.displayName} · {session.width} × {session.height} px
              </span>
            </h3>
          </div>

          <div className="flex items-center gap-3">
            <div className="inline-grid grid-cols-2 gap-1 p-0.5 rounded-md bg-slate-100 border border-slate-200">
              <button
                type="button"
                data-testid="preview-mode-standard"
                aria-pressed={mode === 'standard'}
                onClick={() => onChangeMode('standard')}
                className={`h-7 px-2.5 rounded text-xs font-medium cursor-pointer ${
                  mode === 'standard'
                    ? 'bg-white text-blue-700 shadow-2xs border border-slate-200/80'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                标准模式（3 文件）
              </button>
              <button
                type="button"
                data-testid="preview-mode-pure"
                aria-pressed={mode === 'pure'}
                onClick={() => onChangeMode('pure')}
                className={`h-7 px-2.5 rounded text-xs font-medium cursor-pointer ${
                  mode === 'pure'
                    ? 'bg-white text-blue-700 shadow-2xs border border-slate-200/80'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                纯净模式（2 文件）
              </button>
            </div>

            <button
              type="button"
              aria-label="关闭预览"
              onClick={onClose}
              className="w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scale / Crop info banner when applicable */}
        {(session.scaleApplied || session.isCropped) && (
          <div className="shrink-0 px-5 py-2 bg-blue-50/75 border-b border-blue-100 flex items-center gap-2 text-xs text-blue-800">
            <AlertCircle className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>
              {session.scaleApplied
                ? `当前画面（${session.cropWidth} × ${session.cropHeight} px）超出画布安全上限，导出底图与文字指令已统一等比缩放为 ${session.width} × ${session.height} px，确保像素坐标完全对齐。`
                : `已按当前非破坏性裁剪区域（${session.width} × ${session.height} px）生成配套底图与坐标。`}
            </span>
          </div>
        )}

        {/* Body: Image Previews + Editable Instructions */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 bg-slate-50/70">
          {/* Images grid */}
          <div
            className={`grid gap-4 ${
              mode === 'standard' ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'
            }`}
          >
            <div className="bg-white rounded-md border border-slate-200 overflow-hidden flex flex-col">
              <div className="px-3 py-2 border-b border-slate-100 flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800 inline-flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5 text-slate-500" />
                  <span>01-original.png（干净原图）</span>
                </span>
                <span className="text-[11px] text-slate-400 font-mono">
                  {session.width} × {session.height}
                </span>
              </div>
              <div className="p-3 bg-slate-100/80 flex items-center justify-center h-52 sm:h-60">
                <img
                  src={originalUrl}
                  alt="干净原图预览 01-original.png"
                  data-testid="preview-original-img"
                  className="max-w-full max-h-full object-contain rounded-xs ring-1 ring-slate-200 bg-white"
                />
              </div>
            </div>

            {mode === 'standard' && (
              <div className="bg-white rounded-md border border-slate-200 overflow-hidden flex flex-col">
                <div className="px-3 py-2 border-b border-slate-100 flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800 inline-flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-blue-600" />
                    <span>02-reference.png（标注参考图）</span>
                  </span>
                  <span className="text-[11px] text-slate-400 font-mono">
                    {session.width} × {session.height}
                  </span>
                </div>
                <div className="p-3 bg-slate-100/80 flex items-center justify-center h-52 sm:h-60">
                  <img
                    src={referenceUrl}
                    alt="标注参考图预览 02-reference.png"
                    data-testid="preview-reference-img"
                    className="max-w-full max-h-full object-contain rounded-xs ring-1 ring-slate-200 bg-white"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Editable 03-instructions.txt */}
          <div className="bg-white rounded-md border border-slate-200 overflow-hidden flex flex-col">
            <div className="px-3 py-2 border-b border-slate-100 flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800 inline-flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-blue-600" />
                <span>03-instructions.txt（文字指令 · 支持导出前直接微调）</span>
              </span>
              {isTextEdited && (
                <button
                  type="button"
                  data-testid="preview-reset-text-btn"
                  onClick={handleResetText}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-blue-600 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>恢复默认生成</span>
                </button>
              )}
            </div>
            <textarea
              data-testid="preview-instructions-textarea"
              value={currentText}
              onChange={(e) => handleTextChange(e.target.value)}
              rows={9}
              className="w-full p-3 text-xs font-mono text-slate-800 leading-relaxed resize-y focus:outline-none focus:bg-blue-50/15"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-500">
            {mode === 'standard'
              ? '将导出 ZIP：01-original.png + 02-reference.png + 03-instructions.txt'
              : '纯净模式将导出 ZIP：01-original.png + 03-instructions.txt（不含参考图）'}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              data-testid="preview-confirm-export-btn"
              disabled={isExporting || currentText.trim().length === 0}
              onClick={() => onConfirmExport(currentText, mode)}
              className="inline-flex items-center gap-1.5 h-8 px-4 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 active:bg-blue-800 disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExporting ? '正在打包...' : '确认导出 ZIP'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
