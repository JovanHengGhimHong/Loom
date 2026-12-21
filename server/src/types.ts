export type ProviderId = 'claude' | 'agy';

export type ExecutionMode = 'cli' | 'api';

export type PermissionMode = 'request_review' | 'auto_decide' | 'turbo';

export type ThemePreference = 'dark' | 'light' | 'system';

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
  ownsWorktree?: boolean;
  title: string;
  provider: ProviderId;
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

export type WorkerKind = 'task' | 'subagent';

export type WorkerStatus = 'running' | 'done' | 'failed' | 'cancelled';

export interface WorkerRecord {
  id: string;
  kind: WorkerKind;
  label: string;
  role?: string;
  command?: string;
  prompt?: string;
  provider?: ProviderId;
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

export type ChatStreamEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'thinking_delta'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; content: string; isError?: boolean }
  | { type: 'session'; cliSessionId: string }
  | { type: 'usage'; inputTokens?: number; outputTokens?: number; costUsd?: number }
  | { type: 'quota_exhausted'; provider: ProviderId; reason: string; hasApiKey: boolean }
  | { type: 'worker_done'; workerId: string; role: string; status: WorkerStatus; summary: string }
  | { type: 'done'; message: Message }
  | { type: 'error'; message: string };

export interface FsNode {
  name: string;
  path: string;
  isDir: boolean;
  children?: FsNode[];
}

export type VoiceEngine = 'local-whisper' | 'web-speech' | 'gemini';
export type WhisperModelId = 'tiny.en' | 'base.en' | 'small.en';

export interface VoiceConfig {
  engine: VoiceEngine;
  whisperModel?: WhisperModelId;
  language?: string;
}

export interface ProviderConfig {
  cliPath?: string;
  apiKey?: string;
  defaultModel?: string;
}

export interface HarnessConfig {
  defaultProvider: ProviderId;
  theme?: ThemePreference;
  providers: {
    claude: ProviderConfig;
    agy: ProviderConfig;
  };
  voice?: VoiceConfig;
}

export interface MaskedProviderConfig {
  cliPath?: string;
  defaultModel?: string;
  hasKey: boolean;
  keyLast4?: string;
  apiKeyLast4: string | null;
}

export interface MaskedHarnessConfig {
  defaultProvider: ProviderId;
  theme: ThemePreference;
  providers: {
    claude: MaskedProviderConfig;
    agy: MaskedProviderConfig;
  };
  voice: VoiceConfig;
}

export interface UsageLimitItem {
  label: string;
  remainingPercent: number;
  resetsAt?: string;
}

export interface UsageProbeResult {
  provider: ProviderId;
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
    {
      costUsd: number;
      inputTokens: number;
      outputTokens: number;
      runs: number;
    }
  >;
}

export interface ModelOption {
  id: string;
  label: string;
}

export interface ModelCatalog {
  agy: ModelOption[];
  claude: ModelOption[];
}

export interface SkillInfo {
  name: string;
  description: string;
  scope: 'project' | 'global';
  path: string;
  source: string;
}
