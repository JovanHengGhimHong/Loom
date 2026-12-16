import { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Activity,
  AlertTriangle,
  Brain,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FolderGit2,
  GitBranch,
  KeyRound,
  Plug,
  Send,
  Settings,
  Square,
  Terminal,
} from 'lucide-react';
import { api } from '../api';
import type {
  ChatStreamEvent,
  ContentBlock,
  ExecutionMode,
  Message,
  Project,
  ProviderName,
  Thread,
} from '../types';
import { McpModal } from './McpModal';
import { SettingsModal } from './SettingsModal';
import { UsageModal } from './UsageModal';
import { VoiceButton } from './VoiceButton';

interface ChatPaneProps {
  project: Project | null;
  thread: Thread | null;
  onForkCreated: (forkedThread: Thread) => void;
  onOpenFile: (path: string) => void;
  onThreadUpdated?: () => void;
}

interface StreamingState {
  blocks: ContentBlock[];
}

interface QuotaWarningState {
  provider: ProviderName;
  reason: string;
  hasApiKey: boolean;
  pendingPrompt?: string;
}

function extractFilePath(toolName: string, input: unknown): string | null {
  if (!input || typeof input !== 'object') return null;
  const obj = input as Record<string, unknown>;
  const candidate =
    obj.file_path ?? obj.path ?? obj.target_file ?? obj.filename ?? obj.notebook_path;
  if (typeof candidate === 'string' && candidate.trim().length > 0) {
    return candidate.trim();
  }
  if (toolName.toLowerCase().includes('read') && typeof obj.file === 'string') {
    return obj.file;
  }
  return null;
}

function buildEditDiffLines(
  toolName: string,
  input: unknown,
): Array<{ kind: 'hdr' | 'add' | 'del' | 'ctx'; text: string }> | null {
  if (!input || typeof input !== 'object') return null;
  const obj = input as Record<string, unknown>;
  const lower = toolName.toLowerCase();

  if (lower.includes('edit')) {
    const oldStr = typeof obj.old_string === 'string' ? obj.old_string : null;
    const newStr = typeof obj.new_string === 'string' ? obj.new_string : null;
    if (oldStr !== null && newStr !== null) {
      const lines: Array<{ kind: 'hdr' | 'add' | 'del' | 'ctx'; text: string }> = [
        { kind: 'hdr', text: '@@ edit @@' },
      ];
      for (const l of oldStr.split('\n')) {
        lines.push({ kind: 'del', text: `- ${l}` });
      }
      for (const l of newStr.split('\n')) {
        lines.push({ kind: 'add', text: `+ ${l}` });
      }
      return lines;
    }
  }

  if (lower.includes('write') && typeof obj.content === 'string') {
    const lines: Array<{ kind: 'hdr' | 'add' | 'del' | 'ctx'; text: string }> = [
      { kind: 'hdr', text: '@@ write @@' },
    ];
    const contentLines = obj.content.split('\n');
    const limit = Math.min(contentLines.length, 60);
    for (let i = 0; i < limit; i++) {
      lines.push({ kind: 'add', text: `+ ${contentLines[i]}` });
    }
    if (contentLines.length > limit) {
      lines.push({ kind: 'hdr', text: `... (${contentLines.length - limit} more lines)` });
    }
    return lines;
  }

  return null;
}

function ThinkingBlock({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (!text.trim()) return null;
  return (
    <div className="thinking-card">
      <button className="thinking-toggle" onClick={() => setOpen((v) => !v)}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <Brain size={13} />
        <span>Thinking</span>
      </button>
      {open && <div className="thinking-body">{text}</div>}
    </div>
  );
}

function ToolCallCard({
  toolUse,
  toolResult,
  onOpenFile,
}: {
  toolUse: Extract<ContentBlock, { type: 'tool_use' }>;
  toolResult?: Extract<ContentBlock, { type: 'tool_result' }>;
  onOpenFile: (path: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const filePath = extractFilePath(toolUse.name, toolUse.input);
  const diffLines = buildEditDiffLines(toolUse.name, toolUse.input);

  const statusLabel = toolResult
    ? toolResult.isError
      ? 'error'
      : 'done'
    : 'running';
  const statusClass = toolResult ? (toolResult.isError ? 'err' : 'ok') : 'running';

  return (
    <div className="tool-card">
      <div className="tool-header" onClick={() => setOpen((v) => !v)}>
        <div className="tool-header-left">
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <Terminal size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          <span className="tool-name">{toolUse.name}</span>
          {filePath && (
            <button
              type="button"
              className="tool-file-link"
              title={`Open ${filePath} in right panel`}
              onClick={(e) => {
                e.stopPropagation();
                onOpenFile(filePath);
              }}
            >
              <FileCode2 size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              {filePath}
            </button>
          )}
        </div>
        <span className={`tool-status ${statusClass}`}>{statusLabel}</span>
      </div>

      {open && (
        <div className="tool-body">
          {diffLines ? (
            <div>
              <div className="tool-section-label">Diff</div>
              <div className="diff-block">
                {diffLines.map((line, idx) => (
                  <div key={idx} className={`diff-line ${line.kind}`}>
                    {line.text}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div>
              <div className="tool-section-label">Input</div>
              <pre className="tool-pre">
                {typeof toolUse.input === 'string'
                  ? toolUse.input
                  : JSON.stringify(toolUse.input, null, 2)}
              </pre>
            </div>
          )}

          {toolResult && (
            <div>
              <div className="tool-section-label">Output</div>
              <pre className="tool-pre">{toolResult.content}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function renderBlocks(
  blocks: ContentBlock[],
  onOpenFile: (path: string) => void,
) {
  const resultsById = new Map<string, Extract<ContentBlock, { type: 'tool_result' }>>();
  for (const b of blocks) {
    if (b.type === 'tool_result') {
      resultsById.set(b.toolUseId, b);
    }
  }

  return blocks.map((block, idx) => {
    if (block.type === 'thinking') {
      return <ThinkingBlock key={idx} text={block.text} />;
    }
    if (block.type === 'tool_use') {
      return (
        <ToolCallCard
          key={block.id || idx}
          toolUse={block}
          toolResult={resultsById.get(block.id)}
          onOpenFile={onOpenFile}
        />
      );
    }
    if (block.type === 'tool_result') {
      return null;
    }
    if (!block.text.trim()) {
      return null;
    }
    return (
      <div key={idx} className="msg-markdown">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{block.text}</ReactMarkdown>
      </div>
    );
  });
}

export function ChatPane({
  project,
  thread,
  onForkCreated,
  onOpenFile,
  onThreadUpdated,
}: ChatPaneProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [streaming, setStreaming] = useState<StreamingState | null>(null);
  const [prompt, setPrompt] = useState('');
  const [interimVoice, setInterimVoice] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [forkingMode, setForkingMode] = useState<{ messageId: string; useWorktree: boolean } | null>(null);

  const [selectedProvider, setSelectedProvider] = useState<ProviderName>(
    thread?.provider ?? 'claude',
  );
  const [executionMode, setExecutionMode] = useState<ExecutionMode>('cli');
  const [quotaWarning, setQuotaWarning] = useState<QuotaWarningState | null>(null);
  const [showUsageModal, setShowUsageModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showMcpModal, setShowMcpModal] = useState(false);

  const lastSentPromptRef = useRef<string>('');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (thread) {
      setSelectedProvider(thread.provider);
      setExecutionMode('cli');
      setQuotaWarning(null);
    }
  }, [thread?.id, thread?.provider]);

  useEffect(() => {
    if (!thread) {
      setMessages([]);
      setStreaming(null);
      return;
    }

    let cancelled = false;
    setError(null);
    api
      .listMessages(thread.id)
      .then((list) => {
        if (!cancelled) setMessages(list);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load messages');
        }
      });

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws/chat?threadId=${encodeURIComponent(thread.id)}`;
    const ws = new WebSocket(wsUrl);

    ws.onmessage = (evt) => {
      if (cancelled) return;
      let event: ChatStreamEvent;
      try {
        event = JSON.parse(evt.data) as ChatStreamEvent;
      } catch {
        return;
      }

      if (event.type === 'text_delta') {
        setStreaming((prev) => {
          const blocks = [...(prev?.blocks ?? [])];
          const last = blocks[blocks.length - 1];
          if (last && last.type === 'text') {
            blocks[blocks.length - 1] = { type: 'text', text: last.text + event.text };
          } else {
            blocks.push({ type: 'text', text: event.text });
          }
          return { blocks };
        });
      } else if (event.type === 'thinking_delta') {
        setStreaming((prev) => {
          const blocks = [...(prev?.blocks ?? [])];
          const last = blocks[blocks.length - 1];
          if (last && last.type === 'thinking') {
            blocks[blocks.length - 1] = { type: 'thinking', text: last.text + event.text };
          } else {
            blocks.push({ type: 'thinking', text: event.text });
          }
          return { blocks };
        });
      } else if (event.type === 'tool_use') {
        setStreaming((prev) => ({
          blocks: [
            ...(prev?.blocks ?? []),
            { type: 'tool_use', id: event.id, name: event.name, input: event.input },
          ],
        }));
      } else if (event.type === 'tool_result') {
        setStreaming((prev) => ({
          blocks: [
            ...(prev?.blocks ?? []),
            {
              type: 'tool_result',
              toolUseId: event.toolUseId,
              content: event.content,
              isError: event.isError,
            },
          ],
        }));
      } else if (event.type === 'quota_exhausted') {
        setStreaming(null);
        setQuotaWarning({
          provider: event.provider,
          reason: event.reason,
          hasApiKey: event.hasApiKey,
          pendingPrompt: lastSentPromptRef.current || undefined,
        });
      } else if (event.type === 'done') {
        setStreaming(null);
        setMessages((prev) => {
          if (prev.some((m) => m.id === event.message.id)) return prev;
          return [...prev, event.message];
        });
        onThreadUpdated?.();
      } else if (event.type === 'error') {
        setStreaming(null);
        setError(event.message);
      }
    };

    return () => {
      cancelled = true;
      ws.close();
    };
  }, [thread?.id]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, streaming]);

  const sendWithMode = useCallback(
    async (text: string, mode: ExecutionMode, confirmApiFallback: boolean) => {
      if (!thread) return;
      const trimmed = text.trim();
      if (!trimmed || streaming) return;

      setError(null);
      setQuotaWarning(null);
      lastSentPromptRef.current = trimmed;
      if (trimmed === prompt.trim()) {
        setPrompt('');
      }
      setStreaming({ blocks: [] });

      try {
        const { userMessage } = await api.sendMessage(thread.id, {
          content: trimmed,
          provider: selectedProvider,
          mode,
          confirmApiFallback,
        });
        setMessages((prev) => {
          if (prev.some((m) => m.id === userMessage.id)) return prev;
          return [...prev, userMessage];
        });
      } catch (err) {
        setStreaming(null);
        setError(err instanceof Error ? err.message : 'Failed to send message');
      }
    },
    [prompt, selectedProvider, streaming, thread],
  );

  const handleSend = () => {
    void sendWithMode(prompt, executionMode, executionMode === 'api');
  };

  const handleConfirmApiFallback = () => {
    setExecutionMode('api');
    const textToSend = prompt.trim() || quotaWarning?.pendingPrompt || '';
    if (textToSend) {
      void sendWithMode(textToSend, 'api', true);
    } else {
      setQuotaWarning(null);
    }
  };

  const handleDismissQuotaWarning = () => {
    setExecutionMode('cli');
    setQuotaWarning(null);
  };

  const handleCancel = async () => {
    if (!thread) return;
    try {
      await api.cancelThread(thread.id);
      setStreaming(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel run');
    }
  };

  const handleFork = async (messageId: string, useWorktree = false) => {
    if (!thread) return;
    setForkingMode({ messageId, useWorktree });
    setError(null);
    try {
      const forked = await api.forkThread(thread.id, { fromMessageId: messageId, useWorktree });
      onForkCreated(forked);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fork thread');
    } finally {
      setForkingMode(null);
    }
  };

  const handleVoiceFinal = useCallback((text: string) => {
    setPrompt((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
  }, []);

  const headerBar = (
    <div className="chat-header">
      <div className="chat-header-left">
        <span className="chat-thread-title">
          {thread ? thread.title || 'Untitled Chat' : 'Agentic Harness'}
        </span>
        {thread?.parentThreadId && (
          <span className="chat-fork-pill">
            <GitBranch size={11} />
            <span>Forked</span>
          </span>
        )}
        {thread?.worktreePath && (
          <span
            className="chat-fork-pill"
            title={thread.worktreePath}
            style={{ marginLeft: 4 }}
          >
            <FolderGit2 size={11} />
            <span>Worktree</span>
          </span>
        )}
      </div>

      <div className="chat-header-right">
        <select
          className="header-select"
          value={selectedProvider}
          onChange={(e) => setSelectedProvider(e.target.value as ProviderName)}
          title="Select active provider"
        >
          <option value="claude">Claude</option>
          <option value="agy">Antigravity</option>
        </select>

        <button
          type="button"
          className={`mode-badge ${executionMode === 'api' ? 'api' : 'cli'}`}
          onClick={() => {
            if (executionMode === 'cli') {
              setQuotaWarning({
                provider: selectedProvider,
                reason: 'Manual switch requested.',
                hasApiKey: true,
              });
            } else {
              setExecutionMode('cli');
              setQuotaWarning(null);
            }
          }}
          title={
            executionMode === 'cli'
              ? 'Using CLI Subscription (click to switch to API Key)'
              : 'Using API Key fallback (click to switch back to CLI Subscription)'
          }
        >
          <span className={`provider-dot ${streaming ? 'streaming' : ''}`} />
          <span>{executionMode === 'cli' ? 'CLI Subscription' : 'API Key'}</span>
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={() => setShowMcpModal(true)}
          title="MCP Servers"
        >
          <Plug size={14} />
          <span>MCP</span>
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={() => setShowUsageModal(true)}
          title="Subscription & API Usage"
        >
          <Activity size={14} />
          <span>Usage</span>
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={() => setShowSettingsModal(true)}
          title="Settings"
        >
          <Settings size={14} />
        </button>
      </div>
    </div>
  );

  return (
    <>
      {headerBar}

      {!project || !thread ? (
        <div className="chat-empty">
          <div className="chat-empty-title">No Active Thread</div>
          <div>Select a project and create or open a chat from the left sidebar.</div>
        </div>
      ) : (
        <>
          <div className="chat-messages" ref={scrollRef}>
            {messages.length === 0 && !streaming && (
              <div className="chat-empty">
                <div className="chat-empty-title">{project.name}</div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5 }}>
                  {project.path}
                </div>
                <div>
                  Send a prompt below to start a {selectedProvider} ({executionMode}) session.
                </div>
              </div>
            )}

            {messages.map((msg) => (
              <div key={msg.id} className={`msg-card ${msg.role}`}>
                <div className="msg-header">
                  <span className="msg-role">{msg.role}</span>
                  {msg.role === 'assistant' && (
                    <div className="msg-actions" style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="fork-btn"
                        disabled={forkingMode?.messageId === msg.id}
                        onClick={() => void handleFork(msg.id, false)}
                        title="Fork a new sub-chat in the same directory"
                      >
                        <GitBranch size={11} />
                        <span>
                          {forkingMode?.messageId === msg.id && !forkingMode.useWorktree
                            ? 'Forking...'
                            : 'Fork'}
                        </span>
                      </button>
                      <button
                        className="fork-btn"
                        disabled={forkingMode?.messageId === msg.id}
                        onClick={() => void handleFork(msg.id, true)}
                        title="Fork a new sub-chat in an isolated git worktree"
                      >
                        <FolderGit2 size={11} />
                        <span>
                          {forkingMode?.messageId === msg.id && forkingMode.useWorktree
                            ? 'Creating worktree...'
                            : 'Fork in Worktree'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {msg.blocks && msg.blocks.length > 0 ? (
                  renderBlocks(msg.blocks, onOpenFile)
                ) : (
                  <div className="msg-markdown">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                  </div>
                )}
              </div>
            ))}

            {streaming && (
              <div className="msg-card assistant">
                <div className="msg-header">
                  <span className="msg-role">assistant (streaming)</span>
                </div>
                {streaming.blocks.length > 0 ? (
                  renderBlocks(streaming.blocks, onOpenFile)
                ) : (
                  <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                    Waiting for response...
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="chat-composer">
            {quotaWarning && (
              <div className="quota-warning-banner">
                <div className="quota-warning-text">
                  <AlertTriangle size={15} style={{ flexShrink: 0, color: 'var(--warning)' }} />
                  <div>
                    <strong>
                      Subscription quota exhausted for <code>{quotaWarning.provider}</code>.
                    </strong>{' '}
                    Confirm before spending API credits.
                    {quotaWarning.reason && (
                      <div className="quota-warning-reason">{quotaWarning.reason}</div>
                    )}
                  </div>
                </div>
                <div className="quota-warning-actions">
                  <button
                    type="button"
                    className="btn primary"
                    onClick={handleConfirmApiFallback}
                    disabled={!quotaWarning.hasApiKey}
                    title={
                      quotaWarning.hasApiKey
                        ? 'Confirm and send using API key'
                        : 'Configure an API key in Settings first'
                    }
                  >
                    <KeyRound size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                    Send via API Key
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={handleDismissQuotaWarning}
                  >
                    Dismiss / Back to CLI
                  </button>
                </div>
              </div>
            )}

            {error && <div className="composer-error">{error}</div>}

            {interimVoice && (
              <div className="voice-interim-bar">
                Dictating: <span>{interimVoice}</span>
              </div>
            )}

            <div className="composer-box">
              <textarea
                className="composer-textarea"
                placeholder={`Message ${selectedProvider} (${executionMode === 'cli' ? 'CLI Subscription' : 'API Key'}) in ${project.name}...`}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
              />
              <div className="composer-footer">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <VoiceButton
                    onFinalTranscript={handleVoiceFinal}
                    onInterimTranscript={setInterimVoice}
                  />
                  <span className="composer-hint">{project.path}</span>
                </div>
                {streaming ? (
                  <button className="cancel-btn" onClick={() => void handleCancel()}>
                    <Square size={12} />
                    <span>Cancel</span>
                  </button>
                ) : (
                  <button
                    className="send-btn"
                    disabled={!prompt.trim()}
                    onClick={handleSend}
                  >
                    <Send size={12} />
                    <span>Send</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {showUsageModal && (
        <UsageModal
          initialProvider={selectedProvider}
          onClose={() => setShowUsageModal(false)}
        />
      )}

      {showSettingsModal && (
        <SettingsModal onClose={() => setShowSettingsModal(false)} />
      )}

      {showMcpModal && (
        <McpModal
          projectPath={project?.path ?? null}
          onClose={() => setShowMcpModal(false)}
        />
      )}
    </>
  );
}
