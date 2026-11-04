import { cn } from '@/lib/cn';

const HEIGHTS = [8, 12, 6, 10, 7];

/**
 * Four small bars that only animate with `transform`, so a playing stream
 * never triggers layout or paint work on the main thread.
 */
export function EqBars({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-flex h-3 shrink-0 items-end gap-[2px]', className)}
    >
      {HEIGHTS.map((height, index) => (
        <span
          key={index}
          className="eq-bar w-[2px] rounded-full bg-current"
          style={{ height: `${height}px` }}
        />
      ))}
    </span>
  );
}
