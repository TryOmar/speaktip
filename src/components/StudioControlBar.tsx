'use client';

import type { ReactNode } from 'react';
import {
  AlertCircle,
  AlignLeft,
  Loader2,
  Mic,
  Square,
} from 'lucide-react';
import { cn } from '@/lib/cn';

interface StudioControlBarProps {
  isListening: boolean;
  isSupported: boolean;
  isSpeaking: boolean;
  isPracticeRecording: boolean;
  isMainPaused: boolean;
  isProcessing: boolean;
  isUploadingAudio: boolean;
  isRecording: boolean;
  isRecorderPaused: boolean;
  recordingDuration: number;
  audioLevel: number;
  interimText: string;
  accuracyRate: number | null;
  sentenceCount: number;
  wordsPerMinute?: number | null;
  fillerCount?: number;
  teleprompterOpen: boolean;
  onToggleTeleprompter: () => void;
  onToggleMic: () => void;
  errorMessage?: string | null;
  children: ReactNode;
}

function formatDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function StudioControlBar({
  isListening,
  isSupported,
  isSpeaking,
  isPracticeRecording,
  isMainPaused,
  isProcessing,
  isUploadingAudio,
  isRecording,
  isRecorderPaused,
  recordingDuration,
  audioLevel,
  interimText,
  accuracyRate,
  sentenceCount,
  wordsPerMinute,
  fillerCount = 0,
  teleprompterOpen,
  onToggleTeleprompter,
  onToggleMic,
  errorMessage,
  children,
}: StudioControlBarProps) {
  const status = isSpeaking
    ? { label: 'Coach voice playing', tone: 'text-info', dot: 'bg-info' }
    : isPracticeRecording
      ? { label: 'Shadowing', tone: 'text-warning', dot: 'bg-warning' }
      : isMainPaused
        ? { label: 'Mic paused for practice', tone: 'text-muted', dot: 'bg-faint' }
        : isListening
          ? { label: 'Listening', tone: 'text-positive', dot: 'bg-positive' }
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
            onClick={onToggleMic}
            disabled={!isSupported || isSpeaking || isPracticeRecording}
            aria-label={
              isListening
                ? 'Stop microphone and recording'
                : 'Start microphone and recording'
            }
            aria-pressed={isListening}
            className={cn(
              'relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-surface active:scale-95 disabled:cursor-not-allowed disabled:opacity-40',
              isListening
                ? 'bg-negative text-white'
                : 'bg-primary text-primary-ink hover:opacity-90'
            )}
          >
            {isListening ? (
              <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            ) : (
              <Mic className="h-4 w-4" aria-hidden="true" />
            )}
            {isListening && (
              <span
                aria-hidden="true"
                className="rec-pulse pointer-events-none absolute inset-0 rounded-full border border-negative"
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

          {(isRecording || recordingDuration > 0) && (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted">
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  isRecording
                    ? isRecorderPaused
                      ? 'bg-warning'
                      : 'rec-pulse bg-negative'
                    : 'bg-positive'
                )}
                aria-hidden="true"
              />
              <span className="tnum tabular-nums">
                {formatDuration(recordingDuration)}
              </span>
            </span>
          )}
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
        <span className="inline-flex min-w-0 items-center gap-2">
          <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', status.dot)} />
          <span className={cn('shrink-0 font-medium', status.tone)}>
            {status.label}
          </span>
          {interimText ? (
            <span className="truncate text-muted">{interimText}</span>
          ) : (
            <span className="hidden truncate text-faint sm:inline">
              {isListening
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
          <span
            className="flex h-4 items-end gap-[3px]"
            aria-hidden="true"
          >
            {[0, 1, 2, 3, 4].map((bar) => {
              const active = isListening && audioLevel * 5 > bar;
              return (
                <span
                  key={bar}
                  className={cn(
                    'w-[3px] rounded-full transition-colors duration-75',
                    active ? 'bg-positive' : 'bg-line'
                  )}
                  style={{ height: `${6 + bar * 1.6}px` }}
                />
              );
            })}
          </span>
        </span>
      </div>

      {errorMessage && (
        <p className="flex items-start gap-2 border-t border-rule px-3 py-2 text-xs text-negative">
          <AlertCircle
            className="mt-0.5 h-3.5 w-3.5 shrink-0"
            aria-hidden="true"
          />
          <span>{errorMessage}</span>
        </p>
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
