'use client';

import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Star,
  Volume2,
} from 'lucide-react';
import type { SentenceBlock } from '@/lib/coach/types';
import type { BrowserTTSController } from '@/hooks/useBrowserTTS';
import { ShadowingRow } from '@/components/ShadowingRow';
import { IconButton } from '@/components/ui/IconButton';
import { Tooltip } from '@/components/ui/Tooltip';
import { EqBars } from '@/components/ui/EqBars';

interface SentenceBlockCardProps {
  block: SentenceBlock;
  index: number;
  tts: BrowserTTSController;
  onSpeak: (text: string, playingId: string) => void;
  onToggleStar: (block: SentenceBlock) => void;
  onRetry: (block: SentenceBlock) => void;
  onShadowRecordingStart: () => void;
  onShadowRecordingStop: () => void;
  activeVoiceBlockId: string | null;
  setActiveVoiceBlockId: (id: string | null) => void;
}

function formatOffset(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || ms < 0) return '0:00';
  const totalSeconds = Math.floor(ms / 1000);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function HighlightedSpan({
  text,
  span,
  tone,
}: {
  text: string;
  span: string;
  tone: 'negative' | 'positive';
}) {
  const trimmed = span?.trim();
  if (!trimmed) return <>{text}</>;

  const index = text.toLowerCase().indexOf(trimmed.toLowerCase());
  if (index < 0) return <>{text}</>;

  const before = text.slice(0, index);
  const match = text.slice(index, index + trimmed.length);
  const after = text.slice(index + trimmed.length);
  const classes =
    tone === 'negative'
      ? 'rounded-sm bg-negative-tint px-0.5 font-medium text-negative'
      : 'rounded-sm bg-positive-tint px-0.5 font-medium text-positive';

  return (
    <>
      {before}
      <mark className={classes}>{match}</mark>
      {after}
    </>
  );
}

function isSameSentence(a: string, b: string): boolean {
  const normalize = (value: string) =>
    value.toLowerCase().replace(/[^a-z0-9]/g, '');
  return normalize(a) === normalize(b);
}

const FILLER_REGEX = /\b(um+|uh+|er+|ah+|like|you know|basically|actually|so yeah|i mean)\b/gi;

export const SentenceBlockCard = memo(function SentenceBlockCard({
  block,
  index,
  tts,
  onSpeak,
  onToggleStar,
  onRetry,
  onShadowRecordingStart,
  onShadowRecordingStop,
  activeVoiceBlockId,
  setActiveVoiceBlockId,
}: SentenceBlockCardProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pendingSeekRef = useRef<number | null>(null);

  const isActiveVoice = activeVoiceBlockId === block.id;
  const isVoicePlaying = isActiveVoice;
  const audioSrc = block.audioUrl ?? block.liveAudioUrl ?? null;
  const hasAudio =
    block.audioStartMs != null &&
    block.audioEndMs != null &&
    block.audioEndMs > block.audioStartMs;

  const { feedback } = block;
  const hasError = Boolean(feedback?.has_error);
  const isEvaluating = block.status === 'evaluating';
  const isError = block.status === 'error';
  const isReady = block.status === 'ready';
  const isNatural = isReady && !hasError;

  const correctedTtsId = `${block.id}:corrected`;
  const nativeTtsId = `${block.id}:native`;
  const isCoachSpeaking = tts.isSpeaking && tts.activePlayingId === correctedTtsId;

  const nativeAlternative = feedback?.better_native_alternative?.trim() ?? '';
  const baseSentence = feedback?.corrected || feedback?.original || block.original;
  const showNative =
    !!nativeAlternative &&
    !!baseSentence &&
    !isSameSentence(nativeAlternative, baseSentence);

  const startSec = Math.max(0, (block.audioStartMs ?? 0) / 1000);
  const endSec = Math.max(startSec + 0.4, (block.audioEndMs ?? 0) / 1000);
  const correctedText = feedback?.corrected || block.original;

  const detectedFillers = useMemo(() => {
    const text = block.original || '';
    const matches = text.match(FILLER_REGEX);
    return matches ? Array.from(new Set(matches.map((m) => m.toLowerCase()))) : [];
  }, [block.original]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!isActiveVoice) {
      if (!audio.paused) audio.pause();
      return;
    }

    pendingSeekRef.current = startSec;
    if (audio.readyState >= 1) {
      try {
        audio.currentTime = startSec;
      } catch {
        // Live recording streams can reject an early seek.
      }
    }

    audio
      .play()
      .catch((error) => {
        console.warn('Could not play sentence audio:', error);
        setActiveVoiceBlockId(null);
      });
  }, [isActiveVoice, audioSrc, startSec, setActiveVoiceBlockId]);

  const handleLoadedMetadata = () => {
    const audio = audioRef.current;
    if (!audio || !isActiveVoice) return;
    const target = pendingSeekRef.current ?? startSec;
    pendingSeekRef.current = null;
    try {
      audio.currentTime = target;
    } catch {
      // Best effort for streamed blobs.
    }
  };

  const handleCanPlay = () => {
    const audio = audioRef.current;
    if (!audio || !isActiveVoice) return;
    if (pendingSeekRef.current !== null) {
      const target = pendingSeekRef.current;
      pendingSeekRef.current = null;
      try {
        audio.currentTime = target;
      } catch {
        // ignore
      }
    }
  };

  const handleTimeUpdate = () => {
    const audio = audioRef.current;
    if (!audio || !isActiveVoice) return;
    if (audio.currentTime >= endSec) {
      audio.pause();
      setActiveVoiceBlockId(null);
    }
  };

  const handleVoiceToggle = useCallback(() => {
    if (isActiveVoice) {
      const audio = audioRef.current;
      if (audio) audio.pause();
      setActiveVoiceBlockId(null);
    } else {
      if (isCoachSpeaking) {
        tts.stop();
      }
      setActiveVoiceBlockId(block.id);
    }
  }, [block.id, isActiveVoice, isCoachSpeaking, tts, setActiveVoiceBlockId]);

  const handleAccurateTtsToggle = useCallback(() => {
    if (isCoachSpeaking) {
      tts.stop();
    } else {
      if (isActiveVoice) {
        const audio = audioRef.current;
        if (audio) audio.pause();
        setActiveVoiceBlockId(null);
      }
      onSpeak(feedback?.original || block.original, correctedTtsId);
    }
  }, [isCoachSpeaking, tts, isActiveVoice, setActiveVoiceBlockId, onSpeak, feedback?.original, block.original, correctedTtsId]);

  if (isNatural) {
    return (
      <article
        className="overflow-hidden rounded-xl border border-line bg-surface"
        aria-busy={false}
      >
        <div className="flex min-h-[44px] items-center justify-between gap-3 px-3.5 py-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Tooltip
              content="Reads naturally"
              side="top"
              className="inline-flex shrink-0"
            >
              <span role="img" aria-label="Reads naturally">
                <CheckCircle2
                  className="h-4 w-4 shrink-0 text-positive"
                  aria-hidden="true"
                />
              </span>
            </Tooltip>
            <span className="tnum shrink-0 text-xs font-medium text-muted">
              #{index}
            </span>
            <p
              className="min-w-0 flex-1 truncate text-[14px] leading-snug text-ink"
              title={feedback?.original || block.original}
            >
              {feedback?.original || block.original}
            </p>
            {detectedFillers.length > 0 && (
              <span
                className="hidden shrink-0 rounded-sm border border-line bg-surface2 px-1.5 py-0.5 text-[10px] text-faint sm:inline-flex"
                title={`Spoken filler detected: ${detectedFillers.join(', ')}`}
              >
                {detectedFillers.length} {detectedFillers.length === 1 ? 'filler' : 'fillers'}
              </span>
            )}
            {isVoicePlaying && <EqBars className="shrink-0 text-positive" />}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {hasAudio && (
              <IconButton
                label={isVoicePlaying ? 'Pause my voice' : 'Play my voice'}
                icon={isVoicePlaying ? Pause : Play}
                tone="positive"
                active={isVoicePlaying}
                onClick={handleVoiceToggle}
                iconClassName={isVoicePlaying ? undefined : 'ml-0.5'}
              />
            )}
            <IconButton
              label={isCoachSpeaking ? 'Stop voice' : 'Listen with coach voice'}
              icon={isCoachSpeaking ? Square : Volume2}
              tone="positive"
              active={isCoachSpeaking}
              onClick={handleAccurateTtsToggle}
            />
            <IconButton
              label={
                block.isStarred ? 'Remove from journal' : 'Save to journal'
              }
              icon={Star}
              tone="warning"
              active={Boolean(block.isStarred)}
              iconClassName={block.isStarred ? 'fill-current' : undefined}
              onClick={() => onToggleStar(block)}
              disabled={!block.utteranceId}
            />
          </div>
        </div>

        {showNative && (
          <div className="border-t border-rule bg-surface2/40 px-3.5 py-2.5">
            <p className="mb-1.5 text-xs font-medium text-warning">More native</p>
            <ShadowingRow
              targetText={nativeAlternative}
              targetId={`${block.id}:native`}
              utteranceId={block.utteranceId}
              playingId={nativeTtsId}
              tts={tts}
              onSpeak={onSpeak}
              speakerTone="warning"
              speakerLabel="Listen to phrasing"
              speakerActiveLabel="Stop phrasing"
              onRecordingStart={onShadowRecordingStart}
              onRecordingStop={onShadowRecordingStop}
            />
          </div>
        )}

        {audioSrc && (
          <audio
            ref={audioRef}
            src={audioSrc}
            preload="metadata"
            onLoadedMetadata={handleLoadedMetadata}
            onCanPlay={handleCanPlay}
            onTimeUpdate={handleTimeUpdate}
            onEnded={() => {
              setActiveVoiceBlockId(null);
            }}
            className="hidden"
          />
        )}
      </article>
    );
  }

  return (
    <article
      className="overflow-hidden rounded-xl border border-line bg-surface"
      aria-busy={isEvaluating}
    >
      <header className="flex items-start justify-between gap-3 px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
          <span className="tnum font-medium text-ink">#{index}</span>
          <span className="tnum">
            {formatOffset(block.audioStartMs)}–{formatOffset(block.audioEndMs)}
          </span>

          {isEvaluating && (
            <span className="inline-flex items-center gap-1.5 text-muted">
              <Loader2
                className="h-3 w-3 animate-spin text-muted"
                aria-hidden="true"
              />
              Analyzing...
            </span>
          )}

          {isError && <span className="text-warning">Not evaluated</span>}

          {isReady && hasError && feedback?.category && (
            <span className="rounded-sm bg-negative-tint px-1.5 py-0.5 text-[11px] font-medium leading-4 text-negative">
              {feedback.category}
            </span>
          )}

          {detectedFillers.length > 0 && (
            <span
              className="rounded-sm border border-line bg-surface2 px-1.5 py-0.5 text-[10px] text-faint"
              title={`Spoken filler detected: ${detectedFillers.join(', ')}`}
            >
              {detectedFillers.length} {detectedFillers.length === 1 ? 'filler' : 'fillers'}
            </span>
          )}

          {isVoicePlaying && <EqBars className="text-positive" />}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {hasAudio && (
            <IconButton
              label={isVoicePlaying ? 'Pause my voice' : 'Play my voice'}
              icon={isVoicePlaying ? Pause : Play}
              tone="positive"
              active={isVoicePlaying}
              onClick={handleVoiceToggle}
              iconClassName={isVoicePlaying ? undefined : 'ml-0.5'}
            />
          )}
          <IconButton
            label={
              block.isStarred ? 'Remove from journal' : 'Save to journal'
            }
            icon={Star}
            tone="warning"
            active={Boolean(block.isStarred)}
            iconClassName={block.isStarred ? 'fill-current' : undefined}
            onClick={() => onToggleStar(block)}
            disabled={!block.utteranceId}
          />
        </div>
      </header>

      {audioSrc && (
        <audio
          ref={audioRef}
          src={audioSrc}
          preload="metadata"
          onLoadedMetadata={handleLoadedMetadata}
            onCanPlay={handleCanPlay}
          onTimeUpdate={handleTimeUpdate}
          onEnded={() => {
            setActiveVoiceBlockId(null);
          }}
          className="hidden"
        />
      )}

      <div className="px-4 pb-3.5">
        <p className="text-[15px] leading-7 text-ink">
          {isEvaluating ? (
            block.original
          ) : (
            <HighlightedSpan
              text={feedback?.original || block.original}
              span={hasError ? feedback?.error_span ?? '' : ''}
              tone="negative"
            />
          )}
        </p>

        {isReady && hasError && feedback?.reason && (
          <p className="mt-1.5 text-sm leading-6 text-muted">
            {feedback.reason}
          </p>
        )}

        {isError && (
          <div className="mt-2 flex items-start justify-between gap-3">
            <p className="flex items-start gap-2 text-xs leading-5 text-warning">
              <AlertCircle
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>
                {block.errorMessage ||
                  'The coach could not evaluate this sentence.'}
              </span>
            </p>
            <IconButton
              label="Retry analysis"
              icon={RotateCcw}
              tone="warning"
              onClick={() => onRetry(block)}
            />
          </div>
        )}
      </div>

      {isReady && hasError && (
        <div className="border-t border-rule px-4 py-3">
          <p className="text-xs font-medium text-muted mb-1.5">Correction</p>
          <ShadowingRow
            targetText={correctedText}
            targetId={`${block.id}:corrected`}
            utteranceId={block.utteranceId}
            playingId={correctedTtsId}
            tts={tts}
            onSpeak={onSpeak}
            highlightSpan={feedback?.corrected_span}
            speakerLabel="Listen to correction"
            speakerActiveLabel="Stop correction"
            onRecordingStart={onShadowRecordingStart}
            onRecordingStop={onShadowRecordingStop}
          />
        </div>
      )}

      {isReady && showNative && (
        <div className="border-t border-rule bg-surface2/40 px-4 py-3">
          <p className="mb-1.5 text-xs font-medium text-warning">More native</p>
          <ShadowingRow
            targetText={nativeAlternative}
            targetId={`${block.id}:native`}
            utteranceId={block.utteranceId}
            playingId={nativeTtsId}
            tts={tts}
            onSpeak={onSpeak}
            speakerTone="warning"
            speakerLabel="Listen to phrasing"
            speakerActiveLabel="Stop phrasing"
            onRecordingStart={onShadowRecordingStart}
            onRecordingStop={onShadowRecordingStop}
          />
        </div>
      )}
    </article>
  );
});
