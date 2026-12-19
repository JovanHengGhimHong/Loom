# /// script
# requires-python = ">=3.10"
# dependencies = [
#   "faster-whisper>=1.1.0",
#   "av>=12,<17",
#   "nvidia-cublas-cu12>=12.0.0",
#   "nvidia-cudnn-cu12>=9.0.0",
# ]
# ///
"""Persistent local speech-to-text worker using faster-whisper (CUDA with CPU fallback)."""

import argparse
import json
import os
import site
import sys
import time
from pathlib import Path


def register_nvidia_dlls() -> None:
  """Register pip-installed NVIDIA cuBLAS/cuDNN DLL directories on Windows."""
  if sys.platform != 'win32':
    return
  dll_dirs: list[Path] = []
  for sp in [*site.getsitepackages(), site.getusersitepackages()]:
    nvidia_root = Path(sp) / 'nvidia'
    if not nvidia_root.is_dir():
      continue
    for sub in ('cublas', 'cudnn', 'cuda_runtime'):
      bin_dir = nvidia_root / sub / 'bin'
      if bin_dir.is_dir():
        dll_dirs.append(bin_dir)
  for d in dll_dirs:
    os.add_dll_directory(str(d))
    os.environ['PATH'] = f'{d}{os.pathsep}{os.environ.get("PATH", "")}'


register_nvidia_dlls()

from faster_whisper import WhisperModel


def main() -> int:
  parser = argparse.ArgumentParser(description='Local faster-whisper NDJSON worker')
  parser.add_argument(
    '--model',
    default='base.en',
    help='Whisper model name (e.g. tiny.en, base.en, small.en)',
  )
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
  sys.stdout.write(
    json.dumps({'event': 'ready', 'model': model_name, 'device': device, 'loadMs': load_ms}) + '\n',
  )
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

      try:
        segments, _info = model.transcribe(
          audio_path,
          language=lang_code,
          beam_size=1,
          vad_filter=True,
          vad_parameters={'min_silence_duration_ms': 400},
        )
        text = ' '.join(seg.text.strip() for seg in segments if seg.text and seg.text.strip()).strip()
      except Exception as infer_err:
        if device == 'cuda':
          sys.stderr.write(
            f'[stt_worker] CUDA inference failed ({infer_err}); retrying on CPU int8\n',
          )
          sys.stderr.flush()
          device = 'cpu'
          compute_type = 'int8'
          model = WhisperModel(model_name, device=device, compute_type=compute_type)
          segments, _info = model.transcribe(
            audio_path,
            language=lang_code,
            beam_size=1,
            vad_filter=True,
            vad_parameters={'min_silence_duration_ms': 400},
          )
          text = ' '.join(
            seg.text.strip() for seg in segments if seg.text and seg.text.strip()
          ).strip()
        else:
          raise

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
