import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Headphones,
  Layers,
  Loader2,
  Mic,
  Moon,
  MoreHorizontal,
  Plug,
  RotateCcw,
  RotateCw,
  Settings as SettingsIcon,
  Square,
  Sun,
  ThumbsUp,
  Trash2,
  Undo2,
  Volume2,
} from 'lucide-react';
import { evaluateShadowing, type ShadowingResult } from '@engine/coach/shadowingScorer';
import { calculateSM2 } from '@engine/coach/srsAlgorithm';
import { splitIntoAtomicSentences } from '@engine/coach/sentenceSplitter';
import { runCoachWithFallback, testAIConnection, type ConnectionTestResult } from './providers/aiProvider';
import {
  rankBrowserVoices,
  registerPlaybackStopListener,
  speakWithFallback,
  stopSpeaking,
  testTTSVoice,
  type VoiceOption,
} from './providers/ttsProvider';
import { AI_MODEL_OPTIONS, AI_PROVIDER_META, TTS_PROVIDER_META, TTS_VOICE_PRESETS } from './providers/catalog';
import { clearProviderKeys, loadProviderKeys, saveProviderKeys, type KeyScope } from './providers/keyStore';
import { KeyPoolField } from './components/KeyPoolField';
import { VoicePicker } from './components/VoicePicker';
import { AiSetupCard } from './components/AiSetupCard';
import { buildWordDiff } from './wordDiff';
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

const DISMISS_SETUP_KEY = 'speaktip.aiSetupDismissed.v1';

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

const TONE_LABELS: Record<RegisterMode, string> = {
  casual: 'Casual',
  workplace: 'Workplace',
  native: 'Natural',
};

const QUICK_SAMPLES = [
  'I am working here since three years.',
  'We need to discuss about the launch.',
];

export const App: React.FC = () => {
  const [tab, setTab] = useState<TabKey>('practice');
  const [settings, setSettings] = useState<StudioSettings>(DEFAULT_SETTINGS);
  const [aiKeys, setAiKeys] = useState<string[]>([]);
  const [ttsKeys, setTtsKeys] = useState<string[]>([]);
  const [aiTest, setAiTest] = useState<ConnectionTestResult | null>(null);
  const [aiTesting, setAiTesting] = useState(false);
  const [ttsTest, setTtsTest] = useState<ConnectionTestResult | null>(null);
  const [utterances, setUtterances] = useState<UtteranceRecord[]>([]);
  const [cards, setCards] = useState<FlashcardRecord[]>([]);
  const [storageInfo, setStorageInfo] = useState({ audioBytes: 0, audioCount: 0 });
  const [online, setOnline] = useState(() => navigator.onLine);
  const [browserVoices, setBrowserVoices] = useState<VoiceOption[]>([]);
  const [voicesLoaded, setVoicesLoaded] = useState(false);

  const [setupDismissed, setSetupDismissed] = useState(() => {
    try { return localStorage.getItem(DISMISS_SETUP_KEY) === '1'; } catch { return false; }
  });
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [showAiAdvanced, setShowAiAdvanced] = useState(false);
  const [showTtsAdvanced, setShowTtsAdvanced] = useState(false);
  const [customModelMode, setCustomModelMode] = useState(false);

  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [micNote, setMicNote] = useState('');

  const [toneMenuOpen, setToneMenuOpen] = useState(false);
  const [openCardMenuId, setOpenCardMenuId] = useState<string | null>(null);

  const [playingId, setPlayingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [shadowTargetId, setShadowTargetId] = useState<string | null>(null);
  const [shadowResults, setShadowResults] = useState<Record<string, ShadowingResult>>({});
  const [journalQuery, setJournalQuery] = useState('');
  const [journalFilter, setJournalFilter] = useState<'all' | 'fix' | 'ok'>('all');
  const [flippedCardId, setFlippedCardId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [undoItem, setUndoItem] = useState<{ rec: UtteranceRecord; timerId: number } | null>(null);

  const recRef = useRef<SpeechRecLike | null>(null);
  const shadowRecRef = useRef<SpeechRecLike | null>(null);
  const mediaRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const keepListeningRef = useRef(false);
  const ownAudioRef = useRef<HTMLAudioElement | null>(null);
  const ownAudioUrlRef = useRef<string | null>(null);
  const voiceSectionRef = useRef<HTMLDivElement | null>(null);
  const toneWrapRef = useRef<HTMLDivElement | null>(null);

  const flashNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((cur) => (cur === msg ? '' : cur)), 2800);
  }, []);

  const stopMainMic = useCallback(() => {
    keepListeningRef.current = false;
    setListening(false);
    setInterim('');
    try { recRef.current?.stop(); } catch { /* noop */ }
    recRef.current = null;
    try {
      if (mediaRef.current && mediaRef.current.state !== 'inactive') mediaRef.current.stop();
    } catch { /* noop */ }
    mediaRef.current = null;
  }, []);

  const stopShadowMic = useCallback(() => {
    try { shadowRecRef.current?.stop(); } catch { /* noop */ }
    shadowRecRef.current = null;
    setShadowTargetId(null);
  }, []);

  const stopOwnAudio = useCallback(() => {
    if (ownAudioRef.current) {
      try {
        ownAudioRef.current.pause();
        ownAudioRef.current.currentTime = 0;
      } catch { /* noop */ }
      ownAudioRef.current = null;
    }
    if (ownAudioUrlRef.current) {
      URL.revokeObjectURL(ownAudioUrlRef.current);
      ownAudioUrlRef.current = null;
    }
  }, []);

  const stopAllMedia = useCallback(() => {
    stopMainMic();
    stopShadowMic();
    stopOwnAudio();
    stopSpeaking();
    setPlayingId(null);
  }, [stopMainMic, stopShadowMic, stopOwnAudio]);

  // Close menus on Escape or click outside
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setToneMenuOpen(false);
        setOpenCardMenuId(null);
      }
    };
    const onClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (toneMenuOpen && toneWrapRef.current && !toneWrapRef.current.contains(target)) {
        setToneMenuOpen(false);
      }
      if (openCardMenuId) {
        const el = document.querySelector(`[data-card-menu="${openCardMenuId}"]`);
        if (el && !el.contains(target)) setOpenCardMenuId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [toneMenuOpen, openCardMenuId]);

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
      const rawProvider = s?.aiProvider;
      const migratedProvider: AIProviderId = !rawProvider || rawProvider === 'offline' ? 'groq' : rawProvider;
      const merged = { ...DEFAULT_SETTINGS, ...s, aiProvider: migratedProvider, theme: resolvedTheme };
      setSettings(merged);
      setAiKeys(loadProviderKeys(`ai.${merged.aiProvider}`).keys);
      setTtsKeys(loadProviderKeys(`tts.${merged.ttsProvider}`).keys);
      setUtterances(u);
      setCards(c);
      setStorageInfo(st);
    })();
    return () => {
      stopAllMedia();
    };
  }, [stopAllMedia]);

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
    if (!('speechSynthesis' in window)) {
      setVoicesLoaded(true);
      return;
    }
    const syncVoices = () => {
      const raw = window.speechSynthesis.getVoices();
      const ranked = rankBrowserVoices(raw);
      setBrowserVoices(ranked);
      if (raw.length > 0) setVoicesLoaded(true);
    };
    syncVoices();
    window.speechSynthesis.addEventListener('voiceschanged', syncVoices);
    const fallbackTimer = window.setTimeout(() => setVoicesLoaded(true), 1200);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', syncVoices);
      window.clearTimeout(fallbackTimer);
    };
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

  const hasAiConfigured = useMemo(() => {
    if (settings.aiProvider === 'offline') return false;
    if (settings.aiProvider === 'ollama') return true;
    return aiKeys.length > 0;
  }, [settings.aiProvider, aiKeys.length]);

  const voiceShortName = useMemo(() => {
    if (settings.ttsProvider === 'browser') {
      const chosen = browserVoices.find((v) => v.id === settings.ttsVoiceId) || browserVoices[0];
      return chosen ? chosen.displayName : 'Browser';
    }
    const presets = TTS_VOICE_PRESETS[settings.ttsProvider] || [];
    const preset = presets.find((p) => p.id === settings.ttsVoiceId) || presets[0];
    return preset ? preset.name : TTS_PROVIDER_META[settings.ttsProvider]?.label || 'Voice';
  }, [settings.ttsProvider, settings.ttsVoiceId, browserVoices]);

  const jumpToVoiceSettings = useCallback(() => {
    setToneMenuOpen(false);
    setTab('settings');
    window.setTimeout(() => {
      voiceSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  }, []);

  const speakText = useCallback(async (text: string, id: string, overrideVoiceId?: string) => {
    if (playingId === id) {
      stopAllMedia();
      return;
    }
    stopAllMedia();
    setPlayingId(id);
    registerPlaybackStopListener(() => setPlayingId((cur) => (cur === id ? null : cur)));
    const res = await speakWithFallback(text, {
      provider: overrideVoiceId !== undefined ? 'browser' : settings.ttsProvider,
      apiKeys: ttsKeys,
      baseUrl: settings.ttsBaseUrl,
      voiceId: overrideVoiceId !== undefined ? overrideVoiceId : settings.ttsVoiceId,
      rate: settings.ttsRate,
    });
    setPlayingId((cur) => (cur === id ? null : cur));
    if (res.usedFallback && !res.cancelled && overrideVoiceId === undefined && settings.ttsProvider !== 'browser') {
      flashNotice('Voice provider unavailable. Played with your browser voice.');
    }
  }, [playingId, settings, ttsKeys, stopAllMedia, flashNotice]);

  const evaluateText = useCallback(async (raw: string, audioBlob?: Blob | null) => {
    if (!hasAiConfigured) {
      setSetupDismissed(false);
      setAiDrawerOpen(true);
      flashNotice('Add a free Groq or Gemini key to check sentences.');
      return;
    }
    const parts = splitIntoAtomicSentences(raw, 22);
    const list = parts.length ? parts : [raw.trim()];
    setBusy(true);
    try {
      for (const sentence of list) {
        if (!sentence.trim()) continue;
        const result = await runCoachWithFallback(sentence, {
          provider: settings.aiProvider,
          apiKeys: aiKeys,
          baseUrl: settings.aiProvider === 'ollama' ? settings.ollamaUrl : settings.aiBaseUrl,
          model: settings.aiModel || undefined,
          register: settings.register,
        });
        if (result.tierUsed === 'offline') {
          flashNotice('Could not reach your AI provider. Check your key or connection.');
          continue;
        }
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
  }, [hasAiConfigured, settings, aiKeys, flashNotice]);

  const startMainMic = useCallback(async () => {
    const Ctor = getSpeechRecCtor();
    if (!Ctor) {
      setMicNote('Speech input works best in Microsoft Edge or Chrome.');
      return;
    }
    stopAllMedia();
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
      setMicNote('Microphone access denied. Type a sentence instead.');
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
        setMicNote('Offline: live captions need internet. Type below instead.');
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
  }, [evaluateText, stopMainMic, stopAllMedia]);

  const runShadow = useCallback((u: UtteranceRecord) => {
    if (shadowTargetId === u.id) {
      stopShadowMic();
      return;
    }
    const Ctor = getSpeechRecCtor();
    if (!Ctor) { flashNotice('Shadow mic works best in Edge or Chrome.'); return; }
    stopAllMedia();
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
      shadowRecRef.current = null;
    };
    rec.onerror = () => {
      setShadowTargetId(null);
      shadowRecRef.current = null;
      flashNotice('Could not hear that take. Check mic access.');
    };
    rec.onend = () => {
      setShadowTargetId(null);
      shadowRecRef.current = null;
    };
    shadowRecRef.current = rec;
    try { rec.start(); } catch { stopShadowMic(); }
  }, [shadowTargetId, stopAllMedia, stopShadowMic, flashNotice]);

  const playOwnAudio = useCallback(async (id: string) => {
    const playKey = `own-${id}`;
    if (playingId === playKey) {
      stopAllMedia();
      return;
    }
    stopAllMedia();
    const blob = await getAudioBlob(id);
    if (!blob) { flashNotice('No local recording saved.'); return; }
    const url = URL.createObjectURL(blob);
    ownAudioUrlRef.current = url;
    const a = new Audio(url);
    ownAudioRef.current = a;
    setPlayingId(playKey);
    const cleanup = () => {
      setPlayingId((cur) => (cur === playKey ? null : cur));
      stopOwnAudio();
    };
    a.onended = cleanup;
    a.onerror = cleanup;
    a.play().catch(cleanup);
  }, [playingId, stopAllMedia, stopOwnAudio, flashNotice]);

  const copySentence = useCallback(async (id: string, text: string) => {
    setOpenCardMenuId(null);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      flashNotice('Copied phrasing.');
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      flashNotice('Could not copy text.');
    }
  }, [flashNotice]);

  const removeWithUndo = useCallback(async (u: UtteranceRecord) => {
    setOpenCardMenuId(null);
    if (undoItem) {
      window.clearTimeout(undoItem.timerId);
    }
    setUtterances((prev) => prev.filter((x) => x.id !== u.id));
    const timerId = window.setTimeout(async () => {
      await deleteUtterance(u.id);
      setStorageInfo(await getStorageStats());
      setUndoItem((cur) => (cur?.rec.id === u.id ? null : cur));
    }, 4200);
    setUndoItem({ rec: u, timerId });
  }, [undoItem]);

  const handleUndoDelete = useCallback(() => {
    if (!undoItem) return;
    window.clearTimeout(undoItem.timerId);
    const restored = undoItem.rec;
    setUtterances((prev) => [restored, ...prev].sort((a, b) => b.createdAt - a.createdAt));
    setUndoItem(null);
  }, [undoItem]);

  const savedCardIds = useMemo(() => new Set(cards.map((c) => c.utteranceId)), [cards]);

  const addFlashcard = useCallback(async (u: UtteranceRecord) => {
    if (savedCardIds.has(u.id)) { flashNotice('Already saved in Cards.'); return; }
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
    flashNotice('Saved to Cards.');
  }, [savedCardIds, flashNotice]);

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

  const hasDraft = draft.trim().length > 0;
  const submitDraft = () => {
    if (!hasDraft || busy) return;
    const text = draft;
    setDraft('');
    evaluateText(text);
  };

  const renderBadgeClass = (u: UtteranceRecord) => {
    if (!u.isAccurate) return 'badge-fix';
    if (u.tierUsed === 'offline' && u.category === 'Basic Check') return 'badge-neutral';
    return 'badge-ok';
  };

  const renderTypographicDiff = (u: UtteranceRecord) => {
    const targetText = u.nativeUpgrade || u.correctedText;
    if (u.isAccurate) {
      return <p className="diff-original-clean">{u.rawText}</p>;
    }
    const { origTokens, corrTokens } = buildWordDiff(u.rawText, targetText);
    return (
      <div className="typo-diff">
        <p className="diff-line-orig">
          {origTokens.map((t, idx) => (
            <span key={idx} className={t.changed ? 'tok-del' : undefined}>
              {t.text}{' '}
            </span>
          ))}
        </p>
        <p className="diff-line-corr">
          {corrTokens.map((t, idx) => (
            <span key={idx} className={t.changed ? 'tok-add' : undefined}>
              {t.text}{' '}
            </span>
          ))}
        </p>
      </div>
    );
  };

  return (
    <div className="app-shell">
      <header className="studio-bar">
        <a className="brand-link" href="/">
          <img src="/assets/logo.svg" alt="SpeakTip" />
          <span>SpeakTip</span>
        </a>

        <nav className="tabs" aria-label="Studio views">
          {([
            ['practice', 'Practice', Mic, 0],
            ['journal', 'Journal', BookOpen, utterances.length],
            ['cards', 'Cards', Layers, dueCards.length],
            ['settings', 'Settings', SettingsIcon, 0],
          ] as Array<[TabKey, string, React.FC<{ size?: number; strokeWidth?: number }>, number]>).map(([k, label, Icon, count]) => {
            const showBrassDot = k === 'settings' && !hasAiConfigured && setupDismissed;
            return (
              <button key={k} type="button" className={`tab-btn ${tab === k ? 'is-active' : ''}`} onClick={() => setTab(k)}>
                <Icon size={14} strokeWidth={1.85} />
                <span>{label}</span>
                {count > 0 && <span className="tab-count mono">{count}</span>}
                {showBrassDot && <span className="tab-dot-brass" aria-label="AI key not configured" />}
              </button>
            );
          })}
        </nav>

        <div className="bar-right">
          {!online && (
            <span className="offline-pill" title="Offline mode">Offline</span>
          )}
          <button
            type="button"
            className="icon-btn icon-btn-bordered"
            aria-label={settings.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={settings.theme === 'dark' ? 'Light mode' : 'Dark mode'}
            onClick={() => persistSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}
          >
            {settings.theme === 'dark' ? <Sun size={16} strokeWidth={1.85} /> : <Moon size={16} strokeWidth={1.85} />}
          </button>
        </div>
      </header>

      {(notice || undoItem) && (
        <div className="toast-bar" role="status">
          <span>{undoItem ? 'Entry deleted.' : notice}</span>
          {undoItem && (
            <button type="button" className="toast-undo" onClick={handleUndoDelete}>
              <Undo2 size={13} strokeWidth={2} />
              <span>Undo</span>
            </button>
          )}
        </div>
      )}

      {tab === 'practice' && (
        <div className="view-enter">
          {!hasAiConfigured && !setupDismissed && (
            <AiSetupCard
              register={settings.register}
              sessionOnly={settings.aiSessionOnly}
              expanded={aiDrawerOpen}
              onExpandedChange={setAiDrawerOpen}
              onConnected={(provider, savedKeys) => {
                persistSettings({ aiProvider: provider });
                setAiKeys(savedKeys);
                flashNotice(`Connected ${AI_PROVIDER_META[provider]?.label || provider}.`);
              }}
              onOpenSettings={() => setTab('settings')}
              onDismiss={() => {
                setAiDrawerOpen(false);
                setSetupDismissed(true);
                try { localStorage.setItem(DISMISS_SETUP_KEY, '1'); } catch { /* noop */ }
              }}
            />
          )}

          {/* Unified Calm Composer */}
          <section className={`calm-composer ${listening ? 'is-listening' : ''}`} aria-label="Practice input">
            <textarea
              placeholder="Speak a sentence, or type here..."
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && hasDraft) {
                  e.preventDefault();
                  submitDraft();
                }
              }}
            />

            {listening && (
              <div className="composer-listening">
                <span className="lamp lamp-rec" aria-hidden="true" />
                <span>{interim || 'Listening... speak naturally.'}</span>
              </div>
            )}

            <div className="composer-toolbar">
              <div className="tone-menu-wrap" ref={toneWrapRef}>
                <button
                  type="button"
                  className="tone-trigger"
                  aria-haspopup="menu"
                  aria-expanded={toneMenuOpen}
                  onClick={() => setToneMenuOpen((v) => !v)}
                >
                  <span>{TONE_LABELS[settings.register]}</span>
                  <ChevronDown size={13} strokeWidth={2} />
                </button>
                {toneMenuOpen && (
                  <div className="popover-menu" role="menu">
                    {(['casual', 'workplace', 'native'] as RegisterMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        role="menuitem"
                        className={`popover-item ${settings.register === mode ? 'is-active' : ''}`}
                        onClick={() => {
                          persistSettings({ register: mode });
                          setToneMenuOpen(false);
                        }}
                      >
                        <span>{TONE_LABELS[mode]}</span>
                        {settings.register === mode && <Check size={13} strokeWidth={2.3} />}
                      </button>
                    ))}
                    <div className="popover-sep" />
                    <button
                      type="button"
                      role="menuitem"
                      className="popover-item popover-item-muted"
                      onClick={jumpToVoiceSettings}
                    >
                      <span>Voice: {voiceShortName}</span>
                      <ChevronDown size={12} style={{ transform: 'rotate(-90deg)' }} />
                    </button>
                  </div>
                )}
              </div>

              <div className="composer-right-actions">
                <button
                  type="button"
                  className={`btn btn-sm ${
                    listening
                      ? 'btn-danger'
                      : hasDraft
                        ? 'btn-paper'
                        : 'btn-signal'
                  }`}
                  onClick={listening ? stopMainMic : startMainMic}
                  aria-label={listening ? 'Stop recording' : 'Speak'}
                  title={listening ? 'Stop' : 'Speak'}
                >
                  {listening ? (
                    <>
                      <Square size={12} fill="currentColor" strokeWidth={0} />
                      <span>Stop</span>
                    </>
                  ) : (
                    <>
                      <Mic size={15} strokeWidth={2} />
                      {!hasDraft && <span>Speak</span>}
                    </>
                  )}
                </button>

                <button
                  type="button"
                  className={`btn btn-sm ${hasDraft ? 'btn-signal' : 'btn-paper'}`}
                  disabled={!hasDraft || busy}
                  onClick={submitDraft}
                >
                  {busy ? (
                    <Loader2 size={14} className="spin" />
                  ) : (
                    <ArrowUpRight size={15} strokeWidth={2.2} />
                  )}
                  <span>{busy ? 'Checking...' : 'Check'}</span>
                </button>
              </div>
            </div>

            {micNote && <div className="composer-note">{micNote}</div>}
          </section>

          {utterances.length === 0 ? (
            <div className="empty-samples">
              <span className="muted" style={{ fontSize: 13 }}>Try an example:</span>
              {QUICK_SAMPLES.map((s) => (
                <button key={s} type="button" className="chip" onClick={() => evaluateText(s)}>
                  {s}
                </button>
              ))}
            </div>
          ) : (
            <div className="cards-stack">
              {utterances.slice(0, 12).map((u) => {
                const sr = shadowResults[u.id];
                const isPlaying = playingId === `tts-${u.id}`;
                const isOwnPlaying = playingId === `own-${u.id}`;
                const isSaved = savedCardIds.has(u.id);
                const isCopied = copiedId === u.id;
                const isShadowing = shadowTargetId === u.id;
                const menuOpen = openCardMenuId === u.id;
                const targetText = u.nativeUpgrade || u.correctedText;

                return (
                  <article className="calm-card" key={u.id}>
                    <div className="calm-card-head">
                      <span className={`badge ${renderBadgeClass(u)}`}>{u.category}</span>
                    </div>

                    {renderTypographicDiff(u)}

                    <p className="calm-tip">{u.tip}</p>

                    <div className="calm-actions">
                      <div className="card-actions-primary">
                        <button
                          type="button"
                          className={`btn btn-sm ${isPlaying ? 'btn-active-play' : 'btn-paper'}`}
                          title={`Listen (${voiceShortName})`}
                          onClick={() => speakText(targetText, `tts-${u.id}`)}
                        >
                          {isPlaying ? (
                            <>
                              <span className="mini-eq" aria-hidden="true"><i /><i /><i /></span>
                              <Square size={11} fill="currentColor" strokeWidth={0} />
                              <span>Stop</span>
                            </>
                          ) : (
                            <>
                              <Volume2 size={14} strokeWidth={1.85} />
                              <span>Listen</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          className={`btn btn-sm ${isShadowing ? 'btn-danger' : 'btn-paper'}`}
                          onClick={() => runShadow(u)}
                        >
                          {isShadowing ? <Square size={11} fill="currentColor" strokeWidth={0} /> : <Mic size={14} strokeWidth={1.85} />}
                          <span>{isShadowing ? 'Stop' : 'Shadow'}</span>
                        </button>

                        {u.hasAudio && (
                          <button
                            type="button"
                            className={`btn btn-sm ${isOwnPlaying ? 'btn-active-play' : 'btn-paper'}`}
                            onClick={() => playOwnAudio(u.id)}
                          >
                            {isOwnPlaying ? <Square size={11} fill="currentColor" strokeWidth={0} /> : <Headphones size={14} strokeWidth={1.85} />}
                            <span>My Take</span>
                          </button>
                        )}
                      </div>

                      <div className="card-actions-util">
                        <button
                          type="button"
                          className={`icon-btn ${isSaved ? 'icon-btn-saved' : ''}`}
                          aria-label={isSaved ? 'Saved to cards' : 'Save to cards'}
                          title={isSaved ? 'Saved' : 'Save to cards'}
                          onClick={() => addFlashcard(u)}
                        >
                          {isSaved ? <BookmarkCheck size={16} strokeWidth={2} /> : <Bookmark size={16} strokeWidth={1.8} />}
                        </button>

                        <div className="card-menu-wrap" data-card-menu={u.id}>
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label="More actions"
                            aria-haspopup="menu"
                            aria-expanded={menuOpen}
                            title="More"
                            onClick={() => setOpenCardMenuId(menuOpen ? null : u.id)}
                          >
                            <MoreHorizontal size={16} strokeWidth={2} />
                          </button>
                          {menuOpen && (
                            <div className="popover-menu popover-menu-right" role="menu">
                              <button
                                type="button"
                                role="menuitem"
                                className="popover-item"
                                onClick={() => copySentence(u.id, targetText)}
                              >
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                                  {isCopied ? <Check size={13} strokeWidth={2.2} /> : <Copy size={13} strokeWidth={1.85} />}
                                  <span>{isCopied ? 'Copied' : 'Copy'}</span>
                                </span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                className="popover-item popover-item-danger"
                                onClick={() => removeWithUndo(u)}
                              >
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                                  <Trash2 size={13} strokeWidth={1.85} />
                                  <span>Delete</span>
                                </span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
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
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'journal' && (
        <section className="panel view-enter">
          <div className="panel-head">
            <div>
              <h2>Journal</h2>
              <p className="muted" style={{ margin: '4px 0 0' }}>Saved locally. Keys are excluded from backups.</p>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button
                type="button"
                className="btn btn-paper btn-sm"
                onClick={() => downloadFile(`speaktip-journal-${new Date().toISOString().slice(0, 10)}.md`, exportJournalMarkdown(utterances), 'text/markdown')}
              >
                <FileText size={14} strokeWidth={1.85} />
                <span>Markdown</span>
              </button>
              <button
                type="button"
                className="btn btn-paper btn-sm"
                onClick={() => downloadFile(`speaktip-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ utterances, flashcards: cards }, null, 2), 'application/json')}
              >
                <Download size={14} strokeWidth={1.85} />
                <span>Backup</span>
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 18 }}>
            <input className="search-input" type="search" placeholder="Search..." value={journalQuery} onChange={(e) => setJournalQuery(e.target.value)} />
            <div className="dial">
              {([['all', 'All'], ['fix', 'Tips'], ['ok', 'Checked']] as const).map(([k, l]) => (
                <button key={k} type="button" className={journalFilter === k ? 'is-active' : ''} onClick={() => setJournalFilter(k)}>{l}</button>
              ))}
            </div>
          </div>

          {filteredJournal.length === 0 ? (
            <p className="muted">No entries match your filter yet.</p>
          ) : (
            <div className="cards-stack">
              {filteredJournal.map((u) => (
                <article className="calm-card" key={u.id}>
                  <div className="calm-card-head">
                    <span className={`badge ${renderBadgeClass(u)}`}>{u.category}</span>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Delete entry"
                      title="Delete"
                      onClick={() => removeWithUndo(u)}
                    >
                      <Trash2 size={14} strokeWidth={1.8} />
                    </button>
                  </div>
                  {renderTypographicDiff(u)}
                  <p className="calm-tip">{u.tip}</p>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === 'cards' && (
        <section className="panel view-enter">
          <div className="panel-head">
            <div>
              <h2>Review Cards</h2>
              <p className="muted" style={{ margin: '4px 0 0' }}>{dueCards.length} due &middot; {cards.length} saved</p>
            </div>
          </div>

          {!activeCard ? (
            <div className="flashcard-stage" style={{ cursor: 'default' }}>
              <h3>All caught up.</h3>
              <p className="muted" style={{ margin: 0 }}>Bookmark any sentence in Practice to add cards.</p>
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
                <span className={`badge ${flippedCardId === activeCard.id ? 'badge-ok' : 'badge-up'}`} style={{ margin: '0 auto', gap: 6 }}>
                  <RotateCw size={12} strokeWidth={2} />
                  <span>{flippedCardId === activeCard.id ? 'Natural phrasing' : 'Tap to reveal'}</span>
                </span>
                <h3>{flippedCardId === activeCard.id ? activeCard.targetPhrase : activeCard.prompt}</h3>
                {flippedCardId === activeCard.id && <p className="muted" style={{ margin: 0 }}>{activeCard.tip}</p>}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 10, marginTop: 18 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${playingId === `card-${activeCard.id}` ? 'btn-active-play' : 'btn-paper'}`}
                  onClick={() => speakText(activeCard.targetPhrase, `card-${activeCard.id}`)}
                >
                  {playingId === `card-${activeCard.id}` ? <Square size={11} fill="currentColor" strokeWidth={0} /> : <Volume2 size={14} strokeWidth={1.85} />}
                  <span>{playingId === `card-${activeCard.id}` ? 'Stop' : 'Listen'}</span>
                </button>
                <button type="button" className="btn btn-danger btn-sm" onClick={() => gradeCard(activeCard, 1)}>
                  <RotateCcw size={14} strokeWidth={1.85} />
                  <span>Again</span>
                </button>
                <button type="button" className="btn btn-paper btn-sm" onClick={() => gradeCard(activeCard, 4)}>
                  <ThumbsUp size={14} strokeWidth={1.85} />
                  <span>Good</span>
                </button>
                <button type="button" className="btn btn-signal btn-sm" onClick={() => gradeCard(activeCard, 5)}>
                  <Check size={14} strokeWidth={2.2} />
                  <span>Easy</span>
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Remove card"
                  title="Remove card"
                  onClick={async () => {
                    await deleteFlashcard(activeCard.id);
                    setCards((p) => p.filter((c) => c.id !== activeCard.id));
                  }}
                >
                  <Trash2 size={15} strokeWidth={1.8} />
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {tab === 'settings' && (
        <section className="panel view-enter">
          <div className="panel-head">
            <h2>Settings</h2>
          </div>

          <div className="settings-group">
            <h3>Coaching Engine</h3>
            <div className="field">
              <label htmlFor="aiProvider">Provider</label>
              <select
                id="aiProvider"
                value={settings.aiProvider}
                onChange={(e) => {
                  const id = e.target.value as AIProviderId;
                  const defaultModel = AI_MODEL_OPTIONS[id]?.[0]?.id || '';
                  persistSettings({ aiProvider: id, aiModel: defaultModel });
                  setAiKeys(loadProviderKeys(`ai.${id}`).keys);
                  setCustomModelMode(false);
                  setAiTest(null);
                }}
              >
                <option value="groq">Groq (Free, Recommended)</option>
                <option value="gemini">Google Gemini (Free)</option>
                <option value="ollama">Ollama (Local)</option>
                <option value="openai-compatible">OpenAI-Compatible</option>
              </select>
            </div>

            {settings.aiProvider === 'ollama' ? (
              <div className="field">
                <div className="field-label-row">
                  <label htmlFor="ollamaUrl">Ollama URL</label>
                  <a className="get-key-btn" href={AI_PROVIDER_META.ollama!.keyUrl} target="_blank" rel="noopener noreferrer">
                    <span>{AI_PROVIDER_META.ollama!.keyButtonText}</span>
                    <ExternalLink size={12} strokeWidth={2} />
                  </a>
                </div>
                <input id="ollamaUrl" type="url" value={settings.ollamaUrl} onChange={(e) => persistSettings({ ollamaUrl: e.target.value })} />
              </div>
            ) : (
              <>
                {settings.aiProvider === 'openai-compatible' && (
                  <div className="field">
                    <label htmlFor="aiBase">Base URL</label>
                    <input id="aiBase" type="url" value={settings.aiBaseUrl} onChange={(e) => persistSettings({ aiBaseUrl: e.target.value })} />
                  </div>
                )}
                <KeyPoolField
                  inputId="aiKeyInput"
                  label="API Key"
                  meta={AI_PROVIDER_META[settings.aiProvider]}
                  keys={aiKeys}
                  sessionOnly={settings.aiSessionOnly}
                  hideScopeToggle
                  onChangeKeys={(nextKeys, scope: KeyScope) => {
                    const saved = saveProviderKeys(`ai.${settings.aiProvider}`, nextKeys, scope);
                    setAiKeys(saved);
                    setAiTest(null);
                  }}
                  onToggleSessionOnly={(checked) => {
                    persistSettings({ aiSessionOnly: checked });
                    saveProviderKeys(`ai.${settings.aiProvider}`, aiKeys, checked ? 'session' : 'local');
                  }}
                />
              </>
            )}

            <div className="test-row">
              <button
                type="button"
                className="btn btn-paper btn-sm"
                disabled={aiTesting}
                onClick={async () => {
                  setAiTest(null);
                  setAiTesting(true);
                  try {
                    const r = await testAIConnection({
                      provider: settings.aiProvider,
                      apiKeys: aiKeys,
                      baseUrl: settings.aiProvider === 'ollama' ? settings.ollamaUrl : settings.aiBaseUrl,
                      model: settings.aiModel || undefined,
                      register: settings.register,
                    });
                    setAiTest(r);
                  } finally {
                    setAiTesting(false);
                  }
                }}
              >
                {aiTesting ? <Loader2 size={14} className="spin" /> : <Plug size={14} strokeWidth={1.85} />}
                <span>{aiTesting ? 'Testing...' : 'Test Connection'}</span>
              </button>
              {settings.aiProvider !== 'ollama' && aiKeys.length > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    clearProviderKeys(`ai.${settings.aiProvider}`);
                    setAiKeys([]);
                    setAiTest(null);
                  }}
                >
                  <Trash2 size={14} strokeWidth={1.8} />
                  <span>{aiKeys.length > 1 ? 'Clear all keys' : 'Clear key'}</span>
                </button>
              )}
              {aiTest && <span className={aiTest.ok ? 'status-ok' : 'status-err'}>{aiTest.message}</span>}
            </div>

            <button
              type="button"
              className="advanced-toggle"
              onClick={() => setShowAiAdvanced((v) => !v)}
            >
              <span>Advanced</span>
              {showAiAdvanced ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>

            {showAiAdvanced && (
              <div className="advanced-box">
                <div className="field" style={{ marginBottom: 10 }}>
                  <label htmlFor="aiModelSelect">Model</label>
                  <select
                    id="aiModelSelect"
                    value={
                      customModelMode || (settings.aiModel && !(AI_MODEL_OPTIONS[settings.aiProvider] || []).some((m) => m.id === settings.aiModel))
                        ? '__custom__'
                        : settings.aiModel || AI_MODEL_OPTIONS[settings.aiProvider]?.[0]?.id || ''
                    }
                    onChange={(e) => {
                      if (e.target.value === '__custom__') {
                        setCustomModelMode(true);
                      } else {
                        setCustomModelMode(false);
                        persistSettings({ aiModel: e.target.value });
                      }
                    }}
                  >
                    {(AI_MODEL_OPTIONS[settings.aiProvider] || []).map((m) => (
                      <option key={m.id} value={m.id}>{m.label}</option>
                    ))}
                    <option value="__custom__">Custom model ID...</option>
                  </select>
                </div>

                {(customModelMode || (settings.aiModel && !(AI_MODEL_OPTIONS[settings.aiProvider] || []).some((m) => m.id === settings.aiModel))) && (
                  <div className="field" style={{ marginBottom: 10 }}>
                    <input
                      type="text"
                      placeholder="Enter custom model ID..."
                      value={settings.aiModel}
                      onChange={(e) => persistSettings({ aiModel: e.target.value })}
                    />
                  </div>
                )}

                {settings.aiProvider === 'ollama' ? (
                  <p className="calm-tip" style={{ margin: 0 }}>
                    Start Ollama with <code className="mono">OLLAMA_ORIGINS=&quot;https://speaktip.vercel.app&quot; ollama serve</code>.
                  </p>
                ) : (
                  <label className="check-row" style={{ fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={settings.aiSessionOnly}
                      onChange={(e) => {
                        persistSettings({ aiSessionOnly: e.target.checked });
                        saveProviderKeys(`ai.${settings.aiProvider}`, aiKeys, e.target.checked ? 'session' : 'local');
                      }}
                    />
                    <span>Keep keys in this tab only</span>
                  </label>
                )}
              </div>
            )}
          </div>

          <div className="settings-group" ref={voiceSectionRef}>
            <h3>Coach Voice</h3>
            <div className="field">
              <label htmlFor="ttsProvider">Voice Provider</label>
              <select
                id="ttsProvider"
                value={settings.ttsProvider}
                onChange={(e) => {
                  const id = e.target.value as TTSProviderId;
                  stopAllMedia();
                  persistSettings({ ttsProvider: id, ttsVoiceId: '' });
                  setTtsKeys(loadProviderKeys(`tts.${id}`).keys);
                  setTtsTest(null);
                }}
              >
                <option value="browser">Free Browser &amp; Edge Natural Voices</option>
                <option value="gemini-tts">Google Gemini Voice (Free Key)</option>
                <option value="google-cloud-tts">Google Cloud Voice (BYO Key)</option>
                <option value="elevenlabs">ElevenLabs (BYO Key)</option>
                <option value="openai-tts">OpenAI Voice (BYO Key)</option>
              </select>
            </div>

            <VoicePicker
              provider={settings.ttsProvider}
              voices={browserVoices}
              voicesLoaded={voicesLoaded}
              selectedVoiceId={settings.ttsVoiceId}
              previewingId={playingId?.startsWith('preview-') ? playingId.slice(8) : null}
              onSelectVoice={(voiceId) => persistSettings({ ttsVoiceId: voiceId })}
              onPreviewVoice={(voiceId) => {
                speakText('Hello! This is your SpeakTip coach voice.', `preview-${voiceId}`, voiceId);
              }}
              onStopPreview={stopAllMedia}
            />

            {settings.ttsProvider !== 'browser' && (
              <KeyPoolField
                inputId="ttsKeyInput"
                label="Voice API Key"
                meta={TTS_PROVIDER_META[settings.ttsProvider]}
                keys={ttsKeys}
                sessionOnly={settings.ttsSessionOnly}
                hideScopeToggle
                onChangeKeys={(nextKeys, scope: KeyScope) => {
                  const saved = saveProviderKeys(`tts.${settings.ttsProvider}`, nextKeys, scope);
                  setTtsKeys(saved);
                  setTtsTest(null);
                }}
                onToggleSessionOnly={(checked) => {
                  persistSettings({ ttsSessionOnly: checked });
                  saveProviderKeys(`tts.${settings.ttsProvider}`, ttsKeys, checked ? 'session' : 'local');
                }}
              />
            )}

            <div className="field">
              <div className="field-label-row">
                <label htmlFor="rateSlider">Speaking Speed: <span className="mono">{settings.ttsRate.toFixed(2)}x</span></label>
                <div className="speed-chips">
                  {[0.85, 1, 1.15].map((r) => (
                    <button
                      key={r}
                      type="button"
                      className={`accent-pill ${Math.abs(settings.ttsRate - r) < 0.01 ? 'is-active' : ''}`}
                      onClick={() => persistSettings({ ttsRate: r })}
                    >
                      {r.toFixed(2).replace(/\.00$/, '.0')}x
                    </button>
                  ))}
                </div>
              </div>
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
                className={`btn btn-sm ${playingId === 'test-voice' ? 'btn-active-play' : 'btn-paper'}`}
                onClick={async () => {
                  if (playingId === 'test-voice') {
                    stopAllMedia();
                    return;
                  }
                  stopAllMedia();
                  setTtsTest(null);
                  setPlayingId('test-voice');
                  registerPlaybackStopListener(() => setPlayingId((cur) => (cur === 'test-voice' ? null : cur)));
                  const r = await testTTSVoice({
                    provider: settings.ttsProvider,
                    apiKeys: ttsKeys,
                    baseUrl: settings.ttsBaseUrl,
                    voiceId: settings.ttsVoiceId,
                    rate: settings.ttsRate,
                  });
                  setPlayingId((cur) => (cur === 'test-voice' ? null : cur));
                  setTtsTest(r);
                }}
              >
                {playingId === 'test-voice' ? (
                  <>
                    <span className="mini-eq" aria-hidden="true"><i /><i /><i /></span>
                    <Square size={11} fill="currentColor" strokeWidth={0} />
                    <span>Stop</span>
                  </>
                ) : (
                  <>
                    <Volume2 size={14} strokeWidth={1.85} />
                    <span>Test Voice</span>
                  </>
                )}
              </button>
              {settings.ttsProvider !== 'browser' && ttsKeys.length > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    clearProviderKeys(`tts.${settings.ttsProvider}`);
                    setTtsKeys([]);
                    setTtsTest(null);
                  }}
                >
                  <Trash2 size={14} strokeWidth={1.8} />
                  <span>{ttsKeys.length > 1 ? 'Clear all keys' : 'Clear key'}</span>
                </button>
              )}
              {ttsTest && <span className={ttsTest.ok ? 'status-ok' : 'status-err'}>{ttsTest.message}</span>}
            </div>

            {settings.ttsProvider !== 'browser' && (
              <>
                <button
                  type="button"
                  className="advanced-toggle"
                  onClick={() => setShowTtsAdvanced((v) => !v)}
                >
                  <span>Advanced</span>
                  {showTtsAdvanced ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
                {showTtsAdvanced && (
                  <div className="advanced-box">
                    {settings.ttsProvider === 'openai-tts' && (
                      <div className="field" style={{ marginBottom: 10 }}>
                        <label htmlFor="ttsBase">Base URL</label>
                        <input id="ttsBase" type="url" value={settings.ttsBaseUrl} onChange={(e) => persistSettings({ ttsBaseUrl: e.target.value })} />
                      </div>
                    )}
                    <label className="check-row" style={{ fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={settings.ttsSessionOnly}
                        onChange={(e) => {
                          persistSettings({ ttsSessionOnly: e.target.checked });
                          saveProviderKeys(`tts.${settings.ttsProvider}`, ttsKeys, e.target.checked ? 'session' : 'local');
                        }}
                      />
                      <span>Keep voice keys in this tab only</span>
                    </label>
                  </div>
                )}
              </>
            )}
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
              <Trash2 size={14} strokeWidth={1.85} />
              <span>Clear all local data</span>
            </button>
          </div>
        </section>
      )}

      <footer className="studio-mini-footer">
        <a href="/">Home</a>
        <a href="/privacy">Privacy</a>
        <a href="https://discord.gg/g299X7QjFk" target="_blank" rel="noopener noreferrer">Discord</a>
        <a href="https://buymeacoffee.com/tryomar" target="_blank" rel="noopener noreferrer">Donate</a>
      </footer>
    </div>
  );
};
