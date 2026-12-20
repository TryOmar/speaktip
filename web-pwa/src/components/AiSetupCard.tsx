import React, { useState } from 'react';
import { ArrowRight, ExternalLink, KeyRound, Loader2, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import { testAIConnection } from '../providers/aiProvider';
import { AI_PROVIDER_META } from '../providers/catalog';
import { loadProviderKeys, saveProviderKeys, type KeyScope } from '../providers/keyStore';
import type { AIProviderId, RegisterMode } from '../types';

interface AiSetupCardProps {
  register: RegisterMode;
  sessionOnly: boolean;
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
      setError('Unrecognized key format. Paste a Groq key (gsk_...) or Gemini key (AIza... / AQ...), or open Settings for other providers.');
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
            ? 'Could not connect to Gemini. Confirm this key has Generative Language API access and try again.'
            : 'Could not connect to Groq. Check the key and your internet connection.'
        );
        return;
      }
      const existing = loadProviderKeys(`ai.${detected}`).keys;
      const scope: KeyScope = sessionOnly ? 'session' : 'local';
      const saved = saveProviderKeys(`ai.${detected}`, [...existing, trimmed], scope);
      setDraft('');
      onConnected(detected, saved);
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className="ai-setup-card view-enter" aria-label="Connect a free AI key">
      <div className="ai-setup-head">
        <div className="ai-setup-title">
          <span className="ai-setup-icon" aria-hidden="true">
            <KeyRound size={17} strokeWidth={1.75} />
          </span>
          <div>
            <h3>Connect a free AI coach</h3>
            <p>Real grammar and phrasing feedback needs a free AI key. Takes about 30 seconds.</p>
          </div>
        </div>
        <button
          type="button"
          className="icon-btn"
          aria-label="Dismiss AI setup card"
          title="Dismiss"
          onClick={onDismiss}
        >
          <X size={16} strokeWidth={1.75} />
        </button>
      </div>

      <div className="ai-setup-links">
        <a
          className="get-key-btn"
          href={AI_PROVIDER_META.groq!.keyUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <span>Get free Groq key</span>
          <ExternalLink size={12} strokeWidth={2} />
        </a>
        <a
          className="get-key-btn"
          href={AI_PROVIDER_META.gemini!.keyUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <span>Get free Gemini key</span>
          <ExternalLink size={12} strokeWidth={2} />
        </a>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenSettings}>
          <SlidersHorizontal size={14} strokeWidth={1.75} />
          <span>Open Settings</span>
        </button>
      </div>

      <div className="ai-setup-paste">
        <input
          type="password"
          placeholder="Paste Groq (gsk_...) or Gemini (AIza...) key..."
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
        <span>Keys stay in your browser and are never sent to SpeakTip servers.</span>
      </div>
    </section>
  );
};
