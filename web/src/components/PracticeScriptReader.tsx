'use client';

import { useState, useRef, useEffect } from 'react';
import { RotateCcw, X, Play, Pause, ArrowUp } from 'lucide-react';
import { IconButton } from '@/components/ui/IconButton';
import { cn } from '@/lib/cn';

interface PracticeScriptReaderProps {
  scriptText: string;
  onScriptTextChange: (text: string) => void;
  onClose?: () => void;
}

const PRESET_SCRIPTS = [
  {
    title: 'Self introduction',
    text: "Hello everyone, my name is Alex and I am glad to be here with you today. Over the past five years, I have worked as a software engineer specializing in web application development. In my spare time, I enjoy reading books and practicing my spoken English to improve my communication skills.",
  },
  {
    title: 'Project update',
    text: "Today I would like to give a brief update on our progress with the new project. We have completed the initial architectural phase and are currently testing the core features. Although we encountered a few technical challenges yesterday, our team resolved them quickly and we remain on schedule for delivery.",
  },
  {
    title: 'Casual story',
    text: "Last weekend, I decided to go hiking with some close friends in the mountains. The weather was unusually warm and clear, which made the view from the summit breathtaking. Afterwards, we stopped by a cozy local cafe and enjoyed some hot coffee while sharing stories about our week.",
  },
];

const FONT_SIZES = ['sm', 'base', 'lg', 'xl'] as const;
type FontSize = (typeof FONT_SIZES)[number];

const FONT_CLASS: Record<FontSize, string> = {
  sm: 'text-sm leading-7',
  base: 'text-base leading-8',
  lg: 'text-lg leading-9',
  xl: 'text-xl leading-9',
};

const FONT_LABEL: Record<FontSize, string> = {
  sm: 'S',
  base: 'M',
  lg: 'L',
  xl: 'XL',
};

export function PracticeScriptReader({
  scriptText,
  onScriptTextChange,
  onClose,
}: PracticeScriptReaderProps) {
  const [fontSize, setFontSize] = useState<FontSize>('base');
  const [isAutoScrolling, setIsAutoScrolling] = useState(false);
  const [scrollSpeed, setScrollSpeed] = useState<number>(1.0);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isAutoScrolling) return;
    let animId: number;
    let lastTime = performance.now();

    const scrollLoop = (now: number) => {
      const delta = now - lastTime;
      lastTime = now;
      if (scrollContainerRef.current) {
        // ~28 pixels per second at 1.0x
        const pixelsToScroll = (28 * scrollSpeed * delta) / 1000;
        scrollContainerRef.current.scrollTop += pixelsToScroll;
      }
      animId = requestAnimationFrame(scrollLoop);
    };

    animId = requestAnimationFrame(scrollLoop);
    return () => cancelAnimationFrame(animId);
  }, [isAutoScrolling, scrollSpeed]);

  const handleResetScroll = () => {
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    setIsAutoScrolling(false);
  };

  const wordCount = scriptText.trim()
    ? scriptText.trim().split(/\s+/).filter(Boolean).length
    : 0;
  // Average speaking pace is roughly 125 words per minute.
  const estSeconds = Math.ceil((wordCount / 125) * 60);
  const estMinutes = Math.floor(estSeconds / 60);
  const estRemainder = estSeconds % 60;
  const estTime =
    estMinutes > 0
      ? `${estMinutes}m ${estRemainder}s`
      : `${estSeconds}s`;

  return (
    <section
      aria-label="Teleprompter"
      className="rounded-xl border border-line bg-surface"
    >
      <header className="flex items-center justify-between gap-3 border-b border-rule px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h2 className="text-sm font-medium text-ink">Teleprompter</h2>
          {wordCount > 0 && (
            <span className="text-xs text-muted">
              {wordCount} words · {estTime} at pace
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {scriptText.trim().length > 0 && (
            <>
              {/* Auto scroll toggle & speed */}
              <div className="flex items-center gap-0.5 rounded-md border border-line bg-ground p-0.5">
                <button
                  type="button"
                  onClick={() => setIsAutoScrolling(!isAutoScrolling)}
                  aria-pressed={isAutoScrolling}
                  title={isAutoScrolling ? 'Pause auto-scroll' : 'Start auto-scroll'}
                  className={cn(
                    'flex h-6 items-center gap-1 rounded px-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]',
                    isAutoScrolling
                      ? 'bg-positive text-white'
                      : 'text-muted hover:text-ink hover:bg-surface2'
                  )}
                >
                  {isAutoScrolling ? (
                    <>
                      <Pause className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                      <span className="text-[11px]">Scroll</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                      <span className="text-[11px]">Scroll</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setScrollSpeed((prev) =>
                      prev === 0.8 ? 1.0 : prev === 1.0 ? 1.4 : 0.8
                    )
                  }
                  title="Scroll speed"
                  className="h-6 rounded px-1 text-[10px] font-medium text-muted hover:text-ink transition-colors"
                >
                  {scrollSpeed}×
                </button>

                <button
                  type="button"
                  onClick={handleResetScroll}
                  title="Scroll to top"
                  className="flex h-6 w-6 items-center justify-center rounded text-muted hover:text-ink hover:bg-surface2 transition-colors"
                >
                  <ArrowUp className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>

              {/* Font size picker */}
              <div
                className="flex items-center gap-0.5 rounded-md border border-line bg-ground p-0.5"
                role="group"
                aria-label="Teleprompter text size"
              >
                {FONT_SIZES.map((size) => (
                  <button
                    key={size}
                    type="button"
                    onClick={() => setFontSize(size)}
                    aria-pressed={fontSize === size}
                    className={cn(
                      'h-6 min-w-6 rounded px-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]',
                      fontSize === size
                        ? 'bg-active text-ink'
                        : 'text-muted hover:text-ink'
                    )}
                  >
                    {FONT_LABEL[size]}
                  </button>
                ))}
              </div>
            </>
          )}

          {onClose && (
            <IconButton
              label="Close teleprompter"
              icon={X}
              onClick={onClose}
              tooltipSide="bottom"
            />
          )}
        </div>
      </header>

      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-muted">Presets</span>
          {PRESET_SCRIPTS.map((preset) => {
            const active = scriptText === preset.text;
            return (
              <button
                key={preset.title}
                type="button"
                onClick={() => onScriptTextChange(preset.text)}
                aria-pressed={active}
                className={cn(
                  'h-7 rounded-md border px-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]',
                  active
                    ? 'border-line bg-active text-ink'
                    : 'border-line text-muted hover:bg-surface2 hover:text-ink'
                )}
              >
                {preset.title}
              </button>
            );
          })}
          {scriptText && (
            <button
              type="button"
              onClick={() => onScriptTextChange('')}
              className="ml-auto inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-xs text-muted transition-colors hover:text-negative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Clear
            </button>
          )}
        </div>

        <label className="block">
          <span className="sr-only">Practice script</span>
          <textarea
            rows={3}
            value={scriptText}
            onChange={(event) => onScriptTextChange(event.target.value)}
            placeholder="Paste or write what you plan to say. The coach will evaluate your delivery sentence by sentence."
            className="w-full resize-y rounded-lg border border-line bg-ground px-3 py-2.5 text-sm leading-6 text-ink outline-none transition-colors placeholder:text-faint hover:border-faint focus-visible:border-faint focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]"
          />
        </label>

        {scriptText.trim().length > 0 && (
          <div
            ref={scrollContainerRef}
            className="max-h-64 overflow-y-auto rounded-lg bg-ground px-4 py-3 scroll-smooth"
          >
            <p
              className={cn(
                'whitespace-pre-wrap tracking-normal text-ink',
                FONT_CLASS[fontSize]
              )}
            >
              {scriptText}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
