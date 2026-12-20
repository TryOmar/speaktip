'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Volume2, Play, Square, Star, Search, ChevronDown, Info } from 'lucide-react';
import {
  TTS_RATES,
  isEdgeNaturalVoice,
  type VoiceMetadata,
} from '@/hooks/useBrowserTTS';
import { useTTS } from '@/components/TTSProvider';
import { cn } from '@/lib/cn';
import { getVoiceTestMessage } from '@/lib/coach/voicePersona';

export const TEST_SENTENCE =
  'Hello. This is how your coach will read a correction aloud.';

export const TEST_VOICE_EVENT = 'voice-coach:test-voice';

type AccentFilter = 'ALL' | 'US' | 'GB' | 'AU';
type GenderFilter = 'ALL' | 'female' | 'male';

export interface VoiceSelectorBarProps {
  defaultOpen?: boolean;
}

export function VoiceSelectorBar({ defaultOpen = false }: VoiceSelectorBarProps = {}) {
  const tts = useTTS();
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [searchQuery, setSearchQuery] = useState('');
  const [accentFilter, setAccentFilter] = useState<AccentFilter>('ALL');
  const [genderFilter, setGenderFilter] = useState<GenderFilter>('ALL');
  const [activeIndex, setActiveIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const lastTestSentenceRef = useRef<string | null>(null);

  const isTesting = tts.isSpeaking && tts.activePlayingId === 'voice-test';

  const handleTest = () => {
    if (isTesting) {
      tts.stop();
      return;
    }
    const voice = tts.selectedVoiceMeta?.voice ?? tts.selectedVoice;
    const sentence = getVoiceTestMessage(voice, lastTestSentenceRef.current);
    lastTestSentenceRef.current = sentence;

    const event = new CustomEvent(TEST_VOICE_EVENT, {
      cancelable: true,
      detail: { text: sentence },
    });
    window.dispatchEvent(event);
    if (!event.defaultPrevented) {
      tts.speak(sentence, 'voice-test');
    }
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      setTimeout(() => searchInputRef.current?.focus(), 50);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  // Filter and group voices (English only with accent and gender filtering)
  const filteredVoices = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    const list = tts.voicesWithMeta;

    const matched = list.filter((meta) => {
      if (accentFilter !== 'ALL' && meta.accent !== accentFilter) {
        return false;
      }

      if (genderFilter !== 'ALL' && meta.gender !== genderFilter) {
        return false;
      }

      if (q) {
        const matchClean = meta.cleanName.toLowerCase().includes(q);
        const matchRaw = meta.voice.name.toLowerCase().includes(q);
        const matchAccent = meta.accent.toLowerCase().includes(q);
        const matchVendor = meta.vendor.toLowerCase().includes(q);
        const matchGender = meta.gender.toLowerCase().includes(q);
        return matchClean || matchRaw || matchAccent || matchVendor || matchGender;
      }

      return true;
    });

    // UI-level defensive deduplication pass
    const map = new Map<string, VoiceMetadata>();
    for (const meta of matched) {
      const uiKey = `${meta.cleanName.trim().toLowerCase()}__${meta.voice.lang.replace('_', '-').toLowerCase()}`;
      if (!map.has(uiKey)) {
        map.set(uiKey, meta);
      } else {
        const existing = map.get(uiKey)!;
        const metaIsNatural = isEdgeNaturalVoice(meta.voice);
        const existingIsNatural = isEdgeNaturalVoice(existing.voice);
        if (metaIsNatural && !existingIsNatural) {
          map.set(uiKey, meta);
        } else if (meta.quality === 'premium' && existing.quality !== 'premium') {
          map.set(uiKey, meta);
        }
      }
    }

    return Array.from(map.values());
  }, [tts.voicesWithMeta, searchQuery, accentFilter, genderFilter]);

  // Group into Favorites, Natural Voices, Premium Voices, System Voices
  const groupedVoices = useMemo(() => {
    const favoritesSet = new Set(tts.favorites);

    const favs: VoiceMetadata[] = [];
    const natural: VoiceMetadata[] = [];
    const premium: VoiceMetadata[] = [];
    const system: VoiceMetadata[] = [];

    for (const meta of filteredVoices) {
      if (favoritesSet.has(meta.voiceURI)) {
        favs.push(meta);
      } else if (isEdgeNaturalVoice(meta.voice)) {
        natural.push(meta);
      } else if (meta.quality === 'premium') {
        premium.push(meta);
      } else {
        system.push(meta);
      }
    }

    return {
      favorites: favs,
      natural,
      premium,
      system,
    };
  }, [filteredVoices, tts.favorites]);

  const flatList = useMemo(() => {
    const items: Array<{ type: 'header' | 'item'; label?: string; meta?: VoiceMetadata }> = [];
    if (groupedVoices.favorites.length > 0) {
      items.push({ type: 'header', label: 'Favorites' });
      for (const m of groupedVoices.favorites) items.push({ type: 'item', meta: m });
    }
    if (groupedVoices.natural.length > 0) {
      items.push({ type: 'header', label: 'Natural Voices' });
      for (const m of groupedVoices.natural) items.push({ type: 'item', meta: m });
    }
    if (groupedVoices.premium.length > 0) {
      items.push({ type: 'header', label: 'Premium Voices' });
      for (const m of groupedVoices.premium) items.push({ type: 'item', meta: m });
    }
    if (groupedVoices.system.length > 0) {
      items.push({ type: 'header', label: 'System Voices' });
      for (const m of groupedVoices.system) items.push({ type: 'item', meta: m });
    }
    return items;
  }, [groupedVoices]);

  const cappedFlatList = useMemo(() => {
    let count = 0;
    const result: Array<{ type: 'header' | 'item'; label?: string; meta?: VoiceMetadata }> = [];
    for (const entry of flatList) {
      if (entry.type === 'item') {
        if (count >= 50) break;
        count++;
      }
      result.push(entry);
    }
    return result;
  }, [flatList]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
        setIsOpen(true);
        e.preventDefault();
      }
      return;
    }

    const itemIndices = cappedFlatList
      .map((entry, idx) => (entry.type === 'item' ? idx : -1))
      .filter((idx) => idx !== -1);

    if (e.key === 'Escape') {
      setIsOpen(false);
      e.preventDefault();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => {
        const currentPos = itemIndices.indexOf(prev);
        if (currentPos === -1 || currentPos >= itemIndices.length - 1) return itemIndices[0] ?? 0;
        return itemIndices[currentPos + 1];
      });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => {
        const currentPos = itemIndices.indexOf(prev);
        if (currentPos <= 0) return itemIndices[itemIndices.length - 1] ?? 0;
        return itemIndices[currentPos - 1];
      });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = cappedFlatList[activeIndex];
      if (target && target.type === 'item' && target.meta) {
        tts.setSelectedVoiceURI(target.meta.voiceURI);
        setIsOpen(false);
      }
    }
  };

  const currentMeta = tts.selectedVoiceMeta;

  const renderGenderBadge = (gender: 'male' | 'female' | 'neutral') => {
    if (gender === 'female') {
      return (
        <span
          title="Female voice"
          aria-label="Female voice"
          className="inline-flex shrink-0 items-center justify-center size-4 rounded bg-[rgba(244,63,94,0.08)] border border-[rgba(244,63,94,0.18)] text-[#FDA4AF] text-[10px] font-semibold"
        >
          ♀
        </span>
      );
    }
    if (gender === 'male') {
      return (
        <span
          title="Male voice"
          aria-label="Male voice"
          className="inline-flex shrink-0 items-center justify-center size-4 rounded bg-[rgba(56,189,248,0.08)] border border-[rgba(56,189,248,0.18)] text-[#7DD3FC] text-[10px] font-semibold"
        >
          ♂
        </span>
      );
    }
    return null;
  };

  return (
    <div className="space-y-3 w-full" ref={containerRef}>
      <div>
        <p className="text-sm font-medium text-ink">Coach voice</p>
      </div>

      <div className="relative w-full">
        <button
          type="button"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls="voice-listbox"
          aria-haspopup="listbox"
          disabled={!tts.isSupported || tts.voices.length === 0}
          onClick={() => setIsOpen((prev) => !prev)}
          onKeyDown={handleKeyDown}
          className="flex h-10 w-full items-center justify-between rounded-md border border-[#222226] bg-[#121216] px-3 text-xs text-[#F4F4F5] outline-none transition-colors hover:border-[#3F3F46] focus:border-[#3F3F46] focus-visible:border-[#3F3F46] focus-visible:outline-none focus-visible:ring-0 disabled:cursor-not-allowed disabled:text-[#71717A]"
        >
          <div className="flex items-center gap-2 truncate pr-2">
            <span className="font-medium truncate">
              {tts.voices.length === 0
                ? 'Loading voices...'
                : currentMeta
                ? currentMeta.cleanName
                : 'Select voice'}
            </span>
            {currentMeta && (
              <div className="flex items-center gap-1 shrink-0">
                <span className="rounded bg-[#18181B] border border-[#27272A] px-1.5 py-0.5 text-[10px] uppercase font-medium text-[#A1A1AA]">
                  {currentMeta.localeLabel}
                </span>
                <span
                  className={cn(
                    'rounded px-1.5 py-0.5 text-[10px] font-medium capitalize',
                    isEdgeNaturalVoice(currentMeta.voice)
                      ? 'bg-[rgba(16,185,129,0.08)] border border-[rgba(16,185,129,0.18)] text-[#6EE7B7]'
                      : currentMeta.quality === 'premium'
                      ? 'bg-[#18181B] border border-[#27272A] text-[#A1A1AA]'
                      : 'bg-[#18181B] border border-[#27272A] text-[#71717A]'
                  )}
                >
                  {isEdgeNaturalVoice(currentMeta.voice) ? 'natural' : currentMeta.quality}
                </span>
                {renderGenderBadge(currentMeta.gender)}
              </div>
            )}
          </div>
          <ChevronDown className={cn('h-4 w-4 shrink-0 text-[#71717A] transition-transform duration-200', isOpen && 'rotate-180')} />
        </button>

        {/* Popover Combobox Dropdown - Bulletproof Flexbox Layout */}
        {isOpen && (
          <div
            id="voice-listbox"
            role="listbox"
            style={{ boxShadow: 'none' }}
            className="absolute left-0 right-0 top-full z-50 mt-1.5 w-full rounded-lg border border-[#1F1F23] bg-[#0D0D10] shadow-none overflow-hidden flex flex-col max-h-[360px]"
          >
            {/* Search & Filters Header (Flex shrink-0, perfectly sized automatically) */}
            <div className="bg-[#0D0D10] p-2.5 border-b border-[#1F1F23] space-y-2.5 shrink-0">
              <div className="relative flex items-center">
                <Search className="absolute left-2.5 h-3.5 w-3.5 text-[#71717A]" aria-hidden="true" />
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder="Search voice, accent, or gender..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-8 w-full rounded-md border border-[#27272A] bg-[#09090B] pl-8 pr-2.5 text-xs text-[#F4F4F5] placeholder:text-[#71717A] outline-none focus:border-[#3F3F46] focus:outline-none focus:ring-0 shadow-none focus:shadow-none [box-shadow:none] focus:[box-shadow:none] transition-colors"
                />
              </div>

              {/* Accent & Gender Filter Bar */}
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1">
                  {(['ALL', 'US', 'GB', 'AU'] as AccentFilter[]).map((accent) => (
                    <button
                      key={accent}
                      type="button"
                      onClick={() => setAccentFilter(accent)}
                      className={cn(
                        'rounded px-2 py-0.5 text-[10px] font-medium transition-colors',
                        accentFilter === accent
                          ? 'bg-[#27272A] border border-[#3F3F46] text-[#F4F4F5]'
                          : 'bg-[#141418] border border-transparent text-[#71717A] hover:bg-[#1C1C21]'
                      )}
                    >
                      {accent === 'ALL' ? 'All' : accent}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1 border-l border-[#1F1F23] pl-2">
                  {[
                    { label: 'All', value: 'ALL' },
                    { label: '♀', value: 'female' },
                    { label: '♂', value: 'male' },
                  ].map((g) => (
                    <button
                      key={g.value}
                      type="button"
                      onClick={() => setGenderFilter(g.value as GenderFilter)}
                      className={cn(
                        'rounded px-2 py-0.5 text-[10px] font-semibold transition-colors',
                        genderFilter === g.value
                          ? 'bg-[#27272A] border border-[#3F3F46] text-[#F4F4F5]'
                          : 'bg-[#141418] border border-transparent text-[#71717A] hover:bg-[#1C1C21]'
                      )}
                      title={`Filter by ${g.value}`}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Scrollable Voice List Container (Flex-1 overflow-y-auto) */}
            <div
              ref={listRef}
              className="overflow-y-auto flex-1 px-1.5 py-1 space-y-0.5 bg-[#0D0D10] [scrollbar-color:#27272a_transparent] focus:outline-none"
              tabIndex={0}
            >
              {cappedFlatList.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#71717A]">No English voices found.</div>
              ) : (
                cappedFlatList.map((entry, idx) => {
                  if (entry.type === 'header') {
                    return (
                      <div
                        key={`header-${entry.label}`}
                        className="px-2 pt-2.5 pb-1 text-[11px] font-medium uppercase text-[#71717A] tracking-[0.06em]"
                        style={{ letterSpacing: '0.06em' }}
                      >
                        {entry.label}
                      </div>
                    );
                  }

                  const meta = entry.meta!;
                  const isSelected = meta.voiceURI === tts.selectedVoiceURI;
                  const isFavorite = tts.favorites.includes(meta.voiceURI);
                  const isPreviewing = tts.previewingVoiceURI === meta.voiceURI;
                  const isHighlighted = idx === activeIndex;
                  const isNatural = isEdgeNaturalVoice(meta.voice);

                  return (
                    <div
                      key={meta.voiceURI}
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        tts.setSelectedVoiceURI(meta.voiceURI);
                        setIsOpen(false);
                      }}
                      className={cn(
                        'group flex items-center justify-between rounded-md px-2 py-1.5 text-xs cursor-pointer transition-colors',
                        isSelected
                          ? 'bg-[#18181C] border border-[#27272A] text-[#F4F4F5] font-medium'
                          : cn('border border-transparent hover:bg-[#141417] text-[#F4F4F5]', isHighlighted && 'bg-[#141417]')
                      )}
                      title={meta.voice.name}
                    >
                      <div className="flex items-center gap-1.5 truncate pr-2">
                        <span className="truncate">{meta.cleanName}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          <span className="rounded bg-[#18181B] border border-[#27272A] px-1 py-0.5 text-[9px] uppercase font-medium text-[#A1A1AA]">
                            {meta.localeLabel}
                          </span>
                          <span
                            className={cn(
                              'rounded px-1 py-0.5 text-[9px] font-medium capitalize',
                              isNatural
                                ? 'bg-[rgba(16,185,129,0.08)] border border-[rgba(16,185,129,0.18)] text-[#6EE7B7]'
                                : meta.quality === 'premium'
                                ? 'bg-[#18181B] border border-[#27272A] text-[#A1A1AA]'
                                : 'bg-[#18181B] border border-[#27272A] text-[#71717A]'
                            )}
                          >
                            {isNatural ? 'natural' : meta.quality}
                          </span>
                          {renderGenderBadge(meta.gender)}
                        </div>
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                          onClick={() => tts.toggleFavorite(meta.voiceURI)}
                          className={cn(
                            'p-1 rounded hover:bg-[#222226] transition-colors',
                            isFavorite ? 'text-amber-500 hover:text-amber-400' : 'text-[#71717A] hover:text-[#E4E4E7]'
                          )}
                        >
                          <Star className={cn('h-3.5 w-3.5', isFavorite && 'fill-amber-500')} aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          aria-label={`Preview ${meta.cleanName}`}
                          onClick={() => tts.previewVoice(meta.voice)}
                          className={cn(
                            'p-1 rounded hover:bg-[#222226] transition-colors',
                            isPreviewing ? 'text-primary' : 'text-[#71717A] hover:text-[#E4E4E7]'
                          )}
                        >
                          {isPreviewing ? (
                            <Square className="h-3.5 w-3.5 text-primary animate-pulse" aria-hidden="true" />
                          ) : (
                            <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Speed Control */}
      <div className="space-y-1.5 rounded-lg border border-line bg-ground p-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted">Speed</span>
          <span className="text-[10px] text-faint">{tts.rate}x</span>
        </div>
        <div className="grid grid-cols-5 gap-1" role="group" aria-label="Playback speed">
          {TTS_RATES.map((option) => {
            const active = tts.rate === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => tts.setRate(option.value)}
                aria-pressed={active}
                className={cn(
                  'h-7 rounded text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]',
                  active ? 'bg-active text-ink font-semibold' : 'text-muted hover:text-ink hover:bg-surface'
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      <button
        type="button"
        onClick={handleTest}
        disabled={!tts.isSupported || tts.voices.length === 0}
        aria-label={
          isTesting
            ? `Stop testing ${currentMeta ? currentMeta.cleanName : 'voice'}`
            : currentMeta
            ? `Test ${currentMeta.cleanName}`
            : 'Test voice'
        }
        className="inline-flex h-8 w-full items-center justify-center gap-2 rounded-md border border-line bg-surface2 px-3 text-xs font-medium text-ink transition-colors hover:bg-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)] disabled:cursor-not-allowed disabled:opacity-40"
      >
        {isTesting ? (
          <Square className="h-3.5 w-3.5 text-primary animate-pulse" aria-hidden="true" />
        ) : (
          <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
        )}
        <span className="truncate">
          {isTesting
            ? `Stop ${currentMeta ? currentMeta.cleanName : 'voice'}`
            : currentMeta
            ? `Test ${currentMeta.cleanName}`
            : 'Test voice'}
        </span>
      </button>

      {tts.isSupported && tts.edgeNaturalCount === 0 && (
        <p className="flex items-start gap-1.5 text-xs leading-5 text-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Natural voices are available in Microsoft Edge.
        </p>
      )}
    </div>
  );
}
