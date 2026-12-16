import type { ChatStreamEvent, ContentBlock, Message, ProviderId } from '../types.js';
import { clearRunController, isQuotaExhaustedError, registerRunController } from './shared.js';

export interface ApiFallbackOptions {
  threadId: string;
  provider: ProviderId;
  apiKey: string;
  model?: string;
  history: Message[];
  prompt: string;
  onEvent: (event: ChatStreamEvent) => void;
}

export interface ApiFallbackResult {
  content: string;
  blocks: ContentBlock[];
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  cancelled: boolean;
  quotaExhausted: boolean;
  error?: string;
}

// Per-million-token pricing (USD)
const MODEL_PRICING: Record<string, { inputPerMillion: number; outputPerMillion: number }> = {
  'claude-sonnet-4-20250514': { inputPerMillion: 3.0, outputPerMillion: 15.0 },
  'claude-opus-4-20250514': { inputPerMillion: 15.0, outputPerMillion: 75.0 },
  'claude-3-7-sonnet-20250219': { inputPerMillion: 3.0, outputPerMillion: 15.0 },
  'claude-3-5-sonnet-20241022': { inputPerMillion: 3.0, outputPerMillion: 15.0 },
  'claude-3-5-haiku-20241022': { inputPerMillion: 0.8, outputPerMillion: 4.0 },
  'gemini-2.5-pro': { inputPerMillion: 1.25, outputPerMillion: 10.0 },
  'gemini-2.5-flash': { inputPerMillion: 0.15, outputPerMillion: 0.6 },
  'gemini-2.0-flash': { inputPerMillion: 0.1, outputPerMillion: 0.4 },
};

function resolveApiModel(provider: ProviderId, requestedModel?: string): string {
  const trimmed = requestedModel?.trim();
  if (provider === 'claude') {
    if (!trimmed) return 'claude-sonnet-4-20250514';
    const lower = trimmed.toLowerCase();
    if (lower.startsWith('claude-opus-5-5')) return 'claude-opus-4-20250514';
    if (lower.startsWith('claude-sonnet-5-5')) return 'claude-sonnet-4-20250514';
    return trimmed;
  }
  if (!trimmed) {
    return 'gemini-2.5-pro';
  }
  const lower = trimmed.toLowerCase();
  // Map Antigravity CLI model IDs to public Gemini REST API model IDs when running in API fallback mode
  if (lower.startsWith('gemini-4-carbon')) {
    return 'gemini-2.5-flash';
  }
  if (
    lower.startsWith('gemini-4-neon') ||
    lower.startsWith('gemini-4-hydrogen') ||
    lower.startsWith('gemini-pro-orchestrator')
  ) {
    return 'gemini-2.5-pro';
  }
  return trimmed;
}

export function computeCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const lower = model.toLowerCase();
  let pricing = MODEL_PRICING[lower];
  if (!pricing) {
    if (lower.includes('opus')) {
      pricing = { inputPerMillion: 15.0, outputPerMillion: 75.0 };
    } else if (lower.includes('haiku')) {
      pricing = { inputPerMillion: 0.8, outputPerMillion: 4.0 };
    } else if (lower.includes('claude')) {
      pricing = { inputPerMillion: 3.0, outputPerMillion: 15.0 };
    } else if (lower.includes('flash')) {
      pricing = { inputPerMillion: 0.15, outputPerMillion: 0.6 };
    } else {
      pricing = { inputPerMillion: 1.25, outputPerMillion: 10.0 };
    }
  }
  const cost =
    (inputTokens / 1_000_000) * pricing.inputPerMillion +
    (outputTokens / 1_000_000) * pricing.outputPerMillion;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

async function consumeSseStream(
  body: ReadableStream<Uint8Array>,
  onData: (data: string) => void
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });

    let lineEnd = buffer.indexOf('\n');
    while (lineEnd !== -1) {
      const line = buffer.slice(0, lineEnd).trimEnd();
      buffer = buffer.slice(lineEnd + 1);
      if (line.startsWith('data:')) {
        const payload = line.slice(5).trim();
        if (payload && payload !== '[DONE]') {
          onData(payload);
        }
      }
      lineEnd = buffer.indexOf('\n');
    }
  }

  const remaining = buffer.trim();
  if (remaining.startsWith('data:')) {
    const payload = remaining.slice(5).trim();
    if (payload && payload !== '[DONE]') {
      onData(payload);
    }
  }
}

export async function runApiFallback(options: ApiFallbackOptions): Promise<ApiFallbackResult> {
  const { threadId, provider, apiKey, history, prompt, onEvent } = options;
  const model = resolveApiModel(provider, options.model);
  const controller = registerRunController(threadId);

  const blocks: ContentBlock[] = [];
  let fullText = '';
  let inputTokens = 0;
  let outputTokens = 0;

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

  try {
    if (provider === 'claude') {
      const messages = [
        ...history
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .map((m) => ({ role: m.role, content: m.content })),
        { role: 'user' as const, content: prompt },
      ];

      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 8192,
          stream: true,
          messages,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => res.statusText);
        const quota = res.status === 429 || isQuotaExhaustedError(errBody);
        const msg = `Anthropic API error (${res.status}): ${errBody}`;
        onEvent({ type: 'error', message: msg });
        return {
          content: fullText,
          blocks,
          model,
          inputTokens,
          outputTokens,
          costUsd: 0,
          cancelled: false,
          quotaExhausted: quota,
          error: msg,
        };
      }

      if (!res.body) {
        throw new Error('Anthropic API returned an empty response body.');
      }

      await consumeSseStream(res.body, (data) => {
        try {
          const ev = JSON.parse(data) as Record<string, unknown>;
          if (ev.type === 'message_start' && ev.message && typeof ev.message === 'object') {
            const m = ev.message as Record<string, unknown>;
            if (m.usage && typeof m.usage === 'object') {
              const u = m.usage as Record<string, unknown>;
              if (typeof u.input_tokens === 'number') inputTokens = u.input_tokens;
            }
          } else if (ev.type === 'content_block_delta' && ev.delta && typeof ev.delta === 'object') {
            const delta = ev.delta as Record<string, unknown>;
            if (delta.type === 'text_delta' && typeof delta.text === 'string') {
              appendText(delta.text);
            } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
              appendThinking(delta.thinking);
            }
          } else if (ev.type === 'message_delta' && ev.usage && typeof ev.usage === 'object') {
            const u = ev.usage as Record<string, unknown>;
            if (typeof u.output_tokens === 'number') outputTokens = u.output_tokens;
          }
        } catch {
          // Ignore malformed SSE event
        }
      });
    } else {
      const contents = [
        ...history
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          })),
        { role: 'user', parts: [{ text: prompt }] },
      ];

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({ contents }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => res.statusText);
        const quota = res.status === 429 || isQuotaExhaustedError(errBody);
        const msg = `Gemini API error (${res.status}): ${errBody}`;
        onEvent({ type: 'error', message: msg });
        return {
          content: fullText,
          blocks,
          model,
          inputTokens,
          outputTokens,
          costUsd: 0,
          cancelled: false,
          quotaExhausted: quota,
          error: msg,
        };
      }

      if (!res.body) {
        throw new Error('Gemini API returned an empty response body.');
      }

      await consumeSseStream(res.body, (data) => {
        try {
          const ev = JSON.parse(data) as Record<string, unknown>;
          const candidates = Array.isArray(ev.candidates) ? ev.candidates : [];
          for (const cand of candidates) {
            if (!cand || typeof cand !== 'object') continue;
            const c = cand as Record<string, unknown>;
            const content = c.content as Record<string, unknown> | undefined;
            const parts = Array.isArray(content?.parts) ? content.parts : [];
            for (const part of parts) {
              if (!part || typeof part !== 'object') continue;
              const p = part as Record<string, unknown>;
              if (typeof p.text === 'string') {
                if (p.thought === true) {
                  appendThinking(p.text);
                } else {
                  appendText(p.text);
                }
              }
            }
          }
          if (ev.usageMetadata && typeof ev.usageMetadata === 'object') {
            const u = ev.usageMetadata as Record<string, unknown>;
            if (typeof u.promptTokenCount === 'number') inputTokens = u.promptTokenCount;
            if (typeof u.candidatesTokenCount === 'number') outputTokens = u.candidatesTokenCount;
          }
        } catch {
          // Ignore malformed SSE event
        }
      });
    }

    const costUsd = computeCostUsd(model, inputTokens, outputTokens);
    onEvent({ type: 'usage', inputTokens, outputTokens, costUsd });

    return {
      content: fullText,
      blocks,
      model,
      inputTokens,
      outputTokens,
      costUsd,
      cancelled: false,
      quotaExhausted: false,
    };
  } catch (err) {
    if (controller.signal.aborted) {
      const msg = 'Run cancelled by user.';
      onEvent({ type: 'error', message: msg });
      return {
        content: fullText,
        blocks,
        model,
        inputTokens,
        outputTokens,
        costUsd: computeCostUsd(model, inputTokens, outputTokens),
        cancelled: true,
        quotaExhausted: false,
        error: msg,
      };
    }
    const msg = err instanceof Error ? err.message : 'API fallback request failed.';
    onEvent({ type: 'error', message: msg });
    return {
      content: fullText,
      blocks,
      model,
      inputTokens,
      outputTokens,
      costUsd: computeCostUsd(model, inputTokens, outputTokens),
      cancelled: false,
      quotaExhausted: isQuotaExhaustedError(msg),
      error: msg,
    };
  } finally {
    clearRunController(threadId, controller);
  }
}
