'use client';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

type TooltipSide = 'top' | 'bottom';

interface TooltipProps {
  content: ReactNode;
  children: ReactNode;
  side?: TooltipSide;
  delay?: number;
  className?: string;
}

interface Placement {
  top: number;
  left: number;
  side: TooltipSide;
}

/**
 * A small accessible tooltip. It opens after a short hover delay (150ms by
 * default), immediately on keyboard focus, and closes on Escape or blur.
 * The bubble is portalled so it is never clipped by a drawer or a card.
 */
export function Tooltip({
  content,
  children,
  side = 'top',
  delay = 150,
  className,
}: TooltipProps) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [shift, setShift] = useState(0);
  const [placement, setPlacement] = useState<Placement>({
    top: 0,
    left: 0,
    side,
  });
  const wrapperRef = useRef<HTMLSpanElement | null>(null);
  const bubbleRef = useRef<HTMLSpanElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const tooltipId = useId();

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const place = useCallback(() => {
    const trigger = wrapperRef.current;
    if (!trigger) return;

    const rect = trigger.getBoundingClientRect();
    const margin = 8;
    const fitsAbove = rect.top > 52;
    const actualSide: TooltipSide =
      side === 'top' && !fitsAbove ? 'bottom' : side;
    const left = Math.max(
      12,
      Math.min(rect.left + rect.width / 2, window.innerWidth - 12)
    );
    const top =
      actualSide === 'top' ? rect.top - margin : rect.bottom + margin;

    setPlacement({ top, left, side: actualSide });
  }, [side]);

  const show = useCallback(
    (openDelay: number) => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setReady(false);
        setShift(0);
        place();
        setOpen(true);
      }, openDelay);
    },
    [place]
  );

  const hide = useCallback(() => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    setOpen(false);
    setReady(false);
  }, []);

  useEffect(() => {
    if (!open) return;

    const reposition = () => {
      place();
    };
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);

    return () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const bubble = bubbleRef.current;
    if (!bubble) return;

    const { width } = bubble.getBoundingClientRect();
    const viewportPadding = 12;
    const leftEdge = placement.left - width / 2;
    const rightEdge = placement.left + width / 2;
    const overflowRight = rightEdge - (window.innerWidth - viewportPadding);
    const overflowLeft = viewportPadding - leftEdge;
    const nextShift =
      overflowRight > 0 ? -overflowRight : overflowLeft > 0 ? overflowLeft : 0;

    setShift(nextShift);
    setReady(true);
  }, [open, placement]);

  return (
    <>
      <span
        ref={wrapperRef}
        className={className ?? 'inline-flex'}
        onMouseEnter={() => show(delay)}
        onMouseLeave={hide}
        onFocus={() => show(0)}
        onBlur={hide}
        onKeyDown={(event) => {
          if (event.key === 'Escape') hide();
        }}
      >
        {children}
      </span>
      {open &&
        createPortal(
          <span
            ref={bubbleRef}
            id={tooltipId}
            role="tooltip"
            style={{
              position: 'fixed',
              top: placement.top,
              left: placement.left,
              transform:
                placement.side === 'top'
                  ? `translate(calc(-50% + ${shift}px), -100%)`
                  : `translate(calc(-50% + ${shift}px), 0)`,
              opacity: ready ? 1 : 0,
              transition: 'opacity 100ms ease-out',
              zIndex: 90,
            }}
            className="pointer-events-none max-w-[240px] rounded-md border border-line bg-surface2 px-2 py-1 text-center text-[11px] font-medium leading-4 text-ink shadow-[var(--vc-overlay-shadow)]"
          >
            {content}
          </span>,
          document.body
        )}
    </>
  );
}
