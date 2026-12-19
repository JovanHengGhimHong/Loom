import readline from 'node:readline';

const DEFAULT_PORT = process.env.PORT || '3141';
const BASE_URL = (process.env.HARNESS_API_URL || `http://localhost:${DEFAULT_PORT}`).replace(/\/+$/, '');

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: 'spawn_subagent',
    description:
      'Spawn an asynchronous headless CLI sub-agent (claude or agy) in the background without blocking the parent chat.',
    inputSchema: {
      type: 'object',
      properties: {
        role: { type: 'string', description: 'Short role name for the sub-agent (e.g. reviewer, researcher)' },
        prompt: { type: 'string', description: 'Task instructions for the sub-agent' },
        provider: { type: 'string', enum: ['claude', 'agy'], description: 'Provider CLI to use' },
        cwd: { type: 'string', description: 'Absolute working directory for the sub-agent' },
        threadId: { type: 'string', description: 'Optional parent thread ID to notify on completion' },
      },
      required: ['prompt', 'cwd'],
    },
  },
  {
    name: 'run_background_task',
    description: 'Run a shell command asynchronously in the background and stream its logs.',
    inputSchema: {
      type: 'object',
      properties: {
        label: { type: 'string', description: 'Human-readable label for the task' },
        command: { type: 'string', description: 'Shell command to execute' },
        cwd: { type: 'string', description: 'Absolute working directory' },
        threadId: { type: 'string', description: 'Optional parent thread ID to notify on completion' },
      },
      required: ['command', 'cwd'],
    },
  },
  {
    name: 'list_workers',
    description: 'List all running and recent background tasks and sub-agents.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'check_worker',
    description: 'Fetch the current status, summary, and logs of a specific background worker.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Worker ID' },
      },
      required: ['id'],
    },
  },
  {
    name: 'cancel_worker',
    description: 'Cancel a currently running background task or sub-agent.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Worker ID to cancel' },
      },
      required: ['id'],
    },
  },
];

function sendResponse(id: string | number | null | undefined, result: unknown): void {
  if (id === undefined) return;
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
}

function sendError(id: string | number | null | undefined, code: number, message: string): void {
  if (id === undefined) return;
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
}

async function callHarnessApi(endpoint: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Harness API HTTP ${res.status}: ${text}`);
  }
  return text ? (JSON.parse(text) as unknown) : {};
}

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case 'spawn_subagent':
      return callHarnessApi('/api/workers/subagent', {
        method: 'POST',
        body: JSON.stringify({
          role: args.role,
          prompt: args.prompt,
          provider: args.provider,
          cwd: args.cwd,
          threadId: args.threadId,
        }),
      });
    case 'run_background_task':
      return callHarnessApi('/api/workers/task', {
        method: 'POST',
        body: JSON.stringify({
          label: args.label,
          command: args.command,
          cwd: args.cwd,
          threadId: args.threadId,
        }),
      });
    case 'list_workers':
      return callHarnessApi('/api/workers');
    case 'check_worker': {
      const id = typeof args.id === 'string' ? args.id : '';
      if (!id) throw new Error('id is required');
      return callHarnessApi(`/api/workers/${encodeURIComponent(id)}`);
    }
    case 'cancel_worker': {
      const id = typeof args.id === 'string' ? args.id : '';
      if (!id) throw new Error('id is required');
      return callHarnessApi(`/api/workers/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
      });
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function handleRequest(req: JsonRpcRequest): Promise<void> {
  const { id, method, params } = req;

  if (method === 'initialize') {
    sendResponse(id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'agentic-harness-orchestrator', version: '0.1.0' },
    });
    return;
  }

  if (method === 'notifications/initialized') {
    return;
  }

  if (method === 'ping') {
    sendResponse(id, {});
    return;
  }

  if (method === 'tools/list') {
    sendResponse(id, { tools: TOOLS });
    return;
  }

  if (method === 'tools/call') {
    const toolName = typeof params?.name === 'string' ? params.name : '';
    const toolArgs =
      params?.arguments && typeof params.arguments === 'object'
        ? (params.arguments as Record<string, unknown>)
        : {};
    try {
      const data = await handleToolCall(toolName, toolArgs);
      sendResponse(id, {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Tool call failed';
      sendResponse(id, {
        content: [{ type: 'text', text: message }],
        isError: true,
      });
    }
    return;
  }

  sendError(id, -32601, `Method not found: ${String(method)}`);
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req: JsonRpcRequest;
  try {
    req = JSON.parse(trimmed) as JsonRpcRequest;
  } catch {
    sendError(null, -32700, 'Parse error');
    return;
  }
  void handleRequest(req);
});
