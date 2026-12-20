import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FileCode,
  FileText,
  FolderTree,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Terminal as TerminalIcon,
  TerminalSquare,
  X,
} from 'lucide-react';
import { FileTree } from './FileTree';
import { MarkdownPreview } from './MarkdownPreview';
import { PdfViewer } from './PdfViewer';
import { TerminalTab } from './TerminalTab';
import { VimEditor } from './VimEditor';

export interface RightPanelProps {
  projectPath: string | null;
  openFileRequest: { path: string; nonce: number } | null;
  fsRefreshNonce?: number;
}

type TabKind = 'editor' | 'markdown' | 'pdf' | 'terminal';

interface RightTab {
  id: string;
  kind: TabKind;
  title: string;
  filePath?: string;
  dirty?: boolean;
}

function normalizeRelativePath(rawPath: string, projectPath: string | null): string {
  const cleanRaw = rawPath.replace(/\\/g, '/');
  if (projectPath) {
    const cleanRoot = projectPath.replace(/\\/g, '/').replace(/\/+$/, '');
    if (cleanRaw.toLowerCase().startsWith(`${cleanRoot.toLowerCase()}/`)) {
      return cleanRaw.slice(cleanRoot.length + 1);
    }
  }
  return cleanRaw.replace(/^\.\//, '').replace(/^\/+/, '');
}

function getTabKindForPath(filePath: string): Exclude<TabKind, 'terminal'> {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'markdown';
  if (lower.endsWith('.pdf')) return 'pdf';
  return 'editor';
}

function getBasename(filePath: string): string {
  const parts = filePath.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || filePath;
}

function renderTabIcon(kind: TabKind) {
  switch (kind) {
    case 'markdown':
      return <FileText size={13} style={{ flexShrink: 0, color: '#60a5fa' }} />;
    case 'pdf':
      return <FileText size={13} style={{ flexShrink: 0, color: '#f85149' }} />;
    case 'terminal':
      return <TerminalIcon size={13} style={{ flexShrink: 0, color: '#3fb950' }} />;
    case 'editor':
    default:
      return <FileCode size={13} style={{ flexShrink: 0, color: '#a78bfa' }} />;
  }
}

export const RightPanel: React.FC<RightPanelProps> = ({
  projectPath,
  openFileRequest,
  fsRefreshNonce,
}) => {
  const [tabs, setTabs] = useState<RightTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [showFileTree, setShowFileTree] = useState<boolean>(true);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const tabStripRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const terminalCounterRef = useRef(0);
  const lastHandledNonceRef = useRef<number | null>(null);
  const prevProjectPathRef = useRef<string | null>(projectPath);

  const updateTabScrollState = useCallback(() => {
    const el = tabStripRef.current;
    if (!el) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    updateTabScrollState();
  }, [tabs, updateTabScrollState]);

  useEffect(() => {
    const el = tabStripRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => updateTabScrollState());
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateTabScrollState]);

  useEffect(() => {
    if (!activeTabId) return;
    const el = tabRefs.current.get(activeTabId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
  }, [activeTabId, tabs.length]);

  useEffect(() => {
    if (prevProjectPathRef.current !== projectPath) {
      prevProjectPathRef.current = projectPath;
      setTabs((prev) => prev.filter((t) => t.kind === 'terminal'));
      setActiveTabId((prevActive) => {
        const stillExists = tabs.some((t) => t.id === prevActive && t.kind === 'terminal');
        return stillExists ? prevActive : null;
      });
    }
  }, [projectPath, tabs]);

  const openFileTab = useCallback(
    (rawPath: string) => {
      if (!projectPath) return;
      const relPath = normalizeRelativePath(rawPath, projectPath);
      if (!relPath) return;

      const kind = getTabKindForPath(relPath);
      const tabId = `file:${relPath}`;

      setTabs((prev) => {
        const existing = prev.find((t) => t.id === tabId);
        if (existing) return prev;
        return [
          ...prev,
          {
            id: tabId,
            kind,
            title: getBasename(relPath),
            filePath: relPath,
            dirty: false,
          },
        ];
      });
      setActiveTabId(tabId);
    },
    [projectPath]
  );

  useEffect(() => {
    if (!openFileRequest) return;
    if (lastHandledNonceRef.current === openFileRequest.nonce) return;
    lastHandledNonceRef.current = openFileRequest.nonce;
    openFileTab(openFileRequest.path);
  }, [openFileRequest, openFileTab]);

  const openTerminalTab = useCallback(() => {
    terminalCounterRef.current += 1;
    const count = terminalCounterRef.current;
    const id = `term:${count}`;
    setTabs((prev) => [
      ...prev,
      {
        id,
        kind: 'terminal',
        title: count === 1 ? 'Terminal' : `Terminal ${count}`,
      },
    ]);
    setActiveTabId(id);
  }, []);

  const closeTab = useCallback(
    (tabId: string, e: React.MouseEvent) => {
      e.stopPropagation();
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tabId);
        if (idx === -1) return prev;
        const next = prev.filter((t) => t.id !== tabId);
        if (activeTabId === tabId) {
          const fallback = next[idx] ?? next[idx - 1] ?? null;
          setActiveTabId(fallback ? fallback.id : null);
        }
        return next;
      });
    },
    [activeTabId]
  );

  const setTabDirty = useCallback((tabId: string, dirty: boolean) => {
    setTabs((prev) =>
      prev.map((t) => (t.id === tabId && t.dirty !== dirty ? { ...t, dirty } : t))
    );
  }, []);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        width: '100%',
        minWidth: 0,
        minHeight: 0,
        background: 'var(--bg-panel, #0d1117)',
        color: 'var(--text, #e6edf3)',
        borderLeft: '1px solid var(--border, #30363d)',
      }}
    >
      {/* Top tab bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          height: 36,
          background: 'var(--bg-elevated, #161b22)',
          borderBottom: '1px solid var(--border, #30363d)',
          padding: '0 6px',
          gap: 4,
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          onClick={() => setShowFileTree((v) => !v)}
          title={showFileTree ? 'Hide file tree' : 'Show file tree'}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '5px 7px',
            borderRadius: 5,
            border: '1px solid transparent',
            background: showFileTree ? 'var(--bg-panel, #0d1117)' : 'transparent',
            color: showFileTree ? 'var(--text, #e6edf3)' : 'var(--text-muted, #8b949e)',
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          {showFileTree ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
        </button>

        {/* Scrollable tab strip with overflow scroll buttons */}
        {canScrollLeft && (
          <button
            type="button"
            onClick={() => tabStripRef.current?.scrollBy({ left: -140, behavior: 'smooth' })}
            title="Scroll tabs left"
            aria-label="Scroll tabs left"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '4px 3px',
              borderRadius: 4,
              border: 'none',
              background: 'transparent',
              color: 'var(--text-muted, #8b949e)',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <ChevronLeft size={14} />
          </button>
        )}
        <div
          ref={tabStripRef}
          className="rp-tab-strip"
          onScroll={updateTabScrollState}
          style={{
            display: 'flex',
            alignItems: 'center',
            flex: 1,
            minWidth: 0,
            overflowX: 'auto',
            scrollbarWidth: 'none',
            gap: 2,
            height: '100%',
          }}
        >
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                ref={(el) => {
                  if (el) {
                    tabRefs.current.set(tab.id, el);
                  } else {
                    tabRefs.current.delete(tab.id);
                  }
                }}
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTabId(tab.id)}
                title={tab.filePath || tab.title}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  height: 28,
                  padding: '0 8px',
                  borderRadius: 5,
                  cursor: 'pointer',
                  fontSize: 12,
                  maxWidth: 180,
                  flexShrink: 0,
                  background: isActive ? 'var(--bg-panel, #0d1117)' : 'transparent',
                  color: isActive ? 'var(--text, #e6edf3)' : 'var(--text-muted, #8b949e)',
                  border: isActive
                    ? '1px solid var(--border, #30363d)'
                    : '1px solid transparent',
                }}
              >
                {renderTabIcon(tab.kind)}
                <span
                  style={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {tab.title}
                </span>
                {tab.dirty && (
                  <span
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: '50%',
                      background: '#e3b341',
                      flexShrink: 0,
                    }}
                    title="Unsaved changes"
                  />
                )}
                <button
                  type="button"
                  onClick={(e) => closeTab(tab.id, e)}
                  title="Close tab"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: 2,
                    border: 'none',
                    borderRadius: 3,
                    background: 'transparent',
                    color: 'var(--text-muted, #8b949e)',
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
        </div>
        {canScrollRight && (
          <button
            type="button"
            onClick={() => tabStripRef.current?.scrollBy({ left: 140, behavior: 'smooth' })}
            title="Scroll tabs right"
            aria-label="Scroll tabs right"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '4px 3px',
              borderRadius: 4,
              border: 'none',
              background: 'transparent',
              color: 'var(--text-muted, #8b949e)',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <ChevronRight size={14} />
          </button>
        )}

        <button
          type="button"
          onClick={openTerminalTab}
          title="New Terminal"
          aria-label="New Terminal"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '5px 7px',
            borderRadius: 5,
            border: '1px solid var(--border, #30363d)',
            background: 'var(--bg-panel, #0d1117)',
            color: 'var(--text, #e6edf3)',
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          <TerminalSquare size={15} />
        </button>
      </div>

      {/* Main body: collapsible FileTree strip + active tab content */}
      <div style={{ display: 'flex', flex: 1, minHeight: 0, minWidth: 0 }}>
        {showFileTree && (
          <div style={{ width: 185, minWidth: 150, maxWidth: 240, height: '100%', flexShrink: 0 }}>
            <FileTree
              projectPath={projectPath}
              activeFilePath={activeTab?.filePath ?? null}
              onSelectFile={openFileTab}
              refreshNonce={fsRefreshNonce}
            />
          </div>
        )}

        <div style={{ flex: 1, minWidth: 0, minHeight: 0, position: 'relative' }}>
          {tabs.length === 0 ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                height: '100%',
                gap: 10,
                padding: 24,
                color: 'var(--text-muted, #8b949e)',
                fontSize: 13,
                textAlign: 'center',
              }}
            >
              <FolderTree size={28} style={{ opacity: 0.45 }} />
              <div>Select a file from the tree or open a terminal.</div>
              <button
                type="button"
                onClick={openTerminalTab}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 12px',
                  borderRadius: 6,
                  border: '1px solid var(--border, #30363d)',
                  background: 'var(--bg-elevated, #161b22)',
                  color: 'var(--text, #e6edf3)',
                  fontSize: 12,
                  cursor: 'pointer',
                }}
              >
                <Plus size={13} />
                Open Terminal
              </button>
            </div>
          ) : (
            tabs.map((tab) => {
              const isActive = tab.id === activeTabId;
              return (
                <div
                  key={tab.id}
                  style={{
                    display: isActive ? 'flex' : 'none',
                    flexDirection: 'column',
                    height: '100%',
                    width: '100%',
                    minHeight: 0,
                    minWidth: 0,
                  }}
                >
                  {tab.kind === 'terminal' && (
                    <TerminalTab projectPath={projectPath} isActive={isActive} />
                  )}
                  {tab.kind === 'editor' && projectPath && tab.filePath && (
                    <VimEditor
                      projectPath={projectPath}
                      filePath={tab.filePath}
                      onDirtyChange={(dirty) => setTabDirty(tab.id, dirty)}
                    />
                  )}
                  {tab.kind === 'markdown' && projectPath && tab.filePath && (
                    <MarkdownPreview
                      projectPath={projectPath}
                      filePath={tab.filePath}
                      onDirtyChange={(dirty) => setTabDirty(tab.id, dirty)}
                    />
                  )}
                  {tab.kind === 'pdf' && projectPath && tab.filePath && (
                    <PdfViewer projectPath={projectPath} filePath={tab.filePath} />
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
