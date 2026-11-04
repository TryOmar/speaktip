'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const VOICE_STORAGE_KEY = 'vc_tts_voice';
const RATE_STORAGE_KEY = 'vc_tts_rate';

export interface BrowserTTSRateOption {
  value: number;
  label: string;
}

export const TTS_RATES: BrowserTTSRateOption[] = [
  { value: 0.85, label: '0.85x Slow' },
  { value: 1, label: '1.0x Normal' },
  { value: 1.15, label: '1.15x Fast' },
];

export function isEdgeNaturalVoice(voice: SpeechSynthesisVoice): boolean {
  return /Natural|Online/i.test(voice.name);
}

export function isPremiumVoice(voice: SpeechSynthesisVoice): boolean {
  return /Google|Apple/i.test(voice.name) || !voice.localService;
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
  return voices
    .filter((voice) => voice.lang.toLowerCase().startsWith('en'))
    .sort(compareVoices);
}

function pickDefaultVoice(voices: SpeechSynthesisVoice[]): string {
  if (voices.length === 0) return '';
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
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [activePlayingId, setActivePlayingId] = useState<string | null>(null);
  const [activeCharIndex, setActiveCharIndex] = useState(-1);
  const [isSupported, setIsSupported] = useState(true);

  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const selectedVoiceRef = useRef('');
  const rateRef = useRef(1);
  const playTokenRef = useRef(0);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setIsSupported(false);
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
      const next = storedIsAvailable ? stored! : pickDefaultVoice(english);
      selectedVoiceRef.current = next;
      setSelectedVoiceURIState(next);

      const storedRate = readStoredRate();
      rateRef.current = storedRate;
      setRateState(storedRate);
    };

    load();
    synth.addEventListener?.('voiceschanged', load);
    // Chromium sometimes populates the voice list after the event listener is
    // attached, so make a couple of short retries as well.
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
      const token = playTokenRef.current + 1;
      playTokenRef.current = token;

      const utterance = new SpeechSynthesisUtterance(text);
      const selected =
        voicesRef.current.find(
          (voice) => voice.voiceURI === selectedVoiceRef.current
        ) ?? voicesRef.current[0];

      if (selected) {
        utterance.voice = selected;
        utterance.lang = selected.lang;
      }
      utterance.rate = rateRef.current;
      utterance.pitch = 1;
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

  const edgeNaturalCount = useMemo(
    () => voices.filter(isEdgeNaturalVoice).length,
    [voices]
  );

  return {
    voices,
    selectedVoiceURI,
    setSelectedVoiceURI,
    selectedVoice,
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
