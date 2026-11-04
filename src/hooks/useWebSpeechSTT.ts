'use client';

import { useState, useEffect, useRef, useCallback } from 'react';

interface SpeechRecognitionResultItem {
  transcript: string;
  confidence?: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  [index: number]: SpeechRecognitionResultItem;
  length: number;
}

interface SpeechRecognitionResultListLike {
  [index: number]: SpeechRecognitionResultLike;
  length: number;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  onsoundstart: (() => void) | null;
  onspeechstart: (() => void) | null;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

interface WakeLockSentinelLike {
  release(): Promise<void>;
}

declare global {
  interface Window {
    __activeWebSpeechInstance?: SpeechRecognitionInstance;
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

interface UseWebSpeechSTTOptions {
  onFinalUtterance: (text: string, startMs?: number, endMs?: number) => void;
  getRecordingOffsetMs?: () => number;
  lang?: string;
  enabled?: boolean;
}

const PREROLL_MS = 500;
const POSTROLL_MS = 300;
const SILENCE_FLUSH_MS = 850;
const MAX_CLAUSE_WORDS = 18;
const HARD_CLAUSE_WORDS = 16;

function wordsOf(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

function isFillerOnly(text: string): boolean {
  const cleaned = text.toLowerCase().replace(/[^a-z\s']/g, '').trim();
  return /^(um+|uh+|er+|ah+|hmm+|mm+|like|you know|i mean)$/i.test(cleaned);
}

interface ClauseBoundary {
  wordCount: number;
}

function findClauseBoundary(text: string): ClauseBoundary | null {
  const words = wordsOf(text);
  if (words.length < 6) return null;

  for (let index = 0; index < words.length; index++) {
    if (/[.!?]["')\]]?$/.test(words[index]) && index + 1 >= 4) {
      return { wordCount: index + 1 };
    }
  }

  const strongMarkers =
    /\s+(and then|but|so|because|however|therefore|which means)\s+/i;
  const strongMatch = strongMarkers.exec(text);
  if (strongMatch) {
    const leading = wordsOf(text.slice(0, strongMatch.index)).length;
    if (leading >= 4 && words.length - leading >= 3) {
      return { wordCount: leading };
    }
  }

  const plainMarkers = /\s+(and|or)\s+/i;
  const plainMatch = plainMarkers.exec(text);
  if (plainMatch) {
    const leading = wordsOf(text.slice(0, plainMatch.index)).length;
    if (leading >= 7 && words.length - leading >= 4) {
      return { wordCount: leading };
    }
  }

  if (words.length >= MAX_CLAUSE_WORDS) {
    return { wordCount: HARD_CLAUSE_WORDS };
  }

  return null;
}

function teardownRecognitionInstance(instance: SpeechRecognitionInstance | null | undefined) {
  if (!instance) return;
  try {
    instance.onstart = null;
    instance.onresult = null;
    instance.onerror = null;
    instance.onend = null;
    instance.onsoundstart = null;
    instance.onspeechstart = null;
  } catch {
    // ignore
  }
  try {
    instance.abort();
  } catch {
    // ignore
  }
  try {
    instance.stop();
  } catch {
    // ignore
  }
}

export function useWebSpeechSTT({
  onFinalUtterance,
  getRecordingOffsetMs,
  lang = 'en-US',
  enabled = true,
}: UseWebSpeechSTTOptions) {
  const [isListening, setIsListening] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [isSupported] = useState(() => {
    if (typeof window === 'undefined') return true;
    return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  });
  const [errorMessage, setErrorMessage] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    if (!window.SpeechRecognition && !window.webkitSpeechRecognition) {
      return 'Web Speech API is not supported in this browser. Please use Google Chrome or Microsoft Edge.';
    }
    return null;
  });

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const wantsToListenRef = useRef(false);
  const isEngineActiveRef = useRef(false);
  const isExplicitStopRef = useRef(false);
  const onFinalCallbackRef = useRef(onFinalUtterance);
  const getOffsetRef = useRef(getRecordingOffsetMs);
  const langRef = useRef(lang);
  const enabledRef = useRef(enabled);

  const speechOnsetMsRef = useRef<number | null>(null);
  const emittedWordCountRef = useRef(0);
  const interimTextRef = useRef('');
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restartTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stabilityTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const watchdogIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const consecutiveRestartFailuresRef = useRef(0);
  const lastActivityTimestampRef = useRef(0);
  const lastErrorRef = useRef<string | null>(null);
  const recognitionGenerationRef = useRef(0);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const createAndStartInstanceRef = useRef<(reason?: string) => void>(() => {});
  const scheduleRestartRef = useRef<(reason: string) => void>(() => {});

  useEffect(() => {
    onFinalCallbackRef.current = onFinalUtterance;
  }, [onFinalUtterance]);

  useEffect(() => {
    getOffsetRef.current = getRecordingOffsetMs;
  }, [getRecordingOffsetMs]);

  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  }, []);

  const clearRestartTimeout = useCallback(() => {
    if (restartTimeoutRef.current) {
      clearTimeout(restartTimeoutRef.current);
      restartTimeoutRef.current = null;
    }
  }, []);

  const clearStabilityTimer = useCallback(() => {
    if (stabilityTimerRef.current) {
      clearTimeout(stabilityTimerRef.current);
      stabilityTimerRef.current = null;
    }
  }, []);

  const emitClause = useCallback(
    (text: string, wordCount: number, endOffsetMs: number) => {
      const trimmed = text.trim();
      if (!trimmed || wordCount <= 0) return;

      const now = Math.max(endOffsetMs, 0);
      const onset =
        speechOnsetMsRef.current !== null
          ? speechOnsetMsRef.current
          : Math.max(0, now - 1000);

      const safeStartMs = Math.max(0, onset - PREROLL_MS);
      const safeEndMs = Math.max(safeStartMs + 400, now + POSTROLL_MS);

      speechOnsetMsRef.current = null;
      emittedWordCountRef.current += wordCount;
      clearSilenceTimer();

      onFinalCallbackRef.current(trimmed, Math.round(safeStartMs), Math.round(safeEndMs));
    },
    [clearSilenceTimer]
  );

  const flushPending = useCallback(
    (minimumWords: number) => {
      const pending = interimTextRef.current.trim();
      if (!pending) return;
      const words = wordsOf(pending);
      if (words.length < minimumWords) return;
      if (words.length === 1 && isFillerOnly(words[0])) return;

      const offset = getOffsetRef.current ? getOffsetRef.current() : 0;
      emitClause(pending, words.length, offset);
      interimTextRef.current = '';
      setInterimText('');
    },
    [emitClause]
  );

  const flushPendingInterimBeforeRestart = useCallback(() => {
    const pending = interimTextRef.current.trim();
    if (!pending) return;
    const words = wordsOf(pending);
    if (words.length === 1 && isFillerOnly(words[0])) {
      interimTextRef.current = '';
      setInterimText('');
      return;
    }
    if (words.length > 0) {
      const offset = getOffsetRef.current ? getOffsetRef.current() : 0;
      emitClause(pending, words.length, offset);
      interimTextRef.current = '';
      setInterimText('');
    }
  }, [emitClause]);

  const resetTranscriptState = useCallback(() => {
    clearSilenceTimer();
    emittedWordCountRef.current = 0;
    speechOnsetMsRef.current = null;
    interimTextRef.current = '';
    setInterimText('');
  }, [clearSilenceTimer]);

  const requestWakeLock = async () => {
    if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
      try {
        if (!wakeLockRef.current) {
          const navWakeLock = (
            navigator as unknown as {
              wakeLock?: { request(type: string): Promise<WakeLockSentinelLike> };
            }
          ).wakeLock;
          if (navWakeLock) {
            wakeLockRef.current = await navWakeLock.request('screen');
          }
        }
      } catch {
        // ignore
      }
    }
  };

  const releaseWakeLock = async () => {
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
      } catch {
        // ignore
      }
      wakeLockRef.current = null;
    }
  };

  const scheduleRestart = useCallback((reason: string) => {
    if (!wantsToListenRef.current || !enabledRef.current || isExplicitStopRef.current) {
      setIsListening(false);
      return;
    }

    clearRestartTimeout();
    clearStabilityTimer();

    // Respect offline status
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setErrorMessage('Network connection lost. Waiting for connection...');
      restartTimeoutRef.current = setTimeout(() => {
        scheduleRestartRef.current('offline-retry');
      }, 3000);
      return;
    }

    consecutiveRestartFailuresRef.current += 1;

    if (consecutiveRestartFailuresRef.current > 12) {
      setErrorMessage('Microphone session could not be maintained due to network limits. Please restart session.');
      wantsToListenRef.current = false;
      isEngineActiveRef.current = false;
      setIsListening(false);
      return;
    }

    const wasNetworkError =
      lastErrorRef.current === 'network' || lastErrorRef.current === 'audio-capture';
    const failures = consecutiveRestartFailuresRef.current;

    // Network errors wait longer (1.2s to 5s) to allow Chromium speech socket to clear cleanly.
    const delay = wasNetworkError
      ? Math.min(1200 * Math.pow(1.5, failures), 5000)
      : failures === 1
        ? 150
        : Math.min(300 * Math.pow(1.4, failures), 3000);

    setIsListening(true);

    restartTimeoutRef.current = setTimeout(() => {
      restartTimeoutRef.current = null;
      if (wantsToListenRef.current && enabledRef.current && !isExplicitStopRef.current) {
        createAndStartInstanceRef.current(`retry-${failures}-${reason}`);
      }
    }, delay);
  }, [clearRestartTimeout, clearStabilityTimer]);

  useEffect(() => {
    scheduleRestartRef.current = scheduleRestart;
  }, [scheduleRestart]);

  const createAndStartInstance = useCallback((_reason: string = 'normal') => {
    void _reason;
    if (typeof window === 'undefined') return;
    if (!wantsToListenRef.current || !enabledRef.current) return;

    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setErrorMessage('Speech recognition is supported only in Chrome or Edge.');
      return;
    }

    // Comprehensive global & local teardown to prevent concurrent socket collisions
    if (recognitionRef.current) {
      teardownRecognitionInstance(recognitionRef.current);
      recognitionRef.current = null;
    }
    if (window.__activeWebSpeechInstance) {
      teardownRecognitionInstance(window.__activeWebSpeechInstance);
      window.__activeWebSpeechInstance = undefined;
    }

    const generation = recognitionGenerationRef.current + 1;
    recognitionGenerationRef.current = generation;
    isEngineActiveRef.current = false;
    clearRestartTimeout();
    clearStabilityTimer();
    lastErrorRef.current = null;

    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = langRef.current;
      recognition.maxAlternatives = 1;

      const markSpeechOnset = () => {
        lastActivityTimestampRef.current = Date.now();
        if (speechOnsetMsRef.current === null) {
          speechOnsetMsRef.current = getOffsetRef.current ? getOffsetRef.current() : 0;
        }
      };

      recognition.onsoundstart = markSpeechOnset;
      recognition.onspeechstart = markSpeechOnset;

      recognition.onstart = () => {
        if (generation !== recognitionGenerationRef.current) return;
        isEngineActiveRef.current = true;
        setIsListening(true);
        lastActivityTimestampRef.current = Date.now();
        void requestWakeLock();

        // Start stability timer: only reset failure counter if session survives 5s without error
        clearStabilityTimer();
        stabilityTimerRef.current = setTimeout(() => {
          stabilityTimerRef.current = null;
          if (generation === recognitionGenerationRef.current) {
            consecutiveRestartFailuresRef.current = 0;
          }
        }, 5000);
      };

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        if (generation !== recognitionGenerationRef.current || isExplicitStopRef.current) {
          return;
        }
        lastActivityTimestampRef.current = Date.now();
        consecutiveRestartFailuresRef.current = 0; // Successful result resets error count immediately

        const nowOffset = getOffsetRef.current ? getOffsetRef.current() : 0;
        const results = Array.from({ length: event.results.length }, (_, i) => event.results[i]);

        let finalText = '';
        let interim = '';
        let hasNewFinal = false;

        for (let index = 0; index < results.length; index++) {
          const result = results[index];
          const transcript = result?.[0]?.transcript?.trim() ?? '';
          if (!transcript) continue;

          if (result.isFinal) {
            finalText = finalText ? `${finalText} ${transcript}` : transcript;
            if (index >= event.resultIndex) hasNewFinal = true;
          } else {
            interim = interim ? `${interim} ${transcript}` : transcript;
          }
        }

        const allText = [finalText, interim].filter(Boolean).join(' ');
        const allWords = wordsOf(allText);
        const pendingWords = allWords.slice(emittedWordCountRef.current);
        const pendingText = pendingWords.join(' ');

        if (pendingWords.length > 0 && speechOnsetMsRef.current === null) {
          speechOnsetMsRef.current = Math.max(0, nowOffset - 650);
        }

        interimTextRef.current = pendingText;
        setInterimText(pendingText);

        if (hasNewFinal) {
          clearSilenceTimer();
          const finalWords = wordsOf(finalText);
          const pendingFinalWords = finalWords.slice(emittedWordCountRef.current);

          if (pendingFinalWords.length > 1 || (pendingFinalWords.length === 1 && !isFillerOnly(pendingFinalWords[0]))) {
            const finalRemainder = pendingFinalWords.join(' ');
            emitClause(finalRemainder, pendingFinalWords.length, nowOffset);
          }

          const remainingWords = allWords.slice(emittedWordCountRef.current);
          const remainingText = remainingWords.join(' ');
          interimTextRef.current = remainingText;
          setInterimText(remainingText);
          return;
        }

        if (pendingWords.length === 0) return;

        const boundary = findClauseBoundary(pendingText);
        if (boundary) {
          const clause = pendingWords.slice(0, boundary.wordCount).join(' ');
          emitClause(clause, boundary.wordCount, nowOffset);
          const remainingText = pendingWords.slice(boundary.wordCount).join(' ');
          interimTextRef.current = remainingText;
          setInterimText(remainingText);
          return;
        }

        clearSilenceTimer();
        silenceTimerRef.current = setTimeout(() => {
          silenceTimerRef.current = null;
          if (
            generation !== recognitionGenerationRef.current ||
            isExplicitStopRef.current
          ) {
            return;
          }
          flushPending(3);
        }, SILENCE_FLUSH_MS);
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (generation !== recognitionGenerationRef.current) return;
        if (event.error === 'no-speech' || event.error === 'aborted') {
          return;
        }
        lastErrorRef.current = event.error;

        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setErrorMessage(
            'Microphone access was denied. Please allow microphone permission in your browser.'
          );
          wantsToListenRef.current = false;
          isEngineActiveRef.current = false;
          setIsListening(false);
          isExplicitStopRef.current = true;
          return;
        }
        // Do NOT call scheduleRestart here. Let onend handle the single scheduled restart.
      };

      recognition.onend = () => {
        if (generation !== recognitionGenerationRef.current) return;
        isEngineActiveRef.current = false;
        clearStabilityTimer();

        flushPendingInterimBeforeRestart();

        if (!wantsToListenRef.current || isExplicitStopRef.current || !enabledRef.current) {
          setIsListening(false);
          clearSilenceTimer();
          resetTranscriptState();
          return;
        }

        // Single restart gate via onend
        scheduleRestart('onend-auto-recover');
      };

      recognitionRef.current = recognition;
      window.__activeWebSpeechInstance = recognition;

      try {
        recognition.start();
      } catch (err) {
        console.warn('recognition.start() sync exception:', err);
        scheduleRestart('start-exception');
      }
    } catch (error: unknown) {
      console.error('Failed to instantiate speech recognition:', error);
      const message = error instanceof Error ? error.message : 'Could not start microphone';
      setErrorMessage(message);
      setIsListening(false);
      isEngineActiveRef.current = false;
    }
  }, [clearRestartTimeout, clearSilenceTimer, clearStabilityTimer, emitClause, flushPending, flushPendingInterimBeforeRestart, resetTranscriptState, scheduleRestart]);

  useEffect(() => {
    createAndStartInstanceRef.current = createAndStartInstance;
  }, [createAndStartInstance]);

  const startListening = useCallback(() => {
    if (typeof window === 'undefined') return;
    isExplicitStopRef.current = false;
    wantsToListenRef.current = true;
    setErrorMessage(null);

    resetTranscriptState();
    createAndStartInstance('user-start');

    if (!watchdogIntervalRef.current) {
      watchdogIntervalRef.current = setInterval(() => {
        if (!wantsToListenRef.current || !enabledRef.current || isExplicitStopRef.current) {
          return;
        }

        const now = Date.now();
        const inactiveDuration = now - lastActivityTimestampRef.current;

        // Do not interrupt active backoff timers
        if (restartTimeoutRef.current) {
          return;
        }

        if (!isEngineActiveRef.current) {
          scheduleRestart('watchdog-revive-dead-engine');
          return;
        }

        // Proactive idle refresh at 55s before Chrome's 60s hard cutoff
        if (isEngineActiveRef.current && inactiveDuration > 55000 && lastErrorRef.current === null) {
          if (interimTextRef.current.trim() === '') {
            lastActivityTimestampRef.current = now;
            createAndStartInstance('watchdog-proactive-refresh');
          }
        }
      }, 5000);
    }
  }, [createAndStartInstance, resetTranscriptState, scheduleRestart]);

  const stopListening = useCallback(() => {
    isExplicitStopRef.current = true;
    wantsToListenRef.current = false;
    isEngineActiveRef.current = false;
    flushPending(1);
    clearSilenceTimer();
    clearRestartTimeout();
    clearStabilityTimer();

    if (watchdogIntervalRef.current) {
      clearInterval(watchdogIntervalRef.current);
      watchdogIntervalRef.current = null;
    }

    if (recognitionRef.current) {
      teardownRecognitionInstance(recognitionRef.current);
      recognitionRef.current = null;
    }
    if (window.__activeWebSpeechInstance) {
      teardownRecognitionInstance(window.__activeWebSpeechInstance);
      window.__activeWebSpeechInstance = undefined;
    }

    void releaseWakeLock();
    setIsListening(false);
    resetTranscriptState();
  }, [clearRestartTimeout, clearSilenceTimer, clearStabilityTimer, flushPending, resetTranscriptState]);

  useEffect(() => {
    enabledRef.current = enabled;
    if (!enabled && wantsToListenRef.current) {
      stopListening();
    }
  }, [enabled, stopListening]);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void requestWakeLock();
        if (wantsToListenRef.current && enabledRef.current && !isExplicitStopRef.current) {
          if (!isEngineActiveRef.current && !restartTimeoutRef.current) {
            createAndStartInstance('visibility-resumed');
          }
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [createAndStartInstance]);

  useEffect(() => {
    return () => {
      isExplicitStopRef.current = true;
      wantsToListenRef.current = false;
      isEngineActiveRef.current = false;
      clearSilenceTimer();
      clearRestartTimeout();
      clearStabilityTimer();

      if (watchdogIntervalRef.current) {
        clearInterval(watchdogIntervalRef.current);
        watchdogIntervalRef.current = null;
      }

      if (recognitionRef.current) {
        teardownRecognitionInstance(recognitionRef.current);
        recognitionRef.current = null;
      }
      if (window.__activeWebSpeechInstance) {
        teardownRecognitionInstance(window.__activeWebSpeechInstance);
        window.__activeWebSpeechInstance = undefined;
      }

      void releaseWakeLock();
    };
  }, [clearRestartTimeout, clearSilenceTimer, clearStabilityTimer]);

  return {
    isListening,
    interimText,
    isSupported,
    errorMessage,
    startListening,
    stopListening,
    toggleListening,
  };
}
