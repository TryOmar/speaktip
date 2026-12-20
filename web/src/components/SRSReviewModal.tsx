'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  X,
  Volume2,
  Mic,
  MicOff,
  CheckCircle,
  Clock,
  Sparkles,
  RotateCw,
  Trophy,
} from 'lucide-react';
import { evaluateShadowing } from '@/lib/coach/shadowingScorer';
import { calculateSM2, deriveSRSQuality } from '@/lib/coach/srsAlgorithm';
import { useOptionalTTS } from '@/components/TTSProvider';

export interface SRSCardItem {
  id: string;
  promptText: string;
  targetText: string;
  clozeText?: string | null;
  repetitionNumber: number;
  easinessFactor: number;
  intervalDays: number;
  dueDate: string | number;
  lapsesCount?: number;
  utteranceId?: string;
  category?: string;
  reason?: string;
  nativeAlternative?: string;
}

interface SpeechRecognitionResultItem {
  transcript: string;
}

interface SpeechRecognitionResultList {
  length: number;
  [index: number]: { [index: number]: SpeechRecognitionResultItem; isFinal: boolean };
}

interface SpeechRecognitionEvent {
  resultIndex: number;
  results: SpeechRecognitionResultList;
}

interface BrowserSpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SRSReviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  userId?: string;
  initialItems?: SRSCardItem[];
  title?: string;
  subtitle?: string;
  emptyMessage?: string;
  onItemPracticed?: (result: {
    id: string;
    utteranceId?: string;
    targetText: string;
    accuracyPercent: number;
    isPassed: boolean;
  }) => void;
}

export function SRSReviewModal({
  isOpen,
  onClose,
  userId = 'local_user',
  initialItems,
  title,
  subtitle,
  emptyMessage,
  onItemPracticed,
}: SRSReviewModalProps) {
  const tts = useOptionalTTS();
  const [items, setItems] = useState<SRSCardItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [spokenText, setSpokenText] = useState('');
  const [showAnswer, setShowAnswer] = useState(false);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [passedCount, setPassedCount] = useState(0);
  const [accuracy, setAccuracy] = useState<number | null>(null);

  const recognitionRef = useRef<BrowserSpeechRecognitionInstance | null>(null);
  const startTimeRef = useRef<number>(0);

  // Fetch due cards from server when no initial items provided
  const fetchQueue = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/srs?userId=${encodeURIComponent(userId)}`);
      const data = await res.json();
      if (data.success) {
        const combined = [...(data.dueReviews || []), ...(data.newItems || [])];
        setItems(combined);
        setCurrentIndex(0);
        setShowAnswer(false);
        setSpokenText('');
        setAccuracy(null);
      }
    } catch (err) {
      console.error('Failed to load SRS queue:', err);
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!isOpen) return;

    if (initialItems !== undefined) {
      const timer = setTimeout(() => {
        setItems(initialItems);
        setCurrentIndex(0);
        setShowAnswer(false);
        setSpokenText('');
        setAccuracy(null);
        setIsLoading(false);
      }, 0);
      return () => clearTimeout(timer);
    }

    let active = true;
    const timer = setTimeout(() => {
      if (active) {
        fetchQueue();
      }
    }, 0);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [isOpen, initialItems, fetchQueue]);

  const currentCard = items[currentIndex];

  // Play audio of target phrasing via TTS
  const playTargetAudio = (text: string) => {
    if (tts) {
      tts.speak(text, currentCard ? `srs_${currentCard.id}` : 'srs_preview');
      return;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 0.9;
    window.speechSynthesis.speak(utterance);
  };

  // Speech Recognition for practice attempt
  const toggleRecording = () => {
    if (isRecording) {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
      setIsRecording(false);
      return;
    }

    if (typeof window === 'undefined') return;
    const win = window as unknown as Record<string, new () => BrowserSpeechRecognitionInstance>;
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      alert('Speech Recognition is not supported. You can click "Show Answer" to evaluate yourself.');
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang = 'en-US';

      startTimeRef.current = Date.now();
      setIsRecording(true);

      let finalTranscript = '';
      rec.onresult = (event: SpeechRecognitionEvent) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          if (event.results[i].isFinal) {
            finalTranscript += event.results[i][0].transcript;
          } else {
            interim += event.results[i][0].transcript;
          }
        }
        setSpokenText(finalTranscript || interim);
      };

      rec.onend = () => {
        setIsRecording(false);
        if (finalTranscript.trim().length > 0 && currentCard) {
          const evalResult = evaluateShadowing(currentCard.targetText, finalTranscript.trim());
          setAccuracy(evalResult.accuracyPercent);
          setShowAnswer(true);
        }
      };

      rec.onerror = () => {
        setIsRecording(false);
      };

      recognitionRef.current = rec;
      rec.start();
    } catch (err) {
      console.error('Error starting recognition:', err);
      setIsRecording(false);
    }
  };

  // Submit review score (q in 1..5)
  const submitReview = async (quality: number) => {
    if (!currentCard) return;

    try {
      // 1. Submit to SRS table if this is a tracked SRS card
      if (currentCard.id && !currentCard.id.startsWith('journal_')) {
        await fetch('/api/srs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'review',
            srsItemId: currentCard.id,
            quality,
            accuracyPercent: accuracy ?? undefined,
          }),
        });
      }

      // 2. Determine utteranceId and pass status
      const utteranceId =
        currentCard.utteranceId ||
        (currentCard.id.startsWith('journal_') ? currentCard.id.replace('journal_', '') : undefined);

      const finalAccuracy = accuracy !== null ? accuracy : quality >= 4 ? 90 : quality === 3 ? 75 : 50;
      const isPassed = quality >= 3 || (accuracy !== null && accuracy >= 70);

      // 3. Record shadowing attempt so journal marks it as passed / practiced!
      if (utteranceId) {
        try {
          await fetch('/api/shadowing', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              utteranceId,
              targetText: currentCard.targetText,
              spokenText: spokenText || currentCard.targetText,
              accuracyPercent: finalAccuracy,
              isPassed,
            }),
          });
        } catch (err) {
          console.warn('Failed to record shadowing attempt:', err);
        }
      }

      onItemPracticed?.({
        id: currentCard.id,
        utteranceId,
        targetText: currentCard.targetText,
        accuracyPercent: finalAccuracy,
        isPassed,
      });

      setReviewedCount((prev) => prev + 1);
      if (quality >= 3) {
        setPassedCount((prev) => prev + 1);
      }

      // Move to next card
      setCurrentIndex((prev) => prev + 1);
      setShowAnswer(false);
      setSpokenText('');
      setAccuracy(null);
    } catch (err) {
      console.error('Failed to submit review:', err);
    }
  };

  if (!isOpen) return null;

  const isCompleted = !isLoading && items.length > 0 && currentIndex >= items.length;
  const isEmpty = !isLoading && items.length === 0;

  // Interval preview calculations for response buttons
  const calculateIntervalPreview = (q: number): string => {
    if (!currentCard) return '+1d';
    const next = calculateSM2({
      repetitionNumber: currentCard.repetitionNumber,
      easinessFactor: currentCard.easinessFactor,
      intervalDays: currentCard.intervalDays,
      quality: q,
    });
    return `+${next.intervalDays}d`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
      <div className="w-full max-w-xl rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="p-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between bg-zinc-50 dark:bg-zinc-900/50">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 text-sm flex items-center gap-2">
                {title || 'Spaced Repetition Drills (SM-2)'}
                {items.length > 0 && !isCompleted && (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 font-normal">
                    {currentIndex + 1} of {items.length}
                  </span>
                )}
              </h3>
              <p className="text-xs text-zinc-500">{subtitle || 'SuperMemo SM-2 memory retention engine'}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto flex-1 flex flex-col justify-center">
          {isLoading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-zinc-400">
              <RotateCw className="w-8 h-8 animate-spin text-emerald-500" />
              <p className="text-sm">Loading review cards...</p>
            </div>
          ) : isEmpty ? (
            <div className="py-12 flex flex-col items-center justify-center text-center">
              <CheckCircle className="w-12 h-12 text-emerald-500 mb-3" />
              <h4 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                All caught up!
              </h4>
              <p className="text-xs text-zinc-500 max-w-sm mt-1">
                {emptyMessage ||
                  'You have 0 due reviews scheduled. Star any phrase during practice to queue it for future spaced repetition drills.'}
              </p>
            </div>
          ) : isCompleted ? (
            <div className="py-8 flex flex-col items-center justify-center text-center">
              <Trophy className="w-12 h-12 text-amber-500 mb-3 animate-bounce" />
              <h4 className="text-lg font-bold text-zinc-900 dark:text-zinc-100">
                Session Complete!
              </h4>
              <p className="text-xs text-zinc-500 mt-1">
                You reviewed {reviewedCount} cards with {Math.round((passedCount / Math.max(1, reviewedCount)) * 100)}% retention rate.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-6 px-6 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm transition-colors"
              >
                Done
              </button>
            </div>
          ) : currentCard ? (
            <div className="space-y-6">
              {/* Card Question / Cloze */}
              <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 text-center space-y-3">
                <div className="flex items-center justify-center gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Recall Correct Native Phrasing
                  </span>
                  {currentCard.category && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase bg-amber-500/10 text-amber-600 dark:text-amber-400">
                      {currentCard.category}
                    </span>
                  )}
                </div>
                <p className="text-base font-medium text-zinc-900 dark:text-zinc-100">
                  {currentCard.clozeText || currentCard.promptText}
                </p>
                <div className="flex items-center justify-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => playTargetAudio(currentCard.targetText)}
                    className="px-3 py-1 text-xs rounded-full bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-300 dark:hover:bg-zinc-700 transition-colors flex items-center gap-1.5"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    Audio Hint
                  </button>
                </div>
              </div>

              {/* Speech Input & Needleman-Wunsch Scoring */}
              <div className="flex flex-col items-center gap-3">
                <button
                  type="button"
                  onClick={toggleRecording}
                  className={`px-5 py-2.5 rounded-full font-medium text-sm transition-all flex items-center gap-2 shadow-xs ${
                    isRecording
                      ? 'bg-rose-600 text-white animate-pulse'
                      : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  }`}
                >
                  {isRecording ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                  {isRecording ? 'Listening... (Speak Now)' : 'Record Speech Recall'}
                </button>

                {spokenText && (
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 italic">
                    &ldquo;{spokenText}&rdquo;
                  </p>
                )}

                {accuracy !== null && (
                  <div className="text-xs font-semibold px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle className="w-3.5 h-3.5" />
                    Acoustic Accuracy: {accuracy}% (Auto Score: {deriveSRSQuality({ accuracyPercent: accuracy })})
                  </div>
                )}
              </div>

              {/* Reveal Answer Section */}
              {!showAnswer ? (
                <div className="text-center pt-2">
                  <button
                    type="button"
                    onClick={() => setShowAnswer(true)}
                    className="text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 underline font-medium"
                  >
                    Reveal Answer & Self-Assess
                  </button>
                </div>
              ) : (
                <div className="space-y-4 pt-2 animate-in fade-in">
                  {/* Target text revealed */}
                  <div className="p-3.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-center space-y-1.5">
                    <span className="text-[10px] uppercase font-bold text-emerald-600 dark:text-emerald-400 block">
                      Correct Target Phrasing
                    </span>
                    <p className="text-sm font-semibold text-emerald-950 dark:text-emerald-100">
                      {currentCard.targetText}
                    </p>
                    {currentCard.reason && (
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 pt-1">
                        <span className="font-medium text-emerald-700 dark:text-emerald-300">Why:</span> {currentCard.reason}
                      </p>
                    )}
                    {currentCard.nativeAlternative && (
                      <p className="text-xs text-amber-700 dark:text-amber-300 pt-1">
                        <span className="font-medium">More native:</span> {currentCard.nativeAlternative}
                      </p>
                    )}
                  </div>

                  {/* 4-Button Anki-style response bar */}
                  <div className="grid grid-cols-4 gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => submitReview(1)}
                      className="flex flex-col items-center justify-center p-2.5 rounded-lg border border-rose-200 dark:border-rose-900/40 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/50 transition-colors"
                    >
                      <span className="text-xs font-bold">Again</span>
                      <span className="text-[10px] opacity-75">{calculateIntervalPreview(1)}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => submitReview(2)}
                      className="flex flex-col items-center justify-center p-2.5 rounded-lg border border-amber-200 dark:border-amber-900/40 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-950/50 transition-colors"
                    >
                      <span className="text-xs font-bold">Hard</span>
                      <span className="text-[10px] opacity-75">{calculateIntervalPreview(2)}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => submitReview(4)}
                      className="flex flex-col items-center justify-center p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 transition-colors"
                    >
                      <span className="text-xs font-bold">Good</span>
                      <span className="text-[10px] opacity-75">{calculateIntervalPreview(4)}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => submitReview(5)}
                      className="flex flex-col items-center justify-center p-2.5 rounded-lg border border-blue-200 dark:border-blue-900/40 bg-blue-50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-950/50 transition-colors"
                    >
                      <span className="text-xs font-bold">Easy</span>
                      <span className="text-[10px] opacity-75">{calculateIntervalPreview(5)}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>

        {/* Modal Footer */}
        <div className="p-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 text-xs text-zinc-400 flex items-center justify-between">
          <span className="flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            SuperMemo SM-2 Interval Modeling
          </span>
          {currentCard && (
            <span>
              Interval: {currentCard.intervalDays}d | EF: {currentCard.easinessFactor.toFixed(2)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
