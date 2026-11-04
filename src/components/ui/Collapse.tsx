'use client';

import { useEffect, useState, type ReactNode } from 'react';

interface CollapseProps {
  open: boolean;
  children: ReactNode;
  id?: string;
  className?: string;
}

/**
 * Height-animated disclosure. Content stays mounted while the closing
 * transition runs so the exit is smooth, and unmounts once the transition
 * settles. All state changes happen in frame callbacks or event handlers —
 * the effect body only schedules a frame.
 */
export function Collapse({ open, children, id, className }: CollapseProps) {
  const [expanded, setExpanded] = useState(open);
  // True once a closed state has fully settled and the content was unmounted.
  // Cleared on the frame the panel opens, set when the closing transition
  // finishes.
  const [settledClosed, setSettledClosed] = useState(!open);

  useEffect(() => {
    // Deferring to the next frame guarantees the 0fr (or 1fr) starting state
    // paints before the grid-rows transition begins.
    const frame = window.requestAnimationFrame(() => {
      setExpanded(open);
      if (open) setSettledClosed(false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  return (
    <div
      id={id}
      aria-hidden={!open}
      inert={!open ? true : undefined}
      className={[
        'grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]',
        expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        className ?? '',
      ].join(' ')}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget && !open) {
          setSettledClosed(true);
        }
      }}
    >
      <div className="min-h-0 overflow-hidden">
        {!settledClosed ? children : null}
      </div>
    </div>
  );
}
