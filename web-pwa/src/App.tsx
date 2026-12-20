import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { evaluateShadowing, type ShadowingResult } from '@engine/coach/shadowingScorer';
import { calculateSM2 } from '@engine/coach/srsAlgorithm';
import { splitIntoAtomicSentences } from '@engine/coach/sentenceSplitter';
import { analyzeUtterance, readGroqKey, writeGroqKey } from './coachEngine';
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
  CoachingTier,
  FlashcardRecord,
  RegisterMode,
  StudioSettings,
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
  const [groqKey, setGroqKey] = useState<string>(() => readGroqKey());
  const [utterances, setUtterances] = useState<UtteranceRecord[]>([]);
  const [cards, setCards] = useState<FlashcardRecord[]>([]);
  const [storageInfo, setStorageInfo] = useState({ audioBytes: 0, audioCount: 0 });
  const [online, setOnline] = useState(() => navigator.onLine);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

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
      const localTheme = localStorage.getItem('st-theme');
      const resolvedTheme = localTheme === 'dark' || localTheme === 'light' ? localTheme : s.theme;
      document.documentElement.dataset.theme = resolvedTheme;
      setSettings({ ...s, theme: resolvedTheme });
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
    const syncVoices = () => {
      const list = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('en'));
      setVoices(list);
    };
    syncVoices();
    window.speechSynthesis.onvoiceschanged = syncVoices;
  }, []);

  const persistSettings = useCallback(async (patch: Partial<StudioSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (patch.theme) {
        document.documentElement.dataset.theme = patch.theme;
        try { localStorage.setItem('st-theme', patch.theme); } catch { /* noop */ }
      }
      saveSettings(next).catch(() => {});
      return next;
    });
  }, []);

  const speakText = useCallback((text: string) => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const chosen = voices.find((v) => v.name === settings.voiceName);
    if (chosen) u.voice = chosen;
    u.lang = chosen?.lang || 'en-US';
    u.rate = 0.96;
    window.speechSynthesis.speak(u);
  }, [voices, settings.voiceName]);

  const evaluateText = useCallback(async (raw: string, audioBlob?: Blob | null) => {
    const parts = splitIntoAtomicSentences(raw, 22);
    const list = parts.length ? parts : [raw.trim()];
    setBusy(true);
    try {
      for (const sentence of list) {
        if (!sentence.trim()) continue;
        const result = await analyzeUtterance(sentence, settings, groqKey);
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
  }, [settings, groqKey]);

  const stopMainMic = useCallback(() => {
    keepListeningRef.current = false;
    setListening(false);
    setInterim('');
    try { recRef.current?.stop(); } catch { /* noop */ }
    try {
      if (mediaRef.current && mediaRef.current.state !== 'inactive') {
        mediaRef.current.stop();
      }
    } catch { /* noop */ }
  }, []);

  const startMainMic = useCallback(async () => {
    const Ctor = getSpeechRecCtor();
    if (!Ctor) {
      setMicNote('Live browser speech recognition is available in Chrome and Edge. You can type or paste any sentence below offline.');
      return;
    }
    setMicNote('');
    keepListeningRef.current = true;
    setListening(true);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : undefined });
      chunksRef.current = [];
      mr.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      mr.start(1000);
      mediaRef.current = mr;
    } catch {
      setMicNote('Microphone access denied or unavailable. Type or paste sentences below instead.');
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
        setMicNote('Offline mode: browser live captions need internet. Type or paste any sentence below for instant 100% offline coaching.');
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
    if (!Ctor) {
      flashNotice('Shadow mic requires Chrome or Edge. Use Hear it spoken to practice.');
      return;
    }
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
    rec.onerror = () => {
      setShadowTargetId(null);
      flashNotice('Could not capture shadowing take. Check mic or connection.');
    };
    rec.onend = () => setShadowTargetId(null);
    rec.start();
  }, [stopMainMic]);

  const playOwnAudio = useCallback(async (id: string) => {
    const blob = await getAudioBlob(id);
    if (!blob) { flashNotice('No local recording saved for this item.'); return; }
    const url = URL.createObjectURL(blob);
    const a = new Audio(url);
    a.onended = () => URL.revokeObjectURL(url);
    a.play().catch(() => {});
  }, []);

  const addFlashcard = useCallback(async (u: UtteranceRecord) => {
    if (cards.some((c) => c.utteranceId === u.id)) {
      flashNotice('Already saved in Flashcards.');
      return;
    }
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
            ['cards', `Flashcards (${dueCards.length})`],
            ['settings', 'Settings'],
          ] as Array<[TabKey, string]>).map(([k, label]) => (
            <button key={k} type="button" className={`tab-btn ${tab === k ? 'is-active' : ''}`} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </nav>

        <div className="bar-right">
          <span className="pill-status" title="All data stays on this device">
            <span className={`lamp ${listening ? 'lamp-rec' : ''}`} />
            {listening ? 'On Air' : online ? 'Offline Ready' : 'Offline Mode'}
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

      {notice && (
        <div className="tip-line" style={{ marginBottom: 16 }} role="status">{notice}</div>
      )}

      {tab === 'practice' && (
        <>
          <section className="panel">
            <div className="panel-head">
              <div>
                <h1>Practice Studio</h1>
                <p className="muted" style={{ margin: '4px 0 0' }}>
                  Speak aloud or type any English sentence. Coaching runs {settings.coachingTier === 'offline' ? '100% offline in your browser' : `via ${settings.coachingTier}`}.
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
                    ['native', 'Natural Native'],
                  ] as Array<[RegisterMode, string]>).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      className={settings.register === k ? 'is-active' : ''}
                      onClick={() => persistSettings({ register: k })}
                    >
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
                  Try: "{s}"
                </button>
              ))}
            </div>
          </section>

          {utterances.length === 0 ? (
            <section className="panel" style={{ textAlign: 'center', padding: '44px 24px' }}>
              <h2 className="serif" style={{ margin: '0 0 8px' }}>Your studio desk is ready.</h2>
              <p className="muted" style={{ margin: 0 }}>Click a sample sentence above, type your own, or press Start Microphone to begin.</p>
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
                  {!u.isAccurate && (
                    <div className="fluent-box">
                      {u.nativeUpgrade || u.correctedText}
                    </div>
                  )}
                  <div className="tip-line">{u.tip}</div>
                  <div className="card-actions">
                    <button type="button" className="btn btn-paper btn-sm" onClick={() => speakText(u.nativeUpgrade || u.correctedText)}>
                      Hear it spoken
                    </button>
                    <button type="button" className="btn btn-paper btn-sm" onClick={() => runShadow(u)}>
                      {shadowTargetId === u.id ? 'Listening...' : 'Shadow it'}
                    </button>
                    {u.hasAudio && (
                      <button type="button" className="btn btn-paper btn-sm" onClick={() => playOwnAudio(u.id)}>
                        Play my voice
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => addFlashcard(u)}>
                      Save card
                    </button>
                  </div>

                  {sr && (
                    <div className="shadow-result">
                      <strong className="mono" style={{ color: sr.isPassed ? 'var(--coach-fluent-ink)' : 'var(--coach-upgrade-ink)' }}>
                        Shadowing Match: {sr.accuracyPercent}% {sr.isPassed ? '(Passed)' : '(Try again)'}
                      </strong>
                      <div className="word-list">
                        {sr.tokens.map((t, i) => (
                          <span key={i} className={t.status === 'correct' ? 'w-ok' : t.status === 'wrong' ? 'w-bad' : 'w-miss'}>
                            {t.word}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </>
      )}

      {tab === 'journal' && (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Speaking Journal</h2>
              <p className="muted" style={{ margin: '4px 0 0' }}>Saved privately on this device. Export anytime.</p>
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
            <input
              className="search-input"
              type="search"
              placeholder="Search your journal..."
              value={journalQuery}
              onChange={(e) => setJournalQuery(e.target.value)}
            />
            <div className="dial">
              {([
                ['all', 'All'],
                ['fix', 'Tips'],
                ['ok', 'Fluent'],
              ] as const).map(([k, l]) => (
                <button key={k} type="button" className={journalFilter === k ? 'is-active' : ''} onClick={() => setJournalFilter(k)}>
                  {l}
                </button>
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
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Daily Review Cards</h2>
              <p className="muted" style={{ margin: '4px 0 0' }}>{dueCards.length} due now &middot; {cards.length} total saved.</p>
            </div>
          </div>

          {!activeCard ? (
            <div className="flashcard-stage" style={{ cursor: 'default' }}>
              <h3>All caught up!</h3>
              <p className="muted" style={{ margin: 0 }}>Click "Save card" on any sentence in Practice Studio to add more review cards.</p>
            </div>
          ) : (
            <>
              <div
                className="flashcard-stage"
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
            </>
          )}
        </section>
      )}

      {tab === 'settings' && (
        <section className="panel">
          <div className="panel-head">
            <h2>Studio Settings</h2>
          </div>

          <div className="field">
            <label htmlFor="tierSelect">Coaching engine</label>
            <select
              id="tierSelect"
              value={settings.coachingTier}
              onChange={(e) => persistSettings({ coachingTier: e.target.value as CoachingTier })}
            >
              <option value="offline">Built-in Offline Coach (Free, Zero Key, Instant)</option>
              <option value="ollama">Local Ollama (Private PC AI at localhost:11434)</option>
              <option value="groq">Your Own Groq API Key (Fast Cloud, Stored Locally)</option>
            </select>
          </div>

          {settings.coachingTier === 'ollama' && (
            <>
              <div className="field">
                <label htmlFor="ollamaUrl">Ollama URL</label>
                <input id="ollamaUrl" type="text" value={settings.ollamaUrl} onChange={(e) => persistSettings({ ollamaUrl: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="ollamaModel">Model name</label>
                <input id="ollamaModel" type="text" value={settings.ollamaModel} onChange={(e) => persistSettings({ ollamaModel: e.target.value })} />
              </div>
              <div className="tip-line">
                If your browser blocks localhost calls, run Ollama with: <code className="mono">OLLAMA_ORIGINS=&quot;https://speaktip.vercel.app&quot; ollama serve</code>
              </div>
            </>
          )}

          {settings.coachingTier === 'groq' && (
            <>
              <div className="field">
                <label htmlFor="groqKey">Groq API key (never sent to SpeakTip servers)</label>
                <input
                  id="groqKey"
                  type="password"
                  placeholder="gsk_..."
                  value={groqKey}
                  onChange={(e) => {
                    setGroqKey(e.target.value);
                    writeGroqKey(e.target.value, settings.saveGroqKeyToSessionOnly);
                  }}
                />
              </div>
              <div className="field">
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
                  <input
                    type="checkbox"
                    checked={settings.saveGroqKeyToSessionOnly}
                    onChange={(e) => {
                      persistSettings({ saveGroqKeyToSessionOnly: e.target.checked });
                      writeGroqKey(groqKey, e.target.checked);
                    }}
                  />
                  Keep key for this browser tab only (safer on shared computers)
                </label>
              </div>
              <button
                type="button"
                className="btn btn-paper btn-sm"
                style={{ marginBottom: 16 }}
                onClick={() => {
                  setGroqKey('');
                  writeGroqKey('', false);
                  flashNotice('Groq key cleared from browser storage.');
                }}
              >
                Clear saved key
              </button>
            </>
          )}

          <div className="field">
            <label htmlFor="voiceSel">Coach voice</label>
            <select id="voiceSel" value={settings.voiceName} onChange={(e) => persistSettings({ voiceName: e.target.value })}>
              <option value="">System default English voice</option>
              {voices.map((v) => (
                <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Restore JSON backup</label>
            <input
              type="file"
              accept="application/json"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const text = await file.text();
                const res = await importBackupJson(text);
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
    </div>
  );
};
