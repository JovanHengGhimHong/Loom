import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

interface VoiceButtonProps {
  onFinalTranscript: (text: string) => void;
  onInterimTranscript?: (text: string) => void;
}

export function VoiceButton({ onFinalTranscript, onInterimTranscript }: VoiceButtonProps) {
  const [recording, setRecording] = useState(false);
  const [unsupported, setUnsupported] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const stopRecording = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore stop errors
    }
    recognitionRef.current = null;
    setRecording(false);
    onInterimTranscript?.('');
  }, [onInterimTranscript]);

  const toggleRecording = useCallback(() => {
    if (recording) {
      stopRecording();
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setUnsupported(true);
      setVoiceError('Web Speech API not supported in this browser.');
      return;
    }

    setVoiceError(null);
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';

    rec.onresult = (event) => {
      let interim = '';
      let finalText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = res[0]?.transcript ?? '';
        if (res.isFinal) {
          finalText += transcript;
        } else {
          interim += transcript;
        }
      }
      if (finalText.trim()) {
        onFinalTranscript(finalText.trim());
      }
      onInterimTranscript?.(interim.trim());
    };

    rec.onerror = (event) => {
      setVoiceError(event.error ? `Voice error: ${event.error}` : 'Voice recognition error');
      setRecording(false);
      onInterimTranscript?.('');
    };

    rec.onend = () => {
      setRecording(false);
      onInterimTranscript?.('');
    };

    recognitionRef.current = rec;
    try {
      rec.start();
      setRecording(true);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Unable to start voice input');
      setRecording(false);
    }
  }, [onFinalTranscript, onInterimTranscript, recording, stopRecording]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === 'v' || e.key === 'V')) {
        e.preventDefault();
        toggleRecording();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      stopRecording();
    };
  }, [stopRecording, toggleRecording]);

  return (
    <button
      type="button"
      className={`voice-btn ${recording ? 'recording' : ''}`}
      onClick={toggleRecording}
      title={
        unsupported
          ? 'Web Speech API unavailable in this browser'
          : voiceError ?? (recording ? 'Stop voice dictation (Alt+V)' : 'Voice dictation (Alt+V)')
      }
    >
      {recording ? <MicOff size={13} /> : <Mic size={13} />}
      <span>{recording ? 'Listening...' : 'Voice'}</span>
    </button>
  );
}
