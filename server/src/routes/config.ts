import { Router } from 'express';
import {
  getMaskedConfig,
  loadConfig,
  resolveProviderApiKey,
  updateGlobalConfig,
  type ConfigUpdatePatch,
} from '../config.js';

export const configRouter = Router();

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

configRouter.post('/voice/transcribe', async (req, res) => {
  const body = req.body as
    | { audioBase64?: unknown; mimeType?: unknown; language?: unknown }
    | undefined;

  const audioBase64 = typeof body?.audioBase64 === 'string' ? body.audioBase64.trim() : '';
  const mimeType = typeof body?.mimeType === 'string' && body.mimeType.trim() ? body.mimeType.trim() : 'audio/webm';
  const language = typeof body?.language === 'string' && body.language.trim() ? body.language.trim() : 'en-US';

  if (!audioBase64) {
    res.status(400).json({ error: 'audioBase64 is required.' });
    return;
  }

  const config = loadConfig();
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
