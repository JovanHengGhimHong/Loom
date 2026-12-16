import { useCallback, useEffect, useState } from 'react';
import { KeyRound, Mic, Monitor, Moon, Palette, Play, Plug, Plus, Settings, Sliders, Sun, Trash2, X } from 'lucide-react';
import { api } from '../api';
import { applyTheme, getStoredTheme, type ThemePreference } from '../theme';
import { FALLBACK_MODELS } from './ModelSelector';
import type {
  MaskedHarnessConfig,
  McpServerConfig,
  McpTestResult,
  MergedMcpResponse,
  ModelCatalog,
  ProviderName,
} from '../types';

type SettingsTab = 'general' | 'appearance' | 'keys' | 'voice' | 'mcp';
type McpScopeTab = 'global' | 'project' | 'merged';

interface SettingsModalProps {
  projectPath?: string | null;
  initialTab?: SettingsTab;
  onClose: () => void;
  onSaved?: (config: MaskedHarnessConfig) => void;
}

export function SettingsModal({
  projectPath,
  initialTab = 'general',
  onClose,
  onSaved,
}: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  // Config state
  const [defaultProvider, setDefaultProvider] = useState<ProviderName>('agy');
  const [claudeCliPath, setClaudeCliPath] = useState('');
  const [claudeModel, setClaudeModel] = useState('');
  const [claudeKey, setClaudeKey] = useState('');
  const [claudeKeyInfo, setClaudeKeyInfo] = useState<{ hasKey: boolean; last4?: string }>({
    hasKey: false,
  });

  const [agyCliPath, setAgyCliPath] = useState('');
  const [agyModel, setAgyModel] = useState('gemini-4-neon-medium');
  const [agyKey, setAgyKey] = useState('');
  const [agyKeyInfo, setAgyKeyInfo] = useState<{ hasKey: boolean; last4?: string }>({
    hasKey: false,
  });

  const [modelCatalog, setModelCatalog] = useState<ModelCatalog>(FALLBACK_MODELS);
  const [voiceEngine, setVoiceEngine] = useState<'web-speech' | 'gemini'>('web-speech');
  const [themePref, setThemePref] = useState<ThemePreference>(() => getStoredTheme());

  // MCP state
  const [mcpScope, setMcpScope] = useState<McpScopeTab>('global');
  const [mcpData, setMcpData] = useState<MergedMcpResponse | null>(null);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpSaving, setMcpSaving] = useState(false);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, McpTestResult>>({});
  const [testingName, setTestingName] = useState<string | null>(null);

  const [showMcpForm, setShowMcpForm] = useState(false);
  const [srvName, setSrvName] = useState('');
  const [transport, setTransport] = useState<'stdio' | 'http'>('stdio');
  const [command, setCommand] = useState('');
  const [argsText, setArgsText] = useState('');
  const [envText, setEnvText] = useState('');
  const [url, setUrl] = useState('');
  const [headersText, setHeadersText] = useState('');

  useEffect(() => {
    api
      .getModels()
      .then((catalog) => {
        if (catalog && Array.isArray(catalog.agy) && Array.isArray(catalog.claude)) {
          setModelCatalog(catalog);
        }
      })
      .catch(() => {
        // keep built-in fallback
      });

    api
      .getConfig()
      .then((cfg) => {
        setDefaultProvider(cfg.defaultProvider ?? 'agy');
        setClaudeCliPath(cfg.providers.claude.cliPath ?? '');
        setClaudeModel(cfg.providers.claude.defaultModel ?? '');
        setClaudeKeyInfo({
          hasKey: cfg.providers.claude.hasKey,
          last4: cfg.providers.claude.keyLast4,
        });
        setAgyCliPath(cfg.providers.agy.cliPath ?? '');
        setAgyModel(cfg.providers.agy.defaultModel ?? '');
        setAgyKeyInfo({
          hasKey: cfg.providers.agy.hasKey,
          last4: cfg.providers.agy.keyLast4,
        });
        setVoiceEngine(cfg.voice?.engine ?? 'web-speech');
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load settings');
      })
      .finally(() => setLoading(false));
  }, []);

  const loadMcp = useCallback(async () => {
    setMcpLoading(true);
    setMcpError(null);
    try {
      const res = await api.getMcpConfig(projectPath ?? undefined);
      setMcpData(res);
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : 'Failed to load MCP config');
    } finally {
      setMcpLoading(false);
    }
  }, [projectPath]);

  useEffect(() => {
    if (activeTab === 'mcp') {
      void loadMcp();
    }
  }, [activeTab, loadMcp]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedNotice(false);
    try {
      const updated = await api.updateConfig({
        defaultProvider,
        providers: {
          claude: {
            cliPath: claudeCliPath.trim() || undefined,
            defaultModel: claudeModel.trim() || undefined,
            ...(claudeKey.trim() ? { apiKey: claudeKey.trim() } : {}),
          },
          agy: {
            cliPath: agyCliPath.trim() || undefined,
            defaultModel: agyModel.trim() || undefined,
            ...(agyKey.trim() ? { apiKey: agyKey.trim() } : {}),
          },
        },
        voice: { engine: voiceEngine },
      });
      setClaudeKey('');
      setAgyKey('');
      setClaudeKeyInfo({
        hasKey: updated.providers.claude.hasKey,
        last4: updated.providers.claude.keyLast4,
      });
      setAgyKeyInfo({
        hasKey: updated.providers.agy.hasKey,
        last4: updated.providers.agy.keyLast4,
      });
      setSavedNotice(true);
      onSaved?.(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const currentServers: Record<string, McpServerConfig> = mcpData
    ? mcpScope === 'global'
      ? mcpData.global.mcpServers
      : mcpScope === 'project'
        ? mcpData.project.mcpServers
        : mcpData.merged.mcpServers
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

  const persistMcpScope = async (nextServers: Record<string, McpServerConfig>) => {
    if (mcpScope === 'merged') return;
    setMcpSaving(true);
    setMcpError(null);
    try {
      const updated = await api.saveMcpConfig({
        scope: mcpScope,
        projectPath: projectPath ?? undefined,
        mcpServers: nextServers,
      });
      setMcpData(updated);
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : 'Failed to save MCP config');
    } finally {
      setMcpSaving(false);
    }
  };

  const handleToggleMcpEnabled = (name: string) => {
    if (mcpScope === 'merged') return;
    const existing = currentServers[name];
    if (!existing) return;
    void persistMcpScope({
      ...currentServers,
      [name]: { ...existing, enabled: existing.enabled === false },
    });
  };

  const handleDeleteMcp = (name: string) => {
    if (mcpScope === 'merged') return;
    const next = { ...currentServers };
    delete next[name];
    void persistMcpScope(next);
  };

  const handleEditMcp = (name: string, srv: McpServerConfig) => {
    setSrvName(name);
    setTransport(srv.transport);
    setCommand(srv.command ?? '');
    setArgsText((srv.args ?? []).join(' '));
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
    setShowMcpForm(true);
  };

  const handleSaveMcpServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mcpScope === 'merged') return;
    const name = srvName.trim();
    if (!name) {
      setMcpError('Server name is required.');
      return;
    }

    const server: McpServerConfig =
      transport === 'stdio'
        ? {
            transport: 'stdio',
            command: command.trim(),
            args: argsText
              .split(/\s+/)
              .map((s) => s.trim())
              .filter(Boolean),
            env: parseKeyValueLines(envText),
            enabled: true,
          }
        : {
            transport: 'http',
            url: url.trim(),
            headers: parseKeyValueLines(headersText),
            enabled: true,
          };

    await persistMcpScope({
      ...currentServers,
      [name]: server,
    });
    setSrvName('');
    setCommand('');
    setArgsText('');
    setEnvText('');
    setUrl('');
    setHeadersText('');
    setShowMcpForm(false);
  };

  const handleTestMcp = async (name: string, server: McpServerConfig) => {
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
        style={{ width: 660, maxHeight: '88vh', display: 'flex', flexDirection: 'column' }}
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
            <Settings size={16} style={{ color: 'var(--accent)' }} />
            <h3 className="modal-title" style={{ margin: 0 }}>
              Settings
            </h3>
          </div>
          <button className="icon-btn" onClick={onClose} title="Close" aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <div className="settings-tabs">
          <button
            type="button"
            className={`settings-tab ${activeTab === 'general' ? 'active' : ''}`}
            onClick={() => setActiveTab('general')}
          >
            <Sliders size={13} />
            <span>General &amp; Models</span>
          </button>
          <button
            type="button"
            className={`settings-tab ${activeTab === 'appearance' ? 'active' : ''}`}
            onClick={() => setActiveTab('appearance')}
          >
            <Palette size={13} />
            <span>Appearance</span>
          </button>
          <button
            type="button"
            className={`settings-tab ${activeTab === 'keys' ? 'active' : ''}`}
            onClick={() => setActiveTab('keys')}
          >
            <KeyRound size={13} />
            <span>API Keys</span>
          </button>
          <button
            type="button"
            className={`settings-tab ${activeTab === 'voice' ? 'active' : ''}`}
            onClick={() => setActiveTab('voice')}
          >
            <Mic size={13} />
            <span>Voice</span>
          </button>
          <button
            type="button"
            className={`settings-tab ${activeTab === 'mcp' ? 'active' : ''}`}
            onClick={() => setActiveTab('mcp')}
          >
            <Plug size={13} />
            <span>MCP Servers</span>
          </button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', paddingRight: 2 }}>
          {activeTab === 'appearance' ? (
            <div>
              <div className="settings-group" style={{ marginTop: 0 }}>
                <div className="tool-section-label">Theme</div>
                <p style={{ margin: '0 0 12px 0', fontSize: 12, color: 'var(--text-muted)' }}>
                  Choose how Agentic Harness looks. Changes apply immediately.
                </p>
                <div className="theme-cards-grid">
                  {(
                    [
                      { id: 'light', label: 'Light', desc: 'Warm daylight canvas', icon: Sun },
                      { id: 'dark', label: 'Dark', desc: 'Charcoal IDE canvas', icon: Moon },
                      { id: 'system', label: 'System', desc: 'Match OS setting', icon: Monitor },
                    ] as const
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const isActive = themePref === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`theme-card ${isActive ? 'active' : ''}`}
                        onClick={() => {
                          setThemePref(opt.id);
                          applyTheme(opt.id);
                        }}
                      >
                        <Icon size={18} style={{ color: isActive ? 'var(--accent)' : 'var(--text-muted)' }} />
                        <div style={{ fontWeight: 600, fontSize: 12.5 }}>{opt.label}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={onClose}>
                  Close
                </button>
              </div>
            </div>
          ) : activeTab === 'mcp' ? (
            <div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  marginBottom: 12,
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className={`btn ${mcpScope === 'global' ? 'primary' : ''}`}
                    onClick={() => {
                      setMcpScope('global');
                      setShowMcpForm(false);
                    }}
                  >
                    Global
                  </button>
                  <button
                    type="button"
                    className={`btn ${mcpScope === 'project' ? 'primary' : ''}`}
                    disabled={!projectPath}
                    onClick={() => {
                      setMcpScope('project');
                      setShowMcpForm(false);
                    }}
                    title={projectPath ? `Overrides for ${projectPath}` : 'Open a folder first'}
                  >
                    Project Override
                  </button>
                  <button
                    type="button"
                    className={`btn ${mcpScope === 'merged' ? 'primary' : ''}`}
                    onClick={() => {
                      setMcpScope('merged');
                      setShowMcpForm(false);
                    }}
                  >
                    Merged Effective
                  </button>
                </div>

                {mcpScope !== 'merged' && (
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => {
                      setSrvName('');
                      setShowMcpForm((v) => !v);
                    }}
                  >
                    <Plus size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                    Add Server
                  </button>
                )}
              </div>

              {mcpError && <div className="composer-error">{mcpError}</div>}

              {showMcpForm && mcpScope !== 'merged' && (
                <form
                  onSubmit={handleSaveMcpServer}
                  className="settings-group"
                  style={{ marginBottom: 12 }}
                >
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
                        <label className="form-label">
                          Headers (KEY=VALUE per line, optional)
                        </label>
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
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setShowMcpForm(false)}
                    >
                      Cancel
                    </button>
                    <button type="submit" className="btn primary" disabled={mcpSaving}>
                      {mcpSaving ? 'Saving...' : 'Save Server'}
                    </button>
                  </div>
                </form>
              )}

              {mcpLoading ? (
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

                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 6,
                              flexShrink: 0,
                            }}
                          >
                            <button
                              type="button"
                              className="btn"
                              disabled={testingName === name}
                              onClick={() => void handleTestMcp(name, srv)}
                            >
                              <Play
                                size={11}
                                style={{ marginRight: 4, verticalAlign: 'middle' }}
                              />
                              {testingName === name ? 'Testing...' : 'Test'}
                            </button>
                            {mcpScope !== 'merged' && (
                              <>
                                <button
                                  type="button"
                                  className="btn"
                                  onClick={() => handleToggleMcpEnabled(name)}
                                  disabled={mcpSaving}
                                >
                                  {isEnabled ? 'Disable' : 'Enable'}
                                </button>
                                <button
                                  type="button"
                                  className="btn"
                                  onClick={() => handleEditMcp(name, srv)}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  onClick={() => handleDeleteMcp(name)}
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
          ) : loading ? (
            <div style={{ color: 'var(--text-muted)', padding: '12px 0' }}>Loading config...</div>
          ) : (
            <form onSubmit={handleSaveConfig}>
              {activeTab === 'general' && (
                <>
                  <div className="form-field">
                    <label className="form-label">Default Provider</label>
                    <select
                      className="form-input"
                      value={defaultProvider}
                      onChange={(e) => setDefaultProvider(e.target.value as ProviderName)}
                    >
                      <option value="agy">Antigravity (CLI + Gemini API fallback)</option>
                      <option value="claude">Claude (CLI + Anthropic API fallback)</option>
                    </select>
                  </div>

                  <div className="settings-group">
                    <div className="tool-section-label">Antigravity</div>
                    <div className="form-field">
                      <label className="form-label">Default Model</label>
                      <select
                        className="form-input"
                        value={agyModel || 'gemini-4-neon-medium'}
                        onChange={(e) => setAgyModel(e.target.value)}
                      >
                        {(modelCatalog.agy ?? FALLBACK_MODELS.agy).map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="form-field" style={{ marginBottom: 0 }}>
                      <label className="form-label">Antigravity CLI Path (optional)</label>
                      <input
                        className="form-input mono"
                        placeholder="agy"
                        value={agyCliPath}
                        onChange={(e) => setAgyCliPath(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="settings-group">
                    <div className="tool-section-label">Claude</div>
                    <div className="form-field">
                      <label className="form-label">Default Model</label>
                      <select
                        className="form-input"
                        value={claudeModel || 'claude-sonnet-5-5-medium'}
                        onChange={(e) => setClaudeModel(e.target.value)}
                      >
                        {(modelCatalog.claude ?? FALLBACK_MODELS.claude).map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="form-field" style={{ marginBottom: 0 }}>
                      <label className="form-label">Claude CLI Path (optional)</label>
                      <input
                        className="form-input mono"
                        placeholder="claude"
                        value={claudeCliPath}
                        onChange={(e) => setClaudeCliPath(e.target.value)}
                      />
                    </div>
                  </div>
                </>
              )}

              {activeTab === 'keys' && (
                <>
                  <div className="settings-group" style={{ marginTop: 0 }}>
                    <div className="tool-section-label">Gemini API Key (Antigravity Fallback)</div>
                    <div className="form-field" style={{ marginBottom: 0 }}>
                      <label className="form-label">
                        Key{' '}
                        {agyKeyInfo.hasKey && (
                          <span style={{ color: 'var(--success)' }}>
                            (configured ••••{agyKeyInfo.last4 ?? ''})
                          </span>
                        )}
                      </label>
                      <input
                        type="password"
                        className="form-input mono"
                        placeholder={agyKeyInfo.hasKey ? 'Leave blank to keep existing' : 'AIza...'}
                        value={agyKey}
                        onChange={(e) => setAgyKey(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="settings-group">
                    <div className="tool-section-label">Anthropic API Key (Claude Fallback)</div>
                    <div className="form-field" style={{ marginBottom: 0 }}>
                      <label className="form-label">
                        Key{' '}
                        {claudeKeyInfo.hasKey && (
                          <span style={{ color: 'var(--success)' }}>
                            (configured ••••{claudeKeyInfo.last4 ?? ''})
                          </span>
                        )}
                      </label>
                      <input
                        type="password"
                        className="form-input mono"
                        placeholder={
                          claudeKeyInfo.hasKey ? 'Leave blank to keep existing' : 'sk-ant-...'
                        }
                        value={claudeKey}
                        onChange={(e) => setClaudeKey(e.target.value)}
                      />
                    </div>
                  </div>
                </>
              )}

              {activeTab === 'voice' && (
                <div className="settings-group" style={{ marginTop: 0 }}>
                  <div className="tool-section-label">Voice Dictation</div>
                  <div className="form-field" style={{ marginBottom: 0 }}>
                    <label className="form-label">Dictation Engine</label>
                    <select
                      className="form-input"
                      value={voiceEngine}
                      onChange={(e) =>
                        setVoiceEngine(e.target.value as 'web-speech' | 'gemini')
                      }
                    >
                      <option value="web-speech">Browser Web Speech API (instant, free)</option>
                      <option value="gemini">Gemini Audio STT (uses Gemini API key)</option>
                    </select>
                  </div>
                </div>
              )}

              {error && (
                <div className="composer-error" style={{ marginTop: 10 }}>
                  {error}
                </div>
              )}
              {savedNotice && (
                <div className="composer-success" style={{ marginTop: 10 }}>
                  Settings saved to ~/.agent-harness/config.json
                </div>
              )}

              <div className="modal-footer">
                <button type="button" className="btn" onClick={onClose}>
                  Close
                </button>
                <button type="submit" className="btn primary" disabled={saving}>
                  {saving ? 'Saving...' : 'Save Settings'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
