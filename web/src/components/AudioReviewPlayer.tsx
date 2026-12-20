'use client';

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  Download,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { IconButton } from '@/components/ui/IconButton';
import { Tooltip } from '@/components/ui/Tooltip';
import { EqBars } from '@/components/ui/EqBars';
import { cn } from '@/lib/cn';

export interface AudioTimelineMarker {
  startMs: number;
  hasError: boolean;
  label?: string;
}

export interface AudioPlayerHandle {
  playSegment: (startMs: number, endMs: number, utteranceId?: string) => void;
  pause: () => void;
  seekTo: (seconds: number) => void;
}

interface AudioReviewPlayerProps {
  audioUrl: string | null;
  isRecording: boolean;
  recordingDuration: number;
  onTimeUpdate?: (currentTimeSec: number) => void;
  onActiveUtteranceChange?: (utteranceId: string | null) => void;
  onReset?: () => void;
  activeUtteranceTitle?: string | null;
  markers?: AudioTimelineMarker[];
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export const AudioReviewPlayer = forwardRef<
  AudioPlayerHandle,
  AudioReviewPlayerProps
>(function AudioReviewPlayer(
  {
    audioUrl,
    isRecording,
    recordingDuration,
    onTimeUpdate,
    onActiveUtteranceChange,
    onReset,
    activeUtteranceTitle,
    markers = [],
  },
  ref
) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [isMuted, setIsMuted] = useState(false);
  const [segmentEndSec, setSegmentEndSec] = useState<number | null>(null);
  const [activePlayingUtteranceId, setActivePlayingUtteranceId] = useState<
    string | null
  >(null);

  const speedOptions = [0.75, 1.0, 1.25, 1.5];

  useImperativeHandle(ref, () => ({
    playSegment(startMs: number, endMs: number, utteranceId?: string) {
      if (!audioRef.current || !audioUrl) return;
      const startSec = Math.max(0, startMs / 1000);
      const endSec = Math.max(startSec + 0.5, endMs / 1000);

      audioRef.current.currentTime = startSec;
      setCurrentTime(startSec);
      setSegmentEndSec(endSec);
      if (utteranceId) {
        setActivePlayingUtteranceId(utteranceId);
        onActiveUtteranceChange?.(utteranceId);
      }

      audioRef.current
        .play()
        .then(() => setIsPlaying(true))
        .catch((err) => console.warn('Could not play audio segment:', err));
    },
    pause() {
      if (audioRef.current) {
        audioRef.current.pause();
        setIsPlaying(false);
        setSegmentEndSec(null);
        setActivePlayingUtteranceId(null);
        onActiveUtteranceChange?.(null);
      }
    },
    seekTo(seconds: number) {
      if (audioRef.current) {
        audioRef.current.currentTime = seconds;
        setCurrentTime(seconds);
      }
    },
  }));

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  const handleLoadedMetadata = () => {
    if (!audioRef.current) return;
    let nextDuration = audioRef.current.duration;
    if (!Number.isFinite(nextDuration) || Number.isNaN(nextDuration)) {
      nextDuration = recordingDuration || 0;
    }
    setDuration(nextDuration);
  };

  const handleTimeUpdate = () => {
    if (!audioRef.current) return;
    const current = audioRef.current.currentTime;
    setCurrentTime(current);
    onTimeUpdate?.(current);

    if (segmentEndSec !== null && current >= segmentEndSec) {
      audioRef.current.pause();
      setIsPlaying(false);
      setSegmentEndSec(null);
      setActivePlayingUtteranceId(null);
      onActiveUtteranceChange?.(null);
    }
  };

  const handleEnded = () => {
    setIsPlaying(false);
    setSegmentEndSec(null);
    setActivePlayingUtteranceId(null);
    onActiveUtteranceChange?.(null);
  };

  const togglePlay = () => {
    if (!audioRef.current || !audioUrl) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
      setSegmentEndSec(null);
      setActivePlayingUtteranceId(null);
      onActiveUtteranceChange?.(null);
    } else {
      if (currentTime >= (duration || recordingDuration) - 0.2) {
        audioRef.current.currentTime = 0;
        setCurrentTime(0);
      }
      setSegmentEndSec(null);
      audioRef.current
        .play()
        .then(() => setIsPlaying(true))
        .catch((err) => console.warn('Audio play error:', err));
    }
  };

  const handleSeek = (event: React.ChangeEvent<HTMLInputElement>) => {
    const nextTime = parseFloat(event.target.value);
    if (audioRef.current) {
      audioRef.current.currentTime = nextTime;
      setCurrentTime(nextTime);
      setSegmentEndSec(null);
    }
  };

  const handleMarkerClick = (startMs: number) => {
    const targetSec = startMs / 1000;
    if (audioRef.current) {
      audioRef.current.currentTime = targetSec;
      setCurrentTime(targetSec);
      setSegmentEndSec(null);
      onTimeUpdate?.(targetSec);
    }
  };

  const cycleSpeed = () => {
    const currentIndex = speedOptions.indexOf(playbackRate);
    const nextIndex = (currentIndex + 1) % speedOptions.length;
    setPlaybackRate(speedOptions[nextIndex]);
  };

  const toggleMute = () => {
    if (audioRef.current) {
      audioRef.current.muted = !isMuted;
      setIsMuted(!isMuted);
    }
  };

  const effectiveDuration = duration > 0 ? duration : recordingDuration;
  const progressPercent =
    effectiveDuration > 0
      ? Math.min(
          100,
          Math.max(
            0,
            ((isRecording ? recordingDuration : currentTime) / effectiveDuration) *
              100
          )
        )
      : 0;

  if (isRecording) {
    return (
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted">
        <span className="h-1.5 w-1.5 rec-pulse shrink-0 rounded-full bg-negative" />
        <span className="tnum text-sm font-medium text-ink">
          {formatTime(recordingDuration)}
        </span>
        <span className="truncate">Capturing take</span>
      </div>
    );
  }

  if (!audioUrl) {
    return (
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted">
          Record a take to review the timeline here.
        </p>
        {onReset && recordingDuration > 0 && (
          <IconButton
            label="Start a new take"
            icon={RotateCcw}
            onClick={onReset}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-2">
      {audioUrl && (
        <audio
          ref={audioRef}
          src={audioUrl}
          onTimeUpdate={handleTimeUpdate}
          onLoadedMetadata={handleLoadedMetadata}
          onEnded={handleEnded}
          preload="metadata"
          className="hidden"
        />
      )}

      <IconButton
        label={isPlaying ? 'Pause take' : 'Play take'}
        icon={isPlaying ? Pause : Play}
        tone="solid"
        active={isPlaying}
        onClick={togglePlay}
        disabled={!audioUrl}
        iconClassName={isPlaying ? undefined : 'ml-0.5'}
      />

      <div className="flex min-w-[150px] flex-1 items-center gap-2">
        <span className="tnum w-9 shrink-0 text-right text-xs text-muted">
          {formatTime(currentTime)}
        </span>
        <div className="relative flex h-5 flex-1 items-center rounded-full focus-within:ring-2 focus-within:ring-[var(--vc-focus)] focus-within:ring-offset-2 focus-within:ring-offset-surface">
          <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-active">
            <div
              className="h-full rounded-full bg-ink transition-[width] duration-100"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          {/* Sentence & correction timeline markers */}
          {effectiveDuration > 0 &&
            markers.map((marker, idx) => {
              const markerPercent = Math.min(
                100,
                Math.max(0, (marker.startMs / 1000 / effectiveDuration) * 100)
              );
              const label =
                marker.label ||
                (marker.hasError ? 'Correction' : 'Accurate sentence');
              return (
                <Tooltip key={idx} content={label}>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleMarkerClick(marker.startMs);
                    }}
                    style={{ left: `${markerPercent}%` }}
                    aria-label={`Jump to sentence at ${formatTime(marker.startMs / 1000)}: ${label}`}
                    className={cn(
                      'absolute top-1/2 h-3.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full z-20 cursor-pointer hover:scale-125 transition-all focus:outline-none focus:ring-1 focus:ring-[var(--vc-focus)]',
                      marker.hasError ? 'bg-negative' : 'bg-positive'
                    )}
                  />
                </Tooltip>
              );
            })}

          <input
            type="range"
            min={0}
            max={effectiveDuration || 1}
            step={0.1}
            value={currentTime}
            onChange={handleSeek}
            disabled={!audioUrl}
            aria-label="Audio timeline"
            className="relative z-10 h-5 w-full cursor-pointer appearance-none bg-transparent opacity-0 disabled:cursor-not-allowed"
          />
        </div>
        <span className="tnum w-9 shrink-0 text-xs text-muted">
          {formatTime(effectiveDuration)}
        </span>
        {isPlaying && <EqBars className="text-positive" />}
      </div>

      <div className="ml-auto flex items-center gap-0.5">
        <Tooltip content="Playback speed">
          <button
            type="button"
            onClick={cycleSpeed}
            aria-label={`Playback speed ${playbackRate}×`}
            className="inline-flex h-8 min-w-9 items-center justify-center rounded-md px-1.5 text-xs font-medium text-muted transition-colors hover:bg-surface2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]"
          >
            <span className="tnum">{playbackRate}×</span>
          </button>
        </Tooltip>

        <IconButton
          label={isMuted ? 'Unmute take' : 'Mute take'}
          icon={isMuted ? VolumeX : Volume2}
          onClick={toggleMute}
          active={isMuted}
        />

        <Tooltip content="Export WebM">
          <a
            href={audioUrl}
            download="voice-coach-take.webm"
            aria-label="Export take as WebM"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
          </a>
        </Tooltip>

        {onReset && (audioUrl || recordingDuration > 0) && (
          <IconButton
            label="Start a new take"
            icon={RotateCcw}
            onClick={onReset}
          />
        )}
      </div>

      {activeUtteranceTitle && activePlayingUtteranceId && (
        <span className="sr-only" aria-live="polite">
          Playing {activeUtteranceTitle}
        </span>
      )}
    </div>
  );
});
