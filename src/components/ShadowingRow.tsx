'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mic,
  Pause,
  Play,
  Square,
  Volume2,
} from 'lucide-react';
import { useVoiceRecorder } from '@/hooks/useVoiceRecorder';
import { type BrowserTTSController } from '@/hooks/useBrowserTTS';
import {
  evaluateShadowing,
  evaluateShadowingInterim,
  type ShadowingResult,
  type ShadowWordToken,
} from '@/lib/coach/shadowingScorer';
import { IconButton } from '@/components/ui/IconButton';
import { cn } from '@/lib/cn';

/**
 * Minimal subset of the Web Speech recognition API, which lib.dom only types
 * partially.
 */
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  onresult:
    | ((event: { results: SpeechRecognitionResultList; resultIndex: number }) => void)
    | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const candidates = window as Window & {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return candidates.SpeechRecognition ?? candidates.webkitSpeechRecognition ?? null;
}

/**
 * The recorder keeps the mic open this long after the final target word is
 * heard, so trailing phonemes ("...skills", "...again") land in the playback
 * blob before MediaRecorder stops.
 */
const TAIL_BUFFER_MS = 300;
/** Post-speech silence that ends an attempt on its own. */
const SILENCE_TIMEOUT_MS = 1800;
const WATCHDOG_INTERVAL_MS = 200;
/** Hard upper bound when waiting for recognition to end. */
const STOP_GRACE_MS = 400;

/**
 * State machine:
 *
 *   idle ──mic click──▶ starting ──recorder warm──▶ recording
 *   ▲                                                │
 *   │         ┌──────────────────────────────────────┤
 *   │         │ final word heard → 300ms tail buffer ├─▶ scoring ─▶ idle (+ result)
 *   │         │ 1.8s post-speech silence             │
 *   └─────────┘ stop click                           │
 *
 * While in `scoring` the media recorder is still open: recognition stops
 * first, the last transcript is scored, and only then is the blob sealed, so
 * the captured audio always contains the full final phoneme.
 */
type ShadowPhase = 'idle' | 'starting' | 'recording' | 'scoring';

interface ShadowingRowProps {
  /** The sentence the learner shadows. Rendered exactly once. */
  targetText: string;
  targetId: string;
  /** Utterance database id to persist shadowing drills. */
  utteranceId?: string;
  /** TTS id used by the row's speaker button so karaoke stays in sync. */
  playingId: string;
  tts: BrowserTTSController;
  onSpeak: (text: string, playingId: string) => void;
  speakerTone?: 'positive' | 'warning';
  speakerLabel: string;
  speakerActiveLabel: string;
  /** Optional substring to tint like the coach's correction (idle/final only). */
  highlightSpan?: string;
  /** Optional leading element in front of the sentence (e.g. the natural check). */
  leading?: ReactNode;
  /** Pause the main session before the isolated shadow recorder starts. */
  onRecordingStart?: () => void;
  /** Resume the main session after shadowing finishes. */
  onRecordingStop?: () => void;
  lang?: string;
}

const PILL_CLASS =
  'inline-flex h-5 min-w-[2.5rem] shrink-0 items-center justify-center gap-1 rounded-full px-1.5 text-[11px] font-medium leading-none transition-colors duration-150';

function tokenClass(
  token: ShadowWordToken,
  state: 'idle' | 'live' | 'final'
): string {
  switch (token.status) {
    case 'correct':
      return 'text-positive';
    case 'wrong':
      return 'text-warning underline decoration-warning/60 underline-offset-4';
    case 'missing':
      return state === 'final'
        ? 'text-warning underline decoration-dotted decoration-warning/50 underline-offset-4'
        : 'text-faint';
    default:
      return state === 'live' ? 'text-faint' : 'text-ink';
  }
}

function statusTitle(token: ShadowWordToken): string | undefined {
  if (token.status === 'wrong') {
    return token.spokenInstead
      ? `Heard: "${token.spokenInstead}"`
      : 'Mispronounced word';
  }
  if (token.status === 'missing') return 'Skipped word';
  if (token.status === 'correct' && token.nearMatch) {
    return 'Close match accepted';
  }
  return undefined;
}

export function ShadowingRow({
  targetText,
  targetId,
  utteranceId,
  playingId,
  tts,
  onSpeak,
  speakerTone = 'positive',
  speakerLabel,
  speakerActiveLabel,
  highlightSpan,
  leading,
  onRecordingStart,
  onRecordingStop,
  lang = 'en-US',
}: ShadowingRowProps) {
  const recorder = useVoiceRecorder();
  const [isSupported, setIsSupported] = useState(
    () => getSpeechRecognitionCtor() !== null
  );
  const [phase, setPhase] = useState<ShadowPhase>('idle');
  const [liveResult, setLiveResult] = useState<ShadowingResult | null>(null);
  const [finalResult, setFinalResult] = useState<ShadowingResult | null>(null);
  const [savedScore, setSavedScore] = useState<{
    accuracyPercent: number;
    isPassed: boolean;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isAttemptPlaying, setIsAttemptPlaying] = useState(false);

  const phaseRef = useRef<ShadowPhase>('idle');
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const explicitStopRef = useRef(false);
  const spokenTextRef = useRef('');
  const lastSpeechAtRef = useRef(0);
  const heardWordCountRef = useRef(0);
  const tailTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const targetTextRef = useRef(targetText);
  const onRecordingStopRef = useRef(onRecordingStop);
  const stopRecordingRef = useRef(recorder.stopRecording);
  const recognitionStopResolveRef = useRef<(() => void) | null>(null);
  const attemptAudioRef = useRef<HTMLAudioElement | null>(null);
  const hasRetriedNetworkRef = useRef(false);

  const updatePhase = useCallback((next: ShadowPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  useEffect(() => {
    targetTextRef.current = targetText;
  }, [targetText]);

  useEffect(() => {
    onRecordingStopRef.current = onRecordingStop;
  }, [onRecordingStop]);

  useEffect(() => {
    stopRecordingRef.current = recorder.stopRecording;
  }, [recorder.stopRecording]);

  useEffect(() => {
    if (!utteranceId) return;
    let isMounted = true;
    fetch(`/api/shadowing?utteranceId=${encodeURIComponent(utteranceId)}`)
      .then((res) => res.json())
      .then((data) => {
        if (!isMounted || !data.success || !Array.isArray(data.attempts) || data.attempts.length === 0) {
          return;
        }
        const sorted = [...data.attempts].sort(
          (a, b) => (b.accuracyPercent ?? 0) - (a.accuracyPercent ?? 0)
        );
        const best = sorted[0];
        if (best) {
          setSavedScore({
            accuracyPercent: best.accuracyPercent,
            isPassed: Boolean(best.isPassed),
          });
        }
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, [utteranceId]);

  const emptyResult = useMemo(
    () => evaluateShadowingInterim(targetText, ''),
    [targetText]
  );

  const isRecording = phase === 'recording';
  const isBusy = phase === 'starting' || phase === 'scoring';
  const hasAttempt = !!recorder.audioUrl;
  const speakerActive = tts.isSpeaking && tts.activePlayingId === playingId;

  const wordState: 'idle' | 'live' | 'final' =
    phase === 'recording' || phase === 'scoring'
      ? 'live'
      : finalResult
        ? 'final'
        : 'idle';

  const displayResult =
    wordState === 'live'
      ? (liveResult ?? emptyResult)
      : (finalResult ?? emptyResult);

  // Karaoke sweep: which display word the coach voice is on right now.
  const wordRanges = useMemo(() => {
    const ranges: Array<{ start: number; end: number }> = [];
    const word = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = word.exec(targetText)) !== null) {
      ranges.push({ start: match.index, end: match.index + match[0].length });
    }
    return ranges;
  }, [targetText]);

  // Words inside the coach's correction. Shown outside live recording, where
  // the shadowing colors take priority.
  const correctedWordIndices = useMemo(() => {
    const indices = new Set<number>();
    const span = highlightSpan?.trim().toLowerCase();
    if (!span) return indices;
    const start = targetText.toLowerCase().indexOf(span);
    if (start < 0) return indices;
    const end = start + span.length;
    wordRanges.forEach((range, index) => {
      if (range.start >= start && range.end <= end) indices.add(index);
    });
    return indices;
  }, [highlightSpan, targetText, wordRanges]);

  const activeWordIndex = useMemo(() => {
    if (!speakerActive || tts.activeCharIndex < 0) return -1;
    return wordRanges.findIndex(
      (range) =>
        tts.activeCharIndex >= range.start && tts.activeCharIndex < range.end
    );
  }, [speakerActive, tts.activeCharIndex, wordRanges]);

  const clearTailTimer = useCallback(() => {
    if (tailTimerRef.current) {
      clearTimeout(tailTimerRef.current);
      tailTimerRef.current = null;
    }
  }, []);

  const stopRecognition = useCallback((): Promise<void> => {
    explicitStopRef.current = true;
    const recognition = recognitionRef.current;
    if (!recognition) return Promise.resolve();

    return new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        recognitionStopResolveRef.current = null;
        resolve();
      };
      recognitionStopResolveRef.current = finish;
      window.setTimeout(finish, STOP_GRACE_MS);
      try {
        recognition.stop();
      } catch {
        finish();
      }
    });
  }, []);

  const stopAttemptPlayback = useCallback(() => {
    attemptAudioRef.current?.pause();
    setIsAttemptPlaying(false);
  }, []);

  const finishAttempt = useCallback(async () => {
    if (phaseRef.current !== 'recording') return;
    updatePhase('scoring');
    clearTailTimer();

    // Stop recognition first so the very last transcript is captured. The
    // media recorder stays open across this gap, which doubles as extra
    // tail audio for manually stopped or silence-stopped attempts.
    await stopRecognition();

    const result = evaluateShadowing(
      targetTextRef.current,
      spokenTextRef.current
    );
    setFinalResult(result);

    let audioResult: { blob: Blob; url: string; mimeType: string } | null = null;
    try {
      audioResult = await stopRecordingRef.current();
    } catch (error) {
      console.warn('Could not seal the shadow attempt audio:', error);
    }

    if (utteranceId) {
      setSavedScore({
        accuracyPercent: result.accuracyPercent,
        isPassed: result.isPassed,
      });

      const formData = new FormData();
      formData.append('utteranceId', utteranceId);
      formData.append('targetText', targetTextRef.current);
      formData.append('spokenText', spokenTextRef.current);
      formData.append('accuracyPercent', String(result.accuracyPercent));
      formData.append('isPassed', String(result.isPassed));
      formData.append('missingWordsCount', String(result.missingCount));
      formData.append('wrongWordsCount', String(result.wrongCount));
      if (audioResult?.blob && audioResult.blob.size > 0) {
        const ext = audioResult.mimeType?.includes('mp4') ? 'mp4' : 'webm';
        formData.append('audio', audioResult.blob, `shadow_${Date.now()}.${ext}`);
      }

      void fetch('/api/shadowing', {
        method: 'POST',
        body: formData,
      }).catch((err) => console.warn('Could not persist shadowing attempt:', err));
    }

    updatePhase('idle');
    onRecordingStopRef.current?.();
  }, [clearTailTimer, stopRecognition, updatePhase, utteranceId]);

  const startRecognition = useCallback(() => {
    const SpeechRecognition = getSpeechRecognitionCtor();
    if (!SpeechRecognition) {
      setIsSupported(false);
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = lang;
    recognition.maxAlternatives = 1;
    explicitStopRef.current = false;

    recognition.onresult = (event) => {
      let transcript = '';
      for (let index = 0; index < event.results.length; index++) {
        const part = event.results[index]?.[0]?.transcript?.trim() ?? '';
        if (part) transcript = transcript ? `${transcript} ${part}` : part;
      }
      if (transcript === spokenTextRef.current) return;
      spokenTextRef.current = transcript;

      const interim = evaluateShadowingInterim(targetTextRef.current, transcript);
      setLiveResult(interim);
      heardWordCountRef.current = interim.spokenWordCount;
      lastSpeechAtRef.current = Date.now();

      const lastToken = interim.tokens[interim.tokens.length - 1];
      const lastWordResolved =
        !!lastToken &&
        (lastToken.status === 'correct' || lastToken.status === 'wrong');

      // Each new result re-arms the tail window, so trailing words spoken
      // after the target keeps the mic open just a little longer.
      clearTailTimer();
      if (lastWordResolved) {
        tailTimerRef.current = setTimeout(() => {
          tailTimerRef.current = null;
          if (phaseRef.current === 'recording') void finishAttempt();
        }, TAIL_BUFFER_MS);
      }
    };

    recognition.onerror = (event) => {
      if (event.error === 'no-speech' || event.error === 'aborted') return;
      if (event.error === 'not-allowed') {
        setErrorMessage('Microphone access was denied for practice.');
        void finishAttempt();
        return;
      }
      if (
        event.error === 'network' &&
        !hasRetriedNetworkRef.current &&
        phaseRef.current === 'recording'
      ) {
        hasRetriedNetworkRef.current = true;
        window.setTimeout(() => {
          if (phaseRef.current === 'recording') {
            try {
              recognition.start();
            } catch {
              // ignore
            }
          }
        }, 150);
        return;
      }
      console.warn('Shadow recognition error:', event.error);
    };

    recognition.onend = () => {
      recognitionRef.current = null;
      const resolve = recognitionStopResolveRef.current;
      if (resolve) {
        recognitionStopResolveRef.current = null;
        resolve();
      }
      if (
        phaseRef.current === 'recording' &&
        !explicitStopRef.current &&
        heardWordCountRef.current === 0
      ) {
        // The learner has not started yet; the browser just closed its idle
        // recognition window. Resume so the first word is still captured.
        try {
          recognition.start();
          recognitionRef.current = recognition;
        } catch {
          // Restart failed; a manual stop will clean up.
        }
      }
    };

    try {
      recognition.start();
      recognitionRef.current = recognition;
    } catch (error) {
      console.warn('Could not start shadow recognition:', error);
    }
  }, [clearTailTimer, finishAttempt, lang]);

  const startAttempt = useCallback(async () => {
    if (phaseRef.current !== 'idle') return;

    setErrorMessage(null);
    setFinalResult(null);
    setLiveResult(null);
    spokenTextRef.current = '';
    lastSpeechAtRef.current = 0;
    heardWordCountRef.current = 0;
    hasRetriedNetworkRef.current = false;
    stopAttemptPlayback();
    updatePhase('starting');

    tts.stop();
    onRecordingStart?.();

    try {
      await recorder.startRecording();
      lastSpeechAtRef.current = Date.now();
      updatePhase('recording');
      startRecognition();
    } catch (error) {
      setErrorMessage(
        error instanceof Error && error.message
          ? error.message
          : 'Could not access the microphone for practice.'
      );
      updatePhase('idle');
      onRecordingStopRef.current?.();
    }
  }, [
    onRecordingStart,
    recorder,
    startRecognition,
    stopAttemptPlayback,
    tts,
    updatePhase,
  ]);

  // Silence watchdog: stops the attempt 1.8s after the last heard word when
  // the learner stalls mid-sentence. Never fires before the first word.
  useEffect(() => {
    if (phase !== 'recording') return;

    const interval = window.setInterval(() => {
      if (tailTimerRef.current) return;
      if (
        heardWordCountRef.current > 0 &&
        Date.now() - lastSpeechAtRef.current > SILENCE_TIMEOUT_MS
      ) {
        void finishAttempt();
      }
    }, WATCHDOG_INTERVAL_MS);

    return () => window.clearInterval(interval);
  }, [phase, finishAttempt]);

  useEffect(() => {
    return () => {
      explicitStopRef.current = true;
      clearTailTimer();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Already stopping.
        }
      }
      void stopRecordingRef.current();
      onRecordingStopRef.current?.();
    };
  }, [clearTailTimer]);

  const toggleAttemptPlayback = () => {
    const audio = attemptAudioRef.current;
    if (!audio) return;
    if (isAttemptPlaying) {
      audio.pause();
      setIsAttemptPlaying(false);
      return;
    }
    tts.stop();
    audio.currentTime = 0;
    audio
      .play()
      .then(() => setIsAttemptPlaying(true))
      .catch(() => setIsAttemptPlaying(false));
  };

  const micIcon =
    phase === 'recording' ? Square : isBusy ? Loader2 : Mic;
  const micLabel = !isSupported
    ? 'Speech recognition needs Chrome or Edge'
    : isRecording
      ? 'Stop shadowing'
      : isBusy
        ? 'Scoring attempt'
        : hasAttempt
          ? 'Record a new attempt'
          : 'Record my attempt';

  const sentence = (
    <p className="min-w-0 text-[15px] leading-7 text-ink">
      {displayResult.tokens.map((token, index) => (
        <span
          key={`${targetId}-${token.word}-${index}`}
          title={wordState === 'idle' ? undefined : statusTitle(token)}
          className={cn(
            'transition-colors duration-150',
            tokenClass(token, wordState),
            wordState !== 'live' &&
              correctedWordIndices.has(index) &&
              'rounded-sm bg-positive-tint font-medium text-positive',
            index === activeWordIndex &&
              'rounded-sm bg-active px-0.5 text-ink'
          )}
        >
          {token.word}{' '}
        </span>
      ))}
    </p>
  );

  return (
    <>
      <div className="flex min-w-0 items-start justify-between gap-3">
        {leading ? (
          <div className="flex min-w-0 flex-1 basis-0 items-start gap-1.5">
            {leading}
            {sentence}
          </div>
        ) : (
          sentence
        )}

        <div className="flex shrink-0 items-center gap-0.5">
          {wordState === 'idle' && !finalResult && savedScore && (
            <span
              className={cn(
                PILL_CLASS,
                savedScore.isPassed
                  ? 'border border-positive/30 bg-positive-tint text-positive'
                  : 'border border-rule bg-surface2 text-muted'
              )}
              title={`Previous score: ${savedScore.accuracyPercent}%`}
            >
              {savedScore.isPassed && (
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              )}
              <span className="tnum text-[11px] font-semibold">{savedScore.accuracyPercent}%</span>
              <span className="sr-only">
                {`Previous score: ${savedScore.accuracyPercent}%`}
              </span>
            </span>
          )}

          {wordState === 'live' && (
            <span
              className={cn(PILL_CLASS, 'border border-line bg-surface2 text-muted')}
              aria-live="polite"
            >
              <span
                className="rec-pulse h-1.5 w-1.5 rounded-full bg-negative"
                aria-hidden="true"
              />
              <span className="tnum">
                {displayResult.correctCount}/{emptyResult.targetWordCount}
              </span>
            </span>
          )}

          {wordState === 'final' && finalResult && (
            <span
              className={cn(
                PILL_CLASS,
                finalResult.isPassed
                  ? 'bg-positive-tint text-positive'
                  : 'bg-warning-tint text-warning'
              )}
              title={
                finalResult.extraCount > 0
                  ? `Extra words heard: ${finalResult.extraWords.join(', ')}`
                  : undefined
              }
              aria-live="polite"
            >
              {finalResult.accuracyPercent === 100 && (
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              )}
              <span className="tnum">
                {finalResult.correctCount}/{finalResult.targetWordCount}
              </span>
              <span className="sr-only">
                {`Attempt scored: ${finalResult.correctCount} of ${finalResult.targetWordCount} words matched`}
              </span>
            </span>
          )}

          <IconButton
            label={speakerActive ? speakerActiveLabel : speakerLabel}
            icon={speakerActive ? Square : Volume2}
            tone={speakerTone}
            active={speakerActive}
            disabled={isRecording || isBusy}
            onClick={() => {
              if (speakerActive) {
                tts.stop();
              } else {
                if (isAttemptPlaying) {
                  const audio = attemptAudioRef.current;
                  if (audio) audio.pause();
                  setIsAttemptPlaying(false);
                }
                onSpeak(targetText, playingId);
              }
            }}
          />

          {hasAttempt && (
            <IconButton
              label={isAttemptPlaying ? 'Pause my attempt' : 'Play my attempt'}
              icon={isAttemptPlaying ? Pause : Play}
              tone="positive"
              active={isAttemptPlaying}
              iconClassName={isAttemptPlaying ? undefined : 'ml-0.5'}
              disabled={isRecording || isBusy}
              onClick={toggleAttemptPlayback}
            />
          )}

          <IconButton
            label={micLabel}
            icon={micIcon}
            tone={isRecording ? 'negative' : hasAttempt ? 'neutral' : 'positive'}
            active={isRecording}
            disabled={isBusy}
            iconClassName={isBusy ? 'animate-spin' : undefined}
            onClick={() => {
              if (isRecording) void finishAttempt();
              else void startAttempt();
            }}
          />
        </div>
      </div>

      {errorMessage && (
        <p
          className="mt-1.5 flex items-start gap-1.5 text-xs text-negative"
          role="alert"
        >
          <AlertCircle
            className="mt-0.5 h-3.5 w-3.5 shrink-0"
            aria-hidden="true"
          />
          {errorMessage}
        </p>
      )}

      {recorder.audioUrl && (
        <audio
          ref={attemptAudioRef}
          src={recorder.audioUrl}
          onEnded={() => setIsAttemptPlaying(false)}
          onPause={() => setIsAttemptPlaying(false)}
          preload="auto"
          className="hidden"
        />
      )}
    </>
  );
}