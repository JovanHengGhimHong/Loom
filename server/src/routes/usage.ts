import { spawn } from 'node:child_process';
import { Router } from 'express';
import { loadConfig } from '../config.js';
import { getApiUsageSummary } from '../db.js';
import { resolveExecutable } from '../runners/shared.js';
import type { ProviderId, UsageLimitItem, UsageProbeResult } from '../types.js';

export const usageRouter = Router();

function tryParseJson(raw: string): unknown | undefined {
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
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

function normalizeAgyLimitLabel(rawLabel: string): string {
  const lower = rawLabel.trim().toLowerCase();
  if (lower.includes('five hour') || lower.includes('5 hour') || lower.includes('5-hour')) {
    return '5-Hour Limit';
  }
  if (lower.includes('weekly')) {
    return 'Weekly Limit';
  }
  return rawLabel.replace(/\s*remaining\s*$/i, '').trim() || rawLabel.trim();
}

export function parseAgyUsageLimits(stdout: string): UsageLimitItem[] {
  const limits: UsageLimitItem[] = [];
  const lines = stdout.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const cols = rawLine.split('\t').map((c) => c.trim());
    if (cols.length < 3) continue;

    // Strictly include only Gemini Models rows (never Claude and GPT models)
    if (!cols[0].toLowerCase().startsWith('gemini models')) {
      continue;
    }

    const label = normalizeAgyLimitLabel(cols[1]);
    const pctMatch = cols[2].match(/(\d+(?:\.\d+)?)\s*%/);
    if (!pctMatch) continue;

    const remainingPercent = Math.max(0, Math.min(100, Math.round(Number(pctMatch[1]))));
    const resetsAt = cols[3] && cols[3].length > 0 ? cols[3] : undefined;

    limits.push({
      label,
      remainingPercent,
      ...(resetsAt ? { resetsAt } : {}),
    });
  }

  return limits;
}

function parseClaudeUsageLimits(parsed: unknown, rawOutput: string): UsageLimitItem[] {
  const limits: UsageLimitItem[] = [];
  const textToScan =
    typeof parsed === 'object' && parsed !== null
      ? JSON.stringify(parsed)
      : rawOutput;

  // Attempt to extract 5-hour / weekly percentages if present in Claude output
  const fiveHourMatch = textToScan.match(/(?:5[\s-]*hour|five[\s-]*hour)[^0-9]{0,40}(\d+(?:\.\d+)?)\s*%/i);
  if (fiveHourMatch) {
    limits.push({
      label: '5-Hour Limit',
      remainingPercent: Math.max(0, Math.min(100, Math.round(Number(fiveHourMatch[1])))),
    });
  }
  const weeklyMatch = textToScan.match(/weekly[^0-9]{0,40}(\d+(?:\.\d+)?)\s*%/i);
  if (weeklyMatch) {
    limits.push({
      label: 'Weekly Limit',
      remainingPercent: Math.max(0, Math.min(100, Math.round(Number(weeklyMatch[1])))),
    });
  }

  return limits;
}

function probeProviderUsage(provider: ProviderId, cliPath?: string): Promise<UsageProbeResult> {
  const defaultBin = provider === 'agy' ? 'agy' : 'claude';
  const bin = cliPath?.trim() || defaultBin;
  const checkedAt = new Date().toISOString();
  const args = provider === 'agy' ? ['usage'] : ['-p', '/usage', '--output-format', 'json'];

  return new Promise<UsageProbeResult>((resolve) => {
    const { command, useShell } = resolveExecutable(bin);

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
        error: `Usage probe timed out after 20s (${bin} ${args.join(' ')}).`,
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

      if (provider === 'agy') {
        const limits = parseAgyUsageLimits(stdout);
        if (code === 0 && (limits.length > 0 || rawOutput.length > 0)) {
          resolve({
            provider,
            ok: true,
            limits,
            parsed: { limits },
            rawOutput,
            checkedAt,
          });
          return;
        }
        resolve({
          provider,
          ok: false,
          limits,
          rawOutput,
          error: stderr.trim() || `${bin} exited with code ${code ?? 'unknown'}`,
          checkedAt,
        });
        return;
      }

      const parsed = tryParseJson(stdout);
      const limits = parseClaudeUsageLimits(parsed, rawOutput);
      if (code === 0 && (parsed !== undefined || rawOutput.length > 0)) {
        resolve({
          provider,
          ok: true,
          ...(limits.length > 0 ? { limits } : {}),
          parsed,
          rawOutput,
          checkedAt,
        });
        return;
      }
      resolve({
        provider,
        ok: false,
        ...(limits.length > 0 ? { limits } : {}),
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
