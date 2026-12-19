import { useCallback, useEffect, useState } from 'react';
import { ArrowUp, Folder, FolderOpen, Home, Monitor, X } from 'lucide-react';
import { api } from '../api';
import type { FolderBrowseResult } from '../types';

interface FolderPickerModalProps {
  initialPath?: string | null;
  onSelectFolder: (folderPath: string) => Promise<void>;
  onClose: () => void;
}

export function FolderPickerModal({
  initialPath,
  onSelectFolder,
  onClose,
}: FolderPickerModalProps) {
  const [browse, setBrowse] = useState<FolderBrowseResult | null>(null);
  const [pathInput, setPathInput] = useState(initialPath ?? '');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [pickingNative, setPickingNative] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDir = useCallback(async (dirPath?: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.browseFolders(dirPath);
      setBrowse(res);
      setPathInput(res.currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to browse directory');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDir(initialPath || undefined);
  }, [initialPath, loadDir]);

  const handleConfirm = async (targetPath: string) => {
    if (!targetPath.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSelectFolder(targetPath.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open folder');
    } finally {
      setSubmitting(false);
    }
  };

  const handleNativePick = async () => {
    setPickingNative(true);
    setError(null);
    try {
      const res = await api.pickNativeFolder();
      if (res.path) {
        await handleConfirm(res.path);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'System folder picker failed');
    } finally {
      setPickingNative(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 560, maxHeight: '84vh', display: 'flex', flexDirection: 'column' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FolderOpen size={16} style={{ color: 'var(--accent)' }} />
            <h3 className="modal-title" style={{ margin: 0 }}>
              Open Folder
            </h3>
          </div>
          <button className="icon-btn" onClick={onClose} title="Close">
            <X size={15} />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void loadDir(pathInput.trim() || undefined);
          }}
          style={{ display: 'flex', gap: 6, marginBottom: 10 }}
        >
          <button
            type="button"
            className="btn"
            disabled={!browse?.parentPath || loading}
            onClick={() => browse?.parentPath && void loadDir(browse.parentPath)}
            title="Parent folder"
          >
            <ArrowUp size={13} />
          </button>
          <button
            type="button"
            className="btn"
            disabled={!browse?.homePath || loading}
            onClick={() => browse?.homePath && void loadDir(browse.homePath)}
            title="Home folder"
          >
            <Home size={13} />
          </button>
          <input
            className="form-input mono"
            style={{ flex: 1 }}
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            placeholder="Enter folder path..."
          />
          <button
            type="button"
            className="btn"
            disabled={pickingNative}
            onClick={() => void handleNativePick()}
            title="Open native OS folder picker"
          >
            <Monitor size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />
            {pickingNative ? 'Picking...' : 'System Picker'}
          </button>
        </form>

        {error && <div className="composer-error">{error}</div>}

        <div className="folder-list">
          {loading ? (
            <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)' }}>
              Loading directories...
            </div>
          ) : !browse || browse.dirs.length === 0 ? (
            <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-dim)' }}>
              No subfolders in this directory.
            </div>
          ) : (
            browse.dirs.map((dir) => (
              <div
                key={dir.path}
                className="folder-item"
                onClick={() => void loadDir(dir.path)}
                title={dir.path}
              >
                <Folder size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                <span className="folder-item-name">{dir.name}</span>
              </div>
            ))
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            marginTop: 12,
            paddingTop: 10,
            borderTop: '1px solid var(--border)',
          }}
        >
          <span
            className="mono"
            style={{
              fontSize: 11,
              color: 'var(--text-muted)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={browse?.currentPath ?? pathInput}
          >
            {browse?.currentPath ?? pathInput}
          </span>
          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={loading || submitting || !(browse?.currentPath || pathInput.trim())}
              onClick={() => void handleConfirm(browse?.currentPath || pathInput)}
            >
              {submitting ? 'Opening...' : 'Open This Folder'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
