import React, { useEffect, useRef } from 'react';
import { Mic } from 'lucide-react';

interface SpeechConsentDialogProps {
  onAllow: () => void;
  onContinueTyping: () => void;
}

export const SpeechConsentDialog: React.FC<SpeechConsentDialogProps> = ({
  onAllow,
  onContinueTyping,
}) => {
  const typingBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    typingBtnRef.current?.focus();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onContinueTyping();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onContinueTyping]);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/35 flex items-center justify-center p-4 select-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="speech-consent-title"
      onClick={onContinueTyping}
    >
      <div
        className="w-full max-w-md bg-white rounded-lg border border-slate-200 shadow-lg p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div className="w-8 h-8 rounded-md bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0 mt-0.5">
            <Mic className="w-4 h-4 text-blue-600" />
          </div>
          <div className="min-w-0 flex-1">
            <h3
              id="speech-consent-title"
              className="text-sm font-semibold text-slate-900"
            >
              启用浏览器语音识别说明
            </h3>
            <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
              当前环境无法保证离线本机完成中文语音转写，<strong>浏览器可能把语音发送至其识别服务</strong>进行文字转换。
            </p>
            <p className="mt-1.5 text-xs text-slate-500 leading-relaxed">
              您的标注图片依然 100% 留在浏览器本机处理、绝不上传；Make It Clear 也不会保存任何录音。
            </p>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            ref={typingBtnRef}
            type="button"
            onClick={onContinueTyping}
            className="h-8 px-3.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            继续打字
          </button>
          <button
            type="button"
            onClick={onAllow}
            className="h-8 px-3.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
          >
            允许本次使用
          </button>
        </div>
      </div>
    </div>
  );
};
