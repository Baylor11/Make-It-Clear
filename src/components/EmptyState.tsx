import React, { useEffect, useRef, useState } from 'react';
import { FolderOpen, LayoutTemplate } from 'lucide-react';
import type { SavedProjectSummary } from '../utils/projectStorage';
import { MicLogo } from './MicLogo';
import { RecentProjectsSidebar } from './RecentProjectsSidebar';
import { HOME_FORMATS, HomeFileDeck, type HomeFormatMeta } from './HomeFileDeck';

export interface HomeStatusNotice {
  text: string;
  tone: 'default' | 'error' | 'info';
}

interface EmptyStateProps {
  isDraggingOver: boolean;
  recentProjects: SavedProjectSummary[];
  recentProjectsLoaded: boolean;
  initialHasProjectsHint?: boolean;
  isRestoringProjectId: string | null;
  externalNotice?: HomeStatusNotice | null;
  externalSelectedFormatIndex?: number | null;
  onSelectFiles: (files: File[]) => void;
  onLoadDemo: () => void;
  onOpenRecentProject: (projectId: string) => void;
  onRenameRecentProject: (projectId: string, newName: string) => Promise<void>;
  onDuplicateRecentProject: (projectId: string) => Promise<void>;
  onExportRecentProject?: (project: SavedProjectSummary) => Promise<void>;
  onRequestDeleteRecentProject: (project: SavedProjectSummary) => void;
  onOpenStorageManager?: () => void;
}

const ChipIcon: React.FC<{ id: HomeFormatMeta['id'] }> = ({ id }) => {
  if (id === 'word') {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" viewBox="0 0 24 24" width="21" height="21">
        <path
          d="M2 6l3 13 3-10 3 10 3-13M17 7h5M17 12h5M17 17h5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (id === 'pdf') {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" viewBox="0 0 24 24" width="21" height="21">
        <path
          d="M14 2H6Q4 2 4 4v16q0 2 2 2h12q2 0 2-2V8L14 2v6h6M8 13h8M8 17h5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (id === 'image') {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" viewBox="0 0 24 24" width="21" height="21">
        <path
          d="M5.4 3.5h13.2q2.4 0 2.4 2.4v12.2q0 2.4-2.4 2.4H5.4Q3 20.5 3 18.1V5.9q0-2.4 2.4-2.4M3.3 17.5l4.6-4.6q1-1 2 0l2.4 2.4 3.4-3.4q1-1 2 0l3.3 3.3M7 8.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (id === 'ppt') {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" viewBox="0 0 24 24" width="21" height="21">
        <path
          d="M2 4H22M4 4v12h16V4M12 16v5M9 21h6M8 12V9M12 12V7M16 12v-2"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" viewBox="0 0 24 24" width="21" height="21">
      <path
        d="M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2M3 9h18M3 15h18M10 9v12"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

export const EmptyState: React.FC<EmptyStateProps> = ({
  isDraggingOver,
  recentProjects,
  recentProjectsLoaded,
  isRestoringProjectId,
  externalNotice,
  externalSelectedFormatIndex,
  onSelectFiles,
  onLoadDemo,
  onOpenRecentProject,
  onRenameRecentProject,
  onDuplicateRecentProject,
  onExportRecentProject,
  onRequestDeleteRecentProject,
  onOpenStorageManager,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const micrInputRef = useRef<HTMLInputElement>(null);

  const [selectedIndex, setSelectedIndex] = useState<number>(2); // 默认选中「图片」
  const [spread, setSpread] = useState<boolean>(false);
  const [localNotice, setLocalNotice] = useState<HomeStatusNotice | null>(null);

  const [isNarrowViewport, setIsNarrowViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 920 : false
  );
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 700 : false
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 920 : false
  );

  useEffect(() => {
    if (
      typeof externalSelectedFormatIndex === 'number' &&
      externalSelectedFormatIndex >= 0 &&
      externalSelectedFormatIndex < HOME_FORMATS.length
    ) {
      setSelectedIndex(externalSelectedFormatIndex);
    }
  }, [externalSelectedFormatIndex]);

  useEffect(() => {
    if (externalNotice) {
      setLocalNotice(externalNotice);
    }
  }, [externalNotice]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mqSmall = window.matchMedia('(max-width: 920px)');
    const mqMobile = window.matchMedia('(max-width: 700px)');
    const syncSmall = (matches: boolean) => {
      setIsNarrowViewport(matches);
      setSidebarCollapsed(matches);
    };
    const syncMobile = (matches: boolean) => {
      setIsMobileViewport(matches);
    };
    syncSmall(mqSmall.matches);
    syncMobile(mqMobile.matches);

    const onSmallChange = (e: MediaQueryListEvent) => syncSmall(e.matches);
    const onMobileChange = (e: MediaQueryListEvent) => syncMobile(e.matches);
    if (mqSmall.addEventListener && mqMobile.addEventListener) {
      mqSmall.addEventListener('change', onSmallChange);
      mqMobile.addEventListener('change', onMobileChange);
      return () => {
        mqSmall.removeEventListener('change', onSmallChange);
        mqMobile.removeEventListener('change', onMobileChange);
      };
    }
    mqSmall.addListener(onSmallChange);
    mqMobile.addListener(onMobileChange);
    return () => {
      mqSmall.removeListener(onSmallChange);
      mqMobile.removeListener(onMobileChange);
    };
  }, []);

  const currentFormat = HOME_FORMATS[selectedIndex];

  const handleSelectCard = (index: number) => {
    setSelectedIndex(index);
    const fmt = HOME_FORMATS[index];
    if (fmt.supportedNow === 'coming_soon') {
      setLocalNotice({
        text: `${fmt.name} 标注功能暂未开放，当前版本可立即标注图片（PNG / JPG / WebP）或导入 .micr 项目`,
        tone: 'info',
      });
    } else if (fmt.supportedNow === 'pptx_pending') {
      setLocalNotice({
        text: 'PPT 支持本地解析 .pptx 演示文稿并逐页批注（旧版 .ppt 请先另存为 .pptx）',
        tone: 'info',
      });
    } else {
      setLocalNotice(null);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (selected.length > 0) {
      onSelectFiles(selected);
    }
  };

  const handleMicrInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (selected.length > 0) {
      onSelectFiles(selected);
    }
  };

  const activeNotice = localNotice ?? {
    text: '文件仅在本机处理 · 绝不上传原图',
    tone: 'default' as const,
  };

  return (
    <div
      className="relative flex-1 min-h-0 flex bg-[#fafbff] select-none overflow-hidden isolate"
      data-mic-home-root=""
    >
      <RecentProjectsSidebar
        collapsed={sidebarCollapsed}
        isNarrowViewport={isNarrowViewport}
        recentProjects={recentProjects}
        recentProjectsLoaded={recentProjectsLoaded}
        isRestoringProjectId={isRestoringProjectId}
        onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
        onOpenRecentProject={onOpenRecentProject}
        onRenameRecentProject={onRenameRecentProject}
        onDuplicateRecentProject={onDuplicateRecentProject}
        onExportRecentProject={onExportRecentProject}
        onRequestDeleteRecentProject={onRequestDeleteRecentProject}
        onOpenStorageManager={onOpenStorageManager}
      />

      <main className="mic-home-main" data-mic-dropzone="">
        {/* Bright blue-violet gradient + 2 white-edged waves */}
        <svg
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
          viewBox="-578 0 1156 900"
          className="mic-home-waves"
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id="mic-home-canvas" x1="0.4" y1="0.15" x2="0.55" y2="1">
              <stop offset="0" stopColor="#FBFCFF" stopOpacity="1" />
              <stop offset="0.5" stopColor="#f6f9ff" stopOpacity="1" />
              <stop offset="1" stopColor="#ebefff" stopOpacity="1" />
            </linearGradient>
            <radialGradient id="mic-home-glA" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0" stopColor="#afceff" stopOpacity="0.47" />
              <stop offset="0.53" stopColor="#afceff" stopOpacity="0.2162" />
              <stop offset="1" stopColor="#afceff" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="mic-home-glB" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0" stopColor="#eccbff" stopOpacity="0.5" />
              <stop offset="0.53" stopColor="#eccbff" stopOpacity="0.23" />
              <stop offset="1" stopColor="#eccbff" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="mic-home-glC" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0" stopColor="#cabaff" stopOpacity="0.25" />
              <stop offset="0.53" stopColor="#cabaff" stopOpacity="0.115" />
              <stop offset="1" stopColor="#cabaff" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="mic-home-glD" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0" stopColor="#bfe6ff" stopOpacity="0.5" />
              <stop offset="0.53" stopColor="#bfe6ff" stopOpacity="0.23" />
              <stop offset="1" stopColor="#bfe6ff" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="mic-home-wave1" x1="0.05" y1="0.46" x2="0.95" y2="0.6">
              <stop offset="0" stopColor="#9fb5ff" stopOpacity=".38" />
              <stop offset=".55" stopColor="#b4c6ff" stopOpacity=".15" />
              <stop offset="1" stopColor="#e9d8ff" stopOpacity=".26" />
            </linearGradient>
            <linearGradient id="mic-home-wave2" x1="0" y1="0.8" x2="1" y2="0.5">
              <stop offset="0" stopColor="#c8d8ff" stopOpacity=".04" />
              <stop offset=".63" stopColor="#b5bcfa" stopOpacity=".38" />
              <stop offset="1" stopColor="#c4a4fd" stopOpacity=".27" />
            </linearGradient>
          </defs>
          <rect x="-1300" y="-100" width="2600" height="1250" rx="0" fill="url(#mic-home-canvas)" />
          <ellipse cx="540" cy="784" rx="685" ry="470" fill="url(#mic-home-glB)" />
          <ellipse cx="-550" cy="755" rx="710" ry="530" fill="url(#mic-home-glA)" />
          <ellipse cx="80" cy="1000" rx="680" ry="440" fill="url(#mic-home-glC)" />
          <ellipse cx="-80" cy="640" rx="490" ry="320" fill="url(#mic-home-glD)" />
          <path
            d="M-1130 600C-570 565-520 915 230 911S960 585 1300 662V1150H-1130Z"
            fill="url(#mic-home-wave1)"
            stroke="white"
            strokeWidth="1.6"
            strokeOpacity=".82"
          />
          <path
            d="M-1300 615C-820 1157-244 924 61 867S557 622 1060 707V1140H-1300Z"
            fill="url(#mic-home-wave2)"
            stroke="white"
            strokeWidth="1.5"
            strokeOpacity=".8"
          />
        </svg>

        {/* Top bar: expand sidebar (when collapsed/narrow) + Fan/Row toggle */}
        <div className="mic-home-actions" data-mic-home-fade="">
          {(sidebarCollapsed || isNarrowViewport) && (
            <div className="flex items-center gap-2.5 mr-auto">
              <button
                type="button"
                data-testid="expand-sidebar-btn"
                onClick={() => setSidebarCollapsed(false)}
                aria-label="展开侧栏"
                title="展开侧栏"
                className="mic-sidebar-icon-btn bg-white/85 border border-[#e0e5f1] shadow-2xs"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="21"
                  height="21"
                >
                  <path
                    d="M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M9 4v16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
              {isNarrowViewport && (
                <div className="flex items-center gap-2 text-[15px] font-bold tracking-tight text-[#14213c]">
                  <MicLogo className="w-9 h-auto shrink-0" />
                  <span>Make It Clear</span>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            className="mic-home-mode-btn"
            data-testid="deck-mode-toggle"
            aria-label={spread ? '合拢卡片' : '展开卡片'}
            aria-pressed={spread}
            onClick={() => setSpread((prev) => !prev)}
          >
            {spread ? (
              <>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                >
                  <path
                    d="M9 5h6v15H9zM6 6l-4.8 1.5L5 20l2-.5M18 6l4.8 1.5L19 20l-2-.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>合拢卡片</span>
              </>
            ) : (
              <>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                >
                  <path
                    d="M2 5h4.5v14H2zM9.8 5h4.5v14H9.8zM17.5 5H22v14h-4.5z"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>展开卡片</span>
              </>
            )}
          </button>
        </div>

        {/* Center content */}
        <section className="mic-home-center">
          <h1
            className="mic-home-title"
            data-mic-home-fade=""
            aria-label="今天想怎么修改呢？"
          >
            {Array.from('今天想怎么修改呢？').map((ch, idx) => (
              <span
                key={idx}
                aria-hidden="true"
                data-char={ch}
                className="mic-home-title-char"
                style={{ '--char-i': idx } as React.CSSProperties}
              >
                {ch}
              </span>
            ))}
          </h1>

          <HomeFileDeck
            selectedIndex={selectedIndex}
            spread={spread}
            onSelect={handleSelectCard}
          />

          <div className="mic-home-dock" data-mic-home-fade="">
            <button
              type="button"
              className={`mic-home-pick ${isDraggingOver ? 'is-drag' : ''}`}
              data-testid="home-import-pill"
              aria-label={`选择本地${currentFormat.name}文件`}
              onClick={() => inputRef.current?.click()}
            >
              <span
                key={currentFormat.id}
                className="mic-home-chip"
                style={{ color: currentFormat.dark, background: currentFormat.light }}
              >
                <ChipIcon id={currentFormat.id} />
                <span>{currentFormat.name}</span>
              </span>

              <span className="mic-home-hint">
                {isDraggingOver
                  ? '松开鼠标即可导入文件'
                  : isMobileViewport
                    ? currentFormat.mobileHint
                    : currentFormat.hint}
              </span>

              <span className="mic-home-add" aria-hidden="true">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  width="28"
                  height="28"
                >
                  <path
                    d="M4 12h16M12 4v16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
            </button>

            <input
              ref={inputRef}
              type="file"
              hidden
              accept={currentFormat.accept}
              multiple={currentFormat.multiple}
              onChange={handleInputChange}
              data-testid="empty-file-input"
            />
            <input
              ref={micrInputRef}
              type="file"
              hidden
              accept=".micr"
              onChange={handleMicrInputChange}
              data-testid="home-micr-input"
            />

            <div
              className={`mic-home-safe ${
                activeNotice.tone === 'error'
                  ? 'is-error'
                  : activeNotice.tone === 'info'
                    ? 'is-info'
                    : ''
              }`}
              role="status"
              aria-live="polite"
              data-testid="home-status-bar"
            >
              {activeNotice.tone === 'default' && (
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="17"
                  height="17"
                >
                  <path
                    d="M12 2c2.8 1.9 5.8 2.7 8.5 3.4V12c0 4.4-3 7.8-8.5 10.2C6.5 19.8 3.5 16.4 3.5 12V5.4A31 31 0 0 0 12 2Z M8.7 12.1l2.3 2.4 4.5-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
              <span>{activeNotice.text}</span>
            </div>

            <div className="mic-home-sub-links">
              <button
                type="button"
                className="mic-home-sub-link"
                data-testid="home-import-micr-btn"
                onClick={() => micrInputRef.current?.click()}
              >
                <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                <span>导入 .micr 项目</span>
              </button>
              <button
                type="button"
                className="mic-home-sub-link"
                data-testid="home-load-demo-btn"
                onClick={onLoadDemo}
              >
                <LayoutTemplate className="w-3.5 h-3.5 shrink-0" />
                <span>示例</span>
              </button>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
};
