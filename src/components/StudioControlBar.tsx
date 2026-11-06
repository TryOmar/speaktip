'use client';

import type { ReactNode } from 'react';
import {
  AlertCircle,
  AlignLeft,
  Loader2,
  Mic,
  RotateCcw,
  Square,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import type { STTEnginePhase } from '@/lib/audio/speechRecognitionEngine';
import { AudioMeterBars } from '@/components/AudioMeterBars';

export interface StudioControlBarProps {
  isListening: boolean;
  phase?: STTEnginePhase;
  isSupported?: boolean;
  isSpeaking?: boolean;
  isPracticeRecording?: boolean;
  isMainPaused?: boolean;
  isProcessing?: boolean;
  isUploadingAudio?: boolean;
  isRecording?: boolean;
  isRecorderPaused?: boolean;
  recordingDuration?: number;
  audioLevel?: number;
  stream?: MediaStream | null;
  interimText?: string;
  accuracyRate?: number | null;
  sentenceCount?: number;
  wordsPerMinute?: number | null;
  fillerCount?: number;
  teleprompterOpen?: boolean;
  onToggleTeleprompter?: () => void;
  onToggleMic: () => void;
  onRetry?: () => void;
  errorMessage?: string | null;
  children?: ReactNode;
}

/**
 * Format interim text to display the tail (most recent words)
 * so newest spoken words are never clipped off by trailing ellipsis.
 */
function formatTailText(text: string, maxWords = 9): string {
  const clean = text.trim();
  if (!clean) return '';
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return clean;
  return `… ${words.slice(-maxWords).join(' ')}`;
}

export function StudioControlBar({
  isListening,
  phase = isListening ? 'live' : 'idle',
  isSupported = true,
  isSpeaking = false,
  isPracticeRecording = false,
  isMainPaused = false,
  isProcessing = false,
  isUploadingAudio = false,
  isRecording = false,
  audioLevel,
  stream,
  interimText = '',
  accuracyRate = null,
  sentenceCount = 0,
  wordsPerMinute = null,
  fillerCount = 0,
  teleprompterOpen = false,
  onToggleTeleprompter,
  onToggleMic,
  onRetry,
  errorMessage,
  children,
}: StudioControlBarProps) {
  const effectiveLive = phase === 'live' || (Boolean(isRecording) && !isSupported);
  const effectiveConnecting = phase === 'starting' || phase === 'recovering';
  const effectiveBlocked = phase === 'blocked' && isSupported;

  const status = isSpeaking
    ? { label: 'Coach voice playing', tone: 'text-info', dot: 'bg-info' }
    : isPracticeRecording
      ? { label: 'Shadowing', tone: 'text-warning', dot: 'bg-warning' }
      : isMainPaused
        ? { label: 'Mic paused for practice', tone: 'text-muted', dot: 'bg-faint' }
        : phase === 'starting'
          ? { label: 'Connecting mic…', tone: 'text-warning', dot: 'rec-pulse bg-warning' }
          : phase === 'recovering'
            ? { label: 'Reconnecting mic…', tone: 'text-warning', dot: 'rec-pulse bg-warning' }
            : effectiveBlocked
              ? { label: 'Microphone blocked', tone: 'text-negative', dot: 'bg-negative' }
              : effectiveLive
                ? {
                    label: !isSupported ? 'Recording take' : 'Listening',
                    tone: 'text-positive',
                    dot: 'rec-pulse bg-positive',
                  }
                : { label: 'Mic off', tone: 'text-muted', dot: 'bg-faint' };

  return (
    <section
      aria-label="Studio controls"
      className="overflow-hidden rounded-xl border border-line bg-surface"
    >
      <div className="flex flex-wrap items-center gap-3 p-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={effectiveBlocked ? (onRetry ?? onToggleMic) : onToggleMic}
            disabled={isSpeaking || isPracticeRecording}
            aria-label={
              effectiveLive
                ? (!isSupported
                    ? 'Stop recording take'
                    : 'Stop microphone and recording')
                : effectiveConnecting
                  ? 'Connecting microphone… click to cancel'
                  : effectiveBlocked
                    ? 'Microphone blocked, click to retry'
                    : (!isSupported
                        ? 'Start recording audio take'
                        : 'Start microphone and recording')
            }
            aria-pressed={effectiveLive || effectiveConnecting}
            className={cn(
              'relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-surface active:scale-95 disabled:cursor-not-allowed disabled:opacity-40',
              effectiveLive
                ? 'bg-negative text-white'
                : effectiveConnecting
                  ? 'bg-warning text-ink'
                  : effectiveBlocked
                    ? 'border border-negative bg-negative-tint text-negative'
                    : 'bg-primary text-primary-ink hover:opacity-90'
            )}
          >
            {effectiveLive ? (
              <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            ) : effectiveConnecting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : effectiveBlocked ? (
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Mic className="h-4 w-4" aria-hidden="true" />
            )}
            {effectiveLive && (
              <span
                aria-hidden="true"
                className="rec-pulse pointer-events-none absolute inset-0 rounded-full border border-negative"
              />
            )}
            {effectiveConnecting && (
              <span
                aria-hidden="true"
                className="rec-pulse pointer-events-none absolute inset-0 rounded-full border border-warning"
              />
            )}
          </button>

          <button
            type="button"
            onClick={onToggleTeleprompter}
            aria-label="Teleprompter"
            aria-pressed={teleprompterOpen}
            aria-controls="teleprompter-panel"
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]',
              teleprompterOpen
                ? 'bg-active text-ink'
                : 'text-muted hover:bg-surface2 hover:text-ink'
            )}
          >
            <AlignLeft className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Teleprompter</span>
          </button>
        </div>

        <div className="ml-auto flex items-center gap-3 text-xs text-muted lg:order-3 lg:ml-0 lg:border-l lg:border-line lg:pl-4">
          <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
            <span className="tnum text-sm font-medium text-ink">
              {accuracyRate === null ? '—' : `${accuracyRate}%`}
            </span>
            <span>accuracy</span>
          </span>
          <span className="h-3 w-px bg-line" aria-hidden="true" />
          <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
            <span className="tnum text-sm font-medium text-ink">
              {sentenceCount}
            </span>
            <span>{sentenceCount === 1 ? 'sentence' : 'sentences'}</span>
          </span>

          {typeof wordsPerMinute === 'number' && wordsPerMinute > 0 && (
            <>
              <span className="h-3 w-px bg-line" aria-hidden="true" />
              <span
                className="inline-flex items-baseline gap-1 whitespace-nowrap"
                title={
                  wordsPerMinute < 110
                    ? 'Pace: Slow & deliberate'
                    : wordsPerMinute > 165
                      ? 'Pace: Rapid / rushed'
                      : 'Pace: Natural conversational speed'
                }
              >
                <span
                  className={cn(
                    'tnum text-sm font-medium',
                    wordsPerMinute < 110
                      ? 'text-warning'
                      : wordsPerMinute > 165
                        ? 'text-info'
                        : 'text-positive'
                  )}
                >
                  {wordsPerMinute}
                </span>
                <span className="text-[11px] text-faint">WPM</span>
              </span>
            </>
          )}

          {typeof fillerCount === 'number' && fillerCount > 0 && (
            <>
              <span className="h-3 w-px bg-line" aria-hidden="true" />
              <span
                className="inline-flex items-baseline gap-1 whitespace-nowrap"
                title={`${fillerCount} filler ${fillerCount === 1 ? 'word' : 'words'} detected (e.g. um, uh, like)`}
              >
                <span className="tnum text-sm font-medium text-warning">
                  {fillerCount}
                </span>
                <span className="text-[11px] text-faint">
                  {fillerCount === 1 ? 'filler' : 'fillers'}
                </span>
              </span>
            </>
          )}
        </div>

        <div className="order-last w-full min-w-0 lg:order-2 lg:w-auto lg:flex-1 lg:border-l lg:border-line lg:pl-4">
          {children}
        </div>
      </div>

      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 border-t border-rule px-3 py-2 text-xs">
        <span className="inline-flex min-w-0 max-w-full items-center gap-2">
          <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', status.dot)} />
          <span className={cn('shrink-0 font-medium', status.tone)}>
            {status.label}
          </span>
          {interimText ? (
            <span
              className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-ink font-medium"
              title={interimText}
            >
              {formatTailText(interimText)}
            </span>
          ) : (
            <span className="hidden truncate text-faint sm:inline">
              {effectiveLive
                ? 'Speak in full sentences.'
                : isSpeaking
                  ? 'Main mic resumes when playback ends.'
                  : 'Press the microphone to begin.'}
            </span>
          )}
        </span>

        <span className="ml-auto flex items-center gap-3">
          {isProcessing && (
            <span className="inline-flex items-center gap-1.5 text-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              Analyzing
            </span>
          )}
          {isUploadingAudio && (
            <span className="text-muted">Saving take</span>
          )}
          <AudioMeterBars
            isListening={effectiveLive}
            stream={stream}
            directAudioLevel={audioLevel}
          />
        </span>
      </div>

      {errorMessage && (
        <div className="flex items-center justify-between gap-2 border-t border-rule px-3 py-2 text-xs text-negative">
          <p className="flex items-start gap-2 min-w-0">
            <AlertCircle
              className="mt-0.5 h-3.5 w-3.5 shrink-0"
              aria-hidden="true"
            />
            <span className="break-words">{errorMessage}</span>
          </p>
          <button
            type="button"
            onClick={onRetry ?? onToggleMic}
            className="shrink-0 rounded border border-negative/40 bg-negative/10 px-2 py-0.5 text-[11px] font-semibold text-negative hover:bg-negative/20 active:scale-95 transition-transform"
          >
            Retry
          </button>
        </div>
      )}

      {!isSupported && (
        <p className="border-t border-rule px-3 py-2 text-xs text-warning">
          Speech recognition needs Microsoft Edge or Google Chrome. Recording
          and review still work.
        </p>
      )}
    </section>
  );
}
