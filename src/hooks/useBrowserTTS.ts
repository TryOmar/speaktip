'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const VOICE_STORAGE_KEY = 'vc_tts_voice';
const RATE_STORAGE_KEY = 'vc_tts_rate';
const FAVORITES_STORAGE_KEY = 'tts_favorite_voices';

export interface BrowserTTSRateOption {
  value: number;
  label: string;
}

export const TTS_RATES: BrowserTTSRateOption[] = [
  { value: 0.75, label: '0.75x' },
  { value: 0.9, label: '0.9x' },
  { value: 1, label: '1.0x' },
  { value: 1.15, label: '1.15x' },
  { value: 1.25, label: '1.25x' },
];

export interface VoiceMetadata {
  voice: SpeechSynthesisVoice;
  voiceURI: string;
  cleanName: string;
  vendor: 'Microsoft' | 'Google' | 'Apple' | 'Other';
  quality: 'natural' | 'premium' | 'standard';
  localeLabel: string;
  accent: 'US' | 'GB' | 'AU' | 'CA' | 'IN' | 'OTHER';
  gender: 'male' | 'female' | 'neutral';
}

export function isEdgeNaturalVoice(voice: SpeechSynthesisVoice): boolean {
  return /Natural|Online/i.test(voice.name);
}

export function getVoiceGender(voice: SpeechSynthesisVoice): 'male' | 'female' | 'neutral' {
  const raw = voice.name || '';
  const lower = raw.toLowerCase();

  if (/\bmale\b/i.test(lower)) return 'male';
  if (/\bfemale\b/i.test(lower)) return 'female';

  const femaleNames = [
    'ana', 'aria', 'ava', 'jenny', 'michelle', 'sara', 'sonia', 'libby',
    'maisie', 'natasha', 'clara', 'molly', 'neerja', 'emma', 'samantha',
    'victoria', 'karen', 'moira', 'tessa', 'allison', 'zira', 'hazel',
    'susan', 'catherine', 'heera', 'veena', 'fiona', 'olivia', 'mia', 'sana'
  ];

  const maleNames = [
    'andrew', 'brian', 'christopher', 'eric', 'guy', 'roger', 'steffan',
    'ryan', 'thomas', 'william', 'liam', 'mitchell', 'prabhat', 'mark',
    'david', 'daniel', 'alex', 'oliver', 'rishi', 'james', 'george', 'richard',
    'tom', 'fred', 'ralph', 'arthur'
  ];

  for (const name of femaleNames) {
    if (new RegExp(`\\b${name}\\b`, 'i').test(lower)) {
      return 'female';
    }
  }

  for (const name of maleNames) {
    if (new RegExp(`\\b${name}\\b`, 'i').test(lower)) {
      return 'male';
    }
  }

  return 'neutral';
}

function getVoicePersonaKey(voice: SpeechSynthesisVoice): string {
  const raw = voice.name || '';
  const cleanPersonaName = raw
    .replace(/^(Microsoft|Google|Apple)\s+/i, '')
    .replace(/\s*Online\b/gi, '')
    .replace(/\s*\(Natural\)/gi, '')
    .replace(/\s*Multilingual\b/gi, '')
    .replace(/\s*\(Enhanced\)/gi, '')
    .replace(/\s*\(Premium\)/gi, '')
    .split(/\s*-\s*/)[0]
    .trim()
    .toLowerCase();

  const normalizedLang = (voice.lang || 'en-US').replace('_', '-').toLowerCase();
  return `${cleanPersonaName}__${normalizedLang}`;
}

function voiceRank(voice: SpeechSynthesisVoice): number {
  if (isEdgeNaturalVoice(voice)) return 0;
  if (/Google/i.test(voice.name)) return 1;
  if (/Apple|Samantha|Alex|Ava|Allison|Susan|Tom/i.test(voice.name)) return 2;
  if (!voice.localService) return 3;
  return 4;
}

function compareVoices(a: SpeechSynthesisVoice, b: SpeechSynthesisVoice): number {
  const rankDiff = voiceRank(a) - voiceRank(b);
  if (rankDiff !== 0) return rankDiff;

  const aUS = a.lang.toLowerCase().startsWith('en-us') ? 0 : 1;
  const bUS = b.lang.toLowerCase().startsWith('en-us') ? 0 : 1;
  if (aUS !== bUS) return aUS - bUS;

  return a.name.localeCompare(b.name);
}

function sortEnglishVoices(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  const filtered = voices.filter((voice) => voice.lang.toLowerCase().startsWith('en')).sort(compareVoices);
  const seenPersonas = new Set<string>();
  const result: SpeechSynthesisVoice[] = [];

  for (const voice of filtered) {
    const key = getVoicePersonaKey(voice);
    if (!seenPersonas.has(key)) {
      seenPersonas.add(key);
      result.push(voice);
    }
  }

  return result;
}

export function parseVoiceMetadata(voice: SpeechSynthesisVoice): VoiceMetadata {
  const raw = voice.name || '';
  let vendor: VoiceMetadata['vendor'] = 'Other';
  if (/microsoft/i.test(raw)) vendor = 'Microsoft';
  else if (/google/i.test(raw)) vendor = 'Google';
  else if (/apple|samantha|alex|ava|allison|susan|tom|victoria|daniel|karen|moira|fiona|veena|tessa|fred/i.test(raw)) vendor = 'Apple';

  let quality: VoiceMetadata['quality'] = 'standard';
  if (/natural|online/i.test(raw)) quality = 'natural';
  else if (/google|apple|enhanced|premium|neural/i.test(raw) || !voice.localService) quality = 'premium';

  const lang = (voice.lang || 'en-US').toLowerCase();
  let accent: VoiceMetadata['accent'] = 'OTHER';
  if (lang.includes('us')) accent = 'US';
  else if (lang.includes('gb') || lang.includes('uk')) accent = 'GB';
  else if (lang.includes('au')) accent = 'AU';
  else if (lang.includes('ca')) accent = 'CA';
  else if (lang.includes('in')) accent = 'IN';

  const localeLabel = accent !== 'OTHER' ? accent : lang.split('-')[1]?.toUpperCase() || 'US';
  const gender = getVoiceGender(voice);

  let cleanName = raw
    .replace(/Microsoft|Google|Apple|Online|Natural|Neural|Enhanced|Desktop|Mobile|Multilingual|English|Male|Female/gi, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/-\s*English\s*\([^)]*\)/gi, '')
    .replace(/-\s*[A-Za-z\s]+\s*\([^)]*\)/gi, '')
    .replace(/[-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanName || cleanName.length < 2) {
    cleanName = raw.replace(/Multilingual English|English/gi, '').replace(/\([^)]*\)/g, '').trim() || raw;
  }

  return {
    voice,
    voiceURI: voice.voiceURI,
    cleanName,
    vendor,
    quality,
    localeLabel,
    accent,
    gender,
  };
}

function pickDefaultVoice(voices: SpeechSynthesisVoice[], favorites: string[]): string {
  if (voices.length === 0) return '';

  const fav = favorites.find((uri) => voices.some((v) => v.voiceURI === uri));
  if (fav) return fav;

  const naturalUS = voices.find(
    (voice) => isEdgeNaturalVoice(voice) && voice.lang.toLowerCase().startsWith('en-us')
  );
  const natural = voices.find(isEdgeNaturalVoice);
  const googleUS = voices.find(
    (voice) => /Google/i.test(voice.name) && voice.lang.toLowerCase().startsWith('en-us')
  );
  const us = voices.find((voice) => voice.lang.toLowerCase().startsWith('en-us'));
  return (naturalUS ?? natural ?? googleUS ?? us ?? voices[0]).voiceURI;
}

function readStoredRate(): number {
  if (typeof window === 'undefined') return 1;
  const stored = Number(window.localStorage.getItem(RATE_STORAGE_KEY));
  return TTS_RATES.some((option) => option.value === stored) ? stored : 1;
}

export function useBrowserTTS() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceURI, setSelectedVoiceURIState] = useState('');
  const [rate, setRateState] = useState(1);
  const [favorites, setFavorites] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const stored = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });

  const [isSpeaking, setIsSpeaking] = useState(false);
  const [activePlayingId, setActivePlayingId] = useState<string | null>(null);
  const [activeCharIndex, setActiveCharIndex] = useState(-1);
  const [isSupported] = useState(() => {
    if (typeof window === 'undefined') return true;
    return 'speechSynthesis' in window;
  });
  const [previewingVoiceURI, setPreviewingVoiceURI] = useState<string | null>(null);

  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const selectedVoiceRef = useRef('');
  const rateRef = useRef(1);
  const playTokenRef = useRef(0);
  const previewTokenRef = useRef(0);
  const previewUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }

    const synth = window.speechSynthesis;

    const load = () => {
      const english = sortEnglishVoices(synth.getVoices());
      voicesRef.current = english;
      setVoices(english);

      const stored = window.localStorage.getItem(VOICE_STORAGE_KEY);
      const storedIsAvailable =
        !!stored && english.some((voice) => voice.voiceURI === stored);
      const currentFavs = (() => {
        try {
          const s = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
          return s ? JSON.parse(s) : [];
        } catch {
          return [];
        }
      })();
      const next = storedIsAvailable ? stored! : pickDefaultVoice(english, currentFavs);
      selectedVoiceRef.current = next;
      setSelectedVoiceURIState(next);

      const storedRate = readStoredRate();
      rateRef.current = storedRate;
      setRateState(storedRate);
    };

    load();
    synth.addEventListener?.('voiceschanged', load);
    const retries = [
      window.setTimeout(load, 250),
      window.setTimeout(load, 900),
      window.setTimeout(load, 2000),
    ];

    return () => {
      synth.removeEventListener?.('voiceschanged', load);
      retries.forEach((timer) => window.clearTimeout(timer));
      synth.cancel();
    };
  }, []);

  const setSelectedVoiceURI = useCallback((voiceURI: string) => {
    selectedVoiceRef.current = voiceURI;
    setSelectedVoiceURIState(voiceURI);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(VOICE_STORAGE_KEY, voiceURI);
    }
  }, []);

  const setRate = useCallback((nextRate: number) => {
    const safeRate = TTS_RATES.some((option) => option.value === nextRate)
      ? nextRate
      : 1;
    rateRef.current = safeRate;
    setRateState(safeRate);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(RATE_STORAGE_KEY, String(safeRate));
    }
  }, []);

  const toggleFavorite = useCallback((voiceURI: string) => {
    setFavorites((prev) => {
      const next = prev.includes(voiceURI)
        ? prev.filter((uri) => uri !== voiceURI)
        : [...prev, voiceURI];
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(next));
      }
      return next;
    });
  }, []);

  const voicesWithMeta = useMemo(() => {
    return voices.map(parseVoiceMetadata);
  }, [voices]);

  const previewVoice = useCallback((voice: SpeechSynthesisVoice) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const synth = window.speechSynthesis;

    // Toggle off if already previewing this voice
    if (previewingVoiceURI === voice.voiceURI) {
      synth.cancel();
      previewUtteranceRef.current = null;
      setPreviewingVoiceURI(null);
      return;
    }

    // Audio Singleton: Cancel any ongoing speech immediately
    synth.cancel();
    if (synth.paused) {
      synth.resume();
    }

    const token = previewTokenRef.current + 1;
    previewTokenRef.current = token;

    const sampleText = 'Hello. This is how your coach will sound.';
    const utterance = new SpeechSynthesisUtterance(sampleText);
    utterance.voice = voice;
    utterance.lang = voice.lang || 'en-US';
    utterance.rate = rateRef.current;
    utterance.pitch = 1.0;
    utterance.volume = 1;

    // Store in ref to prevent browser garbage collection bug in Chrome
    previewUtteranceRef.current = utterance;

    utterance.onstart = () => {
      if (previewTokenRef.current === token) {
        setPreviewingVoiceURI(voice.voiceURI);
      }
    };

    utterance.onend = () => {
      if (previewTokenRef.current === token) {
        previewUtteranceRef.current = null;
        setPreviewingVoiceURI(null);
      }
    };

    utterance.onerror = () => {
      if (previewTokenRef.current === token) {
        previewUtteranceRef.current = null;
        setPreviewingVoiceURI(null);
      }
    };

    setPreviewingVoiceURI(voice.voiceURI);
    synth.speak(utterance);
  }, [previewingVoiceURI]);

  const stop = useCallback(() => {
    playTokenRef.current += 1;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    setActivePlayingId(null);
    setActiveCharIndex(-1);
  }, []);

  const speak = useCallback(
    (text: string, playingId: string): boolean => {
      if (
        typeof window === 'undefined' ||
        !('speechSynthesis' in window) ||
        !text.trim()
      ) {
        return false;
      }

      const synth = window.speechSynthesis;
      synth.cancel();
      if (synth.paused) {
        synth.resume();
      }

      const token = playTokenRef.current + 1;
      playTokenRef.current = token;

      const utterance = new SpeechSynthesisUtterance(text);
      const selected =
        voicesRef.current.find(
          (voice) => voice.voiceURI === selectedVoiceRef.current
        ) ?? voicesRef.current[0];

      if (selected) {
        utterance.voice = selected;
        utterance.lang = selected.lang || 'en-US';
      }
      utterance.rate = rateRef.current;
      utterance.pitch = 1.0;
      utterance.volume = 1;

      utterance.onboundary = (event) => {
        if (playTokenRef.current !== token) return;
        if (event.name === 'word' || event.name === 'sentence') {
          setActiveCharIndex(event.charIndex);
        }
      };

      utterance.onend = () => {
        if (playTokenRef.current !== token) return;
        setIsSpeaking(false);
        setActivePlayingId(null);
        setActiveCharIndex(-1);
      };

      utterance.onerror = () => {
        if (playTokenRef.current !== token) return;
        setIsSpeaking(false);
        setActivePlayingId(null);
        setActiveCharIndex(-1);
      };

      setActivePlayingId(playingId);
      setActiveCharIndex(-1);
      setIsSpeaking(true);
      synth.speak(utterance);
      return true;
    },
    []
  );

  const selectedVoice = useMemo(
    () =>
      voices.find((voice) => voice.voiceURI === selectedVoiceURI) ??
      voices[0] ??
      null,
    [selectedVoiceURI, voices]
  );

  const selectedVoiceMeta = useMemo(
    () => (selectedVoice ? parseVoiceMetadata(selectedVoice) : null),
    [selectedVoice]
  );

  const edgeNaturalCount = useMemo(
    () => voicesWithMeta.filter((m) => isEdgeNaturalVoice(m.voice)).length,
    [voicesWithMeta]
  );

  return {
    voices,
    voicesWithMeta,
    selectedVoiceURI,
    setSelectedVoiceURI,
    selectedVoice,
    selectedVoiceMeta,
    favorites,
    toggleFavorite,
    previewVoice,
    previewingVoiceURI,
    edgeNaturalCount,
    rate,
    setRate,
    isSpeaking,
    activePlayingId,
    activeCharIndex,
    isSupported,
    speak,
    stop,
  };
}

export type BrowserTTSController = ReturnType<typeof useBrowserTTS>;
