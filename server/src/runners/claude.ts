import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { writeMergedMcpConfigFile } from '../mcp/config.js';
import type { ChatStreamEvent, ContentBlock, PermissionMode } from '../types.js';
import {
  clearRunController,
  isQuotaExhaustedError,
  registerRunController,
  resolveExecutable,
} from './shared.js';

export interface ClaudeRunOptions {
  threadId: string;
  prompt: string;
  cwd: string;
  cliPath?: string;
  model?: string;
  permissionMode?: PermissionMode;
  cliSessionId?: string | null;
  apiKey?: string;
  onEvent: (event: ChatStreamEvent) => void;
}

export interface ClaudeRunResult {
  content: string;
  blocks: ContentBlock[];
  cliSessionId: string | null;
  inputTokens: number;
  outputTokens: number;
  cancelled: boolean;
  quotaExhausted: boolean;
  error?: string;
}

function stringifyToolResult(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object' && 'text' in item && typeof (item as { text: unknown }).text === 'string') {
          return (item as { text: string }).text;
        }
        return JSON.stringify(item);
      })
      .join('\n');
  }
  if (content == null) {
    return '';
  }
  return JSON.stringify(content);
}

export function runClaude(options: ClaudeRunOptions): Promise<ClaudeRunResult> {
  const { threadId, prompt, cwd, model, permissionMode, cliSessionId, apiKey, onEvent } = options;
  const cliPath = options.cliPath?.trim() || 'claude';
  const controller = registerRunController(threadId);

  return new Promise<ClaudeRunResult>((resolve) => {
    const args: string[] = ['-p', prompt, '--output-format', 'stream-json', '--verbose'];
    if (model?.trim()) {
      args.push('--model', model.trim());
    }
    const effectivePerm: PermissionMode = permissionMode ?? 'auto_decide';
    if (effectivePerm === 'request_review') {
      args.push('--permission-mode', 'plan');
    } else if (effectivePerm === 'turbo') {
      args.push('--dangerously-skip-permissions');
    } else {
      args.push('--permission-mode', 'auto');
    }
    if (cliSessionId) {
      args.push('--resume', cliSessionId);
    }
    const mcpConfigPath = writeMergedMcpConfigFile(cwd);
    if (mcpConfigPath) {
      args.push('--mcp-config', mcpConfigPath);
    }

    const { command, useShell } = resolveExecutable(cliPath);
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (apiKey) {
      env.ANTHROPIC_API_KEY = apiKey;
    }

    const child = spawn(command, args, {
      cwd,
      env,
      shell: useShell,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const blocks: ContentBlock[] = [];
    const seenToolUseIds = new Set<string>();
    const seenToolResultIds = new Set<string>();
    let fullText = '';
    let streamedViaDelta = false;
    let detectedSessionId: string | null = cliSessionId ?? null;
    let inputTokens = 0;
    let outputTokens = 0;
    let stderrText = '';
    let stdoutBuffer = '';
    let cancelled = false;
    let quotaExhausted = false;
    let lastErrorText: string | undefined;
    let finished = false;

    const appendTextBlock = (text: string) => {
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

    const appendThinkingBlock = (text: string) => {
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
      const key = `${toolUseId}:${content.length}`;
      if (seenToolResultIds.has(key)) return;
      seenToolResultIds.add(key);
      blocks.push({ type: 'tool_result', toolUseId, content, isError });
      onEvent({ type: 'tool_result', toolUseId, content, isError });
    };

    const handleLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line) return;

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(line) as Record<string, unknown>;
      } catch {
        if (isQuotaExhaustedError(line)) {
          quotaExhausted = true;
          lastErrorText = line;
        }
        return;
      }

      if (typeof parsed.session_id === 'string' && parsed.session_id && parsed.session_id !== detectedSessionId) {
        detectedSessionId = parsed.session_id;
        onEvent({ type: 'session', cliSessionId: detectedSessionId });
      }

      const eventType = parsed.type;

      if (eventType === 'stream_event' && parsed.event && typeof parsed.event === 'object') {
        const ev = parsed.event as Record<string, unknown>;
        if (ev.type === 'content_block_delta' && ev.delta && typeof ev.delta === 'object') {
          const delta = ev.delta as Record<string, unknown>;
          if (delta.type === 'text_delta' && typeof delta.text === 'string') {
            streamedViaDelta = true;
            appendTextBlock(delta.text);
          } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
            streamedViaDelta = true;
            appendThinkingBlock(delta.thinking);
          }
        } else if (ev.type === 'message_delta' && ev.usage && typeof ev.usage === 'object') {
          const u = ev.usage as Record<string, unknown>;
          if (typeof u.input_tokens === 'number') inputTokens = u.input_tokens;
          if (typeof u.output_tokens === 'number') outputTokens = u.output_tokens;
          onEvent({ type: 'usage', inputTokens, outputTokens });
        }
        return;
      }

      if (eventType === 'assistant' && parsed.message && typeof parsed.message === 'object') {
        const msg = parsed.message as Record<string, unknown>;
        const contentArr = Array.isArray(msg.content) ? msg.content : [];
        for (const rawBlock of contentArr) {
          if (!rawBlock || typeof rawBlock !== 'object') continue;
          const b = rawBlock as Record<string, unknown>;
          if (b.type === 'text' && typeof b.text === 'string') {
            if (!streamedViaDelta) {
              appendTextBlock(b.text);
            }
          } else if (b.type === 'thinking' && typeof b.thinking === 'string') {
            if (!streamedViaDelta) {
              appendThinkingBlock(b.thinking);
            }
          } else if (b.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string') {
            emitToolUse(b.id, b.name, b.input ?? {});
          }
        }
        streamedViaDelta = false;

        if (msg.usage && typeof msg.usage === 'object') {
          const u = msg.usage as Record<string, unknown>;
          if (typeof u.input_tokens === 'number') inputTokens = Math.max(inputTokens, u.input_tokens);
          if (typeof u.output_tokens === 'number') outputTokens = Math.max(outputTokens, u.output_tokens);
          onEvent({ type: 'usage', inputTokens, outputTokens });
        }
        return;
      }

      if (eventType === 'user' && parsed.message && typeof parsed.message === 'object') {
        const msg = parsed.message as Record<string, unknown>;
        const contentArr = Array.isArray(msg.content) ? msg.content : [];
        for (const rawBlock of contentArr) {
          if (!rawBlock || typeof rawBlock !== 'object') continue;
          const b = rawBlock as Record<string, unknown>;
          if (b.type === 'tool_result' && typeof b.tool_use_id === 'string') {
            emitToolResult(b.tool_use_id, stringifyToolResult(b.content), Boolean(b.is_error));
          }
        }
        return;
      }

      if (eventType === 'result') {
        if (parsed.usage && typeof parsed.usage === 'object') {
          const u = parsed.usage as Record<string, unknown>;
          if (typeof u.input_tokens === 'number') inputTokens = u.input_tokens;
          if (typeof u.output_tokens === 'number') outputTokens = u.output_tokens;
          onEvent({ type: 'usage', inputTokens, outputTokens });
        }
        if (parsed.is_error && typeof parsed.result === 'string') {
          lastErrorText = parsed.result;
          if (isQuotaExhaustedError(parsed.result)) {
            quotaExhausted = true;
          } else {
            onEvent({ type: 'error', message: parsed.result });
          }
        } else if (!fullText && typeof parsed.result === 'string' && parsed.result.length > 0) {
          appendTextBlock(parsed.result);
        }
      }
    };

    const finalize = (errorMessage?: string) => {
      if (finished) return;
      finished = true;
      clearRunController(threadId, controller);
      if (mcpConfigPath) {
        try {
          fs.unlinkSync(mcpConfigPath);
        } catch {
          // Ignore temp MCP config cleanup errors
        }
      }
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
      const msg = `Failed to spawn claude CLI (${cliPath}): ${err.message}`;
      onEvent({ type: 'error', message: msg });
      finalize(msg);
    });

    child.on('close', (code) => {
      if (stdoutBuffer.trim()) {
        handleLine(stdoutBuffer);
        stdoutBuffer = '';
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
        finalize(lastErrorText || stderrText.trim() || 'Claude subscription quota exhausted.');
        return;
      }
      if (code !== 0 && code !== null) {
        const errMsg = lastErrorText || stderrText.trim() || `Claude CLI exited with code ${code}`;
        onEvent({ type: 'error', message: errMsg });
        finalize(errMsg);
        return;
      }
      finalize();
    });
  });
}
