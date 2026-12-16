import { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw, X } from 'lucide-react';
import { api } from '../api';
import type { ApiUsageSummary, ProviderName, UsageProbeResult } from '../types';

interface UsageModalProps {
  initialProvider: ProviderName;
  onClose: () => void;
}

export function UsageModal({ initialProvider, onClose }: UsageModalProps) {
  const [provider, setProvider] = useState<ProviderName>(initialProvider);
  const [probe, setProbe] = useState<UsageProbeResult | null>(null);
  const [summary, setSummary] = useState<ApiUsageSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadUsage = useCallback(async (target: ProviderName) => {
    setLoading(true);
    setError(null);
    try {
      const [probeRes, summaryRes] = await Promise.all([
        api.probeUsage(target),
        api.getApiUsageSummary(),
      ]);
      setProbe(probeRes);
      setSummary(summaryRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load usage');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsage(provider);
  }, [provider, loadUsage]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 560, maxHeight: '85vh', overflowY: 'auto' }}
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
              Subscription &amp; API Usage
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
            <button className="icon-btn" onClick={onClose} title="Close">
              <X size={15} />
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
          <button
            className={`btn ${provider === 'claude' ? 'primary' : ''}`}
            onClick={() => setProvider('claude')}
          >
            Claude CLI
          </button>
          <button
            className={`btn ${provider === 'agy' ? 'primary' : ''}`}
            onClick={() => setProvider('agy')}
          >
            Antigravity CLI
          </button>
        </div>

        {error && <div className="composer-error">{error}</div>}

        <div className="usage-section">
          <div className="tool-section-label">
            Subscription Quota Probe ({provider} -p /usage --output-format json)
          </div>
          {loading && !probe ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 12, padding: '8px 0' }}>
              Probing {provider} CLI...
            </div>
          ) : probe ? (
            <div className="usage-box">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  marginBottom: 6,
                  fontSize: 11.5,
                }}
              >
                <span className={`tool-status ${probe.ok ? 'ok' : 'err'}`}>
                  {probe.ok ? 'probe ok' : 'probe failed'}
                </span>
                <span style={{ color: 'var(--text-dim)', fontFamily: 'var(--font-mono)' }}>
                  {new Date(probe.checkedAt).toLocaleTimeString()}
                </span>
              </div>
              {probe.error && (
                <div style={{ color: 'var(--danger)', fontSize: 12, marginBottom: 6 }}>
                  {probe.error}
                </div>
              )}
              <pre className="tool-pre">
                {probe.parsed !== undefined
                  ? JSON.stringify(probe.parsed, null, 2)
                  : probe.rawOutput || '(no output)'}
              </pre>
            </div>
          ) : null}
        </div>

        <div className="usage-section" style={{ marginTop: 16 }}>
          <div className="tool-section-label">API Key Usage &amp; Estimated Cost</div>
          {summary ? (
            <div className="usage-box">
              <div className="usage-metrics-grid">
                <div className="usage-metric">
                  <div className="usage-metric-label">Total Cost</div>
                  <div className="usage-metric-val">
                    ${summary.totalCostUsd.toFixed(4)}
                  </div>
                </div>
                <div className="usage-metric">
                  <div className="usage-metric-label">Input Tokens</div>
                  <div className="usage-metric-val">
                    {summary.totalInputTokens.toLocaleString()}
                  </div>
                </div>
                <div className="usage-metric">
                  <div className="usage-metric-label">Output Tokens</div>
                  <div className="usage-metric-val">
                    {summary.totalOutputTokens.toLocaleString()}
                  </div>
                </div>
              </div>

              {Object.keys(summary.byProvider).length > 0 ? (
                <div style={{ marginTop: 10 }}>
                  {Object.entries(summary.byProvider).map(([prov, stats]) => (
                    <div key={prov} className="usage-provider-row">
                      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>
                        {prov}
                      </span>
                      <span style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>
                        {stats.runs} runs · {stats.inputTokens.toLocaleString()} in /{' '}
                        {stats.outputTokens.toLocaleString()} out
                      </span>
                      <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--accent)' }}>
                        ${stats.costUsd.toFixed(4)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ color: 'var(--text-dim)', fontSize: 12, marginTop: 8 }}>
                  No API-key fallback runs recorded yet.
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
