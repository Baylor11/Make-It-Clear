import React from 'react';
import { HelpCircle } from 'lucide-react';
import type { ToolMode } from '../types/annotation';

interface LeftHelpPanelProps {
  collapsed: boolean;
  toolMode: ToolMode;
  annotationCount: number;
  onToggleCollapse: () => void;
}

export const LeftHelpPanel: React.FC<LeftHelpPanelProps> = ({
  collapsed,
  toolMode,
  annotationCount,
  onToggleCollapse,
}) => {
  if (collapsed) {
    return (
      <aside
        aria-label="使用帮助（已收起）"
        className="w-10 shrink-0 bg-white border-r border-slate-200 flex flex-col items-center select-none"
      >
        <div className="h-10 w-full border-b border-slate-200 flex items-center justify-center">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="展开使用帮助"
            title="展开使用帮助"
            className="w-7 h-7 rounded flex items-center justify-center text-slate-500 hover:text-blue-600 hover:bg-slate-100 cursor-pointer"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
        </div>
      </aside>
    );
  }

  const isEditing =
    toolMode === 'point' ||
    toolMode === 'rect' ||
    toolMode === 'draw' ||
    toolMode === 'crop';
  const isReadyToSend = annotationCount > 0 && !isEditing;

  return (
    <aside
      aria-label="使用帮助"
      className="w-48 lg:w-52 shrink-0 bg-white border-r border-slate-200 flex flex-col select-none"
    >
      {/* Row 2 horizontally aligned header (h-10) */}
      <div className="h-10 shrink-0 px-3.5 border-b border-slate-200 flex items-center justify-between">
        <h2 className="text-xs font-semibold text-slate-900">使用帮助</h2>
        <button
          type="button"
          onClick={onToggleCollapse}
          className="text-xs text-slate-400 hover:text-slate-700 cursor-pointer"
        >
          收起
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-5 text-xs">
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-600 font-semibold text-[11px] inline-flex items-center justify-center shrink-0">
              1
            </span>
            <span className="font-semibold text-slate-800">多图与裁剪</span>
          </div>
          <p className="pl-7 text-slate-500 leading-relaxed">
            顶栏 <span className="font-medium text-slate-700">添加图片</span> 打开更多标签。
            <br />
            底栏 <span className="font-medium text-slate-700">裁剪</span> 可随时恢复原图。
          </p>
        </div>

        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <span
              className={`w-5 h-5 rounded-full font-semibold text-[11px] inline-flex items-center justify-center shrink-0 ${
                isEditing || annotationCount === 0
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              2
            </span>
            <span className="font-semibold text-slate-800">批注与圈选</span>
          </div>
          <p className="pl-7 text-slate-500 leading-relaxed">
            底栏选 <span className="font-medium text-slate-700">批注</span> 点击目标，再用{' '}
            <span className="font-medium text-slate-700">框选</span> 或{' '}
            <span className="font-medium text-slate-700">画线</span> 圈出同类范围。
          </p>
        </div>

        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <span
              className={`w-5 h-5 rounded-full font-semibold text-[11px] inline-flex items-center justify-center shrink-0 ${
                isReadyToSend
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              3
            </span>
            <span className="font-semibold text-slate-800">保存与导出</span>
          </div>
          <p className="pl-7 text-slate-500 leading-relaxed">
            底栏 <span className="font-medium text-slate-700">保存</span> 到浏览器本地项目。
            <br />
            顶栏 <span className="font-medium text-slate-700">导出 ▾</span> 发给人或导出 AI 修改包。
          </p>
        </div>
      </div>

      <div className="p-3 border-t border-slate-100 text-[11px] text-slate-400 leading-relaxed">
        图片仅在本机处理；清除浏览器站点数据会删除本地保存存档。
      </div>
    </aside>
  );
};
