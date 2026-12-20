import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  File,
  FileCode,
  FileText,
  Folder,
  FolderOpen,
  RefreshCw,
} from 'lucide-react';

export interface FsNode {
  name: string;
  path: string;
  isDir: boolean;
  children?: FsNode[];
}

export interface FileTreeProps {
  projectPath: string | null;
  activeFilePath: string | null;
  onSelectFile: (relPath: string) => void;
  refreshNonce?: number;
}

interface TreeNodeProps {
  node: FsNode;
  depth: number;
  projectPath: string;
  activeFilePath: string | null;
  expandedDirs: Record<string, FsNode[]>;
  loadingDirs: Record<string, boolean>;
  onToggleDir: (relPath: string) => void;
  onSelectFile: (relPath: string) => void;
}

function getFileIcon(name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.txt')) {
    return <FileText size={14} style={{ flexShrink: 0, color: '#60a5fa' }} />;
  }
  if (
    lower.endsWith('.ts') ||
    lower.endsWith('.tsx') ||
    lower.endsWith('.js') ||
    lower.endsWith('.jsx') ||
    lower.endsWith('.py') ||
    lower.endsWith('.json') ||
    lower.endsWith('.css') ||
    lower.endsWith('.html')
  ) {
    return <FileCode size={14} style={{ flexShrink: 0, color: '#a78bfa' }} />;
  }
  return <File size={14} style={{ flexShrink: 0, color: 'var(--text-muted, #8b949e)' }} />;
}

const TreeNodeRow: React.FC<TreeNodeProps> = ({
  node,
  depth,
  projectPath,
  activeFilePath,
  expandedDirs,
  loadingDirs,
  onToggleDir,
  onSelectFile,
}) => {
  const isExpanded = Boolean(expandedDirs[node.path]);
  const isLoading = Boolean(loadingDirs[node.path]);
  const isActive = !node.isDir && activeFilePath === node.path;
  const children = expandedDirs[node.path] ?? node.children ?? [];

  return (
    <div>
      <button
        type="button"
        onClick={() => (node.isDir ? onToggleDir(node.path) : onSelectFile(node.path))}
        title={node.path}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 5,
          width: '100%',
          padding: `4px 8px 4px ${8 + depth * 12}px`,
          border: 'none',
          background: isActive ? 'var(--bg-elevated, #21262d)' : 'transparent',
          color: isActive ? 'var(--text, #e6edf3)' : 'var(--text-muted, #8b949e)',
          fontSize: 12,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
          textAlign: 'left',
          cursor: 'pointer',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          borderLeft: isActive ? '2px solid var(--accent, #58a6ff)' : '2px solid transparent',
        }}
      >
        {node.isDir ? (
          <>
            {isExpanded ? (
              <ChevronDown size={12} style={{ flexShrink: 0 }} />
            ) : (
              <ChevronRight size={12} style={{ flexShrink: 0 }} />
            )}
            {isExpanded ? (
              <FolderOpen size={14} style={{ flexShrink: 0, color: '#e3b341' }} />
            ) : (
              <Folder size={14} style={{ flexShrink: 0, color: '#e3b341' }} />
            )}
          </>
        ) : (
          <>
            <span style={{ width: 12, flexShrink: 0 }} />
            {getFileIcon(node.name)}
          </>
        )}
        <span
          style={{
            flex: 1,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            color: isActive ? 'var(--text, #e6edf3)' : 'inherit',
          }}
        >
          {node.name}
        </span>
      </button>

      {node.isDir && isExpanded && (
        <div>
          {isLoading && children.length === 0 ? (
            <div
              style={{
                padding: `3px 8px 3px ${24 + depth * 12}px`,
                fontSize: 11,
                color: 'var(--text-muted, #8b949e)',
              }}
            >
              Loading...
            </div>
          ) : children.length === 0 ? (
            <div
              style={{
                padding: `3px 8px 3px ${24 + depth * 12}px`,
                fontSize: 11,
                color: 'var(--text-muted, #8b949e)',
                fontStyle: 'italic',
              }}
            >
              Empty
            </div>
          ) : (
            children.map((child) => (
              <TreeNodeRow
                key={child.path}
                node={child}
                depth={depth + 1}
                projectPath={projectPath}
                activeFilePath={activeFilePath}
                expandedDirs={expandedDirs}
                loadingDirs={loadingDirs}
                onToggleDir={onToggleDir}
                onSelectFile={onSelectFile}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
};

async function fetchTreeNodes(root: string, relPath: string): Promise<FsNode[]> {
  const params = new URLSearchParams({ root, path: relPath });
  const res = await fetch(`/api/fs/tree?${params.toString()}`);
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(text || `HTTP ${res.status}`);
  }
  const data = (await res.json()) as FsNode[] | { nodes?: FsNode[]; items?: FsNode[] };
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.nodes)) return data.nodes;
  if (Array.isArray(data.items)) return data.items;
  return [];
}

export const FileTree: React.FC<FileTreeProps> = ({
  projectPath,
  activeFilePath,
  onSelectFile,
  refreshNonce = 0,
}) => {
  const [rootNodes, setRootNodes] = useState<FsNode[]>([]);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, FsNode[]>>({});
  const [loadingDirs, setLoadingDirs] = useState<Record<string, boolean>>({});
  const [loadingRoot, setLoadingRoot] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadRoot = useCallback(async () => {
    if (!projectPath) {
      setRootNodes([]);
      setExpandedDirs({});
      setError(null);
      return;
    }
    setLoadingRoot(true);
    setError(null);
    try {
      const nodes = await fetchTreeNodes(projectPath, '');
      setRootNodes(nodes);
      setExpandedDirs({});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load file tree');
    } finally {
      setLoadingRoot(false);
    }
  }, [projectPath]);

  useEffect(() => {
    void loadRoot();
  }, [loadRoot, refreshNonce]);

  const handleToggleDir = useCallback(
    async (relPath: string) => {
      if (!projectPath) return;
      if (expandedDirs[relPath]) {
        setExpandedDirs((prev) => {
          const next = { ...prev };
          delete next[relPath];
          return next;
        });
        return;
      }

      setLoadingDirs((prev) => ({ ...prev, [relPath]: true }));
      try {
        const children = await fetchTreeNodes(projectPath, relPath);
        setExpandedDirs((prev) => ({ ...prev, [relPath]: children }));
      } catch (err) {
        setError(err instanceof Error ? err.message : `Failed to expand ${relPath}`);
      } finally {
        setLoadingDirs((prev) => {
          const next = { ...prev };
          delete next[relPath];
          return next;
        });
      }
    },
    [expandedDirs, projectPath]
  );

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        background: 'var(--bg-panel, #0d1117)',
        borderRight: '1px solid var(--border, #30363d)',
        userSelect: 'none',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 10px',
          borderBottom: '1px solid var(--border, #30363d)',
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: '0.04em',
          textTransform: 'uppercase',
          color: 'var(--text-muted, #8b949e)',
        }}
      >
        <span>Files</span>
        <button
          type="button"
          onClick={() => void loadRoot()}
          disabled={!projectPath || loadingRoot}
          title="Refresh file tree"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'transparent',
            border: 'none',
            color: 'var(--text-muted, #8b949e)',
            cursor: projectPath ? 'pointer' : 'default',
            padding: 2,
            borderRadius: 4,
            opacity: projectPath ? 1 : 0.4,
          }}
        >
          <RefreshCw size={13} className={loadingRoot ? 'spin' : undefined} />
        </button>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', padding: '4px 0' }}>
        {!projectPath ? (
          <div
            style={{
              padding: 12,
              fontSize: 12,
              color: 'var(--text-muted, #8b949e)',
            }}
          >
            Select a project to browse files.
          </div>
        ) : error ? (
          <div style={{ padding: 10, fontSize: 12, color: '#f85149' }}>{error}</div>
        ) : loadingRoot && rootNodes.length === 0 ? (
          <div style={{ padding: 12, fontSize: 12, color: 'var(--text-muted, #8b949e)' }}>
            Loading files...
          </div>
        ) : rootNodes.length === 0 ? (
          <div style={{ padding: 12, fontSize: 12, color: 'var(--text-muted, #8b949e)' }}>
            No files found.
          </div>
        ) : (
          rootNodes.map((node) => (
            <TreeNodeRow
              key={node.path}
              node={node}
              depth={0}
              projectPath={projectPath}
              activeFilePath={activeFilePath}
              expandedDirs={expandedDirs}
              loadingDirs={loadingDirs}
              onToggleDir={(p) => void handleToggleDir(p)}
              onSelectFile={onSelectFile}
            />
          ))
        )}
      </div>
    </div>
  );
};
