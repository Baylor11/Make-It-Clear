import React from 'react';
import { FileSliders, ShieldCheck, X } from 'lucide-react';
import type { PptxProgress } from '../utils/pptx';

interface PptxLoadingModalProps {
  fileName: string;
  progress: PptxProgress;
  onCancel: () => void;
}

export const PptxLoadingModal: React.FC<PptxLoadingModalProps> = ({
  fileName,
  progress,
  onCancel,
}) => {
  const pct =
    progress.stage === 'unzip'
      ? 10 + Math.round((progress.current / Math.max(1, progress.total)) * 30)
      : progress.stage === 'metadata'
        ? 45
        : progress.stage === 'slides'
          ? 45 + Math.round((progress.current / Math.max(1, progress.total)) * 40)
          : 92;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="正在导入 PPTX 演示文稿"
      data-testid="pptx-loading-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200/80 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
              <FileSliders className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 truncate">
                正在读取演示文稿
              </h2>
              <p className="text-xs text-slate-500 truncate" title={fileName}>
                {fileName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="取消导入"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <div className="flex items-center justify-between text-xs text-slate-600 mb-2">
              <span className="truncate pr-2">{progress.message}</span>
              <span className="font-mono text-slate-500 shrink-0">{pct}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-blue-600 transition-all duration-200"
                style={{ width: `${Math.min(100, Math.max(8, pct))}%` }}
              />
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-500 bg-slate-50 rounded-lg px-3 py-2 border border-slate-100">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>PPTX 仅在当前浏览器本机解析，不会上传到任何远端服务器。</span>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              data-testid="pptx-cancel-import-btn"
              onClick={onCancel}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 cursor-pointer transition-colors"
            >
              取消导入
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
