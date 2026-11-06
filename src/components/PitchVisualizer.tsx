'use client';

import React, { useMemo } from 'react';
import { PitchContour } from '@/lib/audio/pitchTracker';
import { Activity, Volume2 } from 'lucide-react';

interface PitchVisualizerProps {
  userContour?: PitchContour | null;
  modelContour?: PitchContour | null;
  liveSemitones?: number | null;
  height?: number;
  width?: string;
  className?: string;
  title?: string;
}

const SEMITONE_STEPS = [-6, -4, -2, 0, 2, 4, 6];
const MIN_SEMITONE = -8;
const MAX_SEMITONE = 8;
const SEMITONE_RANGE = MAX_SEMITONE - MIN_SEMITONE;
const VIEW_BOX_WIDTH = 600;

function yFromSemitone(st: number, viewBoxHeight: number): number {
  const fraction = (MAX_SEMITONE - st) / SEMITONE_RANGE;
  return Math.max(10, Math.min(viewBoxHeight - 10, fraction * (viewBoxHeight - 20) + 10));
}

function generatePathSegments(
  contour?: PitchContour | null,
  viewBoxHeight: number = 180,
  viewBoxWidth: number = VIEW_BOX_WIDTH
): string[] {
  if (!contour || !contour.frames || contour.frames.length === 0) return [];

  const totalDurationMs = contour.frames[contour.frames.length - 1].timeMs || 1;
  const paths: string[] = [];
  let currentSegment: string[] = [];

  contour.frames.forEach((frame) => {
    if (frame.semitones === null || frame.f0Hz === null) {
      if (currentSegment.length > 0) {
        paths.push(currentSegment.join(' '));
        currentSegment = [];
      }
    } else {
      const x = (frame.timeMs / totalDurationMs) * (viewBoxWidth - 60) + 45;
      const y = yFromSemitone(frame.semitones, viewBoxHeight);
      if (currentSegment.length === 0) {
        currentSegment.push(`M ${x.toFixed(1)} ${y.toFixed(1)}`);
      } else {
        currentSegment.push(`L ${x.toFixed(1)} ${y.toFixed(1)}`);
      }
    }
  });

  if (currentSegment.length > 0) {
    paths.push(currentSegment.join(' '));
  }

  return paths;
}

export function PitchVisualizer({
  userContour,
  modelContour,
  liveSemitones,
  height = 180,
  width = '100%',
  className = '',
  title = 'Pitch & Intonation Contour (F0)',
}: PitchVisualizerProps) {
  const viewBoxWidth = VIEW_BOX_WIDTH;
  const viewBoxHeight = height;

  const userPaths = useMemo(
    () => generatePathSegments(userContour, viewBoxHeight, viewBoxWidth),
    [userContour, viewBoxHeight, viewBoxWidth]
  );
  const modelPaths = useMemo(
    () => generatePathSegments(modelContour, viewBoxHeight, viewBoxWidth),
    [modelContour, viewBoxHeight, viewBoxWidth]
  );

  const hasData = (userContour?.frames.length ?? 0) > 0 || (modelContour?.frames.length ?? 0) > 0 || liveSemitones !== undefined;

  return (
    <div
      className={`rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4 shadow-xs ${className}`}
      style={{ width }}
    >
      {/* Title & Legend Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-emerald-500" />
          <h4 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 uppercase tracking-wider">
            {title}
          </h4>
        </div>
        <div className="flex items-center gap-4 text-[11px]">
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-1 rounded-full bg-emerald-500" />
            <span className="text-zinc-600 dark:text-zinc-400">Your Voice</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-1 rounded-full bg-blue-500" />
            <span className="text-zinc-600 dark:text-zinc-400">Coach Model</span>
          </div>
          {userContour?.baselineHz && (
            <span className="text-zinc-400 text-[10px]">
              Baseline: {Math.round(userContour.baselineHz)} Hz
            </span>
          )}
        </div>
      </div>

      {/* SVG Canvas Area */}
      <div className="relative w-full overflow-hidden rounded-lg bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800/80">
        <svg
          viewBox={`0 0 ${viewBoxWidth} ${viewBoxHeight}`}
          className="w-full h-auto select-none"
          preserveAspectRatio="none"
          style={{ height }}
        >
          {/* Horizontal Semitone Grid Lines */}
          {SEMITONE_STEPS.map((st) => {
            const y = yFromSemitone(st, viewBoxHeight);
            const isBaseline = st === 0;
            return (
              <g key={`grid-${st}`}>
                <line
                  x1={40}
                  y1={y}
                  x2={viewBoxWidth - 10}
                  y2={y}
                  stroke={isBaseline ? 'currentColor' : 'currentColor'}
                  strokeDasharray={isBaseline ? undefined : '3 3'}
                  className={
                    isBaseline
                      ? 'text-zinc-400 dark:text-zinc-600 stroke-[1.5]'
                      : 'text-zinc-200 dark:text-zinc-800/90 stroke-[1]'
                  }
                />
                <text
                  x={32}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-zinc-400 dark:fill-zinc-500 text-[9px] font-mono select-none"
                >
                  {st > 0 ? `+${st}` : `${st}`}
                </text>
              </g>
            );
          })}

          {/* Model Contour Paths (Royal Blue) */}
          {modelPaths.map((d, i) => (
            <path
              key={`model-path-${i}`}
              d={d}
              fill="none"
              stroke="#3b82f6"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="opacity-80"
            />
          ))}

          {/* User Contour Paths (Emerald Green) */}
          {userPaths.map((d, i) => (
            <path
              key={`user-path-${i}`}
              d={d}
              fill="none"
              stroke="#10b981"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}

          {/* Real-time Current Live Marker */}
          {typeof liveSemitones === 'number' && (
            <circle
              cx={viewBoxWidth - 30}
              cy={yFromSemitone(liveSemitones, viewBoxHeight)}
              r={5}
              fill="#10b981"
              className="animate-ping"
            />
          )}
        </svg>

        {/* Empty state overlay */}
        {!hasData && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-zinc-400 text-xs">
            <Volume2 className="w-6 h-6 stroke-[1.5] mb-1 opacity-50 text-emerald-500" />
            <span>Speak or playback to view pitch & intonation contour</span>
          </div>
        )}
      </div>
    </div>
  );
}
