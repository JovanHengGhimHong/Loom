import { execFileSync } from 'node:child_process';

const activeControllers = new Map<string, AbortController>();

export function registerRunController(threadId: string): AbortController {
  if (activeControllers.has(threadId)) {
    cancelThreadRun(threadId);
  }
  const controller = new AbortController();
  activeControllers.set(threadId, controller);
  return controller;
}

export function clearRunController(threadId: string, controller: AbortController): void {
  if (activeControllers.get(threadId) === controller) {
    activeControllers.delete(threadId);
  }
}

export function isThreadRunning(threadId: string): boolean {
  return activeControllers.has(threadId);
}

export function cancelThreadRun(threadId: string): boolean {
  const controller = activeControllers.get(threadId);
  if (!controller) {
    return false;
  }
  controller.abort();
  activeControllers.delete(threadId);
  return true;
}

const QUOTA_PATTERNS: RegExp[] = [
  /rate[\s_-]*limit/i,
  /quota[\s_-]*exhausted/i,
  /quota[\s_-]*exceeded/i,
  /usage[\s_-]*limit/i,
  /insufficient[\s_-]*quota/i,
  /resource[\s_-]*exhausted/i,
  /too[\s_-]*many[\s_-]*requests/i,
  /\b429\b/,
  /credit[\s_-]*balance[\s_-]*(is[\s_-]*)?too[\s_-]*low/i,
  /out[\s_-]*of[\s_-]*(credits|quota|usage)/i,
  /hit[\s_-]*your[\s_-]*(limit|quota)/i,
  /reached[\s_-]*(your[\s_-]*)?(usage[\s_-]*)?limit/i,
];

export function isQuotaExhaustedError(text: string): boolean {
  if (!text) {
    return false;
  }
  return QUOTA_PATTERNS.some((pattern) => pattern.test(text));
}

export function resolveExecutable(cliPath: string): { command: string; useShell: boolean } {
  if (process.platform !== 'win32') {
    return { command: cliPath, useShell: false };
  }
  const lower = cliPath.toLowerCase();
  if (lower.endsWith('.cmd') || lower.endsWith('.bat')) {
    return { command: cliPath, useShell: true };
  }
  if (lower.endsWith('.exe')) {
    return { command: cliPath, useShell: false };
  }
  try {
    const out = execFileSync('where.exe', [cliPath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const lines = out
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const exeMatch = lines.find((l) => l.toLowerCase().endsWith('.exe'));
    if (exeMatch) {
      return { command: exeMatch, useShell: false };
    }
    const cmdMatch = lines.find((l) => l.toLowerCase().endsWith('.cmd') || l.toLowerCase().endsWith('.bat'));
    if (cmdMatch) {
      return { command: cmdMatch, useShell: true };
    }
  } catch {
    // Fallback to raw cliPath
  }
  return { command: cliPath, useShell: false };
}
