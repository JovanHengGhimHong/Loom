export type ProviderName = 'claude' | 'agy';
export type ExecutionMode = 'cli' | 'api';

export interface Project {
  id: string;
  name: string;
  path: string;
  createdAt: string;
}

export interface Thread {
  id: string;
  projectId: string;
  parentThreadId: string | null;
  forkFromMessageId: string | null;
  worktreePath?: string | null;
  title: string;
  provider: ProviderName;
  model?: string | null;
  permissionMode?: PermissionMode;
  cliSessionId: string | null;
  pinned?: boolean;
  archived?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; content: string; isError?: boolean };

export interface Message {
  id: string;
  threadId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  blocks: ContentBlock[];
  createdAt: string;
}

export type ChatStreamEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'thinking_delta'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; content: string; isError?: boolean }
  | { type: 'session'; cliSessionId: string }
  | { type: 'usage'; inputTokens?: number; outputTokens?: number; costUsd?: number }
  | {
      type: 'quota_exhausted';
      provider: ProviderName;
      reason: string;
      hasApiKey: boolean;
    }
  | {
      type: 'worker_done';
      workerId: string;
      role: string;
      status: WorkerStatus;
      summary: string;
    }
  | { type: 'done'; message: Message }
  | { type: 'error'; message: string };

export interface UsageLimitItem {
  label: string;
  remainingPercent: number;
  resetsAt?: string;
}

export interface UsageProbeResult {
  provider: ProviderName;
  ok: boolean;
  limits?: UsageLimitItem[];
  parsed?: unknown;
  rawOutput: string;
  error?: string;
  checkedAt: string;
}

export interface ApiUsageSummary {
  totalCostUsd: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  byProvider: Record<
    string,
    { costUsd: number; inputTokens: number; outputTokens: number; runs: number }
  >;
}

export type VoiceEngine = 'local-whisper' | 'web-speech' | 'gemini';
export type WhisperModelId = 'tiny.en' | 'base.en' | 'small.en';

export interface VoiceConfig {
  engine: VoiceEngine;
  whisperModel?: WhisperModelId;
  language?: string;
}

export interface MaskedProviderConfig {
  cliPath?: string;
  defaultModel?: string;
  hasKey: boolean;
  keyLast4?: string;
}

export interface MaskedHarnessConfig {
  defaultProvider: ProviderName;
  theme?: 'dark' | 'light' | 'system';
  providers: {
    claude: MaskedProviderConfig;
    agy: MaskedProviderConfig;
  };
  voice?: VoiceConfig;
}

export interface UpdateHarnessConfigPayload {
  defaultProvider?: ProviderName;
  theme?: 'dark' | 'light' | 'system';
  providers?: {
    claude?: { cliPath?: string; apiKey?: string; defaultModel?: string };
    agy?: { cliPath?: string; apiKey?: string; defaultModel?: string };
  };
  voice?: VoiceConfig;
}

export type WorkerKind = 'task' | 'subagent';
export type WorkerStatus = 'running' | 'done' | 'failed' | 'cancelled';

export interface WorkerRecord {
  id: string;
  kind: WorkerKind;
  label: string;
  role?: string;
  command?: string;
  prompt?: string;
  provider?: ProviderName;
  cwd: string;
  threadId?: string | null;
  status: WorkerStatus;
  logs: string[];
  summary?: string;
  exitCode?: number | null;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string | null;
}

export type WorkerWsEvent =
  | { type: 'snapshot'; workers: WorkerRecord[] }
  | { type: 'worker_update'; worker: WorkerRecord }
  | { type: 'worker_log'; workerId: string; chunk: string }
  | {
      type: 'worker_done';
      workerId: string;
      role: string;
      status: WorkerStatus;
      summary: string;
    };

export interface McpServerConfig {
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  enabled?: boolean;
}

export interface McpConfigFile {
  mcpServers: Record<string, McpServerConfig>;
}

export interface MergedMcpResponse {
  global: McpConfigFile;
  project: McpConfigFile;
  merged: McpConfigFile;
}

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export interface McpTestResult {
  ok: boolean;
  tools?: McpToolInfo[];
  error?: string;
}

export interface FolderEntry {
  name: string;
  path: string;
}

export interface FolderBrowseResult {
  currentPath: string;
  parentPath: string | null;
  homePath: string;
  dirs: FolderEntry[];
}

export interface ModelCatalogEntry {
  id: string;
  label: string;
}

export interface ModelCatalog {
  agy: ModelCatalogEntry[];
  claude: ModelCatalogEntry[];
}

export type PermissionMode = 'request_review' | 'auto_decide' | 'turbo';

export interface SkillInfo {
  name: string;
  description: string;
  scope: 'project' | 'global';
  path: string;
  source: string;
}
