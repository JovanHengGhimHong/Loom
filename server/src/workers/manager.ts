import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket } from 'ws';
import { loadConfig } from '../config.js';
import { runAgy } from '../runners/agy.js';
import { runClaude } from '../runners/claude.js';
import { cancelThreadRun } from '../runners/shared.js';
import type { ChatStreamEvent, ProviderId, WorkerRecord, WorkerStatus } from '../types.js';
import { broadcastToThread } from '../wsHub.js';

const MAX_LOG_CHUNKS = 500;

export interface RunBackgroundTaskParams {
  label?: string;
  command: string;
  cwd: string;
  threadId?: string | null;
}

export interface SpawnSubagentParams {
  role?: string;
  prompt: string;
  provider?: ProviderId;
  cwd: string;
  threadId?: string | null;
}

export class WorkerManager {
  private readonly workers = new Map<string, WorkerRecord>();
  private readonly cancelHandlers = new Map<string, () => void>();
  private readonly wss = new WebSocketServer({ noServer: true });
  private readonly subscribers = new Set<WebSocket>();

  constructor() {
    this.wss.on('connection', (ws) => {
      this.subscribers.add(ws);
      ws.send(JSON.stringify({ type: 'snapshot', workers: this.listWorkers() }));

      ws.on('close', () => {
        this.subscribers.delete(ws);
      });
    });
  }

  handleWorkersUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.wss.emit('connection', ws, req);
    });
  }

  listWorkers(): WorkerRecord[] {
    return Array.from(this.workers.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
  }

  getWorker(id: string): WorkerRecord | null {
    return this.workers.get(id) ?? null;
  }

  cancelWorker(id: string): boolean {
    const worker = this.workers.get(id);
    if (!worker || worker.status !== 'running') {
      return false;
    }
    const handler = this.cancelHandlers.get(id);
    if (handler) {
      handler();
      this.cancelHandlers.delete(id);
    }
    worker.status = 'cancelled';
    worker.updatedAt = new Date().toISOString();
    worker.finishedAt = worker.updatedAt;
    worker.summary = 'Cancelled by user.';
    this.appendLog(worker, '\n[worker] Cancelled by user.\n');
    this.broadcast({ type: 'worker_update', worker });
    this.notifyDone(worker);
    return true;
  }

  private broadcast(payload: unknown): void {
    if (this.subscribers.size === 0) {
      return;
    }
    const text = JSON.stringify(payload);
    for (const ws of this.subscribers) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(text);
      }
    }
  }

  private appendLog(worker: WorkerRecord, chunk: string): void {
    if (!chunk) {
      return;
    }
    worker.logs.push(chunk);
    if (worker.logs.length > MAX_LOG_CHUNKS) {
      worker.logs.splice(0, worker.logs.length - MAX_LOG_CHUNKS);
    }
    worker.updatedAt = new Date().toISOString();
    this.broadcast({ type: 'worker_log', workerId: worker.id, chunk });
  }

  private resolveCwd(requestedCwd: string): string {
    const trimmed = requestedCwd?.trim() ?? '';
    if (!trimmed) {
      return os.homedir();
    }
    const resolved = path.resolve(trimmed);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`Invalid working directory: ${resolved}`);
    }
    return resolved;
  }

  private notifyDone(worker: WorkerRecord): void {
    const summary = worker.summary || `${worker.label} finished with status ${worker.status}.`;
    const role = worker.role || worker.label;
    this.broadcast({
      type: 'worker_done',
      workerId: worker.id,
      role,
      status: worker.status,
      summary,
    });
    if (worker.threadId) {
      broadcastToThread(worker.threadId, {
        type: 'worker_done',
        workerId: worker.id,
        role,
        status: worker.status,
        summary,
      });
    }
  }

  runBackgroundTask(params: RunBackgroundTaskParams): WorkerRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const cwd = this.resolveCwd(params.cwd);
    const label = params.label?.trim() || params.command.slice(0, 48);

    const worker: WorkerRecord = {
      id,
      kind: 'task',
      label,
      command: params.command,
      cwd,
      threadId: params.threadId ?? null,
      status: 'running',
      logs: [`[task] Running: ${params.command}\n[task] CWD: ${cwd}\n`],
      exitCode: null,
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
    };

    this.workers.set(id, worker);
    this.broadcast({ type: 'worker_update', worker });

    const shell = process.platform === 'win32' ? 'powershell.exe' : 'bash';
    const args =
      process.platform === 'win32'
        ? ['-NoLogo', '-NoProfile', '-Command', params.command]
        : ['-lc', params.command];

    const child = spawn(shell, args, {
      cwd,
      env: process.env,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    this.cancelHandlers.set(id, () => {
      if (child.pid && process.platform === 'win32') {
        try {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        } catch {
          child.kill('SIGTERM');
        }
      } else if (child.pid && process.platform !== 'win32') {
        try {
          process.kill(-child.pid, 'SIGTERM');
        } catch {
          child.kill('SIGTERM');
        }
      } else {
        child.kill('SIGTERM');
      }
    });

    child.stdout?.on('data', (chunk: Buffer) => {
      this.appendLog(worker, chunk.toString('utf8'));
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      this.appendLog(worker, chunk.toString('utf8'));
    });

    child.on('error', (err) => {
      this.cancelHandlers.delete(id);
      if (worker.status === 'cancelled') {
        return;
      }
      worker.status = 'failed';
      worker.summary = `Failed to spawn task: ${err.message}`;
      worker.updatedAt = new Date().toISOString();
      worker.finishedAt = worker.updatedAt;
      this.appendLog(worker, `\n[task] Error: ${err.message}\n`);
      this.broadcast({ type: 'worker_update', worker });
      this.notifyDone(worker);
    });

    child.on('close', (code) => {
      this.cancelHandlers.delete(id);
      if (worker.status === 'cancelled') {
        return;
      }
      const status: WorkerStatus = code === 0 ? 'done' : 'failed';
      worker.status = status;
      worker.exitCode = code;
      worker.updatedAt = new Date().toISOString();
      worker.finishedAt = worker.updatedAt;
      const tail = worker.logs.join('').trim().slice(-240);
      worker.summary =
        status === 'done'
          ? tail || `Task "${label}" completed (exit 0).`
          : `Task "${label}" failed (exit ${code ?? 'unknown'}): ${tail}`;
      this.appendLog(worker, `\n[task] Exited with code ${code ?? 'null'}\n`);
      this.broadcast({ type: 'worker_update', worker });
      this.notifyDone(worker);
    });

    return worker;
  }

  spawnSubagent(params: SpawnSubagentParams): WorkerRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const cwd = this.resolveCwd(params.cwd);
    const config = loadConfig(cwd);
    const provider: ProviderId =
      params.provider === 'agy' || params.provider === 'claude'
        ? params.provider
        : config.defaultProvider;
    const role = params.role?.trim() || 'sub-agent';

    const worker: WorkerRecord = {
      id,
      kind: 'subagent',
      label: role,
      role,
      prompt: params.prompt,
      provider,
      cwd,
      threadId: params.threadId ?? null,
      status: 'running',
      logs: [`[subagent:${role}] Provider: ${provider} | CWD: ${cwd}\n[subagent:${role}] Prompt: ${params.prompt}\n\n`],
      exitCode: null,
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
    };

    this.workers.set(id, worker);
    this.broadcast({ type: 'worker_update', worker });

    // Dedicated runner key so background sub-agents never collide with the parent chat thread
    const runnerKey = `worker:${id}`;
    this.cancelHandlers.set(id, () => {
      cancelThreadRun(runnerKey);
    });

    const onEvent = (event: ChatStreamEvent) => {
      if (event.type === 'text_delta' && event.text) {
        this.appendLog(worker, event.text);
      } else if (event.type === 'thinking_delta' && event.text) {
        this.appendLog(worker, event.text);
      } else if (event.type === 'tool_use' && event.name) {
        this.appendLog(worker, `\n[tool_use] ${event.name}\n`);
      } else if (event.type === 'tool_result' && event.content) {
        const snippet = event.content.length > 400 ? `${event.content.slice(0, 400)}...` : event.content;
        this.appendLog(worker, `\n[tool_result] ${snippet}\n`);
      } else if (event.type === 'error' && event.message) {
        this.appendLog(worker, `\n[error] ${event.message}\n`);
      }
    };

    const runPromise =
      provider === 'agy'
        ? runAgy({
            threadId: runnerKey,
            prompt: params.prompt,
            cwd,
            cliPath: config.providers.agy.cliPath,
            onEvent,
          })
        : runClaude({
            threadId: runnerKey,
            prompt: params.prompt,
            cwd,
            cliPath: config.providers.claude.cliPath,
            onEvent,
          });

    void runPromise.then((result) => {
      this.cancelHandlers.delete(id);
      if (worker.status === 'cancelled') {
        return;
      }
      const status: WorkerStatus = result.cancelled
        ? 'cancelled'
        : result.error
          ? 'failed'
          : 'done';
      worker.status = status;
      worker.updatedAt = new Date().toISOString();
      worker.finishedAt = worker.updatedAt;
      const textTail = result.content.trim().slice(-300);
      worker.summary =
        status === 'done'
          ? textTail || `Sub-agent "${role}" completed.`
          : result.error || `Sub-agent "${role}" ${status}.`;
      this.broadcast({ type: 'worker_update', worker });
      this.notifyDone(worker);
    });

    return worker;
  }
}

export const workerManager = new WorkerManager();
