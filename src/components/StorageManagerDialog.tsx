import React, { useEffect, useState } from 'react';
import {
  Download,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatBytes,
  formatSavedTimestamp,
  getProjectStorageOverview,
  type ProjectStorageOverview,
  type SavedProjectSummary,
} from '../utils/projectStorage';

interface StorageManagerDialogProps {
  onClose: () => void;
  onExportProject: (project: SavedProjectSummary) => Promise<void>;
  onRequestDeleteProject: (project: SavedProjectSummary) => void;
  refreshToken: number;
}

export const StorageManagerDialog: React.FC<StorageManagerDialogProps> = ({
  onClose,
  onExportProject,
  onRequestDeleteProject,
  refreshToken,
}) => {
  const [overview, setOverview] = useState<ProjectStorageOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [exportingId, setExportingId] = useState<string | null>(null);

  const loadOverview = async () => {
    setLoading(true);
    try {
      const data = await getProjectStorageOverview();
      setOverview(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, [refreshToken]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const usagePercent =
    overview?.browserUsageBytes !== undefined &&
    overview?.browserQuotaBytes &&
    overview.browserQuotaBytes > 0
      ? Math.min(
          100,
          Math.round(
            (overview.browserUsageBytes / overview.browserQuotaBytes) * 100
          )
        )
      : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="本地存储与隐私管理"
      data-testid="storage-manager-dialog"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-900/35 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl max-h-[85vh] bg-white rounded-lg border border-slate-200 shadow-xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-blue-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              本地存储管理
            </h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={loading}
              title="刷新存储估算"
              className="w-7 h-7 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="w-7 h-7 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Summary Stats */}
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-white rounded-md border border-slate-200 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500">已保存项目数</div>
              <div className="mt-0.5 text-lg font-bold text-slate-900">
                {overview ? overview.projectCount : '--'}{' '}
                <span className="text-xs font-normal text-slate-500">个</span>
              </div>
            </div>
            <div className="bg-white rounded-md border border-slate-200 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500">项目估算占用空间</div>
              <div className="mt-0.5 text-lg font-bold text-slate-900">
                {overview ? formatBytes(overview.totalEstimatedBytes) : '--'}
              </div>
            </div>
          </div>

          {usagePercent !== null &&
            overview?.browserUsageBytes !== undefined &&
            overview?.browserQuotaBytes !== undefined && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>当前站点浏览器存储配额估算</span>
                  <span>
                    {formatBytes(overview.browserUsageBytes)} /{' '}
                    {formatBytes(overview.browserQuotaBytes)} ({usagePercent}%)
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      usagePercent >= 85 ? 'bg-red-500' : 'bg-blue-600'
                    }`}
                    style={{ width: `${Math.max(2, usagePercent)}%` }}
                  />
                </div>
              </div>
            )}

          <div className="flex items-start gap-2 text-[11px] text-slate-500 leading-relaxed">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              所有原图与批注数据仅保存在当前浏览器本地（IndexedDB），绝不上传至任何服务器。清除浏览器站点数据可能导致项目丢失，重要项目建议导出{' '}
              <code className="px-1 py-0.2 bg-slate-200/70 rounded text-slate-700">
                .micr
              </code>{' '}
              文件备份。
            </span>
          </div>
        </div>

        {/* Project List */}
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
          {loading && !overview ? (
            <div className="py-10 text-center text-xs text-slate-400">
              正在统计本地存储...
            </div>
          ) : !overview || overview.projects.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              当前浏览器中没有已保存的项目。
            </div>
          ) : (
            overview.projects.map((project) => {
              const name = project.projectName || project.title;
              const isExportingThis = exportingId === project.projectId;
              return (
                <div
                  key={project.projectId}
                  className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70"
                >
                  <div className="min-w-0 flex-1">
                    <div
                      title={name}
                      className="text-xs font-semibold text-slate-800 truncate"
                    >
                      {name}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                      <span>{project.imageCount} 张图</span>
                      <span>{project.annotationCount} 批注</span>
                      <span>约 {formatBytes(project.estimatedBytes)}</span>
                      <span className="text-slate-400">
                        {formatSavedTimestamp(project.updatedAt)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={isExportingThis}
                      onClick={() => {
                        setExportingId(project.projectId);
                        void onExportProject(project).finally(() =>
                          setExportingId(null)
                        );
                      }}
                      title="导出 .micr 项目备份"
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 disabled:opacity-50 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>{isExportingThis ? '导出中' : '备份'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onRequestDeleteProject(project)}
                      title={`删除项目「${name}」`}
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-red-200 bg-white text-[11px] font-medium text-red-600 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>清理</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-white flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-4 rounded-md bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 cursor-pointer"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
