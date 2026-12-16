import { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw, X } from 'lucide-react';
import { api } from '../api';
import type { ProviderName, UsageProbeResult } from '../types';
import { ProviderLogo } from './ModelSelector';

interface UsageModalProps {
  initialProvider: ProviderName;
  onClose: () => void;
}

function formatResetTime(iso?: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const diffMs = date.getTime() - Date.now();
  if (diffMs <= 0) return 'Resets soon';
  const totalMins = Math.round(diffMs / 60000);
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return `Resets in ${days}d ${hours}h (${date.toLocaleString()})`;
  if (hours > 0) return `Resets in ${hours}h ${mins}m (${date.toLocaleTimeString()})`;
  return `Resets in ${mins}m (${date.toLocaleTimeString()})`;
}

export function UsageModal({ initialProvider, onClose }: UsageModalProps) {
  const [provider, setProvider] = useState<ProviderName>(initialProvider);
  const [probes, setProbes] = useState<Partial<Record<ProviderName, UsageProbeResult>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadUsage = useCallback(async (target: ProviderName) => {
    setLoading(true);
    setError(null);
    try {
      const probeRes = await api.probeUsage(target);
      setProbes((prev) => ({ ...prev, [target]: probeRes }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load usage');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsage(provider);
  }, [provider, loadUsage]);

  const activeProbe = probes[provider] ?? null;
  const limits = activeProbe?.limits ?? [];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 520, maxHeight: '85vh', overflowY: 'auto' }}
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
            <Activity size={16} style={{ color: 'var(--accent)' }} />
            <h3 className="modal-title" style={{ margin: 0 }}>
              Subscription Usage
            </h3>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              className="icon-btn"
              onClick={() => void loadUsage(provider)}
              disabled={loading}
              title="Refresh usage"
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} />
              <span>Refresh</span>
            </button>
            <button className="icon-btn" onClick={onClose} title="Close" aria-label="Close">
              <X size={15} />
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
          <button
            className={`usage-tab-btn ${provider === 'agy' ? 'active' : ''}`}
            onClick={() => setProvider('agy')}
          >
            <ProviderLogo provider="agy" size={14} />
            <span>Antigravity CLI</span>
          </button>
          <button
            className={`usage-tab-btn ${provider === 'claude' ? 'active' : ''}`}
            onClick={() => setProvider('claude')}
          >
            <ProviderLogo provider="claude" size={14} />
            <span>Claude CLI</span>
          </button>
        </div>

        {error && <div className="composer-error">{error}</div>}

        <div className="usage-section">
          <div className="tool-section-label">
            {provider === 'agy' ? 'Gemini Models Quota' : 'Claude Subscription Quota'}
          </div>
          {loading && !activeProbe ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 12, padding: '12px 0' }}>
              Checking {provider === 'agy' ? 'Antigravity' : 'Claude'} usage...
            </div>
          ) : activeProbe ? (
            <div className="usage-box">
              {activeProbe.error && (
                <div style={{ color: 'var(--danger)', fontSize: 12, marginBottom: 8 }}>
                  {activeProbe.error}
                </div>
              )}

              {limits.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {limits.map((lim) => {
                    const pct = Math.max(0, Math.min(100, lim.remainingPercent));
                    const barColor =
                      pct <= 15
                        ? 'var(--danger)'
                        : pct <= 35
                          ? 'var(--warning)'
                          : 'var(--accent)';
                    const resetLabel = formatResetTime(lim.resetsAt);
                    return (
                      <div key={lim.label} className="usage-limit-item">
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'baseline',
                            marginBottom: 5,
                          }}
                        >
                          <span style={{ fontWeight: 600, fontSize: 12.5 }}>{lim.label}</span>
                          <span
                            style={{
                              fontFamily: 'var(--font-mono)',
                              fontWeight: 600,
                              fontSize: 12.5,
                              color: barColor,
                            }}
                          >
                            {pct}% remaining
                          </span>
                        </div>
                        <div className="usage-progress-track">
                          <div
                            className="usage-progress-fill"
                            style={{ width: `${pct}%`, background: barColor }}
                          />
                        </div>
                        {resetLabel && (
                          <div
                            style={{
                              marginTop: 4,
                              fontSize: 11,
                              color: 'var(--text-dim)',
                            }}
                          >
                            {resetLabel}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div style={{ color: 'var(--text-muted)', fontSize: 12, padding: '4px 0' }}>
                  {activeProbe.ok
                    ? 'No limit percentages reported.'
                    : 'Unable to retrieve subscription limits.'}
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginTop: 12,
                  paddingTop: 8,
                  borderTop: '1px solid var(--border)',
                }}
              >
                <details style={{ flex: 1 }}>
                  <summary
                    style={{
                      cursor: 'pointer',
                      fontSize: 11.5,
                      color: 'var(--text-muted)',
                      userSelect: 'none',
                    }}
                  >
                    Raw output
                  </summary>
                  <pre className="tool-pre" style={{ marginTop: 6 }}>
                    {activeProbe.rawOutput || '(no output)'}
                  </pre>
                </details>
                <span
                  style={{
                    color: 'var(--text-dim)',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 11,
                    flexShrink: 0,
                    marginLeft: 8,
                  }}
                >
                  {new Date(activeProbe.checkedAt).toLocaleTimeString()}
                </span>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
