import React, { useCallback, useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Eye, FileEdit } from 'lucide-react';
import { VimEditor } from './VimEditor';

export interface MarkdownPreviewProps {
  projectPath: string;
  filePath: string;
  onDirtyChange?: (dirty: boolean) => void;
}

function splitYamlFrontmatter(raw: string): {
  frontmatter: Array<{ key: string; value: string }>;
  body: string;
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    return { frontmatter: [], body: raw };
  }
  const lines = match[1].split(/\r?\n/);
  const entries: Array<{ key: string; value: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    let val = kv[2].trim();
    if (val === '>-' || val === '>' || val === '|-' || val === '|') {
      const block: string[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s+/.test(lines[j])) {
          block.push(lines[j].trim());
          i = j;
        } else if (lines[j].trim() === '') {
          i = j;
        } else {
          break;
        }
      }
      val = block.join(' ').replace(/\s+/g, ' ').trim();
    } else if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1).trim();
    }
    if (val) {
      entries.push({ key, value: val });
    }
  }
  return { frontmatter: entries, body: raw.slice(match[0].length) };
}

export const MarkdownPreview: React.FC<MarkdownPreviewProps> = ({
  projectPath,
  filePath,
  onDirtyChange,
}) => {
  const [mode, setMode] = useState<'preview' | 'edit'>('preview');
  const [content, setContent] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadMarkdown = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ root: projectPath, path: filePath });
      const res = await fetch(`/api/fs/file?${params.toString()}`);
      if (!res.ok) {
        const text = await res.text().catch(() => res.statusText);
        throw new Error(text || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as { path: string; content: string };
      setContent(data.content ?? '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load markdown');
    } finally {
      setLoading(false);
    }
  }, [filePath, projectPath]);

  useEffect(() => {
    void loadMarkdown();
  }, [loadMarkdown]);

  const handleSaved = useCallback((savedContent: string) => {
    setContent(savedContent);
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 12px',
          borderBottom: '1px solid var(--border, #30363d)',
          background: 'var(--bg-elevated, #161b22)',
          gap: 8,
        }}
      >
        <span
          style={{
            fontSize: 12,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
            color: 'var(--text-muted, #8b949e)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
          title={filePath}
        >
          {filePath}
        </span>

        <div
          style={{
            display: 'inline-flex',
            borderRadius: 6,
            border: '1px solid var(--border, #30363d)',
            overflow: 'hidden',
            flexShrink: 0,
          }}
        >
          <button
            type="button"
            onClick={() => setMode('preview')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '4px 10px',
              border: 'none',
              background:
                mode === 'preview' ? 'var(--accent, #58a6ff)' : 'var(--bg-panel, #0d1117)',
              color: mode === 'preview' ? '#ffffff' : 'var(--text-muted, #8b949e)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <Eye size={13} />
            Preview
          </button>
          <button
            type="button"
            onClick={() => setMode('edit')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '4px 10px',
              border: 'none',
              borderLeft: '1px solid var(--border, #30363d)',
              background: mode === 'edit' ? 'var(--accent, #58a6ff)' : 'var(--bg-panel, #0d1117)',
              color: mode === 'edit' ? '#ffffff' : 'var(--text-muted, #8b949e)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <FileEdit size={13} />
            Vim Edit
          </button>
        </div>
      </div>

      {mode === 'edit' ? (
        <div style={{ flex: 1, minHeight: 0 }}>
          <VimEditor
            projectPath={projectPath}
            filePath={filePath}
            onDirtyChange={onDirtyChange}
            onSaved={handleSaved}
          />
        </div>
      ) : (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            padding: '20px 24px',
            background: 'var(--bg-panel, #0d1117)',
            color: 'var(--text, #e6edf3)',
            fontSize: 14,
            lineHeight: 1.65,
          }}
        >
          {loading ? (
            <div style={{ color: 'var(--text-muted, #8b949e)', fontSize: 13 }}>
              Loading {filePath}...
            </div>
          ) : error ? (
            <div style={{ color: '#f85149', fontSize: 13 }}>{error}</div>
          ) : (
            <div className="markdown-body" style={{ maxWidth: 820 }}>
              {(() => {
                const { frontmatter, body } = splitYamlFrontmatter(content);
                return (
                  <>
                    {frontmatter.length > 0 && (
                      <div
                        style={{
                          marginBottom: 16,
                          padding: '10px 12px',
                          borderRadius: 8,
                          background: 'var(--bg-elevated, #161b22)',
                          border: '1px solid var(--border, #30363d)',
                          fontSize: 12,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 4,
                        }}
                      >
                        {frontmatter.map((entry) => (
                          <div key={entry.key} style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                            <span
                              style={{
                                fontFamily:
                                  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                                fontWeight: 600,
                                color: 'var(--text-muted, #8b949e)',
                                flexShrink: 0,
                              }}
                            >
                              {entry.key}:
                            </span>
                            <span style={{ color: 'var(--text, #e6edf3)' }}>{entry.value}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        h1: ({ children }) => (
                          <h1
                            style={{
                              fontSize: '1.6em',
                              fontWeight: 700,
                              marginTop: 0,
                              marginBottom: 14,
                              paddingBottom: 6,
                              borderBottom: '1px solid var(--border, #30363d)',
                            }}
                          >
                            {children}
                          </h1>
                        ),
                        h2: ({ children }) => (
                          <h2
                            style={{
                              fontSize: '1.3em',
                              fontWeight: 600,
                              marginTop: 22,
                              marginBottom: 10,
                              paddingBottom: 4,
                              borderBottom: '1px solid var(--border, #30363d)',
                            }}
                          >
                            {children}
                          </h2>
                        ),
                        h3: ({ children }) => (
                          <h3 style={{ fontSize: '1.1em', fontWeight: 600, marginTop: 18, marginBottom: 8 }}>
                            {children}
                          </h3>
                        ),
                        p: ({ children }) => <p style={{ marginTop: 0, marginBottom: 12 }}>{children}</p>,
                        a: ({ href, children }) => (
                          <a
                            href={href}
                            target="_blank"
                            rel="noreferrer"
                            style={{ color: 'var(--accent, #58a6ff)', textDecoration: 'underline' }}
                          >
                            {children}
                          </a>
                        ),
                        code: ({ className, children }) => {
                          const isBlock = Boolean(className);
                          if (isBlock) {
                            return (
                              <code
                                style={{
                                  fontFamily:
                                    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                                  fontSize: 12.5,
                                }}
                              >
                                {children}
                              </code>
                            );
                          }
                          return (
                            <code
                              style={{
                                padding: '2px 5px',
                                borderRadius: 4,
                                background: 'var(--bg-elevated, #161b22)',
                                border: '1px solid var(--border, #30363d)',
                                fontFamily:
                                  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                                fontSize: '0.88em',
                              }}
                            >
                              {children}
                            </code>
                          );
                        },
                        pre: ({ children }) => (
                          <pre
                            style={{
                              padding: '12px 14px',
                              borderRadius: 6,
                              background: 'var(--bg-elevated, #161b22)',
                              border: '1px solid var(--border, #30363d)',
                              overflowX: 'auto',
                              marginTop: 0,
                              marginBottom: 14,
                            }}
                          >
                            {children}
                          </pre>
                        ),
                        blockquote: ({ children }) => (
                          <blockquote
                            style={{
                              margin: '0 0 12px 0',
                              padding: '4px 12px',
                              borderLeft: '3px solid var(--accent, #58a6ff)',
                              color: 'var(--text-muted, #8b949e)',
                            }}
                          >
                            {children}
                          </blockquote>
                        ),
                        table: ({ children }) => (
                          <div style={{ overflowX: 'auto', marginBottom: 14 }}>
                            <table
                              style={{
                                borderCollapse: 'collapse',
                                width: '100%',
                                fontSize: 13,
                              }}
                            >
                              {children}
                            </table>
                          </div>
                        ),
                        th: ({ children }) => (
                          <th
                            style={{
                              border: '1px solid var(--border, #30363d)',
                              padding: '6px 10px',
                              background: 'var(--bg-elevated, #161b22)',
                              textAlign: 'left',
                            }}
                          >
                            {children}
                          </th>
                        ),
                        td: ({ children }) => (
                          <td
                            style={{
                              border: '1px solid var(--border, #30363d)',
                              padding: '6px 10px',
                            }}
                          >
                            {children}
                          </td>
                        ),
                        ul: ({ children }) => (
                          <ul style={{ marginTop: 0, marginBottom: 12, paddingLeft: 22 }}>{children}</ul>
                        ),
                        ol: ({ children }) => (
                          <ol style={{ marginTop: 0, marginBottom: 12, paddingLeft: 22 }}>{children}</ol>
                        ),
                      }}
                    >
                      {body}
                    </ReactMarkdown>
                  </>
                );
              })()}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
