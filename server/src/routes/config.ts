import { Router } from 'express';
import {
  getMaskedConfig,
  loadConfig,
  resolveProviderApiKey,
  updateGlobalConfig,
  type ConfigUpdatePatch,
} from '../config.js';
import type { ModelCatalog } from '../types.js';
import { localSttManager } from '../voice/localStt.js';

export const configRouter = Router();

const MODEL_CATALOG: ModelCatalog = {
  agy: [
    { id: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)' },
    { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
    { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
    { id: 'gemini-4-neon-low', label: 'Gemini 4 Neon (Low)' },
    { id: 'gemini-4-hydrogen-xhigh', label: 'Gemini 4 Hydrogen (XHigh)' },
    { id: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen (High)' },
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
    { id: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)' },
    { id: 'gemini-4-carbon-high', label: 'Gemini 4 Carbon (High)' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
    { id: 'gemini-4-carbon-low', label: 'Gemini 4 Carbon (Low)' },
    { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' },
  ],
  claude: [
    { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
    { id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)' },
    { id: 'claude-opus-5-5-low', label: 'Claude Opus 5.5 (Low)' },
    { id: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)' },
    { id: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)' },
    { id: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)' },
  ],
};

configRouter.get('/models', (_req, res) => {
  res.json(MODEL_CATALOG);
});

configRouter.get('/config', (_req, res) => {
  res.json(getMaskedConfig());
});

configRouter.put('/config', (req, res) => {
  const body = req.body as ConfigUpdatePatch | undefined;
  if (!body || typeof body !== 'object') {
    res.status(400).json({ error: 'Invalid config payload.' });
    return;
  }
  try {
    const updated = updateGlobalConfig(body);
    res.json(updated);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to update config';
    res.status(500).json({ error: message });
  }
});

const ALLOWED_WHISPER_MODELS = new Set(['tiny.en', 'base.en', 'small.en']);

configRouter.get('/voice/status', (_req, res) => {
  res.json(localSttManager.getStatus());
});

configRouter.post('/voice/transcribe', async (req, res) => {
  const body = req.body as
    | { audioBase64?: unknown; mimeType?: unknown; language?: unknown; model?: unknown }
    | undefined;

  const audioBase64 = typeof body?.audioBase64 === 'string' ? body.audioBase64.trim() : '';
  const mimeType =
    typeof body?.mimeType === 'string' && body.mimeType.trim() ? body.mimeType.trim() : 'audio/webm';
  const language =
    typeof body?.language === 'string' && body.language.trim() ? body.language.trim() : 'en-US';

  if (!audioBase64) {
    res.status(400).json({ error: 'audioBase64 is required.' });
    return;
  }

  const config = loadConfig();
  const requestedModel = typeof body?.model === 'string' ? body.model.trim() : '';
  if (requestedModel && !ALLOWED_WHISPER_MODELS.has(requestedModel)) {
    res.status(400).json({
      error: `Unsupported Whisper model "${requestedModel}". Allowed: tiny.en, base.en, small.en.`,
    });
    return;
  }
  const whisperModel = requestedModel || config.voice?.whisperModel || 'base.en';

  if (config.voice?.engine !== 'gemini') {
    try {
      const result = await localSttManager.transcribe(audioBase64, mimeType, whisperModel, language);
      res.json(result);
      return;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Local Whisper transcription failed';
      res.status(500).json({ error: message });
      return;
    }
  }

  const geminiKey = resolveProviderApiKey('agy', config);
  if (!geminiKey) {
    res.status(400).json({
      error: 'Gemini API key is required for server-side voice transcription. Configure it in Settings.',
    });
    return;
  }

  const model = 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  try {
    const apiRes = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': geminiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `Transcribe this spoken audio accurately in ${language}. Return only the verbatim transcript text with no extra commentary.`,
              },
              {
                inlineData: {
                  mimeType,
                  data: audioBase64,
                },
              },
            ],
          },
        ],
      }),
    });

    if (!apiRes.ok) {
      const errText = await apiRes.text().catch(() => apiRes.statusText);
      res.status(apiRes.status).json({ error: `Gemini STT error: ${errText}` });
      return;
    }

    const data = (await apiRes.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text =
      data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('')
        .trim() ?? '';

    res.json({ text });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Voice transcription failed';
    res.status(500).json({ error: message });
  }
});
