'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Square,
  Volume2,
} from 'lucide-react';
import { useVoiceRecorder } from '@/hooks/useVoiceRecorder';
import { type BrowserTTSController } from '@/hooks/useBrowserTTS';
import {
  evaluateShadowing,
  evaluateShadowingInterim,
  type ShadowWordToken,
} from '@/lib/coach/shadowingScorer';
import { IconButton } from '@/components/ui/IconButton';
import { EqBars } from '@/components/ui/EqBars';
import { cn } from '@/lib/cn';

/**
 * Minimal subset of the Web Speech recognition API, which lib.dom only types
 * partially. Result rows use the built-in `SpeechRecognitionResultList`.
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

interface ShadowingPracticeBoxProps {
  targetText: string;
  targetId: string;
  tts: BrowserTTSController;
  /** Wrapper that pauses the main microphone before AI speech starts. */
  onSpeak: (text: string, playingId: string) => void;
  /** Pause the main session before the isolated shadow recorder starts. */
  onRecordingStart?: () => void;
  /** Resume the main session after shadowing finishes. */
  onRecordingStop?: () => void;
  lang?: string;
}

function tokenClass(token: ShadowWordToken): string {
  switch (token.status) {
    case 'correct':
      return 'text-positive';
    case 'wrong':
    case 'missing':
      return 'text-negative line-through decoration-negative';
    default:
      return 'text-faint';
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

export function ShadowingPracticeBox({
  targetText,
  targetId,
  tts,
  onSpeak,
  onRecordingStart,
  onRecordingStop,
  lang = 'en-US',
}: ShadowingPracticeBoxProps) {
  const recorder = useVoiceRecorder();
  const [isSupported, setIsSupported] = useState(
    () => getSpeechRecognitionCtor() !== null
  );
  const [isRecording, setIsRecording] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [spokenText, setSpokenText] = useState('');
  const [finishedResult, setFinishedResult] = useState<ReturnType<
    typeof evaluateShadowing
  > | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isAttemptPlaying, setIsAttemptPlaying] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const recordingRef = useRef(false);
  const explicitStopRef = useRef(false);
  const spokenTextRef = useRef('');
  const attemptAudioRef = useRef<HTMLAudioElement | null>(null);
  const onRecordingStopRef = useRef(onRecordingStop);
  const stopRecordingRef = useRef(recorder.stopRecording);
  const recognitionStoppedResolveRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    onRecordingStopRef.current = onRecordingStop;
  }, [onRecordingStop]);

  useEffect(() => {
    stopRecordingRef.current = recorder.stopRecording;
  }, [recorder.stopRecording]);

  const emptyResult = useMemo(
    () => evaluateShadowingInterim(targetText, ''),
    [targetText]
  );
  const liveResult = useMemo(
    () => evaluateShadowingInterim(targetText, spokenText),
    [spokenText, targetText]
  );
  const result = isRecording ? liveResult : finishedResult ?? emptyResult;
  const hasAttempt = !!recorder.audioUrl;
  const ttsPlayingId = `shadow:${targetId}`;
  const isTtsActive = tts.isSpeaking && tts.activePlayingId === ttsPlayingId;

  const stopRecognition = useCallback((): Promise<void> => {
    explicitStopRef.current = true;
    const recognition = recognitionRef.current;
    if (!recognition) return Promise.resolve();

    return new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        recognitionStoppedResolveRef.current = null;
        resolve();
      };
      recognitionStoppedResolveRef.current = finish;
      window.setTimeout(finish, 400);
      try {
        recognition.stop();
      } catch {
        finish();
      }
    });
  }, []);

  const finishRecording = useCallback(async () => {
    if (!recordingRef.current) return;
    recordingRef.current = false;
    setIsRecording(false);

    await stopRecognition();

    const finalSpoken = spokenTextRef.current;
    setFinishedResult(evaluateShadowing(targetText, finalSpoken));

    try {
      await recorder.stopRecording();
    } catch (error) {
      console.warn('Could not finish shadow attempt:', error);
    } finally {
      onRecordingStopRef.current?.();
    }
  }, [recorder, stopRecognition, targetText]);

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
      spokenTextRef.current = transcript;
      setSpokenText(transcript);
    };

    recognition.onerror = (event) => {
      if (event.error === 'no-speech' || event.error === 'aborted') return;
      setErrorMessage(`Microphone recognition notice: ${event.error}`);
    };

    recognition.onend = () => {
      recognitionRef.current = null;
      if (recognitionStoppedResolveRef.current) {
        recognitionStoppedResolveRef.current();
        recognitionStoppedResolveRef.current = null;
      }
      if (recordingRef.current && !explicitStopRef.current) {
        try {
          recognition.start();
          recognitionRef.current = recognition;
        } catch {
          // Restart attempt
        }
      }
    };

    try {
      recognition.start();
      recognitionRef.current = recognition;
    } catch (error) {
      console.warn('Could not start recognition for shadow practice:', error);
    }
  }, [lang]);

  const startShadowing = useCallback(async () => {
    setErrorMessage(null);
    setFinishedResult(null);
    setSpokenText('');
    spokenTextRef.current = '';
    setIsStarting(true);

    tts.stop();
    onRecordingStart?.();

    try {
      await recorder.startRecording();
      recordingRef.current = true;
      setIsRecording(true);
      startRecognition();
    } catch (error) {
      setErrorMessage(
        error instanceof Error && error.message
          ? error.message
          : 'Could not access microphone for shadow practice.'
      );
      onRecordingStopRef.current?.();
    } finally {
      setIsStarting(false);
    }
  }, [onRecordingStart, recorder, startRecognition, tts]);

  useEffect(() => {
    return () => {
      recordingRef.current = false;
      explicitStopRef.current = true;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Cleanup
        }
      }
      void stopRecordingRef.current?.();
      onRecordingStopRef.current?.();
    };
  }, []);

  const toggleAttemptPlayback = () => {
    const audio = attemptAudioRef.current;
    if (!audio) return;
    if (isAttemptPlaying) {
      audio.pause();
      setIsAttemptPlaying(false);
    } else {
      tts.stop();
      audio.currentTime = 0;
      audio
        .play()
        .then(() => setIsAttemptPlaying(true))
        .catch((error) => {
          console.warn('Could not play attempt audio:', error);
          setIsAttemptPlaying(false);
        });
    }
  };

  const scoreTone =
    result.accuracyPercent >= 80
      ? 'border-line bg-positive-tint text-positive'
      : result.accuracyPercent >= 50
        ? 'border-line bg-warning-tint text-warning'
        : 'border-line bg-surface2 text-muted';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">
          Say it back and watch the words fill in.
        </p>
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[11px] font-medium leading-4',
            scoreTone
          )}
          aria-live="polite"
        >
          <span className="tnum">{result.accuracyPercent}% match</span>
          <span className="tnum font-normal opacity-80">
            {result.correctCount}/{result.targetWordCount}
          </span>
        </span>
      </div>

      <p className="text-[15px] leading-8" aria-label="Word accuracy">
        {result.tokens.map((token, index) => (
          <span
            key={`${targetId}-${token.word}-${index}`}
            title={statusTitle(token)}
            className={cn(
              'transition-colors duration-150',
              tokenClass(token)
            )}
          >
            {token.word}{' '}
          </span>
        ))}
      </p>

      {result.extraWords.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted">
          <span>Also heard:</span>
          {result.extraWords.map((word, index) => (
            <span
              key={`${word}-${index}`}
              className="font-medium text-warning"
            >
              {word}
            </span>
          ))}
        </p>
      )}

      {isRecording && (
        <p
          className="flex items-center gap-1.5 text-xs text-muted"
          aria-live="polite"
        >
          <span
            className="rec-pulse h-1.5 w-1.5 rounded-full bg-negative"
            aria-hidden="true"
          />
          Listening. Keep going.
        </p>
      )}

      {finishedResult && !isRecording && (
        <p
          className={cn(
            'flex items-start gap-1.5 text-xs leading-5',
            finishedResult.isPassed ? 'text-positive' : 'text-warning'
          )}
          aria-live="polite"
        >
          {finishedResult.isPassed ? (
            <>
              <CheckCircle2
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              {finishedResult.accuracyPercent === 100
                ? 'Every word landed cleanly.'
                : 'Good match. Repeat it once more to lock it in.'}
            </>
          ) : (
            <>
              <RotateCcw
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              Keep practicing. Focus on the highlighted words.
            </>
          )}
        </p>
      )}

      {spokenText && (
        <p className="text-xs text-muted">
          Heard <span className="text-ink">{spokenText}</span>
        </p>
      )}

      {errorMessage && (
        <p
          className="flex items-start gap-1.5 text-xs text-negative"
          role="alert"
        >
          <AlertCircle
            className="mt-0.5 h-3.5 w-3.5 shrink-0"
            aria-hidden="true"
          />
          {errorMessage}
        </p>
      )}

      {!isSupported && (
        <p className="text-xs text-warning">
          Speech recognition needs Chrome or Edge. Recording still works.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-0.5">
        <IconButton
          label={isTtsActive ? 'Stop model' : 'Listen to model'}
          icon={isTtsActive ? Square : Volume2}
          tone="positive"
          active={isTtsActive}
          onClick={() => {
            if (isTtsActive) tts.stop();
            else onSpeak(targetText, ttsPlayingId);
          }}
        />

        <IconButton
          label={
            isRecording
              ? 'Stop and score'
              : isStarting
                ? 'Starting recorder'
                : finishedResult
                  ? 'Record again'
                  : 'Record my shadow'
          }
          icon={isRecording ? Square : isStarting ? Loader2 : Mic}
          tone={isRecording ? 'negative' : 'positive'}
          active={isRecording}
          disabled={isStarting}
          iconClassName={isStarting ? 'animate-spin' : undefined}
          onClick={() => {
            if (isRecording) void finishRecording();
            else void startShadowing();
          }}
        />

        {finishedResult && !isRecording && (
          <IconButton
            label="Try again"
            icon={RotateCcw}
            onClick={() => void startShadowing()}
            disabled={isStarting}
          />
        )}

        <IconButton
          label={isAttemptPlaying ? 'Pause my attempt' : 'Play my attempt'}
          icon={isAttemptPlaying ? Pause : Play}
          onClick={toggleAttemptPlayback}
          active={isAttemptPlaying}
          disabled={!hasAttempt}
        />

        {isAttemptPlaying && <EqBars className="ml-1 text-positive" />}
      </div>

      {recorder.audioUrl && (
        <audio
          ref={attemptAudioRef}
          src={recorder.audioUrl}
          onEnded={() => setIsAttemptPlaying(false)}
          onPause={() => setIsAttemptPlaying(false)}
          preload="metadata"
          className="hidden"
        />
      )}
    </div>
  );
}
