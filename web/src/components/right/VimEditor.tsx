import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { bracketMatching, defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { oneDark } from '@codemirror/theme-one-dark';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { Vim, getCM, vim } from '@replit/codemirror-vim';

export interface VimEditorProps {
  projectPath: string;
  filePath: string;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved?: (content: string) => void;
}

type SaveHandler = () => void;
const cmSaveHandlers = new WeakMap<object, SaveHandler>();
let writeCommandRegistered = false;

function ensureVimWriteCommand() {
  if (writeCommandRegistered) return;
  writeCommandRegistered = true;
  Vim.defineEx('write', 'w', (cm: unknown) => {
    if (cm && typeof cm === 'object') {
      const handler = cmSaveHandlers.get(cm);
      if (handler) {
        handler();
      }
    }
  });
}

function getLanguageExtension(filePath: string): Extension[] {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) {
    return [javascript({ typescript: true, jsx: lower.endsWith('.tsx') })];
  }
  if (lower.endsWith('.js') || lower.endsWith('.jsx') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return [javascript({ typescript: false, jsx: lower.endsWith('.jsx') })];
  }
  if (lower.endsWith('.py')) {
    return [python()];
  }
  if (lower.endsWith('.json')) {
    return [json()];
  }
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
    return [markdown(), EditorView.lineWrapping];
  }
  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    return [html()];
  }
  if (lower.endsWith('.css')) {
    return [css()];
  }
  return [];
}

function isLightTheme(): boolean {
  return document.documentElement.getAttribute('data-theme') === 'light';
}

function getEditorTheme(isLight: boolean): Extension {
  if (isLight) {
    return EditorView.theme(
      {
        '&': {
          height: '100%',
          fontSize: '13px',
          backgroundColor: '#ffffff',
          color: '#1a1917',
        },
        '.cm-scroller': {
          overflow: 'auto',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        },
        '.cm-gutters': {
          backgroundColor: '#f3f2ee',
          color: '#68665f',
          borderRight: '1px solid #e2e0d8',
        },
        '.cm-activeLineGutter': {
          backgroundColor: '#ebe9e3',
        },
        '.cm-activeLine': {
          backgroundColor: 'rgba(37, 99, 235, 0.06)',
        },
        '.cm-cursor': {
          borderLeftColor: '#1a1917',
        },
      },
      { dark: false }
    );
  }
  return [
    oneDark,
    EditorView.theme({
      '&': {
        height: '100%',
        fontSize: '13px',
        backgroundColor: 'var(--bg-panel, #0d1117)',
      },
      '.cm-scroller': {
        overflow: 'auto',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      },
      '.cm-gutters': {
        backgroundColor: 'var(--bg-panel, #0d1117)',
        borderRight: '1px solid var(--border, #30363d)',
      },
    }),
  ];
}

function formatVimMode(mode: string, subMode?: string): string {
  const upper = mode.toUpperCase();
  if (upper === 'VISUAL' && subMode) {
    if (subMode === 'linewise') return 'VISUAL LINE';
    if (subMode === 'blockwise') return 'VISUAL BLOCK';
  }
  return upper || 'NORMAL';
}

export const VimEditor: React.FC<VimEditorProps> = ({
  projectPath,
  filePath,
  onDirtyChange,
  onSaved,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const vimCompartmentRef = useRef<Compartment>(new Compartment());
  const themeCompartmentRef = useRef<Compartment>(new Compartment());
  const savedContentRef = useRef<string>('');
  const onDirtyChangeRef = useRef(onDirtyChange);
  const onSavedRef = useRef(onSaved);

  onDirtyChangeRef.current = onDirtyChange;
  onSavedRef.current = onSaved;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [vimEnabled, setVimEnabled] = useState(true);
  const [vimMode, setVimMode] = useState('NORMAL');
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [initialDoc, setInitialDoc] = useState<string | null>(null);

  const saveFile = useCallback(async () => {
    const view = viewRef.current;
    if (!view) return;
    const content = view.state.doc.toString();
    setSaveState('saving');
    setSaveError(null);
    try {
      const res = await fetch('/api/fs/file', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ root: projectPath, path: filePath, content }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => res.statusText);
        throw new Error(text || `HTTP ${res.status}`);
      }
      savedContentRef.current = content;
      setDirty(false);
      onDirtyChangeRef.current?.(false);
      setSaveState('saved');
      onSavedRef.current?.(content);
    } catch (err) {
      setSaveState('error');
      setSaveError(err instanceof Error ? err.message : 'Save failed');
    }
  }, [filePath, projectPath]);

  const saveFileRef = useRef(saveFile);
  saveFileRef.current = saveFile;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setInitialDoc(null);
    setDirty(false);
    onDirtyChangeRef.current?.(false);
    setSaveState('idle');
    setSaveError(null);

    const params = new URLSearchParams({ root: projectPath, path: filePath });
    fetch(`/api/fs/file?${params.toString()}`)
      .then(async (res) => {
        if (!res.ok) {
          const text = await res.text().catch(() => res.statusText);
          throw new Error(text || `HTTP ${res.status}`);
        }
        return (await res.json()) as { path: string; content: string };
      })
      .then((data) => {
        if (cancelled) return;
        const text = data.content ?? '';
        savedContentRef.current = text;
        setInitialDoc(text);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load file');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [filePath, projectPath]);

  useEffect(() => {
    if (initialDoc === null || !hostRef.current) return;

    ensureVimWriteCommand();

    const saveKeymap = keymap.of([
      {
        key: 'Mod-s',
        run: () => {
          void saveFileRef.current();
          return true;
        },
      },
    ]);

    const updateListener = EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        const current = update.state.doc.toString();
        const isDirty = current !== savedContentRef.current;
        setDirty(isDirty);
        onDirtyChangeRef.current?.(isDirty);
        if (isDirty) {
          setSaveState('idle');
        }
      }
    });

    const state = EditorState.create({
      doc: initialDoc,
      extensions: [
        vimCompartmentRef.current.of(vimEnabled ? vim() : []),
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        bracketMatching(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        themeCompartmentRef.current.of(getEditorTheme(isLightTheme())),
        saveKeymap,
        keymap.of([...defaultKeymap, ...historyKeymap]),
        ...getLanguageExtension(filePath),
        updateListener,
      ],
    });

    const view = new EditorView({
      state,
      parent: hostRef.current,
    });
    viewRef.current = view;

    const cm = getCM(view);
    if (cm) {
      cmSaveHandlers.set(cm, () => {
        void saveFileRef.current();
      });
      cm.on('vim-mode-change', (e: { mode: string; subMode?: string }) => {
        setVimMode(formatVimMode(e.mode, e.subMode));
      });
    }

    const observer = new MutationObserver(() => {
      const currentView = viewRef.current;
      if (!currentView) return;
      currentView.dispatch({
        effects: themeCompartmentRef.current.reconfigure(getEditorTheme(isLightTheme())),
      });
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    return () => {
      observer.disconnect();
      if (cm) {
        cmSaveHandlers.delete(cm);
      }
      view.destroy();
      viewRef.current = null;
    };
  }, [filePath, initialDoc]);

  const toggleVimMode = useCallback(() => {
    const next = !vimEnabled;
    setVimEnabled(next);
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: vimCompartmentRef.current.reconfigure(next ? vim() : []),
    });
    if (next) {
      const cm = getCM(view);
      if (cm) {
        cmSaveHandlers.set(cm, () => {
          void saveFileRef.current();
        });
        cm.on('vim-mode-change', (e: { mode: string; subMode?: string }) => {
          setVimMode(formatVimMode(e.mode, e.subMode));
        });
      }
      setVimMode('NORMAL');
    }
    view.focus();
  }, [vimEnabled]);

  const modeBadgeColor = !vimEnabled
    ? 'var(--text-muted, #8b949e)'
    : vimMode === 'INSERT'
      ? '#3fb950'
      : vimMode.startsWith('VISUAL')
        ? '#d2a8ff'
        : vimMode === 'REPLACE'
          ? '#f85149'
          : 'var(--accent, #58a6ff)';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {loading ? (
        <div style={{ padding: 16, fontSize: 13, color: 'var(--text-muted, #8b949e)' }}>
          Loading {filePath}...
        </div>
      ) : loadError ? (
        <div style={{ padding: 16, fontSize: 13, color: '#f85149' }}>{loadError}</div>
      ) : (
        <div ref={hostRef} style={{ flex: 1, minHeight: 0, overflow: 'hidden' }} />
      )}

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '4px 10px',
          borderTop: '1px solid var(--border, #30363d)',
          background: 'var(--bg-elevated, #161b22)',
          fontSize: 11,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
          color: 'var(--text-muted, #8b949e)',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span
            style={{
              padding: '1px 6px',
              borderRadius: 3,
              fontWeight: 700,
              fontSize: 10,
              letterSpacing: '0.04em',
              color: '#ffffff',
              background: modeBadgeColor,
            }}
          >
            {vimEnabled ? vimMode : 'STANDARD'}
          </span>
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              color: 'var(--text, #e6edf3)',
            }}
          >
            {filePath}
          </span>
          {dirty && (
            <span style={{ color: '#e3b341', fontWeight: 600 }} title="Unsaved changes">
              [Modified]
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          {saveState === 'saving' && <span>Saving...</span>}
          {saveState === 'saved' && !dirty && <span style={{ color: '#3fb950' }}>Saved</span>}
          {saveState === 'error' && (
            <span style={{ color: '#f85149' }} title={saveError ?? undefined}>
              {saveError || 'Save failed'}
            </span>
          )}
          <button
            type="button"
            onClick={toggleVimMode}
            disabled={loading || Boolean(loadError)}
            style={{
              padding: '1px 8px',
              borderRadius: 4,
              border: '1px solid var(--border, #30363d)',
              background: vimEnabled ? 'var(--accent-dim, rgba(88, 166, 255, 0.14))' : 'var(--bg-panel, #0d1117)',
              color: vimEnabled ? 'var(--accent, #58a6ff)' : 'var(--text-muted, #8b949e)',
              fontSize: 11,
              fontWeight: 600,
              cursor: 'pointer',
            }}
            title="Switch between Vim keybindings and Standard editor mode"
          >
            {vimEnabled ? 'Vim' : 'Standard'}
          </button>
          <button
            type="button"
            onClick={() => void saveFile()}
            disabled={loading || Boolean(loadError)}
            style={{
              padding: '1px 8px',
              borderRadius: 4,
              border: '1px solid var(--border, #30363d)',
              background: 'var(--bg-panel, #0d1117)',
              color: 'var(--text, #e6edf3)',
              fontSize: 11,
              cursor: 'pointer',
            }}
            title={vimEnabled ? 'Save (:w or Ctrl+S)' : 'Save (Ctrl+S)'}
          >
            {vimEnabled ? 'Save (:w)' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
};
