import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FolderGit2,
  FolderPlus,
  GitBranch,
  MessageSquare,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { Project, Thread } from '../types';

interface LeftSidebarProps {
  projects: Project[];
  threadsByProject: Record<string, Thread[]>;
  activeProjectId: string | null;
  activeThreadId: string | null;
  onSelectProject: (projectId: string) => void;
  onSelectThread: (projectId: string, threadId: string) => void;
  onCreateProject: (name: string, path: string) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onCreateThread: (projectId: string) => Promise<void>;
}

interface ThreadTreeNode {
  thread: Thread;
  children: ThreadTreeNode[];
}

function buildThreadTree(threads: Thread[]): ThreadTreeNode[] {
  const byId = new Map<string, ThreadTreeNode>();
  for (const t of threads) {
    byId.set(t.id, { thread: t, children: [] });
  }
  const roots: ThreadTreeNode[] = [];
  for (const t of threads) {
    const node = byId.get(t.id)!;
    if (t.parentThreadId && byId.has(t.parentThreadId)) {
      byId.get(t.parentThreadId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

export function LeftSidebar({
  projects,
  threadsByProject,
  activeProjectId,
  activeThreadId,
  onSelectProject,
  onSelectThread,
  onCreateProject,
  onDeleteProject,
  onCreateThread,
}: LeftSidebarProps) {
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({});
  const [showAddModal, setShowAddModal] = useState(false);
  const [projName, setProjName] = useState('');
  const [projPath, setProjPath] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const toggleCollapse = (projectId: string) => {
    setCollapsedProjects((prev) => ({ ...prev, [projectId]: !prev[projectId] }));
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = projName.trim();
    const path = projPath.trim();
    if (!name || !path) {
      setFormError('Both project name and absolute folder path are required.');
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await onCreateProject(name, path);
      setProjName('');
      setProjPath('');
      setShowAddModal(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setSubmitting(false);
    }
  };

  const renderThreadNode = (projectId: string, node: ThreadTreeNode, isChild: boolean) => {
    const isActive = node.thread.id === activeThreadId;
    return (
      <div key={node.thread.id} className="thread-node">
        <div
          className={`thread-row ${isActive ? 'active' : ''} ${isChild ? 'thread-fork-row' : ''}`}
          onClick={() => onSelectThread(projectId, node.thread.id)}
          title={node.thread.title}
        >
          {isChild ? (
            <GitBranch size={13} style={{ flexShrink: 0, color: 'var(--accent)' }} />
          ) : (
            <MessageSquare size={13} style={{ flexShrink: 0 }} />
          )}
          <span className="thread-title">{node.thread.title || 'Untitled Chat'}</span>
          {node.thread.worktreePath && (
            <span
              title={`Isolated git worktree: ${node.thread.worktreePath}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
                padding: '1px 5px',
                borderRadius: 4,
                fontSize: 10,
                fontWeight: 600,
                background: 'rgba(106, 169, 255, 0.14)',
                color: 'var(--accent)',
                border: '1px solid rgba(106, 169, 255, 0.35)',
                flexShrink: 0,
              }}
            >
              <FolderGit2 size={10} />
              <span>wt</span>
            </span>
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
      <div className="sidebar-header">
        <div className="sidebar-brand">
          <span className="sidebar-brand-dot" />
          <span>Agentic Harness</span>
        </div>
        <button
          className="icon-btn primary"
          onClick={() => {
            setFormError(null);
            setShowAddModal(true);
          }}
          title="Add Project"
        >
          <FolderPlus size={14} />
          <span>Add</span>
        </button>
      </div>

      <div className="sidebar-body">
        {projects.length === 0 ? (
          <div className="sidebar-empty">
            No projects yet. Click <strong>Add</strong> to register a local repository folder.
          </div>
        ) : (
          projects.map((project) => {
            const isCollapsed = Boolean(collapsedProjects[project.id]);
            const isActiveProj = project.id === activeProjectId;
            const threads = threadsByProject[project.id] ?? [];
            const tree = buildThreadTree(threads);

            return (
              <div key={project.id} className="project-group">
                <div
                  className={`project-row ${isActiveProj ? 'active' : ''}`}
                  onClick={() => onSelectProject(project.id)}
                >
                  <button
                    className="icon-btn"
                    style={{ padding: 2 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleCollapse(project.id);
                    }}
                    title={isCollapsed ? 'Expand' : 'Collapse'}
                  >
                    {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  </button>
                  <div className="project-info">
                    <div className="project-name">{project.name}</div>
                    <div className="project-path" title={project.path}>
                      {project.path}
                    </div>
                  </div>
                  <div className="project-actions">
                    <button
                      className="icon-btn"
                      onClick={(e) => {
                        e.stopPropagation();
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
                        void onDeleteProject(project.id);
                      }}
                      title="Remove Project"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                {!isCollapsed && (
                  <div className="thread-list">
                    {tree.length === 0 ? (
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
                      tree.map((node) => renderThreadNode(project.id, node, false))
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {showAddModal && (
        <div className="modal-backdrop" onClick={() => setShowAddModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="modal-title">Add Project</h3>
              <button className="icon-btn" onClick={() => setShowAddModal(false)}>
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleAddSubmit}>
              <div className="form-field">
                <label className="form-label">Project Name</label>
                <input
                  className="form-input"
                  placeholder="my-service"
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="form-field">
                <label className="form-label">Absolute Folder Path</label>
                <input
                  className="form-input mono"
                  placeholder="C:\Users\...\my-service"
                  value={projPath}
                  onChange={(e) => setProjPath(e.target.value)}
                />
              </div>
              {formError && <div className="composer-error">{formError}</div>}
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn"
                  onClick={() => setShowAddModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn primary" disabled={submitting}>
                  {submitting ? 'Adding...' : 'Add Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
