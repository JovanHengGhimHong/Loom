import { Router } from 'express';
import type { ProviderId } from '../types.js';
import { workerManager } from '../workers/manager.js';

export const workersRouter = Router();

workersRouter.get('/workers', (_req, res) => {
  res.json(workerManager.listWorkers());
});

workersRouter.get('/workers/:id', (req, res) => {
  const worker = workerManager.getWorker(req.params.id);
  if (!worker) {
    res.status(404).json({ error: 'Worker not found.' });
    return;
  }
  res.json(worker);
});

workersRouter.post('/workers/task', (req, res) => {
  const body = req.body as
    | { label?: unknown; command?: unknown; cwd?: unknown; threadId?: unknown }
    | undefined;
  const command = typeof body?.command === 'string' ? body.command.trim() : '';
  const cwd = typeof body?.cwd === 'string' ? body.cwd.trim() : '';
  const label = typeof body?.label === 'string' ? body.label.trim() : undefined;
  const threadId = typeof body?.threadId === 'string' ? body.threadId.trim() : null;

  if (!command) {
    res.status(400).json({ error: 'command is required.' });
    return;
  }

  try {
    const worker = workerManager.runBackgroundTask({ label, command, cwd, threadId });
    res.status(201).json(worker);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to start background task';
    res.status(400).json({ error: message });
  }
});

workersRouter.post('/workers/subagent', (req, res) => {
  const body = req.body as
    | { role?: unknown; prompt?: unknown; provider?: unknown; cwd?: unknown; threadId?: unknown }
    | undefined;
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  const cwd = typeof body?.cwd === 'string' ? body.cwd.trim() : '';
  const role = typeof body?.role === 'string' ? body.role.trim() : undefined;
  const provider: ProviderId | undefined =
    body?.provider === 'agy' || body?.provider === 'claude' ? body.provider : undefined;
  const threadId = typeof body?.threadId === 'string' ? body.threadId.trim() : null;

  if (!prompt) {
    res.status(400).json({ error: 'prompt is required.' });
    return;
  }

  try {
    const worker = workerManager.spawnSubagent({ role, prompt, provider, cwd, threadId });
    res.status(201).json(worker);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to spawn sub-agent';
    res.status(400).json({ error: message });
  }
});

workersRouter.post('/workers/:id/cancel', (req, res) => {
  const cancelled = workerManager.cancelWorker(req.params.id);
  res.json({ ok: true, cancelled });
});
