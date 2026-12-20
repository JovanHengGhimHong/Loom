import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Activity, Bot, Cpu, Square, Terminal, X } from 'lucide-react';
import { api } from '../api';
import type { WorkerRecord, WorkerStatus, WorkerWsEvent } from '../types';

export interface WorkersBarProps {
  projectPath: string | null;
  threadId: string | null;
  onOpenUsage?: () => void;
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

export function WorkersBar({ onOpenUsage }: WorkersBarProps) {
  const [workers, setWorkers] = useState<WorkerRecord[]>([]);
  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(null);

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
              w.id === msg.workerId
                ? { ...w, logs: [...w.logs, msg.chunk].slice(-500) }
                : w,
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

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {onOpenUsage && (
            <button
              type="button"
              className="icon-btn"
              onClick={onOpenUsage}
              title="Subscription Usage"
            >
              <Activity size={13} />
              <span>Usage</span>
            </button>
          )}
        </div>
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
                aria-label="Close"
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
