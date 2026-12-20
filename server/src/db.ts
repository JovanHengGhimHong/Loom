import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensureHarnessHomeDir } from './config.js';
import type {
  ApiUsageSummary,
  ContentBlock,
  ExecutionMode,
  Message,
  PermissionMode,
  Project,
  ProviderId,
  Thread,
} from './types.js';

const dbDir = ensureHarnessHomeDir();
export const DB_PATH = path.join(dbDir, 'state.json');
const LEGACY_SQLITE_PATH = path.join(dbDir, 'state.db');

interface UsageLogEntry {
  id: string;
  threadId: string;
  provider: ProviderId;
  mode: ExecutionMode;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  createdAt: string;
}

interface StateStore {
  projects: Project[];
  threads: Thread[];
  messages: Message[];
  usageLogs: UsageLogEntry[];
}

function emptyState(): StateStore {
  return {
    projects: [],
    threads: [],
    messages: [],
    usageLogs: [],
  };
}

function loadState(): StateStore {
  ensureHarnessHomeDir();
  if (!fs.existsSync(DB_PATH)) {
    if (fs.existsSync(LEGACY_SQLITE_PATH)) {
      console.warn(
        `[db] Legacy SQLite database detected at ${LEGACY_SQLITE_PATH} with no state.json; leaving state.db untouched.`
      );
    }
    return emptyState();
  }
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StateStore>;
    return {
      projects: Array.isArray(parsed.projects) ? parsed.projects : [],
      threads: Array.isArray(parsed.threads)
        ? parsed.threads.map((t) => ({
            ...t,
            parentThreadId: t.parentThreadId ?? null,
            forkFromMessageId: t.forkFromMessageId ?? null,
            worktreePath: t.worktreePath ?? null,
            ownsWorktree:
              typeof t.ownsWorktree === 'boolean' ? t.ownsWorktree : Boolean(t.worktreePath),
            cliSessionId: t.cliSessionId ?? null,
            provider: t.provider === 'claude' ? 'claude' : 'agy',
            model: typeof t.model === 'string' && t.model.trim() ? t.model.trim() : null,
            pinned: Boolean(t.pinned),
            archived: Boolean(t.archived),
          }))
        : [],
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      usageLogs: Array.isArray(parsed.usageLogs) ? parsed.usageLogs : [],
    };
  } catch (err) {
    const backupPath = `${DB_PATH}.corrupt.${Date.now()}`;
    try {
      fs.copyFileSync(DB_PATH, backupPath);
      console.error(
        `[db] Failed to parse state file at ${DB_PATH}; backed up unreadable file to ${backupPath}:`,
        err
      );
    } catch (backupErr) {
      console.error(
        `[db] Failed to parse state file at ${DB_PATH} and could not create backup:`,
        backupErr
      );
      throw err;
    }
    return emptyState();
  }
}

let state: StateStore = loadState();
let persistTimer: NodeJS.Timeout | null = null;
let persistDirty = false;
let writeChain: Promise<void> = Promise.resolve();

async function writeStateAsync(serialized: string): Promise<void> {
  ensureHarnessHomeDir();
  const tmpPath = `${DB_PATH}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.promises.writeFile(tmpPath, serialized, 'utf8');
    await fs.promises.rename(tmpPath, DB_PATH);
  } catch {
    try {
      await fs.promises.unlink(tmpPath).catch(() => undefined);
    } catch {
      // ignore cleanup error
    }
    await fs.promises.writeFile(DB_PATH, serialized, 'utf8');
  }
}

export function flushStateSync(): void {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (!persistDirty) {
    return;
  }
  persistDirty = false;
  ensureHarnessHomeDir();
  const serialized = JSON.stringify(state, null, 2);
  const tmpPath = `${DB_PATH}.${process.pid}.sync.tmp`;
  try {
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    fs.renameSync(tmpPath, DB_PATH);
  } catch {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // ignore cleanup error
    }
    fs.writeFileSync(DB_PATH, serialized, 'utf8');
  }
}

function persistState(): void {
  persistDirty = true;
  if (persistTimer) {
    return;
  }
  persistTimer = setTimeout(() => {
    persistTimer = null;
    if (!persistDirty) return;
    persistDirty = false;
    const serialized = JSON.stringify(state, null, 2);
    writeChain = writeChain
      .then(() => writeStateAsync(serialized))
      .catch((err) => {
        console.error('[db] Failed to persist state asynchronously:', err);
      });
  }, 25);
}

process.once('beforeExit', () => flushStateSync());
process.once('SIGINT', () => {
  flushStateSync();
  process.exit(0);
});
process.once('SIGTERM', () => {
  flushStateSync();
  process.exit(0);
});

export function listProjects(): Project[] {
  return [...state.projects].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getProjectById(id: string): Project | null {
  return state.projects.find((p) => p.id === id) ?? null;
}

export function createProject(name: string, projectPath: string): Project {
  const normalizedPath = path.resolve(projectPath);
  const cmp = process.platform === 'win32' ? normalizedPath.toLowerCase() : normalizedPath;
  const duplicate = state.projects.some(
    (p) => (process.platform === 'win32' ? p.path.toLowerCase() : p.path) === cmp
  );
  if (duplicate) {
    throw new Error('UNIQUE constraint failed: projects.path');
  }

  const project: Project = {
    id: crypto.randomUUID(),
    name,
    path: normalizedPath,
    createdAt: new Date().toISOString(),
  };
  state.projects.push(project);
  persistState();
  return { ...project };
}

export function deleteProject(id: string): boolean {
  const before = state.projects.length;
  state.projects = state.projects.filter((p) => p.id !== id);
  if (state.projects.length === before) {
    return false;
  }

  const removedThreadIds = new Set(
    state.threads.filter((t) => t.projectId === id).map((t) => t.id)
  );
  state.threads = state.threads.filter((t) => t.projectId !== id);
  state.messages = state.messages.filter((m) => !removedThreadIds.has(m.threadId));
  state.usageLogs = state.usageLogs.filter((u) => !removedThreadIds.has(u.threadId));
  persistState();
  return true;
}

export function listThreadsByProject(projectId: string): Thread[] {
  return state.threads
    .filter((t) => t.projectId === projectId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((t) => ({ ...t }));
}

export function getThreadById(id: string): Thread | null {
  const found = state.threads.find((t) => t.id === id);
  return found ? { ...found } : null;
}

export function createThread(params: {
  projectId: string;
  title?: string;
  provider?: ProviderId;
  model?: string | null;
  permissionMode?: PermissionMode;
  parentThreadId?: string | null;
  forkFromMessageId?: string | null;
  worktreePath?: string | null;
  ownsWorktree?: boolean;
  cliSessionId?: string | null;
}): Thread {
  const now = new Date().toISOString();
  const worktreePath = params.worktreePath ?? null;
  const thread: Thread = {
    id: crypto.randomUUID(),
    projectId: params.projectId,
    parentThreadId: params.parentThreadId ?? null,
    forkFromMessageId: params.forkFromMessageId ?? null,
    worktreePath,
    ownsWorktree:
      typeof params.ownsWorktree === 'boolean' ? params.ownsWorktree : Boolean(worktreePath),
    title: params.title?.trim() || 'New Chat',
    provider: params.provider === 'claude' ? 'claude' : 'agy',
    model: typeof params.model === 'string' && params.model.trim() ? params.model.trim() : null,
    permissionMode: params.permissionMode ?? 'request_review',
    cliSessionId: params.cliSessionId ?? null,
    pinned: false,
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  state.threads.push(thread);
  persistState();
  return { ...thread };
}

export function updateThreadSession(threadId: string, cliSessionId: string): void {
  const thread = state.threads.find((t) => t.id === threadId);
  if (!thread) return;
  thread.cliSessionId = cliSessionId;
  thread.updatedAt = new Date().toISOString();
  persistState();
}

export function updateThreadProvider(threadId: string, provider: ProviderId): void {
  const thread = state.threads.find((t) => t.id === threadId);
  if (!thread) return;
  thread.provider = provider;
  thread.updatedAt = new Date().toISOString();
  persistState();
}

export function updateThreadModel(threadId: string, provider: ProviderId, model?: string | null): void {
  const thread = state.threads.find((t) => t.id === threadId);
  if (!thread) return;
  thread.provider = provider;
  if (model !== undefined) {
    thread.model = typeof model === 'string' && model.trim() ? model.trim() : null;
  }
  thread.updatedAt = new Date().toISOString();
  persistState();
}

export function updateThreadTitle(threadId: string, title: string): void {
  const thread = state.threads.find((t) => t.id === threadId);
  if (!thread) return;
  thread.title = title;
  thread.updatedAt = new Date().toISOString();
  persistState();
}

export function updateThread(
  threadId: string,
  patch: { title?: string; pinned?: boolean; archived?: boolean; permissionMode?: PermissionMode }
): Thread | null {
  const thread = state.threads.find((t) => t.id === threadId);
  if (!thread) return null;
  if (typeof patch.title === 'string' && patch.title.trim()) {
    thread.title = patch.title.trim();
  }
  if (typeof patch.pinned === 'boolean') {
    thread.pinned = patch.pinned;
  }
  if (typeof patch.archived === 'boolean') {
    thread.archived = patch.archived;
  }
  if (
    patch.permissionMode === 'request_review' ||
    patch.permissionMode === 'auto_decide' ||
    patch.permissionMode === 'turbo'
  ) {
    thread.permissionMode = patch.permissionMode;
  }
  thread.updatedAt = new Date().toISOString();
  persistState();
  return { ...thread };
}

export function rewindThread(
  threadId: string,
  messageId: string
): { removedContent: string; messages: Message[] } | null {
  const thread = state.threads.find((t) => t.id === threadId);
  if (!thread) return null;

  const threadMessages = state.messages.filter((m) => m.threadId === threadId);
  const targetIdx = threadMessages.findIndex((m) => m.id === messageId);
  if (targetIdx === -1) return null;

  const removedContent = threadMessages[targetIdx].content;
  const idsToRemove = new Set(threadMessages.slice(targetIdx).map((m) => m.id));
  state.messages = state.messages.filter((m) => !idsToRemove.has(m.id));

  // Clear cliSessionId so the CLI does not replay truncated context on the next turn
  thread.cliSessionId = null;
  thread.updatedAt = new Date().toISOString();
  persistState();

  return {
    removedContent,
    messages: listMessagesByThread(threadId),
  };
}

export function updateThreadWorktree(threadId: string, worktreePath: string | null): void {
  const thread = state.threads.find((t) => t.id === threadId);
  if (!thread) return;
  thread.worktreePath = worktreePath;
  if (!worktreePath) {
    thread.ownsWorktree = false;
  }
  thread.updatedAt = new Date().toISOString();
  persistState();
}

export function isWorktreeReferencedByOtherThread(
  worktreePath: string,
  excludeThreadId: string
): boolean {
  const isWin = process.platform === 'win32';
  const targetCmp = isWin ? path.resolve(worktreePath).toLowerCase() : path.resolve(worktreePath);
  return state.threads.some((t) => {
    if (t.id === excludeThreadId || !t.worktreePath) return false;
    const cmp = isWin ? path.resolve(t.worktreePath).toLowerCase() : path.resolve(t.worktreePath);
    return cmp === targetCmp;
  });
}

export function touchThread(threadId: string): void {
  const thread = state.threads.find((t) => t.id === threadId);
  if (!thread) return;
  thread.updatedAt = new Date().toISOString();
  persistState();
}

export function deleteThread(id: string): boolean {
  const before = state.threads.length;
  state.threads = state.threads.filter((t) => t.id !== id);
  if (state.threads.length === before) {
    return false;
  }

  for (const t of state.threads) {
    if (t.parentThreadId === id) {
      t.parentThreadId = null;
    }
  }
  state.messages = state.messages.filter((m) => m.threadId !== id);
  state.usageLogs = state.usageLogs.filter((u) => u.threadId !== id);
  persistState();
  return true;
}

export function listMessagesByThread(threadId: string): Message[] {
  return state.messages
    .filter((m) => m.threadId === threadId)
    .map((m) => ({ ...m, blocks: [...m.blocks] }));
}

export function createMessage(params: {
  threadId: string;
  role: Message['role'];
  content: string;
  blocks: ContentBlock[];
  createdAt?: string;
}): Message {
  const message: Message = {
    id: crypto.randomUUID(),
    threadId: params.threadId,
    role: params.role,
    content: params.content,
    blocks: [...params.blocks],
    createdAt: params.createdAt ?? new Date().toISOString(),
  };
  state.messages.push(message);
  const thread = state.threads.find((t) => t.id === params.threadId);
  if (thread) {
    thread.updatedAt = new Date().toISOString();
  }
  persistState();
  return { ...message, blocks: [...message.blocks] };
}

export function forkThread(
  parentThreadId: string,
  fromMessageId: string,
  title?: string,
  worktreePath?: string | null
): Thread | null {
  const parent = getThreadById(parentThreadId);
  if (!parent) {
    return null;
  }
  const messages = listMessagesByThread(parentThreadId);
  const targetIndex = messages.findIndex((m) => m.id === fromMessageId);
  if (targetIndex === -1) {
    return null;
  }

  const copiedMessages = messages.slice(0, targetIndex + 1);
  const forkTitle = title?.trim() || `${parent.title} (fork)`;
  const isNewWorktree = typeof worktreePath === 'string' && worktreePath.trim().length > 0;
  const effectiveWorktreePath = isNewWorktree ? worktreePath : (parent.worktreePath ?? null);
  const child = createThread({
    projectId: parent.projectId,
    parentThreadId: parent.id,
    forkFromMessageId: fromMessageId,
    worktreePath: effectiveWorktreePath,
    ownsWorktree: isNewWorktree,
    title: forkTitle,
    provider: parent.provider,
    model: parent.model ?? null,
    permissionMode: parent.permissionMode ?? 'request_review',
    cliSessionId: null,
  });

  for (const msg of copiedMessages) {
    state.messages.push({
      id: crypto.randomUUID(),
      threadId: child.id,
      role: msg.role,
      content: msg.content,
      blocks: [...msg.blocks],
      createdAt: msg.createdAt,
    });
  }
  persistState();

  return child;
}

export function logUsage(params: {
  threadId: string;
  provider: ProviderId;
  mode?: ExecutionMode;
  model?: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd?: number;
}): void {
  state.usageLogs.push({
    id: crypto.randomUUID(),
    threadId: params.threadId,
    provider: params.provider,
    mode: params.mode ?? 'cli',
    model: params.model ?? null,
    inputTokens: params.inputTokens,
    outputTokens: params.outputTokens,
    costUsd: params.costUsd ?? 0,
    createdAt: new Date().toISOString(),
  });
  persistState();
}

export function getApiUsageSummary(): ApiUsageSummary {
  const byProvider: ApiUsageSummary['byProvider'] = {};
  let totalCostUsd = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;

  for (const entry of state.usageLogs) {
    if (entry.mode !== 'api' && entry.costUsd <= 0) {
      continue;
    }
    const existing = byProvider[entry.provider] ?? {
      costUsd: 0,
      inputTokens: 0,
      outputTokens: 0,
      runs: 0,
    };
    existing.costUsd += entry.costUsd;
    existing.inputTokens += entry.inputTokens;
    existing.outputTokens += entry.outputTokens;
    existing.runs += 1;
    byProvider[entry.provider] = existing;

    totalCostUsd += entry.costUsd;
    totalInputTokens += entry.inputTokens;
    totalOutputTokens += entry.outputTokens;
  }

  return {
    totalCostUsd,
    totalInputTokens,
    totalOutputTokens,
    byProvider,
  };
}
