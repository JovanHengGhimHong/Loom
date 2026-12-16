import { useEffect, useState } from 'react';
import { Settings, X } from 'lucide-react';
import { api } from '../api';
import type { MaskedHarnessConfig, ProviderName } from '../types';

interface SettingsModalProps {
  onClose: () => void;
  onSaved?: (config: MaskedHarnessConfig) => void;
}

export function SettingsModal({ onClose, onSaved }: SettingsModalProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const [defaultProvider, setDefaultProvider] = useState<ProviderName>('claude');
  const [claudeCliPath, setClaudeCliPath] = useState('');
  const [claudeModel, setClaudeModel] = useState('');
  const [claudeKey, setClaudeKey] = useState('');
  const [claudeKeyInfo, setClaudeKeyInfo] = useState<{ hasKey: boolean; last4?: string }>({
    hasKey: false,
  });

  const [agyCliPath, setAgyCliPath] = useState('');
  const [agyModel, setAgyModel] = useState('');
  const [agyKey, setAgyKey] = useState('');
  const [agyKeyInfo, setAgyKeyInfo] = useState<{ hasKey: boolean; last4?: string }>({
    hasKey: false,
  });

  const [voiceEngine, setVoiceEngine] = useState<'web-speech' | 'gemini'>('web-speech');

  useEffect(() => {
    api
      .getConfig()
      .then((cfg) => {
        setDefaultProvider(cfg.defaultProvider ?? 'claude');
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

  const handleSave = async (e: React.FormEvent) => {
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

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 520, maxHeight: '88vh', overflowY: 'auto' }}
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
              Harness Settings
            </h3>
          </div>
          <button className="icon-btn" onClick={onClose} title="Close">
            <X size={15} />
          </button>
        </div>

        {loading ? (
          <div style={{ color: 'var(--text-muted)', padding: '12px 0' }}>Loading config...</div>
        ) : (
          <form onSubmit={handleSave}>
            <div className="form-field">
              <label className="form-label">Default Provider</label>
              <select
                className="form-input"
                value={defaultProvider}
                onChange={(e) => setDefaultProvider(e.target.value as ProviderName)}
              >
                <option value="claude">Claude (CLI + Anthropic API fallback)</option>
                <option value="agy">Antigravity (CLI + Gemini API fallback)</option>
              </select>
            </div>

            <div className="settings-group">
              <div className="tool-section-label">Claude / Anthropic</div>
              <div className="form-field">
                <label className="form-label">
                  Anthropic API Key{' '}
                  {claudeKeyInfo.hasKey && (
                    <span style={{ color: 'var(--success)' }}>
                      (configured ••••{claudeKeyInfo.last4 ?? ''})
                    </span>
                  )}
                </label>
                <input
                  type="password"
                  className="form-input mono"
                  placeholder={claudeKeyInfo.hasKey ? 'Leave blank to keep existing' : 'sk-ant-...'}
                  value={claudeKey}
                  onChange={(e) => setClaudeKey(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label className="form-label">Default API Model</label>
                <input
                  className="form-input mono"
                  placeholder="claude-sonnet-4-20250514"
                  value={claudeModel}
                  onChange={(e) => setClaudeModel(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label className="form-label">Claude CLI Path (optional)</label>
                <input
                  className="form-input mono"
                  placeholder="claude"
                  value={claudeCliPath}
                  onChange={(e) => setClaudeCliPath(e.target.value)}
                />
              </div>
            </div>

            <div className="settings-group">
              <div className="tool-section-label">Antigravity / Gemini</div>
              <div className="form-field">
                <label className="form-label">
                  Gemini API Key{' '}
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
              <div className="form-field">
                <label className="form-label">Default API Model</label>
                <input
                  className="form-input mono"
                  placeholder="gemini-2.5-pro"
                  value={agyModel}
                  onChange={(e) => setAgyModel(e.target.value)}
                />
              </div>
              <div className="form-field">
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
              <div className="tool-section-label">Voice Mode</div>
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

            {error && <div className="composer-error" style={{ marginTop: 10 }}>{error}</div>}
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
  );
}
