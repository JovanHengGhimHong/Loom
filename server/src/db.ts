import crypto from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ensureHarnessHomeDir } from './config.js';
import type { ApiUsageSummary, ContentBlock, ExecutionMode, Message, Project, ProviderId, Thread } from './types.js';

const dbDir = ensureHarnessHomeDir();
export const DB_PATH = path.join(dbDir, 'state.db');

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS threads (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    parent_thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
    fork_from_message_id TEXT,
    worktree_path TEXT,
    title TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'claude',
    cli_session_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    blocks TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS usage_logs (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'cli',
    model TEXT,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_threads_project ON threads(project_id);
  CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_usage_thread ON usage_logs(thread_id);
`);

// Safe migrations for existing state.db created in M1
{
  const cols = db.prepare('PRAGMA table_info(usage_logs)').all() as unknown as Array<{ name: string }>;
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('mode')) {
    db.exec("ALTER TABLE usage_logs ADD COLUMN mode TEXT NOT NULL DEFAULT 'cli'");
  }
  if (!colNames.has('model')) {
    db.exec('ALTER TABLE usage_logs ADD COLUMN model TEXT');
  }
  if (!colNames.has('cost_usd')) {
    db.exec('ALTER TABLE usage_logs ADD COLUMN cost_usd REAL NOT NULL DEFAULT 0');
  }
  const threadCols = db.prepare('PRAGMA table_info(threads)').all() as unknown as Array<{ name: string }>;
  const threadColNames = new Set(threadCols.map((c) => c.name));
  if (!threadColNames.has('worktree_path')) {
    db.exec('ALTER TABLE threads ADD COLUMN worktree_path TEXT');
  }
}

interface ProjectRow {
  id: string;
  name: string;
  path: string;
  created_at: string;
}

interface ThreadRow {
  id: string;
  project_id: string;
  parent_thread_id: string | null;
  fork_from_message_id: string | null;
  worktree_path: string | null;
  title: string;
  provider: string;
  cli_session_id: string | null;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  thread_id: string;
  role: string;
  content: string;
  blocks: string;
  created_at: string;
}

function rowToProject(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    path: row.path,
    createdAt: row.created_at,
  };
}

function rowToThread(row: ThreadRow): Thread {
  return {
    id: row.id,
    projectId: row.project_id,
    parentThreadId: row.parent_thread_id,
    forkFromMessageId: row.fork_from_message_id,
    worktreePath: row.worktree_path ?? null,
    title: row.title,
    provider: (row.provider === 'agy' ? 'agy' : 'claude') as ProviderId,
    cliSessionId: row.cli_session_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToMessage(row: MessageRow): Message {
  let blocks: ContentBlock[] = [];
  try {
    const parsed = JSON.parse(row.blocks) as unknown;
    if (Array.isArray(parsed)) {
      blocks = parsed as ContentBlock[];
    }
  } catch {
    blocks = row.content ? [{ type: 'text', text: row.content }] : [];
  }
  return {
    id: row.id,
    threadId: row.thread_id,
    role: row.role as Message['role'],
    content: row.content,
    blocks,
    createdAt: row.created_at,
  };
}

export function listProjects(): Project[] {
  const rows = db.prepare('SELECT id, name, path, created_at FROM projects ORDER BY created_at DESC').all() as unknown as ProjectRow[];
  return rows.map(rowToProject);
}

export function getProjectById(id: string): Project | null {
  const row = db.prepare('SELECT id, name, path, created_at FROM projects WHERE id = ?').get(id) as unknown as ProjectRow | undefined;
  return row ? rowToProject(row) : null;
}

export function createProject(name: string, projectPath: string): Project {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const normalizedPath = path.resolve(projectPath);
  db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, ?)').run(id, name, normalizedPath, createdAt);
  return { id, name, path: normalizedPath, createdAt };
}

export function deleteProject(id: string): boolean {
  const result = db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  return Number(result.changes) > 0;
}

export function listThreadsByProject(projectId: string): Thread[] {
  const rows = db
    .prepare(
      `SELECT id, project_id, parent_thread_id, fork_from_message_id, worktree_path, title, provider, cli_session_id, created_at, updated_at
       FROM threads WHERE project_id = ? ORDER BY created_at ASC`
    )
    .all(projectId) as unknown as ThreadRow[];
  return rows.map(rowToThread);
}

export function getThreadById(id: string): Thread | null {
  const row = db
    .prepare(
      `SELECT id, project_id, parent_thread_id, fork_from_message_id, worktree_path, title, provider, cli_session_id, created_at, updated_at
       FROM threads WHERE id = ?`
    )
    .get(id) as unknown as ThreadRow | undefined;
  return row ? rowToThread(row) : null;
}

export function createThread(params: {
  projectId: string;
  title?: string;
  provider?: ProviderId;
  parentThreadId?: string | null;
  forkFromMessageId?: string | null;
  worktreePath?: string | null;
  cliSessionId?: string | null;
}): Thread {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const title = params.title?.trim() || 'New Chat';
  const provider: ProviderId = params.provider === 'agy' ? 'agy' : 'claude';
  const parentThreadId = params.parentThreadId ?? null;
  const forkFromMessageId = params.forkFromMessageId ?? null;
  const worktreePath = params.worktreePath ?? null;
  const cliSessionId = params.cliSessionId ?? null;

  db.prepare(
    `INSERT INTO threads (id, project_id, parent_thread_id, fork_from_message_id, worktree_path, title, provider, cli_session_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, params.projectId, parentThreadId, forkFromMessageId, worktreePath, title, provider, cliSessionId, now, now);

  return {
    id,
    projectId: params.projectId,
    parentThreadId,
    forkFromMessageId,
    worktreePath,
    title,
    provider,
    cliSessionId,
    createdAt: now,
    updatedAt: now,
  };
}

export function updateThreadSession(threadId: string, cliSessionId: string): void {
  const now = new Date().toISOString();
  db.prepare('UPDATE threads SET cli_session_id = ?, updated_at = ? WHERE id = ?').run(cliSessionId, now, threadId);
}

export function updateThreadProvider(threadId: string, provider: ProviderId): void {
  const now = new Date().toISOString();
  db.prepare('UPDATE threads SET provider = ?, updated_at = ? WHERE id = ?').run(provider, now, threadId);
}

export function updateThreadTitle(threadId: string, title: string): void {
  const now = new Date().toISOString();
  db.prepare('UPDATE threads SET title = ?, updated_at = ? WHERE id = ?').run(title, now, threadId);
}

export function updateThreadWorktree(threadId: string, worktreePath: string | null): void {
  const now = new Date().toISOString();
  db.prepare('UPDATE threads SET worktree_path = ?, updated_at = ? WHERE id = ?').run(worktreePath, now, threadId);
}

export function touchThread(threadId: string): void {
  const now = new Date().toISOString();
  db.prepare('UPDATE threads SET updated_at = ? WHERE id = ?').run(now, threadId);
}

export function deleteThread(id: string): boolean {
  const result = db.prepare('DELETE FROM threads WHERE id = ?').run(id);
  return Number(result.changes) > 0;
}

export function listMessagesByThread(threadId: string): Message[] {
  const rows = db
    .prepare('SELECT id, thread_id, role, content, blocks, created_at FROM messages WHERE thread_id = ? ORDER BY rowid ASC')
    .all(threadId) as unknown as MessageRow[];
  return rows.map(rowToMessage);
}

export function createMessage(params: {
  threadId: string;
  role: Message['role'];
  content: string;
  blocks: ContentBlock[];
  createdAt?: string;
}): Message {
  const id = crypto.randomUUID();
  const createdAt = params.createdAt ?? new Date().toISOString();
  const blocksJson = JSON.stringify(params.blocks);
  db.prepare('INSERT INTO messages (id, thread_id, role, content, blocks, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    params.threadId,
    params.role,
    params.content,
    blocksJson,
    createdAt
  );
  touchThread(params.threadId);
  return {
    id,
    threadId: params.threadId,
    role: params.role,
    content: params.content,
    blocks: params.blocks,
    createdAt,
  };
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
  const child = createThread({
    projectId: parent.projectId,
    parentThreadId: parent.id,
    forkFromMessageId: fromMessageId,
    worktreePath: worktreePath ?? null,
    title: forkTitle,
    provider: parent.provider,
    cliSessionId: null,
  });

  const insertStmt = db.prepare(
    'INSERT INTO messages (id, thread_id, role, content, blocks, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  for (const msg of copiedMessages) {
    insertStmt.run(crypto.randomUUID(), child.id, msg.role, msg.content, JSON.stringify(msg.blocks), msg.createdAt);
  }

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
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO usage_logs (id, thread_id, provider, mode, model, input_tokens, output_tokens, cost_usd, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.threadId,
    params.provider,
    params.mode ?? 'cli',
    params.model ?? null,
    params.inputTokens,
    params.outputTokens,
    params.costUsd ?? 0,
    createdAt
  );
}

interface UsageAggRow {
  provider: string;
  cost_usd: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  runs: number | null;
}

export function getApiUsageSummary(): ApiUsageSummary {
  const rows = db
    .prepare(
      `SELECT provider,
              SUM(cost_usd) AS cost_usd,
              SUM(input_tokens) AS input_tokens,
              SUM(output_tokens) AS output_tokens,
              COUNT(*) AS runs
       FROM usage_logs
       WHERE mode = 'api' OR cost_usd > 0
       GROUP BY provider`
    )
    .all() as unknown as UsageAggRow[];

  const byProvider: ApiUsageSummary['byProvider'] = {};
  let totalCostUsd = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;

  for (const row of rows) {
    const costUsd = Number(row.cost_usd ?? 0);
    const inputTokens = Number(row.input_tokens ?? 0);
    const outputTokens = Number(row.output_tokens ?? 0);
    const runs = Number(row.runs ?? 0);

    byProvider[row.provider] = {
      costUsd,
      inputTokens,
      outputTokens,
      runs,
    };

    totalCostUsd += costUsd;
    totalInputTokens += inputTokens;
    totalOutputTokens += outputTokens;
  }

  return {
    totalCostUsd,
    totalInputTokens,
    totalOutputTokens,
    byProvider,
  };
}
