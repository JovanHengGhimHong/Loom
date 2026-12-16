import { spawn } from 'node:child_process';
import { Router } from 'express';
import { loadConfig } from '../config.js';
import { getApiUsageSummary } from '../db.js';
import { resolveExecutable } from '../runners/shared.js';
import type { ProviderId, UsageProbeResult } from '../types.js';

export const usageRouter = Router();

function tryParseJson(raw: string): unknown | undefined {
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    // Try extracting the last JSON line (NDJSON or verbose output)
    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        return JSON.parse(lines[i]) as unknown;
      } catch {
        // continue
      }
    }
    return undefined;
  }
}

function probeProviderUsage(provider: ProviderId, cliPath?: string): Promise<UsageProbeResult> {
  const defaultBin = provider === 'agy' ? 'agy' : 'claude';
  const bin = cliPath?.trim() || defaultBin;
  const checkedAt = new Date().toISOString();

  return new Promise<UsageProbeResult>((resolve) => {
    const { command, useShell } = resolveExecutable(bin);
    const args = ['-p', '/usage', '--output-format', 'json'];

    let stdout = '';
    let stderr = '';
    let settled = false;

    const child = spawn(command, args, {
      shell: useShell,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      resolve({
        provider,
        ok: false,
        rawOutput: (stdout || stderr).trim(),
        error: `Usage probe timed out after 20s (${bin} -p /usage --output-format json).`,
        checkedAt,
      });
    }, 20_000);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({
        provider,
        ok: false,
        rawOutput: (stdout || stderr).trim(),
        error: `Failed to execute ${bin}: ${err.message}`,
        checkedAt,
      });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      const rawOutput = stdout.trim() || stderr.trim();
      const parsed = tryParseJson(stdout);
      if (code === 0 && (parsed !== undefined || rawOutput.length > 0)) {
        resolve({
          provider,
          ok: true,
          parsed,
          rawOutput,
          checkedAt,
        });
        return;
      }
      resolve({
        provider,
        ok: false,
        parsed,
        rawOutput,
        error: stderr.trim() || `${bin} exited with code ${code ?? 'unknown'}`,
        checkedAt,
      });
    });
  });
}

usageRouter.post('/usage/probe', async (req, res) => {
  const body = req.body as { provider?: unknown } | undefined;
  const provider: ProviderId = body?.provider === 'agy' ? 'agy' : 'claude';
  const config = loadConfig();
  const cliPath = config.providers[provider]?.cliPath;

  const result = await probeProviderUsage(provider, cliPath);
  res.json(result);
});

usageRouter.get('/usage/api-summary', (_req, res) => {
  const summary = getApiUsageSummary();
  res.json(summary);
});
