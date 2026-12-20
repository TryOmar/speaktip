import React, { useState } from 'react';
import type { ProviderLinkMeta } from '../providers/catalog';
import { maskApiKey, parseKeyInput, type KeyScope } from '../providers/keyStore';

interface KeyPoolFieldProps {
  inputId: string;
  label: string;
  meta?: ProviderLinkMeta;
  keys: string[];
  sessionOnly: boolean;
  onChangeKeys: (nextKeys: string[], scope: KeyScope) => void;
  onToggleSessionOnly: (sessionOnly: boolean) => void;
}

export const KeyPoolField: React.FC<KeyPoolFieldProps> = ({
  inputId,
  label,
  meta,
  keys,
  sessionOnly,
  onChangeKeys,
  onToggleSessionOnly,
}) => {
  const [draft, setDraft] = useState('');
  const scope: KeyScope = sessionOnly ? 'session' : 'local';

  const handleAdd = () => {
    const incoming = parseKeyInput(draft);
    if (incoming.length === 0) return;
    const merged = Array.from(new Set([...keys, ...incoming]));
    onChangeKeys(merged, scope);
    setDraft('');
  };

  return (
    <>
      <div className="field">
        <div className="field-label-row">
          <label htmlFor={inputId}>{label}</label>
          {meta?.keyUrl && (
            <a
              className="get-key-btn"
              href={meta.keyUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={meta.freeNote || `Open ${meta.label} API keys page`}
            >
              <span>{meta.keyButtonText}</span>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                <polyline points="15 3 21 3 21 9" />
                <line x1="10" y1="14" x2="21" y2="3" />
              </svg>
            </a>
          )}
        </div>

        <div className="key-add-row">
          <input
            id={inputId}
            type="password"
            placeholder={keys.length > 0 ? 'Add another key to balance...' : meta?.placeholder || 'Paste key...'}
            value={draft}
            autoComplete="off"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAdd();
              }
            }}
          />
          <button
            type="button"
            className="btn btn-paper btn-sm"
            disabled={!draft.trim()}
            onClick={handleAdd}
          >
            Add Key
          </button>
        </div>

        {keys.length > 0 && (
          <div className="key-pool-list" aria-label="Saved keys">
            {keys.length > 1 && (
              <div className="key-pool-hint">
                <span className="lamp" aria-hidden="true" />
                <span>Balanced round-robin across {keys.length} keys</span>
              </div>
            )}
            {keys.map((k, idx) => (
              <div className="key-pool-item" key={`${idx}-${k.slice(-4)}`}>
                <div className="key-pool-meta">
                  <span className="key-idx mono">#{idx + 1}</span>
                  <span className="key-mask mono">{maskApiKey(k)}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-label={`Remove key ${idx + 1}`}
                  onClick={() => onChangeKeys(keys.filter((item) => item !== k), scope)}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="field">
        <label className="check-row">
          <input
            type="checkbox"
            checked={sessionOnly}
            onChange={(e) => onToggleSessionOnly(e.target.checked)}
          />
          <span>Keep keys in this tab only</span>
        </label>
      </div>
    </>
  );
};
