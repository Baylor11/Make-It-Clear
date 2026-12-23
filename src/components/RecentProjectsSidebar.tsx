import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileImage,
  FolderOpen,
  Pencil,
  Presentation,
  Trash2,
} from 'lucide-react';
import {
  formatSavedTimestamp,
  type SavedProjectSummary,
} from '../utils/projectStorage';
import { MicLogo } from './MicLogo';

const INITIAL_VISIBLE_COUNT = 10;
const LOAD_MORE_STEP = 10;

export type TimeGroupKey = 'today' | 'yesterday' | 'earlier';

const TIME_GROUP_LABELS: Record<TimeGroupKey, string> = {
  today: '今天',
  yesterday: '昨天',
  earlier: '更早',
};

function getStartOfLocalDay(timestamp: number): number {
  const d = new Date(timestamp);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function classifyTimeGroup(
  updatedAt: number,
  nowTimestamp = Date.now()
): TimeGroupKey {
  const todayStart = getStartOfLocalDay(nowTimestamp);
  const yesterdayStart = todayStart - 24 * 60 * 60 * 1000;
  if (updatedAt >= todayStart) return 'today';
  if (updatedAt >= yesterdayStart) return 'yesterday';
  return 'earlier';
}

export function formatRelativeTimeLabel(
  updatedAt: number,
  nowTimestamp = Date.now()
): string {
  const group = classifyTimeGroup(updatedAt, nowTimestamp);
  if (group === 'today') {
    const diffMs = Math.max(0, nowTimestamp - updatedAt);
    const diffMin = Math.floor(diffMs / 60_000);
    if (diffMin < 1) return '刚刚';
    if (diffMin < 60) return `${diffMin} 分钟前`;
    const diffHours = Math.floor(diffMin / 60);
    return `${diffHours} 小时前`;
  }
  if (group === 'yesterday') {
    return '昨天';
  }
  const date = new Date(updatedAt);
  const now = new Date(nowTimestamp);
  const month = date.getMonth() + 1;
  const day = date.getDate();
  if (date.getFullYear() === now.getFullYear()) {
    return `${month} 月 ${day} 日`;
  }
  return `${date.getFullYear()} 年 ${month} 月 ${day} 日`;
}

export interface RecentProjectsSidebarProps {
  collapsed: boolean;
  isNarrowViewport: boolean;
  recentProjects: SavedProjectSummary[];
  recentProjectsLoaded: boolean;
  isRestoringProjectId: string | null;
  onToggleCollapse: () => void;
  onOpenRecentProject: (projectId: string) => void;
  onRenameRecentProject: (projectId: string, newName: string) => Promise<void>;
  onDuplicateRecentProject: (projectId: string) => Promise<void>;
  onExportRecentProject?: (project: SavedProjectSummary) => Promise<void>;
  onRequestDeleteRecentProject: (project: SavedProjectSummary) => void;
  onOpenStorageManager?: () => void;
}

export const RecentProjectsSidebar: React.FC<RecentProjectsSidebarProps> = ({
  collapsed,
  isNarrowViewport,
  recentProjects,
  recentProjectsLoaded,
  isRestoringProjectId,
  onToggleCollapse,
  onOpenRecentProject,
  onRenameRecentProject,
  onDuplicateRecentProject,
  onExportRecentProject,
  onRequestDeleteRecentProject,
  onOpenStorageManager,
}) => {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_COUNT);
  const [openMenuProjectId, setOpenMenuProjectId] = useState<string | null>(
    null
  );
  const [renamingProject, setRenamingProject] =
    useState<SavedProjectSummary | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [isRenaming, setIsRenaming] = useState(false);
  const [busyProjectId, setBusyProjectId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isSearching = normalizedQuery.length > 0;

  // Sort strictly descending by updatedAt, then filter by search query if active
  const sortedProjects = useMemo(() => {
    return [...recentProjects].sort((a, b) => b.updatedAt - a.updatedAt);
  }, [recentProjects]);

  const filteredProjects = useMemo(() => {
    if (!isSearching) return sortedProjects;
    return sortedProjects.filter((project) => {
      const name = (project.projectName || project.title || '').toLowerCase();
      const typeLabel = project.projectType === 'ppt' ? 'ppt pptx 演示文稿' : '图片 image';
      return name.includes(normalizedQuery) || typeLabel.includes(normalizedQuery);
    });
  }, [sortedProjects, isSearching, normalizedQuery]);

  const displayedProjects = isSearching
    ? filteredProjects
    : filteredProjects.slice(0, visibleCount);
  const remainingCount = isSearching
    ? 0
    : Math.max(0, filteredProjects.length - visibleCount);

  const groupedProjects = useMemo(() => {
    const now = Date.now();
    const groups: Record<TimeGroupKey, SavedProjectSummary[]> = {
      today: [],
      yesterday: [],
      earlier: [],
    };
    for (const project of displayedProjects) {
      const key = classifyTimeGroup(project.updatedAt, now);
      groups[key].push(project);
    }
    return (['today', 'yesterday', 'earlier'] as TimeGroupKey[])
      .map((key) => ({
        key,
        label: TIME_GROUP_LABELS[key],
        items: groups[key],
      }))
      .filter((group) => group.items.length > 0);
  }, [displayedProjects]);

  useEffect(() => {
    if (searchOpen) {
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    }
  }, [searchOpen]);

  useEffect(() => {
    if (!openMenuProjectId) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-recent-menu-root]')) return;
      setOpenMenuProjectId(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuProjectId(null);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenuProjectId]);

  // Close search on Esc when menu and rename dialog are not open
  useEffect(() => {
    if (!searchOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !openMenuProjectId && !renamingProject) {
        setSearchOpen(false);
        setSearchQuery('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen, openMenuProjectId, renamingProject]);

  const handleToggleSearch = () => {
    if (searchOpen) {
      setSearchOpen(false);
      setSearchQuery('');
    } else {
      setSearchOpen(true);
    }
  };

  const handleOpenRename = (project: SavedProjectSummary) => {
    setOpenMenuProjectId(null);
    setRenamingProject(project);
    setRenameDraft(project.projectName || project.title);
  };

  const handleSubmitRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingProject || isRenaming) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    setIsRenaming(true);
    try {
      await onRenameRecentProject(renamingProject.projectId, trimmed);
      setRenamingProject(null);
    } finally {
      setIsRenaming(false);
    }
  };

  const handleDuplicate = async (project: SavedProjectSummary) => {
    setOpenMenuProjectId(null);
    if (busyProjectId) return;
    setBusyProjectId(project.projectId);
    try {
      await onDuplicateRecentProject(project.projectId);
    } finally {
      setBusyProjectId(null);
    }
  };

  const handleExport = async (project: SavedProjectSummary) => {
    setOpenMenuProjectId(null);
    if (!onExportRecentProject || busyProjectId) return;
    setBusyProjectId(project.projectId);
    try {
      await onExportRecentProject(project);
    } finally {
      setBusyProjectId(null);
    }
  };

  const nowForLabels = Date.now();

  return (
    <>
      {/* Narrow viewport backdrop mask */}
      {isNarrowViewport && !collapsed && (
        <button
          type="button"
          aria-label="关闭侧栏"
          data-testid="sidebar-backdrop-mask"
          onClick={onToggleCollapse}
          className="fixed inset-0 z-20 bg-[#112450]/15 cursor-default"
        />
      )}

      <aside
        aria-label="项目侧栏"
        aria-hidden={collapsed}
        data-mic-recent-sidebar=""
        data-testid="recent-projects-sidebar"
        data-collapsed={collapsed ? 'true' : 'false'}
        className={`mic-home-sidebar ${collapsed ? 'is-collapsed' : ''} ${
          isNarrowViewport ? 'is-overlay' : ''
        }`}
      >
        {/* Top brand header */}
        <header className="mic-sidebar-header">
          <MicLogo className="w-[49px] h-auto shrink-0" />
          <b className="mic-sidebar-brand-text">Make It Clear</b>
          <button
            type="button"
            data-testid="collapse-sidebar-btn"
            onClick={onToggleCollapse}
            aria-label="收起侧栏"
            title="收起侧栏"
            className="mic-sidebar-icon-btn ml-auto"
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
        </header>

        {/* Recent projects title & inline search */}
        <div className="mic-sidebar-library-top">
          {!searchOpen ? (
            <h2 className="mic-sidebar-section-title">最近项目</h2>
          ) : (
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索最近项目"
              aria-label="搜索最近项目"
              data-testid="recent-projects-search-input"
              className="mic-sidebar-search-input"
            />
          )}
          <button
            type="button"
            data-testid="recent-projects-search-toggle"
            onClick={handleToggleSearch}
            title={searchOpen ? '关闭搜索' : '搜索最近项目'}
            aria-label={searchOpen ? '关闭搜索' : '搜索最近项目'}
            className="mic-sidebar-icon-btn ml-auto"
          >
            {searchOpen ? (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="18"
                height="18"
              >
                <path
                  d="M5 5l14 14M5 19 19 5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="18"
                height="18"
              >
                <path
                  d="M18.5 10.5A8 8 0 1 1 2.5 10.5A8 8 0 1 1 18.5 10.5M16.5 16.5 22 22"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
          </button>
        </div>

        {/* Scrollable grouped project list */}
        <div className="mic-sidebar-history" data-testid="recent-projects-list">
          {!recentProjectsLoaded ? (
            <div className="px-3 py-6 text-center text-[13px] text-[#7182a2]">
              正在读取本地项目…
            </div>
          ) : sortedProjects.length === 0 ? (
            <div
              data-testid="recent-projects-empty-state"
              className="mx-3 mt-4 rounded-2xl border border-dashed border-[#dde4f2] bg-[#f8faff]/75 px-4 py-7 text-center"
            >
              <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-xl bg-[#edf2ff] text-[#315cef]">
                <FolderOpen className="h-5 w-5" />
              </div>
              <p className="text-[14px] font-medium text-[#14213c]">
                还没有最近项目
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-[#7182a2]">
                导入图片或 PPTX 后，项目会自动保存在当前浏览器中。
              </p>
            </div>
          ) : groupedProjects.length === 0 ? (
            <p
              data-testid="recent-projects-search-empty"
              className="mt-6 text-center text-[14px] text-[#7182a2]"
            >
              没有找到匹配的项目
            </p>
          ) : (
            <>
              {groupedProjects.map((group) => (
                <div
                  key={group.key}
                  className="mic-history-group"
                  data-testid={`recent-group-${group.key}`}
                >
                  <h3 className="mic-history-group-title">{group.label}</h3>
                  {group.items.map((project) => {
                    const displayTitle = project.projectName || project.title;
                    const isLoadingThis =
                      isRestoringProjectId === project.projectId ||
                      busyProjectId === project.projectId;
                    const isAnyLoading = isRestoringProjectId !== null;
                    const isMenuOpen = openMenuProjectId === project.projectId;
                    const relativeTime = formatRelativeTimeLabel(
                      project.updatedAt,
                      nowForLabels
                    );
                    const unitCountMeta =
                      project.projectType === 'ppt'
                        ? `${project.imageCount} 页 · ${project.annotationCount} 条批注`
                        : project.imageCount > 1
                          ? `${project.imageCount} 张图 · ${project.annotationCount} 条批注`
                          : `${project.annotationCount} 条批注`;
                    const subMeta = `${relativeTime} ⸱ ${unitCountMeta}`;

                    return (
                      <section
                        key={project.projectId}
                        data-testid={`recent-project-card-${project.projectId}`}
                        className={`mic-project-row ${
                          isMenuOpen ? 'is-menu-open' : ''
                        } ${isAnyLoading ? 'opacity-60 pointer-events-none' : ''}`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (!isAnyLoading && !isMenuOpen) {
                              onOpenRecentProject(project.projectId);
                            }
                          }}
                          title={`${displayTitle}\n最后编辑：${formatSavedTimestamp(
                            project.updatedAt
                          )}`}
                          className="mic-row-open"
                        >
                          <div className="mic-row-thumb">
                            {project.thumbnail || project.thumbnailDataUrl ? (
                              <img
                                src={
                                  project.thumbnail || project.thumbnailDataUrl
                                }
                                alt={displayTitle}
                                loading="lazy"
                                decoding="async"
                                draggable={false}
                                className="h-full w-full object-cover"
                              />
                            ) : project.projectType === 'ppt' ? (
                              <Presentation className="h-5 w-5 text-[#e7661a]" />
                            ) : (
                              <FileImage className="h-5 w-5 text-[#8a9ab5]" />
                            )}
                            {isLoadingThis && (
                              <div className="absolute inset-0 flex items-center justify-center bg-white/80 text-[10px] font-medium text-[#315cef]">
                                读取中
                              </div>
                            )}
                          </div>
                          <span className="mic-row-meta">
                            <b title={displayTitle}>{displayTitle}</b>
                            <small>{subMeta}</small>
                          </span>
                        </button>

                        {/* More actions menu trigger */}
                        <div
                          data-recent-menu-root=""
                          className="relative shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            data-testid={`recent-project-menu-btn-${project.projectId}`}
                            aria-label={`项目「${displayTitle}」更多操作`}
                            aria-expanded={isMenuOpen}
                            aria-haspopup="menu"
                            title="更多操作"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuProjectId((prev) =>
                                prev === project.projectId
                                  ? null
                                  : project.projectId
                              );
                            }}
                            className={`mic-row-more ${
                              isMenuOpen ? 'is-active' : ''
                            }`}
                          >
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              aria-hidden="true"
                              viewBox="0 0 24 24"
                              width="22"
                              height="22"
                            >
                              <circle cx="6" cy="12" r="1.52" fill="currentColor" />
                              <circle cx="12" cy="12" r="1.52" fill="currentColor" />
                              <circle cx="18" cy="12" r="1.52" fill="currentColor" />
                            </svg>
                          </button>

                          {isMenuOpen && (
                            <div
                              role="menu"
                              data-testid={`recent-project-menu-${project.projectId}`}
                              className="absolute right-0 mt-1 w-36 rounded-xl border border-[#e2e8f4] bg-white py-1.5 text-[13px] text-[#1e2d4d] shadow-[0_10px_28px_rgba(20,33,60,0.12)] z-30"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                data-testid={`rename-recent-project-${project.projectId}`}
                                onClick={() => handleOpenRename(project)}
                                className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[#f4f7ff] cursor-pointer"
                              >
                                <Pencil className="h-3.5 w-3.5 text-[#64748b]" />
                                <span>重命名</span>
                              </button>

                              <button
                                type="button"
                                role="menuitem"
                                data-testid={`duplicate-recent-project-${project.projectId}`}
                                onClick={() => void handleDuplicate(project)}
                                className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[#f4f7ff] cursor-pointer"
                              >
                                <Copy className="h-3.5 w-3.5 text-[#64748b]" />
                                <span>复制项目</span>
                              </button>

                              {onExportRecentProject && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  data-testid={`export-recent-project-${project.projectId}`}
                                  onClick={() => void handleExport(project)}
                                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[#f4f7ff] cursor-pointer"
                                >
                                  <Download className="h-3.5 w-3.5 text-[#64748b]" />
                                  <span>导出项目</span>
                                </button>
                              )}

                              <div className="my-1 border-t border-[#eef2f9]" />

                              <button
                                type="button"
                                role="menuitem"
                                data-testid={`delete-recent-project-${project.projectId}`}
                                onClick={() => {
                                  setOpenMenuProjectId(null);
                                  onRequestDeleteRecentProject(project);
                                }}
                                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[#dc2626] hover:bg-[#fef2f2] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>删除项目</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </section>
                    );
                  })}
                </div>
              ))}

              {/* Load more / collapse for large local libraries */}
              {remainingCount > 0 && (
                <button
                  type="button"
                  data-testid="recent-projects-load-more"
                  onClick={() =>
                    setVisibleCount((prev) => prev + LOAD_MORE_STEP)
                  }
                  className="mt-3 flex w-full items-center justify-center gap-1 rounded-xl border border-[#e6ebf5] bg-[#f7f9ff] px-3 py-2 text-[13px] font-medium text-[#465670] hover:bg-[#edf1fe] hover:text-[#315cef] cursor-pointer transition-colors"
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                  <span>查看更多（还有 {remainingCount} 个）</span>
                </button>
              )}

              {!isSearching &&
                visibleCount > INITIAL_VISIBLE_COUNT &&
                filteredProjects.length > INITIAL_VISIBLE_COUNT &&
                remainingCount === 0 && (
                  <button
                    type="button"
                    onClick={() => setVisibleCount(INITIAL_VISIBLE_COUNT)}
                    className="mt-2 flex w-full items-center justify-center gap-1 rounded-xl px-3 py-1.5 text-[12px] font-medium text-[#7181a0] hover:bg-[#f4f7ff] hover:text-[#315cef] cursor-pointer transition-colors"
                  >
                    <ChevronUp className="h-3.5 w-3.5" />
                    <span>收起部分项目</span>
                  </button>
                )}
            </>
          )}
        </div>

        {/* Bottom local storage management entry */}
        {onOpenStorageManager && (
          <button
            type="button"
            data-testid="open-storage-manager-btn"
            onClick={onOpenStorageManager}
            title="项目保存在当前浏览器中，清除站点数据可能导致项目丢失。点击查看占用与管理。"
            className="mic-sidebar-manage"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
              viewBox="0 0 24 24"
              width="22"
              height="22"
            >
              <path
                d="M3 12.5 5.3 5.9q.3-1.3 1.8-1.3h9.8q1.5 0 1.8 1.3l2.4 6.6 M5 12h14q2.3 0 2.3 2.3v3q0 2.2-2.3 2.2H5q-2.3 0-2.3-2.2v-3Q2.7 12 5 12M6.5 15.8h.4M10.5 15.8h.4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>本地存储</span>
            <span className="mic-sidebar-manage-link">管理</span>
          </button>
        )}
      </aside>

      {/* Rename Project Modal */}
      {renamingProject && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="重命名项目"
          data-testid="rename-project-dialog"
          onClick={() => {
            if (!isRenaming) setRenamingProject(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#202f50]/25 p-4 backdrop-blur-[3px]"
        >
          <form
            onSubmit={(e) => void handleSubmitRename(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl border border-[#e6ebf5] bg-white p-6 shadow-[0_14px_48px_rgba(16,38,72,0.16)]"
          >
            <h3 className="text-[18px] font-semibold text-[#14213c]">
              重命名项目
            </h3>
            <p className="mt-1 text-[13px] text-[#667894]">
              修改后仅更新项目显示名称，不影响原始文件名。
            </p>
            <input
              type="text"
              autoFocus
              maxLength={80}
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              data-testid="rename-project-input"
              placeholder="输入新的项目名称"
              className="mt-4 h-10 w-full rounded-xl border border-[#d6dfef] bg-[#f8faff] px-3.5 text-[14px] text-[#14213c] focus:border-[#315cef] focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#315cef]/15"
            />
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isRenaming}
                onClick={() => setRenamingProject(null)}
                className="h-9 rounded-xl border border-[#dde4f2] bg-white px-4 text-[13px] font-medium text-[#465670] hover:bg-[#f4f7ff] cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={isRenaming || !renameDraft.trim()}
                data-testid="rename-project-confirm"
                className="h-9 rounded-xl bg-[#315cef] px-4 text-[13px] font-medium text-white hover:bg-[#244cd8] disabled:opacity-50 cursor-pointer"
              >
                {isRenaming ? '保存中…' : '确认重命名'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
};
