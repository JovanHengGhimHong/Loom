import { spawn } from 'node:child_process';
import type { ChatStreamEvent, ContentBlock } from '../types.js';
import {
  clearRunController,
  isQuotaExhaustedError,
  registerRunController,
  resolveExecutable,
} from './shared.js';

export interface AgyRunOptions {
  threadId: string;
  prompt: string;
  cwd: string;
  cliPath?: string;
  cliSessionId?: string | null;
  apiKey?: string;
  onEvent: (event: ChatStreamEvent) => void;
}

export interface AgyRunResult {
  content: string;
  blocks: ContentBlock[];
  cliSessionId: string | null;
  inputTokens: number;
  outputTokens: number;
  cancelled: boolean;
  quotaExhausted: boolean;
  error?: string;
}

export function runAgy(options: AgyRunOptions): Promise<AgyRunResult> {
  const { threadId, prompt, cwd, cliSessionId, apiKey, onEvent } = options;
  const cliPath = options.cliPath?.trim() || 'agy';
  const controller = registerRunController(threadId);

  return new Promise<AgyRunResult>((resolve) => {
    const args: string[] = ['-p', prompt, '--output-format', 'stream-json'];
    if (cliSessionId) {
      args.push('--resume', cliSessionId);
    }

    const { command, useShell } = resolveExecutable(cliPath);
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (apiKey) {
      env.GEMINI_API_KEY = apiKey;
    }

    const child = spawn(command, args, {
      cwd,
      env,
      shell: useShell,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const blocks: ContentBlock[] = [];
    const seenToolUseIds = new Set<string>();
    let fullText = '';
    let detectedSessionId: string | null = cliSessionId ?? null;
    let inputTokens = 0;
    let outputTokens = 0;
    let stderrText = '';
    let stdoutBuffer = '';
    let rawNonJsonLines: string[] = [];
    let sawJsonEvent = false;
    let cancelled = false;
    let quotaExhausted = false;
    let lastErrorText: string | undefined;
    let finished = false;

    const appendText = (text: string) => {
      if (!text) return;
      fullText += text;
      const last = blocks[blocks.length - 1];
      if (last && last.type === 'text') {
        last.text += text;
      } else {
        blocks.push({ type: 'text', text });
      }
      onEvent({ type: 'text_delta', text });
    };

    const appendThinking = (text: string) => {
      if (!text) return;
      const last = blocks[blocks.length - 1];
      if (last && last.type === 'thinking') {
        last.text += text;
      } else {
        blocks.push({ type: 'thinking', text });
      }
      onEvent({ type: 'thinking_delta', text });
    };

    const emitToolUse = (id: string, name: string, input: unknown) => {
      if (seenToolUseIds.has(id)) return;
      seenToolUseIds.add(id);
      blocks.push({ type: 'tool_use', id, name, input });
      onEvent({ type: 'tool_use', id, name, input });
    };

    const emitToolResult = (toolUseId: string, content: string, isError?: boolean) => {
      blocks.push({ type: 'tool_result', toolUseId, content, isError });
      onEvent({ type: 'tool_result', toolUseId, content, isError });
    };

    const handleParsedObject = (parsed: Record<string, unknown>) => {
      sawJsonEvent = true;

      const sessionCandidate =
        (typeof parsed.session_id === 'string' && parsed.session_id) ||
        (typeof parsed.sessionId === 'string' && parsed.sessionId) ||
        (typeof parsed.conversation_id === 'string' && parsed.conversation_id) ||
        '';
      if (sessionCandidate && sessionCandidate !== detectedSessionId) {
        detectedSessionId = sessionCandidate;
        onEvent({ type: 'session', cliSessionId: detectedSessionId });
      }

      const eventType = typeof parsed.type === 'string' ? parsed.type : '';

      if (eventType === 'text_delta' || eventType === 'text') {
        if (typeof parsed.text === 'string') appendText(parsed.text);
        else if (typeof parsed.content === 'string') appendText(parsed.content);
        return;
      }

      if (eventType === 'thinking_delta' || eventType === 'thinking') {
        if (typeof parsed.text === 'string') appendThinking(parsed.text);
        else if (typeof parsed.thinking === 'string') appendThinking(parsed.thinking);
        return;
      }

      if (eventType === 'tool_use') {
        const id = typeof parsed.id === 'string' ? parsed.id : `tool-${Date.now()}`;
        const name = typeof parsed.name === 'string' ? parsed.name : 'tool';
        emitToolUse(id, name, parsed.input ?? {});
        return;
      }

      if (eventType === 'tool_result') {
        const toolUseId =
          (typeof parsed.toolUseId === 'string' && parsed.toolUseId) ||
          (typeof parsed.tool_use_id === 'string' && parsed.tool_use_id) ||
          'tool';
        const content =
          typeof parsed.content === 'string' ? parsed.content : JSON.stringify(parsed.content ?? '');
        emitToolResult(toolUseId, content, Boolean(parsed.isError ?? parsed.is_error));
        return;
      }

      if (eventType === 'assistant' && parsed.message && typeof parsed.message === 'object') {
        const msg = parsed.message as Record<string, unknown>;
        const contentArr = Array.isArray(msg.content) ? msg.content : [];
        for (const item of contentArr) {
          if (!item || typeof item !== 'object') continue;
          const b = item as Record<string, unknown>;
          if (b.type === 'text' && typeof b.text === 'string') appendText(b.text);
          else if (b.type === 'thinking' && typeof b.thinking === 'string') appendThinking(b.thinking);
          else if (b.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string') {
            emitToolUse(b.id, b.name, b.input ?? {});
          }
        }
        return;
      }

      if (eventType === 'error') {
        const msg =
          (typeof parsed.message === 'string' && parsed.message) ||
          (typeof parsed.error === 'string' && parsed.error) ||
          JSON.stringify(parsed);
        lastErrorText = msg;
        if (isQuotaExhaustedError(msg)) {
          quotaExhausted = true;
        } else {
          onEvent({ type: 'error', message: msg });
        }
        return;
      }

      if (parsed.usage && typeof parsed.usage === 'object') {
        const u = parsed.usage as Record<string, unknown>;
        if (typeof u.input_tokens === 'number') inputTokens = u.input_tokens;
        if (typeof u.output_tokens === 'number') outputTokens = u.output_tokens;
        if (typeof u.inputTokens === 'number') inputTokens = u.inputTokens;
        if (typeof u.outputTokens === 'number') outputTokens = u.outputTokens;
        onEvent({ type: 'usage', inputTokens, outputTokens });
      }

      // Generic JSON fallback (e.g. `{ result: "..." }` or `{ response: "..." }`)
      if (parsed.is_error && typeof parsed.result === 'string') {
        lastErrorText = parsed.result;
        if (isQuotaExhaustedError(parsed.result)) {
          quotaExhausted = true;
        } else {
          onEvent({ type: 'error', message: parsed.result });
        }
      } else if (!fullText) {
        const fallbackText =
          (typeof parsed.result === 'string' && parsed.result) ||
          (typeof parsed.response === 'string' && parsed.response) ||
          (typeof parsed.output === 'string' && parsed.output) ||
          '';
        if (fallbackText) {
          appendText(fallbackText);
        }
      }
    };

    const handleLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line) return;

      try {
        const parsed = JSON.parse(line) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          handleParsedObject(parsed as Record<string, unknown>);
          return;
        }
      } catch {
        // Not valid single-line JSON
      }

      if (isQuotaExhaustedError(line)) {
        quotaExhausted = true;
        lastErrorText = line;
      }
      rawNonJsonLines.push(rawLine);
    };

    const finalize = (errorMessage?: string) => {
      if (finished) return;
      finished = true;
      clearRunController(threadId, controller);
      resolve({
        content: fullText,
        blocks,
        cliSessionId: detectedSessionId,
        inputTokens,
        outputTokens,
        cancelled,
        quotaExhausted,
        error: errorMessage ?? lastErrorText,
      });
    };

    const onAbort = () => {
      cancelled = true;
      if (child.pid && process.platform === 'win32') {
        try {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        } catch {
          child.kill('SIGTERM');
        }
      } else {
        child.kill('SIGTERM');
      }
    };
    controller.signal.addEventListener('abort', onAbort, { once: true });

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuffer += chunk.toString('utf8');
      let newlineIdx = stdoutBuffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = stdoutBuffer.slice(0, newlineIdx);
        stdoutBuffer = stdoutBuffer.slice(newlineIdx + 1);
        handleLine(line);
        newlineIdx = stdoutBuffer.indexOf('\n');
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrText += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      const msg = `Failed to spawn agy CLI (${cliPath}): ${err.message}`;
      onEvent({ type: 'error', message: msg });
      finalize(msg);
    });

    child.on('close', (code) => {
      if (stdoutBuffer.trim()) {
        handleLine(stdoutBuffer);
        stdoutBuffer = '';
      }

      // If stdout was multi-line JSON or plain text, handle it gracefully
      if (!sawJsonEvent && rawNonJsonLines.length > 0 && !fullText) {
        const combined = rawNonJsonLines.join('\n').trim();
        try {
          const parsed = JSON.parse(combined) as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            handleParsedObject(parsed as Record<string, unknown>);
          } else {
            appendText(combined);
          }
        } catch {
          if (code === 0) {
            appendText(combined);
          }
        }
      }

      if (cancelled) {
        onEvent({ type: 'error', message: 'Run cancelled by user.' });
        finalize('Run cancelled by user.');
        return;
      }

      if (stderrText && isQuotaExhaustedError(stderrText)) {
        quotaExhausted = true;
        lastErrorText = stderrText.trim();
      }

      if (quotaExhausted) {
        finalize(lastErrorText || stderrText.trim() || 'Antigravity subscription quota exhausted.');
        return;
      }

      if (code !== 0 && code !== null) {
        const errMsg = lastErrorText || stderrText.trim() || `Antigravity CLI exited with code ${code}`;
        onEvent({ type: 'error', message: errMsg });
        finalize(errMsg);
        return;
      }

      finalize();
    });
  });
}
