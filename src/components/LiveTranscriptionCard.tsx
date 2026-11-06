'use client';

import { memo, useMemo } from 'react';
import { Loader2, Mic } from 'lucide-react';
import type { STTEnginePhase } from '@/lib/audio/speechRecognitionEngine';
import { EqBars } from '@/components/ui/EqBars';
import { cn } from '@/lib/cn';

export interface LiveTranscriptionCardProps {
  draftText: string;
  isListening: boolean;
  sttPhase: STTEnginePhase;
  audioLevel?: number;
  isRecording?: boolean;
  className?: string;
}

export const LiveTranscriptionCard = memo(function LiveTranscriptionCard({
  draftText,
  isListening,
  sttPhase,
  isRecording = false,
  className,
}: LiveTranscriptionCardProps) {
  const isCardVisible =
    isListening ||
    isRecording ||
    sttPhase === 'starting' ||
    sttPhase === 'recovering' ||
    Boolean(draftText.trim());

  const isConnecting =
    (sttPhase === 'starting' || sttPhase === 'recovering') && !draftText.trim();

  const words = useMemo(() => {
    const trimmed = draftText.trim();
    if (!trimmed) return [];
    return trimmed.split(/\s+/);
  }, [draftText]);

  if (!isCardVisible) {
    return null;
  }

  const hasWords = words.length > 0;
  const priorWords = hasWords ? words.slice(0, -1) : [];
  const latestWord = hasWords ? words[words.length - 1] : '';

  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-xl border border-primary/30 bg-surface/95 dark:bg-surface2/40 p-4 shadow-xs backdrop-blur-xs transition-all duration-200',
        hasWords && 'border-primary/50 shadow-sm ring-1 ring-primary/20',
        className
      )}
      aria-live="polite"
      role="status"
    >
      {/* Top Status Bar */}
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-line/60">
        <div className="flex items-center gap-2">
          {isConnecting ? (
            <>
              <Loader2
                className="h-3.5 w-3.5 animate-spin text-amber-500"
                aria-hidden="true"
              />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                Connecting microphone…
              </span>
            </>
          ) : hasWords ? (
            <>
              <span className="relative flex h-2 w-2" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                Transcribing live
              </span>
              <span className="tnum rounded-full bg-surface2 px-2 py-0.5 text-[10px] font-medium text-muted border border-line">
                {words.length} {words.length === 1 ? 'word' : 'words'}
              </span>
            </>
          ) : (
            <>
              <span className="relative flex h-2 w-2" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                Listening actively
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 text-muted">
          {(isListening || isRecording) && (
            <div className="flex items-center gap-1.5" title="Audio stream active">
              <span className="text-[10px] font-medium text-muted/80 hidden sm:inline">
                Live mic
              </span>
              <EqBars className="text-emerald-500 dark:text-emerald-400" />
            </div>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      <div className="pt-3">
        {isConnecting ? (
          <p className="text-sm text-muted animate-pulse italic">
            Calibrating microphone and initializing speech recognition…
          </p>
        ) : hasWords ? (
          <div className="text-base sm:text-lg font-medium leading-relaxed tracking-normal text-ink">
            {priorWords.map((word, index) => (
              <span key={`${index}-${word}`} className="inline-block mr-1.5 text-ink">
                {word}
              </span>
            ))}
            <span
              className="inline-block rounded-md bg-primary/10 px-2 py-0.5 text-primary font-semibold ring-1 ring-primary/25 shadow-2xs transition-all duration-150 animate-in fade-in"
              title="Latest recognized word"
            >
              {latestWord}
            </span>
            <span
              className="inline-block w-1.5 h-4 ml-1.5 rounded-full bg-primary/70 animate-pulse align-middle"
              aria-hidden="true"
            />
          </div>
        ) : (
          <div className="flex items-center gap-2.5 py-1 text-muted">
            <Mic className="h-4 w-4 shrink-0 text-emerald-500/80 animate-pulse" aria-hidden="true" />
            <p className="text-sm font-normal text-muted/90 italic">
              Speak naturally — every word you say will appear here in real time…
            </p>
          </div>
        )}
      </div>
    </div>
  );
});
