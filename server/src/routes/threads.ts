import { Router } from 'express';
import { loadConfig, resolveProviderApiKey } from '../config.js';
import {
  createMessage,
  createThread,
  deleteThread,
  forkThread,
  getProjectById,
  getThreadById,
  listMessagesByThread,
  listThreadsByProject,
  logUsage,
  updateThreadProvider,
  updateThreadSession,
  updateThreadTitle,
} from '../db.js';
import { runAgy } from '../runners/agy.js';
import { runApiFallback } from '../runners/apiFallback.js';
import { runClaude } from '../runners/claude.js';
import { cancelThreadRun } from '../runners/shared.js';
import type { ContentBlock, ExecutionMode, ProviderId } from '../types.js';
import { broadcastToThread } from '../wsHub.js';

export const threadsRouter = Router();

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

  const body = req.body as { title?: unknown; provider?: unknown } | undefined;
  const config = loadConfig(project.path);
  const title = typeof body?.title === 'string' && body.title.trim() ? body.title.trim() : 'New Chat';
  const provider: ProviderId =
    body?.provider === 'agy' || body?.provider === 'claude' ? body.provider : config.defaultProvider;

  const thread = createThread({
    projectId: project.id,
    title,
    provider,
  });
  res.status(201).json(thread);
});

threadsRouter.delete('/threads/:id', (req, res) => {
  cancelThreadRun(req.params.id);
  const deleted = deleteThread(req.params.id);
  if (!deleted) {
    res.status(404).json({ error: 'Thread not found.' });
    return;
  }
  res.json({ ok: true });
});

threadsRouter.post('/threads/:id/fork', (req, res) => {
  const body = req.body as { fromMessageId?: unknown; title?: unknown } | undefined;
  const fromMessageId = typeof body?.fromMessageId === 'string' ? body.fromMessageId.trim() : '';
  const title = typeof body?.title === 'string' ? body.title.trim() : undefined;

  if (!fromMessageId) {
    res.status(400).json({ error: 'fromMessageId is required.' });
    return;
  }

  const forked = forkThread(req.params.id, fromMessageId, title);
  if (!forked) {
    res.status(404).json({ error: 'Thread or target message not found.' });
    return;
  }

  res.status(201).json(forked);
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
        mode?: unknown;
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
  const mode: ExecutionMode = body?.mode === 'api' ? 'api' : 'cli';
  const confirmApiFallback = body?.confirmApiFallback === true;

  const config = loadConfig(project.path);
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

  if (provider !== thread.provider) {
    updateThreadProvider(thread.id, provider);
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

  if (mode === 'api') {
    void runApiFallback({
      threadId: thread.id,
      provider,
      apiKey,
      model: config.providers[provider]?.defaultModel,
      history: existingMessages,
      prompt: content,
      onEvent: (event) => {
        broadcastToThread(thread.id, event);
      },
    }).then((result) => {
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

  const cliPromise =
    provider === 'agy'
      ? runAgy({
          threadId: thread.id,
          prompt: promptToRun,
          cwd: project.path,
          cliPath: config.providers.agy.cliPath,
          cliSessionId: effectiveSessionId,
          onEvent: (event) => {
            if (event.type === 'session' && event.cliSessionId) {
              updateThreadSession(thread.id, event.cliSessionId);
            }
            broadcastToThread(thread.id, event);
          },
        })
      : runClaude({
          threadId: thread.id,
          prompt: promptToRun,
          cwd: project.path,
          cliPath: config.providers.claude.cliPath,
          cliSessionId: effectiveSessionId,
          onEvent: (event) => {
            if (event.type === 'session' && event.cliSessionId) {
              updateThreadSession(thread.id, event.cliSessionId);
            }
            broadcastToThread(thread.id, event);
          },
        });

  void cliPromise.then((result) => {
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
