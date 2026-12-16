/// <reference types="vite/client" />
import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfViewerProps {
  projectPath: string;
  filePath: string;
}

interface PdfPageCanvasProps {
  doc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  registerRef: (page: number, el: HTMLDivElement | null) => void;
}

const PdfPageCanvas: React.FC<PdfPageCanvasProps> = ({
  doc,
  pageNumber,
  scale,
  registerRef,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    doc.getPage(pageNumber).then((page) => {
      if (cancelled || !canvasRef.current) return;
      const dpr = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderTask = page.render({ canvasContext: ctx, viewport });
      renderTask.promise.catch(() => {
        // Ignore cancelled renders when scale or document changes
      });
    });

    return () => {
      cancelled = true;
      if (renderTask) {
        renderTask.cancel();
      }
    };
  }, [doc, pageNumber, scale]);

  return (
    <div
      ref={(el) => registerRef(pageNumber, el)}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        marginBottom: 16,
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          display: 'block',
          background: '#ffffff',
          boxShadow: '0 2px 10px rgba(0, 0, 0, 0.45)',
          borderRadius: 2,
        }}
      />
      <span
        style={{
          marginTop: 6,
          fontSize: 11,
          color: 'var(--text-muted, #8b949e)',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        }}
      >
        Page {pageNumber}
      </span>
    </div>
  );
};

export const PdfViewer: React.FC<PdfViewerProps> = ({ projectPath, filePath }) => {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(1.0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const registerPageRef = useCallback((page: number, el: HTMLDivElement | null) => {
    if (el) {
      pageRefs.current.set(page, el);
    } else {
      pageRefs.current.delete(page);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;
    setLoading(true);
    setError(null);
    setPdfDoc(null);
    setNumPages(0);
    setCurrentPage(1);

    const params = new URLSearchParams({ root: projectPath, path: filePath });
    fetch(`/api/fs/raw?${params.toString()}`)
      .then(async (res) => {
        if (!res.ok) {
          const text = await res.text().catch(() => res.statusText);
          throw new Error(text || `HTTP ${res.status}`);
        }
        return res.arrayBuffer();
      })
      .then(async (buffer) => {
        if (cancelled) return;
        const loadingTask = pdfjsLib.getDocument({ data: buffer });
        const doc = await loadingTask.promise;
        if (cancelled) {
          await doc.destroy();
          return;
        }
        loadedDoc = doc;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load PDF');
        setLoading(false);
      });

    return () => {
      cancelled = true;
      if (loadedDoc) {
        void loadedDoc.destroy();
      }
    };
  }, [filePath, projectPath]);

  const goToPage = useCallback(
    (target: number) => {
      const clamped = Math.max(1, Math.min(numPages || 1, target));
      setCurrentPage(clamped);
      const el = pageRefs.current.get(clamped);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [numPages]
  );

  const zoomOut = () => setScale((s) => Math.max(0.4, Math.round((s - 0.15) * 100) / 100));
  const zoomIn = () => setScale((s) => Math.min(3.0, Math.round((s + 0.15) * 100) / 100));
  const zoomReset = () => setScale(1.0);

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
          gap: 12,
          fontSize: 12,
          color: 'var(--text, #e6edf3)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            onClick={() => goToPage(currentPage - 1)}
            disabled={currentPage <= 1 || numPages === 0}
            title="Previous page"
            style={toolbarBtnStyle(currentPage <= 1 || numPages === 0)}
          >
            <ChevronLeft size={14} />
          </button>
          <span
            style={{
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
              fontSize: 11,
              color: 'var(--text-muted, #8b949e)',
              minWidth: 64,
              textAlign: 'center',
            }}
          >
            {numPages > 0 ? `${currentPage} / ${numPages}` : '0 / 0'}
          </span>
          <button
            type="button"
            onClick={() => goToPage(currentPage + 1)}
            disabled={currentPage >= numPages || numPages === 0}
            title="Next page"
            style={toolbarBtnStyle(currentPage >= numPages || numPages === 0)}
          >
            <ChevronRight size={14} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button type="button" onClick={zoomOut} title="Zoom out" style={toolbarBtnStyle(false)}>
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            onClick={zoomReset}
            title="Reset zoom to 100%"
            style={{
              ...toolbarBtnStyle(false),
              minWidth: 52,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
              fontSize: 11,
            }}
          >
            {Math.round(scale * 100)}%
          </button>
          <button type="button" onClick={zoomIn} title="Zoom in" style={toolbarBtnStyle(false)}>
            <ZoomIn size={14} />
          </button>
        </div>
      </div>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          padding: 16,
          background: 'var(--bg-panel, #0d1117)',
        }}
      >
        {loading ? (
          <div style={{ color: 'var(--text-muted, #8b949e)', fontSize: 13 }}>
            Loading {filePath}...
          </div>
        ) : error ? (
          <div style={{ color: '#f85149', fontSize: 13 }}>{error}</div>
        ) : pdfDoc ? (
          Array.from({ length: numPages }, (_, idx) => (
            <PdfPageCanvas
              key={idx + 1}
              doc={pdfDoc}
              pageNumber={idx + 1}
              scale={scale}
              registerRef={registerPageRef}
            />
          ))
        ) : null}
      </div>
    </div>
  );
};

function toolbarBtnStyle(disabled: boolean): React.CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '3px 7px',
    borderRadius: 4,
    border: '1px solid var(--border, #30363d)',
    background: 'var(--bg-panel, #0d1117)',
    color: 'var(--text, #e6edf3)',
    cursor: disabled ? 'default' : 'pointer',
    opacity: disabled ? 0.45 : 1,
  };
}
