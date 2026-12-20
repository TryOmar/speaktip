'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getVoicePreviewMessage,
  extractPersonaName,
  getVoiceTestMessage,
} from '@/lib/coach/voicePersona';

export {
  extractPersonaName,
  getVoicePreviewMessage,
  getVoiceTestMessage,
};

const VOICE_STORAGE_KEY = 'vc_tts_voice';
const RATE_STORAGE_KEY = 'vc_tts_rate';
const FAVORITES_STORAGE_KEY = 'tts_favorite_voices';

// Global reference set to protect utterances from Chromium V8 GC collection mid-utterance
const globalActiveUtterances = new Set<SpeechSynthesisUtterance>();

/**
 * Strips markdown symbols, html tags, smart quotes, and excess whitespace so speech synthesizers
 * pronounce natural, fluent English without stumbling on formatting characters.
 */
export function sanitizeTTSText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/[*_~\x60#]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/<[^>]*>/g, '')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Finds a guaranteed local offline voice to use as fallback if cloud Natural voices fail.
 */
export function findLocalFallbackVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;
  return (
    voices.find((v) => v.localService && v.lang.toLowerCase().startsWith('en')) ||
    voices.find((v) => v.localService) ||
    voices.find((v) => !isEdgeNaturalVoice(v) && v.lang.toLowerCase().startsWith('en')) ||
    voices.find((v) => !isEdgeNaturalVoice(v)) ||
    voices[0] ||
    null
  );
}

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

/**
 * Robust voice resolver that dynamically matches stored preferences or target URIs against
 * live browser voices, accounting for asynchronous online loading, URI prefix variations,
 * and persona name heuristics.
 */
export function resolveMatchingVoice(
  targetURI: string,
  voices: SpeechSynthesisVoice[]
): SpeechSynthesisVoice | null {
  if (!targetURI || !voices || voices.length === 0) return null;

  // 1. Exact match by voiceURI
  const exactURI = voices.find((v) => v.voiceURI === targetURI);
  if (exactURI) return exactURI;

  // 2. Exact match by voice name
  const exactName = voices.find((v) => v.name === targetURI);
  if (exactName) return exactName;

  // 3. Match by normalized Persona + Accent key (e.g. 'aria__en-us')
  const targetLower = targetURI.toLowerCase();
  const matchedPersona = voices.find((v) => {
    const personaKey = getVoicePersonaKey(v); // e.g. 'aria__en-us'
    const namePart = personaKey.split('__')[0];
    return targetLower.includes(namePart) && namePart.length >= 3;
  });
  if (matchedPersona) return matchedPersona;

  // 4. Case-insensitive substring match
  const subMatch = voices.find((v) =>
    targetLower.includes(v.name.toLowerCase()) || v.name.toLowerCase().includes(targetLower)
  );
  if (subMatch) return subMatch;

  return null;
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
  const preferredVoiceURIRef = useRef('');
  const hasPrimedRef = useRef(false);
  const rateRef = useRef(1);
  const playTokenRef = useRef(0);
  const previewTokenRef = useRef(0);
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const previewUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const safetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPreviewMessageRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }

    const synth = window.speechSynthesis;

    const load = () => {
      const english = sortEnglishVoices(synth.getVoices());
      voicesRef.current = english;
      setVoices(english);

      const stored =
        window.localStorage.getItem(VOICE_STORAGE_KEY) ||
        preferredVoiceURIRef.current;
      if (stored) {
        preferredVoiceURIRef.current = stored;
      }

      const hasNaturalVoices = english.some(isEdgeNaturalVoice);
      const currentFavs = (() => {
        try {
          const s = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
          return s ? JSON.parse(s) : [];
        } catch {
          return [];
        }
      })();

      let next = '';
      if (stored) {
        const matched = resolveMatchingVoice(stored, english);
        if (matched) {
          next = matched.voiceURI;
        } else if (!hasNaturalVoices && english.length <= 4) {
          // Natural online voices (Edge/Chromium) haven't populated yet.
          // Preserve the user's stored preference rather than prematurely downgrading to a computer voice.
          next = stored;
        } else {
          next = pickDefaultVoice(english, currentFavs);
        }
      } else {
        next = pickDefaultVoice(english, currentFavs);
      }

      if (next) {
        selectedVoiceRef.current = next;
        setSelectedVoiceURIState(next);
      }

      const storedRate = readStoredRate();
      rateRef.current = storedRate;
      setRateState(storedRate);

      // Background Pre-Warming: Prime synthesis pipe with a silent micro-utterance on first load
      if (!hasPrimedRef.current && english.length > 0) {
        hasPrimedRef.current = true;
        try {
          if (!synth.speaking && !synth.pending) {
            if (synth.paused) {
              try { synth.resume(); } catch {}
            }
            const silent = new SpeechSynthesisUtterance(' ');
            silent.volume = 0.01;
            silent.rate = 2;
            const targetVoice = resolveMatchingVoice(next, english) ?? english[0];
            if (targetVoice) silent.voice = targetVoice;
            globalActiveUtterances.add(silent);
            silent.onend = () => globalActiveUtterances.delete(silent);
            silent.onerror = () => globalActiveUtterances.delete(silent);
            synth.speak(silent);
          }
        } catch {
          // non-fatal priming attempt
        }
      }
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
      if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current);
      if (activeUtteranceRef.current) {
        activeUtteranceRef.current.onstart = null;
        activeUtteranceRef.current.onend = null;
        activeUtteranceRef.current.onerror = null;
        activeUtteranceRef.current.onboundary = null;
        activeUtteranceRef.current = null;
      }
      if (previewUtteranceRef.current) {
        previewUtteranceRef.current.onstart = null;
        previewUtteranceRef.current.onend = null;
        previewUtteranceRef.current.onerror = null;
        previewUtteranceRef.current = null;
      }
      try {
        synth.cancel();
      } catch {
        // ignore
      }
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

  const stop = useCallback(() => {
    playTokenRef.current += 1;
    previewTokenRef.current += 1;

    if (safetyTimerRef.current) {
      clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }

    if (activeUtteranceRef.current) {
      activeUtteranceRef.current.onstart = null;
      activeUtteranceRef.current.onend = null;
      activeUtteranceRef.current.onerror = null;
      activeUtteranceRef.current.onboundary = null;
      activeUtteranceRef.current = null;
    }

    if (previewUtteranceRef.current) {
      previewUtteranceRef.current.onstart = null;
      previewUtteranceRef.current.onend = null;
      previewUtteranceRef.current.onerror = null;
      previewUtteranceRef.current = null;
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore synthesis cancel errors in non-standard environments
      }
    }

    setIsSpeaking(false);
    setActivePlayingId(null);
    setActiveCharIndex(-1);
    setPreviewingVoiceURI(null);
  }, []);

  const previewVoice = useCallback(
    (voice: SpeechSynthesisVoice, customText?: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      const synth = window.speechSynthesis;

      // Toggle off if already previewing this voice
      if (previewingVoiceURI === voice.voiceURI) {
        stop();
        return;
      }

      // Audio Singleton: Cancel any ongoing speech or preview immediately
      stop();

      const token = previewTokenRef.current + 1;
      previewTokenRef.current = token;

      const sampleText =
        customText ??
        getVoicePreviewMessage(voice, lastPreviewMessageRef.current);
      lastPreviewMessageRef.current = sampleText;

      // Always resolve fresh live voice handle from current synthesis session
      const liveVoices = synth.getVoices();
      const freshVoice =
        resolveMatchingVoice(voice.voiceURI, liveVoices) ??
        liveVoices.find((v) => v.voiceURI === voice.voiceURI) ??
        voice;

      const utterance = new SpeechSynthesisUtterance(sampleText);
      utterance.voice = freshVoice;
      utterance.lang = freshVoice.lang || voice.lang || 'en-US';
      utterance.rate = rateRef.current;
      utterance.pitch = 1.0;
      utterance.volume = 1;

      // Store in ref & global set to prevent browser garbage collection bug in Chrome
      previewUtteranceRef.current = utterance;
      globalActiveUtterances.add(utterance);

      utterance.onstart = () => {
        if (previewTokenRef.current === token) {
          setPreviewingVoiceURI(voice.voiceURI);
        }
      };

      utterance.onend = () => {
        if (previewTokenRef.current === token) {
          globalActiveUtterances.delete(utterance);
          previewUtteranceRef.current = null;
          setPreviewingVoiceURI(null);
        }
      };

      utterance.onerror = () => {
        if (previewTokenRef.current === token) {
          globalActiveUtterances.delete(utterance);
          previewUtteranceRef.current = null;
          setPreviewingVoiceURI(null);
        }
      };

      setPreviewingVoiceURI(voice.voiceURI);
      try {
        if (synth.paused) {
          try {
            synth.resume();
          } catch {
            // ignore
          }
        }
        synth.speak(utterance);
      } catch (err) {
        console.warn('[useBrowserTTS] previewVoice speak error:', err);
        globalActiveUtterances.delete(utterance);
        previewUtteranceRef.current = null;
        setPreviewingVoiceURI(null);
      }
    },
    [previewingVoiceURI, stop]
  );

  const speak = useCallback(
    (text: string, playingId: string): boolean => {
      if (
        typeof window === 'undefined' ||
        !('speechSynthesis' in window) ||
        !text.trim()
      ) {
        return false;
      }

      const cleanText = sanitizeTTSText(text);
      if (!cleanText) return false;

      const synth = window.speechSynthesis;

      // Invalidate any active play or preview session
      const token = playTokenRef.current + 1;
      playTokenRef.current = token;
      previewTokenRef.current += 1;

      if (safetyTimerRef.current) {
        clearTimeout(safetyTimerRef.current);
        safetyTimerRef.current = null;
      }

      if (activeUtteranceRef.current) {
        activeUtteranceRef.current.onstart = null;
        activeUtteranceRef.current.onend = null;
        activeUtteranceRef.current.onerror = null;
        activeUtteranceRef.current.onboundary = null;
        activeUtteranceRef.current = null;
      }

      if (previewUtteranceRef.current) {
        previewUtteranceRef.current.onstart = null;
        previewUtteranceRef.current.onend = null;
        previewUtteranceRef.current.onerror = null;
        previewUtteranceRef.current = null;
      }
      setPreviewingVoiceURI(null);
      globalActiveUtterances.clear();

      // Check whether existing speech is queued or active
      const hadOngoingSpeech = Boolean(synth.speaking || synth.pending);
      if (hadOngoingSpeech) {
        try {
          synth.cancel();
        } catch {
          // ignore
        }
      }

      // Unpause if Chromium speech engine was left in an idle paused state
      if (synth.paused) {
        try {
          synth.resume();
        } catch {
          // ignore
        }
      }

      const utterance = new SpeechSynthesisUtterance(cleanText);

      // CRITICAL: Hold in ref and global set so Chromium V8 engine does not garbage collect it mid-utterance
      activeUtteranceRef.current = utterance;
      globalActiveUtterances.add(utterance);

      let availableVoices = voicesRef.current;
      if (!availableVoices || availableVoices.length === 0) {
        availableVoices = sortEnglishVoices(synth.getVoices());
        voicesRef.current = availableVoices;
      }

      // Always resolve voice from live synth.getVoices() to ensure fresh C++ native voice handles
      const liveVoices = synth.getVoices();
      const candidateList = liveVoices.length > 0 ? liveVoices : availableVoices;
      const selected =
        resolveMatchingVoice(selectedVoiceRef.current, candidateList) ??
        resolveMatchingVoice(selectedVoiceRef.current, availableVoices) ??
        candidateList.find(isEdgeNaturalVoice) ??
        candidateList[0];

      if (selected) {
        utterance.voice = selected;
        utterance.lang = selected.lang || 'en-US';
      } else {
        utterance.lang = 'en-US';
      }

      utterance.rate = rateRef.current;
      utterance.pitch = 1.0;
      utterance.volume = 1;

      const finishUtterance = () => {
        if (playTokenRef.current !== token) return;
        if (safetyTimerRef.current) {
          clearTimeout(safetyTimerRef.current);
          safetyTimerRef.current = null;
        }
        globalActiveUtterances.delete(utterance);
        if (activeUtteranceRef.current === utterance) {
          activeUtteranceRef.current = null;
        }
        setIsSpeaking(false);
        setActivePlayingId(null);
        setActiveCharIndex(-1);
      };

      utterance.onstart = () => {
        if (playTokenRef.current !== token) return;
        setIsSpeaking(true);
        setActivePlayingId(playingId);
      };

      utterance.onboundary = (event) => {
        if (playTokenRef.current !== token) return;
        if (event.name === 'word' || event.name === 'sentence') {
          setActiveCharIndex(event.charIndex);
        }
      };

      utterance.onend = () => {
        finishUtterance();
      };

      let hasRetriedWithSelected = false;
      let hasRetriedWithDefault = false;

      utterance.onerror = (event) => {
        if (playTokenRef.current !== token) return;

        // If cloud natural voice encounters network or synthesis error, retry with the selected voice first
        if (event.error === 'synthesis-failed' && !hasRetriedWithSelected) {
          hasRetriedWithSelected = true;
          console.warn('[useBrowserTTS] Synthesis failed for selected voice, retrying with fresh handle');
          try {
            if (synth.paused) {
              try { synth.resume(); } catch {}
            }
            const freshVoices = synth.getVoices();
            const freshList = freshVoices.length > 0 ? freshVoices : availableVoices;
            const freshSelected =
              resolveMatchingVoice(selectedVoiceRef.current, freshList) ?? selected;

            const retryUtterance = new SpeechSynthesisUtterance(cleanText);
            if (freshSelected) {
              retryUtterance.voice = freshSelected;
              retryUtterance.lang = freshSelected.lang || 'en-US';
            } else {
              retryUtterance.lang = 'en-US';
            }
            retryUtterance.rate = rateRef.current;
            retryUtterance.pitch = 1.0;
            retryUtterance.volume = 1;

            activeUtteranceRef.current = retryUtterance;
            globalActiveUtterances.add(retryUtterance);

            retryUtterance.onstart = utterance.onstart;
            retryUtterance.onboundary = utterance.onboundary;
            retryUtterance.onend = () => {
              globalActiveUtterances.delete(retryUtterance);
              finishUtterance();
            };
            retryUtterance.onerror = (retryEvent) => {
              globalActiveUtterances.delete(retryUtterance);
              // Tier 2: Only if retry with selected voice also fails, use local fallback
              if (retryEvent.error === 'synthesis-failed' && !hasRetriedWithDefault) {
                hasRetriedWithDefault = true;
                console.warn('[useBrowserTTS] Retry with selected voice also failed, falling back to local voice');
                try {
                  const fallbackVoice = findLocalFallbackVoice(freshList);
                  const fallback = new SpeechSynthesisUtterance(cleanText);
                  if (fallbackVoice) {
                    fallback.voice = fallbackVoice;
                    fallback.lang = fallbackVoice.lang || 'en-US';
                  } else {
                    fallback.lang = 'en-US';
                  }
                  fallback.rate = rateRef.current;
                  fallback.pitch = 1.0;
                  fallback.volume = 1;
                  activeUtteranceRef.current = fallback;
                  globalActiveUtterances.add(fallback);
                  fallback.onstart = utterance.onstart;
                  fallback.onboundary = utterance.onboundary;
                  fallback.onend = () => {
                    globalActiveUtterances.delete(fallback);
                    finishUtterance();
                  };
                  fallback.onerror = () => {
                    globalActiveUtterances.delete(fallback);
                    finishUtterance();
                  };
                  if (synth.paused) {
                    try { synth.resume(); } catch {}
                  }
                  synth.speak(fallback);
                  return;
                } catch {
                  // fall through
                }
              }
              finishUtterance();
            };

            setTimeout(() => {
              if (playTokenRef.current === token) {
                try {
                  if (synth.paused) {
                    try { synth.resume(); } catch {}
                  }
                  synth.speak(retryUtterance);
                } catch (retrySpeakErr) {
                  console.warn('[useBrowserTTS] Retry speak error:', retrySpeakErr);
                  finishUtterance();
                }
              }
            }, 60);
            return;
          } catch (retrySetupErr) {
            console.warn('[useBrowserTTS] Failed setting up selected voice retry:', retrySetupErr);
          }
        }

        if (event.error !== 'interrupted' && event.error !== 'canceled') {
          console.warn('[useBrowserTTS] Synthesis error:', event.error);
        }

        finishUtterance();
      };

      // Set active ID immediately for responsive UI feedback
      setActivePlayingId(playingId);
      setActiveCharIndex(-1);
      setIsSpeaking(true);

      // Failsafe watchdog timer: in case browser drops onend/onerror completely
      const wordCount = cleanText.split(/\s+/).length;
      const safetyTimeoutMs = Math.max(8000, (wordCount / (1.2 * rateRef.current)) * 1000 + 4000);
      safetyTimerRef.current = setTimeout(() => {
        if (playTokenRef.current !== token) return;
        if (!synth.speaking) {
          finishUtterance();
        }
      }, safetyTimeoutMs);

      const executeSpeak = () => {
        if (playTokenRef.current !== token) return;
        try {
          if (synth.paused) {
            try {
              synth.resume();
            } catch {
              // ignore
            }
          }
          synth.speak(utterance);
        } catch (err) {
          console.warn('[useBrowserTTS] synth.speak error:', err);
          finishUtterance();
        }
      };

      if (hadOngoingSpeech) {
        // Microtask delay after synth.cancel() prevents Chromium IPC cancellation race from destroying new utterance
        setTimeout(executeSpeak, 25);
      } else {
        executeSpeak();
      }

      return true;
    },
    []
  );

  // Chrome 15s freeze keepalive watchdog
  useEffect(() => {
    if (!isSpeaking) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const interval = setInterval(() => {
      const synth = window.speechSynthesis;
      if (synth.speaking && !synth.paused) {
        try {
          synth.pause();
          synth.resume();
        } catch {
          // ignore
        }
      }
    }, 8000);
    return () => clearInterval(interval);
  }, [isSpeaking]);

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
