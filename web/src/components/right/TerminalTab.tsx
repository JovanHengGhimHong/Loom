import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';

function isLightTheme(): boolean {
  return document.documentElement.getAttribute('data-theme') === 'light';
}

function getTerminalTheme(isLight: boolean): ITheme {
  if (isLight) {
    return {
      background: '#ffffff',
      foreground: '#1a1917',
      cursor: '#2563eb',
      selectionBackground: 'rgba(37, 99, 235, 0.2)',
      black: '#1a1917',
      red: '#dc2626',
      green: '#16a34a',
      yellow: '#ca8a04',
      blue: '#2563eb',
      magenta: '#9333ea',
      cyan: '#0891b2',
      white: '#f2f1ed',
      brightBlack: '#68665f',
      brightRed: '#ef4444',
      brightGreen: '#22c55e',
      brightYellow: '#eab308',
      brightBlue: '#3b82f6',
      brightMagenta: '#a855f7',
      brightCyan: '#06b6d4',
      brightWhite: '#ffffff',
    };
  }
  return {
    background: '#0d1117',
    foreground: '#e6edf3',
    cursor: '#58a6ff',
    selectionBackground: 'rgba(88, 166, 255, 0.3)',
  };
}

export interface TerminalTabProps {
  projectPath: string | null;
  isActive?: boolean;
}

export const TerminalTab: React.FC<TerminalTabProps> = ({ projectPath, isActive = true }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const disposedRef = useRef(false);
  const rafIdRef = useRef<number | null>(null);

  const [status, setStatus] = useState<'connecting' | 'connected' | 'closed' | 'error'>(
    'connecting'
  );
  const [reconnectSeq, setReconnectSeq] = useState(0);

  const sendResize = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    rafIdRef.current = requestAnimationFrame(() => {
      rafIdRef.current = null;
      if (disposedRef.current) return;
      const container = containerRef.current;
      const term = termRef.current;
      const fitAddon = fitAddonRef.current;
      const ws = wsRef.current;
      if (!container || !term || !fitAddon) return;
      if (!container.isConnected || container.clientWidth <= 0 || container.clientHeight <= 0) {
        return;
      }
      try {
        fitAddon.fit();
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        }
      } catch {
        // Ignore fit errors when container is collapsed or renderer is not ready
      }
    });
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    disposedRef.current = false;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      theme: getTerminalTheme(isLightTheme()),
      convertEol: false,
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    termRef.current = term;
    fitAddonRef.current = fitAddon;

    sendResize();

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const cwdParam = projectPath ? `?cwd=${encodeURIComponent(projectPath)}` : '';
    const wsUrl = `${protocol}//${window.location.host}/ws/terminal${cwdParam}`;

    setStatus('connecting');
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      setStatus('connected');
      sendResize();
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as { type?: string; data?: string };
        if (msg.type === 'output' && typeof msg.data === 'string') {
          term.write(msg.data);
        }
      } catch {
        // Fallback if plain text is ever sent
        if (typeof event.data === 'string') {
          term.write(event.data);
        }
      }
    };

    ws.onerror = () => {
      setStatus('error');
    };

    ws.onclose = () => {
      setStatus((prev) => (prev === 'error' ? 'error' : 'closed'));
    };

    const dataDisposable = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }));
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      sendResize();
    });
    resizeObserver.observe(container);

    const themeObserver = new MutationObserver(() => {
      term.options.theme = getTerminalTheme(isLightTheme());
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    return () => {
      disposedRef.current = true;
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      themeObserver.disconnect();
      resizeObserver.disconnect();
      dataDisposable.dispose();
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
      wsRef.current = null;
      term.dispose();
      termRef.current = null;
      fitAddonRef.current = null;
    };
  }, [projectPath, reconnectSeq, sendResize]);

  useEffect(() => {
    if (isActive) {
      const id = requestAnimationFrame(() => {
        sendResize();
        termRef.current?.focus();
      });
      return () => cancelAnimationFrame(id);
    }
  }, [isActive, sendResize]);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        background: 'var(--bg-panel, #0d1117)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '4px 10px',
          borderBottom: '1px solid var(--border, #30363d)',
          background: 'var(--bg-elevated, #161b22)',
          fontSize: 11,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
          color: 'var(--text-muted, #8b949e)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background:
                status === 'connected'
                  ? '#3fb950'
                  : status === 'connecting'
                    ? '#e3b341'
                    : '#f85149',
              flexShrink: 0,
            }}
          />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {projectPath || 'Default shell'} ({status})
          </span>
        </div>
        {(status === 'closed' || status === 'error') && (
          <button
            type="button"
            onClick={() => setReconnectSeq((n) => n + 1)}
            style={{
              padding: '1px 8px',
              borderRadius: 4,
              border: '1px solid var(--border, #30363d)',
              background: 'var(--bg-panel, #0d1117)',
              color: 'var(--text, #e6edf3)',
              fontSize: 11,
              cursor: 'pointer',
            }}
          >
            Reconnect
          </button>
        )}
      </div>

      <div
        ref={containerRef}
        style={{
          flex: 1,
          minHeight: 0,
          padding: '6px 8px',
          overflow: 'hidden',
        }}
      />
    </div>
  );
};
