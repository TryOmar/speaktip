'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ChevronDown,
  MessageSquare,
  Mic,
  Moon,
  Settings,
  Sun,
  Volume2,
} from 'lucide-react';
import { IconButton } from '@/components/ui/IconButton';
import { Tooltip } from '@/components/ui/Tooltip';
import { VoiceSelectorBar } from '@/components/VoiceSelectorBar';
import { cn } from '@/lib/cn';
import { backendStore, usePreference, useTheme } from '@/lib/preferences';

const NAV_LINKS = [
  { href: '/', label: 'Practice', icon: Mic },
  { href: '/partner', label: 'Partner', icon: MessageSquare },
  { href: '/journal', label: 'Journal', icon: BookOpen },
  { href: '/analytics', label: 'Analytics', icon: BarChart3 },
  { href: '/settings', label: 'Settings', icon: Settings },
] as const;

export function Navbar() {
  const pathname = usePathname();
  const theme = useTheme();
  const { value: backend } = usePreference(backendStore);
  // The popover remembers the path it was opened on, so navigating elsewhere
  // closes it by derivation instead of an effect.
  const [voiceOpenPath, setVoiceOpenPath] = useState<string | null>(null);
  const voiceOpen = voiceOpenPath === pathname;
  const voiceMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!voiceOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (
        voiceMenuRef.current &&
        !voiceMenuRef.current.contains(event.target as Node)
      ) {
        setVoiceOpenPath(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setVoiceOpenPath(null);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [voiceOpen]);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('vc_theme', next);
    } catch {
      // Storage can be unavailable in private windows; theme still applies.
    }
  };

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-line bg-ground">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link
            href="/"
            className="group flex shrink-0 items-center gap-2.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-ground"
          >
            <span
              aria-hidden="true"
              className="flex h-8 w-8 items-center justify-center gap-[2px] rounded-md bg-primary"
            >
              <span className="h-2.5 w-[2px] rounded-full bg-primary-ink" />
              <span className="h-4 w-[2px] rounded-full bg-primary-ink" />
              <span className="h-2 w-[2px] rounded-full bg-primary-ink" />
              <span className="h-3.5 w-[2px] rounded-full bg-primary-ink" />
            </span>
            <span className="whitespace-nowrap text-sm font-semibold tracking-tight text-ink">
              Voice Coach
            </span>
          </Link>

          <nav
            className="hidden items-center gap-0.5 md:flex"
            aria-label="Primary"
          >
            {NAV_LINKS.map(({ href, label }) => {
              const isActive = pathname === href;
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'rounded-md px-2.5 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]',
                    isActive
                      ? 'bg-surface2 font-medium text-ink'
                      : 'text-muted hover:bg-surface2 hover:text-ink'
                  )}
                >
                  {label}
                </Link>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-0.5">
            <Tooltip
              side="bottom"
              content={
                <span className="block text-left leading-4">
                  <span className="block font-medium text-ink">
                    {backend === 'groq' ? 'Groq engine' : `${backend} engine`}
                  </span>
                  <span className="block text-muted">
                    SQLite stored on this device
                  </span>
                </span>
              }
            >
              <span
                role="status"
                aria-label={`${backend} engine and local database connected`}
                className="flex h-8 w-8 cursor-default items-center justify-center"
              >
                <span className="h-2 w-2 rounded-full bg-positive" />
              </span>
            </Tooltip>

            <IconButton
              label={
                theme === 'dark'
                  ? 'Switch to light theme'
                  : 'Switch to dark theme'
              }
              icon={theme === 'dark' ? Sun : Moon}
              tooltipSide="bottom"
              onClick={toggleTheme}
            />

            <div ref={voiceMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setVoiceOpenPath(voiceOpen ? null : pathname)}
                aria-label="Voice settings"
                aria-expanded={voiceOpen}
                aria-haspopup="dialog"
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]',
                  voiceOpen
                    ? 'bg-active text-ink'
                    : 'text-muted hover:bg-surface2 hover:text-ink'
                )}
              >
                <Volume2 className="h-4 w-4" aria-hidden="true" />
                <span className="hidden lg:inline">Voice</span>
                <ChevronDown
                  className={cn(
                    'hidden h-3 w-3 transition-transform duration-150 lg:block',
                    voiceOpen && 'rotate-180'
                  )}
                  aria-hidden="true"
                />
              </button>

              {voiceOpen && (
                <div
                  role="dialog"
                  aria-label="Voice settings"
                  className="popover-in absolute right-0 top-[calc(100%+8px)] z-50 w-[min(20rem,calc(100vw-1.5rem))] rounded-lg border border-line bg-surface p-3.5 shadow-[var(--vc-overlay-shadow)]"
                >
                  <VoiceSelectorBar />
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <nav
        className="fixed inset-x-0 bottom-0 z-50 border-t border-line bg-ground pb-[env(safe-area-inset-bottom)] md:hidden"
        aria-label="Primary"
      >
        <div className="flex items-stretch justify-around px-2 py-1">
          {NAV_LINKS.map(({ href, label, icon: Icon }) => {
            const isActive = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'flex min-h-12 min-w-16 flex-col items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]',
                  isActive
                    ? 'bg-surface2 font-medium text-ink'
                    : 'text-muted hover:text-ink'
                )}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span>{label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
