'use client';

import { useState, useEffect, useRef, useCallback } from 'react';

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

/**
 * Finds a safe place to flush a leading clause while the learner keeps
 * speaking. The remaining words stay in the live interim buffer and become
 * the next block, so nothing is duplicated.
 */
function findClauseBoundary(text: string): ClauseBoundary | null {
  const words = wordsOf(text);
  if (words.length < 6) return null;

  // A real sentence ending is the strongest signal.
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

export function useWebSpeechSTT({
  onFinalUtterance,
  getRecordingOffsetMs,
  lang = 'en-US',
  enabled = true,
}: UseWebSpeechSTTOptions) {
  const [isListening, setIsListening] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [isSupported, setIsSupported] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const recognitionRef = useRef<any>(null);
  const isExplicitStopRef = useRef(false);
  const onFinalCallbackRef = useRef(onFinalUtterance);
  const getOffsetRef = useRef(getRecordingOffsetMs);
  const enabledRef = useRef(enabled);

  const speechOnsetMsRef = useRef<number | null>(null);
  const emittedWordCountRef = useRef(0);
  const interimTextRef = useRef('');
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isListeningRef = useRef(false);
  const recognitionGenerationRef = useRef(0);

  useEffect(() => {
    onFinalCallbackRef.current = onFinalUtterance;
  }, [onFinalUtterance]);

  useEffect(() => {
    getOffsetRef.current = getRecordingOffsetMs;
  }, [getRecordingOffsetMs]);

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  useEffect(() => {
    isListeningRef.current = isListening;
  }, [isListening]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const SpeechRecognition =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (!SpeechRecognition) {
        setIsSupported(false);
        setErrorMessage(
          'Web Speech API is not supported in this browser. Please use Google Chrome or Microsoft Edge.'
        );
      }
    }
  }, []);

  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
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

      // Mandatory pre-roll and a short tail. Without the pre-roll the first
      // 1-2 words are already gone by the time Web Speech emits onresult.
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

  const resetTranscriptState = useCallback(() => {
    clearSilenceTimer();
    emittedWordCountRef.current = 0;
    speechOnsetMsRef.current = null;
    interimTextRef.current = '';
    setInterimText('');
  }, [clearSilenceTimer]);

  const startListening = useCallback(() => {
    if (typeof window === 'undefined') return;

    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setIsSupported(false);
      setErrorMessage('Speech recognition is supported only in Chrome or Edge.');
      return;
    }

    const previousRecognition = recognitionRef.current;
    if (previousRecognition) {
      // Detach handlers before aborting so a late onend cannot restart the
      // old recognizer after the new one has started.
      previousRecognition.onresult = null;
      previousRecognition.onend = null;
      previousRecognition.onerror = null;
      previousRecognition.onsoundstart = null;
      previousRecognition.onspeechstart = null;
      try {
        previousRecognition.abort();
      } catch {
        // ignore
      }
    }

    const generation = recognitionGenerationRef.current + 1;
    recognitionGenerationRef.current = generation;

    clearSilenceTimer();
    emittedWordCountRef.current = 0;
    speechOnsetMsRef.current = null;
    interimTextRef.current = '';
    setInterimText('');
    setErrorMessage(null);

    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = lang;
      recognition.maxAlternatives = 1;

      isExplicitStopRef.current = false;

      const markSpeechOnset = () => {
        if (speechOnsetMsRef.current === null) {
          speechOnsetMsRef.current = getOffsetRef.current ? getOffsetRef.current() : 0;
        }
      };

      recognition.onsoundstart = markSpeechOnset;
      recognition.onspeechstart = markSpeechOnset;

      recognition.onstart = () => {
        if (generation !== recognitionGenerationRef.current) return;
        setIsListening(true);
        isListeningRef.current = true;
      };

      recognition.onresult = (event: any) => {
        if (generation !== recognitionGenerationRef.current || isExplicitStopRef.current) {
          return;
        }
        const nowOffset = getOffsetRef.current ? getOffsetRef.current() : 0;
        const results = Array.from(event.results as ArrayLike<any>);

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

          if (pendingFinalWords.length > 0) {
            const finalRemainder = pendingFinalWords.join(' ');
            if (pendingFinalWords.length > 1 || !isFillerOnly(finalRemainder)) {
              emitClause(finalRemainder, pendingFinalWords.length, nowOffset);
            }
          }

          const remainingWords = allWords.slice(emittedWordCountRef.current);
          const remainingText = remainingWords.join(' ');
          interimTextRef.current = remainingText;
          setInterimText(remainingText);
          return;
        }

        if (pendingWords.length === 0) return;

        // Instant clause block while the learner keeps speaking.
        const boundary = findClauseBoundary(pendingText);
        if (boundary) {
          const clause = pendingWords.slice(0, boundary.wordCount).join(' ');
          emitClause(clause, boundary.wordCount, nowOffset);
          const remainingText = pendingWords.slice(boundary.wordCount).join(' ');
          interimTextRef.current = remainingText;
          setInterimText(remainingText);
          return;
        }

        // A natural pause is the second commit signal. Keep the recognizer
        // running so the next sentence starts immediately.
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

      recognition.onerror = (event: any) => {
        if (generation !== recognitionGenerationRef.current) return;
        if (event.error === 'no-speech' || event.error === 'aborted') {
          return;
        }
        if (event.error === 'not-allowed') {
          setErrorMessage(
            'Microphone access was denied. Please allow microphone permission in your browser.'
          );
          setIsListening(false);
          isListeningRef.current = false;
          isExplicitStopRef.current = true;
          return;
        }
        console.warn('SpeechRecognition event error:', event.error);
      };

      recognition.onend = () => {
        if (generation !== recognitionGenerationRef.current) return;
        if (!isExplicitStopRef.current && enabledRef.current) {
          // Commit anything still in the interim buffer before restarting the
          // recognizer (Chrome ends sessions periodically during long speech).
          flushPending(2);
          resetTranscriptState();
          window.setTimeout(() => {
            if (
              generation === recognitionGenerationRef.current &&
              !isExplicitStopRef.current &&
              enabledRef.current
            ) {
              try {
                recognition.start();
              } catch {
                setIsListening(false);
                isListeningRef.current = false;
              }
            }
          }, 120);
        } else {
          setIsListening(false);
          isListeningRef.current = false;
          clearSilenceTimer();
          interimTextRef.current = '';
          setInterimText('');
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (error: any) {
      console.error('Failed to start speech recognition:', error);
      setErrorMessage(error?.message || 'Could not start microphone');
      setIsListening(false);
      isListeningRef.current = false;
    }
  }, [lang, emitClause, clearSilenceTimer, flushPending, resetTranscriptState]);

  const stopListening = useCallback(() => {
    isExplicitStopRef.current = true;
    flushPending(2);
    clearSilenceTimer();

    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
    }

    setIsListening(false);
    isListeningRef.current = false;
    interimTextRef.current = '';
    setInterimText('');
  }, [clearSilenceTimer, flushPending]);

  const toggleListening = useCallback(() => {
    if (isListeningRef.current) {
      stopListening();
    } else {
      startListening();
    }
  }, [startListening, stopListening]);

  useEffect(() => {
    return () => {
      isExplicitStopRef.current = true;
      clearSilenceTimer();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
      }
    };
  }, [clearSilenceTimer]);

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
