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
  Star,
  Volume2,
} from 'lucide-react';
import type { SentenceBlock } from '@/lib/coach/types';
import type { BrowserTTSController } from '@/hooks/useBrowserTTS';
import { ShadowingPracticeBox } from '@/components/ShadowingPracticeBox';
import { IconButton } from '@/components/ui/IconButton';
import { Collapse } from '@/components/ui/Collapse';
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

function TtsHighlightedText({
  text,
  active,
  charIndex,
}: {
  text: string;
  active: boolean;
  charIndex: number;
}) {
  const parts = useMemo(() => {
    const matches = Array.from(text.matchAll(/\S+/g));
    return matches.map((match) => ({
      word: match[0],
      start: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
    }));
  }, [text]);

  if (!active || charIndex < 0) return <>{text}</>;

  return (
    <>
      {parts.map((part, index) => {
        const isActive = charIndex >= part.start && charIndex < part.end;
        return (
          <span key={`${part.start}-${index}`}>
            <span
              className={
                isActive
                  ? 'rounded-sm bg-active px-0.5 text-ink'
                  : undefined
              }
            >
              {part.word}
            </span>{' '}
          </span>
        );
      })}
    </>
  );
}

function isSameSentence(a: string, b: string): boolean {
  const normalize = (value: string) =>
    value.toLowerCase().replace(/[^a-z0-9]/g, '');
  return normalize(a) === normalize(b);
}

export function SentenceBlockCard({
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
  const [shadowTarget, setShadowTarget] = useState<
    'corrected' | 'native' | null
  >(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pendingSeekRef = useRef<number | null>(null);

  const isActiveVoice = activeVoiceBlockId === block.id;
  const isVoicePlaying = isActiveVoice;
  const audioSrc = block.liveAudioUrl ?? null;
  const hasAudio =
    !!audioSrc &&
    block.audioStartMs != null &&
    block.audioEndMs != null &&
    block.audioEndMs > block.audioStartMs;

  const { feedback } = block;
  const hasError = Boolean(feedback?.has_error);
  const isEvaluating = block.status === 'evaluating';
  const isError = block.status === 'error';

  const correctedTtsId = `${block.id}:corrected`;
  const nativeTtsId = `${block.id}:native`;
  const correctedTtsActive =
    tts.isSpeaking && tts.activePlayingId === correctedTtsId;
  const nativeTtsActive =
    tts.isSpeaking && tts.activePlayingId === nativeTtsId;

  const nativeAlternative = feedback?.better_native_alternative?.trim() ?? '';
  const showNative =
    !!nativeAlternative &&
    !!feedback?.corrected &&
    !isSameSentence(nativeAlternative, feedback.corrected);

  const startSec = Math.max(0, (block.audioStartMs ?? 0) / 1000);
  const endSec = Math.max(startSec + 0.4, (block.audioEndMs ?? 0) / 1000);
  const correctedText = feedback?.corrected || block.original;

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
      setActiveVoiceBlockId(block.id);
    }
  }, [block.id, isActiveVoice, setActiveVoiceBlockId]);

  const toggleShadow = (target: 'corrected' | 'native') => {
    tts.stop();
    setShadowTarget((current) => (current === target ? null : target));
  };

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
            <span className="inline-flex items-center gap-1 text-muted">
              <Loader2
                className="h-3 w-3 animate-spin"
                aria-hidden="true"
              />
              Evaluating
            </span>
          )}

          {isError && <span className="text-warning">Not evaluated</span>}

          {block.status === 'ready' && !hasError && (
            <span className="text-positive">Accurate</span>
          )}

          {block.status === 'ready' && hasError && feedback?.category && (
            <span className="rounded-sm bg-negative-tint px-1.5 py-0.5 text-[11px] font-medium leading-4 text-negative">
              {feedback.category}
            </span>
          )}

          {feedback?.latency_ms ? (
            <span className="tnum text-faint">{feedback.latency_ms}ms</span>
          ) : null}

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

        {isEvaluating && (
          <div className="mt-2.5 space-y-2" aria-hidden="true">
            <div className="h-2 w-2/3 animate-pulse rounded-full bg-active" />
            <div className="h-2 w-2/5 animate-pulse rounded-full bg-rule" />
          </div>
        )}

        {block.status === 'ready' && hasError && feedback?.reason && (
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

      {block.status === 'ready' && hasError && (
        <>
          <div className="border-t border-rule px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs text-muted">Correction</p>
                <p className="mt-1 text-[15px] font-medium leading-7 text-ink">
                  {correctedTtsActive ? (
                    <TtsHighlightedText
                      text={correctedText}
                      active
                      charIndex={tts.activeCharIndex}
                    />
                  ) : (
                    <HighlightedSpan
                      text={correctedText}
                      span={feedback?.corrected_span ?? ''}
                      tone="positive"
                    />
                  )}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <IconButton
                  label={
                    correctedTtsActive
                      ? 'Stop correction'
                      : 'Listen to correction'
                  }
                  icon={correctedTtsActive ? Square : Volume2}
                  tone="positive"
                  active={correctedTtsActive}
                  onClick={() => {
                    if (correctedTtsActive) tts.stop();
                    else onSpeak(correctedText, correctedTtsId);
                  }}
                />
                <IconButton
                  label={
                    shadowTarget === 'corrected'
                      ? 'Close shadowing'
                      : 'Shadow this sentence'
                  }
                  icon={Mic}
                  tone="positive"
                  active={shadowTarget === 'corrected'}
                  onClick={() => toggleShadow('corrected')}
                />
              </div>
            </div>
          </div>

          <Collapse open={shadowTarget === 'corrected'}>
            <div className="border-t border-rule bg-surface2 px-4 py-3">
              <ShadowingPracticeBox
                targetText={correctedText}
                targetId={`${block.id}:corrected`}
                tts={tts}
                onSpeak={onSpeak}
                onRecordingStart={onShadowRecordingStart}
                onRecordingStop={onShadowRecordingStop}
              />
            </div>
          </Collapse>
        </>
      )}

      {block.status === 'ready' && !hasError && (
        <>
          <div className="flex items-center justify-between gap-3 border-t border-rule px-4 py-2.5">
            <p className="flex items-center gap-1.5 text-sm text-ink">
              <CheckCircle2
                className="h-4 w-4 text-positive"
                aria-hidden="true"
              />
              Reads naturally
            </p>
            <div className="flex items-center gap-0.5">
              <IconButton
                label={
                  correctedTtsActive
                    ? 'Stop voice'
                    : 'Listen with the coach voice'
                }
                icon={correctedTtsActive ? Square : Volume2}
                tone="positive"
                active={correctedTtsActive}
                onClick={() => {
                  if (correctedTtsActive) tts.stop();
                  else onSpeak(correctedText, correctedTtsId);
                }}
              />
              <IconButton
                label={
                  shadowTarget === 'corrected'
                    ? 'Close shadowing'
                    : 'Practice saying this'
                }
                icon={Mic}
                tone="positive"
                active={shadowTarget === 'corrected'}
                onClick={() => toggleShadow('corrected')}
              />
            </div>
          </div>

          <Collapse open={shadowTarget === 'corrected'}>
            <div className="border-t border-rule bg-surface2 px-4 py-3">
              <ShadowingPracticeBox
                targetText={correctedText}
                targetId={`${block.id}:corrected`}
                tts={tts}
                onSpeak={onSpeak}
                onRecordingStart={onShadowRecordingStart}
                onRecordingStop={onShadowRecordingStop}
              />
            </div>
          </Collapse>
        </>
      )}

      {block.status === 'ready' && showNative && (
        <>
          <div className="flex items-start justify-between gap-3 border-t border-rule px-4 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-medium text-warning">More native</p>
              <p className="mt-0.5 text-sm leading-6 text-ink">
                {nativeTtsActive ? (
                  <TtsHighlightedText
                    text={nativeAlternative}
                    active
                    charIndex={tts.activeCharIndex}
                  />
                ) : (
                  nativeAlternative
                )}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <IconButton
                label={
                  nativeTtsActive ? 'Stop phrasing' : 'Listen to phrasing'
                }
                icon={nativeTtsActive ? Square : Volume2}
                tone="warning"
                active={nativeTtsActive}
                onClick={() => {
                  if (nativeTtsActive) tts.stop();
                  else onSpeak(nativeAlternative, nativeTtsId);
                }}
              />
              <IconButton
                label={
                  shadowTarget === 'native'
                    ? 'Close phrasing practice'
                    : 'Shadow the phrasing'
                }
                icon={Mic}
                tone="warning"
                active={shadowTarget === 'native'}
                onClick={() => toggleShadow('native')}
              />
            </div>
          </div>

          <Collapse open={shadowTarget === 'native'}>
            <div className="border-t border-rule bg-surface2 px-4 py-3">
              <ShadowingPracticeBox
                targetText={nativeAlternative}
                targetId={`${block.id}:native`}
                tts={tts}
                onSpeak={onSpeak}
                onRecordingStart={onShadowRecordingStart}
                onRecordingStop={onShadowRecordingStop}
              />
            </div>
          </Collapse>
        </>
      )}
    </article>
  );
}
