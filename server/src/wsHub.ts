import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket } from 'ws';
import type { ChatStreamEvent } from './types.js';

const chatWss = new WebSocketServer({ noServer: true });
const threadSubscribers = new Map<string, Set<WebSocket>>();

chatWss.on('connection', (ws, req) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const threadId = url.searchParams.get('threadId');
  if (!threadId) {
    ws.close(1008, 'Missing threadId query parameter');
    return;
  }

  let subs = threadSubscribers.get(threadId);
  if (!subs) {
    subs = new Set<WebSocket>();
    threadSubscribers.set(threadId, subs);
  }
  subs.add(ws);

  ws.on('close', () => {
    const current = threadSubscribers.get(threadId);
    if (!current) {
      return;
    }
    current.delete(ws);
    if (current.size === 0) {
      threadSubscribers.delete(threadId);
    }
  });
});

export function handleChatUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
  chatWss.handleUpgrade(req, socket, head, (ws) => {
    chatWss.emit('connection', ws, req);
  });
}

export function broadcastToThread(threadId: string, event: ChatStreamEvent): void {
  const subs = threadSubscribers.get(threadId);
  if (!subs || subs.size === 0) {
    return;
  }
  const payload = JSON.stringify(event);
  for (const ws of subs) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  }
}
