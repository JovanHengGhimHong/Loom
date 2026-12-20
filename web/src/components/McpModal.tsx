import { useCallback, useEffect, useState } from 'react';
import { Play, Plug, Plus, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { McpServerConfig, McpTestResult, MergedMcpResponse } from '../types';
import { serializeArgs, tokenizeArgs } from '../utils/shellArgs';

interface McpModalProps {
  projectPath?: string | null;
  onClose: () => void;
}

type ScopeTab = 'global' | 'project' | 'merged';

export function McpModal({ projectPath, onClose }: McpModalProps) {
  const [scope, setScope] = useState<ScopeTab>('global');
  const [data, setData] = useState<MergedMcpResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, McpTestResult>>({});
  const [testingName, setTestingName] = useState<string | null>(null);

  // Add/Edit form state
  const [showForm, setShowForm] = useState(false);
  const [srvName, setSrvName] = useState('');
  const [transport, setTransport] = useState<'stdio' | 'http'>('stdio');
  const [command, setCommand] = useState('');
  const [argsText, setArgsText] = useState('');
  const [envText, setEnvText] = useState('');
  const [url, setUrl] = useState('');
  const [headersText, setHeadersText] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getMcpConfig(projectPath ?? undefined);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load MCP config');
    } finally {
      setLoading(false);
    }
  }, [projectPath]);

  useEffect(() => {
    void load();
  }, [load]);

  const currentServers: Record<string, McpServerConfig> = data
    ? scope === 'global'
      ? data.global.mcpServers
      : scope === 'project'
        ? data.project.mcpServers
        : data.merged.mcpServers
    : {};

  const parseKeyValueLines = (raw: string): Record<string, string> | undefined => {
    const out: Record<string, string> = {};
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf('=');
      if (eq > 0) {
        out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
      }
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  const persistScope = async (
    nextServers: Record<string, McpServerConfig>,
  ): Promise<boolean> => {
    if (scope === 'merged') return false;
    setSaving(true);
    setError(null);
    try {
      const updated = await api.saveMcpConfig({
        scope,
        projectPath: projectPath ?? undefined,
        mcpServers: nextServers,
      });
      setData(updated);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save MCP config');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = (name: string) => {
    if (scope === 'merged') return;
    const existing = currentServers[name];
    if (!existing) return;
    void persistScope({
      ...currentServers,
      [name]: { ...existing, enabled: existing.enabled === false },
    });
  };

  const handleDelete = (name: string) => {
    if (scope === 'merged') return;
    const next = { ...currentServers };
    delete next[name];
    void persistScope(next);
  };

  const handleEdit = (name: string, srv: McpServerConfig) => {
    setSrvName(name);
    setTransport(srv.transport);
    setCommand(srv.command ?? '');
    setArgsText(serializeArgs(srv.args));
    setEnvText(
      srv.env
        ? Object.entries(srv.env)
            .map(([k, v]) => `${k}=${v}`)
            .join('\n')
        : '',
    );
    setUrl(srv.url ?? '');
    setHeadersText(
      srv.headers
        ? Object.entries(srv.headers)
            .map(([k, v]) => `${k}=${v}`)
            .join('\n')
        : '',
    );
    setShowForm(true);
  };

  const handleSaveServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (scope === 'merged') return;
    const name = srvName.trim();
    if (!name) {
      setError('Server name is required.');
      return;
    }

    const existing = currentServers[name];
    const preservedEnabled = existing ? existing.enabled !== false : true;

    const server: McpServerConfig =
      transport === 'stdio'
        ? {
            transport: 'stdio',
            command: command.trim(),
            args: tokenizeArgs(argsText),
            env: parseKeyValueLines(envText),
            enabled: preservedEnabled,
          }
        : {
            transport: 'http',
            url: url.trim(),
            headers: parseKeyValueLines(headersText),
            enabled: preservedEnabled,
          };

    const ok = await persistScope({
      ...currentServers,
      [name]: server,
    });
    if (ok) {
      setSrvName('');
      setCommand('');
      setArgsText('');
      setEnvText('');
      setUrl('');
      setHeadersText('');
      setShowForm(false);
    }
  };

  const handleTest = async (name: string, server: McpServerConfig) => {
    setTestingName(name);
    try {
      const res = await api.testMcpServer({ name, server });
      setTestResults((prev) => ({ ...prev, [name]: res }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [name]: {
          ok: false,
          error: err instanceof Error ? err.message : 'Test failed',
        },
      }));
    } finally {
      setTestingName(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 620, maxHeight: '88vh', overflowY: 'auto' }}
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
            <Plug size={16} style={{ color: 'var(--accent)' }} />
            <h3 className="modal-title" style={{ margin: 0 }}>
              MCP Servers
            </h3>
          </div>
          <button className="icon-btn" onClick={onClose} title="Close">
            <X size={15} />
          </button>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12, gap: 8 }}>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className={`btn ${scope === 'global' ? 'primary' : ''}`}
              onClick={() => {
                setScope('global');
                setShowForm(false);
              }}
            >
              Global
            </button>
            <button
              className={`btn ${scope === 'project' ? 'primary' : ''}`}
              disabled={!projectPath}
              onClick={() => {
                setScope('project');
                setShowForm(false);
              }}
              title={projectPath ? `Overrides for ${projectPath}` : 'Select a project first'}
            >
              Project Override
            </button>
            <button
              className={`btn ${scope === 'merged' ? 'primary' : ''}`}
              onClick={() => {
                setScope('merged');
                setShowForm(false);
              }}
            >
              Merged Effective
            </button>
          </div>

          {scope !== 'merged' && (
            <button
              className="btn primary"
              onClick={() => {
                setSrvName('');
                setShowForm((v) => !v);
              }}
            >
              <Plus size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} />
              Add Server
            </button>
          )}
        </div>

        {error && <div className="composer-error">{error}</div>}

        {showForm && scope !== 'merged' && (
          <form onSubmit={handleSaveServer} className="settings-group" style={{ marginBottom: 12 }}>
            <div className="form-field">
              <label className="form-label">Server Name</label>
              <input
                className="form-input mono"
                placeholder="filesystem"
                value={srvName}
                onChange={(e) => setSrvName(e.target.value)}
                required
              />
            </div>

            <div className="form-field">
              <label className="form-label">Transport</label>
              <select
                className="form-input"
                value={transport}
                onChange={(e) => setTransport(e.target.value as 'stdio' | 'http')}
              >
                <option value="stdio">stdio (local process)</option>
                <option value="http">http (Streamable HTTP / SSE)</option>
              </select>
            </div>

            {transport === 'stdio' ? (
              <>
                <div className="form-field">
                  <label className="form-label">Command</label>
                  <input
                    className="form-input mono"
                    placeholder="npx"
                    value={command}
                    onChange={(e) => setCommand(e.target.value)}
                    required
                  />
                </div>
                <div className="form-field">
                  <label className="form-label">Args (space-separated)</label>
                  <input
                    className="form-input mono"
                    placeholder="-y @modelcontextprotocol/server-filesystem ."
                    value={argsText}
                    onChange={(e) => setArgsText(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label className="form-label">Env (KEY=VALUE per line, optional)</label>
                  <textarea
                    className="form-input mono"
                    rows={2}
                    placeholder="API_KEY=..."
                    value={envText}
                    onChange={(e) => setEnvText(e.target.value)}
                  />
                </div>
              </>
            ) : (
              <>
                <div className="form-field">
                  <label className="form-label">Server URL</label>
                  <input
                    className="form-input mono"
                    placeholder="http://localhost:8080/mcp"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    required
                  />
                </div>
                <div className="form-field">
                  <label className="form-label">Headers (KEY=VALUE per line, optional)</label>
                  <textarea
                    className="form-input mono"
                    rows={2}
                    placeholder="Authorization=Bearer ..."
                    value={headersText}
                    onChange={(e) => setHeadersText(e.target.value)}
                  />
                </div>
              </>
            )}

            <div className="modal-footer">
              <button type="button" className="btn" onClick={() => setShowForm(false)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={saving}>
                {saving ? 'Saving...' : 'Save Server'}
              </button>
            </div>
          </form>
        )}

        {loading ? (
          <div style={{ color: 'var(--text-muted)', padding: '12px 0' }}>
            Loading MCP servers...
          </div>
        ) : Object.keys(currentServers).length === 0 ? (
          <div style={{ color: 'var(--text-dim)', padding: '16px 0', textAlign: 'center' }}>
            No MCP servers configured in this scope.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {Object.entries(currentServers).map(([name, srv]) => {
              const testRes = testResults[name];
              const isEnabled = srv.enabled !== false;
              return (
                <div key={name} className="settings-group" style={{ marginTop: 0 }}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>
                          {name}
                        </span>
                        <span className="tool-status ok">{srv.transport}</span>
                        {!isEnabled && <span className="tool-status err">disabled</span>}
                      </div>
                      <div
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: 11,
                          color: 'var(--text-muted)',
                          marginTop: 2,
                        }}
                      >
                        {srv.transport === 'stdio'
                          ? `${srv.command ?? ''} ${(srv.args ?? []).join(' ')}`
                          : srv.url}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                      <button
                        className="btn"
                        disabled={testingName === name}
                        onClick={() => void handleTest(name, srv)}
                        title="Test connection & list tools"
                      >
                        <Play size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                        {testingName === name ? 'Testing...' : 'Test'}
                      </button>
                      {scope !== 'merged' && (
                        <>
                          <button
                            className="btn"
                            onClick={() => handleToggleEnabled(name)}
                            disabled={saving}
                          >
                            {isEnabled ? 'Disable' : 'Enable'}
                          </button>
                          <button className="btn" onClick={() => handleEdit(name, srv)}>
                            Edit
                          </button>
                          <button
                            className="icon-btn"
                            onClick={() => handleDelete(name)}
                            title="Delete"
                          >
                            <Trash2 size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {testRes && (
                    <div style={{ marginTop: 8 }}>
                      {testRes.ok ? (
                        <div className="composer-success">
                          Connected — discovered {testRes.tools?.length ?? 0} tool(s):{' '}
                          <span style={{ fontFamily: 'var(--font-mono)' }}>
                            {(testRes.tools ?? []).map((t) => t.name).join(', ') || '(none)'}
                          </span>
                        </div>
                      ) : (
                        <div className="composer-error" style={{ marginBottom: 0 }}>
                          {testRes.error}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
