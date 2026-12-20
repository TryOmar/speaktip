import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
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
import { clearProviderKeys, loadProviderKeys, saveProviderKeys } from './providers/keyStore';
import { KeyPoolField } from './components/KeyPoolField';
import { VoicePicker } from './components/VoicePicker';
import { AiSetupCard } from './components/AiSetupCard';
import { ThemePicker } from './components/ThemePicker';
import { LiveMicMeter } from './components/LiveMicMeter';
import { buildWordDiff } from './wordDiff';
import {
  buildTargetWordSpans,
  findWordIndexAtChar,
  formatDurationSec,
  matchInterimBounded,
  pickSupportedAudioMimeType,
} from './audio/mediaHelpers';
import { applyThemeToDom, getToggleTargetTheme, normalizeThemeId, THEME_MAP } from './themes';
import {
  clearAllStudioData,
  deleteFlashcard,
  deleteUtterance,
  exportJournalMarkdown,
  getAudioBlob,
  getShadowAudioBlob,
  getStorageStats,
  importBackupJson,
  loadAllFlashcards,
  loadAllUtterances,
  loadSettings,
  saveFlashcard,
  saveSettings,
  saveShadowAudio,
  saveUtterance,
} from './storage';
import type {
  AIProviderId,
  FlashcardRecord,
  RegisterMode,
  StudioMode,
  StudioSettings,
  ThemeMode,
  TTSProviderId,
  UtteranceRecord,
} from './types';
import { DEFAULT_SETTINGS } from './types';

type TabKey = 'practice' | 'journal' | 'cards' | 'settings';

const DISMISS_SETUP_KEY = 'speaktip.aiSetupDismissed.v1';
const MAX_RECORD_MS = 45_000;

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

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface LiveShadowState {
  id: string;
  cursor: number;
  matched: Set<number>;
  skipped: Set<number>;
  interim: string;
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
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);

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
  const [activeStream, setActiveStream] = useState<MediaStream | null>(null);
  const [interim, setInterim] = useState('');
  const [micNote, setMicNote] = useState('');

  const [toneMenuOpen, setToneMenuOpen] = useState(false);
  const [openCardMenuId, setOpenCardMenuId] = useState<string | null>(null);

  const [playingId, setPlayingId] = useState<string | null>(null);
  const [ttsWordState, setTtsWordState] = useState<{ id: string; wordIdx: number } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [shadowTargetId, setShadowTargetId] = useState<string | null>(null);
  const [liveShadow, setLiveShadow] = useState<LiveShadowState | null>(null);
  const [shadowResults, setShadowResults] = useState<Record<string, ShadowingResult>>({});

  const [journalQuery, setJournalQuery] = useState('');
  const [journalFilter, setJournalFilter] = useState<'all' | 'fix' | 'ok'>('all');
  const [flippedCardId, setFlippedCardId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [undoItem, setUndoItem] = useState<{
    rec: UtteranceRecord;
    audioBlob: Blob | null;
    shadowBlob: Blob | null;
    timerId: number;
  } | null>(null);

  const recRef = useRef<SpeechRecLike | null>(null);
  const shadowRecRef = useRef<SpeechRecLike | null>(null);
  const mediaRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const maxRecTimerRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const keepListeningRef = useRef(false);
  const mainStartMsRef = useRef<number>(0);

  const shadowMediaRef = useRef<MediaRecorder | null>(null);
  const shadowChunksRef = useRef<Blob[]>([]);
  const shadowStartMsRef = useRef<number>(0);
  const shadowCursorRef = useRef<number>(0);

  const ownAudioRef = useRef<HTMLAudioElement | null>(null);
  const ownAudioUrlRef = useRef<string | null>(null);
  const playbackRunIdRef = useRef<number>(0);
  const compareTimerRef = useRef<number | null>(null);

  const voiceSectionRef = useRef<HTMLDivElement | null>(null);
  const toneWrapRef = useRef<HTMLDivElement | null>(null);

  const flashNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((cur) => (cur === msg ? '' : cur)), 2800);
  }, []);

  const releaseStream = useCallback(() => {
    if (maxRecTimerRef.current) {
      window.clearTimeout(maxRecTimerRef.current);
      maxRecTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setActiveStream(null);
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
    releaseStream();
  }, [releaseStream]);

  const stopShadowMic = useCallback(() => {
    try { shadowRecRef.current?.stop(); } catch { /* noop */ }
    shadowRecRef.current = null;
    try {
      if (shadowMediaRef.current && shadowMediaRef.current.state !== 'inactive') {
        shadowMediaRef.current.stop();
      }
    } catch { /* noop */ }
    shadowMediaRef.current = null;
    setShadowTargetId(null);
    setLiveShadow(null);
    shadowCursorRef.current = 0;
    releaseStream();
  }, [releaseStream]);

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
    playbackRunIdRef.current += 1;
    if (compareTimerRef.current) {
      window.clearTimeout(compareTimerRef.current);
      compareTimerRef.current = null;
    }
    stopMainMic();
    stopShadowMic();
    stopOwnAudio();
    stopSpeaking();
    setPlayingId(null);
    setTtsWordState(null);
  }, [stopMainMic, stopShadowMic, stopOwnAudio]);

  // Escape stops audio/mic & closes menus; outside click closes popovers
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setToneMenuOpen(false);
        setOpenCardMenuId(null);
        stopAllMedia();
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
  }, [toneMenuOpen, openCardMenuId, stopAllMedia]);

  // Capture PWA install prompt
  useEffect(() => {
    const onBip = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as InstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBip);
    return () => window.removeEventListener('beforeinstallprompt', onBip);
  }, []);

  useEffect(() => {
    (async () => {
      const [s, u, c, st] = await Promise.all([
        loadSettings(),
        loadAllUtterances(),
        loadAllFlashcards(),
        getStorageStats(),
      ]);
      const localTheme = normalizeThemeId(localStorage.getItem('speaktip-theme'));
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const resolvedTheme: ThemeMode = localTheme || normalizeThemeId(s?.theme) || (prefersDark ? 'obsidian' : 'paper');
      applyThemeToDom(resolvedTheme);

      const rawProvider = s?.aiProvider;
      const migratedProvider: AIProviderId = !rawProvider || rawProvider === 'offline' ? 'groq' : rawProvider;
      const loadedAiKeys = loadProviderKeys(`ai.${migratedProvider}`).keys;
      const resolvedMode: StudioMode = s?.studioMode
        ? s.studioMode
        : migratedProvider === 'ollama' || loadedAiKeys.length > 0
          ? 'coach'
          : 'transcribe';

      const merged: StudioSettings = {
        ...DEFAULT_SETTINGS,
        ...s,
        aiProvider: migratedProvider,
        studioMode: resolvedMode,
        theme: resolvedTheme,
      };
      setSettings(merged);
      setAiKeys(loadedAiKeys);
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
        applyThemeToDom(patch.theme);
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

  const activeThemePolarity = (THEME_MAP[settings.theme] || THEME_MAP.obsidian).polarity;

  const todayCount = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return utterances.filter((u) => u.createdAt >= start.getTime()).length;
  }, [utterances]);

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

  const speakText = useCallback(async (text: string, id: string, overrideVoiceId?: string, cardHighlightId?: string) => {
    if (playingId === id) {
      stopAllMedia();
      return;
    }
    stopAllMedia();
    const runId = playbackRunIdRef.current;
    setPlayingId(id);

    const spans = cardHighlightId ? buildTargetWordSpans(text) : [];
    registerPlaybackStopListener(() => {
      if (playbackRunIdRef.current === runId) {
        setPlayingId(null);
        setTtsWordState(null);
      }
    });

    const res = await speakWithFallback(text, {
      provider: overrideVoiceId !== undefined ? 'browser' : settings.ttsProvider,
      apiKeys: ttsKeys,
      baseUrl: settings.ttsBaseUrl,
      voiceId: overrideVoiceId !== undefined ? overrideVoiceId : settings.ttsVoiceId,
      rate: settings.ttsRate,
      onWordBoundary: cardHighlightId
        ? (charIndex) => {
            if (playbackRunIdRef.current !== runId) return;
            const idx = findWordIndexAtChar(spans, charIndex);
            if (idx >= 0) setTtsWordState({ id: cardHighlightId, wordIdx: idx });
          }
        : undefined,
    });

    if (playbackRunIdRef.current === runId) {
      setPlayingId(null);
      setTtsWordState(null);
    }
    if (res.usedFallback && !res.cancelled && overrideVoiceId === undefined && settings.ttsProvider !== 'browser') {
      flashNotice('Voice provider unavailable. Played with your browser voice.');
    }
  }, [playingId, settings, ttsKeys, stopAllMedia, flashNotice]);

  const playOwnBlobById = useCallback(async (u: UtteranceRecord, playKey: string): Promise<boolean> => {
    const runId = playbackRunIdRef.current;
    const blob = u.hasShadowAudio
      ? await getShadowAudioBlob(u.id)
      : await getAudioBlob(u.id);
    if (playbackRunIdRef.current !== runId) return false;
    if (!blob) {
      flashNotice('No local recording saved for this card.');
      return false;
    }
    const url = URL.createObjectURL(blob);
    ownAudioUrlRef.current = url;
    const a = new Audio(url);
    ownAudioRef.current = a;
    setPlayingId(playKey);
    return new Promise<boolean>((resolve) => {
      const cleanup = (ok: boolean) => {
        if (playbackRunIdRef.current === runId) {
          setPlayingId((cur) => (cur === playKey ? null : cur));
        }
        stopOwnAudio();
        resolve(ok);
      };
      a.onended = () => cleanup(true);
      a.onerror = () => cleanup(false);
      a.play().catch(() => cleanup(false));
    });
  }, [stopOwnAudio, flashNotice]);

  const playOwnAudio = useCallback(async (u: UtteranceRecord) => {
    const playKey = `own-${u.id}`;
    if (playingId === playKey) {
      stopAllMedia();
      return;
    }
    stopAllMedia();
    await playOwnBlobById(u, playKey);
  }, [playingId, stopAllMedia, playOwnBlobById]);

  const compareCoachAndOwn = useCallback(async (u: UtteranceRecord) => {
    const compareKey = `cmp-${u.id}`;
    if (playingId === compareKey) {
      stopAllMedia();
      return;
    }
    stopAllMedia();
    const runId = playbackRunIdRef.current;
    const targetText = u.nativeUpgrade || u.correctedText;
    const spans = buildTargetWordSpans(targetText);
    setPlayingId(compareKey);
    registerPlaybackStopListener(() => {
      if (playbackRunIdRef.current === runId) {
        setPlayingId(null);
        setTtsWordState(null);
      }
    });

    await speakWithFallback(targetText, {
      provider: settings.ttsProvider,
      apiKeys: ttsKeys,
      baseUrl: settings.ttsBaseUrl,
      voiceId: settings.ttsVoiceId,
      rate: settings.ttsRate,
      onWordBoundary: (charIndex) => {
        if (playbackRunIdRef.current !== runId) return;
        const idx = findWordIndexAtChar(spans, charIndex);
        if (idx >= 0) setTtsWordState({ id: u.id, wordIdx: idx });
      },
    });
    if (playbackRunIdRef.current !== runId) return;
    setTtsWordState(null);

    await new Promise<void>((resolve) => {
      compareTimerRef.current = window.setTimeout(() => {
        compareTimerRef.current = null;
        resolve();
      }, 350);
    });
    if (playbackRunIdRef.current !== runId) return;
    await playOwnBlobById(u, compareKey);
  }, [playingId, settings, ttsKeys, stopAllMedia, playOwnBlobById]);

  const evaluateText = useCallback(async (raw: string, audioBlob?: Blob | null, audioDurationSec?: number) => {
    const cleaned = raw.trim();
    if (!cleaned) return;

    // Transcribe-only mode works 100% free with zero API key required
    if (settings.studioMode === 'transcribe') {
      const rec: UtteranceRecord = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: Date.now(),
        rawText: cleaned,
        correctedText: cleaned,
        nativeUpgrade: cleaned,
        category: 'Transcript',
        tip: 'Saved as transcript. Switch to Transcribe + Fix for grammar feedback.',
        diffs: [],
        isAccurate: true,
        register: settings.register,
        tierUsed: 'offline',
        hasAudio: Boolean(audioBlob),
        audioDurationSec,
        fillerCount: 0,
      };
      await saveUtterance(rec, audioBlob);
      setUtterances((prev) => [rec, ...prev]);
      setStorageInfo(await getStorageStats());
      return;
    }

    if (!hasAiConfigured) {
      setSetupDismissed(false);
      setAiDrawerOpen(true);
      flashNotice('Add a free Groq or Gemini key for Transcribe + Fix, or switch to Transcribe.');
      return;
    }

    const parts = splitIntoAtomicSentences(cleaned, 22);
    const list = parts.length ? parts : [cleaned];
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
          audioDurationSec,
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
    mainStartMsRef.current = Date.now();

    // Shared single MediaStream for MediaRecorder + LiveMicMeter (non-fatal fallback)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      setActiveStream(stream);
      const mimeType = pickSupportedAudioMimeType();
      const mr = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: 32_000,
      });
      chunksRef.current = [];
      mr.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      mr.start(1000);
      mediaRef.current = mr;
      maxRecTimerRef.current = window.setTimeout(() => {
        stopMainMic();
        flashNotice('Reached 45s clip limit.');
      }, MAX_RECORD_MS);
    } catch {
      // Degrade gracefully so SpeechRecognition can still attempt capture on restricted mobile browsers
      setMicNote('Audio clip recording unavailable here; live transcription continues.');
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
          const mime = mediaRef.current?.mimeType || 'audio/webm';
          const audioCopy = chunksRef.current.length ? new Blob(chunksRef.current, { type: mime }) : null;
          const durSec = Math.max(0.5, (Date.now() - mainStartMsRef.current) / 1000);
          mainStartMsRef.current = Date.now();
          chunksRef.current = [];
          evaluateText(chunk, audioCopy, durSec);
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
      } else if (ev.error === 'not-allowed') {
        setMicNote('Microphone access denied. Type a sentence instead.');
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
  }, [evaluateText, stopMainMic, stopAllMedia, flashNotice]);

  const runShadow = useCallback(async (u: UtteranceRecord) => {
    if (shadowTargetId === u.id) {
      stopShadowMic();
      return;
    }
    const Ctor = getSpeechRecCtor();
    if (!Ctor) { flashNotice('Shadow mic works best in Edge or Chrome.'); return; }
    stopAllMedia();

    const targetText = u.nativeUpgrade || u.correctedText;
    const spans = buildTargetWordSpans(targetText);
    setShadowTargetId(u.id);
    shadowCursorRef.current = 0;
    shadowStartMsRef.current = Date.now();
    setLiveShadow({
      id: u.id,
      cursor: 0,
      matched: new Set(),
      skipped: new Set(),
      interim: '',
    });

    // Share ONE MediaStream between MediaRecorder and LiveMicMeter (non-fatal if mobile blocks dual mic)
    let recordedMime = 'audio/webm';
    shadowChunksRef.current = [];
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      setActiveStream(stream);
      const mimeType = pickSupportedAudioMimeType();
      const mr = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: 32_000,
      });
      recordedMime = mr.mimeType || mimeType || 'audio/webm';
      mr.ondataavailable = (e) => { if (e.data.size > 0) shadowChunksRef.current.push(e.data); };
      mr.start(250);
      shadowMediaRef.current = mr;
      maxRecTimerRef.current = window.setTimeout(() => {
        stopShadowMic();
        flashNotice('Reached 45s shadow clip limit.');
      }, MAX_RECORD_MS);
    } catch {
      // Non-fatal: SpeechRecognition still runs cleanly
    }

    const rec = new Ctor();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = 'en-US';
    let finalTranscript = '';

    const finalizeShadow = async (spoken: string) => {
      const durSec = Math.max(0.4, (Date.now() - shadowStartMsRef.current) / 1000);
      const mr = shadowMediaRef.current;
      shadowMediaRef.current = null;
      let savedBlob: Blob | null = null;
      if (mr && mr.state !== 'inactive') {
        savedBlob = await new Promise<Blob | null>((resolve) => {
          mr.onstop = () => {
            if (shadowChunksRef.current.length > 0) {
              resolve(new Blob(shadowChunksRef.current, { type: recordedMime }));
            } else {
              resolve(null);
            }
          };
          try { mr.stop(); } catch { resolve(null); }
        });
      }
      shadowRecRef.current = null;
      setShadowTargetId(null);
      setLiveShadow(null);
      shadowCursorRef.current = 0;
      releaseStream();

      if (!spoken.trim()) return;

      const res = evaluateShadowing(targetText, spoken);
      setShadowResults((prev) => ({ ...prev, [u.id]: res }));

      const wordCount = spoken.trim().split(/\s+/).filter(Boolean).length;
      const wpm = durSec >= 0.8 ? Math.round((wordCount / durSec) * 60) : undefined;

      if (savedBlob) {
        await saveShadowAudio(u.id, savedBlob).catch(() => {});
      }

      const updatedRec: UtteranceRecord = {
        ...u,
        shadowScore: res.accuracyPercent,
        shadowDurationSec: durSec,
        shadowWpm: wpm,
        hasShadowAudio: savedBlob ? true : u.hasShadowAudio,
      };
      await saveUtterance(updatedRec).catch(() => {});
      setUtterances((prev) => prev.map((x) => (x.id === u.id ? updatedRec : x)));
      setStorageInfo(await getStorageStats());
    };

    rec.onresult = (ev) => {
      let combined = '';
      for (let i = 0; i < ev.results.length; i++) {
        const piece = ev.results[i][0].transcript;
        combined += piece + ' ';
        if (ev.results[i].isFinal) {
          finalTranscript = combined.trim();
        }
      }
      const textNow = (finalTranscript || combined).trim();
      const matched = matchInterimBounded(spans, textNow, shadowCursorRef.current, 3);
      shadowCursorRef.current = matched.cursor;
      setLiveShadow({
        id: u.id,
        cursor: matched.cursor,
        matched: matched.matched,
        skipped: matched.skipped,
        interim: textNow,
      });
      if (finalTranscript) {
        finalizeShadow(finalTranscript);
      }
    };
    rec.onerror = () => {
      stopShadowMic();
      flashNotice('Could not hear that take. Check mic access.');
    };
    rec.onend = () => {
      if (shadowRecRef.current === rec && !finalTranscript) {
        stopShadowMic();
      }
    };
    shadowRecRef.current = rec;
    try { rec.start(); } catch { stopShadowMic(); }
  }, [shadowTargetId, stopAllMedia, stopShadowMic, releaseStream, flashNotice]);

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
    const [audioBlob, shadowBlob] = await Promise.all([
      u.hasAudio ? getAudioBlob(u.id).catch(() => null) : Promise.resolve(null),
      u.hasShadowAudio ? getShadowAudioBlob(u.id).catch(() => null) : Promise.resolve(null),
    ]);
    await deleteUtterance(u.id);
    setUtterances((prev) => prev.filter((x) => x.id !== u.id));
    setStorageInfo(await getStorageStats());
    const timerId = window.setTimeout(() => {
      setUndoItem((cur) => (cur?.rec.id === u.id ? null : cur));
    }, 4500);
    setUndoItem({ rec: u, audioBlob, shadowBlob, timerId });
  }, [undoItem]);

  const handleUndoDelete = useCallback(async () => {
    if (!undoItem) return;
    window.clearTimeout(undoItem.timerId);
    const { rec, audioBlob, shadowBlob } = undoItem;
    setUndoItem(null);
    await saveUtterance(rec, audioBlob);
    if (shadowBlob) await saveShadowAudio(rec.id, shadowBlob);
    setUtterances((prev) => [rec, ...prev.filter((x) => x.id !== rec.id)].sort((a, b) => b.createdAt - a.createdAt));
    setStorageInfo(await getStorageStats());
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

  const handleModeSwitch = (mode: StudioMode) => {
    persistSettings({ studioMode: mode });
    if (mode === 'coach' && !hasAiConfigured) {
      setSetupDismissed(false);
      setAiDrawerOpen(true);
    }
  };

  const renderBadgeClass = (u: UtteranceRecord) => {
    if (!u.isAccurate) return 'badge-fix';
    if (u.category === 'Transcript') return 'badge-neutral';
    return 'badge-ok';
  };

  const renderTargetWithWordHighlight = (u: UtteranceRecord, text: string, isPrimaryHeading: boolean) => {
    const activeWordIdx = ttsWordState && ttsWordState.id === u.id ? ttsWordState.wordIdx : -1;
    if (activeWordIdx < 0) return text;
    const spans = buildTargetWordSpans(text);
    return spans.map((sp, idx) => (
      <span
        key={idx}
        className={idx === activeWordIdx ? (isPrimaryHeading ? 'tts-word-active' : 'tts-word-active') : undefined}
      >
        {sp.text}{' '}
      </span>
    ));
  };

  const renderTypographicDiff = (u: UtteranceRecord) => {
    const targetText = u.nativeUpgrade || u.correctedText;
    if (u.isAccurate) {
      return (
        <p className="diff-original-clean">
          {renderTargetWithWordHighlight(u, targetText, true)}
        </p>
      );
    }
    const { origTokens, corrTokens } = buildWordDiff(u.rawText, targetText);
    const activeWordIdx = ttsWordState && ttsWordState.id === u.id ? ttsWordState.wordIdx : -1;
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
            <span
              key={idx}
              className={[t.changed ? 'tok-add' : '', idx === activeWordIdx ? 'tts-word-active' : ''].filter(Boolean).join(' ') || undefined}
            >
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
            const showBrassDot = k === 'settings' && !hasAiConfigured && setupDismissed && settings.studioMode === 'coach';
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
            aria-label={activeThemePolarity === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={`Theme: ${THEME_MAP[settings.theme]?.name || settings.theme}`}
            onClick={() => persistSettings({ theme: getToggleTargetTheme(settings.theme) })}
          >
            {activeThemePolarity === 'dark' ? <Sun size={16} strokeWidth={1.85} /> : <Moon size={16} strokeWidth={1.85} />}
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
          {settings.studioMode === 'coach' && !hasAiConfigured && !setupDismissed && (
            <AiSetupCard
              register={settings.register}
              expanded={aiDrawerOpen}
              onExpandedChange={setAiDrawerOpen}
              onConnected={(provider, savedKeys) => {
                persistSettings({ aiProvider: provider, studioMode: 'coach' });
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
              placeholder={
                settings.studioMode === 'transcribe'
                  ? 'Speak a sentence to transcribe, or type here...'
                  : 'Speak a sentence, or type here to fix...'
              }
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && hasDraft) {
                  e.preventDefault();
                  submitDraft();
                }
              }}
            />

            {listening && (
              <div className="composer-listening">
                <span className="lamp lamp-rec" aria-hidden="true" />
                <LiveMicMeter stream={activeStream} />
                <span style={{ flex: 1, minWidth: 0 }}>{interim || 'Listening... speak naturally.'}</span>
              </div>
            )}

            <div className="composer-toolbar">
              <div className="composer-left-controls">
                <div className="mode-toggle" role="group" aria-label="Coaching mode">
                  <button
                    type="button"
                    className={`mode-btn ${settings.studioMode === 'transcribe' ? 'is-active' : ''}`}
                    title="Saved as transcript only (free, no AI key needed)"
                    onClick={() => handleModeSwitch('transcribe')}
                  >
                    Transcribe
                  </button>
                  <button
                    type="button"
                    className={`mode-btn ${settings.studioMode === 'coach' ? 'is-active' : ''}`}
                    title={hasAiConfigured ? 'Will check grammar with AI' : 'Needs a free Groq or Gemini key'}
                    onClick={() => handleModeSwitch('coach')}
                  >
                    <span>+ Fix</span>
                    <span className={`mode-dot ${hasAiConfigured ? 'dot-ok' : 'dot-warn'}`} aria-hidden="true" />
                  </button>
                </div>

                {settings.studioMode === 'coach' && (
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
                  <span>{busy ? 'Checking...' : settings.studioMode === 'transcribe' ? 'Save' : 'Check'}</span>
                </button>
              </div>
            </div>

            {micNote && <div className="composer-note">{micNote}</div>}
          </section>

          {todayCount >= 1 && (
            <div className="daily-progress">
              <span className="mono">{todayCount} / 5 today</span>
            </div>
          )}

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
                const isComparing = playingId === `cmp-${u.id}`;
                const isSaved = savedCardIds.has(u.id);
                const isCopied = copiedId === u.id;
                const isShadowing = shadowTargetId === u.id;
                const menuOpen = openCardMenuId === u.id;
                const targetText = u.nativeUpgrade || u.correctedText;
                const hasAnyAudio = Boolean(u.hasShadowAudio || u.hasAudio);
                const durLabel = formatDurationSec(u.shadowDurationSec ?? u.audioDurationSec);
                const targetSpans = isShadowing ? buildTargetWordSpans(targetText) : [];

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
                          onClick={() => speakText(targetText, `tts-${u.id}`, undefined, u.id)}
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

                        {hasAnyAudio && (
                          <>
                            <button
                              type="button"
                              className={`btn btn-sm ${isOwnPlaying ? 'btn-active-play' : 'btn-paper'}`}
                              onClick={() => playOwnAudio(u)}
                            >
                              {isOwnPlaying ? <Square size={11} fill="currentColor" strokeWidth={0} /> : <Headphones size={14} strokeWidth={1.85} />}
                              <span>My Take{durLabel ? ` (${durLabel})` : ''}</span>
                            </button>

                            <button
                              type="button"
                              className={`icon-btn ${isComparing ? 'icon-btn-active' : ''}`}
                              aria-label="Compare coach voice and my take"
                              title={isComparing ? 'Stop compare' : 'Compare: Coach then My Take'}
                              onClick={() => compareCoachAndOwn(u)}
                            >
                              {isComparing ? <Square size={12} fill="currentColor" strokeWidth={0} /> : <ArrowLeftRight size={15} strokeWidth={1.85} />}
                            </button>
                          </>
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

                    {isShadowing && liveShadow && liveShadow.id === u.id && (
                      <div className="shadow-live-box">
                        <div className="shadow-live-head">
                          <span className="lamp lamp-rec" aria-hidden="true" />
                          <LiveMicMeter stream={activeStream} />
                          <span className="mono" style={{ fontSize: 12 }}>Read aloud word by word</span>
                        </div>
                        <div className="shadow-karaoke">
                          {targetSpans.map((sp, idx) => {
                            let cls = 'sk-pending';
                            if (liveShadow.matched.has(idx)) cls = 'sk-done';
                            else if (liveShadow.skipped.has(idx)) cls = 'sk-skip';
                            else if (idx === liveShadow.cursor) cls = 'sk-now';
                            return <span key={idx} className={cls}>{sp.text}</span>;
                          })}
                        </div>
                      </div>
                    )}

                    {!isShadowing && (sr || typeof u.shadowScore === 'number') && (
                      <div className="shadow-result">
                        <div className="shadow-result-head">
                          <strong
                            className="mono"
                            style={{
                              color: (sr ? sr.isPassed : (u.shadowScore ?? 0) >= 80)
                                ? 'var(--accent-fluent)'
                                : 'var(--accent-brass)',
                            }}
                          >
                            Match: {sr ? sr.accuracyPercent : u.shadowScore}% {(sr ? sr.isPassed : (u.shadowScore ?? 0) >= 80) ? '(Passed)' : '(Try again)'}
                          </strong>
                          {typeof u.shadowWpm === 'number' && u.shadowWpm > 0 && (
                            <span className="mono muted" style={{ fontSize: 12 }}>{u.shadowWpm} WPM</span>
                          )}
                        </div>
                        {sr && (
                          <div className="word-list">
                            {sr.tokens.map((t, i) => (
                              <span key={i} className={t.status === 'correct' ? 'w-ok' : t.status === 'wrong' ? 'w-bad' : 'w-miss'}>{t.word}</span>
                            ))}
                          </div>
                        )}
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
              {([['all', 'All'], ['fix', 'Tips'], ['ok', 'Saved']] as const).map(([k, l]) => (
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
            {installPrompt && (
              <button
                type="button"
                className="btn btn-paper btn-sm"
                onClick={async () => {
                  await installPrompt.prompt();
                  setInstallPrompt(null);
                }}
              >
                <Download size={14} strokeWidth={1.85} />
                <span>Install SpeakTip</span>
              </button>
            )}
          </div>

          <div className="settings-group">
            <h3>Theme</h3>
            <ThemePicker
              value={settings.theme}
              onChange={(theme) => persistSettings({ theme })}
            />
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
                  onChangeKeys={(nextKeys) => {
                    const saved = saveProviderKeys(`ai.${settings.aiProvider}`, nextKeys, 'local');
                    setAiKeys(saved);
                    setAiTest(null);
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
                <div className="field" style={{ marginBottom: 0 }}>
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
                  <div className="field" style={{ marginTop: 10, marginBottom: 0 }}>
                    <input
                      type="text"
                      placeholder="Enter custom model ID..."
                      value={settings.aiModel}
                      onChange={(e) => persistSettings({ aiModel: e.target.value })}
                    />
                  </div>
                )}

                {settings.aiProvider === 'ollama' && (
                  <p className="calm-tip" style={{ marginTop: 10, marginBottom: 0 }}>
                    Start Ollama with <code className="mono">OLLAMA_ORIGINS=&quot;https://speaktip.vercel.app&quot; ollama serve</code>.
                  </p>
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
                onChangeKeys={(nextKeys) => {
                  const saved = saveProviderKeys(`tts.${settings.ttsProvider}`, nextKeys, 'local');
                  setTtsKeys(saved);
                  setTtsTest(null);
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

            {settings.ttsProvider === 'openai-tts' && (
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
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label htmlFor="ttsBase">Base URL</label>
                      <input id="ttsBase" type="url" value={settings.ttsBaseUrl} onChange={(e) => persistSettings({ ttsBaseUrl: e.target.value })} />
                    </div>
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
                try {
                  const res = await importBackupJson(await file.text());
                  setUtterances(await loadAllUtterances());
                  setCards(await loadAllFlashcards());
                  flashNotice(`Restored ${res.utterances} entries and ${res.flashcards} cards.`);
                } catch {
                  flashNotice('Could not read backup file. Use a valid SpeakTip JSON backup.');
                } finally {
                  e.target.value = '';
                }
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
                if (undoItem) {
                  window.clearTimeout(undoItem.timerId);
                  setUndoItem(null);
                }
                await clearAllStudioData();
                setUtterances([]);
                setCards([]);
                setShadowResults({});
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
