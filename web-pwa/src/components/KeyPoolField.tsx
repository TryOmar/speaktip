import React, { useState } from 'react';
import { ExternalLink, Plus, X } from 'lucide-react';
import type { ProviderLinkMeta } from '../providers/catalog';
import { maskApiKey, parseKeyInput, type KeyScope } from '../providers/keyStore';

interface KeyPoolFieldProps {
  inputId: string;
  label: string;
  meta?: ProviderLinkMeta;
  keys: string[];
  sessionOnly: boolean;
  hideScopeToggle?: boolean;
  onChangeKeys: (nextKeys: string[], scope: KeyScope) => void;
  onToggleSessionOnly: (sessionOnly: boolean) => void;
}

export const KeyPoolField: React.FC<KeyPoolFieldProps> = ({
  inputId,
  label,
  meta,
  keys,
  sessionOnly,
  hideScopeToggle = false,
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
              <ExternalLink size={12} strokeWidth={2} aria-hidden="true" />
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
            <Plus size={14} strokeWidth={2.1} />
            <span>Add Key</span>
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
                  className="icon-btn"
                  aria-label={`Remove key ${idx + 1}`}
                  title="Remove key"
                  onClick={() => onChangeKeys(keys.filter((item) => item !== k), scope)}
                >
                  <X size={14} strokeWidth={2} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {!hideScopeToggle && (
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
      )}
    </>
  );
};
