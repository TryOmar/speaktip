'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Download,
  Loader2,
  Pause,
  Play,
  Search,
  Sparkles,
  Star,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { IconButton } from '@/components/ui/IconButton';
import { EqBars } from '@/components/ui/EqBars';
import { cn } from '@/lib/cn';
import { useTTS } from '@/components/TTSProvider';
import { SRSReviewModal, type SRSCardItem } from '@/components/SRSReviewModal';
import { generateClozePrompt } from '@/lib/coach/srsAlgorithm';

interface JournalEntry {
  sessionId?: string | null;
  utteranceId: string;
  text: string;
  isStarred: boolean;
  language: string;
  audioUrl?: string | null;
  audioStartMs?: number | null;
  audioEndMs?: number | null;
  createdAt: string;
  hasError: boolean;
  original: string;
  corrected: string;
  errorSpan: string;
  correctedSpan: string;
  category: string;
  reason: string;
  betterNativeAlternative: string;
  latencyMs: number;
  shadowing?: {
    bestAccuracy: number;
    isPassed: boolean;
    attemptsCount: number;
    audioUrl?: string | null;
  } | null;
}

const FILTER_OPTIONS = [
  { value: 'ALL', label: 'All' },
  { value: 'NEEDS_PRACTICE', label: 'Needs practice' },
  { value: 'MASTERED', label: 'Mastered' },
  { value: 'ERRORS', label: 'Errors' },
  { value: 'FLUENT', label: 'Fluent' },
  { value: 'Grammar', label: 'Grammar' },
  { value: 'Verb Tense', label: 'Verb tense' },
  { value: 'Preposition', label: 'Preposition' },
  { value: 'Word Choice', label: 'Word choice' },
];

function formatOffset(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || ms < 0) return '0:00';
  const totalSeconds = Math.floor(ms / 1000);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export default function JournalPage() {
  const tts = useTTS();
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [starredOnly, setStarredOnly] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const [isFlashcardsOpen, setIsFlashcardsOpen] = useState(false);

  // Audio playback
  const [playingUtteranceId, setPlayingUtteranceId] = useState<string | null>(
    null
  );
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioStopTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Playing shadowing audio take
  const [playingShadowingId, setPlayingShadowingId] = useState<string | null>(null);
  const shadowingAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      if (audioStopTimerRef.current) clearTimeout(audioStopTimerRef.current);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (shadowingAudioRef.current) {
        shadowingAudioRef.current.pause();
        shadowingAudioRef.current = null;
      }
      tts.stop();
    };
  }, [tts]);

  const playVoice = (
    audioUrl: string,
    startMs?: number | null,
    endMs?: number | null,
    utteranceId?: string
  ) => {
    if (tts.isSpeaking) {
      tts.stop();
    }

    if (playingUtteranceId === utteranceId) {
      if (audioRef.current) audioRef.current.pause();
      if (audioStopTimerRef.current) clearTimeout(audioStopTimerRef.current);
      setPlayingUtteranceId(null);
      return;
    }

    if (audioStopTimerRef.current) clearTimeout(audioStopTimerRef.current);
    if (!audioRef.current) {
      audioRef.current = new Audio();
    }

    const audio = audioRef.current;
    audio.src = audioUrl;

    const startSec = (startMs ?? 0) / 1000;
    const endSec = (endMs ?? (startMs ? startMs + 3000 : 3000)) / 1000;
    const duration = Math.max(0.6, endSec - startSec);

    audio.currentTime = startSec;
    audio
      .play()
      .then(() => {
        setPlayingUtteranceId(utteranceId || null);
        audioStopTimerRef.current = setTimeout(() => {
          audio.pause();
          setPlayingUtteranceId(null);
        }, duration * 1000);
      })
      .catch((err) => {
        console.warn('Could not play journal audio:', err);
        setPlayingUtteranceId(null);
      });

    audio.onended = () => {
      setPlayingUtteranceId(null);
    };
  };

  const playShadowingAudio = (audioUrl: string, utteranceId: string) => {
    if (tts.isSpeaking) {
      tts.stop();
    }

    if (playingShadowingId === utteranceId) {
      shadowingAudioRef.current?.pause();
      setPlayingShadowingId(null);
      return;
    }
    if (!shadowingAudioRef.current) {
      shadowingAudioRef.current = new Audio();
    }
    const audio = shadowingAudioRef.current;
    audio.src = audioUrl;
    audio.currentTime = 0;
    audio
      .play()
      .then(() => setPlayingShadowingId(utteranceId))
      .catch((err) => {
        console.warn('Could not play shadowing audio:', err);
        setPlayingShadowingId(null);
      });
    audio.onended = () => setPlayingShadowingId(null);
  };

  const fetchEntries = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (search) params.append('q', search);
      if (starredOnly) params.append('starred', 'true');
      params.append('limit', '50');

      const res = await fetch(`/api/journal?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        setEntries(data.data || []);
        setHasMore(Boolean(data.hasMore));
        setNextCursor(data.nextCursor ?? null);
      }
    } catch (err) {
      console.error('Failed to fetch journal:', err);
    } finally {
      setLoading(false);
    }
  }, [search, starredOnly]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    try {
      setLoadingMore(true);
      const params = new URLSearchParams();
      if (search) params.append('q', search);
      if (starredOnly) params.append('starred', 'true');
      params.append('cursor', nextCursor);
      params.append('limit', '50');

      const res = await fetch(`/api/journal?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        setEntries((prev) => [...prev, ...(data.data || [])]);
        setHasMore(Boolean(data.hasMore));
        setNextCursor(data.nextCursor ?? null);
      }
    } catch (err) {
      console.error('Failed to load more journal entries:', err);
    } finally {
      setLoadingMore(false);
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    if (!sessionId) return;
    const confirmed = window.confirm(
      'Are you sure you want to delete this session and its audio recording? This action cannot be undone.'
    );
    if (!confirmed) return;

    try {
      setDeletingSessionId(sessionId);
      const res = await fetch(`/api/journal?sessionId=${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (data.success) {
        setEntries((prev) => prev.filter((item) => item.sessionId !== sessionId));
      } else {
        alert(data.error || 'Failed to delete session');
      }
    } catch (err) {
      console.error('Failed to delete session:', err);
      alert('Network error while deleting session');
    } finally {
      setDeletingSessionId(null);
    }
  };

  useEffect(() => {
    const timeout = setTimeout(() => {
      fetchEntries();
    }, 250);
    return () => clearTimeout(timeout);
  }, [fetchEntries]);

  const toggleStar = async (
    utteranceId: string,
    currentStarred: boolean
  ) => {
    try {
      await fetch('/api/journal', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ utteranceId, isStarred: !currentStarred }),
      });
      setEntries((prev) =>
        prev.map((entry) =>
          entry.utteranceId === utteranceId
            ? { ...entry, isStarred: !currentStarred }
            : entry
        )
      );
    } catch (err) {
      console.error('Failed to star:', err);
    }
  };

  const exportMarkdown = () => {
    const today = new Date().toISOString().split('T')[0];
    let md = `# English Learning Journal — ${today}\n\n---\n\n`;
    md += `## Chronological Transcripts\n\n`;
    md += `| Time | Utterance | Status |\n`;
    md += `|------|-----------|--------|\n`;

    entries.forEach((entry) => {
      const time = new Date(entry.createdAt).toLocaleTimeString();
      const status = entry.hasError
        ? `Correction (${entry.category})`
        : `Fluent`;
      md += `| ${time} | ${entry.text.replace(/\|/g, '-')} | ${status} |\n`;
    });

    md += `\n---\n\n## Coaching Corrections & Upgrades\n\n`;
    md += `| Time | Original | Corrected | Native Upgrade | Reason |\n`;
    md += `|------|----------|-----------|----------------|--------|\n`;

    entries
      .filter((entry) => entry.hasError)
      .forEach((entry) => {
        const time = new Date(entry.createdAt).toLocaleTimeString();
        md += `| ${time} | ${entry.original.replace(/\|/g, '-')} | ${entry.corrected.replace(
          /\|/g,
          '-'
        )} | ${entry.betterNativeAlternative.replace(/\|/g, '-')} | ${entry.reason.replace(/\|/g, '-')} |\n`;
      });

    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `english_learning_log_${today}.md`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const filteredEntries = entries.filter((entry) => {
    if (categoryFilter === 'ALL') return true;
    if (categoryFilter === 'NEEDS_PRACTICE') {
      return entry.hasError && (!entry.shadowing || !entry.shadowing.isPassed);
    }
    if (categoryFilter === 'MASTERED') {
      return entry.shadowing?.isPassed === true;
    }
    if (categoryFilter === 'ERRORS') return entry.hasError;
    if (categoryFilter === 'FLUENT') return !entry.hasError;
    return entry.category === categoryFilter;
  });

  const unpracticedEntries = entries.filter(
    (entry) => entry.hasError && (!entry.shadowing || !entry.shadowing.isPassed)
  );

  const flashcardItems: SRSCardItem[] = unpracticedEntries.map((entry) => ({
    id: `journal_${entry.utteranceId}`,
    utteranceId: entry.utteranceId,
    promptText: entry.original || entry.text,
    targetText: entry.corrected || entry.betterNativeAlternative || entry.text,
    clozeText: generateClozePrompt(
      entry.corrected || entry.text,
      entry.errorSpan,
      entry.correctedSpan
    ),
    repetitionNumber: 0,
    easinessFactor: 2.5,
    intervalDays: 1,
    dueDate: new Date().toISOString(),
    category: entry.category,
    reason: entry.reason,
    nativeAlternative: entry.betterNativeAlternative,
  }));

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col px-4 pb-8 pt-5 sm:px-6 sm:pt-8">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            Journal
          </h1>
          <p className="mt-1 text-sm text-muted">
            Replay takes, revisit corrections, and drill error sentences with flashcards.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsFlashcardsOpen(true)}
            disabled={unpracticedEntries.length === 0}
            title={
              unpracticedEntries.length > 0
                ? `Practice ${unpracticedEntries.length} unpracticed corrections in flashcards`
                : 'All corrections in this view have been practiced'
            }
            className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md border border-line bg-surface px-3 text-xs font-semibold text-ink shadow-xs transition-colors hover:bg-surface2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)] disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
          >
            <Sparkles className="h-4 w-4 text-emerald-500" aria-hidden="true" />
            <span>Practice Flashcards ({unpracticedEntries.length})</span>
          </button>

          <button
            type="button"
            onClick={exportMarkdown}
            disabled={entries.length === 0}
            className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-surface2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)] disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Export markdown
          </button>
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-3 rounded-xl border border-line bg-surface p-3 md:flex-row md:items-center">
        <div className="relative w-full md:w-72">
          <Search
            className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
            aria-hidden="true"
          />
          <input
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search transcripts"
            aria-label="Search transcripts"
            className="h-9 w-full rounded-md border border-line bg-ground pl-9 pr-3 text-xs text-ink outline-none transition-colors placeholder:text-faint hover:border-faint focus-visible:border-faint focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]"
          />
        </div>

        <div className="flex w-full items-center gap-1 overflow-x-auto pb-1 md:pb-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <button
            type="button"
            onClick={() => setStarredOnly(!starredOnly)}
            aria-pressed={starredOnly}
            className={cn(
              'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-line px-2.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]',
              starredOnly
                ? 'bg-warning-tint font-medium text-warning'
                : 'text-muted hover:bg-surface2 hover:text-ink'
            )}
          >
            <Star
              className={cn('h-3.5 w-3.5', starredOnly && 'fill-current')}
              aria-hidden="true"
            />
            Starred
          </button>

          <span className="mx-1 h-4 w-px shrink-0 bg-line" aria-hidden="true" />

          {FILTER_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setCategoryFilter(option.value)}
              aria-pressed={categoryFilter === option.value}
              className={cn(
                'h-8 shrink-0 rounded-md border border-line px-2.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]',
                categoryFilter === option.value
                  ? 'bg-active font-medium text-ink'
                  : 'text-muted hover:bg-surface2 hover:text-ink'
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-6 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-medium text-ink">Entries</h2>
        <span className="tnum text-xs text-muted">
          {filteredEntries.length}
        </span>
      </div>

      <div className="mt-3">
        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-line bg-surface px-6 py-16 text-xs text-muted">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Loading entries
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="rounded-xl border border-line bg-surface px-6 py-16 text-center">
            <p className="text-sm font-medium text-ink">No entries found</p>
            <p className="mt-1 text-xs leading-5 text-muted">
              Try a different search or filter. New sentences appear here after
              each practice take.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredEntries.map((entry) => {
              const timeStr = new Date(entry.createdAt).toLocaleTimeString(
                [],
                {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                }
              );
              const isPlayingTake = playingUtteranceId === entry.utteranceId;
              const isPlayingCoach =
                tts.isSpeaking && tts.activePlayingId === `coach_${entry.utteranceId}`;

              return (
                <article
                  key={entry.utteranceId}
                  className="overflow-hidden rounded-xl border border-line bg-surface"
                >
                  <header className="flex items-start justify-between gap-3 px-4 py-2.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                      <span className="tnum">{timeStr}</span>

                      {entry.hasError ? (
                        <span className="rounded-sm bg-negative-tint px-1.5 py-0.5 text-[11px] font-medium leading-4 text-negative">
                          {entry.category}
                        </span>
                      ) : (
                        <span className="text-positive">Fluent</span>
                      )}

                      {entry.shadowing ? (
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              'rounded-sm px-1.5 py-0.5 text-[10px] font-medium leading-4',
                              entry.shadowing.isPassed
                                ? 'bg-positive-tint text-positive'
                                : 'bg-warning-tint text-warning'
                            )}
                            title={`${entry.shadowing.attemptsCount} practice attempts recorded`}
                          >
                            Shadowed {entry.shadowing.bestAccuracy}%
                          </span>
                          {entry.shadowing.audioUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                playShadowingAudio(
                                  entry.shadowing!.audioUrl!,
                                  entry.utteranceId
                                )
                              }
                              aria-label={
                                playingShadowingId === entry.utteranceId
                                  ? 'Pause shadow take'
                                  : 'Play shadow take'
                              }
                              title="Replay shadowing recording"
                              className={cn(
                                'flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors',
                                playingShadowingId === entry.utteranceId
                                  ? 'bg-positive text-positive-ink'
                                  : 'bg-surface2 text-ink hover:bg-rule'
                              )}
                            >
                              {playingShadowingId === entry.utteranceId ? (
                                <Pause className="h-3 w-3" />
                              ) : (
                                <Volume2 className="h-3 w-3" />
                              )}
                              <span>Replay</span>
                            </button>
                          )}
                        </div>
                      ) : entry.hasError ? (
                        <span className="rounded-sm bg-surface2 px-1.5 py-0.5 text-[10px] text-faint">
                          Not practiced
                        </span>
                      ) : null}

                      {typeof entry.audioStartMs === 'number' && (
                        <span className="tnum text-faint">
                          {formatOffset(entry.audioStartMs)}–
                          {formatOffset(entry.audioEndMs)}
                        </span>
                      )}

                      {(isPlayingTake || isPlayingCoach) && (
                        <EqBars className="text-positive" />
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      {/* Play User Audio Take */}
                      {entry.audioUrl && (
                        <IconButton
                          label={
                            isPlayingTake ? 'Pause my voice' : 'Play my voice'
                          }
                          icon={isPlayingTake ? Pause : Play}
                          tone="positive"
                          active={isPlayingTake}
                          onClick={() =>
                            playVoice(
                              entry.audioUrl!,
                              entry.audioStartMs,
                              entry.audioEndMs,
                              entry.utteranceId
                            )
                          }
                          iconClassName={
                            isPlayingTake ? undefined : 'ml-0.5'
                          }
                        />
                      )}

                      {/* Listen to Coach (TTS) */}
                      <IconButton
                        label={
                          isPlayingCoach ? 'Stop coach voice' : 'Listen to coach'
                        }
                        icon={isPlayingCoach ? VolumeX : Volume2}
                        tone="neutral"
                        active={isPlayingCoach}
                        onClick={() => {
                          const coachKey = `coach_${entry.utteranceId}`;
                          if (isPlayingCoach) {
                            tts.stop();
                          } else {
                            if (audioRef.current) {
                              audioRef.current.pause();
                              setPlayingUtteranceId(null);
                            }
                            if (shadowingAudioRef.current) {
                              shadowingAudioRef.current.pause();
                              setPlayingShadowingId(null);
                            }
                            const textToSpeak = entry.hasError
                              ? entry.corrected || entry.betterNativeAlternative || entry.text
                              : entry.text;
                            tts.speak(textToSpeak, coachKey);
                          }
                        }}
                      />

                      {/* Star Button */}
                      <IconButton
                        label={
                          entry.isStarred ? 'Remove star' : 'Star entry'
                        }
                        icon={Star}
                        tone="warning"
                        active={entry.isStarred}
                        iconClassName={
                          entry.isStarred ? 'fill-current' : undefined
                        }
                        onClick={() =>
                          toggleStar(entry.utteranceId, entry.isStarred)
                        }
                      />

                      {/* Delete Session Button */}
                      {entry.sessionId && (
                        <IconButton
                          label="Delete session"
                          icon={Trash2}
                          tone="negative"
                          active={deletingSessionId === entry.sessionId}
                          onClick={() =>
                            handleDeleteSession(entry.sessionId!)
                          }
                        />
                      )}
                    </div>
                  </header>

                  {entry.hasError ? (
                    <div className="space-y-1.5 border-t border-rule px-4 py-3 text-sm leading-6">
                      <p className="text-muted">
                        <span className="text-xs">Spoken </span>
                        <span className="line-through decoration-negative">
                          {entry.original}
                        </span>
                      </p>
                      <p className="text-positive">
                        <span className="text-xs text-muted">Corrected </span>
                        {entry.corrected}
                      </p>
                      {entry.betterNativeAlternative && (
                        <p className="text-ink">
                          <span className="text-xs text-warning">
                            More native{' '}
                          </span>
                          {entry.betterNativeAlternative}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="border-t border-rule px-4 py-3 text-sm leading-6 text-ink">
                      {entry.text}
                    </p>
                  )}
                </article>
              );
            })}

            {hasMore && (
              <div className="flex justify-center pt-4 pb-2">
                <button
                  type="button"
                  onClick={handleLoadMore}
                  disabled={loadingMore}
                  className="flex items-center gap-2 rounded-lg border border-line bg-surface px-4 py-2 text-xs font-medium text-ink transition-colors hover:bg-surface2 disabled:opacity-50"
                >
                  {loadingMore ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Loading more entries...</span>
                    </>
                  ) : (
                    <span>Load more entries</span>
                  )}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* In-app Spaced Repetition Flashcards Modal for Unpracticed Entries */}
      <SRSReviewModal
        isOpen={isFlashcardsOpen}
        onClose={() => setIsFlashcardsOpen(false)}
        initialItems={flashcardItems}
        title="Practice Unpracticed Flashcards"
        subtitle="Review corrections out loud to build natural English fluency"
        emptyMessage="No unpracticed sentences found! You have practiced all corrections in this view."
        onItemPracticed={({ utteranceId, accuracyPercent, isPassed }) => {
          if (!utteranceId) return;
          setEntries((prev) =>
            prev.map((e) =>
              e.utteranceId === utteranceId
                ? {
                    ...e,
                    shadowing: {
                      bestAccuracy: Math.max(e.shadowing?.bestAccuracy ?? 0, accuracyPercent),
                      isPassed,
                      attemptsCount: (e.shadowing?.attemptsCount ?? 0) + 1,
                      audioUrl: e.shadowing?.audioUrl ?? null,
                    },
                  }
                : e
            )
          );
        }}
      />
    </div>
  );
}
