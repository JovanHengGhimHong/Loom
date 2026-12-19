import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureHarnessHomeDir, HARNESS_HOME_DIR } from '../config.js';

export interface McpServerConfig {
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  enabled?: boolean;
}

export interface McpConfigFile {
  mcpServers: Record<string, McpServerConfig>;
}

export interface MergedMcpResponse {
  global: McpConfigFile;
  project: McpConfigFile;
  merged: McpConfigFile;
}

export const GLOBAL_MCP_PATH = path.join(HARNESS_HOME_DIR, 'mcp.json');

export function getProjectMcpPath(projectPath: string): string {
  return path.join(projectPath, '.harness', 'mcp.json');
}

function normalizeServer(raw: unknown): McpServerConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const transport: 'stdio' | 'http' =
    obj.transport === 'http' || (typeof obj.url === 'string' && !obj.command) ? 'http' : 'stdio';

  const normalized: McpServerConfig = {
    transport,
    enabled: obj.enabled !== false,
  };

  if (typeof obj.command === 'string' && obj.command.trim()) {
    normalized.command = obj.command.trim();
  }
  if (Array.isArray(obj.args)) {
    normalized.args = obj.args.filter((a): a is string => typeof a === 'string');
  }
  if (obj.env && typeof obj.env === 'object' && !Array.isArray(obj.env)) {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj.env)) {
      if (typeof v === 'string') env[k] = v;
    }
    if (Object.keys(env).length > 0) normalized.env = env;
  }
  if (typeof obj.url === 'string' && obj.url.trim()) {
    normalized.url = obj.url.trim();
  }
  if (obj.headers && typeof obj.headers === 'object' && !Array.isArray(obj.headers)) {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj.headers)) {
      if (typeof v === 'string') headers[k] = v;
    }
    if (Object.keys(headers).length > 0) normalized.headers = headers;
  }

  return normalized;
}

export function readMcpFile(filePath: string): McpConfigFile {
  if (!fs.existsSync(filePath)) {
    return { mcpServers: {} };
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') {
      return { mcpServers: {} };
    }
    const obj = parsed as Record<string, unknown>;
    const rawServers =
      obj.mcpServers && typeof obj.mcpServers === 'object' && !Array.isArray(obj.mcpServers)
        ? (obj.mcpServers as Record<string, unknown>)
        : {};
    const mcpServers: Record<string, McpServerConfig> = {};
    for (const [name, cfg] of Object.entries(rawServers)) {
      const normalized = normalizeServer(cfg);
      if (normalized) {
        mcpServers[name] = normalized;
      }
    }
    return { mcpServers };
  } catch (err) {
    console.warn(`[mcp] Failed to parse ${filePath}:`, err);
    return { mcpServers: {} };
  }
}

export function loadMergedMcpConfig(projectPath?: string): MergedMcpResponse {
  ensureHarnessHomeDir();
  const globalCfg = readMcpFile(GLOBAL_MCP_PATH);
  const projectCfg = projectPath
    ? readMcpFile(getProjectMcpPath(projectPath))
    : { mcpServers: {} };

  const mergedServers: Record<string, McpServerConfig> = {
    ...globalCfg.mcpServers,
    ...projectCfg.mcpServers,
  };

  return {
    global: globalCfg,
    project: projectCfg,
    merged: { mcpServers: mergedServers },
  };
}

export function saveMcpConfig(
  scope: 'global' | 'project',
  mcpServers: Record<string, McpServerConfig>,
  projectPath?: string,
): MergedMcpResponse {
  ensureHarnessHomeDir();

  const sanitized: Record<string, McpServerConfig> = {};
  for (const [name, cfg] of Object.entries(mcpServers)) {
    const trimmedName = name.trim();
    if (!trimmedName) continue;
    const normalized = normalizeServer(cfg);
    if (normalized) {
      sanitized[trimmedName] = normalized;
    }
  }

  const targetPath =
    scope === 'project'
      ? (() => {
          if (!projectPath) {
            throw new Error('projectPath is required when saving project MCP config.');
          }
          const p = getProjectMcpPath(projectPath);
          fs.mkdirSync(path.dirname(p), { recursive: true });
          return p;
        })()
      : GLOBAL_MCP_PATH;

  fs.writeFileSync(targetPath, JSON.stringify({ mcpServers: sanitized }, null, 2), 'utf8');
  return loadMergedMcpConfig(projectPath);
}

export function writeMergedMcpConfigFile(
  projectPath?: string,
  includeOrchestrator = true,
): string | null {
  const { merged } = loadMergedMcpConfig(projectPath);
  const claudeServers: Record<string, unknown> = {};

  if (includeOrchestrator && merged.mcpServers['harness-orchestrator']?.enabled !== false) {
    const thisDir = path.dirname(fileURLToPath(import.meta.url));
    const orchestratorScript = path.join(thisDir, 'orchestratorServer.ts');
    const tsxCli = path.resolve(thisDir, '../../node_modules/tsx/dist/cli.mjs');
    if (fs.existsSync(orchestratorScript) && fs.existsSync(tsxCli)) {
      claudeServers['harness-orchestrator'] = {
        command: process.execPath,
        args: [tsxCli, orchestratorScript],
      };
    }
  }

  for (const [name, srv] of Object.entries(merged.mcpServers)) {
    if (srv.enabled === false) continue;
    if (srv.transport === 'http') {
      if (!srv.url) continue;
      claudeServers[name] = {
        type: 'http',
        url: srv.url,
        ...(srv.headers ? { headers: srv.headers } : {}),
      };
    } else {
      if (!srv.command) continue;
      claudeServers[name] = {
        command: srv.command,
        args: srv.args ?? [],
        ...(srv.env ? { env: srv.env } : {}),
      };
    }
  }

  if (Object.keys(claudeServers).length === 0) {
    return null;
  }

  ensureHarnessHomeDir();
  const tmpDir = path.join(HARNESS_HOME_DIR, 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true, mode: 0o700 });
  const outPath = path.join(tmpDir, `mcp-${crypto.randomUUID()}.json`);
  fs.writeFileSync(outPath, JSON.stringify({ mcpServers: claudeServers }, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  return outPath;
}
