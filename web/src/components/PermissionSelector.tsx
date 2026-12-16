import { useEffect, useRef, useState } from 'react';
import { Check, ChevronUp, Eye, Shield, Zap } from 'lucide-react';
import type { PermissionMode } from '../types';

interface PermissionOption {
  value: PermissionMode;
  label: string;
  subtitle: string;
  icon: typeof Shield;
}

const PERMISSION_OPTIONS: PermissionOption[] = [
  {
    value: 'request_review',
    label: 'Request Review',
    subtitle: 'Ask before edits & commands',
    icon: Eye,
  },
  {
    value: 'auto_decide',
    label: 'Auto Decide',
    subtitle: 'Auto-approve safe actions',
    icon: Shield,
  },
  {
    value: 'turbo',
    label: 'Turbo',
    subtitle: 'Skip all permission prompts',
    icon: Zap,
  },
];

interface PermissionSelectorProps {
  value: PermissionMode;
  onChange: (mode: PermissionMode) => void;
}

export function PermissionSelector({ value, onChange }: PermissionSelectorProps) {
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

  const active = PERMISSION_OPTIONS.find((o) => o.value === value) ?? PERMISSION_OPTIONS[1];
  const ActiveIcon = active.icon;

  return (
    <div ref={rootRef} className="model-selector">
      <button
        type="button"
        className="model-selector-btn"
        onClick={() => setOpen((v) => !v)}
        title={`${active.label}: ${active.subtitle}`}
        aria-label="Permissions mode"
      >
        <ActiveIcon size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
        <span className="model-selector-label">{active.label}</span>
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
        <div className="model-selector-popover perm-popover" role="listbox">
          <div className="model-section-hdr">Permissions</div>
          {PERMISSION_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const isActive = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                className={`model-option perm-option ${isActive ? 'active' : ''}`}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
              >
                <Icon
                  size={14}
                  style={{
                    color: isActive ? 'var(--accent)' : 'var(--text-muted)',
                    flexShrink: 0,
                    marginTop: 2,
                  }}
                />
                <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                  <div style={{ fontWeight: 500, color: 'var(--text)' }}>{opt.label}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{opt.subtitle}</div>
                </div>
                {isActive && <Check size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
