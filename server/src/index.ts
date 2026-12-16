import http from 'node:http';
import cors from 'cors';
import express from 'express';
import { ensureHarnessHomeDir } from './config.js';
import { DB_PATH } from './db.js';
import { configRouter } from './routes/config.js';
import { fsRouter } from './routes/fs.js';
import { mcpRouter } from './routes/mcp.js';
import { projectsRouter } from './routes/projects.js';
import { skillsRouter } from './routes/skills.js';
import { threadsRouter } from './routes/threads.js';
import { usageRouter } from './routes/usage.js';
import { workersRouter } from './routes/workers.js';
import { handleTerminalUpgrade } from './terminal.js';
import { workerManager } from './workers/manager.js';
import { handleChatUpgrade } from './wsHub.js';

const PORT = Number(process.env.PORT) || 3141;

ensureHarnessHomeDir();

const app = express();
app.use(cors());
app.use(express.json({ limit: '15mb' }));

app.use('/api', projectsRouter);
app.use('/api', threadsRouter);
app.use('/api', fsRouter);
app.use('/api', usageRouter);
app.use('/api', configRouter);
app.use('/api', workersRouter);
app.use('/api', mcpRouter);
app.use('/api', skillsRouter);

const server = http.createServer(app);

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/ws/chat') {
    handleChatUpgrade(req, socket, head);
    return;
  }
  if (url.pathname === '/ws/terminal') {
    handleTerminalUpgrade(req, socket, head);
    return;
  }
  if (url.pathname === '/ws/workers') {
    workerManager.handleWorkersUpgrade(req, socket, head);
    return;
  }
  socket.destroy();
});

server.listen(PORT, () => {
  console.log(`[server] Agentic Harness backend listening on http://localhost:${PORT}`);
  console.log(`[server] State store: ${DB_PATH}`);
});
