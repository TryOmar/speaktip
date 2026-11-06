'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Info, Mic, Sparkles } from 'lucide-react';
import { useWebSpeechSTT } from '@/hooks/useWebSpeechSTT';
import { useVoiceRecorder } from '@/hooks/useVoiceRecorder';
import { useTTS } from '@/components/TTSProvider';
import { AudioReviewPlayer } from '@/components/AudioReviewPlayer';
import { LiveTranscriptionCard } from '@/components/LiveTranscriptionCard';
import { PracticeScriptReader } from '@/components/PracticeScriptReader';
import { SentenceBlockCard } from '@/components/SentenceBlockCard';
import { StudioControlBar } from '@/components/StudioControlBar';
import { Collapse } from '@/components/ui/Collapse';
import { soundCue } from '@/lib/sound/cues';
import { extensionFromMime } from '@/lib/audio/format';
import type { CoachFeedback, SentenceBlock } from '@/lib/coach/types';
import {
  backendStore,
  coachModeStore,
  langStore,
  modelStore,
  soundStore,
  usePreference,
} from '@/lib/preferences';

function createTempId(): string {
  return `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

interface CoachResult {
  utteranceId: string;
  clause: string;
  feedback: CoachFeedback;
  audioStartMs?: number | null;
  audioEndMs?: number | null;
  timestamp?: string;
}

const TEST_VOICE_EVENT = 'voice-coach:test-voice';
const FILLER_REGEX = /\b(um+|uh+|er+|ah+|like|you know|basically|actually|so yeah|i mean)\b/gi;

export default function PracticePage() {
  const [items, setItems] = useState<SentenceBlock[]>([]);
  const [scriptText, setScriptText] = useState('');
  const [isUploadingAudio, setIsUploadingAudio] = useState(false);
  const [activeVoiceBlockId, setActiveVoiceBlockId] = useState<string | null>(
    null
  );
  const [isPracticeRecording, setIsPracticeRecording] = useState(false);
  const [mainSessionPaused, setMainSessionPaused] = useState(false);
  const [teleprompterOpen, setTeleprompterOpen] = useState(false);
  const [uploadError, setUploadError] = useState<{
    is413: boolean;
    message: string;
    blob: Blob;
    downloadUrl: string;
    filename: string;
  } | null>(null);
  const uploadErrorRef = useRef(uploadError);
  useEffect(() => {
    uploadErrorRef.current = uploadError;
  }, [uploadError]);

  useEffect(() => {
    return () => {
      if (uploadErrorRef.current?.downloadUrl) {
        URL.revokeObjectURL(uploadErrorRef.current.downloadUrl);
      }
    };
  }, []);

  const sessionIdRef = useRef('');
  const uploadedRecordingRef = useRef<{
    recordingId: string;
    audioUrl: string;
    sessionId: string;
  } | null>(null);
  const takeBlockIdsRef = useRef<Set<string>>(new Set());
  const takeUtterancesRef = useRef<
    Array<{ utteranceId: string; audioStartMs?: number; audioEndMs?: number }>
  >([]);
  const itemsRef = useRef<SentenceBlock[]>([]);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  // Settings from localStorage (live) and the server (API key).
  const backend = usePreference(backendStore).value;
  const model = usePreference(modelStore).value;
  const coachMode = usePreference(coachModeStore).value;
  const lang = usePreference(langStore).value;
  const soundEnabled = usePreference(soundStore).value;
  const [apiKey, setApiKey] = useState('');

  const {
    isRecording: recorderIsRecording,
    isPaused: recorderIsPaused,
    recordingDuration,
    audioUrl: recordingAudioUrl,
    stream: recordingStream,
    startRecording,
    stopRecording,
    pauseRecording,
    resumeRecording,
    resetRecording,
    stopRecorderForFallback,
    getRecordingOffsetMs,
    getLiveRecordingUrl,
  } = useVoiceRecorder();
  const tts = useTTS();

  const [recorderWarningBanner, setRecorderWarningBanner] = useState<string | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);

  const practiceModeRef = useRef(false);
  const mainSessionPausedRef = useRef(false);
  const pausedRecorderForPracticeRef = useRef(false);
  const wasListeningBeforePracticeRef = useRef(false);
  const resumeAfterTtsRef = useRef(false);
  const ttsWasSpeakingRef = useRef(false);

  useEffect(() => {
    fetch('/api/settings')
      .then((res) => res.json())
      .then((data) => {
        let hasLocalKey = false;
        if (typeof window !== 'undefined') {
          const savedKey = localStorage.getItem('voice_coach_groq_api_key')?.trim();
          if (savedKey) {
            setApiKey(savedKey);
            hasLocalKey = true;
          }
        }
        const hasGroq = Boolean(data?.hasGroqKey) || hasLocalKey;
        const hasOllama = Boolean(data?.hasOllama);
        setShowOnboarding(!hasGroq && !hasOllama);
      })
      .catch((err) => {
        console.warn('Could not sync settings:', err);
        if (typeof window !== 'undefined') {
          const savedKey = localStorage.getItem('voice_coach_groq_api_key')?.trim();
          if (savedKey) {
            setApiKey(savedKey);
            setShowOnboarding(false);
            return;
          }
        }
        setShowOnboarding(true);
      });

    if (!sessionIdRef.current) {
      sessionIdRef.current = `sess_${Date.now()}`;
    }
  }, []);

  const evaluateSentence = useCallback(
    async (
      text: string,
      startMs: number,
      endMs: number,
      tempId: string,
      liveAudioUrl: string | null
    ) => {
      try {
        const recentContext = itemsRef.current
          .slice(0, 3)
          .map((item) => item.original)
          .reverse();

        const res = await fetch('/api/coach', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text,
            backend,
            model,
            mode: coachMode,
            recentContext,
            apiKey: apiKey || undefined,
            sessionId: sessionIdRef.current || undefined,
            audioStartMs: Math.round(startMs),
            audioEndMs: Math.round(endMs),
            clientUtteranceId: tempId,
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.error) {
          throw new Error(data.error || `Coach request failed (${res.status})`);
        }

        const results: CoachResult[] = Array.isArray(data.results)
          ? data.results.filter((result: CoachResult) => !!result?.feedback)
          : [];

        if (results.length === 0) {
          setItems((prev) =>
            prev.map((item) =>
              item.id === tempId
                ? {
                    ...item,
                    status: 'error',
                    errorMessage:
                      'This block did not contain enough speech to evaluate.',
                  }
                : item
            )
          );
          return;
        }

        const hasError = results.some(
          (result) => result.feedback.has_error
        );

        for (const result of results) {
          takeUtterancesRef.current.push({
            utteranceId: result.utteranceId,
            audioStartMs:
              typeof result.audioStartMs === 'number'
                ? result.audioStartMs
                : Math.round(startMs),
            audioEndMs:
              typeof result.audioEndMs === 'number'
                ? result.audioEndMs
                : Math.round(endMs),
          });
        }

        setItems((prev) => {
          const index = prev.findIndex((item) => item.id === tempId);
          if (index < 0) return prev;

          const existing = prev[index];
          const replacements: SentenceBlock[] = results.map(
            (result, resultIndex) => {
              const resultStart =
                typeof result.audioStartMs === 'number'
                  ? result.audioStartMs
                  : Math.round(startMs);
              const resultEnd =
                typeof result.audioEndMs === 'number'
                  ? result.audioEndMs
                  : Math.round(endMs);
              const id =
                resultIndex === 0 ? tempId : `${tempId}_${resultIndex}`;

              if (resultIndex > 0) takeBlockIdsRef.current.add(id);

              return {
                id,
                utteranceId: result.utteranceId,
                original: result.clause,
                feedback: result.feedback,
                status: 'ready',
                audioStartMs: resultStart,
                audioEndMs: Math.max(resultStart + 250, resultEnd),
                audioUrl: existing.audioUrl ?? null,
                liveAudioUrl: existing.liveAudioUrl ?? liveAudioUrl,
                timestamp: result.timestamp ?? new Date().toISOString(),
                isStarred: existing.isStarred,
              };
            }
          );

          // If multiple clauses were produced, order them so that the later clause
          // appears on top in newest-first order
          const orderedReplacements =
            replacements.length > 1 ? [...replacements].reverse() : replacements;

          const next = [...prev];
          next.splice(index, 1, ...orderedReplacements);
          return next;
        });

        if (hasError && soundEnabled) {
          soundCue.playCorrectionChime();
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : null;
        console.error('Coaching API failed:', error);
        setItems((prev) =>
          prev.map((item) =>
            item.id === tempId
              ? {
                  ...item,
                  status: 'error',
                  errorMessage:
                    message ||
                    'Could not reach the coaching engine. Is the API key configured?',
                }
              : item
          )
        );
      }
    },
    [apiKey, backend, coachMode, model, soundEnabled]
  );

  const handleFinalUtterance = useCallback(
    (text: string, startMs?: number, endMs?: number) => {
      const clean = text.trim();
      if (!clean) return;

      if (!sessionIdRef.current) {
        sessionIdRef.current = `sess_${Date.now()}`;
      }

      const tempId = createTempId();
      takeBlockIdsRef.current.add(tempId);

      const start = typeof startMs === 'number' ? startMs : 0;
      const end =
        typeof endMs === 'number' ? Math.max(endMs, start + 400) : start + 900;

      // Do NOT create composite blobs synchronously on every sentence.
      // Audio URLs are generated on-demand when the user clicks Play, eliminating O(N^2) memory leaks.
      const optimistic: SentenceBlock = {
        id: tempId,
        original: clean,
        feedback: null,
        status: 'evaluating',
        audioStartMs: Math.round(start),
        audioEndMs: Math.round(end),
        audioUrl: null,
        liveAudioUrl: null,
        timestamp: new Date().toISOString(),
        isStarred: false,
      };

      setItems((prev) => [optimistic, ...prev]);
      void evaluateSentence(clean, start, end, tempId, null);
    },
    [evaluateSentence]
  );

  const pendingRecorderStartRef = useRef(false);
  const recorderStartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerDelayedRecorderStart = useCallback(
    (delayMs = 350) => {
      if (!pendingRecorderStartRef.current) return;
      if (recorderStartTimerRef.current) {
        clearTimeout(recorderStartTimerRef.current);
        recorderStartTimerRef.current = null;
      }
      recorderStartTimerRef.current = setTimeout(() => {
        recorderStartTimerRef.current = null;
        if (pendingRecorderStartRef.current) {
          pendingRecorderStartRef.current = false;
          void startRecording().catch((recErr) => {
            console.warn(
              'Voice recorder start failed, continuing with STT:',
              recErr
            );
          });
        }
      }, delayMs);
    },
    [startRecording]
  );

  const handleAudioCaptureContention = useCallback(() => {
    console.warn('[Page] Microphone contention detected; stopping recorder stream for STT');
    pendingRecorderStartRef.current = false;
    if (recorderStartTimerRef.current) {
      clearTimeout(recorderStartTimerRef.current);
      recorderStartTimerRef.current = null;
    }
    stopRecorderForFallback();
    setRecorderWarningBanner(
      'Audio playback recording disabled due to microphone sharing limits—live transcription and coaching remain active.'
    );
  }, [stopRecorderForFallback]);

  const handleAudioStarted = useCallback(() => {
    if (pendingRecorderStartRef.current) {
      // STT hardware audio capture locked (onaudiostart confirmed);
      // wait 350ms device stabilization delay before starting background MediaRecorder
      triggerDelayedRecorderStart(350);
    }
  }, [triggerDelayedRecorderStart]);

  useEffect(() => {
    return () => {
      pendingRecorderStartRef.current = false;
      if (recorderStartTimerRef.current) {
        clearTimeout(recorderStartTimerRef.current);
        recorderStartTimerRef.current = null;
      }
    };
  }, []);

  const {
    isListening,
    phase: sttPhase,
    interimText,
    draftText,
    isSupported,
    errorMessage,
    startListening,
    stopListening,
    resetEngine,
  } = useWebSpeechSTT({
    onFinalUtterance: handleFinalUtterance,
    getRecordingOffsetMs,
    onAudioCaptureContention: handleAudioCaptureContention,
    onAudioStarted: handleAudioStarted,
    audioStream: recordingStream,
    lang,
  });


  const pauseMainSessionForPractice = useCallback((): boolean => {
    if (mainSessionPausedRef.current) return true;

    pendingRecorderStartRef.current = false;
    if (recorderStartTimerRef.current) {
      clearTimeout(recorderStartTimerRef.current);
      recorderStartTimerRef.current = null;
    }

    let pausedAnything = false;

    const isSttActive =
      isListening ||
      sttPhase === 'starting' ||
      sttPhase === 'recovering' ||
      sttPhase === 'live';

    if (isSttActive) {
      wasListeningBeforePracticeRef.current = true;
      stopListening();
      pausedAnything = true;
    }

    if (recorderIsRecording && !recorderIsPaused) {
      pauseRecording();
      pausedRecorderForPracticeRef.current = true;
      pausedAnything = true;
    }

    if (pausedAnything) {
      mainSessionPausedRef.current = true;
      setMainSessionPaused(true);
    }

    return pausedAnything;
  }, [
    isListening,
    sttPhase,
    stopListening,
    recorderIsPaused,
    recorderIsRecording,
    pauseRecording,
  ]);

  const resumeMainSessionAfterPractice = useCallback(() => {
    if (!mainSessionPausedRef.current) return;

    if (pausedRecorderForPracticeRef.current) {
      resumeRecording();
      pausedRecorderForPracticeRef.current = false;
    }

    if (wasListeningBeforePracticeRef.current) {
      startListening();
      wasListeningBeforePracticeRef.current = false;
    }

    mainSessionPausedRef.current = false;
    setMainSessionPaused(false);
  }, [startListening, resumeRecording]);

  const handleSpeak = useCallback(
    (text: string, playingId: string) => {
      if (!text.trim()) return;
      setActiveVoiceBlockId(null);
      const paused = pauseMainSessionForPractice();
      resumeAfterTtsRef.current = paused && !practiceModeRef.current;

      const started = tts.speak(text, playingId);
      if (!started) {
        resumeAfterTtsRef.current = false;
        if (!practiceModeRef.current) resumeMainSessionAfterPractice();
      }
    },
    [pauseMainSessionForPractice, resumeMainSessionAfterPractice, tts]
  );

  useEffect(() => {
    const handleTestVoice = (event: Event) => {
      const custom = event as CustomEvent<{ text?: string }>;
      event.preventDefault();
      const text = custom.detail?.text ?? '';
      if (text) handleSpeak(text, 'voice-test');
    };

    window.addEventListener(TEST_VOICE_EVENT, handleTestVoice);
    return () => window.removeEventListener(TEST_VOICE_EVENT, handleTestVoice);
  }, [handleSpeak]);

  useEffect(() => {
    if (tts.isSpeaking) {
      ttsWasSpeakingRef.current = true;
      return;
    }

    if (ttsWasSpeakingRef.current) {
      ttsWasSpeakingRef.current = false;
      if (resumeAfterTtsRef.current) {
        resumeAfterTtsRef.current = false;
        if (!practiceModeRef.current) {
          resumeMainSessionAfterPractice();
        }
      }
    }
  }, [tts.isSpeaking, resumeMainSessionAfterPractice]);

  const handleShadowRecordingStart = useCallback(() => {
    practiceModeRef.current = true;
    setIsPracticeRecording(true);
    pauseMainSessionForPractice();
  }, [pauseMainSessionForPractice]);

  const handleShadowRecordingStop = useCallback(() => {
    practiceModeRef.current = false;
    setIsPracticeRecording(false);
    tts.stop();
    resumeAfterTtsRef.current = false;
    resumeMainSessionAfterPractice();
  }, [resumeMainSessionAfterPractice, tts]);

  const handlePlayVoice = useCallback(
    (blockId: string | null) => {
      setActiveVoiceBlockId(blockId);
      if (blockId) {
        const liveUrl = getLiveRecordingUrl();
        setItems((currentItems) =>
          currentItems.map((item) => {
            if (item.id === blockId) {
              return {
                ...item,
                liveAudioUrl: item.audioUrl ?? liveUrl ?? item.liveAudioUrl,
              };
            }
            return item;
          })
        );
      }
    },
    [getLiveRecordingUrl]
  );

  const handleToggleMic = async () => {
    if (isPracticeRecording || tts.isSpeaking) return;

    const isStopping =
      isListening ||
      sttPhase === 'starting' ||
      sttPhase === 'recovering' ||
      recorderIsRecording;

    if (isStopping) {
      pendingRecorderStartRef.current = false;
      if (recorderStartTimerRef.current) {
        clearTimeout(recorderStartTimerRef.current);
        recorderStartTimerRef.current = null;
      }
      if (isSupported) {
        stopListening();
      }
      if (soundEnabled) soundCue.playMicStop();

      const takeBlockIds = new Set(takeBlockIdsRef.current);
      const takeUtterances = [...takeUtterancesRef.current];

      try {
        const result = await stopRecording();
        if (result.url) {
          setItems((prev) =>
            prev.map((item) =>
              takeBlockIds.has(item.id)
                ? { ...item, audioUrl: result.url }
                : item
            )
          );
        }

        if (result.blob && result.blob.size > 0) {
          setIsUploadingAudio(true);
          const uploadSessionId = sessionIdRef.current;
          uploadedRecordingRef.current = null;

          const ext = extensionFromMime(result.blob.type || result.mimeType);
          const formData = new FormData();
          formData.append('audio', result.blob, `recording.${ext}`);
          formData.append('sessionId', uploadSessionId);
          formData.append(
            'durationSeconds',
            result.durationSeconds.toString()
          );
          if (takeUtterances.length > 0) {
            formData.append(
              'utteranceUpdates',
              JSON.stringify(takeUtterances)
            );
          }

          fetch('/api/recordings', {
            method: 'POST',
            body: formData,
          })
            .then(async (res) => {
              if (res.status === 413) {
                const downloadUrl = URL.createObjectURL(result.blob);
                setUploadError({
                  is413: true,
                  message:
                    'Recording exceeds the 25 MB server upload limit. You can download the take directly to your device.',
                  blob: result.blob,
                  downloadUrl,
                  filename: `take_${Date.now()}.${ext}`,
                });
                return null;
              }
              if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(
                  errData.error || `Upload failed with status ${res.status}`
                );
              }
              return res.json();
            })
            .then((uploadData) => {
              if (!uploadData) return;
              if (uploadData.recordingId) {
                uploadedRecordingRef.current = {
                  recordingId: uploadData.recordingId,
                  audioUrl: uploadData.audioUrl ?? '',
                  sessionId: uploadSessionId,
                };
              }
              if (uploadData.audioUrl) {
                setItems((prev) =>
                  prev.map((item) =>
                    takeBlockIds.has(item.id)
                      ? { ...item, audioUrl: uploadData.audioUrl }
                      : item
                  )
                );
              }
            })
            .catch((err) =>
              console.warn('Could not auto-upload recording:', err)
            )
            .finally(() => setIsUploadingAudio(false));
        }
      } catch (err) {
        console.warn('Voice recording stop error:', err);
      }
    } else {
      if (!sessionIdRef.current) {
        sessionIdRef.current = `sess_${Date.now()}`;
      }
      takeBlockIdsRef.current = new Set();
      takeUtterancesRef.current = [];
      setActiveVoiceBlockId(null);
      setRecorderWarningBanner(null);
      if (uploadError?.downloadUrl) {
        URL.revokeObjectURL(uploadError.downloadUrl);
      }
      setUploadError(null);

      if (!isSupported) {
        // Non-Chromium fallback: record audio directly without Web Speech STT errors
        if (soundEnabled) soundCue.playMicStart();
        void startRecording().catch((recErr) => {
          console.warn('Voice recorder start failed:', recErr);
          setRecorderWarningBanner(
            'Could not access microphone: ' +
              (recErr?.message || String(recErr))
          );
        });
      } else {
        // Phase 1: Start STT synchronously and immediately on click!
        startListening();

        if (soundEnabled) soundCue.playMicStart();

        // Decouple getUserMedia hardware initialization to eliminate post-refresh routing collision:
        // Delay startRecording until STT fires onaudiostart (+ 350ms stabilization delay) or 3000ms safety fallback
        pendingRecorderStartRef.current = true;
        triggerDelayedRecorderStart(3000);
      }
    }
  };

  const handleResetSession = () => {
    if (uploadError?.downloadUrl) {
      URL.revokeObjectURL(uploadError.downloadUrl);
    }
    setUploadError(null);
    const uploaded = uploadedRecordingRef.current;
    if (uploaded?.recordingId) {
      const { recordingId } = uploaded;
      void fetch(`/api/recordings/${recordingId}`, {
        method: 'DELETE',
      }).catch((err) =>
        console.warn('Could not delete abandoned recording:', err)
      );
    }
    uploadedRecordingRef.current = null;

    pendingRecorderStartRef.current = false;
    if (recorderStartTimerRef.current) {
      clearTimeout(recorderStartTimerRef.current);
      recorderStartTimerRef.current = null;
    }

    tts.stop();
    resumeAfterTtsRef.current = false;
    practiceModeRef.current = false;
    mainSessionPausedRef.current = false;
    pausedRecorderForPracticeRef.current = false;
    wasListeningBeforePracticeRef.current = false;
    setIsPracticeRecording(false);
    setMainSessionPaused(false);
    setRecorderWarningBanner(null);

    resetEngine();
    resetRecording();
    setItems([]);
    takeBlockIdsRef.current = new Set();
    takeUtterancesRef.current = [];
    sessionIdRef.current = `sess_${Date.now()}`;
    setActiveVoiceBlockId(null);
  };

  const handleToggleStar = useCallback(async (block: SentenceBlock) => {
    if (!block.utteranceId) return;
    const nextStarred = !block.isStarred;

    setItems((prev) =>
      prev.map((item) =>
        item.id === block.id ? { ...item, isStarred: nextStarred } : item
      )
    );

    try {
      const res = await fetch('/api/journal', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          utteranceId: block.utteranceId,
          isStarred: nextStarred,
        }),
      });
      if (!res.ok) throw new Error(`Star request failed (${res.status})`);
    } catch (err) {
      console.error('Failed to toggle star:', err);
      setItems((prev) =>
        prev.map((item) =>
          item.id === block.id ? { ...item, isStarred: !nextStarred } : item
        )
      );
    }
  }, []);

  const handleRetry = useCallback(
    (block: SentenceBlock) => {
      const nextId = createTempId();
      takeBlockIdsRef.current.add(nextId);

      setItems((prev) =>
        prev.map((item) =>
          item.id === block.id
            ? {
                ...item,
                id: nextId,
                utteranceId: undefined,
                status: 'evaluating',
                feedback: null,
                errorMessage: undefined,
              }
            : item
        )
      );

      void evaluateSentence(
        block.original,
        block.audioStartMs,
        block.audioEndMs,
        nextId,
        block.liveAudioUrl ?? null
      );
    },
    [evaluateSentence]
  );

  const readyItems = items.filter(
    (item) => item.status === 'ready' && !!item.feedback
  );
  const sessionErrors = readyItems.filter(
    (item) => item.feedback?.has_error
  ).length;
  const accuracyRate =
    readyItems.length > 0
      ? Math.round(
          ((readyItems.length - sessionErrors) / readyItems.length) * 100
        )
      : null;
  const isProcessing = items.some((item) => item.status === 'evaluating');

  const totalSessionWords = useMemo(() => {
    let count = 0;
    for (const item of items) {
      count += item.original.trim().split(/\s+/).filter(Boolean).length;
    }
    if (interimText.trim()) {
      count += interimText.trim().split(/\s+/).filter(Boolean).length;
    }
    return count;
  }, [items, interimText]);

  const wordsPerMinute = useMemo(() => {
    if (recordingDuration < 4 || totalSessionWords < 3) return null;
    return Math.round((totalSessionWords / recordingDuration) * 60);
  }, [recordingDuration, totalSessionWords]);

  const fillerCount = useMemo(() => {
    let count = 0;
    for (const item of items) {
      const matches = item.original.match(FILLER_REGEX);
      if (matches) count += matches.length;
    }
    return count;
  }, [items]);

  const audioMarkers = useMemo(() => {
    return items
      .filter((item) => typeof item.audioStartMs === 'number' && item.audioStartMs >= 0)
      .map((item) => ({
        startMs: item.audioStartMs,
        hasError: Boolean(item.feedback?.has_error),
        label: item.feedback?.has_error
          ? `Correction: ${item.feedback.category || 'Error'}`
          : 'Accurate delivery',
      }));
  }, [items]);

  const listeningLabel = tts.isSpeaking
    ? 'AI voice playing, main mic paused'
    : isPracticeRecording
      ? 'Shadowing active, main mic paused'
      : mainSessionPaused
        ? 'Main mic paused for practice'
        : isListening
          ? 'Live microphone, speak naturally'
          : 'Microphone paused';

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pb-8 pt-5 sm:px-6 sm:pt-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          Practice room
        </h1>
        <p className="mt-1 text-sm text-muted">
          Record a take, review each sentence, then shadow the native phrasing.
        </p>
      </div>

      {showOnboarding && (
        <div
          role="region"
          aria-label="First-time setup guidance"
          className="mt-4 flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/10 p-3.5 text-xs text-ink sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <p className="font-semibold text-ink">Welcome to Voice Coach!</p>
              <p className="mt-0.5 text-muted">
                Configure a Groq API key or connect local Ollama in Settings to enable real-time coaching.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              href="/settings"
              className="inline-flex items-center justify-center rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-ink shadow-sm transition-opacity hover:opacity-90"
            >
              Open Settings
            </Link>
            <button
              type="button"
              onClick={() => setShowOnboarding(false)}
              className="inline-flex items-center justify-center rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-ground hover:text-ink"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="mt-4 sm:mt-5">
        <StudioControlBar
          isListening={isListening}
          phase={sttPhase}
          isSupported={isSupported}
          isSpeaking={tts.isSpeaking}
          isPracticeRecording={isPracticeRecording}
          isMainPaused={mainSessionPaused}
          isProcessing={isProcessing}
          isUploadingAudio={isUploadingAudio}
          isRecording={recorderIsRecording}
          isRecorderPaused={recorderIsPaused}
          recordingDuration={recordingDuration}
          stream={recordingStream}
          interimText={interimText}
          accuracyRate={accuracyRate}
          sentenceCount={items.length}
          wordsPerMinute={wordsPerMinute}
          fillerCount={fillerCount}
          teleprompterOpen={teleprompterOpen}
          onToggleTeleprompter={() =>
            setTeleprompterOpen((open) => !open)
          }
          onToggleMic={handleToggleMic}
          errorMessage={isSupported ? errorMessage : null}
        >
          <AudioReviewPlayer
            audioUrl={recordingAudioUrl}
            isRecording={recorderIsRecording}
            recordingDuration={recordingDuration}
            markers={audioMarkers}
            onReset={handleResetSession}
          />
        </StudioControlBar>
      </div>

      {uploadError && (
        <div
          role="alert"
          aria-live="assertive"
          className="mt-3 flex flex-col gap-3 rounded-xl border border-warning/40 bg-warning/10 p-3.5 text-xs text-ink sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-warning"
              aria-hidden="true"
            />
            <div>
              <p className="font-medium text-ink">
                Upload limit exceeded (HTTP 413)
              </p>
              <p className="mt-0.5 text-muted">{uploadError.message}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={uploadError.downloadUrl}
              download={uploadError.filename}
              className="inline-flex items-center justify-center rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-ink shadow-sm transition-opacity hover:opacity-90"
            >
              Download WebM Take Locally
            </a>
            <button
              type="button"
              onClick={() => {
                if (uploadError.downloadUrl) {
                  URL.revokeObjectURL(uploadError.downloadUrl);
                }
                setUploadError(null);
              }}
              className="inline-flex items-center justify-center rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-ground hover:text-ink"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {recorderWarningBanner && (
        <div className="mt-3 flex items-center justify-between rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{recorderWarningBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setRecorderWarningBanner(null)}
            className="ml-3 text-xs font-medium underline hover:no-underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <Collapse
        open={teleprompterOpen}
        id="teleprompter-panel"
        className="mt-3"
      >
        <PracticeScriptReader
          scriptText={scriptText}
          onScriptTextChange={setScriptText}
          onClose={() => setTeleprompterOpen(false)}
        />
      </Collapse>

      <section className="mt-6 sm:mt-8" aria-labelledby="review-heading">
        <div className="flex items-baseline justify-between gap-3">
          <h2
            id="review-heading"
            className="text-sm font-medium text-ink"
          >
            Sentence review
          </h2>
          <span className="tnum text-xs text-muted">
            {items.length} {items.length === 1 ? 'sentence' : 'sentences'}
          </span>
        </div>

        <div className="mt-3 space-y-3">
          <LiveTranscriptionCard
            draftText={draftText}
            isListening={isListening}
            sttPhase={sttPhase}
            isRecording={recorderIsRecording}
          />

          {items.length === 0 && !draftText && !isListening && !recorderIsRecording && sttPhase !== 'starting' ? (
            <div className="flex flex-col items-center rounded-xl border border-line bg-surface px-6 py-14 text-center">
              <Mic className="h-5 w-5 text-faint" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-ink">
                No sentences yet
              </p>
              <p className="mt-1 max-w-sm text-xs leading-5 text-muted">
                Press the microphone and speak naturally. Each sentence will
                appear here with a correction and a shadowing drill.
              </p>
            </div>
          ) : (
            items.map((block, index) => (
              <SentenceBlockCard
                key={block.id}
                block={block}
                index={items.length - index}
                tts={tts}
                onSpeak={handleSpeak}
                onToggleStar={handleToggleStar}
                onRetry={handleRetry}
                onShadowRecordingStart={handleShadowRecordingStart}
                onShadowRecordingStop={handleShadowRecordingStop}
                activeVoiceBlockId={activeVoiceBlockId}
                setActiveVoiceBlockId={handlePlayVoice}
              />
            ))
          )}
        </div>
      </section>

      {mainSessionPaused && !tts.isSpeaking && !isPracticeRecording && (
        <div className="mt-4 flex items-center gap-2 text-xs text-muted">
          <Info className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden="true" />
          <span>
            The main microphone is paused while you practice. It resumes
            automatically when playback ends.
          </span>
        </div>
      )}

      {listeningLabel && (
        <span className="sr-only" aria-live="polite">
          {listeningLabel}
        </span>
      )}
    </div>
  );
}
