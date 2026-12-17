# /// script
# requires-python = ">=3.10"
# dependencies = [
#   "faster-whisper>=1.1.0",
# ]
# ///
"""Persistent local speech-to-text worker using faster-whisper (CUDA with CPU fallback)."""

import argparse
import json
import sys
import time

from faster_whisper import WhisperModel


def main() -> int:
  parser = argparse.ArgumentParser(description='Local faster-whisper NDJSON worker')
  parser.add_argument('--model', default='base.en', help='Whisper model name (e.g. tiny.en, base.en, small.en)')
  args = parser.parse_args()

  model_name = args.model.strip() or 'base.en'
  device = 'cuda'
  compute_type = 'float16'

  t0 = time.perf_counter()
  try:
    model = WhisperModel(model_name, device=device, compute_type=compute_type)
  except Exception as cuda_err:  # noqa: BLE001
    sys.stderr.write(f'[stt_worker] CUDA init unavailable ({cuda_err}); falling back to CPU int8\n')
    sys.stderr.flush()
    device = 'cpu'
    compute_type = 'int8'
    model = WhisperModel(model_name, device=device, compute_type=compute_type)

  load_ms = int((time.perf_counter() - t0) * 1000)
  sys.stdout.write(json.dumps({'event': 'ready', 'model': model_name, 'device': device, 'loadMs': load_ms}) + '\n')
  sys.stdout.flush()

  for raw_line in sys.stdin:
    line = raw_line.strip()
    if not line:
      continue

    req_id = ''
    try:
      req = json.loads(line)
      req_id = str(req.get('id', ''))
      audio_path = str(req.get('audioPath', '')).strip()
      language = req.get('language')
      if not audio_path:
        raise ValueError('audioPath is required')

      start = time.perf_counter()
      lang_code = None
      if isinstance(language, str) and language.strip() and not model_name.endswith('.en'):
        lang_code = language.split('-')[0].lower()

      segments, _info = model.transcribe(
        audio_path,
        language=lang_code,
        beam_size=1,
        vad_filter=True,
      )
      text = ' '.join(seg.text.strip() for seg in segments if seg.text and seg.text.strip()).strip()
      duration_ms = int((time.perf_counter() - start) * 1000)

      resp = {
        'id': req_id,
        'ok': True,
        'text': text,
        'device': device,
        'model': model_name,
        'durationMs': duration_ms,
      }
    except Exception as exc:  # noqa: BLE001
      resp = {
        'id': req_id,
        'ok': False,
        'error': str(exc),
      }

    sys.stdout.write(json.dumps(resp) + '\n')
    sys.stdout.flush()

  return 0


if __name__ == '__main__':
  sys.exit(main())
