import { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MessageCircle, Send, Square, X } from 'lucide-react';
import { api } from '../api';
import type { ChatStreamEvent, Message, PermissionMode, ProviderName } from '../types';

interface BtwModalProps {
  projectId: string;
  activeThreadId: string | null;
  lastMessageId: string | null;
  provider: ProviderName;
  model: string;
  permissionMode: PermissionMode;
  initialQuestion: string;
  onClose: () => void;
}

export function BtwModal({
  projectId,
  activeThreadId,
  lastMessageId,
  provider,
  model,
  permissionMode,
  initialQuestion,
  onClose,
}: BtwModalProps) {
  const [btwThreadId, setBtwThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [followUp, setFollowUp] = useState('');
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const initializedRef = useRef(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, streamingText]);

  const connectAndSend = useCallback(
    async (targetThreadId: string, text: string) => {
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(
          `${proto}//${window.location.host}/ws/chat?threadId=${encodeURIComponent(targetThreadId)}`,
        );
        wsRef.current = ws;

        ws.onmessage = (evt) => {
          let event: ChatStreamEvent;
          try {
            event = JSON.parse(evt.data) as ChatStreamEvent;
          } catch {
            return;
          }
          if (event.type === 'text_delta') {
            setStreamingText((prev) => prev + event.text);
          } else if (event.type === 'done') {
            setIsStreaming(false);
            setStreamingText('');
            setMessages((prev) => {
              if (prev.some((m) => m.id === event.message.id)) return prev;
              return [...prev, event.message];
            });
          } else if (event.type === 'error') {
            setIsStreaming(false);
            setStreamingText('');
            setError(event.message);
          }
        };

        await new Promise<void>((resolve) => {
          ws.onopen = () => resolve();
          ws.onerror = () => resolve();
          setTimeout(resolve, 600);
        });
      }

      setError(null);
      setIsStreaming(true);
      setStreamingText('');
      const { userMessage } = await api.sendMessage(targetThreadId, {
        content: text,
        provider,
        model,
        permissionMode,
        mode: 'cli',
      });
      setMessages((prev) => [...prev, userMessage]);
    },
    [model, permissionMode, provider],
  );

  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    const start = async () => {
      const q = initialQuestion.trim();
      const shortTitle = q ? `BTW: ${q.slice(0, 42)}${q.length > 42 ? '...' : ''}` : 'BTW Side-Chat';
      try {
        const thread =
          activeThreadId && lastMessageId
            ? await api.forkThread(activeThreadId, {
                fromMessageId: lastMessageId,
                title: shortTitle,
              })
            : await api.createThread(projectId, {
                title: shortTitle,
                provider,
                model,
              });
        setBtwThreadId(thread.id);
        if (q) {
          await connectAndSend(thread.id, q);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to start side-chat');
      }
    };

    void start();

    return () => {
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [activeThreadId, connectAndSend, initialQuestion, lastMessageId, model, projectId, provider]);

  const handleSendFollowUp = async () => {
    const trimmed = followUp.trim();
    if (!trimmed || !btwThreadId || isStreaming) return;
    setFollowUp('');
    try {
      await connectAndSend(btwThreadId, trimmed);
    } catch (err) {
      setIsStreaming(false);
      setError(err instanceof Error ? err.message : 'Failed to send');
    }
  };

  const handleCancel = async () => {
    if (!btwThreadId) return;
    await api.cancelThread(btwThreadId).catch(() => undefined);
    setIsStreaming(false);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card btw-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 10,
            paddingBottom: 8,
            borderBottom: '1px solid var(--border)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <MessageCircle size={15} style={{ color: 'var(--accent)' }} />
            <h3 className="modal-title" style={{ margin: 0 }}>
              Quick Side-Chat (/btw)
            </h3>
          </div>
          <button className="icon-btn" onClick={onClose} title="Close (Esc)" aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <div ref={scrollRef} className="btw-messages">
          {messages.length === 0 && !isStreaming && !error && (
            <div style={{ color: 'var(--text-dim)', fontSize: 12, padding: '12px 0' }}>
              Ask a quick question without cluttering your main thread.
            </div>
          )}

          {messages.map((m) => (
            <div key={m.id} className={`msg-row ${m.role}`} style={{ marginBottom: 10 }}>
              <div className="msg-body">
                <div className="msg-markdown">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                </div>
              </div>
            </div>
          ))}

          {isStreaming && (
            <div className="msg-row assistant">
              <div className="msg-body">
                <div className="msg-markdown">
                  {streamingText ? (
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{streamingText}</ReactMarkdown>
                  ) : (
                    <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>Thinking...</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {error && <div className="composer-error" style={{ marginTop: 8 }}>{error}</div>}

        <div className="btw-composer">
          <input
            className="form-input"
            style={{ flex: 1 }}
            placeholder="Ask a follow-up..."
            value={followUp}
            onChange={(e) => setFollowUp(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleSendFollowUp();
              }
            }}
          />
          {isStreaming ? (
            <button type="button" className="cancel-btn" onClick={() => void handleCancel()}>
              <Square size={12} />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              className="send-btn"
              disabled={!followUp.trim() || !btwThreadId}
              onClick={() => void handleSendFollowUp()}
            >
              <Send size={12} />
              <span>Ask</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
