import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { resolveExecutable } from '../runners/shared.js';
import type { McpServerConfig } from './config.js';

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

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

const DEFAULT_TIMEOUT_MS = 8000;

export class McpClient {
  private readonly server: McpServerConfig;
  private child: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (val: unknown) => void; reject: (err: Error) => void; timer: NodeJS.Timeout }
  >();
  private stdoutBuf = '';
  private sessionId: string | null = null;

  constructor(server: McpServerConfig) {
    this.server = server;
  }

  async connect(): Promise<void> {
    if (this.server.transport === 'stdio') {
      if (!this.server.command?.trim()) {
        throw new Error('stdio MCP server requires a command.');
      }
      const { command, useShell } = resolveExecutable(this.server.command.trim());
      const child = spawn(command, this.server.args ?? [], {
        env: { ...process.env, ...(this.server.env ?? {}) },
        shell: useShell,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.child = child;

      child.stdout.on('data', (chunk: Buffer) => {
        this.stdoutBuf += chunk.toString('utf8');
        let idx = this.stdoutBuf.indexOf('\n');
        while (idx !== -1) {
          const line = this.stdoutBuf.slice(0, idx).trim();
          this.stdoutBuf = this.stdoutBuf.slice(idx + 1);
          if (line) {
            this.handleStdioLine(line);
          }
          idx = this.stdoutBuf.indexOf('\n');
        }
      });

      child.on('error', (err) => {
        this.rejectAll(new Error(`MCP stdio spawn error: ${err.message}`));
      });

      child.on('close', (code) => {
        this.rejectAll(new Error(`MCP stdio process exited with code ${code ?? 'null'}`));
      });
    } else {
      if (!this.server.url?.trim()) {
        throw new Error('http MCP server requires a url.');
      }
    }

    await this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'agentic-harness', version: '0.1.0' },
    });

    await this.notify('notifications/initialized', {});
  }

  async listTools(): Promise<McpToolInfo[]> {
    const result = (await this.request('tools/list', {})) as { tools?: unknown[] } | undefined;
    const rawTools = Array.isArray(result?.tools) ? result.tools : [];
    return rawTools
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
      .map((t) => ({
        name: typeof t.name === 'string' ? t.name : 'unknown',
        description: typeof t.description === 'string' ? t.description : undefined,
        inputSchema: t.inputSchema,
      }));
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    return this.request('tools/call', { name, arguments: args });
  }

  close(): void {
    this.rejectAll(new Error('MCP client closed.'));
    if (this.child) {
      try {
        this.child.kill();
      } catch {
        // ignore
      }
      this.child = null;
    }
  }

  private handleStdioLine(line: string): void {
    let msg: JsonRpcResponse;
    try {
      msg = JSON.parse(line) as JsonRpcResponse;
    } catch {
      return;
    }
    if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
      const entry = this.pending.get(msg.id)!;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        entry.reject(new Error(msg.error.message || 'MCP JSON-RPC error'));
      } else {
        entry.resolve(msg.result);
      }
    }
  }

  private rejectAll(err: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
  }

  private async notify(method: string, params: unknown): Promise<void> {
    const payload = JSON.stringify({ jsonrpc: '2.0', method, params });
    if (this.server.transport === 'stdio') {
      if (!this.child?.stdin.writable) return;
      this.child.stdin.write(`${payload}\n`);
      return;
    }
    if (!this.server.url) return;
    await fetch(this.server.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(this.sessionId ? { 'Mcp-Session-Id': this.sessionId } : {}),
        ...(this.server.headers ?? {}),
      },
      body: payload,
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    }).catch(() => undefined);
  }

  private async request(method: string, params: unknown): Promise<unknown> {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });

    if (this.server.transport === 'stdio') {
      if (!this.child?.stdin.writable) {
        throw new Error('MCP stdio stdin is not writable.');
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`MCP request "${method}" timed out after ${DEFAULT_TIMEOUT_MS}ms`));
        }, DEFAULT_TIMEOUT_MS);
        this.pending.set(id, { resolve, reject, timer });
        this.child!.stdin.write(`${payload}\n`);
      });
    }

    const res = await fetch(this.server.url!, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(this.sessionId ? { 'Mcp-Session-Id': this.sessionId } : {}),
        ...(this.server.headers ?? {}),
      },
      body: payload,
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });

    const sid = res.headers.get('mcp-session-id');
    if (sid) this.sessionId = sid;

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${errText || res.statusText}`);
    }

    const contentType = res.headers.get('content-type') || '';
    let parsed: JsonRpcResponse | null = null;

    if (contentType.includes('text/event-stream')) {
      if (!res.body) {
        throw new Error('Empty MCP SSE response body.');
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        while (!parsed) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newlineIdx = buffer.indexOf('\n');
          while (newlineIdx !== -1) {
            const line = buffer.slice(0, newlineIdx).trim();
            buffer = buffer.slice(newlineIdx + 1);
            if (line.startsWith('data:')) {
              const dataStr = line.slice(5).trim();
              if (dataStr && dataStr !== '[DONE]') {
                try {
                  const candidate = JSON.parse(dataStr) as JsonRpcResponse;
                  if (candidate.id === id) {
                    parsed = candidate;
                    break;
                  }
                } catch {
                  // ignore non-json SSE line
                }
              }
            }
            newlineIdx = buffer.indexOf('\n');
          }
        }
        if (!parsed && buffer.trim().startsWith('data:')) {
          const dataStr = buffer.trim().slice(5).trim();
          if (dataStr && dataStr !== '[DONE]') {
            try {
              const candidate = JSON.parse(dataStr) as JsonRpcResponse;
              if (candidate.id === id) {
                parsed = candidate;
              }
            } catch {
              // ignore non-json trailing SSE line
            }
          }
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
    } else {
      const text = await res.text();
      parsed = JSON.parse(text) as JsonRpcResponse;
    }

    if (!parsed) {
      throw new Error('Empty or invalid MCP HTTP response.');
    }
    if (parsed.error) {
      throw new Error(parsed.error.message || 'MCP JSON-RPC error');
    }
    return parsed.result;
  }
}

export async function testMcpServer(
  _name: string,
  server: McpServerConfig,
): Promise<McpTestResult> {
  const client = new McpClient(server);
  try {
    await client.connect();
    const tools = await client.listTools();
    return { ok: true, tools };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to connect to MCP server',
    };
  } finally {
    client.close();
  }
}
