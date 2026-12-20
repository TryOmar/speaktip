'use client';

import type { ButtonHTMLAttributes } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Tooltip } from '@/components/ui/Tooltip';

type IconButtonTone =
  | 'neutral'
  | 'positive'
  | 'negative'
  | 'warning'
  | 'solid';

interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  label: string;
  icon: LucideIcon;
  tone?: IconButtonTone;
  active?: boolean;
  tooltipSide?: 'top' | 'bottom';
  iconClassName?: string;
}

const base =
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-transparent text-muted transition-colors duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-40';

const toneClass: Record<IconButtonTone, string> = {
  neutral: 'hover:bg-surface2 hover:text-ink',
  positive: 'hover:bg-positive-tint hover:text-positive',
  negative: 'hover:bg-negative-tint hover:text-negative',
  warning: 'hover:bg-warning-tint hover:text-warning',
  solid: 'bg-primary text-primary-ink hover:opacity-90',
};

const activeClass: Record<IconButtonTone, string> = {
  neutral: 'bg-active text-ink',
  positive: 'bg-active text-positive',
  negative: 'bg-active text-negative',
  warning: 'bg-active text-warning',
  solid: 'bg-primary text-primary-ink',
};

export function IconButton({
  label,
  icon: Icon,
  tone = 'neutral',
  active,
  tooltipSide = 'top',
  className,
  iconClassName,
  type = 'button',
  ...props
}: IconButtonProps) {
  return (
    <Tooltip content={label} side={tooltipSide}>
      <button
        type={type}
        aria-label={label}
        aria-pressed={active === undefined ? undefined : active}
        className={cn(
          base,
          active ? activeClass[tone] : toneClass[tone],
          className
        )}
        {...props}
      >
        <Icon className={cn('h-4 w-4', iconClassName)} aria-hidden="true" />
      </button>
    </Tooltip>
  );
}
