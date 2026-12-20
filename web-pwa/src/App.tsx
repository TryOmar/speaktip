import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { evaluateShadowing, type ShadowingResult } from '@engine/coach/shadowingScorer';
import { calculateSM2 } from '@engine/coach/srsAlgorithm';
import { splitIntoAtomicSentences } from '@engine/coach/sentenceSplitter';
import { runCoachWithFallback, testAIConnection, type ConnectionTestResult } from './providers/aiProvider';
import { rankBrowserVoices, speakWithFallback, testTTSVoice, type VoiceOption } from './providers/ttsProvider';
import { clearProviderKey, loadProviderKey, saveProviderKey } from './providers/keyStore';
import {
  clearAllStudioData,
  deleteFlashcard,
  deleteUtterance,
  exportJournalMarkdown,
  getAudioBlob,
  getStorageStats,
  importBackupJson,
  loadAllFlashcards,
  loadAllUtterances,
  loadSettings,
  saveFlashcard,
  saveSettings,
  saveUtterance,
} from './storage';
import type {
  AIProviderId,
  FlashcardRecord,
  RegisterMode,
  StudioSettings,
  TTSProviderId,
  UtteranceRecord,
} from './types';
import { DEFAULT_SETTINGS } from './types';

type TabKey = 'practice' | 'journal' | 'cards' | 'settings';

interface SpeechRecLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecCtor(): (new () => SpeechRecLike) | null {
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRecLike; webkitSpeechRecognition?: new () => SpeechRecLike };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function renderHighlighted(text: string, diffs: UtteranceRecord['diffs']): React.ReactNode {
  if (!diffs.length) return text;
  const first = diffs[0];
  const idx = text.toLowerCase().indexOf(first.bad.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <span className="err-mark">{text.slice(idx, idx + first.bad.length)}</span>
      {text.slice(idx + first.bad.length)}
    </>
  );
}

const QUICK_SAMPLES = [
  'I am working here since three years.',
  'We need to discuss about the launch date on tomorrow.',
  'I have went to the office in yesterday morning.',
  'Can you explain me how this works?',
];

export const App: React.FC = () => {
  const [tab, setTab] = useState<TabKey>('practice');
  const [settings, setSettings] = useState<StudioSettings>(DEFAULT_SETTINGS);
  const [aiKey, setAiKey] = useState('');
  const [ttsKey, setTtsKey] = useState('');
  const [aiTest, setAiTest] = useState<ConnectionTestResult | null>(null);
  const [ttsTest, setTtsTest] = useState<ConnectionTestResult | null>(null);
  const [utterances, setUtterances] = useState<UtteranceRecord[]>([]);
  const [cards, setCards] = useState<FlashcardRecord[]>([]);
  const [storageInfo, setStorageInfo] = useState({ audioBytes: 0, audioCount: 0 });
  const [online, setOnline] = useState(() => navigator.onLine);
  const [browserVoices, setBrowserVoices] = useState<VoiceOption[]>([]);

  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [micNote, setMicNote] = useState('');

  const [shadowTargetId, setShadowTargetId] = useState<string | null>(null);
  const [shadowResults, setShadowResults] = useState<Record<string, ShadowingResult>>({});
  const [journalQuery, setJournalQuery] = useState('');
  const [journalFilter, setJournalFilter] = useState<'all' | 'fix' | 'ok'>('all');
  const [flippedCardId, setFlippedCardId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const recRef = useRef<SpeechRecLike | null>(null);
  const mediaRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const keepListeningRef = useRef(false);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((cur) => (cur === msg ? '' : cur)), 3200);
  };

  useEffect(() => {
    (async () => {
      const [s, u, c, st] = await Promise.all([
        loadSettings(),
        loadAllUtterances(),
        loadAllFlashcards(),
        getStorageStats(),
      ]);
      const localTheme = localStorage.getItem('speaktip-theme');
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const resolvedTheme: 'light' | 'dark' = localTheme === 'dark' || localTheme === 'light' ? localTheme : prefersDark ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', resolvedTheme);
      document.documentElement.style.colorScheme = resolvedTheme;
      const merged = { ...DEFAULT_SETTINGS, ...s, theme: resolvedTheme };
      setSettings(merged);
      setAiKey(loadProviderKey(`ai.${merged.aiProvider}`)?.value || '');
      setTtsKey(loadProviderKey(`tts.${merged.ttsProvider}`)?.value || '');
      setUtterances(u);
      setCards(c);
      setStorageInfo(st);
    })();
  }, []);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!('speechSynthesis' in window)) return;
    const syncVoices = () => setBrowserVoices(rankBrowserVoices(window.speechSynthesis.getVoices()));
    syncVoices();
    window.speechSynthesis.onvoiceschanged = syncVoices;
  }, [online]);

  const persistSettings = useCallback((patch: Partial<StudioSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (patch.theme) {
        document.documentElement.setAttribute('data-theme', patch.theme);
        document.documentElement.style.colorScheme = patch.theme;
        try { localStorage.setItem('speaktip-theme', patch.theme); } catch { /* noop */ }
      }
      saveSettings(next).catch(() => {});
      return next;
    });
  }, []);

  const speakText = useCallback(async (text: string) => {
    const res = await speakWithFallback(text, {
      provider: settings.ttsProvider,
      apiKey: ttsKey,
      baseUrl: settings.ttsBaseUrl,
      voiceId: settings.ttsVoiceId,
      rate: settings.ttsRate,
    });
    if (res.usedFallback && settings.ttsProvider !== 'browser') {
      flashNotice('Voice provider unavailable. Played with your free browser voice.');
    }
  }, [settings, ttsKey]);

  const evaluateText = useCallback(async (raw: string, audioBlob?: Blob | null) => {
    const parts = splitIntoAtomicSentences(raw, 22);
    const list = parts.length ? parts : [raw.trim()];
    setBusy(true);
    try {
      for (const sentence of list) {
        if (!sentence.trim()) continue;
        const result = await runCoachWithFallback(sentence, {
          provider: settings.aiProvider,
          apiKey: aiKey,
          baseUrl: settings.aiProvider === 'ollama' ? settings.ollamaUrl : settings.aiBaseUrl,
          model: settings.aiModel || undefined,
          register: settings.register,
        });
        const rec: UtteranceRecord = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          createdAt: Date.now(),
          rawText: sentence.trim(),
          correctedText: result.correctedText,
          nativeUpgrade: result.nativeUpgrade,
          category: result.category,
          tip: result.tip,
          diffs: result.diffs,
          isAccurate: result.isAccurate,
          register: settings.register,
          tierUsed: result.tierUsed,
          hasAudio: Boolean(audioBlob),
          fillerCount: result.fillerCount,
        };
        await saveUtterance(rec, audioBlob);
        setUtterances((prev) => [rec, ...prev]);
      }
      setStorageInfo(await getStorageStats());
    } finally {
      setBusy(false);
    }
  }, [settings, aiKey]);

  const stopMainMic = useCallback(() => {
    keepListeningRef.current = false;
    setListening(false);
    setInterim('');
    try { recRef.current?.stop(); } catch { /* noop */ }
    try {
      if (mediaRef.current && mediaRef.current.state !== 'inactive') mediaRef.current.stop();
    } catch { /* noop */ }
  }, []);

  const startMainMic = useCallback(async () => {
    const Ctor = getSpeechRecCtor();
    if (!Ctor) {
      setMicNote('Live speech recognition works best in Microsoft Edge or Chrome. You can still type or paste sentences offline below.');
      return;
    }
    setMicNote('');
    keepListeningRef.current = true;
    setListening(true);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : undefined,
      });
      chunksRef.current = [];
      mr.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      mr.start(1000);
      mediaRef.current = mr;
    } catch {
      setMicNote('Microphone access denied. Type or paste sentences below instead.');
      setListening(false);
      keepListeningRef.current = false;
      return;
    }

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';
    rec.onresult = (ev) => {
      let temp = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const chunk = ev.results[i][0].transcript;
        if (ev.results[i].isFinal) {
          const audioCopy = chunksRef.current.length ? new Blob(chunksRef.current, { type: 'audio/webm' }) : null;
          chunksRef.current = [];
          evaluateText(chunk, audioCopy);
        } else {
          temp += chunk;
        }
      }
      setInterim(temp.trim());
    };
    rec.onerror = (ev) => {
      if (ev.error === 'network') {
        setMicNote('Offline right now: live captions need internet. Type or paste any sentence below to keep practicing offline.');
        stopMainMic();
      }
    };
    rec.onend = () => {
      if (keepListeningRef.current) {
        try { rec.start(); } catch { /* noop */ }
      }
    };
    recRef.current = rec;
    try { rec.start(); } catch { stopMainMic(); }
  }, [evaluateText, stopMainMic]);

  const runShadow = useCallback((u: UtteranceRecord) => {
    const Ctor = getSpeechRecCtor();
    if (!Ctor) { flashNotice('Shadow mic works best in Microsoft Edge or Chrome.'); return; }
    stopMainMic();
    setShadowTargetId(u.id);
    const rec = new Ctor();
    rec.continuous = false;
    rec.interimResults = false;
    rec.lang = 'en-US';
    rec.onresult = (ev) => {
      const spoken = ev.results[0]?.[0]?.transcript || '';
      const res = evaluateShadowing(u.nativeUpgrade || u.correctedText, spoken);
      setShadowResults((prev) => ({ ...prev, [u.id]: res }));
      setShadowTargetId(null);
    };
    rec.onerror = () => { setShadowTargetId(null); flashNotice('Could not hear that take. Check mic access.'); };
    rec.onend = () => setShadowTargetId(null);
    rec.start();
  }, [stopMainMic]);

  const playOwnAudio = useCallback(async (id: string) => {
    const blob = await getAudioBlob(id);
    if (!blob) { flashNotice('No local recording saved for this sentence.'); return; }
    const url = URL.createObjectURL(blob);
    const a = new Audio(url);
    a.onended = () => URL.revokeObjectURL(url);
    a.play().catch(() => {});
  }, []);

  const addFlashcard = useCallback(async (u: UtteranceRecord) => {
    if (cards.some((c) => c.utteranceId === u.id)) { flashNotice('Already saved in Flashcards.'); return; }
    const card: FlashcardRecord = {
      id: `fc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      utteranceId: u.id,
      prompt: u.rawText,
      targetPhrase: u.nativeUpgrade || u.correctedText,
      tip: u.tip,
      repetitionNumber: 0,
      easinessFactor: 2.5,
      intervalDays: 0,
      dueDateMs: Date.now(),
    };
    await saveFlashcard(card);
    setCards((prev) => [card, ...prev]);
    flashNotice('Saved to Flashcards.');
  }, [cards]);

  const gradeCard = useCallback(async (card: FlashcardRecord, quality: number) => {
    const next = calculateSM2({
      repetitionNumber: card.repetitionNumber,
      easinessFactor: card.easinessFactor,
      intervalDays: card.intervalDays,
      quality,
    });
    const updated: FlashcardRecord = {
      ...card,
      repetitionNumber: next.repetitionNumber,
      easinessFactor: next.easinessFactor,
      intervalDays: next.intervalDays,
      dueDateMs: next.dueDateMs,
    };
    await saveFlashcard(updated);
    setCards((prev) => prev.map((c) => (c.id === card.id ? updated : c)).sort((a, b) => a.dueDateMs - b.dueDateMs));
    setFlippedCardId(null);
  }, []);

  const dueCards = useMemo(() => cards.filter((c) => c.dueDateMs <= Date.now()), [cards]);
  const activeCard = dueCards[0] || null;
  const filteredJournal = useMemo(() => {
    const q = journalQuery.trim().toLowerCase();
    return utterances.filter((u) => {
      if (journalFilter === 'fix' && u.isAccurate) return false;
      if (journalFilter === 'ok' && !u.isAccurate) return false;
      if (!q) return true;
      return `${u.rawText} ${u.correctedText} ${u.nativeUpgrade} ${u.category}`.toLowerCase().includes(q);
    });
  }, [utterances, journalQuery, journalFilter]);

  const downloadFile = (name: string, content: string, type: string) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="app-shell">
      <header className="studio-bar">
        <a className="brand-link" href="/">
          <img src="/assets/logo.svg" alt="SpeakTip" />
          <span>SpeakTip Studio</span>
        </a>

        <nav className="tabs" aria-label="Studio views">
          {([
            ['practice', 'Practice'],
            ['journal', `Journal (${utterances.length})`],
            ['cards', `Cards (${dueCards.length})`],
            ['settings', 'Settings'],
          ] as Array<[TabKey, string]>).map(([k, label]) => (
            <button key={k} type="button" className={`tab-btn ${tab === k ? 'is-active' : ''}`} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </nav>

        <div className="bar-right">
          <span className="pill-status" title="All notes stay on your device">
            <span className={`lamp ${listening ? 'lamp-rec' : ''}`} />
            {listening ? 'Listening' : online ? 'Offline Ready' : 'Offline Mode'}
          </span>
          <button
            type="button"
            className="btn btn-paper btn-sm"
            onClick={() => persistSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}
          >
            {settings.theme === 'dark' ? 'Light' : 'Dark'}
          </button>
        </div>
      </header>

      {notice && <div className="tip-line" style={{ marginBottom: 16 }} role="status">{notice}</div>}

      {tab === 'practice' && (
        <div className="view-enter">
          <section className="panel">
            <div className="panel-head">
              <div>
                <h1>Practice Studio</h1>
                <p className="muted" style={{ margin: '4px 0 0' }}>
                  Speak out loud or type a sentence. Coach: <strong>{settings.aiProvider === 'offline' ? 'Built-In Offline' : settings.aiProvider}</strong>.
                </p>
              </div>
              <button
                type="button"
                className={`btn ${listening ? 'btn-danger' : 'btn-signal'}`}
                onClick={listening ? stopMainMic : startMainMic}
              >
                {listening ? 'Stop Listening' : 'Start Microphone'}
              </button>
            </div>

            <div className="composer">
              <textarea
                placeholder="Type or paste any sentence to practice completely offline..."
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && draft.trim()) {
                    e.preventDefault();
                    const text = draft;
                    setDraft('');
                    evaluateText(text);
                  }
                }}
              />
              <div className="composer-row">
                <div className="dial" role="group" aria-label="Tone register">
                  {([
                    ['casual', 'Casual'],
                    ['workplace', 'Workplace'],
                    ['native', 'Natural'],
                  ] as Array<[RegisterMode, string]>).map(([k, label]) => (
                    <button key={k} type="button" className={settings.register === k ? 'is-active' : ''} onClick={() => persistSettings({ register: k })}>
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn btn-signal btn-sm"
                  disabled={!draft.trim() || busy}
                  onClick={() => {
                    const text = draft;
                    setDraft('');
                    evaluateText(text);
                  }}
                >
                  {busy ? 'Checking...' : 'Check Sentence'}
                </button>
              </div>
            </div>

            {interim && <div className="interim-box">Listening: {interim}</div>}
            {micNote && <div className="tip-line">{micNote}</div>}

            <div className="sample-row">
              {QUICK_SAMPLES.map((s) => (
                <button key={s} type="button" className="chip" onClick={() => evaluateText(s)}>
                  Try: &quot;{s}&quot;
                </button>
              ))}
            </div>
          </section>

          {utterances.length === 0 ? (
            <section className="panel" style={{ textAlign: 'center', padding: '44px 24px' }}>
              <h2 className="serif" style={{ margin: '0 0 8px' }}>Ready when you are.</h2>
              <p className="muted" style={{ margin: 0 }}>Tap a sample sentence above, type your own, or press Start Microphone. Best voice quality is in Microsoft Edge.</p>
            </section>
          ) : (
            utterances.slice(0, 12).map((u) => {
              const sr = shadowResults[u.id];
              return (
                <article className="card" key={u.id}>
                  <div className="card-meta">
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <span className={`badge ${u.isAccurate ? 'badge-ok' : 'badge-fix'}`}>{u.category}</span>
                      <span className="mono">{new Date(u.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      <span className="mono">{u.tierUsed}</span>
                    </div>
                  </div>
                  <p className="spoken">{renderHighlighted(u.rawText, u.diffs)}</p>
                  {!u.isAccurate && <div className="fluent-box">{u.nativeUpgrade || u.correctedText}</div>}
                  <div className="tip-line">{u.tip}</div>
                  <div className="card-actions">
                    <button type="button" className="btn btn-paper btn-sm" onClick={() => speakText(u.nativeUpgrade || u.correctedText)}>Hear it</button>
                    <button type="button" className="btn btn-paper btn-sm" onClick={() => runShadow(u)}>
                      {shadowTargetId === u.id ? 'Listening...' : 'Shadow it'}
                    </button>
                    {u.hasAudio && <button type="button" className="btn btn-paper btn-sm" onClick={() => playOwnAudio(u.id)}>Play my voice</button>}
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => addFlashcard(u)}>Save card</button>
                  </div>
                  {sr && (
                    <div className="shadow-result">
                      <strong className="mono" style={{ color: sr.isPassed ? 'var(--accent-fluent)' : 'var(--accent-brass)' }}>
                        Match: {sr.accuracyPercent}% {sr.isPassed ? '(Passed)' : '(Try again)'}
                      </strong>
                      <div className="word-list">
                        {sr.tokens.map((t, i) => (
                          <span key={i} className={t.status === 'correct' ? 'w-ok' : t.status === 'wrong' ? 'w-bad' : 'w-miss'}>{t.word}</span>
                        ))}
                      </div>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      )}

      {tab === 'journal' && (
        <section className="panel view-enter">
          <div className="panel-head">
            <div>
              <h2>Speaking Journal</h2>
              <p className="muted" style={{ margin: '4px 0 0' }}>Saved privately on this device. API keys are never included in backups.</p>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button
                type="button"
                className="btn btn-paper btn-sm"
                onClick={() => downloadFile(`speaktip-journal-${new Date().toISOString().slice(0, 10)}.md`, exportJournalMarkdown(utterances), 'text/markdown')}
              >
                Export Markdown
              </button>
              <button
                type="button"
                className="btn btn-paper btn-sm"
                onClick={() => downloadFile(`speaktip-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ utterances, flashcards: cards }, null, 2), 'application/json')}
              >
                Backup JSON
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 18 }}>
            <input className="search-input" type="search" placeholder="Search your journal..." value={journalQuery} onChange={(e) => setJournalQuery(e.target.value)} />
            <div className="dial">
              {([['all', 'All'], ['fix', 'Tips'], ['ok', 'Fluent']] as const).map(([k, l]) => (
                <button key={k} type="button" className={journalFilter === k ? 'is-active' : ''} onClick={() => setJournalFilter(k)}>{l}</button>
              ))}
            </div>
          </div>

          {filteredJournal.length === 0 ? (
            <p className="muted">No entries match your filter yet.</p>
          ) : (
            filteredJournal.map((u) => (
              <article className="card" key={u.id}>
                <div className="card-meta">
                  <span className={`badge ${u.isAccurate ? 'badge-ok' : 'badge-fix'}`}>{u.category}</span>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <span className="mono">{new Date(u.createdAt).toLocaleString()}</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={async () => {
                        await deleteUtterance(u.id);
                        setUtterances((p) => p.filter((x) => x.id !== u.id));
                        setStorageInfo(await getStorageStats());
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </div>
                <p className="spoken">{u.rawText}</p>
                {!u.isAccurate && <div className="fluent-box">{u.nativeUpgrade || u.correctedText}</div>}
                <div className="tip-line">{u.tip}</div>
              </article>
            ))
          )}
        </section>
      )}

      {tab === 'cards' && (
        <section className="panel view-enter">
          <div className="panel-head">
            <div>
              <h2>Daily Review Cards</h2>
              <p className="muted" style={{ margin: '4px 0 0' }}>{dueCards.length} due now &middot; {cards.length} total saved.</p>
            </div>
          </div>

          {!activeCard ? (
            <div className="flashcard-stage" style={{ cursor: 'default' }}>
              <h3>All caught up!</h3>
              <p className="muted" style={{ margin: 0 }}>Click &quot;Save card&quot; on any sentence in Practice to add more review cards.</p>
            </div>
          ) : (
            <div className="flashcard-wrap">
              <div
                className={`flashcard-stage ${flippedCardId === activeCard.id ? 'is-flipped' : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => setFlippedCardId((id) => (id === activeCard.id ? null : activeCard.id))}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setFlippedCardId((id) => (id === activeCard.id ? null : activeCard.id)); }}
              >
                <span className={`badge ${flippedCardId === activeCard.id ? 'badge-ok' : 'badge-up'}`} style={{ margin: '0 auto' }}>
                  {flippedCardId === activeCard.id ? 'Natural phrasing' : 'Tap card to reveal natural phrasing'}
                </span>
                <h3>{flippedCardId === activeCard.id ? activeCard.targetPhrase : activeCard.prompt}</h3>
                {flippedCardId === activeCard.id && <p className="muted" style={{ margin: 0 }}>{activeCard.tip}</p>}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 10, marginTop: 18 }}>
                <button type="button" className="btn btn-paper btn-sm" onClick={() => speakText(activeCard.targetPhrase)}>Hear it</button>
                <button type="button" className="btn btn-danger btn-sm" onClick={() => gradeCard(activeCard, 1)}>Again</button>
                <button type="button" className="btn btn-paper btn-sm" onClick={() => gradeCard(activeCard, 4)}>Good</button>
                <button type="button" className="btn btn-signal btn-sm" onClick={() => gradeCard(activeCard, 5)}>Easy</button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={async () => {
                    await deleteFlashcard(activeCard.id);
                    setCards((p) => p.filter((c) => c.id !== activeCard.id));
                  }}
                >
                  Remove
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {tab === 'settings' && (
        <section className="panel view-enter">
          <div className="panel-head">
            <h2>Studio Settings</h2>
          </div>

          {/* 1. Coaching Engine (BYO AI) */}
          <div className="settings-group">
            <h3>Coaching Engine</h3>
            <div className="field">
              <label htmlFor="aiProvider">Provider</label>
              <select
                id="aiProvider"
                value={settings.aiProvider}
                onChange={(e) => {
                  const id = e.target.value as AIProviderId;
                  persistSettings({ aiProvider: id });
                  setAiKey(loadProviderKey(`ai.${id}`)?.value || '');
                  setAiTest(null);
                }}
              >
                <option value="offline">Built-In Offline Coach (Free, Zero Key)</option>
                <option value="ollama">Local Ollama (On this computer)</option>
                <option value="groq">Groq (Bring your own key)</option>
                <option value="gemini">Google Gemini (Bring your own key)</option>
                <option value="openai-compatible">Custom OpenAI-Compatible</option>
              </select>
            </div>

            {settings.aiProvider === 'ollama' && (
              <>
                <div className="field">
                  <label htmlFor="ollamaUrl">Ollama URL</label>
                  <input id="ollamaUrl" type="url" value={settings.ollamaUrl} onChange={(e) => persistSettings({ ollamaUrl: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="aiModel">Model name</label>
                  <input id="aiModel" type="text" placeholder="llama3.2:3b" value={settings.aiModel} onChange={(e) => persistSettings({ aiModel: e.target.value })} />
                </div>
                <div className="tip-line">
                  If Ollama cannot connect, start it with <code className="mono">OLLAMA_ORIGINS=&quot;https://speaktip.vercel.app&quot; ollama serve</code> so your browser is allowed to talk to it.
                </div>
              </>
            )}

            {(settings.aiProvider === 'groq' || settings.aiProvider === 'gemini' || settings.aiProvider === 'openai-compatible') && (
              <>
                {settings.aiProvider === 'openai-compatible' && (
                  <div className="field">
                    <label htmlFor="aiBase">Base URL</label>
                    <input id="aiBase" type="url" value={settings.aiBaseUrl} onChange={(e) => persistSettings({ aiBaseUrl: e.target.value })} />
                  </div>
                )}
                <div className="field">
                  <label htmlFor="aiModelCustom">Model (optional)</label>
                  <input
                    id="aiModelCustom"
                    type="text"
                    placeholder={settings.aiProvider === 'gemini' ? 'gemini-2.5-flash' : settings.aiProvider === 'groq' ? 'llama-3.3-70b-versatile' : 'gpt-4o-mini'}
                    value={settings.aiModel}
                    onChange={(e) => persistSettings({ aiModel: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor="aiKeyInput">API Key (stored strictly in your browser)</label>
                  <input
                    id="aiKeyInput"
                    type="password"
                    placeholder="Paste your key..."
                    value={aiKey}
                    onChange={(e) => {
                      setAiKey(e.target.value);
                      saveProviderKey(`ai.${settings.aiProvider}`, e.target.value, settings.aiSessionOnly ? 'session' : 'local');
                    }}
                  />
                </div>
                <div className="field">
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
                    <input
                      type="checkbox"
                      checked={settings.aiSessionOnly}
                      onChange={(e) => {
                        persistSettings({ aiSessionOnly: e.target.checked });
                        saveProviderKey(`ai.${settings.aiProvider}`, aiKey, e.target.checked ? 'session' : 'local');
                      }}
                    />
                    Keep key in this tab only
                  </label>
                </div>
              </>
            )}

            <div className="test-row">
              <button
                type="button"
                className="btn btn-paper btn-sm"
                onClick={async () => {
                  setAiTest(null);
                  const r = await testAIConnection({
                    provider: settings.aiProvider,
                    apiKey: aiKey,
                    baseUrl: settings.aiProvider === 'ollama' ? settings.ollamaUrl : settings.aiBaseUrl,
                    model: settings.aiModel || undefined,
                    register: settings.register,
                  });
                  setAiTest(r);
                }}
              >
                Test Connection
              </button>
              {settings.aiProvider !== 'offline' && settings.aiProvider !== 'ollama' && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    clearProviderKey(`ai.${settings.aiProvider}`);
                    setAiKey('');
                    setAiTest(null);
                  }}
                >
                  Clear key
                </button>
              )}
              {aiTest && <span className={aiTest.ok ? 'status-ok' : 'status-err'}>{aiTest.message}</span>}
            </div>
          </div>

          {/* 2. Coach Voice (TTS) */}
          <div className="settings-group">
            <h3>Coach Voice</h3>
            <div className="field">
              <label htmlFor="ttsProvider">Voice Provider</label>
              <select
                id="ttsProvider"
                value={settings.ttsProvider}
                onChange={(e) => {
                  const id = e.target.value as TTSProviderId;
                  persistSettings({ ttsProvider: id, ttsVoiceId: '' });
                  setTtsKey(loadProviderKey(`tts.${id}`)?.value || '');
                  setTtsTest(null);
                }}
              >
                <option value="browser">Free Browser &amp; Edge Natural Voices</option>
                <option value="gemini-tts">Google Gemini Voice (Bring your own key)</option>
                <option value="google-cloud-tts">Google Cloud Voice (Bring your own key)</option>
                <option value="elevenlabs">ElevenLabs (Bring your own key)</option>
                <option value="openai-tts">OpenAI Voice (Bring your own key)</option>
              </select>
            </div>

            {settings.ttsProvider === 'browser' ? (
              <div className="field">
                <label htmlFor="voiceSel">Voice (Edge Natural voices ranked first)</label>
                <select id="voiceSel" value={settings.ttsVoiceId} onChange={(e) => persistSettings({ ttsVoiceId: e.target.value })}>
                  <option value="">Auto-pick best English voice</option>
                  {browserVoices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.isNatural ? '[Natural] ' : ''}{v.label} ({v.lang})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <>
                {settings.ttsProvider === 'openai-tts' && (
                  <div className="field">
                    <label htmlFor="ttsBase">Base URL</label>
                    <input id="ttsBase" type="url" value={settings.ttsBaseUrl} onChange={(e) => persistSettings({ ttsBaseUrl: e.target.value })} />
                  </div>
                )}
                <div className="field">
                  <label htmlFor="ttsVoice">Voice Name / ID (optional)</label>
                  <input
                    id="ttsVoice"
                    type="text"
                    placeholder={settings.ttsProvider === 'gemini-tts' ? 'Kore' : settings.ttsProvider === 'google-cloud-tts' ? 'en-US-Neural2-F' : settings.ttsProvider === 'elevenlabs' ? 'EXAVITQu4vr4xnSDxMaL' : 'alloy'}
                    value={settings.ttsVoiceId}
                    onChange={(e) => persistSettings({ ttsVoiceId: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor="ttsKeyInput">Voice API Key (stored strictly in your browser)</label>
                  <input
                    id="ttsKeyInput"
                    type="password"
                    placeholder="Paste your voice API key..."
                    value={ttsKey}
                    onChange={(e) => {
                      setTtsKey(e.target.value);
                      saveProviderKey(`tts.${settings.ttsProvider}`, e.target.value, settings.ttsSessionOnly ? 'session' : 'local');
                    }}
                  />
                </div>
                <div className="field">
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
                    <input
                      type="checkbox"
                      checked={settings.ttsSessionOnly}
                      onChange={(e) => {
                        persistSettings({ ttsSessionOnly: e.target.checked });
                        saveProviderKey(`tts.${settings.ttsProvider}`, ttsKey, e.target.checked ? 'session' : 'local');
                      }}
                    />
                    Keep key in this tab only
                  </label>
                </div>
              </>
            )}

            <div className="field">
              <label htmlFor="rateSlider">Speaking Speed: <span className="mono">{settings.ttsRate.toFixed(2)}x</span></label>
              <input
                id="rateSlider"
                type="range"
                min="0.75"
                max="1.25"
                step="0.05"
                value={settings.ttsRate}
                onChange={(e) => persistSettings({ ttsRate: Number(e.target.value) })}
              />
            </div>

            <div className="test-row">
              <button
                type="button"
                className="btn btn-paper btn-sm"
                onClick={async () => {
                  setTtsTest(null);
                  const r = await testTTSVoice({
                    provider: settings.ttsProvider,
                    apiKey: ttsKey,
                    baseUrl: settings.ttsBaseUrl,
                    voiceId: settings.ttsVoiceId,
                    rate: settings.ttsRate,
                  });
                  setTtsTest(r);
                }}
              >
                Test Voice
              </button>
              {settings.ttsProvider !== 'browser' && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    clearProviderKey(`tts.${settings.ttsProvider}`);
                    setTtsKey('');
                    setTtsTest(null);
                  }}
                >
                  Clear key
                </button>
              )}
              {ttsTest && <span className={ttsTest.ok ? 'status-ok' : 'status-err'}>{ttsTest.message}</span>}
            </div>
          </div>

          <div className="field">
            <label>Restore JSON backup</label>
            <input
              type="file"
              accept="application/json"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const res = await importBackupJson(await file.text());
                setUtterances(await loadAllUtterances());
                setCards(await loadAllFlashcards());
                flashNotice(`Restored ${res.utterances} entries and ${res.flashcards} cards.`);
              }}
            />
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingTop: 14, borderTop: '1px solid var(--border-subtle)' }}>
            <span className="muted mono">
              Local recordings: {storageInfo.audioCount} ({(storageInfo.audioBytes / 1024).toFixed(1)} KB)
            </span>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={async () => {
                await clearAllStudioData();
                setUtterances([]);
                setCards([]);
                setStorageInfo({ audioBytes: 0, audioCount: 0 });
                flashNotice('All local studio data cleared.');
              }}
            >
              Clear all local data
            </button>
          </div>
        </section>
      )}

      <footer className="studio-mini-footer">
        <a href="/">Home</a>
        <a href="/privacy">Privacy</a>
        <a href="https://discord.gg/g299X7QjFk" target="_blank" rel="noopener noreferrer">Discord</a>
        <a href="https://buymeacoffee.com/tryomar" target="_blank" rel="noopener noreferrer">Even $1 helps keep SpeakTip free</a>
      </footer>
    </div>
  );
};
