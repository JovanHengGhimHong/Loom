import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronUp } from 'lucide-react';
import type { ModelCatalog, ProviderName } from '../types';

export const FALLBACK_MODELS: ModelCatalog = {
  agy: [
    { id: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)' },
    { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
    { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
    { id: 'gemini-4-neon-low', label: 'Gemini 4 Neon (Low)' },
    { id: 'gemini-4-hydrogen-xhigh', label: 'Gemini 4 Hydrogen (XHigh)' },
    { id: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen (High)' },
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
    { id: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)' },
    { id: 'gemini-4-carbon-high', label: 'Gemini 4 Carbon (High)' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
    { id: 'gemini-4-carbon-low', label: 'Gemini 4 Carbon (Low)' },
    { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' },
  ],
  claude: [
    { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
    { id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)' },
    { id: 'claude-opus-5-5-low', label: 'Claude Opus 5.5 (Low)' },
    { id: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)' },
    { id: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)' },
    { id: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)' },
  ],
};

export function ProviderLogo({
  provider,
  size = 14,
}: {
  provider: ProviderName;
  size?: number;
}) {
  const gradId = useId();

  if (provider === 'agy') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        style={{ flexShrink: 0 }}
      >
        <defs>
          <linearGradient id={gradId} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#4285F4" />
            <stop offset="100%" stopColor="#8B5CF6" />
          </linearGradient>
        </defs>
        <path
          d="M12 2C12.4 7.2 16.8 11.6 22 12C16.8 12.4 12.4 16.8 12 22C11.6 16.8 7.2 12.4 2 12C7.2 11.6 11.6 7.2 12 2Z"
          fill={`url(#${gradId})`}
        />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path
        d="M12 2V22M2 12H22M4.93 4.93L19.07 19.07M19.07 4.93L4.93 19.07M8.17 2.76L15.83 21.24M21.24 8.17L2.76 15.83M15.83 2.76L8.17 21.24M2.76 8.17L21.24 15.83"
        stroke="#D97757"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
    </svg>
  );
}

interface ModelSelectorProps {
  provider: ProviderName;
  model: string;
  catalog: ModelCatalog;
  onSelect: (provider: ProviderName, model: string) => void;
}

export function ModelSelector({
  provider,
  model,
  catalog,
  onSelect,
}: ModelSelectorProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const activeList = catalog[provider] ?? [];
  const activeLabel =
    activeList.find((m) => m.id === model)?.label ?? model;

  return (
    <div ref={rootRef} className="model-selector">
      <button
        type="button"
        className="model-selector-btn"
        onClick={() => setOpen((v) => !v)}
        title={`${provider === 'agy' ? 'Antigravity' : 'Claude'} · ${activeLabel}`}
      >
        <ProviderLogo provider={provider} size={14} />
        <span className="model-selector-label">{activeLabel}</span>
        <ChevronUp
          size={12}
          style={{
            color: 'var(--text-dim)',
            transform: open ? 'rotate(180deg)' : 'none',
            transition: 'transform 0.15s ease',
          }}
        />
      </button>

      {open && (
        <div className="model-selector-popover" role="listbox">
          <div className="model-section-hdr">Antigravity</div>
          {(catalog.agy ?? []).map((item) => {
            const isActive = provider === 'agy' && model === item.id;
            return (
              <button
                key={`agy:${item.id}`}
                type="button"
                className={`model-option ${isActive ? 'active' : ''}`}
                onClick={() => {
                  onSelect('agy', item.id);
                  setOpen(false);
                }}
              >
                <ProviderLogo provider="agy" size={13} />
                <span style={{ flex: 1, textAlign: 'left' }}>{item.label}</span>
                {isActive && <Check size={13} style={{ color: 'var(--accent)' }} />}
              </button>
            );
          })}

          <div className="model-section-divider" />
          <div className="model-section-hdr">Claude</div>
          {(catalog.claude ?? []).map((item) => {
            const isActive = provider === 'claude' && model === item.id;
            return (
              <button
                key={`claude:${item.id}`}
                type="button"
                className={`model-option ${isActive ? 'active' : ''}`}
                onClick={() => {
                  onSelect('claude', item.id);
                  setOpen(false);
                }}
              >
                <ProviderLogo provider="claude" size={13} />
                <span style={{ flex: 1, textAlign: 'left' }}>{item.label}</span>
                {isActive && <Check size={13} style={{ color: 'var(--accent)' }} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
