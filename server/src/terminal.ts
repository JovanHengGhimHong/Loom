import { spawn } from 'node:child_process';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket } from 'ws';

interface PtyInstance {
  onData: (callback: (data: string) => void) => void;
  onExit: (callback: () => void) => void;
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  kill: () => void;
}

interface NodePtyModule {
  spawn: (
    file: string,
    args: string[],
    options: { name?: string; cols?: number; rows?: number; cwd?: string; env?: NodeJS.ProcessEnv }
  ) => PtyInstance;
}

let cachedNodePty: NodePtyModule | null | undefined;

async function loadNodePty(): Promise<NodePtyModule | null> {
  if (cachedNodePty !== undefined) {
    return cachedNodePty;
  }
  try {
    const modName = 'node-pty';
    const imported = (await import(modName)) as unknown as { default?: NodePtyModule } & NodePtyModule;
    cachedNodePty = typeof imported.spawn === 'function' ? imported : imported.default ?? null;
  } catch {
    cachedNodePty = null;
  }
  return cachedNodePty;
}

const terminalWss = new WebSocketServer({ noServer: true });

terminalWss.on('connection', async (ws, req) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const requestedCwd = url.searchParams.get('cwd') || '';
  const cwd =
    requestedCwd && fs.existsSync(requestedCwd) && fs.statSync(requestedCwd).isDirectory()
      ? path.resolve(requestedCwd)
      : os.homedir();

  const shell = process.platform === 'win32' ? 'powershell.exe' : process.env.SHELL || 'bash';
  const shellArgs = process.platform === 'win32' ? ['-NoLogo'] : [];

  const sendOutput = (data: string) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'output', data }));
    }
  };

  const nodePty = await loadNodePty();

  if (nodePty) {
    try {
      const pty = nodePty.spawn(shell, shellArgs, {
        name: 'xterm-256color',
        cols: 80,
        rows: 24,
        cwd,
        env: process.env,
      });

      pty.onData((data) => sendOutput(data));
      pty.onExit(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString('utf8')) as {
            type?: string;
            data?: string;
            cols?: number;
            rows?: number;
          };
          if (msg.type === 'input' && typeof msg.data === 'string') {
            pty.write(msg.data);
          } else if (
            msg.type === 'resize' &&
            typeof msg.cols === 'number' &&
            typeof msg.rows === 'number' &&
            msg.cols > 0 &&
            msg.rows > 0
          ) {
            pty.resize(Math.floor(msg.cols), Math.floor(msg.rows));
          }
        } catch {
          // Ignore malformed WS payloads
        }
      });

      ws.on('close', () => {
        try {
          pty.kill();
        } catch {
          // Ignore kill errors
        }
      });
      return;
    } catch (err) {
      console.warn('[terminal] node-pty spawn failed, falling back to child_process:', err);
    }
  }

  // Fallback interactive shell via child_process when node-pty is unavailable
  const fallbackArgs = process.platform === 'win32' ? ['-NoLogo', '-NoExit', '-Command', '-'] : ['-i'];
  const child = spawn(shell, fallbackArgs, {
    cwd,
    env: process.env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  sendOutput(`[terminal] Connected (${shell}) in ${cwd}\r\n`);

  child.stdout?.on('data', (chunk: Buffer) => {
    sendOutput(chunk.toString('utf8').replace(/\r?\n/g, '\r\n'));
  });

  child.stderr?.on('data', (chunk: Buffer) => {
    sendOutput(chunk.toString('utf8').replace(/\r?\n/g, '\r\n'));
  });

  child.on('exit', () => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.close();
    }
  });

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString('utf8')) as { type?: string; data?: string };
      if (msg.type === 'input' && typeof msg.data === 'string') {
        // Echo input in pipe mode and convert CR to LF for child stdin
        const normalized = msg.data === '\r' ? '\n' : msg.data;
        if (msg.data === '\r') {
          sendOutput('\r\n');
        } else {
          sendOutput(msg.data);
        }
        child.stdin?.write(normalized);
      }
    } catch {
      // Ignore malformed WS payloads
    }
  });

  ws.on('close', () => {
    try {
      child.kill();
    } catch {
      // Ignore kill errors
    }
  });
});

export function handleTerminalUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
  terminalWss.handleUpgrade(req, socket, head, (ws) => {
    terminalWss.emit('connection', ws, req);
  });
}
