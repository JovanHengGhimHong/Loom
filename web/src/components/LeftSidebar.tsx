import { useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  Archive,
  ChevronDown,
  ChevronRight,
  FolderGit2,
  FolderOpen,
  GitBranch,
  Home,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  Settings,
  Trash2,
} from 'lucide-react';
import type { Project, Thread } from '../types';

interface LeftSidebarProps {
  projects: Project[];
  threadsByProject: Record<string, Thread[]>;
  activeProjectId: string | null;
  activeThreadId: string | null;
  onGoHome: () => void;
  onSelectThread: (projectId: string, threadId: string) => void;
  onOpenFolderPicker: () => void;
  onDeleteProject: (projectId: string) => Promise<void>;
  onCreateThread: (projectId: string) => Promise<void>;
  onRenameThread: (threadId: string, title: string) => Promise<void>;
  onTogglePinThread: (threadId: string, pinned: boolean) => Promise<void>;
  onToggleArchiveThread: (threadId: string, archived: boolean) => Promise<void>;
  onForkThreadFromSidebar: (threadId: string) => Promise<void>;
  onDeleteThread: (threadId: string) => Promise<void>;
  onOpenSettings: () => void;
}

interface ThreadTreeNode {
  thread: Thread;
  children: ThreadTreeNode[];
}

function buildThreadTree(threads: Thread[]): ThreadTreeNode[] {
  const sorted = [...threads].sort((a, b) => {
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  const byId = new Map<string, ThreadTreeNode>();
  for (const t of sorted) {
    byId.set(t.id, { thread: t, children: [] });
  }
  const roots: ThreadTreeNode[] = [];
  for (const t of sorted) {
    const node = byId.get(t.id)!;
    if (t.parentThreadId && byId.has(t.parentThreadId)) {
      byId.get(t.parentThreadId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

interface ThreadMenuState {
  thread: Thread;
  x: number;
  y: number;
}

export function LeftSidebar({
  projects,
  threadsByProject,
  activeProjectId,
  activeThreadId,
  onGoHome,
  onSelectThread,
  onOpenFolderPicker,
  onDeleteProject,
  onCreateThread,
  onRenameThread,
  onTogglePinThread,
  onToggleArchiveThread,
  onForkThreadFromSidebar,
  onDeleteThread,
  onOpenSettings,
}: LeftSidebarProps) {
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({});
  const [expandedArchives, setExpandedArchives] = useState<Record<string, boolean>>({});
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [menuState, setMenuState] = useState<ThreadMenuState | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuState) return;
    const onMouseDown = (e: globalThis.MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuState(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuState(null);
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuState]);

  const toggleCollapse = (projectId: string) => {
    setCollapsedProjects((prev) => ({ ...prev, [projectId]: !prev[projectId] }));
  };

  const openThreadMenu = (e: MouseEvent, thread: Thread) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 190);
    const y = Math.min(e.clientY, window.innerHeight - 210);
    setMenuState({ thread, x, y });
  };

  const commitRename = async (thread: Thread) => {
    const trimmed = renameValue.trim();
    setRenamingId(null);
    if (trimmed && trimmed !== thread.title) {
      await onRenameThread(thread.id, trimmed);
    }
  };

  const renderThreadNode = (projectId: string, node: ThreadTreeNode, isChild: boolean) => {
    const isActive = node.thread.id === activeThreadId;
    const isRenaming = renamingId === node.thread.id;

    return (
      <div key={node.thread.id} className="thread-node">
        <div
          className={`thread-row ${isActive ? 'active' : ''} ${isChild ? 'thread-fork-row' : ''}`}
          onClick={() => {
            if (!isRenaming) onSelectThread(projectId, node.thread.id);
          }}
          onContextMenu={(e) => openThreadMenu(e, node.thread)}
          title={node.thread.title}
        >
          {isChild ? (
            <GitBranch size={13} style={{ flexShrink: 0, color: 'var(--accent)' }} />
          ) : (
            <MessageSquare size={13} style={{ flexShrink: 0 }} />
          )}

          {isRenaming ? (
            <input
              className="thread-rename-input"
              value={renameValue}
              autoFocus
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setRenameValue(e.target.value)}
              onBlur={() => void commitRename(node.thread)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void commitRename(node.thread);
                } else if (e.key === 'Escape') {
                  setRenamingId(null);
                }
              }}
            />
          ) : (
            <span className="thread-title">{node.thread.title || 'Untitled Chat'}</span>
          )}

          {node.thread.pinned && !isRenaming && (
            <Pin
              size={11}
              style={{ flexShrink: 0, color: 'var(--accent)' }}
              aria-label="Pinned"
            />
          )}

          {node.thread.worktreePath && !isRenaming && (
            <span
              title={`Isolated git worktree: ${node.thread.worktreePath}`}
              className="wt-badge"
            >
              <FolderGit2 size={10} />
              <span>wt</span>
            </span>
          )}

          {!isRenaming && (
            <button
              type="button"
              className="thread-more-btn"
              onClick={(e) => openThreadMenu(e, node.thread)}
              title="Chat actions"
              aria-label="Chat actions"
            >
              <MoreHorizontal size={13} />
            </button>
          )}
        </div>
        {node.children.length > 0 && (
          <div className="thread-children">
            {node.children.map((child) => renderThreadNode(projectId, child, true))}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <div className="sidebar-header" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <button
          type="button"
          className={`icon-btn ${activeThreadId === null ? 'active-toggle' : ''}`}
          onClick={onGoHome}
          title="Home"
          aria-label="Home"
          style={{ padding: '6px 8px', flexShrink: 0 }}
        >
          <Home size={15} />
        </button>
        <button
          type="button"
          className="icon-btn primary"
          onClick={onOpenFolderPicker}
          title="Open Folder"
          style={{ flex: 1, justifyContent: 'center', padding: '6px 10px' }}
        >
          <FolderOpen size={14} />
          <span>Open Folder</span>
        </button>
      </div>

      <div className="sidebar-body">
        {projects.length === 0 ? (
          <div className="sidebar-empty">
            No folders open yet. Click <strong>Open Folder</strong> to start working in a repository.
          </div>
        ) : (
          projects.map((project) => {
            const isCollapsed = Boolean(collapsedProjects[project.id]);
            const isActiveProj = project.id === activeProjectId;
            const allThreads = threadsByProject[project.id] ?? [];
            const activeThreads = allThreads.filter((t) => !t.archived);
            const archivedThreads = allThreads.filter((t) => t.archived);
            const tree = buildThreadTree(activeThreads);
            const isConfirmingRemove = confirmRemoveId === project.id;
            const archiveOpen = Boolean(expandedArchives[project.id]);

            return (
              <div key={project.id} className="project-group">
                <div
                  className={`project-row ${isActiveProj ? 'active' : ''}`}
                  onClick={() => toggleCollapse(project.id)}
                  title={project.path}
                >
                  <span style={{ display: 'inline-flex', padding: 2, color: 'var(--text-muted)' }}>
                    {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  </span>
                  <div className="project-info">
                    <div className="project-name">{project.name}</div>
                    <div className="project-path">{project.path}</div>
                  </div>
                  <div className="project-actions">
                    {isConfirmingRemove ? (
                      <>
                        <button
                          className="confirm-remove-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmRemoveId(null);
                            void onDeleteProject(project.id);
                          }}
                        >
                          Remove
                        </button>
                        <button
                          className="confirm-cancel-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmRemoveId(null);
                          }}
                          title="Cancel"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          className="icon-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCollapsedProjects((prev) => ({ ...prev, [project.id]: false }));
                            void onCreateThread(project.id);
                          }}
                          title="New Chat"
                        >
                          <Plus size={13} />
                        </button>
                        <button
                          className="icon-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmRemoveId(project.id);
                          }}
                          title="Remove Folder"
                        >
                          <Trash2 size={13} />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {!isCollapsed && (
                  <div className="thread-list">
                    {tree.length === 0 && archivedThreads.length === 0 ? (
                      <div
                        style={{
                          fontSize: 11.5,
                          color: 'var(--text-dim)',
                          padding: '4px 8px',
                        }}
                      >
                        No chats yet
                      </div>
                    ) : (
                      <>
                        {tree.map((node) => renderThreadNode(project.id, node, false))}
                        {archivedThreads.length > 0 && (
                          <div style={{ marginTop: 4 }}>
                            <button
                              type="button"
                              className="archive-toggle-btn"
                              onClick={() =>
                                setExpandedArchives((prev) => ({
                                  ...prev,
                                  [project.id]: !prev[project.id],
                                }))
                              }
                            >
                              {archiveOpen ? (
                                <ChevronDown size={12} />
                              ) : (
                                <ChevronRight size={12} />
                              )}
                              <Archive size={11} />
                              <span>Archived ({archivedThreads.length})</span>
                            </button>
                            {archiveOpen &&
                              buildThreadTree(archivedThreads).map((node) =>
                                renderThreadNode(project.id, node, false),
                              )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="sidebar-footer">
        <button
          type="button"
          className="icon-btn"
          onClick={onOpenSettings}
          title="Settings"
          aria-label="Settings"
          style={{ width: '100%', justifyContent: 'flex-start', padding: '6px 8px' }}
        >
          <Settings size={15} />
          <span>Settings</span>
        </button>
      </div>

      {menuState && (
        <div
          ref={menuRef}
          className="context-menu"
          style={{ top: menuState.y, left: menuState.x }}
        >
          <button
            type="button"
            className="context-menu-item"
            onClick={() => {
              const t = menuState.thread;
              setMenuState(null);
              setRenameValue(t.title);
              setRenamingId(t.id);
            }}
          >
            <Pencil size={13} />
            <span>Rename</span>
          </button>
          <button
            type="button"
            className="context-menu-item"
            onClick={() => {
              const t = menuState.thread;
              setMenuState(null);
              void onTogglePinThread(t.id, !t.pinned);
            }}
          >
            <Pin size={13} />
            <span>{menuState.thread.pinned ? 'Unpin' : 'Pin'}</span>
          </button>
          <button
            type="button"
            className="context-menu-item"
            onClick={() => {
              const t = menuState.thread;
              setMenuState(null);
              void onForkThreadFromSidebar(t.id);
            }}
          >
            <GitBranch size={13} />
            <span>Fork</span>
          </button>
          <button
            type="button"
            className="context-menu-item"
            onClick={() => {
              const t = menuState.thread;
              setMenuState(null);
              void onToggleArchiveThread(t.id, !t.archived);
            }}
          >
            <Archive size={13} />
            <span>{menuState.thread.archived ? 'Unarchive' : 'Archive'}</span>
          </button>
          <div className="context-menu-divider" />
          <button
            type="button"
            className="context-menu-item danger"
            onClick={() => {
              const t = menuState.thread;
              setMenuState(null);
              void onDeleteThread(t.id);
            }}
          >
            <Trash2 size={13} />
            <span>Delete</span>
          </button>
        </div>
      )}
    </>
  );
}
