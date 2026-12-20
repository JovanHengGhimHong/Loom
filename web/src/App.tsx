import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { ChatPane } from './components/ChatPane';
import { FolderPickerModal } from './components/FolderPickerModal';
import { LeftSidebar } from './components/LeftSidebar';
import { RightPanel } from './components/right/RightPanel';
import { SettingsModal } from './components/SettingsModal';
import { UsageModal } from './components/UsageModal';
import { WorkersBar } from './components/WorkersBar';
import { applyTheme } from './theme';
import type { PermissionMode, Project, ProviderName, Thread } from './types';

function defaultModelFor(provider: ProviderName): string {
  return provider === 'claude' ? 'claude-sonnet-5-5-medium' : 'gemini-4-neon-medium';
}

export default function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [threadsByProject, setThreadsByProject] = useState<Record<string, Thread[]>>({});
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [openFileRequest, setOpenFileRequest] = useState<{ path: string; nonce: number } | null>(
    null,
  );
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    'general' | 'appearance' | 'voice' | 'mcp'
  >('general');
  const [showUsageModal, setShowUsageModal] = useState(false);

  const [selectedProvider, setSelectedProvider] = useState<ProviderName>('agy');
  const [selectedModel, setSelectedModel] = useState<string>('gemini-4-neon-medium');
  const [permissionMode, setPermissionMode] = useState<PermissionMode>('request_review');

  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [leftWidth, setLeftWidth] = useState(260);
  const [rightWidth, setRightWidth] = useState(520);
  const draggingRef = useRef<'left' | 'right' | null>(null);
  const streamingThreadsRef = useRef<Set<string>>(new Set());
  const activeThreadIdRef = useRef<string | null>(activeThreadId);

  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);

  const loadThreadsForProject = useCallback(async (projectId: string) => {
    const threads = await api.listThreads(projectId);
    setThreadsByProject((prev) => ({ ...prev, [projectId]: threads }));
    return threads;
  }, []);

  useEffect(() => {
    api
      .getConfig()
      .then((cfg) => {
        if (cfg.theme === 'dark' || cfg.theme === 'light' || cfg.theme === 'system') {
          applyTheme(cfg.theme);
        }
      })
      .catch(() => {
        // ignore config fetch errors on startup
      });

    api
      .listProjects()
      .then(async (list) => {
        setProjects(list);
        const allThreads: Thread[] = [];
        for (const p of list) {
          const threads = await loadThreadsForProject(p.id);
          allThreads.push(...threads);
        }
        if (list.length > 0) {
          const first = list[0];
          setActiveProjectId(first.id);
          const firstProjThreads = allThreads.filter((t) => t.projectId === first.id);
          const firstNonArchived =
            firstProjThreads.find((t) => !t.archived) ?? firstProjThreads[0];
          if (firstNonArchived) {
            setActiveThreadId(firstNonArchived.id);
            setSelectedProvider(firstNonArchived.provider);
            setSelectedModel(
              firstNonArchived.model || defaultModelFor(firstNonArchived.provider),
            );
            setPermissionMode(firstNonArchived.permissionMode ?? 'request_review');
          } else if (allThreads.length > 0) {
            const latest = [...allThreads].sort((a, b) =>
              b.updatedAt.localeCompare(a.updatedAt),
            )[0];
            setSelectedProvider(latest.provider);
            setSelectedModel(latest.model || defaultModelFor(latest.provider));
            setPermissionMode('request_review');
          }
        }
      })
      .catch(() => {
        // backend may still be starting
      });
  }, [loadThreadsForProject]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'B')) {
        e.preventDefault();
        if (e.shiftKey) {
          setRightOpen((v) => !v);
        } else {
          setLeftOpen((v) => !v);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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

  const cleanupEmptyThread = useCallback(
    async (prevThreadId: string | null, nextThreadId: string | null) => {
      if (!prevThreadId || prevThreadId === nextThreadId) return;
      if (streamingThreadsRef.current.has(prevThreadId)) return;
      try {
        const msgs = await api.listMessages(prevThreadId);
        if (
          msgs.length === 0 &&
          activeThreadIdRef.current !== prevThreadId &&
          !streamingThreadsRef.current.has(prevThreadId)
        ) {
          await api.deleteThread(prevThreadId, { onlyIfEmpty: true });
          setThreadsByProject((prev) => {
            const next: Record<string, Thread[]> = {};
            for (const [pid, list] of Object.entries(prev)) {
              next[pid] = list.filter((t) => t.id !== prevThreadId);
            }
            return next;
          });
        }
      } catch {
        // ignore if already deleted
      }
    },
    [],
  );

  const applyThreadModel = useCallback((thread: Thread | undefined | null) => {
    if (!thread) {
      setPermissionMode('request_review');
      return;
    }
    setSelectedProvider(thread.provider);
    setSelectedModel(thread.model || defaultModelFor(thread.provider));
    setPermissionMode(thread.permissionMode ?? 'request_review');
  }, []);

  const handleSelectProject = async (projectId: string) => {
    setActiveProjectId(projectId);
    const existing = threadsByProject[projectId];
    const threads = existing ?? (await loadThreadsForProject(projectId));
    const nextThread = threads.find((t) => !t.archived) ?? threads[0] ?? null;
    const nextId = nextThread?.id ?? null;
    void cleanupEmptyThread(activeThreadId, nextId);
    setActiveThreadId(nextId);
    applyThreadModel(nextThread);
  };

  const handleGoHome = () => {
    void cleanupEmptyThread(activeThreadId, null);
    setActiveThreadId(null);
    setPermissionMode('request_review');
  };

  const handleSelectThread = (projectId: string, threadId: string) => {
    void cleanupEmptyThread(activeThreadId, threadId);
    setActiveProjectId(projectId);
    setActiveThreadId(threadId);
    const t = (threadsByProject[projectId] ?? []).find((x) => x.id === threadId);
    applyThreadModel(t);
  };

  const handleOpenFolder = async (folderPath: string) => {
    const created = await api.createProject({ path: folderPath });
    setProjects((prev) => {
      if (prev.some((p) => p.id === created.id)) return prev;
      return [created, ...prev];
    });
    setActiveProjectId(created.id);
    const existingThreads = await loadThreadsForProject(created.id);
    const nextThread = existingThreads.find((t) => !t.archived) ?? existingThreads[0] ?? null;
    const nextId = nextThread?.id ?? null;
    void cleanupEmptyThread(activeThreadId, nextId);
    setActiveThreadId(nextId);
    applyThreadModel(nextThread);
  };

  const handleDeleteProject = async (projectId: string) => {
    await api.deleteProject(projectId);
    setProjects((prev) => {
      const next = prev.filter((p) => p.id !== projectId);
      if (activeProjectId === projectId) {
        const fallback = next[0] ?? null;
        setActiveProjectId(fallback?.id ?? null);
        const fallbackThreads = fallback ? threadsByProject[fallback.id] ?? [] : [];
        const fallbackThread =
          fallbackThreads.find((t) => !t.archived) ?? fallbackThreads[0] ?? null;
        setActiveThreadId(fallbackThread?.id ?? null);
        applyThreadModel(fallbackThread);
      }
      return next;
    });
  };

  const handleCreateThread = async (
    projectId: string,
    provider: ProviderName = selectedProvider,
    model: string = selectedModel,
    nextPermissionMode: PermissionMode = 'request_review',
  ) => {
    const prevId = activeThreadId;
    const created = await api.createThread(projectId, {
      title: 'New Chat',
      provider,
      model,
      permissionMode: nextPermissionMode,
    });
    setThreadsByProject((prev) => ({
      ...prev,
      [projectId]: [created, ...(prev[projectId] ?? [])],
    }));
    setActiveProjectId(projectId);
    setActiveThreadId(created.id);
    setPermissionMode(created.permissionMode ?? nextPermissionMode);
    void cleanupEmptyThread(prevId, created.id);
    return created;
  };

  const handleEnsureThread = async (
    provider: ProviderName,
    model: string = selectedModel,
  ): Promise<Thread | null> => {
    if (!activeProjectId) {
      setShowFolderPicker(true);
      return null;
    }
    const current = (threadsByProject[activeProjectId] ?? []).find(
      (t) => t.id === activeThreadId,
    );
    if (current) return current;
    return handleCreateThread(activeProjectId, provider, model, permissionMode);
  };

  const handlePermissionModeChange = useCallback(
    (nextMode: PermissionMode) => {
      setPermissionMode(nextMode);
      if (activeProjectId && activeThreadId) {
        setThreadsByProject((prev) => ({
          ...prev,
          [activeProjectId]: (prev[activeProjectId] ?? []).map((t) =>
            t.id === activeThreadId ? { ...t, permissionMode: nextMode } : t,
          ),
        }));
        void api.updateThread(activeThreadId, { permissionMode: nextMode }).catch(() => {
          // ignore persistence error; next send also persists permissionMode
        });
      }
    },
    [activeProjectId, activeThreadId],
  );

  const handleComposerModelSelect = useCallback(
    (nextProvider: ProviderName, nextModel: string) => {
      setSelectedProvider(nextProvider);
      setSelectedModel(nextModel);
      if (activeProjectId && activeThreadId) {
        setThreadsByProject((prev) => ({
          ...prev,
          [activeProjectId]: (prev[activeProjectId] ?? []).map((t) =>
            t.id === activeThreadId
              ? { ...t, provider: nextProvider, model: nextModel }
              : t,
          ),
        }));
      }
    },
    [activeProjectId, activeThreadId],
  );

  const updateThreadInState = (updated: Thread) => {
    setThreadsByProject((prev) => ({
      ...prev,
      [updated.projectId]: (prev[updated.projectId] ?? []).map((t) =>
        t.id === updated.id ? updated : t,
      ),
    }));
  };

  const handleRenameThread = async (threadId: string, title: string) => {
    const updated = await api.updateThread(threadId, { title });
    updateThreadInState(updated);
  };

  const handleTogglePinThread = async (threadId: string, pinned: boolean) => {
    const updated = await api.updateThread(threadId, { pinned });
    updateThreadInState(updated);
  };

  const handleToggleArchiveThread = async (threadId: string, archived: boolean) => {
    const updated = await api.updateThread(threadId, { archived });
    updateThreadInState(updated);
    if (archived && activeThreadId === threadId) {
      setActiveThreadId(null);
    }
  };

  const handleForkThreadFromSidebar = async (threadId: string) => {
    const msgs = await api.listMessages(threadId);
    const lastMsg = msgs[msgs.length - 1];
    if (!lastMsg) return;
    const forked = await api.forkThread(threadId, { fromMessageId: lastMsg.id });
    handleForkCreated(forked);
  };

  const handleDeleteThread = async (threadId: string) => {
    await api.deleteThread(threadId);
    setThreadsByProject((prev) => {
      const next: Record<string, Thread[]> = {};
      for (const [pid, list] of Object.entries(prev)) {
        next[pid] = list.filter((t) => t.id !== threadId);
      }
      return next;
    });
    if (activeThreadId === threadId) {
      setActiveThreadId(null);
    }
  };

  const handleForkCreated = (forkedThread: Thread) => {
    void cleanupEmptyThread(activeThreadId, forkedThread.id);
    setThreadsByProject((prev) => ({
      ...prev,
      [forkedThread.projectId]: [...(prev[forkedThread.projectId] ?? []), forkedThread],
    }));
    setActiveProjectId(forkedThread.projectId);
    setActiveThreadId(forkedThread.id);
    applyThreadModel(forkedThread);
  };

  const handleOpenFile = useCallback((path: string) => {
    setRightOpen(true);
    setOpenFileRequest({ path, nonce: Date.now() });
  }, []);

  const handleStreamingChange = useCallback((threadId: string, isStreaming: boolean) => {
    if (isStreaming) {
      streamingThreadsRef.current.add(threadId);
    } else {
      streamingThreadsRef.current.delete(threadId);
    }
  }, []);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
  const activeThreads = activeProjectId ? threadsByProject[activeProjectId] ?? [] : [];
  const activeThread = activeThreads.find((t) => t.id === activeThreadId) ?? null;

  return (
    <div className="app-shell">
      {leftOpen && (
        <>
          <aside className="pane-left" style={{ width: leftWidth }}>
            <LeftSidebar
              projects={projects}
              threadsByProject={threadsByProject}
              activeProjectId={activeProjectId}
              activeThreadId={activeThreadId}
              onGoHome={handleGoHome}
              onSelectThread={handleSelectThread}
              onOpenFolderPicker={() => setShowFolderPicker(true)}
              onDeleteProject={handleDeleteProject}
              onCreateThread={(pid) => handleCreateThread(pid, selectedProvider).then(() => undefined)}
              onRenameThread={handleRenameThread}
              onTogglePinThread={handleTogglePinThread}
              onToggleArchiveThread={handleToggleArchiveThread}
              onForkThreadFromSidebar={handleForkThreadFromSidebar}
              onDeleteThread={handleDeleteThread}
              onOpenSettings={() => {
                setSettingsInitialTab('general');
                setShowSettingsModal(true);
              }}
            />
          </aside>

          <div
            className="pane-resizer"
            onMouseDown={() => {
              draggingRef.current = 'left';
              document.body.style.cursor = 'col-resize';
            }}
          />
        </>
      )}

      <main className="pane-center" style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <ChatPane
            project={activeProject}
            projects={projects}
            thread={activeThread}
            selectedProvider={selectedProvider}
            selectedModel={selectedModel}
            permissionMode={permissionMode}
            onProviderChange={setSelectedProvider}
            onModelChange={setSelectedModel}
            onModelSelect={handleComposerModelSelect}
            onPermissionModeChange={handlePermissionModeChange}
            onSelectProject={(id) => void handleSelectProject(id)}
            leftOpen={leftOpen}
            rightOpen={rightOpen}
            onToggleLeft={() => setLeftOpen((v) => !v)}
            onToggleRight={() => setRightOpen((v) => !v)}
            onOpenFolderPicker={() => setShowFolderPicker(true)}
            onEnsureThread={handleEnsureThread}
            onForkCreated={handleForkCreated}
            onOpenFile={handleOpenFile}
            onOpenUsage={() => setShowUsageModal(true)}
            onOpenSettings={(tab) => {
              setSettingsInitialTab(tab ?? 'general');
              setShowSettingsModal(true);
            }}
            onNewChat={() => {
              if (activeProjectId) {
                void handleCreateThread(activeProjectId, selectedProvider, selectedModel);
              } else {
                setShowFolderPicker(true);
              }
            }}
            onStreamingChange={handleStreamingChange}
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
          onOpenUsage={() => setShowUsageModal(true)}
        />
      </main>

      <div
        className="pane-resizer"
        style={{ display: rightOpen ? undefined : 'none' }}
        onMouseDown={() => {
          draggingRef.current = 'right';
          document.body.style.cursor = 'col-resize';
        }}
      />

      <section
        className="pane-right"
        style={{ width: rightWidth, display: rightOpen ? undefined : 'none' }}
      >
        <RightPanel
          projectPath={activeThread?.worktreePath || activeProject?.path || null}
          openFileRequest={openFileRequest}
        />
      </section>

      {showFolderPicker && (
        <FolderPickerModal
          initialPath={activeProject?.path ?? null}
          onSelectFolder={handleOpenFolder}
          onClose={() => setShowFolderPicker(false)}
        />
      )}

      {showSettingsModal && (
        <SettingsModal
          projectPath={activeThread?.worktreePath || activeProject?.path || null}
          initialTab={settingsInitialTab}
          onClose={() => setShowSettingsModal(false)}
        />
      )}

      {showUsageModal && (
        <UsageModal
          initialProvider={selectedProvider}
          onClose={() => setShowUsageModal(false)}
        />
      )}
    </div>
  );
}
