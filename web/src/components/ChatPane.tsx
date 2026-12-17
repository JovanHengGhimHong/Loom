import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  KeyRound,
  PanelLeft,
  PanelRight,
  RotateCcw,
  Send,
  Square,
  Terminal,
} from 'lucide-react';
import { api } from '../api';
import type {
  ChatStreamEvent,
  ContentBlock,
  ExecutionMode,
  Message,
  ModelCatalog,
  PermissionMode,
  Project,
  ProviderName,
  SkillInfo,
  Thread,
} from '../types';
import { BtwModal } from './BtwModal';
import { FALLBACK_MODELS, ModelSelector } from './ModelSelector';
import { PermissionSelector } from './PermissionSelector';
import {
  getFilteredSlashItems,
  SlashCommandMenu,
  type SlashMenuItem,
} from './SlashCommandMenu';
import { VoiceButton } from './VoiceButton';

interface ChatPaneProps {
  project: Project | null;
  projects: Project[];
  thread: Thread | null;
  selectedProvider: ProviderName;
  selectedModel: string;
  permissionMode: PermissionMode;
  onProviderChange: (provider: ProviderName) => void;
  onModelChange: (model: string) => void;
  onModelSelect?: (provider: ProviderName, model: string) => void;
  onPermissionModeChange: (mode: PermissionMode) => void;
  onSelectProject: (projectId: string) => void;
  leftOpen: boolean;
  rightOpen: boolean;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  onOpenFolderPicker: () => void;
  onEnsureThread: (provider: ProviderName, model?: string) => Promise<Thread | null>;
  onForkCreated: (forkedThread: Thread) => void;
  onOpenFile: (path: string) => void;
  onOpenUsage?: () => void;
  onOpenSettings?: (tab?: 'general' | 'appearance' | 'voice' | 'mcp') => void;
  onNewChat?: () => void;
  onStreamingChange?: (threadId: string, isStreaming: boolean) => void;
  onThreadUpdated?: () => void;
}

interface StreamingState {
  blocks: ContentBlock[];
}

interface QuotaWarningState {
  fallbackReason: 'exhausted' | 'manual';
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

function resolveLocalFileHref(href: string | undefined, projectPath: string | null): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (
    !trimmed ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('mailto:') ||
    trimmed.startsWith('#')
  ) {
    return null;
  }

  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    // keep raw if malformed URI encoding
  }

  // Strip line/heading anchor (#L10-L20, etc.)
  const hashIdx = decoded.indexOf('#');
  if (hashIdx !== -1) {
    decoded = decoded.slice(0, hashIdx);
  }

  if (decoded.startsWith('file:///')) {
    decoded = decoded.slice('file:///'.length);
    // If POSIX path had an extra leading slash or Windows drive, normalize
    if (!/^[a-zA-Z]:/.test(decoded) && !decoded.startsWith('/')) {
      decoded = `/${decoded}`;
    }
  } else if (decoded.startsWith('file://')) {
    decoded = decoded.slice('file://'.length);
  }

  const normalized = decoded.replace(/\\/g, '/');
  if (!normalized) return null;

  if (projectPath) {
    const normRoot = projectPath.replace(/\\/g, '/').replace(/\/+$/, '');
    if (normalized.toLowerCase().startsWith(`${normRoot.toLowerCase()}/`)) {
      return normalized.slice(normRoot.length + 1);
    }
  }

  return normalized;
}

function renderBlocks(
  blocks: ContentBlock[],
  onOpenFile: (path: string) => void,
  projectPath: string | null,
) {
  const resultsById = new Map<string, Extract<ContentBlock, { type: 'tool_result' }>>();
  for (const b of blocks) {
    if (b.type === 'tool_result') {
      resultsById.set(b.toolUseId, b);
    }
  }

  const mdComponents = {
    a: ({ href, children, ...rest }: ComponentPropsWithoutRef<'a'>) => {
      const localPath = resolveLocalFileHref(href, projectPath);
      if (localPath) {
        return (
          <button
            type="button"
            className="md-file-link"
            title={`Open ${localPath}`}
            onClick={() => onOpenFile(localPath)}
          >
            {children}
          </button>
        );
      }
      return (
        <a href={href} target="_blank" rel="noreferrer" {...rest}>
          {children}
        </a>
      );
    },
  };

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
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          urlTransform={(url) => url}
          components={mdComponents}
        >
          {block.text}
        </ReactMarkdown>
      </div>
    );
  });
}

export function ChatPane({
  project,
  projects,
  thread,
  selectedProvider,
  selectedModel,
  permissionMode,
  onProviderChange,
  onModelChange,
  onModelSelect,
  onPermissionModeChange,
  onSelectProject,
  leftOpen,
  rightOpen,
  onToggleLeft,
  onToggleRight,
  onOpenFolderPicker,
  onEnsureThread,
  onForkCreated,
  onOpenFile,
  onOpenUsage,
  onOpenSettings,
  onNewChat,
  onStreamingChange,
  onThreadUpdated,
}: ChatPaneProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [streaming, setStreaming] = useState<StreamingState | null>(null);
  const [prompt, setPrompt] = useState('');
  const [interimVoice, setInterimVoice] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [forkingMode, setForkingMode] = useState<{ messageId: string; useWorktree: boolean } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [rewindingId, setRewindingId] = useState<string | null>(null);
  const [pendingRewindMsg, setPendingRewindMsg] = useState<Message | null>(null);
  const [msgContextMenu, setMsgContextMenu] = useState<{
    message: Message;
    x: number;
    y: number;
  } | null>(null);

  const [modelCatalog, setModelCatalog] = useState<ModelCatalog>(FALLBACK_MODELS);
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [btwQuestion, setBtwQuestion] = useState<string | null>(null);
  const [executionMode, setExecutionMode] = useState<ExecutionMode>('cli');
  const [quotaWarning, setQuotaWarning] = useState<QuotaWarningState | null>(null);
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);

  const lastSentPromptRef = useRef<string>('');
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const folderMenuRef = useRef<HTMLDivElement | null>(null);
  const msgMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (thread?.id) {
      onStreamingChange?.(thread.id, Boolean(streaming));
    }
  }, [onStreamingChange, streaming, thread?.id]);

  useEffect(() => {
    if (!pendingRewindMsg) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingRewindMsg(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingRewindMsg]);

  useEffect(() => {
    if (!msgContextMenu) return;
    const onMouseDown = (e: globalThis.MouseEvent) => {
      if (msgMenuRef.current && !msgMenuRef.current.contains(e.target as Node)) {
        setMsgContextMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMsgContextMenu(null);
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [msgContextMenu]);

  useEffect(() => {
    if (!folderMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (folderMenuRef.current && !folderMenuRef.current.contains(e.target as Node)) {
        setFolderMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFolderMenuOpen(false);
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [folderMenuOpen]);

  useEffect(() => {
    api
      .getModels()
      .then((catalog) => {
        if (catalog && Array.isArray(catalog.agy) && Array.isArray(catalog.claude)) {
          setModelCatalog(catalog);
        }
      })
      .catch(() => {
        // keep built-in fallback catalog
      });
  }, []);

  useEffect(() => {
    api
      .listSkills(project?.path ?? null)
      .then((list) => setSkills(list))
      .catch(() => setSkills([]));
  }, [project?.path]);

  useEffect(() => {
    if (thread) {
      setExecutionMode('cli');
      setQuotaWarning(null);
    }
  }, [thread?.id]);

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
          fallbackReason: 'exhausted',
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
      const trimmed = text.trim();
      if (!trimmed || streaming) return;

      if (!project) {
        onOpenFolderPicker();
        return;
      }

      const targetThread = thread ?? (await onEnsureThread(selectedProvider, selectedModel));
      if (!targetThread) return;

      setError(null);
      setQuotaWarning(null);
      lastSentPromptRef.current = trimmed;
      if (trimmed === prompt.trim()) {
        setPrompt('');
      }
      setStreaming({ blocks: [] });

      try {
        const { userMessage } = await api.sendMessage(targetThread.id, {
          content: trimmed,
          provider: selectedProvider,
          model: selectedModel,
          permissionMode,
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
    [
      onEnsureThread,
      onOpenFolderPicker,
      permissionMode,
      project,
      prompt,
      selectedModel,
      selectedProvider,
      streaming,
      thread,
    ],
  );

  const slashMatch = prompt.startsWith('/') && !prompt.includes(' ') && !prompt.includes('\n');
  const slashQuery = slashMatch ? prompt.slice(1) : '';
  const slashItems = slashMatch && !slashDismissed ? getFilteredSlashItems(slashQuery, skills) : [];

  useEffect(() => {
    setSlashIndex(0);
    setSlashDismissed(false);
  }, [prompt]);

  const executeSlashCommand = async (raw: string): Promise<boolean> => {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('/')) return false;

    const spaceIdx = trimmed.indexOf(' ');
    const cmdName = (spaceIdx === -1 ? trimmed.slice(1) : trimmed.slice(1, spaceIdx)).toLowerCase();
    const arg = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();

    if (cmdName === 'btw') {
      if (!project) {
        onOpenFolderPicker();
        return true;
      }
      setPrompt('');
      setBtwQuestion(arg);
      return true;
    }

    if (cmdName === 'clear') {
      setPrompt('');
      onNewChat?.();
      return true;
    }

    if (cmdName === 'usage') {
      setPrompt('');
      onOpenUsage?.();
      return true;
    }

    if (cmdName === 'mcp') {
      setPrompt('');
      onOpenSettings?.('mcp');
      return true;
    }

    if (cmdName === 'fork' || cmdName === 'worktree') {
      if (!thread || messages.length === 0) {
        setError('Send at least one message before forking this thread.');
        return true;
      }
      const lastMsg = messages[messages.length - 1];
      setPrompt('');
      try {
        const forked = await api.forkThread(thread.id, {
          fromMessageId: lastMsg.id,
          title: arg || undefined,
          useWorktree: cmdName === 'worktree',
        });
        onForkCreated(forked);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to fork thread');
      }
      return true;
    }

    const matchedSkill = skills.find((s) => s.name.toLowerCase() === cmdName);
    if (matchedSkill) {
      // Keep the user message compact as `/skill-name ...`; the backend expands SKILL.md inline before calling the provider.
      const cleanPrompt = arg ? `/${matchedSkill.name} ${arg}` : `/${matchedSkill.name}`;
      void sendWithMode(cleanPrompt, executionMode, executionMode === 'api');
      setPrompt('');
      return true;
    }

    return false;
  };

  const handleSelectSlashItem = (item: SlashMenuItem) => {
    if (item.kind === 'command') {
      if (!item.command.takesArg) {
        void executeSlashCommand(`/${item.command.name}`);
      } else {
        setPrompt(`/${item.command.name} `);
      }
    } else {
      setPrompt(`/${item.skill.name} `);
    }
  };

  const handleSend = () => {
    if (prompt.trim().startsWith('/')) {
      void executeSlashCommand(prompt).then((handled) => {
        if (!handled) {
          void sendWithMode(prompt, executionMode, executionMode === 'api');
        }
      });
      return;
    }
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

  const handleSelectModel = (nextProvider: ProviderName, nextModel: string) => {
    if (onModelSelect) {
      onModelSelect(nextProvider, nextModel);
    } else {
      onProviderChange(nextProvider);
      onModelChange(nextModel);
    }
  };

  const headerBar = (
    <div className="chat-header">
      <div className="chat-header-left">
        <button
          type="button"
          className={`icon-btn ${leftOpen ? 'active-toggle' : ''}`}
          onClick={onToggleLeft}
          title="Toggle Left Sidebar (Ctrl+B)"
        >
          <PanelLeft size={15} />
        </button>
        <span className="chat-thread-title">
          {thread ? thread.title || 'Untitled Chat' : project ? project.name : 'Agentic Harness'}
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
        <button
          type="button"
          className={`icon-btn ${rightOpen ? 'active-toggle' : ''}`}
          onClick={onToggleRight}
          title="Toggle Right Panel (Ctrl+Shift+B)"
        >
          <PanelRight size={15} />
        </button>
      </div>
    </div>
  );

  const composerElement = (
    <div className="chat-composer-inner" style={{ position: 'relative' }}>
      {slashItems.length > 0 && (
        <SlashCommandMenu
          items={slashItems}
          activeIndex={slashIndex}
          onHoverIndex={setSlashIndex}
          onSelect={handleSelectSlashItem}
        />
      )}
      {quotaWarning && (
        <div
          className={`quota-warning-banner ${quotaWarning.fallbackReason === 'manual' ? 'neutral' : ''}`}
        >
          <div className="quota-warning-text">
            {quotaWarning.fallbackReason === 'manual' ? (
              <KeyRound size={15} style={{ flexShrink: 0, color: 'var(--accent)' }} />
            ) : (
              <AlertTriangle size={15} style={{ flexShrink: 0, color: 'var(--warning)' }} />
            )}
            <div>
              {quotaWarning.fallbackReason === 'manual' ? (
                <>
                  <strong>Switch to API Key mode?</strong> Requests will be billed to your configured
                  API key.
                </>
              ) : (
                <>
                  <strong>
                    Subscription quota exhausted for <code>{quotaWarning.provider}</code>.
                  </strong>{' '}
                  Confirm before spending API credits.
                </>
              )}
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
                  ? 'Confirm and switch to API key'
                  : 'Configure an API key in Settings first'
              }
            >
              <KeyRound size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} />
              {quotaWarning.fallbackReason === 'manual' ? 'Switch to API Key' : 'Send via API Key'}
            </button>
            <button
              type="button"
              className="btn"
              onClick={handleDismissQuotaWarning}
            >
              {quotaWarning.fallbackReason === 'manual' ? 'Cancel' : 'Dismiss / Back to CLI'}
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
          placeholder={
            project
              ? `Message ${selectedProvider === 'claude' ? 'Claude' : 'Antigravity'} in ${project.name}...`
              : 'Choose a folder or type a prompt to get started...'
          }
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (slashItems.length > 0) {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSlashIndex((i) => (i + 1) % slashItems.length);
                return;
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSlashIndex((i) => (i - 1 + slashItems.length) % slashItems.length);
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setSlashDismissed(true);
                return;
              }
              if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                e.preventDefault();
                const picked = slashItems[slashIndex];
                if (picked) handleSelectSlashItem(picked);
                return;
              }
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
        />
        <div className="composer-footer">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flexWrap: 'wrap' }}>
            <VoiceButton
              onFinalTranscript={(text) =>
                setPrompt((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text))
              }
              onInterimTranscript={setInterimVoice}
            />

            <div ref={folderMenuRef} className="folder-switcher">
              <button
                type="button"
                className="folder-pill"
                onClick={() => {
                  if (projects.length === 0) {
                    onOpenFolderPicker();
                  } else {
                    setFolderMenuOpen((v) => !v);
                  }
                }}
                title={project ? project.path : 'Select working folder'}
              >
                <FolderOpen size={12} />
                <span>{project ? project.name : 'Select folder...'}</span>
              </button>

              {folderMenuOpen && (
                <div className="folder-switcher-popover">
                  <div className="model-section-hdr">Open Folders</div>
                  {projects.map((p) => {
                    const isActive = p.id === project?.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={`folder-switcher-item ${isActive ? 'active' : ''}`}
                        onClick={() => {
                          onSelectProject(p.id);
                          setFolderMenuOpen(false);
                        }}
                        title={p.path}
                      >
                        <FolderOpen size={13} style={{ flexShrink: 0, color: 'var(--accent)' }} />
                        <span
                          style={{
                            flex: 1,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {p.name}
                        </span>
                        {isActive && <Check size={13} style={{ color: 'var(--accent)' }} />}
                      </button>
                    );
                  })}
                  <div className="folder-switcher-divider" />
                  <button
                    type="button"
                    className="folder-switcher-item"
                    onClick={() => {
                      setFolderMenuOpen(false);
                      onOpenFolderPicker();
                    }}
                  >
                    <FolderPlus size={13} style={{ flexShrink: 0, color: 'var(--accent)' }} />
                    <span>Open another folder...</span>
                  </button>
                </div>
              )}
            </div>

            <ModelSelector
              provider={selectedProvider}
              model={selectedModel}
              catalog={modelCatalog}
              onSelect={handleSelectModel}
            />

            <PermissionSelector
              value={permissionMode}
              onChange={onPermissionModeChange}
            />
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
  );

  const handleCopyMessage = async (msg: Message) => {
    const text =
      msg.content ||
      (msg.blocks ?? [])
        .filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text')
        .map((b) => b.text)
        .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(msg.id);
      setTimeout(() => {
        setCopiedId((cur) => (cur === msg.id ? null : cur));
      }, 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleRewindMessage = async (msg: Message) => {
    if (!thread || streaming) return;
    setRewindingId(msg.id);
    setError(null);
    try {
      const res = await api.rewindThread(thread.id, msg.id);
      setMessages(res.messages);
      setPrompt(res.removedContent);
      onThreadUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rewind thread');
    } finally {
      setRewindingId(null);
    }
  };

  const openUserMsgMenu = (e: ReactMouseEvent, msg: Message) => {
    e.preventDefault();
    const x = Math.min(e.clientX, window.innerWidth - 170);
    const y = Math.min(e.clientY, window.innerHeight - 100);
    setMsgContextMenu({ message: msg, x, y });
  };

  const showWelcome = !project || !thread || (messages.length === 0 && !streaming);

  return (
    <>
      {headerBar}

      {showWelcome ? (
        <div className="chat-welcome">
          <div className="chat-welcome-inner">
            <h1 className="chat-welcome-title">What are we building?</h1>
            {composerElement}
          </div>
        </div>
      ) : (
        <>
          <div className="chat-messages" ref={scrollRef}>

            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`msg-row ${msg.role}`}
                onContextMenu={msg.role === 'user' ? (e) => openUserMsgMenu(e, msg) : undefined}
              >
                <div className="msg-body">
                  {msg.role === 'user' ? (
                    <div className="msg-markdown">
                      {(() => {
                        const trimmed = msg.content.trim();
                        const m = trimmed.match(/^(\/[a-zA-Z0-9_-]+)([\s\S]*)$/);
                        const skillName = m ? m[1].slice(1).toLowerCase() : '';
                        const matchedSkill = skillName
                          ? skills.find((s) => s.name.toLowerCase() === skillName)
                          : undefined;
                        if (m && matchedSkill) {
                          return (
                            <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                              <button
                                type="button"
                                className="md-file-link"
                                style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}
                                title={`Open ${matchedSkill.name} (${matchedSkill.path})`}
                                onClick={() => onOpenFile(matchedSkill.path)}
                              >
                                {m[1]}
                              </button>
                              {m[2]}
                            </p>
                          );
                        }
                        return (
                          <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{msg.content}</p>
                        );
                      })()}
                    </div>
                  ) : msg.blocks && msg.blocks.length > 0 ? (
                    renderBlocks(msg.blocks, onOpenFile, project.path)
                  ) : (
                    <div className="msg-markdown">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        urlTransform={(url) => url}
                        components={{
                          a: ({ href, children, ...rest }) => {
                            const localPath = resolveLocalFileHref(href, project.path);
                            if (localPath) {
                              return (
                                <button
                                  type="button"
                                  className="md-file-link"
                                  title={`Open ${localPath}`}
                                  onClick={() => onOpenFile(localPath)}
                                >
                                  {children}
                                </button>
                              );
                            }
                            return (
                              <a href={href} target="_blank" rel="noreferrer" {...rest}>
                                {children}
                              </a>
                            );
                          },
                        }}
                      >
                        {msg.content}
                      </ReactMarkdown>
                    </div>
                  )}
                </div>

                {msg.role === 'user' ? (
                  <div className="msg-footer-actions">
                    <button
                      type="button"
                      className="fork-btn"
                      onClick={() => void handleCopyMessage(msg)}
                      title="Copy message"
                    >
                      {copiedId === msg.id ? <Check size={11} /> : <Copy size={11} />}
                      <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      className="fork-btn"
                      disabled={Boolean(streaming) || rewindingId === msg.id}
                      onClick={() => setPendingRewindMsg(msg)}
                      title="Rewind conversation to this message and edit"
                    >
                      <RotateCcw size={11} />
                      <span>{rewindingId === msg.id ? 'Rewinding...' : 'Rewind'}</span>
                    </button>
                  </div>
                ) : msg.role === 'assistant' ? (
                  <div className="msg-footer-actions">
                    <button
                      type="button"
                      className="fork-btn"
                      onClick={() => void handleCopyMessage(msg)}
                      title="Copy response"
                    >
                      {copiedId === msg.id ? <Check size={11} /> : <Copy size={11} />}
                      <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                    </button>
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
                ) : null}
              </div>
            ))}

            {streaming && (
              <div className="msg-row assistant">
                <div className="msg-body">
                  {streaming.blocks.length > 0 ? (
                    renderBlocks(streaming.blocks, onOpenFile, project.path)
                  ) : (
                    <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                      Thinking...
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="chat-composer">{composerElement}</div>
        </>
      )}

      {msgContextMenu && (
        <div
          ref={msgMenuRef}
          className="context-menu"
          style={{ top: msgContextMenu.y, left: msgContextMenu.x }}
        >
          <button
            type="button"
            className="context-menu-item"
            disabled={Boolean(streaming)}
            onClick={() => {
              const m = msgContextMenu.message;
              setMsgContextMenu(null);
              setPendingRewindMsg(m);
            }}
          >
            <RotateCcw size={13} />
            <span>Rewind to here</span>
          </button>
          <button
            type="button"
            className="context-menu-item"
            onClick={() => {
              const m = msgContextMenu.message;
              setMsgContextMenu(null);
              void handleCopyMessage(m);
            }}
          >
            <Copy size={13} />
            <span>Copy</span>
          </button>
        </div>
      )}

      {pendingRewindMsg && (
        <div
          className="modal-backdrop"
          onClick={() => setPendingRewindMsg(null)}
        >
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rewind-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="rewind-modal-title" className="modal-title">
              Rewind conversation?
            </h3>
            <p
              style={{
                margin: 0,
                fontSize: 12.5,
                lineHeight: 1.5,
                color: 'var(--text-muted)',
              }}
            >
              This will remove this message and all replies after it, and place your prompt back into the composer.
            </p>
            <div className="modal-footer">
              <button
                type="button"
                className="btn"
                onClick={() => setPendingRewindMsg(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn"
                disabled={Boolean(streaming) || rewindingId === pendingRewindMsg.id}
                onClick={() => {
                  const target = pendingRewindMsg;
                  setPendingRewindMsg(null);
                  void handleRewindMessage(target);
                }}
                style={{
                  background: 'var(--danger, #e5484d)',
                  borderColor: 'var(--danger, #e5484d)',
                  color: '#ffffff',
                  fontWeight: 600,
                }}
              >
                Rewind
              </button>
            </div>
          </div>
        </div>
      )}

      {btwQuestion !== null && project && (
        <BtwModal
          projectId={project.id}
          activeThreadId={thread?.id ?? null}
          lastMessageId={messages.length > 0 ? messages[messages.length - 1].id : null}
          provider={selectedProvider}
          model={selectedModel}
          permissionMode={permissionMode}
          initialQuestion={btwQuestion}
          onClose={() => setBtwQuestion(null)}
        />
      )}
    </>
  );
}
