import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { ChatPane } from './components/ChatPane';
import { LeftSidebar } from './components/LeftSidebar';
import { RightPanel } from './components/right/RightPanel';
import { WorkersBar } from './components/WorkersBar';
import type { Project, Thread } from './types';

export default function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [threadsByProject, setThreadsByProject] = useState<Record<string, Thread[]>>({});
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [openFileRequest, setOpenFileRequest] = useState<{ path: string; nonce: number } | null>(
    null,
  );

  const [leftWidth, setLeftWidth] = useState(260);
  const [rightWidth, setRightWidth] = useState(460);
  const draggingRef = useRef<'left' | 'right' | null>(null);

  const loadThreadsForProject = useCallback(async (projectId: string) => {
    const threads = await api.listThreads(projectId);
    setThreadsByProject((prev) => ({ ...prev, [projectId]: threads }));
    return threads;
  }, []);

  useEffect(() => {
    api
      .listProjects()
      .then(async (list) => {
        setProjects(list);
        if (list.length > 0) {
          const first = list[0];
          setActiveProjectId(first.id);
          const threads = await loadThreadsForProject(first.id);
          if (threads.length > 0) {
            setActiveThreadId(threads[0].id);
          }
        }
      })
      .catch(() => {
        // backend may still be starting
      });
  }, [loadThreadsForProject]);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (draggingRef.current === 'left') {
        const next = Math.max(190, Math.min(440, e.clientX));
        setLeftWidth(next);
      } else if (draggingRef.current === 'right') {
        const next = Math.max(260, Math.min(window.innerWidth - 420, window.innerWidth - e.clientX));
        setRightWidth(next);
      }
    };
    const handleMouseUp = () => {
      draggingRef.current = null;
      document.body.style.cursor = '';
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, []);

  const handleSelectProject = async (projectId: string) => {
    setActiveProjectId(projectId);
    const existing = threadsByProject[projectId];
    const threads = existing ?? (await loadThreadsForProject(projectId));
    setActiveThreadId(threads[0]?.id ?? null);
  };

  const handleSelectThread = (projectId: string, threadId: string) => {
    setActiveProjectId(projectId);
    setActiveThreadId(threadId);
  };

  const handleCreateProject = async (name: string, path: string) => {
    const created = await api.createProject({ name, path });
    setProjects((prev) => [created, ...prev]);
    setActiveProjectId(created.id);
    const firstThread = await api.createThread(created.id, {
      title: 'Main Chat',
      provider: 'claude',
    });
    setThreadsByProject((prev) => ({ ...prev, [created.id]: [firstThread] }));
    setActiveThreadId(firstThread.id);
  };

  const handleDeleteProject = async (projectId: string) => {
    await api.deleteProject(projectId);
    setProjects((prev) => {
      const next = prev.filter((p) => p.id !== projectId);
      if (activeProjectId === projectId) {
        const fallback = next[0] ?? null;
        setActiveProjectId(fallback?.id ?? null);
        setActiveThreadId(fallback ? threadsByProject[fallback.id]?.[0]?.id ?? null : null);
      }
      return next;
    });
  };

  const handleCreateThread = async (projectId: string) => {
    const created = await api.createThread(projectId, {
      title: 'New Chat',
      provider: 'claude',
    });
    setThreadsByProject((prev) => ({
      ...prev,
      [projectId]: [created, ...(prev[projectId] ?? [])],
    }));
    setActiveProjectId(projectId);
    setActiveThreadId(created.id);
  };

  const handleForkCreated = (forkedThread: Thread) => {
    setThreadsByProject((prev) => ({
      ...prev,
      [forkedThread.projectId]: [...(prev[forkedThread.projectId] ?? []), forkedThread],
    }));
    setActiveProjectId(forkedThread.projectId);
    setActiveThreadId(forkedThread.id);
  };

  const handleOpenFile = useCallback((path: string) => {
    setOpenFileRequest({ path, nonce: Date.now() });
  }, []);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
  const activeThreads = activeProjectId ? threadsByProject[activeProjectId] ?? [] : [];
  const activeThread = activeThreads.find((t) => t.id === activeThreadId) ?? null;

  return (
    <div className="app-shell">
      <aside className="pane-left" style={{ width: leftWidth }}>
        <LeftSidebar
          projects={projects}
          threadsByProject={threadsByProject}
          activeProjectId={activeProjectId}
          activeThreadId={activeThreadId}
          onSelectProject={(id) => void handleSelectProject(id)}
          onSelectThread={handleSelectThread}
          onCreateProject={handleCreateProject}
          onDeleteProject={handleDeleteProject}
          onCreateThread={handleCreateThread}
        />
      </aside>

      <div
        className="pane-resizer"
        onMouseDown={() => {
          draggingRef.current = 'left';
          document.body.style.cursor = 'col-resize';
        }}
      />

      <main className="pane-center" style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <ChatPane
            project={activeProject}
            thread={activeThread}
            onForkCreated={handleForkCreated}
            onOpenFile={handleOpenFile}
            onThreadUpdated={() => {
              if (activeProjectId) {
                void loadThreadsForProject(activeProjectId);
              }
            }}
          />
        </div>
        <WorkersBar
          projectPath={activeThread?.worktreePath || activeProject?.path || null}
          threadId={activeThread?.id ?? null}
        />
      </main>

      <div
        className="pane-resizer"
        onMouseDown={() => {
          draggingRef.current = 'right';
          document.body.style.cursor = 'col-resize';
        }}
      />

      <section className="pane-right" style={{ width: rightWidth }}>
        <RightPanel
          projectPath={activeThread?.worktreePath || activeProject?.path || null}
          openFileRequest={openFileRequest}
        />
      </section>
    </div>
  );
}
