'use client';

import { useEffect, useState } from 'react';
import { Check, CheckCircle2, Save } from 'lucide-react';
import { cn } from '@/lib/cn';
import {
  backendStore,
  coachModeStore,
  langStore,
  modelStore,
  soundStore,
  usePreference,
} from '@/lib/preferences';

export default function SettingsPage() {
  const backendPref = usePreference(backendStore);
  const modelPref = usePreference(modelStore);
  const coachModePref = usePreference(coachModeStore);
  const langPref = usePreference(langStore);
  const soundPref = usePreference(soundStore);

  // Edits stay in local drafts until the user clicks Save. A null draft means
  // "follow the stored preference", which also keeps the SSR markup stable.
  const [backendDraft, setBackendDraft] = useState<string | null>(null);
  const [modelDraft, setModelDraft] = useState<string | null>(null);
  const [coachModeDraft, setCoachModeDraft] = useState<string | null>(null);
  const [langDraft, setLangDraft] = useState<string | null>(null);
  const [soundDraft, setSoundDraft] = useState<boolean | null>(null);

  const [apiKey, setApiKey] = useState('');
  const [envKeyDetected, setEnvKeyDetected] = useState(false);
  const [maskedKey, setMaskedKey] = useState('');
  const [savedSuccess, setSavedSuccess] = useState(false);

  const backend = backendDraft ?? backendPref.value;
  const model = modelDraft ?? modelPref.value;
  const coachMode = coachModeDraft ?? coachModePref.value;
  const lang = langDraft ?? langPref.value;
  const soundEnabled = soundDraft ?? soundPref.value;

  useEffect(() => {
    fetch('/api/settings')
      .then((res) => res.json())
      .then((data) => {
        if (data.hasGroqKey) {
          setEnvKeyDetected(true);
          if (data.maskedKey) {
            setMaskedKey(data.maskedKey);
          }
        }
        if (typeof window !== 'undefined') {
          const savedKey = localStorage.getItem('voice_coach_groq_api_key');
          if (savedKey) {
            setApiKey(savedKey);
          }
        }
      })
      .catch((err) => console.warn('Could not fetch server settings:', err));
  }, []);

  const handleSave = () => {
    backendPref.set(backend);
    modelPref.set(model.trim());
    coachModePref.set(coachMode);
    langPref.set(lang);
    soundPref.set(soundEnabled);
    if (apiKey.trim()) {
      localStorage.setItem('voice_coach_groq_api_key', apiKey.trim());
    } else {
      localStorage.removeItem('voice_coach_groq_api_key');
    }

    setBackendDraft(null);
    setModelDraft(null);
    setCoachModeDraft(null);
    setLangDraft(null);
    setSoundDraft(null);

    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 2500);
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col px-4 pb-8 pt-5 sm:px-6 sm:pt-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          Settings
        </h1>
        <p className="mt-1 text-sm text-muted">
          Choose the coaching engine, language, and sound behavior.
        </p>
      </div>

      <div className="mt-5 divide-y divide-rule rounded-xl border border-line bg-surface">
        <section className="space-y-3 p-4 sm:p-5">
          <div>
            <h2 className="text-sm font-medium text-ink">Coaching engine</h2>
            <p className="mt-0.5 text-xs text-muted">
              Cloud inference through Groq, or a local Ollama instance.
            </p>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                setBackendDraft('groq');
                if (model === 'llama3.2') setModelDraft('qwen/qwen3.8-27b');
              }}
              aria-pressed={backend === 'groq'}
              className={cn(
                'rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]',
                backend === 'groq'
                  ? 'border-faint bg-surface2'
                  : 'border-line hover:bg-surface2'
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-ink">
                  Groq cloud
                </span>
                {backend === 'groq' ? (
                  <Check
                    className="h-4 w-4 text-positive"
                    aria-hidden="true"
                  />
                ) : (
                  <span className="text-xs text-faint">Cloud</span>
                )}
              </span>
              <span className="mt-1 block text-xs leading-5 text-muted">
                Fast hosted inference with qwen3.8-27b and other models.
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setBackendDraft('ollama');
                if (model === 'qwen/qwen3.8-27b')
                  setModelDraft('llama3.2');
              }}
              aria-pressed={backend === 'ollama'}
              className={cn(
                'rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]',
                backend === 'ollama'
                  ? 'border-faint bg-surface2'
                  : 'border-line hover:bg-surface2'
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-ink">
                  Local Ollama
                </span>
                {backend === 'ollama' ? (
                  <Check
                    className="h-4 w-4 text-positive"
                    aria-hidden="true"
                  />
                ) : (
                  <span className="text-xs text-faint">Local</span>
                )}
              </span>
              <span className="mt-1 block text-xs leading-5 text-muted">
                Private inference on localhost:11434 with llama3.2 or mistral.
              </span>
            </button>
          </div>
        </section>

        {backend === 'groq' && (
          <section className="space-y-2 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="groq-key" className="text-sm font-medium text-ink">
                Groq API key
              </label>
              {apiKey ? (
                <span className="inline-flex items-center gap-1 text-xs text-positive">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Custom key configured
                </span>
              ) : envKeyDetected ? (
                <span className="inline-flex items-center gap-1 text-xs text-positive">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Server key active
                </span>
              ) : null}
            </div>
            <input
              id="groq-key"
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={
                envKeyDetected && maskedKey
                  ? `Loaded from server (${maskedKey})`
                  : 'gsk_…'
              }
              className="h-10 w-full rounded-md border border-line bg-ground px-3 text-sm text-ink outline-none transition-colors placeholder:text-faint hover:border-faint focus-visible:border-faint focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]"
            />
            <p className="text-xs leading-5 text-muted">
              {envKeyDetected ? (
                <span className="text-positive">
                  Loaded from the server environment
                  {maskedKey ? ` (${maskedKey})` : ''}.
                  {apiKey ? ' (Overridden by custom browser key)' : ''}
                </span>
              ) : (
                'Stored in this browser. Free keys are available at console.groq.com.'
              )}
            </p>
          </section>
        )}

        <section className="space-y-3 p-4 sm:p-5">
          <div>
            <h2 className="text-sm font-medium text-ink">Coaching focus & style</h2>
            <p className="mt-0.5 text-xs text-muted">
              Select the target environment and tone for your voice corrections.
            </p>
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            {[
              {
                id: 'conversational',
                title: 'Conversational',
                desc: 'Everyday native idioms, authentic phrasing, and casual fluency.',
              },
              {
                id: 'professional',
                title: 'Professional',
                desc: 'Executive polish, workplace clarity, and concise diplomatic tone.',
              },
              {
                id: 'ielts',
                title: 'IELTS / Academic',
                desc: 'Formal grammatical precision, band-score lexical variety, and connectors.',
              },
            ].map((option) => {
              const active = coachMode === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setCoachModeDraft(option.id)}
                  aria-pressed={active}
                  className={cn(
                    'rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]',
                    active
                      ? 'border-faint bg-surface2 shadow-xs'
                      : 'border-line hover:bg-surface2'
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ink">
                      {option.title}
                    </span>
                    {active && (
                      <Check className="h-3.5 w-3.5 text-positive" aria-hidden="true" />
                    )}
                  </span>
                  <span className="mt-1 block text-[11px] leading-4 text-muted">
                    {option.desc}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="space-y-2 p-4 sm:p-5">
          <label htmlFor="model-select" className="text-sm font-medium text-ink">
            {backend === 'groq' ? 'Groq model' : 'Ollama model name'}
          </label>
          {backend === 'groq' ? (
            <select
              id="model-select"
              value={model}
              onChange={(event) => setModelDraft(event.target.value)}
              className="h-10 w-full cursor-pointer appearance-none rounded-md border border-line bg-ground px-3 pr-9 text-sm text-ink outline-none transition-colors hover:border-faint focus-visible:border-faint focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)] bg-[url('data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2216%22%20height%3D%2216%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%239ca3af%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22m6%209%206%206%206-6%22%2f%3E%3C%2Fsvg%3E')] bg-[length:16px_16px] bg-[right_12px_center] bg-no-repeat"
            >
              <option value="qwen/qwen3.8-27b">
                qwen/qwen3.8-27b (recommended, fast)
              </option>
              <option value="openai/gpt-oss-20b">openai/gpt-oss-20b</option>
              <option value="openai/gpt-oss-120b">
                openai/gpt-oss-120b
              </option>
              <option value="allam-2-7b">allam-2-7b</option>
            </select>
          ) : (
            <input
              id="model-select"
              type="text"
              value={model}
              onChange={(event) => setModelDraft(event.target.value)}
              placeholder="llama3.2"
              className="h-10 w-full rounded-md border border-line bg-ground px-3 text-sm text-ink outline-none transition-colors placeholder:text-faint hover:border-faint focus-visible:border-faint focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]"
            />
          )}
        </section>

        <section className="space-y-2 p-4 sm:p-5">
          <label htmlFor="lang-select" className="text-sm font-medium text-ink">
            Recognition locale
          </label>
          <select
            id="lang-select"
            value={lang}
            onChange={(event) => setLangDraft(event.target.value)}
            className="h-10 w-full cursor-pointer appearance-none rounded-md border border-line bg-ground px-3 pr-9 text-sm text-ink outline-none transition-colors hover:border-faint focus-visible:border-faint focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)] bg-[url('data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2216%22%20height%3D%2216%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%239ca3af%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22m6%209%206%206%206-6%22%2f%3E%3C%2Fsvg%3E')] bg-[length:16px_16px] bg-[right_12px_center] bg-no-repeat"
          >
            <option value="en-US">English (United States) · en-US</option>
            <option value="en-GB">English (United Kingdom) · en-GB</option>
            <option value="en-AU">English (Australia) · en-AU</option>
            <option value="en-CA">English (Canada) · en-CA</option>
            <option value="en-IN">English (India) · en-IN</option>
          </select>
          <p className="text-xs leading-5 text-muted">
            Used by live speech recognition on the practice page.
          </p>
        </section>

        <section className="flex items-start justify-between gap-4 p-4 sm:p-5">
          <div>
            <p className="text-sm font-medium text-ink">Audio cues</p>
            <p className="mt-0.5 text-xs leading-5 text-muted">
              Play a short chime when the coach starts and finishes
              evaluating.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={soundEnabled}
            aria-label="Toggle audio cues"
            onClick={() => setSoundDraft(!soundEnabled)}
            className={cn(
              'relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-surface',
              soundEnabled ? 'bg-positive' : 'bg-active'
            )}
          >
            <span
              className={cn(
                'absolute top-0.5 h-5 w-5 rounded-full border border-line bg-white transition-transform duration-150 ease-out',
                soundEnabled ? 'right-0.5 translate-x-0' : 'left-0.5 translate-x-0'
              )}
              aria-hidden="true"
            />
          </button>
        </section>

        <section className="flex flex-col items-stretch gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 text-xs font-medium text-primary-ink transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
          >
            {savedSuccess ? (
              <Check className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Save className="h-4 w-4" aria-hidden="true" />
            )}
            {savedSuccess ? 'Saved' : 'Save preferences'}
          </button>

          {savedSuccess && (
            <span className="inline-flex items-center gap-1.5 text-xs text-positive">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Preferences updated
            </span>
          )}
        </section>
      </div>

      <section className="mt-3 rounded-xl border border-line bg-surface p-4 sm:p-5">
        <h2 className="text-sm font-medium text-ink">Local storage</h2>
        <p className="mt-1 text-xs leading-5 text-muted">
          Transcripts and evaluations stay on this device in{' '}
          <code className="rounded bg-ground px-1.5 py-0.5 font-mono text-xs text-ink">
            data/voice_coach.db
          </code>{' '}
          using SQLite in WAL mode.
        </p>
      </section>
    </div>
  );
}
