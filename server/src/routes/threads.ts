import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { loadConfig, resolveProviderApiKey } from '../config.js';
import {
  createMessage,
  createThread,
  deleteThread,
  forkThread,
  getProjectById,
  getThreadById,
  isWorktreeReferencedByOtherThread,
  listMessagesByThread,
  listThreadsByProject,
  logUsage,
  rewindThread,
  updateThread,
  updateThreadModel,
  updateThreadProvider,
  updateThreadSession,
  updateThreadTitle,
  updateThreadWorktree,
} from '../db.js';
import { runAgy } from '../runners/agy.js';
import { runApiFallback } from '../runners/apiFallback.js';
import { runClaude } from '../runners/claude.js';
import { cancelThreadRun } from '../runners/shared.js';
import type { ContentBlock, ExecutionMode, PermissionMode, ProviderId } from '../types.js';
import { broadcastToThread } from '../wsHub.js';

export const threadsRouter = Router();

const threadRunGeneration = new Map<string, number>();

function bumpRunGeneration(threadId: string): number {
  const next = (threadRunGeneration.get(threadId) ?? 0) + 1;
  threadRunGeneration.set(threadId, next);
  return next;
}

function isCurrentGeneration(threadId: string, gen: number): boolean {
  return threadRunGeneration.get(threadId) === gen;
}

threadsRouter.get('/projects/:id/threads', (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const threads = listThreadsByProject(project.id);
  res.json(threads);
});

threadsRouter.post('/projects/:id/threads', (req, res) => {
  const project = getProjectById(req.params.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const body = req.body as
    | { title?: unknown; provider?: unknown; model?: unknown; permissionMode?: unknown }
    | undefined;
  const config = loadConfig(project.path);
  const title = typeof body?.title === 'string' && body.title.trim() ? body.title.trim() : 'New Chat';
  const provider: ProviderId =
    body?.provider === 'agy' || body?.provider === 'claude' ? body.provider : config.defaultProvider;
  const model =
    typeof body?.model === 'string' && body.model.trim()
      ? body.model.trim()
      : config.providers[provider]?.defaultModel ?? null;
  const permissionMode: PermissionMode =
    body?.permissionMode === 'request_review' ||
    body?.permissionMode === 'auto_decide' ||
    body?.permissionMode === 'turbo'
      ? body.permissionMode
      : 'request_review';

  const thread = createThread({
    projectId: project.id,
    title,
    provider,
    model,
    permissionMode,
  });
  res.status(201).json(thread);
});

threadsRouter.patch('/threads/:id', (req, res) => {
  const body = req.body as
    | { title?: unknown; pinned?: unknown; archived?: unknown; permissionMode?: unknown }
    | undefined;
  const patch: {
    title?: string;
    pinned?: boolean;
    archived?: boolean;
    permissionMode?: PermissionMode;
  } = {};
  if (typeof body?.title === 'string' && body.title.trim()) {
    patch.title = body.title.trim();
  }
  if (typeof body?.pinned === 'boolean') {
    patch.pinned = body.pinned;
  }
  if (typeof body?.archived === 'boolean') {
    patch.archived = body.archived;
  }
  if (
    body?.permissionMode === 'request_review' ||
    body?.permissionMode === 'auto_decide' ||
    body?.permissionMode === 'turbo'
  ) {
    patch.permissionMode = body.permissionMode;
  }

  const updated = updateThread(req.params.id, patch);
  if (!updated) {
    res.status(404).json({ error: 'Thread not found.' });
    return;
  }
  res.json(updated);
});

threadsRouter.delete('/threads/:id', (req, res) => {
  const thread = getThreadById(req.params.id);
  if (!thread) {
    res.status(404).json({ error: 'Thread not found.' });
    return;
  }

  const onlyIfEmpty = req.query.onlyIfEmpty === 'true' || req.query.onlyIfEmpty === '1';
  if (onlyIfEmpty && listMessagesByThread(thread.id).length > 0) {
    res.json({ ok: true, skipped: true });
    return;
  }

  bumpRunGeneration(req.params.id);
  cancelThreadRun(req.params.id);

  if (
    thread.worktreePath &&
    thread.ownsWorktree !== false &&
    !isWorktreeReferencedByOtherThread(thread.worktreePath, thread.id)
  ) {
    const project = getProjectById(thread.projectId);
    const repoCwd = project?.path ?? path.dirname(thread.worktreePath);
    try {
      execFileSync('git', ['worktree', 'remove', '--force', thread.worktreePath], {
        cwd: repoCwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      try {
        execFileSync('git', ['worktree', 'prune'], {
          cwd: repoCwd,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch {
        // Ignore worktree prune errors on delete
      }
    }
  }

  deleteThread(req.params.id);
  res.json({ ok: true });
});

threadsRouter.post('/threads/:id/rewind', (req, res) => {
  const body = req.body as { messageId?: unknown } | undefined;
  const messageId = typeof body?.messageId === 'string' ? body.messageId.trim() : '';
  if (!messageId) {
    res.status(400).json({ error: 'messageId is required.' });
    return;
  }

  bumpRunGeneration(req.params.id);
  cancelThreadRun(req.params.id);
  const result = rewindThread(req.params.id, messageId);
  if (!result) {
    res.status(404).json({ error: 'Thread or message not found.' });
    return;
  }
  res.json(result);
});

threadsRouter.post('/threads/:id/fork', (req, res) => {
  const body = req.body as
    | { fromMessageId?: unknown; title?: unknown; useWorktree?: unknown }
    | undefined;
  const fromMessageId = typeof body?.fromMessageId === 'string' ? body.fromMessageId.trim() : '';
  const title = typeof body?.title === 'string' ? body.title.trim() : undefined;
  const useWorktree = body?.useWorktree === true;

  if (!fromMessageId) {
    res.status(400).json({ error: 'fromMessageId is required.' });
    return;
  }

  const parent = getThreadById(req.params.id);
  if (!parent) {
    res.status(404).json({ error: 'Thread or target message not found.' });
    return;
  }

  const parentMessages = listMessagesByThread(parent.id);
  if (!parentMessages.some((m) => m.id === fromMessageId)) {
    res.status(404).json({ error: 'Thread or target message not found.' });
    return;
  }

  let worktreePath: string | undefined;
  if (useWorktree) {
    const project = getProjectById(parent.projectId);
    if (!project) {
      res.status(404).json({ error: 'Parent project not found.' });
      return;
    }

    const gitSourceCwd = parent.worktreePath ?? project.path;

    try {
      const check = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
        cwd: gitSourceCwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
      if (check !== 'true') {
        res.status(400).json({ error: 'Project directory is not a git repository.' });
        return;
      }
    } catch {
      res.status(400).json({ error: 'Project directory is not a git repository.' });
      return;
    }

    const shortId = crypto.randomUUID().slice(0, 8);
    const worktreesRoot = path.join(project.path, '.worktrees');
    const targetDir = path.join(worktreesRoot, `fork-${shortId}`);
    fs.mkdirSync(worktreesRoot, { recursive: true });

    try {
      execFileSync('git', ['worktree', 'add', '-b', `fork/${shortId}`, targetDir], {
        cwd: gitSourceCwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      worktreePath = targetDir;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create git worktree.';
      res.status(400).json({ error: `Failed to create git worktree: ${msg}` });
      return;
    }
  }

  const forked = forkThread(req.params.id, fromMessageId, title, worktreePath);
  if (!forked) {
    res.status(404).json({ error: 'Thread or target message not found.' });
    return;
  }

  res.status(201).json(forked);
});

threadsRouter.delete('/threads/:id/worktree', (req, res) => {
  const thread = getThreadById(req.params.id);
  if (!thread) {
    res.status(404).json({ error: 'Thread not found.' });
    return;
  }

  if (thread.worktreePath) {
    const project = getProjectById(thread.projectId);
    const repoCwd = project?.path ?? path.dirname(thread.worktreePath);
    try {
      execFileSync('git', ['worktree', 'remove', '--force', thread.worktreePath], {
        cwd: repoCwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      // Fallback: if directory was already deleted manually, prune stale worktree metadata
      try {
        execFileSync('git', ['worktree', 'prune'], {
          cwd: repoCwd,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch {
        // Ignore prune errors
      }
    }
    updateThreadWorktree(thread.id, null);
  }

  res.json({ ok: true, thread: getThreadById(thread.id) });
});

threadsRouter.get('/threads/:id/messages', (req, res) => {
  const thread = getThreadById(req.params.id);
  if (!thread) {
    res.status(404).json({ error: 'Thread not found.' });
    return;
  }
  const messages = listMessagesByThread(thread.id);
  res.json(messages);
});

threadsRouter.post('/threads/:id/messages', (req, res) => {
  const thread = getThreadById(req.params.id);
  if (!thread) {
    res.status(404).json({ error: 'Thread not found.' });
    return;
  }

  const project = getProjectById(thread.projectId);
  if (!project) {
    res.status(404).json({ error: 'Parent project not found.' });
    return;
  }

  const body = req.body as
    | {
        content?: unknown;
        provider?: unknown;
        model?: unknown;
        mode?: unknown;
        permissionMode?: unknown;
        confirmApiFallback?: unknown;
      }
    | undefined;

  const content = typeof body?.content === 'string' ? body.content.trim() : '';
  if (!content) {
    res.status(400).json({ error: 'Message content is required.' });
    return;
  }

  const provider: ProviderId =
    body?.provider === 'agy' || body?.provider === 'claude' ? body.provider : thread.provider;
  const requestedModel =
    typeof body?.model === 'string' && body.model.trim() ? body.model.trim() : undefined;
  const mode: ExecutionMode = body?.mode === 'api' ? 'api' : 'cli';
  const permissionMode: PermissionMode =
    body?.permissionMode === 'request_review' ||
    body?.permissionMode === 'auto_decide' ||
    body?.permissionMode === 'turbo'
      ? body.permissionMode
      : thread.permissionMode ?? 'request_review';
  const confirmApiFallback = body?.confirmApiFallback === true;

  const config = loadConfig(project.path);
  const effectiveModel =
    requestedModel ??
    (provider === thread.provider ? thread.model : undefined) ??
    config.providers[provider]?.defaultModel;
  const apiKey = resolveProviderApiKey(provider, config);

  if (mode === 'api') {
    if (!confirmApiFallback) {
      res.status(400).json({
        error: 'confirmApiFallback: true is required before sending requests via API key.',
      });
      return;
    }
    if (!apiKey) {
      res.status(400).json({
        error: `No API key configured for provider "${provider}". Add one in Settings first.`,
      });
      return;
    }
  }

  if (provider !== thread.provider || (effectiveModel && effectiveModel !== thread.model)) {
    updateThreadModel(thread.id, provider, effectiveModel ?? thread.model ?? null);
  }
  if (permissionMode !== thread.permissionMode) {
    updateThread(thread.id, { permissionMode });
  }

  const existingMessages = listMessagesByThread(thread.id);
  const userMessage = createMessage({
    threadId: thread.id,
    role: 'user',
    content,
    blocks: [{ type: 'text', text: content }],
  });

  if (existingMessages.length === 0 && thread.title === 'New Chat') {
    const autoTitle = content.length > 60 ? `${content.slice(0, 57)}...` : content;
    updateThreadTitle(thread.id, autoTitle);
  }

  // Return immediately so the client can listen on /ws/chat?threadId=<id>
  res.status(201).json({ userMessage });

  const runGen = bumpRunGeneration(thread.id);

  if (mode === 'api') {
    void runApiFallback({
      threadId: thread.id,
      provider,
      apiKey,
      model: effectiveModel,
      history: existingMessages,
      prompt: content,
      onEvent: (event) => {
        if (!isCurrentGeneration(thread.id, runGen)) return;
        broadcastToThread(thread.id, event);
      },
    }).then((result) => {
      if (!isCurrentGeneration(thread.id, runGen)) return;
      if (result.inputTokens > 0 || result.outputTokens > 0 || result.costUsd > 0) {
        logUsage({
          threadId: thread.id,
          provider,
          mode: 'api',
          model: result.model,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          costUsd: result.costUsd,
        });
      }

      const finalBlocks: ContentBlock[] =
        result.blocks.length > 0
          ? result.blocks
          : result.content
            ? [{ type: 'text', text: result.content }]
            : [];

      if (finalBlocks.length > 0 || !result.error) {
        const assistantMessage = createMessage({
          threadId: thread.id,
          role: 'assistant',
          content: result.content,
          blocks: finalBlocks,
        });
        broadcastToThread(thread.id, { type: 'done', message: assistantMessage });
      }
    });
    return;
  }

  // Subscription-first CLI mode
  let promptToRun = content;
  const effectiveSessionId = provider === thread.provider ? thread.cliSessionId : null;
  if (!effectiveSessionId && existingMessages.length > 0) {
    const transcript = existingMessages.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join('\n\n');
    promptToRun = `Here is our conversation so far:\n\n${transcript}\n\nUSER: ${content}`;
  }

  const effectiveCwd = thread.worktreePath ?? project.path;
  const cliPromise =
    provider === 'agy'
      ? runAgy({
          threadId: thread.id,
          prompt: promptToRun,
          cwd: effectiveCwd,
          cliPath: config.providers.agy.cliPath,
          model: effectiveModel,
          permissionMode,
          cliSessionId: effectiveSessionId,
          onEvent: (event) => {
            if (!isCurrentGeneration(thread.id, runGen)) return;
            if (event.type === 'session' && event.cliSessionId) {
              updateThreadSession(thread.id, event.cliSessionId);
            }
            broadcastToThread(thread.id, event);
          },
        })
      : runClaude({
          threadId: thread.id,
          prompt: promptToRun,
          cwd: effectiveCwd,
          cliPath: config.providers.claude.cliPath,
          model: effectiveModel,
          permissionMode,
          cliSessionId: effectiveSessionId,
          onEvent: (event) => {
            if (!isCurrentGeneration(thread.id, runGen)) return;
            if (event.type === 'session' && event.cliSessionId) {
              updateThreadSession(thread.id, event.cliSessionId);
            }
            broadcastToThread(thread.id, event);
          },
        });

  void cliPromise.then((result) => {
    if (!isCurrentGeneration(thread.id, runGen)) return;
    if (result.cliSessionId && result.cliSessionId !== thread.cliSessionId) {
      updateThreadSession(thread.id, result.cliSessionId);
    }

    if (result.inputTokens > 0 || result.outputTokens > 0) {
      logUsage({
        threadId: thread.id,
        provider,
        mode: 'cli',
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        costUsd: 0,
      });
    }

    // Never silently switch to API key when subscription quota is exhausted
    if (result.quotaExhausted) {
      broadcastToThread(thread.id, {
        type: 'quota_exhausted',
        provider,
        reason: result.error || `Subscription quota exhausted for ${provider}.`,
        hasApiKey: apiKey.length > 0,
      });
      return;
    }

    const finalBlocks: ContentBlock[] =
      result.blocks.length > 0
        ? result.blocks
        : result.content
          ? [{ type: 'text', text: result.content }]
          : [];

    if (finalBlocks.length > 0 || !result.error) {
      const assistantMessage = createMessage({
        threadId: thread.id,
        role: 'assistant',
        content: result.content,
        blocks: finalBlocks,
      });
      broadcastToThread(thread.id, { type: 'done', message: assistantMessage });
    }
  });
});

threadsRouter.post('/threads/:id/cancel', (req, res) => {
  const cancelled = cancelThreadRun(req.params.id);
  res.json({ ok: true, cancelled });
});
