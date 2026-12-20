'use client';

import React, { memo } from 'react';
import { useAudioMeter } from '@/hooks/useAudioMeter';
import { cn } from '@/lib/cn';

interface AudioMeterBarsProps {
  isListening: boolean;
  stream?: MediaStream | null;
  directAudioLevel?: number;
}

export const AudioMeterBars = memo(function AudioMeterBars({
  isListening,
  stream,
  directAudioLevel,
}: AudioMeterBarsProps) {
  // If direct level is provided, use it, otherwise isolate useAudioMeter inside this leaf!
  const hasStream = stream !== undefined;
  const { audioLevel: hookAudioLevel } = useAudioMeter(
    hasStream ? isListening : false,
    stream
  );

  const effectiveLevel = directAudioLevel !== undefined ? directAudioLevel : hookAudioLevel;

  return (
    <span className="flex h-4 items-end gap-[3px]" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((bar) => {
        const active = isListening && effectiveLevel * 5 > bar;
        return (
          <span
            key={bar}
            className={cn(
              'w-[3px] rounded-full transition-colors duration-75',
              active ? 'bg-positive' : 'bg-line'
            )}
            style={{ height: `${6 + bar * 1.6}px` }}
          />
        );
      })}
    </span>
  );
});
