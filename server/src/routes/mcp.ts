import { Router } from 'express';
import { testMcpServer } from '../mcp/client.js';
import {
  loadMergedMcpConfig,
  saveMcpConfig,
  type McpServerConfig,
} from '../mcp/config.js';

export const mcpRouter = Router();

mcpRouter.get('/mcp', (req, res) => {
  const projectPath =
    typeof req.query.projectPath === 'string' && req.query.projectPath.trim()
      ? req.query.projectPath.trim()
      : undefined;
  res.json(loadMergedMcpConfig(projectPath));
});

mcpRouter.put('/mcp', (req, res) => {
  const body = req.body as
    | {
        scope?: unknown;
        projectPath?: unknown;
        mcpServers?: unknown;
      }
    | undefined;

  const scope = body?.scope === 'project' ? 'project' : 'global';
  const projectPath =
    typeof body?.projectPath === 'string' && body.projectPath.trim()
      ? body.projectPath.trim()
      : undefined;

  if (!body?.mcpServers || typeof body.mcpServers !== 'object' || Array.isArray(body.mcpServers)) {
    res.status(400).json({ error: 'mcpServers object is required.' });
    return;
  }

  try {
    const updated = saveMcpConfig(
      scope,
      body.mcpServers as Record<string, McpServerConfig>,
      projectPath,
    );
    res.json(updated);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to save MCP config.',
    });
  }
});

mcpRouter.post('/mcp/test', async (req, res) => {
  const body = req.body as
    | {
        name?: unknown;
        server?: unknown;
      }
    | undefined;

  const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : 'server';
  if (!body?.server || typeof body.server !== 'object') {
    res.status(400).json({ ok: false, error: 'server config object is required.' });
    return;
  }

  const result = await testMcpServer(name, body.server as McpServerConfig);
  res.json(result);
});
