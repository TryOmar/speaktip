import React, { useState } from 'react';
import { ArrowRight, ChevronDown, ChevronUp, ExternalLink, Loader2, ShieldCheck, X } from 'lucide-react';
import { testAIConnection } from '../providers/aiProvider';
import { AI_PROVIDER_META } from '../providers/catalog';
import { loadProviderKeys, saveProviderKeys, type KeyScope } from '../providers/keyStore';
import type { AIProviderId, RegisterMode } from '../types';

interface AiSetupCardProps {
  register: RegisterMode;
  sessionOnly: boolean;
  expanded: boolean;
  onExpandedChange: (open: boolean) => void;
  onConnected: (provider: AIProviderId, keys: string[]) => void;
  onOpenSettings: () => void;
  onDismiss: () => void;
}

function detectProviderFromKey(raw: string): 'groq' | 'gemini' | null {
  const key = raw.trim();
  if (/^gsk_[A-Za-z0-9_-]+/.test(key)) return 'groq';
  if (/^(AIza|AQ\.)[A-Za-z0-9._-]+/.test(key)) return 'gemini';
  return null;
}

export const AiSetupCard: React.FC<AiSetupCardProps> = ({
  register,
  sessionOnly,
  expanded,
  onExpandedChange,
  onConnected,
  onOpenSettings,
  onDismiss,
}) => {
  const [draft, setDraft] = useState('');
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');

  const handleConnect = async () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    setError('');

    const detected = detectProviderFromKey(trimmed);
    if (!detected) {
      setError('Paste a Groq key (gsk_...) or Gemini key (AIza... / AQ...), or use Settings for other providers.');
      return;
    }

    setTesting(true);
    try {
      const res = await testAIConnection({
        provider: detected,
        apiKeys: [trimmed],
        register,
      });
      if (!res.ok) {
        setError(
          detected === 'gemini'
            ? 'Could not connect to Gemini. Check Generative Language API access.'
            : 'Could not connect to Groq. Check the key and try again.'
        );
        return;
      }
      const existing = loadProviderKeys(`ai.${detected}`).keys;
      const scope: KeyScope = sessionOnly ? 'session' : 'local';
      const saved = saveProviderKeys(`ai.${detected}`, [...existing, trimmed], scope);
      setDraft('');
      onExpandedChange(false);
      onConnected(detected, saved);
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className={`ai-strip ${expanded ? 'is-expanded' : ''}`} aria-label="AI setup">
      <div className="ai-strip-row">
        <span className="ai-strip-dot" aria-hidden="true" />
        <p className="ai-strip-text">
          Add a free Groq or Gemini key to check sentences.
        </p>
        <div className="ai-strip-actions">
          <button
            type="button"
            className="btn btn-paper btn-sm ai-strip-toggle"
            aria-expanded={expanded}
            onClick={() => onExpandedChange(!expanded)}
          >
            <span>Add Key</span>
            {expanded ? <ChevronUp size={13} strokeWidth={2} /> : <ChevronDown size={13} strokeWidth={2} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Dismiss AI setup hint"
            title="Dismiss"
            onClick={onDismiss}
          >
            <X size={15} strokeWidth={1.85} />
          </button>
        </div>
      </div>

      {expanded && (
        <div className="ai-strip-drawer">
          <div className="ai-setup-links">
            <a
              className="get-key-btn"
              href={AI_PROVIDER_META.groq!.keyUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span>Get Groq key</span>
              <ExternalLink size={12} strokeWidth={2} />
            </a>
            <a
              className="get-key-btn"
              href={AI_PROVIDER_META.gemini!.keyUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span>Get Gemini key</span>
              <ExternalLink size={12} strokeWidth={2} />
            </a>
            <button type="button" className="text-toggle-btn" onClick={onOpenSettings}>
              More options
            </button>
          </div>

          <div className="ai-setup-paste">
            <input
              type="password"
              placeholder="Paste gsk_... or AIza... key"
              value={draft}
              autoComplete="off"
              onChange={(e) => {
                setDraft(e.target.value);
                if (error) setError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleConnect();
                }
              }}
            />
            <button
              type="button"
              className="btn btn-signal btn-sm"
              disabled={!draft.trim() || testing}
              onClick={handleConnect}
            >
              {testing ? <Loader2 size={14} className="spin" /> : <ArrowRight size={14} strokeWidth={2} />}
              <span>{testing ? 'Checking...' : 'Connect'}</span>
            </button>
          </div>

          {error && <div className="status-err" role="alert" style={{ marginTop: 8 }}>{error}</div>}

          <div className="ai-setup-trust">
            <ShieldCheck size={13} strokeWidth={1.8} />
            <span>Keys stay in your browser.</span>
          </div>
        </div>
      )}
    </section>
  );
};
