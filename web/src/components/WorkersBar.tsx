import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Bot, Cpu, Play, Square, Terminal, X } from 'lucide-react';
import { api } from '../api';
import type { ProviderName, WorkerRecord, WorkerStatus, WorkerWsEvent } from '../types';

export interface WorkersBarProps {
  projectPath: string | null;
  threadId: string | null;
}

function statusColor(status: WorkerStatus): string {
  switch (status) {
    case 'running':
      return 'var(--accent, #6aa9ff)';
    case 'done':
      return 'var(--success, #4fd18b)';
    case 'failed':
      return 'var(--danger, #f07178)';
    case 'cancelled':
      return 'var(--warning, #e6b450)';
  }
}

export function WorkersBar({ projectPath, threadId }: WorkersBarProps) {
  const [workers, setWorkers] = useState<WorkerRecord[]>([]);
  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(null);
  const [launcherMode, setLauncherMode] = useState<'task' | 'subagent' | null>(null);

  const [taskLabel, setTaskLabel] = useState('');
  const [taskCommand, setTaskCommand] = useState('');
  const [subRole, setSubRole] = useState('researcher');
  const [subPrompt, setSubPrompt] = useState('');
  const [subProvider, setSubProvider] = useState<ProviderName>('claude');
  const [submitting, setSubmitting] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  const logEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    api
      .listWorkers()
      .then((list) => setWorkers(list))
      .catch(() => {
        // server may still be starting
      });

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/workers`);

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as WorkerWsEvent;
        if (msg.type === 'snapshot') {
          setWorkers(msg.workers);
        } else if (msg.type === 'worker_update') {
          setWorkers((prev) => {
            const idx = prev.findIndex((w) => w.id === msg.worker.id);
            if (idx === -1) {
              return [msg.worker, ...prev];
            }
            const next = [...prev];
            next[idx] = msg.worker;
            return next;
          });
        } else if (msg.type === 'worker_log') {
          setWorkers((prev) =>
            prev.map((w) =>
              w.id === msg.workerId ? { ...w, logs: [...w.logs, msg.chunk] } : w,
            ),
          );
        }
      } catch {
        // ignore malformed frames
      }
    };

    return () => {
      ws.close();
    };
  }, []);

  const selectedWorker = workers.find((w) => w.id === selectedWorkerId) ?? null;
  const runningCount = workers.filter((w) => w.status === 'running').length;

  useEffect(() => {
    if (selectedWorker) {
      logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [selectedWorker?.logs.length, selectedWorkerId]);

  const handleLaunchTask = async () => {
    if (!taskCommand.trim() || !projectPath) return;
    setSubmitting(true);
    setLaunchError(null);
    try {
      const created = await api.runBackgroundTask({
        label: taskLabel.trim() || undefined,
        command: taskCommand.trim(),
        cwd: projectPath,
        threadId,
      });
      setTaskLabel('');
      setTaskCommand('');
      setLauncherMode(null);
      setSelectedWorkerId(created.id);
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : 'Failed to start task');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLaunchSubagent = async () => {
    if (!subPrompt.trim() || !projectPath) return;
    setSubmitting(true);
    setLaunchError(null);
    try {
      const created = await api.spawnSubagent({
        role: subRole.trim() || 'sub-agent',
        prompt: subPrompt.trim(),
        provider: subProvider,
        cwd: projectPath,
        threadId,
      });
      setSubPrompt('');
      setLauncherMode(null);
      setSelectedWorkerId(created.id);
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : 'Failed to spawn sub-agent');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async (workerId: string, e?: MouseEvent) => {
    e?.stopPropagation();
    try {
      await api.cancelWorker(workerId);
    } catch {
      // ignore
    }
  };

  return (
    <>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 12px',
          background: 'var(--bg-panel, #11141a)',
          borderTop: '1px solid var(--border, #252a34)',
          fontSize: 12,
          minHeight: 34,
          flexShrink: 0,
          position: 'relative',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            color: 'var(--text-muted, #8b93a6)',
            fontWeight: 500,
            flexShrink: 0,
          }}
        >
          <Cpu size={13} />
          <span>Workers</span>
          {runningCount > 0 && (
            <span
              style={{
                background: 'var(--accent-dim, rgba(106,169,255,0.14))',
                color: 'var(--accent, #6aa9ff)',
                border: '1px solid var(--accent-border, rgba(106,169,255,0.35))',
                borderRadius: 10,
                padding: '0 6px',
                fontSize: 11,
              }}
            >
              {runningCount} running
            </span>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            flex: 1,
            overflowX: 'auto',
            minWidth: 0,
          }}
        >
          {workers.length === 0 ? (
            <span style={{ color: 'var(--text-dim, #5e6678)', fontSize: 11 }}>
              No background tasks or sub-agents
            </span>
          ) : (
            workers.slice(0, 12).map((w) => {
              const active = w.id === selectedWorkerId;
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => setSelectedWorkerId(active ? null : w.id)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '2px 8px',
                    borderRadius: 5,
                    border: active
                      ? '1px solid var(--accent-border, rgba(106,169,255,0.45))'
                      : '1px solid var(--border, #252a34)',
                    background: active
                      ? 'var(--bg-active, #252b38)'
                      : 'var(--bg-elevated, #181c24)',
                    color: 'var(--text, #e6e9ef)',
                    cursor: 'pointer',
                    fontSize: 11,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      background: statusColor(w.status),
                      flexShrink: 0,
                    }}
                  />
                  {w.kind === 'subagent' ? <Bot size={11} /> : <Terminal size={11} />}
                  <span style={{ maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {w.label}
                  </span>
                  {w.status === 'running' && (
                    <span
                      role="button"
                      title="Cancel worker"
                      onClick={(e) => void handleCancel(w.id, e)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        color: 'var(--danger, #f07178)',
                        marginLeft: 2,
                      }}
                    >
                      <Square size={10} />
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          <button
            type="button"
            disabled={!projectPath}
            onClick={() => {
              setLaunchError(null);
              setLauncherMode(launcherMode === 'task' ? null : 'task');
            }}
            title={projectPath ? 'Run background shell task' : 'Select a project first'}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '2px 7px',
              borderRadius: 4,
              border: '1px solid var(--border-strong, #343b49)',
              background:
                launcherMode === 'task'
                  ? 'var(--accent-dim, rgba(106,169,255,0.14))'
                  : 'var(--bg-elevated, #181c24)',
              color: projectPath ? 'var(--text, #e6e9ef)' : 'var(--text-dim, #5e6678)',
              cursor: projectPath ? 'pointer' : 'not-allowed',
              fontSize: 11,
            }}
          >
            <Terminal size={11} />
            <span>+ Task</span>
          </button>
          <button
            type="button"
            disabled={!projectPath}
            onClick={() => {
              setLaunchError(null);
              setLauncherMode(launcherMode === 'subagent' ? null : 'subagent');
            }}
            title={projectPath ? 'Spawn background sub-agent' : 'Select a project first'}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '2px 7px',
              borderRadius: 4,
              border: '1px solid var(--border-strong, #343b49)',
              background:
                launcherMode === 'subagent'
                  ? 'var(--accent-dim, rgba(106,169,255,0.14))'
                  : 'var(--bg-elevated, #181c24)',
              color: projectPath ? 'var(--text, #e6e9ef)' : 'var(--text-dim, #5e6678)',
              cursor: projectPath ? 'pointer' : 'not-allowed',
              fontSize: 11,
            }}
          >
            <Bot size={11} />
            <span>+ Sub-Agent</span>
          </button>
        </div>

        {launcherMode && (
          <div
            style={{
              position: 'absolute',
              bottom: '100%',
              right: 12,
              marginBottom: 6,
              width: 360,
              background: 'var(--bg-elevated, #181c24)',
              border: '1px solid var(--border-strong, #343b49)',
              borderRadius: 8,
              padding: 12,
              boxShadow: '0 10px 30px rgba(0,0,0,0.45)',
              zIndex: 40,
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 8,
                fontWeight: 600,
              }}
            >
              <span>
                {launcherMode === 'task' ? 'Run Background Shell Task' : 'Spawn Background Sub-Agent'}
              </span>
              <button
                type="button"
                onClick={() => setLauncherMode(null)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-muted, #8b93a6)',
                  cursor: 'pointer',
                  padding: 2,
                }}
              >
                <X size={14} />
              </button>
            </div>

            {launcherMode === 'task' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <input
                  value={taskLabel}
                  onChange={(e) => setTaskLabel(e.target.value)}
                  placeholder="Label (optional, e.g. Run Tests)"
                  style={{
                    background: 'var(--bg, #0c0e12)',
                    border: '1px solid var(--border, #252a34)',
                    borderRadius: 5,
                    padding: '6px 8px',
                    fontSize: 12,
                  }}
                />
                <input
                  value={taskCommand}
                  onChange={(e) => setTaskCommand(e.target.value)}
                  placeholder="Command (e.g. npm test)"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleLaunchTask();
                  }}
                  style={{
                    background: 'var(--bg, #0c0e12)',
                    border: '1px solid var(--border, #252a34)',
                    borderRadius: 5,
                    padding: '6px 8px',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 12,
                  }}
                />
                {launchError && (
                  <div style={{ color: 'var(--danger, #f07178)', fontSize: 11 }}>{launchError}</div>
                )}
                <button
                  type="button"
                  disabled={submitting || !taskCommand.trim()}
                  onClick={() => void handleLaunchTask()}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 5,
                    background: 'var(--accent, #6aa9ff)',
                    color: '#0c0e12',
                    border: 'none',
                    borderRadius: 5,
                    padding: '6px 10px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <Play size={12} />
                  <span>{submitting ? 'Starting...' : 'Run in Background'}</span>
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    value={subRole}
                    onChange={(e) => setSubRole(e.target.value)}
                    placeholder="Role (e.g. verifier)"
                    style={{
                      flex: 1,
                      background: 'var(--bg, #0c0e12)',
                      border: '1px solid var(--border, #252a34)',
                      borderRadius: 5,
                      padding: '6px 8px',
                      fontSize: 12,
                    }}
                  />
                  <select
                    value={subProvider}
                    onChange={(e) => setSubProvider(e.target.value as ProviderName)}
                    style={{
                      background: 'var(--bg, #0c0e12)',
                      color: 'var(--text, #e6e9ef)',
                      border: '1px solid var(--border, #252a34)',
                      borderRadius: 5,
                      padding: '6px 8px',
                      fontSize: 12,
                    }}
                  >
                    <option value="claude">Claude</option>
                    <option value="agy">Antigravity</option>
                  </select>
                </div>
                <textarea
                  rows={3}
                  value={subPrompt}
                  onChange={(e) => setSubPrompt(e.target.value)}
                  placeholder="Instructions for background sub-agent..."
                  style={{
                    background: 'var(--bg, #0c0e12)',
                    border: '1px solid var(--border, #252a34)',
                    borderRadius: 5,
                    padding: '6px 8px',
                    fontSize: 12,
                    resize: 'vertical',
                  }}
                />
                {launchError && (
                  <div style={{ color: 'var(--danger, #f07178)', fontSize: 11 }}>{launchError}</div>
                )}
                <button
                  type="button"
                  disabled={submitting || !subPrompt.trim()}
                  onClick={() => void handleLaunchSubagent()}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 5,
                    background: 'var(--accent, #6aa9ff)',
                    color: '#0c0e12',
                    border: 'none',
                    borderRadius: 5,
                    padding: '6px 10px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <Bot size={12} />
                  <span>{submitting ? 'Spawning...' : 'Spawn Sub-Agent'}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Non-blocking slide-over log drawer (does not block chat input) */}
      {selectedWorker && (
        <div
          style={{
            position: 'fixed',
            top: 48,
            right: 16,
            bottom: 48,
            width: 440,
            maxWidth: '90vw',
            background: 'var(--bg-panel, #11141a)',
            border: '1px solid var(--border-strong, #343b49)',
            borderRadius: 10,
            boxShadow: '0 12px 36px rgba(0, 0, 0, 0.55)',
            display: 'flex',
            flexDirection: 'column',
            zIndex: 50,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '10px 12px',
              borderBottom: '1px solid var(--border, #252a34)',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: statusColor(selectedWorker.status),
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  fontWeight: 600,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {selectedWorker.label}
              </span>
              <span
                style={{
                  fontSize: 11,
                  color: 'var(--text-muted, #8b93a6)',
                  textTransform: 'uppercase',
                }}
              >
                {selectedWorker.status}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {selectedWorker.status === 'running' && (
                <button
                  type="button"
                  onClick={() => void handleCancel(selectedWorker.id)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '3px 8px',
                    borderRadius: 4,
                    border: '1px solid var(--danger, #f07178)',
                    background: 'var(--danger-dim, rgba(240,113,120,0.14))',
                    color: 'var(--danger, #f07178)',
                    fontSize: 11,
                    cursor: 'pointer',
                  }}
                >
                  <Square size={10} />
                  <span>Cancel</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedWorkerId(null)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-muted, #8b93a6)',
                  cursor: 'pointer',
                  padding: 3,
                }}
              >
                <X size={15} />
              </button>
            </div>
          </div>

          <div
            style={{
              padding: '6px 12px',
              fontSize: 11,
              color: 'var(--text-muted, #8b93a6)',
              borderBottom: '1px solid var(--border, #252a34)',
              fontFamily: 'var(--font-mono)',
            }}
          >
            <div>
              {selectedWorker.kind === 'subagent'
                ? `subagent (${selectedWorker.provider ?? 'claude'})`
                : 'shell task'}{' '}
              | cwd: {selectedWorker.cwd}
            </div>
          </div>

          <pre
            style={{
              flex: 1,
              margin: 0,
              padding: 12,
              overflow: 'auto',
              fontFamily: 'var(--font-mono)',
              fontSize: 11.5,
              lineHeight: 1.5,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              color: 'var(--text, #e6e9ef)',
              background: 'var(--bg, #0c0e12)',
              borderBottomLeftRadius: 10,
              borderBottomRightRadius: 10,
            }}
          >
            {selectedWorker.logs.join('')}
            <div ref={logEndRef} />
          </pre>
        </div>
      )}
    </>
  );
}
