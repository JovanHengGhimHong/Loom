import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Mic, MicOff } from 'lucide-react';
import { api } from '../api';

interface VoiceButtonProps {
  onRecordingStart?: () => void;
  onLiveTranscript?: (text: string) => void;
  onFinalTranscript: (text: string) => void;
  onError?: (message: string | null) => void;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read recorded audio'));
    reader.readAsDataURL(blob);
  });
}

function pickAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

export function VoiceButton({
  onRecordingStart,
  onLiveTranscript,
  onFinalTranscript,
  onError,
}: VoiceButtonProps) {
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const liveTimerRef = useRef<number | null>(null);
  const liveInFlightRef = useRef(false);
  const lastChunkCountRef = useRef(0);
  const sessionIdRef = useRef(0);
  const startingRef = useRef(false);
  const mountedRef = useRef(true);
  const toggleRef = useRef<() => void>(() => {});

  const clearLiveTimer = useCallback(() => {
    if (liveTimerRef.current !== null) {
      window.clearInterval(liveTimerRef.current);
      liveTimerRef.current = null;
    }
    liveInFlightRef.current = false;
    lastChunkCountRef.current = 0;
  }, []);

  const releaseStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
  }, []);

  const stopRecording = useCallback(() => {
    clearLiveTimer();
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // ignore stop errors
      }
    }
    setRecording(false);
  }, [clearLiveTimer]);

  const reportError = useCallback(
    (msg: string | null) => {
      setVoiceError(msg);
      onError?.(msg);
    },
    [onError],
  );

  const startRecording = useCallback(async () => {
    if (transcribing || startingRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      reportError('Microphone recording is not supported in this browser.');
      return;
    }

    startingRef.current = true;
    reportError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        return;
      }
      releaseStream();
      streamRef.current = stream;
      chunksRef.current = [];

      const mimeType = pickAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onerror = () => {
        clearLiveTimer();
        reportError('Microphone recording error.');
        setRecording(false);
        releaseStream();
      };

      const activeSession = ++sessionIdRef.current;
      lastChunkCountRef.current = 0;

      recorder.onstop = () => {
        clearLiveTimer();
        releaseStream();
        mediaRecorderRef.current = null;
        const recordedMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: recordedMime });
        chunksRef.current = [];
        sessionIdRef.current += 1;

        if (blob.size < 256) {
          return;
        }

        setTranscribing(true);
        void blobToBase64(blob)
          .then((audioBase64) =>
            api.transcribeVoice({
              audioBase64,
              mimeType: recordedMime,
              language: 'en-US',
            }),
          )
          .then((res) => {
            const text = res.text?.trim() ?? '';
            if (text) {
              reportError(null);
              onFinalTranscript(text);
            } else {
              reportError('No speech detected in recording.');
            }
          })
          .catch((err) => {
            reportError(err instanceof Error ? err.message : 'Transcription failed.');
          })
          .finally(() => {
            setTranscribing(false);
          });
      };

      mediaRecorderRef.current = recorder;
      onRecordingStart?.();
      recorder.start(250);
      setRecording(true);

      // Live chunked transcription every 1.8s using the valid cumulative WebM buffer
      liveTimerRef.current = window.setInterval(() => {
        if (liveInFlightRef.current) return;
        if (chunksRef.current.length === 0 || chunksRef.current.length === lastChunkCountRef.current) {
          return;
        }
        const recordedMime = recorder.mimeType || mimeType || 'audio/webm';
        const snapshot = new Blob(chunksRef.current, { type: recordedMime });
        if (snapshot.size < 512) return;

        lastChunkCountRef.current = chunksRef.current.length;
        liveInFlightRef.current = true;
        void blobToBase64(snapshot)
          .then((audioBase64) =>
            api.transcribeVoice({
              audioBase64,
              mimeType: recordedMime,
              language: 'en-US',
            }),
          )
          .then((res) => {
            if (sessionIdRef.current !== activeSession) return;
            const liveText = res.text?.trim() ?? '';
            if (liveText) {
              onLiveTranscript?.(liveText);
            }
          })
          .catch(() => {
            // Ignore transient interim errors; final pass on stop will report if needed
          })
          .finally(() => {
            liveInFlightRef.current = false;
          });
      }, 1800);
    } catch (err) {
      clearLiveTimer();
      releaseStream();
      if (mountedRef.current) {
        reportError(err instanceof Error ? err.message : 'Microphone access denied.');
        setRecording(false);
      }
    } finally {
      startingRef.current = false;
    }
  }, [clearLiveTimer, onFinalTranscript, onLiveTranscript, onRecordingStart, releaseStream, reportError, transcribing]);

  const toggleRecording = useCallback(() => {
    if (transcribing) return;
    if (recording) {
      stopRecording();
    } else {
      void startRecording();
    }
  }, [recording, startRecording, stopRecording, transcribing]);

  useEffect(() => {
    toggleRef.current = toggleRecording;
  }, [toggleRecording]);

  // Register Alt+V hotkey once; only stop recording on true component unmount
  useEffect(() => {
    mountedRef.current = true;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === 'v' || e.key === 'V')) {
        e.preventDefault();
        toggleRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('keydown', onKeyDown);
      clearLiveTimer();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore unmount stop error
        }
      }
      releaseStream();
    };
  }, [clearLiveTimer, releaseStream]);

  return (
    <button
      type="button"
      className={`voice-btn ${recording ? 'recording' : ''}`}
      disabled={transcribing}
      onClick={toggleRecording}
      title={
        voiceError
          ? `Voice: ${voiceError}`
          : transcribing
            ? 'Transcribing audio locally with Whisper...'
            : recording
              ? 'Click or press Alt+V to stop and transcribe'
              : 'Local GPU Voice dictation (Alt+V)'
      }
    >
      {transcribing ? (
        <Loader2 size={13} className="spin" />
      ) : recording ? (
        <MicOff size={13} />
      ) : (
        <Mic size={13} />
      )}
      <span>{transcribing ? 'Transcribing...' : recording ? 'Stop' : 'Voice'}</span>
    </button>
  );
}
